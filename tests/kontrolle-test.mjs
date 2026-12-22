// ═══════════════════════════════════════════════════════════════════
//  Kontrolldurchführung: Schreibziel, Mängel-Historie, Fehltage, Zulassung
//  Ausführen:  node tests/kontrolle-test.mjs
// ═══════════════════════════════════════════════════════════════════
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const initSqlJs = require(path.join(ROOT, 'libs/sql-wasm.js'));
const SQL = await initSqlJs({ locateFile: f => path.join(ROOT, 'libs', f) });
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const APP_SRC = read('src/js/app-core.js');

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);

const el = () => ({ textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {} });
const sandbox = {
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: { _stack: [], push(desc, undo, redo) { this._stack.push({ desc, undo, redo }); }, clear() { this._stack = []; } },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
// const-Deklarationen landen im Modul-Scope, nicht auf globalThis –
// deshalb pro Modul explizit durchreichen.
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'],
                         ['src/js/modules/kontrolle.js', 'KontrolleHandler'],
                         ['src/js/modules/kw-nav.js', 'KWNav']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const { __App: App, KontrolleHandler, KWNav } = sandbox;
App.db = db;
App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
KontrolleHandler.renderSchueler = () => {};
KontrolleHandler.renderUebersicht = () => {};

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

// ── Testdaten: 2 Azubis, 1 Kontrolltermin ──
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES
  (1,'Erst','Anna',1,'2024-09-01','2027-08-31'),
  (2,'Zweit','Bernd',1,'2024-09-01','2027-08-31')`);
db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (10,'2026-03-01','geplant')`);
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,geprueft_kws) VALUES (100,10,1,'{}'), (200,10,2,'{}')`);
KontrolleHandler.currentTerminId = 10;
KontrolleHandler.currentSchuelerList = [{ id: 1, nachname: 'Erst' }, { id: 2, nachname: 'Zweit' }];
KontrolleHandler.activePruefer = 'Test';

const kwCount = (sid) => App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=? AND geprueft=1', [sid]);
const kwRow = (sid, aj, kw) => App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw])[0];

console.log('══ Schreibziel: der bearbeitete, nicht der angezeigte Azubi ══');
{
  // Prüfer blättert auf Azubi 2 weiter, die Aktion gilt aber Azubi 1 (Undo-Fall)
  KontrolleHandler.currentIndex = 1;
  const vorher2 = kwCount(2);
  KWNav.persistCodes(100, 1, 20, 'A', 0, 1, false);
  check(kwRow(1, 1, 20)?.maengel_codes === 'A', 'Mangel steht bei Azubi 1');
  check(kwCount(2) === vorher2, `Azubi 2 unverändert (${kwCount(2)} geprüfte Wochen)`);
  check(App.scalar('SELECT geprueft_kws FROM kontrollergebnisse WHERE id=200') === '{}', 'Geprüft-Liste von Azubi 2 unberührt');
  KontrolleHandler.currentIndex = 0;
}

console.log('\n══ Mängel-Historie: entfernte Codes gelten als behoben ══');
{
  // Weg 1: Code im Modal abwählen (persistCodes mit leerem String)
  KWNav.persistCodes(100, 1, 21, 'B,C', 0, 1, false);
  KWNav.persistCodes(100, 1, 21, 'B', 0, 1, false);
  const r = kwRow(1, 1, 21);
  check(r?.maengel_codes === 'B', 'Verbleibender Mangel B steht noch offen');
  check((r?.behobene_codes || '').split(',').includes('C'), `Entfernter Mangel C ist als behoben protokolliert (${r?.behobene_codes})`);

  // Weg 2: alle Codes entfernen -> Zeile bleibt mit Historie erhalten
  KWNav.persistCodes(100, 1, 21, '', 0, 1, false);
  const r2 = kwRow(1, 1, 21);
  check(!!r2, 'Zeile bleibt erhalten (nicht gelöscht)');
  check((r2?.behobene_codes || '').split(',').sort().join(',') === 'B,C', `Beide Mängel als behoben protokolliert (${r2?.behobene_codes})`);
  check(r2?.maengel_codes === '', 'Keine offenen Mängel mehr');

  // Weg 3: "Keine Beanstandungen" auf einer Woche mit Mangel
  KWNav.persistCodes(100, 1, 22, 'D', 0, 1, false);
  KWNav.persistCodes(100, 1, 22, '', 0, 1, true);
  check((kwRow(1, 1, 22)?.behobene_codes || '').includes('D'), 'O-Taste protokolliert den Mangel ebenfalls als behoben');
}

console.log('\n══ Gesamt-Fehltage werden nachgeführt ══');
{
  App.run('UPDATE kontrollergebnisse SET fehltage_gesamt=99 WHERE id=100');
  KWNav.persistCodes(100, 1, 23, 'H', 3, 1, false);
  const gesamt = App.scalar('SELECT fehltage_gesamt FROM kontrollergebnisse WHERE id=100');
  const summe = App.scalar('SELECT COALESCE(SUM(fehltage),0) FROM kw_status WHERE schueler_id=1');
  check(gesamt === summe, `fehltage_gesamt (${gesamt}) entspricht der Summe der Wochen (${summe})`);
  check(gesamt !== 99, 'Alter Wert wurde überschrieben, nicht stehengelassen');
}

console.log('\n══ Manuelle Abwahl der AP-Zulassung bleibt bestehen ══');
{
  check(App.query('PRAGMA table_info(kontrollergebnisse)').some(c => c.name === 'zulassung_manuell'),
    'Spalte zulassung_manuell existiert im Schema');
  App.run('UPDATE kontrollergebnisse SET zulassung_ap=1 WHERE id=100');
  await KontrolleHandler.toggleZulassung(1, false);
  check(App.scalar('SELECT zulassung_ap FROM kontrollergebnisse WHERE id=100') === 0, 'Zulassung ist abgewählt');
  check(App.scalar('SELECT zulassung_manuell FROM kontrollergebnisse WHERE id=100') === 1, 'Abwahl ist dauerhaft vermerkt');
  // Auto-Zulassung darf sie nicht zurücksetzen
  App.run('UPDATE kontrollergebnisse SET zulassung_ap=1 WHERE id=? AND zulassung_ap=0 AND pruefungsausschuss=0 AND COALESCE(zulassung_manuell,0)=0', [100]);
  check(App.scalar('SELECT zulassung_ap FROM kontrollergebnisse WHERE id=100') === 0, 'Automatik setzt die Abwahl nicht zurück');
  // Wiedereinschalten trotz fehlender Voraussetzungen: Rückfrage + Begründung (Sandkasten: confirm/prompt)
  sandbox.confirm = () => true; sandbox.prompt = () => 'Entscheidung des Prüfungsausschusses';
  await KontrolleHandler.toggleZulassung(1, true);
  check(App.scalar('SELECT zulassung_manuell FROM kontrollergebnisse WHERE id=100') === 0, 'Wiedereinschalten hebt die Sperre auf');
  check(App.scalar('SELECT zulassung_ap FROM kontrollergebnisse WHERE id=100') === 1, 'Zulassung trotz Abweichung gesetzt');
  check(/\[Zulassung trotz Abweichung\] Entscheidung des Prüfungsausschusses/.test(App.scalar('SELECT bemerkung FROM kontrollergebnisse WHERE id=100') || ''), 'Begründung steht in der Bemerkung');
}

console.log('\n══ Migrations-Parität (Disk-Datenbank) ══');
{
  const diskDb = new SQL.Database();
  diskDb.run(`CREATE TABLE kontrollergebnisse (id INTEGER PRIMARY KEY AUTOINCREMENT, kontrolltermin_id INTEGER, schueler_id INTEGER, ergebnis TEXT DEFAULT '')`);
  diskDb.run(`CREATE TABLE schueler (id INTEGER PRIMARY KEY AUTOINCREMENT, nachname TEXT)`);
  diskDb.run(`CREATE TABLE kontrolltermine (id INTEGER PRIMARY KEY AUTOINCREMENT, geplant_datum TEXT)`);
  diskDb.run(`CREATE TABLE berufsschulen (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`);
  diskDb.run(`CREATE TABLE klassen (id INTEGER PRIMARY KEY AUTOINCREMENT, klassenbezeichnung TEXT)`);
  diskDb.run(`CREATE TABLE abschlussjahrgaenge (id INTEGER PRIMARY KEY AUTOINCREMENT, bezeichnung TEXT)`);
  diskDb.run(`CREATE TABLE fachrichtungen (id INTEGER PRIMARY KEY AUTOINCREMENT, bezeichnung TEXT)`);
  diskDb.run(`CREATE TABLE wiedervorlagen (id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER)`);
  App._migrateDiskDb(diskDb);
  const cols = [];
  const st = diskDb.prepare('PRAGMA table_info(kontrollergebnisse)');
  while (st.step()) cols.push(st.getAsObject().name);
  st.free();
  check(cols.includes('zulassung_manuell'), 'zulassung_manuell wird auch auf der Disk-Datenbank angelegt');
  diskDb.close();
}

console.log('\n══ Feldfall: „Gesamt: 0 Tage“ bei 8/23/54 Fehltagen in den Jahren ══');
{
  // Ein später angelegtes Ergebnis (Einsendung) kopierte fehltage_gesamt=0,
  // die Wochen tragen aber 85 Fehltage → Anzeige und Bogen rechnen live
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES (903,'Beathalter','Julian',1,'2023-09-01','2026-08-31')`);
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (903,'2025-03-01','durchgefuehrt'),(904,'2026-11-06','geplant')`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,fehltage_pauschal,fehltage_gesamt) VALUES (9031,903,903,'in_ordnung',0,8),(9032,904,903,'nachholung_naechste_durchsicht',0,0)`);
  db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES
    (903,1,40,'H',5,1),(903,1,41,'H',3,1),(903,2,10,'H',23,1),(903,3,12,'H',30,1),(903,3,13,'H',24,1)`);
  const ke = App.query('SELECT * FROM kontrollergebnisse WHERE id=9032')[0];
  const f = App.fehltageGesamtKE(ke);
  check(f.kw === 85 && f.pauschal === 0 && f.gesamt === 85, `fehltageGesamtKE = 85 aus den Wochen (${JSON.stringify(f)})`);
  const g = App.fehltageGesamtNachziehen(ke);
  check(g === 85 && ke.fehltage_gesamt === 85, `fehltageGesamtNachziehen liefert 85 und setzt das Objekt (${g}/${ke.fehltage_gesamt})`);
  check(App.scalar('SELECT fehltage_gesamt FROM kontrollergebnisse WHERE id=9032') === 85, 'gespeicherte Spalte geheilt (0 → 85)');
  // Pauschale zählt obendrauf
  App.run('UPDATE kontrollergebnisse SET fehltage_pauschal=4 WHERE id=9032');
  const ke2 = App.query('SELECT * FROM kontrollergebnisse WHERE id=9032')[0];
  check(App.fehltageGesamtKE(ke2).gesamt === 89, 'Pauschale 4 kommt obendrauf (89)');
  // Nichts zu heilen → kein Schreibvorgang
  const vorher = App.scalar('SELECT geaendert_am FROM kontrollergebnisse WHERE id=9032');
  App.run("UPDATE kontrollergebnisse SET fehltage_gesamt=89, geaendert_am='2000-01-01 00:00:00' WHERE id=9032");
  App.fehltageGesamtNachziehen(App.query('SELECT * FROM kontrollergebnisse WHERE id=9032')[0]);
  check(App.scalar('SELECT geaendert_am FROM kontrollergebnisse WHERE id=9032') === '2000-01-01 00:00:00', 'Stimmt die Spalte, wird nichts geschrieben');
  void vorher;
  // Bogen: jüngste Durchsicht live, ältere behält ihren Stand
  const pdfSrc = read('src/js/modules/pdf-export.js');
  vm.runInContext(pdfSrc + '\n;globalThis.PDFExport = PDFExport;', sandbox, { filename: 'pdf-export.js' });
  const PDFExport = sandbox.PDFExport;
  check(PDFExport.fehltageGesamtFuer(App.query('SELECT * FROM kontrollergebnisse WHERE id=9032')[0], 903) === 89, 'Bogen der jüngsten Durchsicht: 89 live');
  check(PDFExport.fehltageGesamtFuer(App.query('SELECT * FROM kontrollergebnisse WHERE id=9031')[0], 903) === 8, 'Bogen einer älteren Durchsicht behält den damaligen Stand (8)');
  App.run('UPDATE kontrollergebnisse SET fehltage_gesamt=0 WHERE id=9031');
  check(PDFExport.fehltageGesamtFuer(App.query('SELECT * FROM kontrollergebnisse WHERE id=9031')[0], 903) === 85, 'Älterer Bogen ohne gespeicherten Stand (0) rechnet live (85)');
  check(/const fzGesamt = PDFExport\.fehltageGesamtFuer\(ke, s\.id\)/.test(pdfSrc), 'generateBatch nutzt fehltageGesamtFuer');
  const K = read('src/js/modules/kontrolle.js');
  check(/const fehlGesamt = App\.fehltageGesamtNachziehen\(ke\);/.test(K) && /id="fehlGesamt">\$\{fehlGesamt\}</.test(K) && !/id="fehlGesamt">\$\{ke\.fehltage_gesamt\}/.test(K), 'Fehltage-Box der Durchsicht zeigt den Live-Stand, nicht die Spalte');
}

console.log('\n══ Audit 7 A1/A2: Fehltage gesamt einheitlich, Ausbildungsjahr-Untergrenze ══');
{
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES (901,'Pauschal','Petra',1,'2024-09-01','2027-08-31')`);
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (901,'2026-03-01','durchgefuehrt'),(902,'2026-06-01','durchgefuehrt')`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,fehltage_pauschal,fehltage_gesamt) VALUES (9011,901,901,'in_ordnung',40,40),(9012,902,901,'in_ordnung',40,43)`);
  db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (901,2,10,'H',3,1)`);
  const f = App.getFehltageGesamt(901);
  check(f.kw === 3 && f.pauschal === 40 && f.gesamt === 43, `getFehltageGesamt = KW-Summe 3 + pauschal 40 = 43 (${JSON.stringify(f)})`);
  check(!/SUM\(fehltage\),0\) FROM kw_status WHERE schueler_id=\?', \[s\.id\]/.test(read('src/js/modules/kontrolle.js')), 'Übersicht/Druckliste rechnen nicht mehr nur die KW-Summe');
  // Zweijähriger Verkürzer: Ausbildungsjahre [2,3] – heute darf nie "AJ 1" herauskommen
  const heute = new Date(); const sj = heute.getMonth() >= 8 ? heute.getFullYear() : heute.getFullYear() - 1; // laufendes Schuljahr
  const beginn = `${sj}-09-01`, ende = `${sj + 2}-08-31`;
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende,verkuerzung_monate) VALUES (902,'Kurz','Kai',1,?,?,12)`, [beginn, ende]);
  check(JSON.stringify(App.getSchuelerAJs(902)) === '[2,3]', `Verkürzer hat die Raster [2,3] (${JSON.stringify(App.getSchuelerAJs(902))})`);
  check(App.getCurrentAJ(beginn, 902) === 2, `Aktuelles Ausbildungsjahr des Verkürzers = 2, nicht 1 (${App.getCurrentAJ(beginn, 902)})`);
  check(App.getAJAtDate(beginn, beginn, 902) === 2, 'Auch zum Stichtag Ausbildungsbeginn: AJ 2');
}

console.log('\n══ Fehltage-Zeile läuft bei jeder Eingabe mit (ohne Neuaufbau der Seite) ══');
{
  // Rückmeldung Dez. 2026: Summen je Jahr und „Gesamt“ liefen mit, der Anteil
  // in Prozent samt Warnung erst nach dem Neuzeichnen
  const els = {};
  const elFuer = (id) => (els[id] = els[id] || { id, textContent: '', innerHTML: '', style: {} });
  const altGet = sandbox.document.getElementById, altTimeout = sandbox.setTimeout;
  sandbox.document.getElementById = (id) => (/^fehl/.test(id) ? elFuer(id) : null);
  const s903 = App.query('SELECT * FROM schueler WHERE id=903')[0];
  KontrolleHandler.currentSchuelerList = [s903]; KontrolleHandler.currentIndex = 0;
  db.run('UPDATE kontrollergebnisse SET fehltage_pauschal=0 WHERE id=9032');
  KontrolleHandler.autoUpdateFehltage(903, 9032);
  let fz = App.fehlzeitenStand(s903);
  check(fz.gesamt === 85 && fz.warn && els.fehlGesamt.textContent === 85, `Ausgangslage: 85 Fehltage, über der Schwelle (${fz.prozentBisher.toFixed(1)} %)`);
  check(els.fehlProzentZeile.innerHTML.includes(`<strong>${fz.prozentBisher.toFixed(1)} %</strong> der bisherigen Ausbildungszeit`) && /Zulassung gefährdet/.test(els.fehlProzentZeile.innerHTML) && els.fehlProzentZeile.style.color === 'var(--clr-red)', 'Prozentzeile zeigt Anteil und Warnung in Rot');
  check(new RegExp(`${fz.arbeitstageBisher} Arbeitstage, ohne ${fz.feiertageBisher} Feiertage`).test(els.fehlProzentZeile.innerHTML) && els.fehlProzentZeile.innerHTML === KontrolleHandler._fehlProzentHtml(fz), 'Derselbe Wortlaut wie beim Aufbau der Seite (_fehlProzentHtml)');
  // Fehltage sinken → Zeile folgt sofort, Warnung verschwindet
  db.run('UPDATE kw_status SET fehltage=0 WHERE schueler_id=903 AND ausbildungsjahr IN (2,3)');
  KontrolleHandler.autoUpdateFehltage(903, 9032);
  fz = App.fehlzeitenStand(s903);
  check(fz.gesamt === 8 && !fz.warn && els.fehlGesamt.textContent === 8 && els.fehlProzentZeile.innerHTML.includes(`<strong>${fz.prozentBisher.toFixed(1)} %</strong>`) && !/Zulassung gefährdet/.test(els.fehlProzentZeile.innerHTML) && els.fehlProzentZeile.style.color === 'var(--clr-text-light)', `Nach dem Korrigieren: ${fz.prozentBisher.toFixed(1)} %, keine Warnung, normale Farbe`);
  check(els.fehlSumAj1.textContent === 8 && els.fehlSumAj2.textContent === 0 && els.fehlSumAj3.textContent === 0 && els.fehlSumAj1_display.textContent === 8, 'Summen je Jahr gehen auch auf 0 zurück');
  // Pauschale zählt mit
  KontrolleHandler.setFehltagePauschal(903, 9032, 100);
  fz = App.fehlzeitenStand(s903);
  check(els.fehlGesamt.textContent === 108 && els.fehlProzentZeile.innerHTML === KontrolleHandler._fehlProzentHtml(fz), 'Pauschale Fehltage: Gesamt und Prozentzeile sofort');
  KontrolleHandler.setFehltagePauschal(903, 9032, 0);
  // Wochen außerhalb der Ausbildungszeit erscheinen und verschwinden
  check(els.fehlSumAussen.style.display === 'none' && els.fehlSumAussenZahl.textContent === 0, 'Ohne Fehltage außerhalb: Angabe ausgeblendet');
  db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (903,6,10,'H',2,1)");
  KontrolleHandler.autoUpdateFehltage(903, 9032);
  check(els.fehlSumAussen.style.display === '' && els.fehlSumAussenZahl.textContent === 2 && els.fehlGesamt.textContent === 10, 'Fehltage außerhalb der Ausbildungszeit: „außerhalb: 2“ erscheint, Gesamt zählt sie mit');
  db.run('DELETE FROM kw_status WHERE schueler_id=903 AND ausbildungsjahr=6');
  KontrolleHandler.autoUpdateFehltage(903, 9032);
  check(els.fehlSumAussen.style.display === 'none', '… und verschwindet wieder');
  // Anderer Azubi offen: die Zeile gehört nicht ihm
  const vorher = els.fehlProzentZeile.innerHTML;
  KontrolleHandler.currentSchuelerList = [App.query('SELECT * FROM schueler WHERE id=901')[0]];
  db.run('UPDATE kw_status SET fehltage=5 WHERE schueler_id=903 AND ausbildungsjahr=2');
  KontrolleHandler.autoUpdateFehltage(903, 9032);
  check(els.fehlProzentZeile.innerHTML === vorher, 'Ist ein anderer Azubi offen, bleibt seine Zeile unberührt');
  KontrolleHandler.currentSchuelerList = [s903];
  // Gebündelt: eine Mehrfachauswahl rechnet den Anteil einmal, nicht je Woche
  const warteschlange = []; sandbox.setTimeout = (f) => { warteschlange.push(f); return 1; };
  let aufrufe = 0; const echt = App.fehlzeitenStand; App.fehlzeitenStand = function (...a) { aufrufe++; return echt.apply(this, a); };
  for (let i = 0; i < 12; i++) KontrolleHandler.autoUpdateFehltage(903, 9032);
  check(warteschlange.length === 1 && aufrufe === 0, 'Zwölf Wochen auf einmal: ein geplanter Lauf');
  warteschlange.forEach(f => f());
  fz = echt.call(App, s903);
  check(aufrufe === 1 && els.fehlProzentZeile.innerHTML === KontrolleHandler._fehlProzentHtml(fz) && KontrolleHandler._fehlProzentGeplant === false, '… gerechnet wird einmal, mit dem letzten Stand');
  App.fehlzeitenStand = echt; sandbox.setTimeout = altTimeout; sandbox.document.getElementById = altGet;
  const K = read('src/js/modules/kontrolle.js');
  check(/id="fehlProzentZeile"[^>]*>\s*\$\{this\._fehlProzentHtml\(fz\)\}/.test(K) && /this\._fehlProzentAuffrischen\(schuelerId\);\s*\},/.test(K) && /id="fehlSumAussen"/.test(K), 'Aufbau der Seite und Nachführen nutzen denselben Baustein');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
