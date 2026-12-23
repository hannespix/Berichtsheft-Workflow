// ═══════════════════════════════════════════════════════════════════
//  Kontrolltag (Roadmap Paket C): Sperre mit Vorrang, Modal-Pfad mit Undo,
//  Wiedervorlage folgt dem Ergebnis, „In Ordnung" markiert Wochen als
//  geprüft, Auto-Zulassung nur im letzten Jahr, Nacherfassung schließt
//  Wiedervorlagen, PDF-Auswahl und Prüfer-Unterschrift
//  Ausführen:  node tests/kontrolltag-test.mjs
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
const K_SRC = read('src/js/modules/kontrolle.js');
const NE_SRC = read('src/js/modules/nacherfassung.js');

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);

// Minimaler DOM: Elemente je Id einstellbar (für das KW-Modal)
const elems = {};
const el = () => ({ textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {}, focus() {} });
const sandbox = {
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array, confirm: () => true,
  document: { getElementById: (id) => elems[id] || null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: (() => { const m = new Map(); return { getItem: (k) => m.has(k) ? m.get(k) : null, setItem(k, v) { m.set(k, String(v)); }, removeItem(k) { m.delete(k); } }; })(),
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: {
    _stack: [], _redo: [],
    push(desc, undo, redo) { this._stack.push({ desc, undo, redo }); this._redo = []; },
    undo() { const e = this._stack.pop(); if (e) { e.undo(); this._redo.push(e); } return e; },
    redo() { const e = this._redo.pop(); if (e) { e.redo(); this._stack.push(e); } return e; },
    last() { return this._stack[this._stack.length - 1]; },
  },
  esc: (s) => String(s ?? ''), todayStr: () => '2026-03-10', formatDate: (d) => String(d || ''),
  addDaysStr: (n) => { const d = new Date('2026-03-10T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
  dateStr: (d) => d.toISOString().slice(0, 10),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'],
                         ['src/js/modules/kontrolle.js', 'KontrolleHandler'],
                         ['src/js/modules/kw-nav.js', 'KWNav'],
                         ['src/js/modules/nacherfassung.js', 'NacherfassungHandler']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const { __App: App, KontrolleHandler: KH, KWNav, NacherfassungHandler: NE, UndoManager } = sandbox;
App.db = db;
App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {}; App.closeModal = () => {};
KH.renderSchueler = () => {}; KH.renderUebersicht = () => {}; KH._focusNextKW = () => {};
KH.startLiveSync = () => {}; KH.saveAndRelease = () => {};

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };
const kwRow = (sid, aj, kw) => App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw])[0];
const wvVon = (keId) => App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id', [keId]);

// ── Testdaten: 3 Azubis im 2. Ausbildungsjahr, Kontrolltermin 10.03.2026 ──
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES
  (1,'Erst','Anna',1,'2024-09-01','2027-08-31'),
  (2,'Zweit','Bernd',1,'2024-09-01','2027-08-31'),
  (3,'Dritt','Clara',1,'2024-09-01','2027-08-31')`);
db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (10,'2026-03-10','geplant')`);
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,geprueft_kws) VALUES (100,10,1,'{}'), (200,10,2,'{}'), (300,10,3,'{}')`);
KH.currentTerminId = 10;
KH.currentSchuelerList = App.query('SELECT * FROM schueler ORDER BY id');
KH.activePruefer = 'Anna Berater';
KH.currentIndex = 0;

console.log('══ C1: Zwei Prüfer öffnen denselben Termin – kein gegenseitiges Sperren ══');
{
  App._otherPositions = [];
  check(KH._ersterOffenerIndex() === 0, 'Ohne Kollegen: erster offener Azubi = Nr. 1');
  const vor1Min = new Date(Date.now() - 60000).toISOString();
  App._otherPositions = [{ pruefer: 'Kollege', terminId: 10, schuelerId: 1, schuelerName: 'Erst', seit: vor1Min }];
  check(KH._ersterOffenerIndex() === 1, 'Kollege steht auf Nr. 1 → Einstieg bei Nr. 2');
  KH.enterSchüler = function () { this._entered = this.currentIndex; };
  KH.currentIndex = 0;
  KH.nextOffen(true);
  check(KH._entered === 1 && KH.currentIndex === 1, '„Nächster offener" überspringt den belegten Azubi');
  App._otherPositions = [
    { pruefer: 'Kollege', terminId: 10, schuelerId: 1, seit: vor1Min },
    { pruefer: 'Dritter', terminId: 10, schuelerId: 2, seit: vor1Min },
    { pruefer: 'Vierter', terminId: 10, schuelerId: 3, seit: vor1Min }];
  check(KH._ersterOffenerIndex() === 0, 'Alle offenen belegt → notfalls der erste offene (kein Endlos-Sprung)');
  // Vorrang: wer früher da war, behält den Azubi; Gleichstand entscheidet der Name
  KH._posSeit = Date.now();
  const lockFrueher = { pruefer: 'Kollege', terminId: 10, schuelerId: 1, seit: vor1Min };
  check(KH._lockGiltFuerMich(lockFrueher) === lockFrueher, 'Kollege war früher da → Sperre gilt für mich');
  const lockSpaeter = { pruefer: 'Kollege', terminId: 10, schuelerId: 1, seit: new Date(Date.now() + 60000).toISOString() };
  check(KH._lockGiltFuerMich(lockSpaeter) === null, 'Kollege kam später → er sieht die Sperre, nicht ich');
  const gleichZ = { pruefer: 'Zed', terminId: 10, schuelerId: 1, seit: new Date(Date.now() + 2000).toISOString() };
  const gleichA = { pruefer: 'Aaron', terminId: 10, schuelerId: 1, seit: new Date(Date.now() + 2000).toISOString() };
  check(KH._lockGiltFuerMich(gleichZ) === null && KH._lockGiltFuerMich(gleichA) === gleichA, 'Gleichzeitiger Einstieg: der alphabetisch frühere Name behält den Azubi');
  KH.currentIndex = 0;
  KH.overrideLock();
  check(KH._lockGiltFuerMich(lockFrueher) === null, 'Aufgehobene Sperre kommt beim nächsten Abgleich nicht zurück');
  KH._lockOverrides.clear();
  App._otherPositions = [];
  check(/_writePositionFile\(pruefer, terminId, schuelerId, schuelerName, seit, bereich(, versuch = 0)?\)/.test(APP_SRC) && /data\.seit \|\| data\.ts/.test(APP_SRC), 'Positionsdatei trägt den Einstiegszeitpunkt getrennt vom Heartbeat');
  check((K_SRC.match(/App\._writePositionFile\([\s\S]*?\);/g) || []).every(c => /this\._bereich\)/.test(c)), 'Jeder Positions-Schreibvorgang übergibt Einstiegszeitpunkt und Bereich');
}

console.log('\n══ C2: Modal-Pfad (Leertaste/Enter) mit Mängel-Historie und Undo ══');
{
  KH.nextOffen = () => {};
  KH._kwModalContext = null;
  KWNav.persistCodes(100, 1, 40, 'A,B', 0, 1, false);
  KH.saveKWOk(100, 1, 40);
  let r = kwRow(1, 1, 40);
  check(r && r.maengel_codes === '' && r.geprueft === 1, '„Keine Beanstandungen" im Modal: Woche geprüft, keine Mängel');
  check((r.behobene_codes || '').split(',').sort().join(',') === 'A,B', `Entfernte Codes stehen in der Historie (${r.behobene_codes})`);
  UndoManager.undo();
  r = kwRow(1, 1, 40);
  check(r && r.maengel_codes === 'A,B' && r.behobene_codes === '', 'Undo stellt die Mängel wieder her (Historie zurückgesetzt)');
  UndoManager.redo();
  check(kwRow(1, 1, 40)?.maengel_codes === '', 'Redo räumt wieder auf');

  // Modal speichern: Codes + Fehltage + Bemerkung, Azubi aus dem KE (nicht aus currentIndex)
  KH.currentIndex = 2; // angezeigt ist ein anderer Azubi
  elems.kwc_C = { checked: true }; elems.kwFehltage = { value: '2' }; elems.kwBemText = { value: 'Wetter fehlt' };
  KH.saveKW(100, 1, 41);
  r = kwRow(1, 1, 41);
  check(r && r.maengel_codes === 'C,H' && r.fehltage === 2 && r.bemerkung === 'Wetter fehlt', `Modal speichert Codes, Fehltage und Bemerkung beim RICHTIGEN Azubi (${r?.maengel_codes}/${r?.fehltage})`);
  check(!kwRow(3, 1, 41), 'Angezeigter Azubi 3 bleibt unberührt');
  check(App.scalar('SELECT fehltage_gesamt FROM kontrollergebnisse WHERE id=100') === 2, 'Fehltage gesamt nach Modal-Speichern nachgezogen');
  UndoManager.undo();
  check(!kwRow(1, 1, 41), 'Undo entfernt die Woche wieder komplett');
  UndoManager.redo();
  check(kwRow(1, 1, 41)?.bemerkung === 'Wetter fehlt', 'Redo bringt auch die Bemerkung zurück');
  KH.clearKW(100, 1, 41);
  check(kwRow(1, 1, 41)?.maengel_codes === '' && kwRow(1, 1, 41)?.behobene_codes === 'C,H', 'Leeren im Modal protokolliert die Historie');
  check(UndoManager.last().desc.startsWith('KW 41 geleert'), 'Leeren ist rückgängig machbar');
  delete elems.kwc_C; delete elems.kwFehltage; delete elems.kwBemText;
  KH.currentIndex = 0;
}

console.log('\n══ C3: Wiedervorlage folgt dem Ergebnis ══');
{
  KH.currentIndex = 0;
  KH.saveField('ergebnis', 'nachholung_naechste_durchsicht');
  let wv = wvVon(100);
  check(wv.length === 1 && wv[0].art === 'nachholung_naechste_durchsicht' && wv[0].status === 'offen', 'Mangel-Ergebnis legt genau eine offene WV mit passender Art an');
  check(App.scalar('SELECT pruefer FROM kontrollergebnisse WHERE id=100') === 'Anna Berater', 'Prüfer des Ergebnisses wird am Kontrollergebnis festgehalten');
  KH.saveField('ergebnis', 'post_an_rp');
  wv = wvVon(100);
  check(wv.length === 1 && wv[0].art === 'post_an_rp', 'Ergebniswechsel zieht die WV-Art nach (keine zweite WV)');
  KH.saveField('ergebnis', 'in_ordnung');
  wv = wvVon(100);
  check(wv[0].status === 'erledigt', '„In Ordnung" schließt die WV');
  KH.saveField('ergebnis', 'sachberichte_wetter_email');
  wv = wvVon(100);
  check(wv.length === 1 && wv[0].status === 'offen' && wv[0].art === 'sachberichte_wetter_email' && wv[0].erledigt_datum === '', 'Erneuter Mangel nach „In Ordnung" öffnet die WV wieder');
  UndoManager.undo();
  wv = wvVon(100);
  check(wv[0].status === 'erledigt' && wv[0].art === 'post_an_rp', 'Undo des Ergebniswechsels stellt die WV zurück');
  check(App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=100') === 'in_ordnung', 'Undo stellt das Ergebnis zurück');
  // Erst-Anlage rückgängig: die WV verschwindet wieder
  KH.currentIndex = 2;
  KH.saveField('ergebnis', 'post_an_rp');
  check(wvVon(300).length === 1, 'Azubi 3: WV angelegt');
  UndoManager.undo();
  check(wvVon(300).length === 0 && App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=300') === '', 'Undo entfernt die erst angelegte WV wieder');
  KH.currentIndex = 0;
}

console.log('\n══ C4: „✓ i.O." markiert die Wochen bis zur Vorwoche als geprüft ══');
{
  const r = KH._markOK([2]);
  check(r.count === 1, 'Azubi 2 als In Ordnung markiert');
  check(App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=200') === 'in_ordnung', 'Ergebnis gesetzt');
  check(App.scalar('SELECT pruefer FROM kontrollergebnisse WHERE id=200') === 'Anna Berater', 'Prüfer festgehalten');
  // Termin 10.03.2026 → Vorwoche = KW 10 im 2. Ausbildungsjahr (Beginn 09/2024)
  check(kwRow(2, 2, 10)?.geprueft === 1, 'KW 10 / AJ 2 (Vorwoche) ist geprüft');
  check(!kwRow(2, 2, 11), 'KW 11 (Kontrollwoche selbst) bleibt ungeprüft');
  check(kwRow(2, 2, 36)?.geprueft === 1 && kwRow(2, 1, 20)?.geprueft === 1, 'Kaskade: Schuljahresbeginn AJ 2 und ganzes AJ 1 geprüft');
  const gk = JSON.parse(App.scalar('SELECT geprueft_kws FROM kontrollergebnisse WHERE id=200'));
  check(Array.isArray(gk['2']) && gk['2'].includes(10) && !gk['2'].includes(11), 'Geprüft-Liste des Kontrollergebnisses passt');
  // Vorhandene Mängel bleiben unangetastet
  KWNav.persistCodes(300, 1, 45, 'D', 0, 3, false);
  KH._markOK([3]);
  check(kwRow(3, 1, 45)?.maengel_codes === 'D', 'Bestehender Mangel in einer früheren Woche bleibt beim Schnellweg erhalten');
  App.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id=300");
}

console.log('\n══ C5: Auto-Zulassung nur im letzten Ausbildungsjahr ══');
{
  check(/const imLetztenAJ = /.test(K_SRC) && /const autoZulassung = bedingungenOK && imLetztenAJ;/.test(K_SRC), 'Automatik an das letzte Ausbildungsjahr gebunden');
  check(/needsAttention = isDone && !bedingungenOK/.test(K_SRC), 'Warnhinweis bezieht sich weiter auf die Bedingungen, nicht auf die Automatik');
  const ajs = App.getSchuelerAJs(1);
  check(ajs[ajs.length - 1] === 3, `Letztes Ausbildungsjahr des Testazubis = 3 (${JSON.stringify(ajs)})`);
}

console.log('\n══ C6: Nacherfassung schließt alte Wiedervorlagen, rückdatierte Mängel gelten als behoben ══');
{
  // Azubi 3: alte Durchsicht 15.01.2026 mit offener WV; spätere Durchsicht 01.06.2026 in Ordnung
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,durchgefuehrt_datum,status) VALUES (5,'2026-01-15','2026-01-15','durchgefuehrt'), (6,'2026-06-01','2026-06-01','durchgefuehrt')`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,geprueft_kws) VALUES (500,5,3,'nachholung_naechste_durchsicht','{}'), (600,6,3,'in_ordnung','{}')`);
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (50,500,3,'nachholung_naechste_durchsicht','2026-02-15','ueberfaellig')`);
  const s3 = App.query('SELECT * FROM schueler WHERE id=3')[0];
  // a) Nacherfassung 01.03.2026 „In Ordnung" → alte WV erledigt
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,durchgefuehrt_datum,status,bemerkung) VALUES (7,'2026-03-01','2026-03-01','durchgefuehrt','Nacherfassung')`);
  NE.erfasseAzubi(7, s3, { ergebnis: 'in_ordnung', codes: '', bemerkung: '', wvDate: '', fehltageGesamt: null, bisKW: 0 }, '2026-03-01', 'Nach Erfasser');
  const w50 = App.query('SELECT * FROM wiedervorlagen WHERE id=50')[0];
  check(w50.status === 'erledigt' && w50.erledigt_datum === '2026-03-01', `Alte WV durch nacherfasste „In Ordnung"-Durchsicht erledigt (${w50.status})`);
  check(App.scalar('SELECT pruefer FROM kontrollergebnisse WHERE kontrolltermin_id=7 AND schueler_id=3') === 'Nach Erfasser', 'Nacherfassung hält den Prüfer fest');
  // b) Nacherfassung 01.04.2026 mit Mangel A in KW 12 – die Durchsicht vom 01.06. war aber schon in Ordnung
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,durchgefuehrt_datum,status,bemerkung) VALUES (8,'2026-04-01','2026-04-01','durchgefuehrt','Nacherfassung')`);
  App.run("UPDATE wiedervorlagen SET status='offen', erledigt_datum='', erledigt_bemerkung='' WHERE id=50");
  NE.erfasseAzubi(8, s3, { ergebnis: 'berichte_bis_termin_email', codes: 'A', bemerkung: '', wvDate: '2026-04-29', fehltageGesamt: null, bisKW: 12 }, '2026-04-01', 'Nach Erfasser');
  const r = kwRow(3, 2, 12);
  check(r && r.maengel_codes === '' && r.behobene_codes === 'A' && r.behoben_bei === 600, `Rückdatierter Mangel gilt durch die jüngere „In Ordnung"-Durchsicht als behoben (${r?.maengel_codes}/${r?.behobene_codes})`);
  const w50b = App.query('SELECT * FROM wiedervorlagen WHERE id=50')[0];
  check(w50b.status === 'erledigt' && /Überholt/.test(w50b.erledigt_bemerkung), 'Ältere WV wird durch die nacherfasste Mangel-Durchsicht als überholt geschlossen');
  const neueWV = App.query("SELECT * FROM wiedervorlagen WHERE schueler_id=3 AND status='offen'");
  check(neueWV.length === 1 && neueWV[0].art === 'berichte_bis_termin_email' && neueWV[0].frist_datum === '2026-04-29', 'Genau eine neue offene WV zum nacherfassten Ergebnis');
  // c) Jüngere WV bleibt unberührt, wenn die Nacherfassung ÄLTER ist
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (60,600,3,'post_an_rp','2026-07-01','offen')`);
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,durchgefuehrt_datum,status,bemerkung) VALUES (9,'2025-11-05','2025-11-05','durchgefuehrt','Nacherfassung')`);
  NE.erfasseAzubi(9, s3, { ergebnis: 'in_ordnung', codes: '', bemerkung: '', wvDate: '', fehltageGesamt: null, bisKW: 0 }, '2025-11-05', 'Nach Erfasser');
  check(App.scalar('SELECT status FROM wiedervorlagen WHERE id=60') === 'offen', 'WV einer JÜNGEREN Durchsicht bleibt bei rückdatierter Nacherfassung offen');
}

console.log('\n══ C7: PDF-Auswahl und Unterschrift ══');
{
  check(/TerminSeite\.oeffnen\(tid, fertig \? 'export' : 'nachbereitung'\)/.test(K_SRC) && /exportTerminPDF\(\$\{id\}, \[\$\{mangel\.join\(','\)\}\]\)/.test(read('src/js/modules/termin-seite.js')), 'Nach dem Abschluss weiter zur Termin-Seite; dort Bögen nur mit Beanstandung');
  check(/exportTerminPDF\(terminId, nurIds\)/.test(read('src/js/modules/planung.js')), 'exportTerminPDF filtert nach Auswahl');
  check(/ke\?\.pruefer \|\| termin\.pruefer \|\| ke\?\.geaendert_von/.test(read('src/js/modules/pdf-export.js')), 'Unterschrift im Bogen = Prüfer des Ergebnisses, nicht letzter Schreiber');
  check(/ke\.pruefer \|\| ke\.geaendert_von \|\| termin\?\.pruefer/.test(K_SRC), 'Archiv-Snapshot übernimmt den Prüfer des Ergebnisses');
  // Migrations-Parität für die neue Spalte
  const diskDb = new SQL.Database();
  diskDb.run(`CREATE TABLE kontrollergebnisse (id INTEGER PRIMARY KEY AUTOINCREMENT, kontrolltermin_id INTEGER, schueler_id INTEGER, ergebnis TEXT DEFAULT '')`);
  for (const t of ['schueler','kontrolltermine','berufsschulen','klassen','abschlussjahrgaenge','fachrichtungen','wiedervorlagen']) diskDb.run(`CREATE TABLE ${t} (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
  App._migrateDiskDb(diskDb);
  const cols = []; const st = diskDb.prepare('PRAGMA table_info(kontrollergebnisse)'); while (st.step()) cols.push(st.getAsObject().name); st.free();
  check(cols.includes('pruefer'), 'Spalte pruefer auch auf der Disk-Datenbank');
  diskDb.close();
  check((APP_SRC.match(/ADD COLUMN pruefer TEXT DEFAULT ''/g) || []).length >= 2 && /pruefer TEXT DEFAULT '',\n/.test(APP_SRC), 'Spalte pruefer in SCHEMA, migrateDB() und _migrateDiskDb()');
}

console.log('\n══ Stufe 2 (2): Prüferaufteilung, Ergebnis-Kürzel, heutige KW, Undo-Verlauf ══');
{
  const KW_SRC = read('src/js/modules/kw-nav.js');
  const KS_SRC = read('src/js/modules/keyboard-shortcuts.js');
  KH._viewMode = 'uebersicht';
  App._otherPositions = [];
  App.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id IN (100,200,300)");
  KH._bereich = null;
  check(KH._ersterOffenerIndex() === 0, 'Ohne Aufteilung: Nr. 1');
  KH._bereich = { von: 2, bis: 3 };
  check(KH._ersterOffenerIndex() === 1, 'Eigener Bereich #2–3 → Einstieg bei Nr. 2');
  KH._bereich = null;
  App._otherPositions = [{ pruefer: 'Kollege', terminId: 10, schuelerId: null, bereich: { von: 1, bis: 2 } }];
  check(KH._ersterOffenerIndex() === 2, 'Bereich des Kollegen #1–2 wird übersprungen → Nr. 3');
  KH._bereich = { von: 1, bis: 1 };
  check(KH._ersterOffenerIndex() === 0, 'Eigener Bereich schlägt den fremden (Überschneidung bewusst gewählt)');
  KH._bereich = null; App._otherPositions = [];
  check(/b: bereich && bereich\.von \? \[bereich\.von, bereich\.bis\] : null/.test(APP_SRC) && /bereich: Array\.isArray\(data\.b\)/.test(APP_SRC), 'Positionsdatei trägt den Bereich, Leser werten ihn aus');
  check(/saveAndRelease\(\) \{\n    this\.microSave\(\);\n  \},/.test(K_SRC), 'Azubi-Wechsel löscht die Positionsdatei nicht mehr (nur Überschreiben)');
  check(/if \(this\._bereich && this\.currentTerminId\) App\._writePositionFile\(pruefer, this\.currentTerminId, null/.test(K_SRC), 'Zurück in die Übersicht: Bereich bleibt für Kollegen sichtbar');
  // Ergebnis-Kürzel
  KH._viewMode = 'einzeln'; KH.currentIndex = 2;
  KH.setzeErgebnisKurz(2);
  check(App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=300') === 'nachholung_naechste_durchsicht', 'Shift+2 setzt „Nachholung"');
  KH.setzeErgebnisKurz(0);
  check(App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=300') === '', 'Shift+0 setzt zurück');
  check(/\/\^Digit\[0-6\]\$\/\.test\(e\.code\)/.test(KS_SRC) && /KontrolleHandler\.springeZuAktuellerKW\(\)/.test(KS_SRC), 'Tastenkürzel Shift+1–6 und J sind verdrahtet');
  // Nach „Fertig“ / „In Ordnung“: Standard zurück zur Übersicht (Hefte liegen nicht in Listenreihenfolge)
  {
    const alt = { renderUebersicht: KH.renderUebersicht, nextOffen: KH.nextOffen, saveAndRelease: KH.saveAndRelease };
    let uebersicht = 0, naechster = 0, frei = 0;
    KH.renderUebersicht = () => { uebersicht++; }; KH.nextOffen = () => { naechster++; }; KH.saveAndRelease = () => { frei++; };
    check(KH.weiterModus() === 'uebersicht', 'Standard: nach „Fertig“ zur Übersicht');
    KH._viewMode = 'einzeln'; KH.currentIndex = 2;
    KH.fertig();
    check(uebersicht === 1 && frei === 1 && naechster === 0 && KH._viewMode === 'uebersicht', '„Fertig“ schreibt/gibt frei und öffnet die Übersicht');
    KH._viewMode = 'einzeln'; App.currentView = 'kontrolle';
    KH.saveField('ergebnis', 'in_ordnung');
    check(uebersicht === 2 && naechster === 0, '„In Ordnung“ führt (Sandkasten: sofort) zur Übersicht, nicht zum nächsten Azubi');
    KH.weiterModusSetzen('naechster');
    check(KH.weiterModus() === 'naechster', 'Einstellung „zum nächsten offenen“');
    KH._viewMode = 'einzeln'; KH.fertig();
    check(naechster === 1, 'Dann geht „Fertig“ zum nächsten offenen Azubi');
    KH.weiterModusSetzen('bleiben'); KH._viewMode = 'einzeln'; KH.fertig();
    check(naechster === 1 && uebersicht === 2 && KH._viewMode === 'einzeln', '„hier bleiben“ wechselt die Ansicht nicht');
    KH.autoWeiterUmschalten();
    check(KH.weiterModus() === 'naechster', 'Umschalter wechselt zwischen nächster und Übersicht');
    App.uSet('weiter_nach', 'uebersicht');
    KH.saveField('ergebnis', '');
    Object.assign(KH, alt);
    check(/KontrolleHandler\.fertig\(\)/.test(K_SRC) && /✓ Fertig → Übersicht/.test(K_SRC) && /WEITER_MODI/.test(K_SRC), 'Fußzeile: „✓ Fertig → Übersicht“, Modus im ⋯-Menü');
  }
  // i.O. in der Einzelansicht markiert bis zur Vorwoche
  // (die Wochen von Azubi 1 im AJ 2 stammen ausschließlich aus dem
  //  „In Ordnung" der Einzelansicht in Abschnitt C3 – _markOK lief nur für 2 und 3)
  KH.currentIndex = 0;
  check(kwRow(1, 2, 10)?.geprueft === 1 && kwRow(1, 2, 36)?.geprueft === 1 && !kwRow(1, 2, 11), 'In Ordnung (Einzelansicht) markiert die Wochen bis zur Vorwoche als geprüft');
  check(/try \{ this\._markiereGeprueftBisVorwoche\(keId, s\.id\); \}/.test(K_SRC), 'saveField(in_ordnung) nutzt dieselbe Markierung wie der Schnellweg');
  // heutige KW
  const heute = new Date();
  const ziel = KH.springeZuAktuellerKW();
  const erwartet = App.ajKwFuerStichtag(1, heute, App._isoKW(heute));
  check(ziel && ziel.aj === erwartet.aj && ziel.kw === erwartet.kw, `Sprung zur heutigen KW (AJ ${ziel?.aj}, KW ${ziel?.kw})`);
  // Undo-Verlauf: nur Kontrolle, Beschreibung mit Azubi, leeren beim Terminwechsel
  check(/if \(App\.currentView !== 'kontrolle'\) return App\.toast\('Rückgängig gibt es nur in der Kontrolle/.test(KS_SRC), 'Strg+Z außerhalb der Kontrolle greift nicht');
  check(/UndoManager\.clear && UndoManager\.clear\(\)/.test(K_SRC) && /clear\(\) \{ this\._stack = \[\]; this\._redoStack = \[\]; \}/.test(read('src/js/modules/undo-manager.js')), 'Undo-Verlauf wird beim Terminwechsel geleert');
  KH._kwModalContext = null;
  KWNav.persistCodes(100, 1, 44, 'A', 0, 1, false);
  KH.saveKWOk(100, 1, 44);
  check(/– Erst$/.test(UndoManager.last().desc), `Undo-Beschreibung nennt den Azubi (${UndoManager.last().desc})`);
  check(/const zu = this\._ajZustand\.has\(nr\)/.test(K_SRC) && /frueher && !maengelCount && geprueftCount >= activeCount/.test(K_SRC), 'Frühere, vollständig geprüfte Ausbildungsjahre sind eingeklappt');
}

console.log('\n══ Sticky-Kopf der Einzelansicht ══');
{
  check(/id="azubiSticky"/.test(K_SRC) && /<span class="as-nr">#\$\{this\.currentIndex \+ 1\}\/\$\{total\}<\/span>/.test(K_SRC) && /c\.innerHTML = `\$\{stickyHtml\}\$\{kwLegendHtml\}/.test(K_SRC), 'Aktueller Azubi steht in einem Sticky-Kopf über der Legende (Nr., Name, Ergebnis, Betrieb/Klasse, Navigation)');
  const CSS = read('src/css/styles.css');
  check(/\.azubi-sticky \{[\s\S]*position: sticky;[\s\S]*z-index: 21;/.test(CSS) && /top: 33px; \/\* unter dem Azubi-Kopf \*\//.test(CSS), 'Legende klebt unter dem Azubi-Kopf');
}

console.log('\n══ 1.1 / 1.5 „geführt / nicht geführt“ mit Hinweis in der Bemerkung ══');
{
  const H11 = App.HINWEISE_NICHT_GEFUEHRT.p_1_1_gefuehrt, H15 = App.HINWEISE_NICHT_GEFUEHRT.p_1_5_gefuehrt;
  check(/^1\.1 /.test(H11) && /nicht geführt/.test(H11) && /^1\.5 /.test(H15) && /Zusammenstellung/.test(H15) && H11.length < 60 && /anzukreuzen|kreuzen Sie/.test(App.HINWEISE_MAIL.p_1_1_gefuehrt.nein), 'Beide Hinweistexte vorhanden und klar zugeordnet (kurz in der Bemerkung, ausformuliert für Schreiben)');
  // Reine Textlogik
  const b = App.bemerkungMitHinweis;
  check(b.call(App, '', 'p_1_1_gefuehrt', 'nein') === H11, 'Leere Bemerkung: Hinweis wird eingesetzt');
  check(b.call(App, 'Sauber geführt', 'p_1_1_gefuehrt', 'nein') === 'Sauber geführt\n' + H11, 'Vorhandener Text bleibt, Hinweis kommt auf eine eigene Zeile');
  check(b.call(App, b.call(App, 'X', 'p_1_1_gefuehrt', 'nein'), 'p_1_1_gefuehrt', 'nein') === 'X\n' + H11, 'Zweimal „nicht geführt“ ergibt den Hinweis nur einmal');
  check(b.call(App, 'X\n' + H11, 'p_1_1_gefuehrt', 'ja') === 'X', '„geführt“ entfernt den Hinweis, der Rest bleibt');
  check(b.call(App, 'X\n' + H11, 'p_1_1_gefuehrt', '') === 'X', 'Zurück auf „–“ entfernt den Hinweis ebenfalls');
  const handgeaendert = H11.replace('wird nicht', 'wird leider nicht');
  check(b.call(App, handgeaendert, 'p_1_1_gefuehrt', 'ja') === handgeaendert, 'Von Hand geänderte Fassung wird nicht angetastet');
  check(b.call(App, 'A\n' + H11 + '\n' + H15, 'p_1_1_gefuehrt', 'ja') === 'A\n' + H15, 'Die Hinweise zu 1.1 und 1.5 sind unabhängig voneinander');

  // Über die echte Eingabe (saveField) am Azubi 2
  KH.currentIndex = 1;
  KH._pruefeAbgeschlossen = () => true;
  const ke = () => App.query('SELECT * FROM kontrollergebnisse WHERE id=200')[0];
  App.run("UPDATE kontrollergebnisse SET bemerkung='Wochenberichte knapp', p_1_1_gefuehrt='', p_1_5_gefuehrt='' WHERE id=200");
  elems.keBemerkung = { value: 'Wochenberichte knapp' };
  KH.saveField('p_1_1_gefuehrt', 'nein');
  check(ke().p_1_1_gefuehrt === 'nein', '1.1 „nicht geführt“ wird gespeichert');
  check(ke().bemerkung === 'Wochenberichte knapp\n' + H11, 'Hinweis steht in der Bemerkung, eigener Text bleibt davor');
  check(elems.keBemerkung.value === ke().bemerkung, 'Das Bemerkungsfeld auf dem Bildschirm zeigt den neuen Text sofort');
  KH.saveField('p_1_5_gefuehrt', 'nein');
  check(ke().bemerkung === 'Wochenberichte knapp\n' + H11 + '\n' + H15, '1.5 „nicht geführt“ ergänzt den zweiten Hinweis');
  UndoManager.undo();
  check(ke().p_1_5_gefuehrt === '' && ke().bemerkung === 'Wochenberichte knapp\n' + H11, 'Rückgängig nimmt Wert UND Hinweis zurück');
  UndoManager.redo();
  check(ke().p_1_5_gefuehrt === 'nein' && ke().bemerkung.endsWith(H15), 'Wiederholen setzt beides erneut');
  KH.saveField('p_1_1_gefuehrt', 'ja');
  check(ke().p_1_1_gefuehrt === 'ja' && !ke().bemerkung.includes(H11) && ke().bemerkung.includes(H15), '„geführt“ entfernt nur den Hinweis zu 1.1');
  // „Alle OK“
  KH.setAllPflichtOK();
  check(ke().p_1_1_gefuehrt === 'ja' && ke().p_1_5_gefuehrt === 'ja', '„Alle OK“ setzt beide auf „geführt“');
  check(ke().bemerkung === 'Wochenberichte knapp', '„Alle OK“ räumt die Hinweise aus der Bemerkung');
  // „In Ordnung“ füllt nur leere Felder, überschreibt nie ein „nicht geführt“
  App.run("UPDATE kontrollergebnisse SET ergebnis='', p_1_1_gefuehrt='', p_1_5_gefuehrt='nein' WHERE id=200");
  KH.nextOffen = () => {};
  KH.saveField('ergebnis', 'in_ordnung');
  check(ke().p_1_1_gefuehrt === 'ja', '„In Ordnung“ setzt ein leeres Feld auf „geführt“');
  check(ke().p_1_5_gefuehrt === 'nein', '„In Ordnung“ überschreibt ein bewusstes „nicht geführt“ NICHT');
  App.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id=200");
  // Schema an den drei Pflichtstellen
  const schema = APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1];
  check(/p_1_1_gefuehrt TEXT/.test(schema) && /p_1_5_gefuehrt TEXT/.test(schema), 'SCHEMA enthält beide Spalten');
  check(/keCols\.includes\('p_1_1_gefuehrt'\)/.test(APP_SRC) && /keCols\.includes\('p_1_5_gefuehrt'\)/.test(APP_SRC), 'migrateDB() zieht beide nach');
  const disk = APP_SRC.split('_migrateDiskDb(diskDb) {')[1].split('\n  },')[0];
  check(/ADD COLUMN p_1_1_gefuehrt/.test(disk) && /ADD COLUMN p_1_5_gefuehrt/.test(disk), '_migrateDiskDb() zieht beide nach');
  // Archiv und PDF
  check(/g_1_1: ke\.p_1_1_gefuehrt/.test(K_SRC) && /g_1_1: ke\.p_1_1_gefuehrt/.test(NE_SRC), 'Archiv (Kontrolle und Nacherfassung) hält den Wert fest');
  check(/wert\('p_1_1_gefuehrt', ke\.p_1_1_gefuehrt\)/.test(read('src/js/modules/pdf-export.js')) && App.pflichtLabel('p_1_1_gefuehrt', 'nein') === 'nicht geführt' && /App\.zusammenstellung\(ke\)/.test(read('src/js/modules/pdf-export.js')), 'Der Durchsichtsbogen (PDF) zeigt „geführt / nicht geführt“');
  // „nicht geführt“ zählt in der Zulassung als nicht erfüllt
  const voll = { p_1_1_ausbildungsplan: 'ja', p_1_4_auszubildende: '', p_1_5_bescheinigungen: 'ja', bescheinigungen_anzahl: 2, p_1_1_gefuehrt: '', p_1_5_gefuehrt: '' };
  check(KH.pflichtteileOK(voll, 2) === true, 'Pflichtteile erfüllt: 1.1 und 1.5 vorhanden, ÜBA erreicht (1.4 ist keine Zulassungsvoraussetzung)');
  check(KH.pflichtteileOK({ ...voll, p_1_1_gefuehrt: 'nein' }, 2) === false, '1.1 „nicht geführt“ → Pflichtteile nicht erfüllt');
  check(KH.pflichtteileOK({ ...voll, p_1_5_gefuehrt: 'nein' }, 2) === false, '1.5 „nicht geführt“ → Pflichtteile nicht erfüllt');
  check(KH.pflichtteileOK({ ...voll, p_1_1_gefuehrt: 'ja', p_1_5_gefuehrt: 'ja' }, 2) === true, '„geführt“ ändert nichts am erfüllten Stand');
  check(KH.pflichtteileOK({ ...voll, bescheinigungen_anzahl: 1 }, 2) === false, 'Zu wenig ÜBA → nicht erfüllt');
  const KSRC = read('src/js/modules/kontrolle.js');
  check((KSRC.match(/this\.zulassungsBefund\(s, ke\)/g) || []).length === 4 && (KSRC.match(/this\.pflichtteileOK\(ke, reqUBA\)/g) || []).length === 1 && !/p_1_5_bescheinigungen === 'ja' && \(ke\.bescheinigungen_anzahl\|\|0\) >= reqUBA/.test(KSRC), 'Übersicht und Druck nutzen denselben Befund (keine zweite Formel)');
  check(/data-field="\$\{name\}"/.test(K_SRC) && /gefuehrtOptHtml\('p_1_1_gefuehrt'/.test(K_SRC) && /id="keZusammenstellung"/.test(K_SRC) && /KontrolleHandler\.zusammenstellungSetzen\(this\.value\)/.test(K_SRC), 'Beide Auswahlfelder stehen in der Eingabemaske (1.5 als eine Auswahl „Zusammenstellung“)');
  KH.currentIndex = 0;
}

console.log('\n══ UI-Paket 1: Kontrolltag ══');
{
  const V_SRC = read('src/js/modules/views.js');
  const CSS = read('src/css/styles.css');
  check(/id="terminWahlKurz" style="display:none"/.test(V_SRC) && /id="terminWahlVoll"/.test(V_SRC) && /id="selKontrolltermin"/.test(V_SRC), 'Terminwahl: Karte mit kurzer Zeile und voller Auswahl, Auswahl bleibt im DOM');
  check(/_terminZeile\(\) \{/.test(K_SRC) && /terminWechseln\(\) \{/.test(K_SRC) && (K_SRC.match(/this\._terminZeile\(\);/g) || []).length >= 2 && /this\.terminWechseln\(\);/.test(K_SRC), 'Nach dem Laden schrumpft die Terminwahl auf eine Zeile, „Termin wechseln“ klappt sie auf');
  check(/_terminAktionen\(t, fremde\) \{/.test(K_SRC) && /Workflows\.emailSchule\(\$\{tid\}\)/.test(K_SRC) && /Workflows\.seriendruckBetriebe\(\$\{tid\}\)/.test(K_SRC) && /PlanungHandler\.fremdeAemter\(\$\{tid\}\)/.test(K_SRC) && /PlanungHandler\.exportTerminPDF\(\$\{tid\}\)/.test(K_SRC) && /KontrolleHandler\.printUebersicht\(\$\{tid\}\)/.test(K_SRC), 'Termin-Menü: Anfrage/Ergebnisse, Betriebe, Ämter, PDFs, Druck – keine Funktion verloren');
  check(/_menue\(titel, eintraege, title, klasse\) \{ return App\.menue\(/.test(K_SRC) && /details class="aktionen-menue/.test(APP_SRC) && /this\.closest\('details'\)\.removeAttribute\('open'\)/.test(APP_SRC) && /\.aktionen-menue\.oben \.menue-liste \{ top: auto; bottom: calc\(100% \+ 4px\); \}/.test(CSS), 'Aufklappmenü: <details> im Kern (App.menue), schließt beim Klick, kann nach oben öffnen');
  check(/_terminMenue\(termin\) \{/.test(K_SRC) && /this\._menue\('Termin', this\._terminMenue\(t\)/.test(K_SRC) && !/this\._menue\('Weitere Aktionen'/.test(K_SRC) && /KontrolleHandler\.quickSetAllAnwesend\(true\)/.test(K_SRC) && /KontrolleHandler\.markOffeneOK\(\)/.test(K_SRC) && /KontrolleHandler\.showAddSchueler\(\)/.test(K_SRC) && /\.\.\.this\._terminAktionen\(termin, fremdeCount\)/.test(K_SRC), 'EIN Menü „Termin ▾“ in der Terminzeile: Sammelaktionen und Termin-Aktionen (kein zweites „Weitere Aktionen“)');
  check(!/Nach FR gruppieren<\/button>/.test(K_SRC) && !/_groupByFR/.test(K_SRC) && /id="uebGruppe"/.test(K_SRC) && /\['fachrichtung', 'Fachrichtung'\]/.test(K_SRC), 'Gruppierung (auch nach Fachrichtung) über die Leiste „Gruppieren“ statt Kopfknopf/Menüeintrag');
  check((K_SRC.match(/KontrolleHandler\.abschliessen\(\)/g) || []).length === 2 && !/▤ Alle als PDF<\/button>/.test(K_SRC), 'Abschließen bleibt der Hauptknopf (Übersicht und Fortschritt), PDF-Knopf daneben entfällt');
  check(!/<!-- Prüfer \+ Suche \+ Live-Sync -->/.test(K_SRC) && !/← Topbar<\/span>/.test(K_SRC) && /id="kontrolleSearch"/.test(K_SRC) && /id="livePrueferBar"/.test(K_SRC) && /id="syncPulse"/.test(K_SRC), 'Prüfer-Karte entfällt (Prüfer steht in der Kopfzeile); Suche, Live-Anzeige und Kollegen-Positionen bleiben');
  check(/App\.uGet\('legend_hidden', '0'\) !== '0'/.test(K_SRC) && /legendeUmschalten\(an\) \{/.test(K_SRC) && /onclick="KontrolleHandler\.legendeUmschalten\(\)" title="Mängelcodes und Tastenkürzel ein-\/ausblenden"[^>]*>\?<\/button>/.test(K_SRC) && !/kwLegendShow/.test(K_SRC), 'Kürzel-Leiste standardmäßig aus, „?“ im Azubi-Kopf blendet sie ein');
  check(/aspect-ratio: 2 \/ 1;/.test(CSS) && /\.kw-cell \{\n  aspect-ratio: 2 \/ 1;/.test(CSS), 'Rasterzellen halb so hoch wie breit');
  check(/const kuenftig = hatDatum && jahr\.index > jetztIdx && !geprueftCount && !maengelCount;/.test(K_SRC) && /\|\| kuenftig\)/.test(K_SRC) && /class="card-header aj-kopf"[^>]*onclick="KontrolleHandler\.toggleAJ\(\$\{nr\}, \$\{zu \? 'true' : 'false'\}\)"/.test(K_SRC) && /Künftiges Ausbildungsjahr – noch keine geprüfte Woche\./.test(K_SRC), 'Künftige Jahre ohne geprüfte Woche eingeklappt, Kopf klickbar');
  check(/onclick="event\.stopPropagation\(\)"/.test(K_SRC) && /display:\$\{zu \? 'none' : 'flex'\}/.test(K_SRC), 'Bereichsauswahl nur im aufgeklappten Jahr, Klick darauf klappt nicht zu');
  check(/<div class="ke-leiste" id="lockableLeiste"/.test(K_SRC) && /id="keBemerkung"/.test(K_SRC) && /id="wvSection" class="ke-wv"/.test(K_SRC) && /id="wvDatum"/.test(K_SRC) && /name="ergebnis"/.test(K_SRC) && /class="erg-pill/.test(K_SRC), 'Feste Leiste unten: Ergebnis-Pillen, Bemerkung, Wiedervorlage (Kennungen für Kürzel und saveField unverändert)');
  check(/\.ke-leiste \{ position: sticky; bottom: calc\(-1 \* var\(--gutter-unten\)\);/.test(CSS) && /\.erg-pill:has\(input:checked\)/.test(CSS), 'Leiste haftet am unteren Rand, gewählte Pille hebt sich ab');
  check(/‹ Zurück<\/button>/.test(K_SRC) && /'✓ Fertig, nächster offener'/.test(K_SRC) && /onclick="KontrolleHandler\.fertig\(\)"/.test(K_SRC) && /Weiter ›<\/button>/.test(K_SRC) && !/Freigeben<\/button>/.test(K_SRC) && /Freigeben ohne Wechsel/.test(K_SRC) && /PDFExport\.generateSingle\(\$\{this\.currentTerminId\},\$\{s\.id\}\)/.test(K_SRC), 'Fußzeile: drei Knöpfe; PDFs und Freigeben ohne Wechsel im ⋯-Menü');
  check(/\['lockableContent', 'lockableLeiste'\]\.forEach/.test(K_SRC) && (K_SRC.match(/\['lockableContent', 'lockableLeiste'\]/g) || []).length === 2, 'Sperre durch Kollegen deckt auch die feste Leiste ab');
  check(/id="keGesichert"/.test(K_SRC) && /id="quickNavGrid"/.test(K_SRC) && /data-sync-progress-bar/.test(K_SRC) && /id="fehlGesamt"/.test(K_SRC) && /id="fehlPauschalAnzeige"/.test(K_SRC) && /fehlSumAj\$\{j\.nr\}_display/.test(K_SRC), 'Kennungen für Live-Sync, Verlustschutz und Fehltage bleiben erhalten');
  check(/const sel = document\.getElementById\('selKontrolltermin'\);\n    if \(sel\) \{\n      \/\/ Aktuellen Termin vorwählen/.test(K_SRC), '„Termin wechseln“ wählt den aktuellen Termin vor');
  const toc = [...V_SRC.match(/const helpSections = \[([^\]]*)\]/)[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
  const ids = [...V_SRC.matchAll(/id="help_(\d+)"/g)].map(m => +m[1]);
  check(!toc.includes('Azubi-Dashboard') && !toc.includes('Azubi-Rechner & Tarife') && !toc.includes('Phasen-Editor') && toc.includes('Azubis und Stammdaten') && /<h4 class="help-untertitel">[^<]*Ausbildungsverlauf \(Phasen\)<\/h4>/.test(V_SRC), 'Hilfe-Inhaltsverzeichnis ohne entfernte Module, Ausbildungsverlauf als Abschnitt unter Azubis und Stammdaten');
  check(toc.length === ids.length && ids.every((n, i) => n === i) && !/⇄ Phasen-Editor/.test(V_SRC) && /Import-Schutz:/.test(V_SRC), `Jeder Eintrag hat genau ein Kapitel (${toc.length}), Kapitel fortlaufend nummeriert`);
  check(APP_SRC.includes("kontrolle: 'help_5', nacherfassung: 'help_3', wiedervorlagen: 'help_6', berichte: 'help_7', einstellungen: 'help_10', wartung: 'help_10'"), 'Kontexthilfe zeigt auf die neu nummerierten Kapitel');
}

console.log('\n══ Automatische Bemerkung: fehlende Pflichtteile und Mängel-Codes ══');
{
  KH._pruefeAbgeschlossen = () => true;
  KH.nextOffen = () => {};
  const F11 = App.HINWEISE_PFLICHT_FEHLT.p_1_1_ausbildungsplan, F15 = App.HINWEISE_PFLICHT_FEHLT.p_1_5_bescheinigungen, G11 = App.HINWEISE_NICHT_GEFUEHRT.p_1_1_gefuehrt;
  check(/^1\.1 Ausbildungsplan fehlt\.$/.test(F11) && /^1\.4 .*fehlen\.$/.test(App.HINWEISE_PFLICHT_FEHLT.p_1_4_auszubildende) && /^1\.5 .*fehlt\.$/.test(F15) && /^1\.6 .*fehlen\.$/.test(App.HINWEISE_PFLICHT_FEHLT.f_1_6_ausbildungsbetrieb), 'Texte für 1.1, 1.4, 1.5 und 1.6 „fehlt“ vorhanden (kurz)');
  check(App.HINWEISE_CODES.F === 'Fehlende Tagesberichte nachholen' && /Auszubildenden nachholen/.test(App.HINWEISE_CODES.A) && /Ausbilders/.test(App.HINWEISE_CODES.B) && ['C', 'D', 'E', 'G'].every(c => App.HINWEISE_CODES[c]) && !App.HINWEISE_CODES.H && !App.HINWEISE_CODES.I, 'Texte je Mängel-Code A–G (H Fehltage und I Sonstiges ohne Satz)');
  // Reine Textlogik
  check(App.autoHinweisPflicht('p_1_1_ausbildungsplan', 'nein') === F11 && App.autoHinweisPflicht('p_1_1_ausbildungsplan', 'nicht_vorhanden') === F11 && App.autoHinweisPflicht('p_1_1_ausbildungsplan', 'ja') === null && App.autoHinweisPflicht('p_1_1_gefuehrt', 'nein') === G11, '„nein“ und „nicht vorhanden“ ergeben den Satz, „ja“ keinen');
  // Code C gilt auch für die überbetriebliche Ausbildung (Dez. 2026): neuer
  // Wortlaut, der frühere Satz wird weiter als automatische Zeile erkannt
  {
    const C_NEU = 'Berufsschul-/ÜBA-Themen nachtragen', C_ALT = 'Berufsschulthemen nachtragen';
    check(App.HINWEISE_CODES.C === C_NEU && App.autoHinweisStamm('C') === C_NEU && App.autoHinweisStaemme('C').join('|') === C_NEU + '|' + C_ALT, 'Autotext zu Code C: „Berufsschul-/ÜBA-Themen nachtragen“, alter Wortlaut bleibt erkennbar');
    check(App._autoZeileKey(C_NEU + ' (1 Woche: AJ 2: KW 40)') === 'C' && App._autoZeileKey(C_ALT + ' (1 Woche: AJ 2: KW 40)') === 'C' && App._autoZeileKey(C_ALT) === 'C' && App._autoZeileKey(C_ALT + ' und mehr') === null, 'Alte und neue Zeile gelten als automatisch, ein von Hand ergänzter Satz nicht');
    check(App.bemerkungMitAutoZeilen('Notiz\n' + C_ALT + ' (1 Woche: AJ 2: KW 40)', { C: C_NEU + ' (2 Wochen: AJ 2: KW 40, 41)' }) === 'Notiz\n' + C_NEU + ' (2 Wochen: AJ 2: KW 40, 41)', 'Beim Nachziehen ersetzt die neue Fassung die alte – keine doppelte Zeile');
    check(App.bemerkungMitAutoZeilen('Notiz\n' + C_ALT + ' (1 Woche: AJ 2: KW 40)', { C: null }) === 'Notiz', 'Code entfernt: auch die alte Zeile verschwindet');
    check(App.hinweisCodeZeile([{ ausbildungsjahr: 2, kalenderwoche: 40, maengel_codes: 'C' }], 'C').startsWith(C_NEU + ' ('), 'Zeile mit Wochen nutzt den neuen Wortlaut (Bemerkung und Schreiben an den Betrieb)');
    const K = read('src/js/modules/kontrolle.js'), W = read('src/js/modules/workflows.js'), P = read('src/js/modules/pdf-export.js'), V = read('src/js/modules/views.js');
    check(/\{ code: 'C', label: 'Berufsschul-\/ÜBA-Themen' \}/.test(K) && /'Unterschrift Ausbilder','Berufsschul-\/ÜBA-Themen','Wetter'/.test(K), 'Kürzel-Leiste und KW-Fenster: C = Berufsschul-/ÜBA-Themen');
    check(/C: 'Berufsschul-\/ÜBA-Themen fehlen'/.test(W) && /'Berufsschul- und ÜBA-Themen eingetragen'/.test(W) && /C:'Berufsschul-\/ÜBA-Themen'/.test(P), 'Schreiben, Checkliste und Legende des Bogens nennen beides');
    check(/<strong>C<\/strong><span>Berufsschulthemen oder Themen der überbetrieblichen Ausbildung \(ÜBA\) fehlen/.test(V), 'Hilfe erklärt Code C für Berufsschule und ÜBA');
    check(![K, W, P].some(x => /'Berufsschulthemen/.test(x)), 'Keine alte Beschriftung mehr in Durchsicht, Schreiben und Bogen');
  }
  const t1 = App.bemerkungMitAutoZeilen('Eigener Text', { p_1_5_bescheinigungen: F15 });
  const t2 = App.bemerkungMitAutoZeilen(t1, { p_1_1_ausbildungsplan: F11 });
  check(t2 === 'Eigener Text\n' + F11 + '\n' + F15, 'Automatische Zeilen stehen hinter dem eigenen Text in fester Reihenfolge (1.1 vor 1.5)');
  check(App.bemerkungMitAutoZeilen(t2, { p_1_1_ausbildungsplan: null }) === 'Eigener Text\n' + F15, 'Schlüssel mit null entfernt nur seine Zeile');
  check(App.bemerkungMitAutoZeilen('Eigener Text\n' + F15, { F: 'Fehlende Tagesberichte nachholen (2 Wochen: AJ 1: KW 40, 41)' }).endsWith(F15 + '\nFehlende Tagesberichte nachholen (2 Wochen: AJ 1: KW 40, 41)'), 'Code-Zeile mit Wochen in Klammern hinter den Pflichtteil-Zeilen');
  check(App.bemerkungMitAutoZeilen('Fehlende Tagesberichte nachholen (2 Wochen: AJ 1: KW 40, 41)\nNotiz', { F: 'Fehlende Tagesberichte nachholen (3 Wochen: AJ 1: KW 40, 41, 43)' }) === 'Notiz\nFehlende Tagesberichte nachholen (3 Wochen: AJ 1: KW 40, 41, 43)', 'Geänderte Wochenliste ersetzt die alte Zeile (erkannt am Stamm + Klammer)');
  check(App.bemerkungMitAutoZeilen('Fehlende Tagesberichte nachholen – bitte bis Freitag', { F: null }) === 'Fehlende Tagesberichte nachholen – bitte bis Freitag', 'Von Hand ergänzter Satz gilt als eigener Text und bleibt');
  check(App.bemerkungMitHinweis('X\n' + G11, 'p_1_1_gefuehrt', 'ja') === 'X' && App.bemerkungMitHinweis('X', 'p_1_1_gefuehrt', 'nein') === 'X\n' + G11, 'Alter Weg bemerkungMitHinweis läuft über dieselbe Logik');
  // Über die Eingabe (Azubi 2, KE 200)
  KH.currentIndex = 1;
  const ke = () => App.query('SELECT * FROM kontrollergebnisse WHERE id=200')[0];
  App.run("UPDATE kontrollergebnisse SET bemerkung='', ergebnis='', p_1_1_ausbildungsplan='', p_1_1_gefuehrt='', p_1_5_bescheinigungen='', p_1_5_gefuehrt='', p_1_4_auszubildende='', f_1_6_ausbildungsbetrieb='' WHERE id=200");
  App.run('DELETE FROM kw_status WHERE schueler_id=2');
  elems.keBemerkung = { value: '' };
  KH.saveField('p_1_1_ausbildungsplan', 'nein');
  check(ke().bemerkung === F11 && elems.keBemerkung.value === F11, 'Ausbildungsplan „nein“: Satz „fehlt“ steht in der Bemerkung und im Feld');
  KH.saveField('p_1_5_bescheinigungen', 'nicht_vorhanden');
  check(ke().bemerkung === F11 + '\n' + F15, '1.5 „nicht vorhanden“ ergänzt die zweite Zeile');
  UndoManager.undo();
  check(ke().p_1_5_bescheinigungen === '' && ke().bemerkung === F11, 'Rückgängig nimmt Wert und Zeile zurück');
  UndoManager.redo();
  KH.saveField('p_1_1_ausbildungsplan', 'ja');
  check(ke().bemerkung === F15, '„ja“ entfernt nur die Zeile zu 1.1');
  KH.setAllPflichtOK();
  check(ke().bemerkung === '' && ke().p_1_5_bescheinigungen === 'ja', '„Alle OK“ räumt auch die „fehlt“-Zeilen aus');
  // Mängel-Codes im Raster (Tasten, Modal, Undo laufen alle über persistCodes)
  App.run("UPDATE kontrollergebnisse SET bemerkung='Heft sauber' WHERE id=200");
  elems.keBemerkung.value = 'Heft sauber';
  KH.currentTerminId = 10;
  KWNav.persistCodes(200, 2, 40, 'F', 0, 2);
  let b = ke().bemerkung;
  check(/^Heft sauber\nFehlende Tagesberichte nachholen \(1 Woche: AJ 2: KW 40\)$/.test(b), `Code F in KW 40 → Zeile mit Ausbildungsjahr und Woche (${JSON.stringify(b)})`);
  check(elems.keBemerkung.value === b, 'Bemerkungsfeld auf dem Bildschirm wird sofort nachgeführt');
  KWNav.persistCodes(200, 2, 41, 'A,F', 0, 2);
  b = ke().bemerkung;
  check(/Unterschriften des\/der Auszubildenden nachholen \(1 Woche: AJ 2: KW 41\)/.test(b) && /Fehlende Tagesberichte nachholen \(2 Wochen: AJ 2: KW 40, 41\)/.test(b) && b.indexOf('Auszubildenden') < b.indexOf('Fehlende'), 'KW 41 mit A und F: A-Zeile neu, F-Zeile auf zwei Wochen erweitert, Reihenfolge A vor F');
  KWNav.persistCodes(200, 1, 50, 'F', 0, 2);
  check(/Fehlende Tagesberichte nachholen \(3 Wochen: AJ 1: KW 50 · AJ 2: KW 40, 41\)/.test(ke().bemerkung), 'Woche im anderen Raster wird je Ausbildungsjahr gruppiert');
  KWNav.persistCodes(200, 2, 40, 'H', 1, 2);
  check(/Fehlende Tagesberichte nachholen \(2 Wochen: AJ 1: KW 50 · AJ 2: KW 41\)/.test(ke().bemerkung) && !/Fehltage/.test(ke().bemerkung), 'F entfernt (nur noch H): Woche verschwindet aus der Zeile, H erzeugt keine Zeile');
  KWNav.persistCodes(200, 2, 41, '', 0, 2);
  KWNav.persistCodes(200, 1, 50, '', 0, 2);
  check(ke().bemerkung === 'Heft sauber', 'Letzter Code weg → Zeilen verschwinden, eigener Text bleibt');
  // Ergebnis „Mängel“ zieht alle offenen Codes nach (auch aus früheren Durchsichten)
  db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,geprueft) VALUES (2,1,20,'B',1)");
  KH.saveField('ergebnis', 'nachholung_naechste_durchsicht');
  check(/Unterschriften des Ausbilders \/ der Ausbilderin nachholen \(1 Woche: AJ 1: KW 20\)/.test(ke().bemerkung), 'Mängel-Ergebnis übernimmt offene Codes früherer Wochen in die Bemerkung');
  UndoManager.undo();
  check(ke().bemerkung === 'Heft sauber' && ke().ergebnis === '', 'Undo des Ergebnisses nimmt die Zeilen wieder heraus');
  App.run("UPDATE kontrollergebnisse SET bemerkung='' WHERE id=200"); db.run('DELETE FROM kw_status WHERE schueler_id=2'); db.run('DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=200');
  check(/KontrolleHandler\.autoHinweiseCodesNachziehen\(keId, sid, betroffen\)/.test(read('src/js/modules/kw-nav.js')) && /Automatische Bemerkung:/.test(read('src/js/modules/views.js')), 'persistCodes zieht die Zeilen nach; Hilfe beschreibt die automatische Bemerkung');
  KH.currentIndex = 0;
}

console.log('\n══ 1.1 „Unterschrift fehlt“ und keine Doppelungen bei Haupt- und Unterpunkten ══');
{
  const F11 = App.HINWEISE_PFLICHT_FEHLT.p_1_1_ausbildungsplan, F15 = App.HINWEISE_PFLICHT_FEHLT.p_1_5_bescheinigungen;
  const G11 = App.HINWEISE_NICHT_GEFUEHRT.p_1_1_gefuehrt, U11 = App.HINWEISE_NICHT_GEFUEHRT.p_1_1_unterschrift, G15 = App.HINWEISE_NICHT_GEFUEHRT.p_1_5_gefuehrt;
  check(/^1\.1 Ausbildungsplan: Unterschrift fehlt\.$/.test(U11) && /Teil 1\.1/.test(App.HINWEISE_MAIL.p_1_1_unterschrift.nein) && /unterschreiben Sie/.test(App.HINWEISE_MAIL.p_1_1_unterschrift.nein), 'Satz „Unterschrift fehlt“ nennt Teil 1.1; die Fassung für Schreiben sagt, was zu tun ist');
  check(App.autoHinweisPflicht('p_1_1_unterschrift', 'nein') === U11 && App.autoHinweisPflicht('p_1_1_unterschrift', 'ja') === null && App.autoHinweisPflicht('p_1_1_unterschrift', '') === null, 'Nur „Unterschrift fehlt“ ergibt den Satz');
  check(App._autoZeileKey(U11) === 'p_1_1_unterschrift' && App._autoZeileKey(G11) === 'p_1_1_gefuehrt' && App._autoZeileKey(F11) === 'p_1_1_ausbildungsplan', 'Die drei Sätze zu 1.1 werden auseinandergehalten');
  const reihe = App.HINWEISE_REIHENFOLGE;
  check(reihe.indexOf('p_1_1_ausbildungsplan') < reihe.indexOf('p_1_1_gefuehrt') && reihe.indexOf('p_1_1_gefuehrt') < reihe.indexOf('p_1_1_unterschrift') && reihe.indexOf('p_1_1_unterschrift') < reihe.indexOf('p_1_4_auszubildende'), 'Reihenfolge: 1.1 fehlt · nicht geführt · Unterschrift fehlt · 1.4');
  check(App.HINWEISE_HAUPTPUNKT.p_1_1_unterschrift === 'p_1_1_ausbildungsplan' && App.HINWEISE_HAUPTPUNKT.p_1_1_gefuehrt === 'p_1_1_ausbildungsplan' && App.HINWEISE_HAUPTPUNKT.p_1_5_gefuehrt === 'p_1_5_bescheinigungen', 'Unterpunkte kennen ihren Hauptpunkt');
  check(JSON.stringify(App.hinweisFamilie('p_1_1_ausbildungsplan')) === JSON.stringify(['p_1_1_ausbildungsplan', 'p_1_1_gefuehrt', 'p_1_1_unterschrift']) && JSON.stringify(App.hinweisFamilie('p_1_1_unterschrift')) === JSON.stringify(['p_1_1_unterschrift']) && JSON.stringify(App.hinweisFamilie('p_1_4_auszubildende')) === JSON.stringify(['p_1_4_auszubildende']), 'Ein Hauptpunkt nimmt seine Unterpunkte mit, ein Unterpunkt nur sich');
  // Zentrale Regel
  let pfl = App.autoHinweisePflicht({ p_1_1_ausbildungsplan: 'ja', p_1_1_gefuehrt: 'nein', p_1_1_unterschrift: 'nein' });
  check(pfl.p_1_1_ausbildungsplan === null && pfl.p_1_1_gefuehrt === G11 && pfl.p_1_1_unterschrift === U11, 'Plan vorhanden: „nicht geführt“ und „Unterschrift fehlt“ stehen je einmal');
  pfl = App.autoHinweisePflicht({ p_1_1_ausbildungsplan: 'nein', p_1_1_gefuehrt: 'nein', p_1_1_unterschrift: 'nein', p_1_5_bescheinigungen: 'nicht_vorhanden', p_1_5_gefuehrt: 'nein' });
  check(pfl.p_1_1_ausbildungsplan === F11 && pfl.p_1_1_gefuehrt === null && pfl.p_1_1_unterschrift === null, 'Plan fehlt: nur der Satz „fehlt“, keine Sätze der Unterpunkte');
  check(pfl.p_1_5_bescheinigungen === F15 && pfl.p_1_5_gefuehrt === null, '1.5 fehlt: „nicht geführt“ entfällt ebenso');
  check(Object.values(App.autoHinweisePflicht({})).every(v => v === null) && Object.keys(App.autoHinweisePflicht({})).length === App.HINWEIS_PFLICHT_FELDER.length, 'Leeres Ergebnis: keine Sätze, alle Felder abgedeckt');
  // Über die echte Eingabe
  KH.currentIndex = 1; KH.currentTerminId = 10;
  KH._pruefeAbgeschlossen = () => true;
  const ke = () => App.query('SELECT * FROM kontrollergebnisse WHERE id=200')[0];
  const zeilen = () => ke().bemerkung.split('\n');
  App.run("UPDATE kontrollergebnisse SET bemerkung='Eigener Text', ergebnis='', p_1_1_ausbildungsplan='ja', p_1_1_gefuehrt='', p_1_1_unterschrift='', p_1_5_bescheinigungen='ja', p_1_5_gefuehrt='', p_1_4_auszubildende='', f_1_6_ausbildungsbetrieb='' WHERE id=200");
  elems.keBemerkung = { value: 'Eigener Text' };
  KH.saveField('p_1_1_unterschrift', 'nein');
  check(ke().p_1_1_unterschrift === 'nein' && ke().bemerkung === 'Eigener Text\n' + U11 && elems.keBemerkung.value === ke().bemerkung, '„Unterschrift fehlt“ wird gespeichert, Satz steht in Bemerkung und Feld');
  KH.saveField('p_1_1_gefuehrt', 'nein');
  check(ke().bemerkung === 'Eigener Text\n' + G11 + '\n' + U11, '„nicht geführt“ dazu: beide Sätze, feste Reihenfolge');
  KH.saveField('p_1_1_ausbildungsplan', 'nein');
  check(ke().bemerkung === 'Eigener Text\n' + F11, 'Hauptpunkt „nein“: nur noch der Satz „fehlt“ – Unterpunkt-Sätze verschwinden');
  check(ke().p_1_1_unterschrift === 'nein' && ke().p_1_1_gefuehrt === 'nein', 'Die Werte der Unterpunkte bleiben gespeichert');
  KH.saveField('p_1_1_unterschrift', 'ja');
  KH.saveField('p_1_1_unterschrift', 'nein');
  check(ke().bemerkung === 'Eigener Text\n' + F11, 'Unterpunkt ändern, solange der Plan fehlt: kein zusätzlicher Satz');
  UndoManager.undo(); UndoManager.undo();
  check(ke().bemerkung === 'Eigener Text\n' + F11 && ke().p_1_1_unterschrift === 'nein', 'Rückgängig der Unterpunkt-Änderungen lässt die Bemerkung unverändert');
  KH.saveField('p_1_1_ausbildungsplan', 'nicht_vorhanden');
  check(ke().bemerkung === 'Eigener Text\n' + F11 && zeilen().filter(z => z === F11).length === 1, '„nicht vorhanden“ statt „nein“: Satz bleibt genau einmal');
  KH.saveField('p_1_1_ausbildungsplan', 'ja');
  check(ke().bemerkung === 'Eigener Text\n' + G11 + '\n' + U11, 'Plan wieder vorhanden: Sätze der Unterpunkte kommen nach ihrem Wert zurück');
  UndoManager.undo();
  check(ke().p_1_1_ausbildungsplan === 'nicht_vorhanden' && ke().bemerkung === 'Eigener Text\n' + F11, 'Rückgängig stellt Wert und Bemerkung wieder her');
  UndoManager.redo();
  KH.saveField('p_1_1_unterschrift', 'ja');
  check(ke().bemerkung === 'Eigener Text\n' + G11, '„unterschrieben“ entfernt nur seinen Satz');
  // 1.5 mit Unterpunkt
  KH.saveField('p_1_5_gefuehrt', 'nein');
  KH.saveField('p_1_5_bescheinigungen', 'nein');
  check(ke().bemerkung === 'Eigener Text\n' + G11 + '\n' + F15 && !ke().bemerkung.includes(G15), '1.5 „nein“ mit „nicht geführt“: nur der Satz „fehlt“');
  KH.saveField('p_1_5_bescheinigungen', 'ja');
  check(ke().bemerkung === 'Eigener Text\n' + G11 + '\n' + G15, '1.5 wieder vorhanden: „nicht geführt“ steht wieder da');
  // Zulassung
  const voll = { p_1_1_ausbildungsplan: 'ja', p_1_5_bescheinigungen: 'ja', bescheinigungen_anzahl: 2, p_1_1_gefuehrt: '', p_1_5_gefuehrt: '', p_1_1_unterschrift: '' };
  check(KH.pflichtteileOK(voll, 2) === true && KH.pflichtteileOK({ ...voll, p_1_1_unterschrift: 'ja' }, 2) === true && KH.pflichtteileOK({ ...voll, p_1_1_unterschrift: 'nein' }, 2) === false, '„Unterschrift fehlt“ → Pflichtteile nicht erfüllt, „unterschrieben“ ändert nichts');
  // „Alle OK“ und „In Ordnung“
  KH.saveField('p_1_1_unterschrift', 'nein');
  KH.setAllPflichtOK();
  check(ke().p_1_1_unterschrift === 'ja' && ke().bemerkung === 'Eigener Text', '„Alle OK“ setzt „unterschrieben“ und räumt alle Sätze aus');
  App.run("UPDATE kontrollergebnisse SET ergebnis='', p_1_1_unterschrift='' WHERE id=200");
  KH.weiterModus = () => 'bleiben';
  KH.saveField('ergebnis', 'in_ordnung');
  check(ke().p_1_1_unterschrift === 'ja', '„In Ordnung“ setzt ein leeres Feld auf „unterschrieben“');
  App.run("UPDATE kontrollergebnisse SET ergebnis='', p_1_1_unterschrift='nein' WHERE id=200");
  KH.saveField('ergebnis', 'in_ordnung');
  check(ke().p_1_1_unterschrift === 'nein', '„In Ordnung“ überschreibt ein bewusstes „Unterschrift fehlt“ NICHT');
  // Altbestand mit Doppelung heilen
  const doppelt = 'Eigener Text\n' + F11 + '\n' + G11 + '\n' + U11 + '\n' + G15;
  check(App.bemerkungOhneDoppelungen(doppelt, { p_1_1_ausbildungsplan: 'nein', p_1_5_bescheinigungen: 'ja' }) === 'Eigener Text\n' + F11 + '\n' + G15, 'Altbestand: Unterpunkt-Sätze neben „fehlt“ fallen heraus, 1.5 bleibt');
  check(App.bemerkungOhneDoppelungen(doppelt, { p_1_1_ausbildungsplan: 'ja', p_1_5_bescheinigungen: 'ja' }) === doppelt && App.bemerkungOhneDoppelungen('  frei  \n\n\nText', { p_1_1_ausbildungsplan: 'nein' }) === '  frei  \n\n\nText', 'Ohne Doppelung bleibt die Bemerkung zeichengenau');
  const handU = U11 + ' Bitte bis Freitag.';
  check(App.bemerkungOhneDoppelungen(F11 + '\n' + handU, { p_1_1_ausbildungsplan: 'nein' }) === F11 + '\n' + handU, 'Von Hand ergänzter Satz gilt als eigener Text und bleibt');
  // Schema, Archiv, Bogen, Oberfläche
  const schema = APP_SRC.slice(APP_SRC.indexOf('CREATE TABLE IF NOT EXISTS kontrollergebnisse'));
  const disk = APP_SRC.slice(APP_SRC.indexOf('_migrateDiskDb(diskDb)'));
  check(/p_1_1_unterschrift TEXT/.test(schema) && /keCols\.includes\('p_1_1_unterschrift'\)/.test(APP_SRC) && /ADD COLUMN p_1_1_unterschrift/.test(disk), 'Spalte in SCHEMA, migrateDB() und _migrateDiskDb()');
  check(/'p_1_1_gefuehrt','p_1_1_unterschrift','p_1_4_auszubildende'/.test(APP_SRC), 'Zusammenführung nach Offline-Phase kennt das Feld (mergeColumns)');
  check(/u_1_1: ke\.p_1_1_unterschrift/.test(K_SRC) && /u_1_1: ke\.p_1_1_unterschrift/.test(NE_SRC) && /p\.u_1_1 === 'nein' \? ' – Unterschrift fehlt'/.test(K_SRC), 'Archiv (Kontrolle und Nacherfassung) hält den Wert fest und zeigt ihn');
  const PE = read('src/js/modules/pdf-export.js');
  check(App.pflichtLabel('p_1_1_unterschrift', 'nein') === 'Unterschrift fehlt' && /p_1_1_unterschrift/.test(PE) && /planDa && \(ke\?\.p_1_1_unterschrift === 'ja'/.test(PE), 'Durchsichtsbogen (PDF): „Unterschrift fehlt“ – Zusätze nur, wenn der Teil da ist');
  check(/unterschriftOptHtml\('p_1_1_unterschrift'/.test(K_SRC) && /data-haupt="\$\{haupt\}"/.test(K_SRC) && /\$\{gesperrt \? 'disabled' : ''\}/.test(K_SRC) && /\[data-haupt="\$\{field\}"\]/.test(K_SRC), 'Auswahl in der Eingabemaske; Unterpunkte gesperrt, solange der Hauptpunkt fehlt');
  check(/App\.autoHinweisePflicht\(a\.ke, null, 'mail'\)/.test(read('src/js/modules/workflows.js')) && /App\.bemerkungOhneDoppelungen\(ke\.bemerkung, ke\)/.test(K_SRC), 'Anschreiben und Öffnen der Durchsicht nutzen dieselbe Regel');
  App.run("UPDATE kontrollergebnisse SET bemerkung='', ergebnis='', p_1_1_ausbildungsplan='', p_1_1_gefuehrt='', p_1_1_unterschrift='', p_1_5_bescheinigungen='', p_1_5_gefuehrt='' WHERE id=200"); db.run('DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=200');
  KH.currentIndex = 0;
}

console.log('\n══ Höhe der Ergebnisleiste: Bemerkung wächst, Griff, gemerkte Höhe ══');
{
  check(/<div class="ke-griff" id="keGriff" role="separator" aria-orientation="horizontal" tabindex="0" aria-label="/.test(K_SRC), 'Griff an der Oberkante der Leiste, per Tastatur erreichbar und beschriftet');
  check(/oninput="KontrolleHandler\.bemerkungWachsen\(this\)"/.test(K_SRC) && !/onfocus="this\.rows=3"/.test(K_SRC) && !/onblur="this\.rows=1"/.test(K_SRC), 'Bemerkungsfeld wächst beim Tippen statt beim Fokus auf drei Zeilen zu springen');
  check(/try \{ this\._leisteInit\(\); \} catch\(e\) \{\}/.test(K_SRC) && /griff\.addEventListener\('pointerdown'/.test(K_SRC) && /griff\.addEventListener\('dblclick'/.test(K_SRC) && /e\.key === 'ArrowUp' \|\| e\.key === 'ArrowDown'/.test(K_SRC), 'Nach jedem Neuzeichnen verdrahtet: Ziehen, Doppelklick, Pfeiltasten');
  const CSS = read('src/css/styles.css');
  check(/\.ke-griff \{ height: 12px;[^}]*cursor: row-resize;/.test(CSS) && /\.ke-griff \{ display: none; \}/.test(CSS.split('@media (max-height: 720px), (max-width: 720px)')[1].split('}\n}')[0] + '}'), 'Griff gestaltet wie der Sidebar-Griff, bei kleinen Fenstern (statische Leiste) ausgeblendet');
  // Automatik: so hoch wie der Text, bis zum Deckel
  const feld = (scroll) => ({ style: {}, scrollHeight: scroll, value: '' });
  App.uSet('leiste_h', '');
  let f = feld(20); KH.bemerkungWachsen(f);
  check(f.style.height === KH.LEISTE_BEM_MIN + 'px' && f.style.overflowY === 'hidden', 'Eine Zeile: Mindesthöhe');
  f = feld(80); KH.bemerkungWachsen(f);
  check(f.style.height === '80px', 'Mehr Text: Feld wächst auf den Text');
  f = feld(400); KH.bemerkungWachsen(f);
  check(f.style.height === KH.LEISTE_BEM_AUTO_MAX + 'px' && f.style.overflowY === 'auto', 'Sehr viel Text: Deckel der Automatik, Rest scrollt im Feld');
  // Gemerkte Höhe je Person, mit Grenzen
  sandbox.window.innerHeight = 900;
  check(KH.leisteHoeheSetzen(240) === 240 && App.uGet('leiste_h', '') === '240', 'Gezogene Höhe wird je Person gemerkt');
  f = feld(20); KH.bemerkungWachsen(f);
  check(f.style.height === '240px' && f.style.overflowY === 'auto', 'Gemerkte Höhe gilt auch bei wenig Text');
  check(KH.leisteHoeheSetzen(2000) === 450, 'Nie mehr als die halbe Fensterhöhe');
  check(KH.leisteHoeheSetzen(5) === KH.LEISTE_BEM_MIN, 'Nie unter eine Zeile');
  check(KH.leisteHoeheSetzen(0) === 0 && App.uGet('leiste_h', '') === '', 'Zurücksetzen = automatisch');
  f = feld(80); KH.bemerkungWachsen(f);
  check(f.style.height === '80px', 'Nach dem Zurücksetzen wieder Textgröße');
  KH.bemerkungWachsen({ value: 'x' });
  check(true, 'Feld ohne Stil (Test-Attrappe) stürzt nicht ab');
  check(/Höhe der Ergebnisleiste:/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt Griff und gemerkte Höhe');
}

console.log('\n══ Wiedervorlage „nächste Durchsicht“ ohne Datum ══');
{
  KH.currentIndex = 2;
  App.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id=300"); db.run('DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=300');
  check(KH._wvDefaultFuer('nachholung_naechste_durchsicht') === '' && KH._wvDefaultFuer('post_an_rp') !== '', 'Standardfrist: nächste Durchsicht ohne Datum, Post mit Datum');
  KH.saveField('ergebnis', 'nachholung_naechste_durchsicht');
  let wv = wvVon(300);
  check(wv.length === 1 && wv[0].frist_datum === '' && wv[0].status === 'offen', 'Ergebnis „nächste Durchsicht“ legt die WV ohne Datum an');
  KH.saveField('ergebnis', 'post_an_rp');
  wv = wvVon(300);
  check(wv.length === 1 && wv[0].art === 'post_an_rp' && /^\d{4}-\d{2}-\d{2}$/.test(wv[0].frist_datum), 'Wechsel auf Post ergänzt ein Datum');
  KH.saveField('ergebnis', 'nachholung_naechste_durchsicht');
  wv = wvVon(300);
  check(wv[0].frist_datum === '', 'Wechsel zurück auf nächste Durchsicht nimmt das Datum wieder weg');
  // Nie überfällig: leerer Text ist in SQLite kleiner als jedes Datum
  check(App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status='offen' AND frist_datum != '' AND frist_datum < '2099-01-01' AND kontrollergebnis_id=300") === 0 && App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status='offen' AND frist_datum < '2099-01-01' AND kontrollergebnis_id=300") === 1, 'Ohne die Sperre auf leeres Datum würde die WV sofort als überfällig zählen');
  const V = read('src/js/modules/views.js'), WF = read('src/js/modules/workflows.js'), WV = read('src/js/modules/wiedervorlagen.js'), PE = read('src/js/modules/pdf-export.js');
  check((APP_SRC.match(/frist_datum != '' AND (w\.)?frist_datum < \?/g) || []).length >= 3 && (V.match(/frist_datum != '' AND (w\.)?frist_datum < \?/g) || []).length >= 4, 'Alle Überfällig-Abfragen (Kern, Startseite, WV-Liste) schließen leere Fristen aus');
  check(/App\.wvFristText\(w\)\}<\/span>/.test(V) && App.wvFristText({ art: 'nachholung_naechste_durchsicht', frist_datum: '' }) === 'nächste Durchsicht' && /CASE WHEN w\.frist_datum='' THEN 1 ELSE 0 END, w\.frist_datum/.test(V), 'WV-Liste zeigt „nächste Durchsicht“ und sortiert Einträge ohne Datum ans Ende');
  check(/App\.wvFristAngabe\(w\)/.test(WF) && /App\.wvFristSatz\(w\)/.test(WF) && App.wvFristAngabe({ art: 'nachholung_naechste_durchsicht', frist_datum: '' }) === 'bis zur nächsten Durchsicht' && App.wvFristSatz({ art: 'nachholung_naechste_durchsicht', frist_datum: '' }) === 'zur nächsten Durchsicht' && /AND w\.frist_datum != '' ORDER BY w\.frist_datum LIMIT 1/.test(WF), 'Anschreiben und Sammel-Erinnerung formulieren ohne Datum, Serienbrief nimmt kein leeres Datum');
  check(/AND w\.frist_datum != ''`\)/.test(WV) && /'bei der nächsten Durchsicht'/.test(WV) && /'Wiedervorlage bei der nächsten Durchsicht'/.test(PE), 'ICS ohne datumlose Einträge, Details und Durchsichtsbogen nennen die nächste Durchsicht');
  check(/id="wvNaechste"/.test(K_SRC) && /_wvFeldAnzeigen\(value\)/.test(K_SRC) && /wvOhneDatum\(ke\.ergebnis\) \? '' : this\.getWVDate\(ke\.id\)/.test(K_SRC), 'Leiste: Datumsfeld weicht dem Text „bei der nächsten Durchsicht“');
  App.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id=300"); db.run('DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=300');
  KH.currentIndex = 0;
}

// ── Sonstiges (I) für mehrere markierte Wochen (Feldfall: Taste I übersprang die Auswahl) ──
{
  console.log('\n— Sonstiges (I) mit Mehrfachauswahl —');
  App.run('DELETE FROM kw_status WHERE schueler_id=1 AND ausbildungsjahr=2 AND kalenderwoche IN (20,21,22,25)');
  App.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,geprueft,erstellt_bei) VALUES (1,2,21,'A',1,100)");
  App.run("UPDATE kontrollergebnisse SET bemerkung='' WHERE id=100");
  const zelle = (aj, kw, codes) => ({ dataset: { ke: '100', aj: String(aj), kw: String(kw), sid: '1', codes: codes || '' }, classList: { add() {}, remove() {}, contains: () => false }, focus() {}, appendChild() {} });
  const cells = [zelle(2, 20), zelle(2, 21, 'A'), zelle(2, 22)];
  KWNav._selectedCells = new Set(cells);
  elems.sonstI = { checked: true }; elems.sonstBem = { value: ' Berichte teils unleserlich ', focus() {} };
  let modalTitel = '', modalBody = '';
  App.openModal = (t, b) => { modalTitel = t; modalBody = b; };
  KWNav.openSonstigesModal(cells[0]);
  check(modalTitel === '3 KWs – Sonstiges (I)' && /3 markierte Wochen.*AJ2\/KW20–22/.test(modalBody) && KWNav._sonstigesZiele.length === 3, 'Dialog gilt für alle markierten Wochen und nennt den Bereich');
  KWNav.saveSonstiges(100, 2, 20, 1);
  check([20, 21, 22].every(kw => kwRow(1, 2, kw) && kwRow(1, 2, kw).bemerkung === 'Berichte teils unleserlich' && (kwRow(1, 2, kw).maengel_codes || '').split(',').includes('I')), 'Alle drei Wochen: I gesetzt, dieselbe Bemerkung');
  check(kwRow(1, 2, 21).maengel_codes === 'A,I', 'Vorhandene Codes bleiben erhalten');
  check(App.scalar('SELECT bemerkung FROM kontrollergebnisse WHERE id=100') === '[AJ2/KW20–22] Berichte teils unleserlich', 'Ergebnis-Bemerkung: ein Eintrag mit dem Wochenbereich');
  check(KWNav._selectedCells.size === 0 && KWNav._sonstigesZiele === null, 'Auswahl und Merkliste danach aufgehoben');
  const e = UndoManager.last();
  check(e && /3 KWs Sonstiges/.test(e.desc), `Ein Undo-Eintrag für alle Wochen (${e && e.desc})`);
  UndoManager.undo();
  check([20, 22].every(kw => !kwRow(1, 2, kw) || (!kwRow(1, 2, kw).bemerkung && !(kwRow(1, 2, kw).maengel_codes || '').includes('I'))) && kwRow(1, 2, 21).maengel_codes === 'A' && !kwRow(1, 2, 21).bemerkung, 'Undo nimmt I und Bemerkung in allen Wochen zurück');
  UndoManager.redo();
  check(kwRow(1, 2, 21).maengel_codes === 'A,I' && kwRow(1, 2, 22).bemerkung === 'Berichte teils unleserlich', 'Redo stellt alle Wochen wieder her');
  // Ohne Auswahl wie bisher: eine Woche
  KWNav._selectedCells = new Set();
  KWNav.openSonstigesModal(zelle(2, 25));
  check(modalTitel === 'KW 25 – Sonstiges (I)' && KWNav._sonstigesZiele.length === 1, 'Ohne Auswahl: Dialog für eine Woche');
  KWNav.saveSonstiges(100, 2, 25, 1);
  check(kwRow(1, 2, 25).bemerkung === 'Berichte teils unleserlich' && /\n\[AJ2\/KW25\] Berichte teils unleserlich$/.test(App.scalar('SELECT bemerkung FROM kontrollergebnisse WHERE id=100')), 'Einzelne Woche wie bisher (Vorsatz „[AJ2/KW25]“)');
  // Abwählen: I aus allen markierten Wochen nehmen, Bemerkung leeren
  KWNav._selectedCells = new Set([zelle(2, 20, 'I'), zelle(2, 21, 'A,I')]);
  elems.sonstI = { checked: false }; elems.sonstBem = { value: '', focus() {} };
  KWNav.openSonstigesModal([...KWNav._selectedCells][0]);
  KWNav.saveSonstiges(100, 2, 20, 1);
  check((!kwRow(1, 2, 20) || !(kwRow(1, 2, 20).maengel_codes || '').includes('I')) && kwRow(1, 2, 21).maengel_codes === 'A' && !kwRow(1, 2, 21).bemerkung, 'Abwählen entfernt I und Bemerkung in allen markierten Wochen');
  check(KWNav._kwListe([{ aj: 2, kw: 50 }, { aj: 2, kw: 51 }, { aj: 2, kw: 52 }, { aj: 2, kw: 1 }, { aj: 2, kw: 3 }, { aj: 3, kw: 10 }]) === 'AJ2/KW50–1, 3 · AJ3/KW10', 'Wochenliste: Bereiche über den Jahreswechsel, mehrere Ausbildungsjahre');
  check(/Sonstiges-Dialog für alle markierten Wochen/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt I bei Mehrfachauswahl');
}

// ── H und Leertaste/Enter (KW-Fenster) mit Mehrfachauswahl ──
{
  console.log('\n— H und KW-Fenster mit Mehrfachauswahl —');
  App.run('DELETE FROM kw_status WHERE schueler_id=1 AND ausbildungsjahr=2 AND kalenderwoche IN (30,31,32,33)');
  App.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,geprueft,erstellt_bei) VALUES (1,2,31,'A',1,100)");
  App.run("UPDATE kontrollergebnisse SET bemerkung='' WHERE id=100");
  const zelle = (aj, kw, codes, fehl) => ({ dataset: { ke: '100', aj: String(aj), kw: String(kw), sid: '1', codes: codes || '', fehltage: fehl ? String(fehl) : '' }, classList: { add() {}, remove() {}, contains: () => false }, focus() {}, appendChild() {} });
  // H: Fehltage für alle markierten Wochen
  const hz = [zelle(2, 30), zelle(2, 31, 'A'), zelle(2, 32)];
  KWNav._selectedCells = new Set(hz);
  KWNav._fehltageUebernehmen(hz[0], hz, 3);
  check([30, 31, 32].every(kw => kwRow(1, 2, kw)?.fehltage === 3 && (kwRow(1, 2, kw).maengel_codes || '').split(',').includes('H')) && kwRow(1, 2, 31).maengel_codes === 'A,H', 'H mit Auswahl: Fehltage in allen markierten Wochen, vorhandene Codes bleiben');
  check(KWNav._selectedCells.size === 0 && /3 KWs H:3/.test(UndoManager.last().desc), 'Auswahl aufgehoben, ein Undo-Eintrag');
  UndoManager.undo();
  check(kwRow(1, 2, 31).maengel_codes === 'A' && !kwRow(1, 2, 31).fehltage && (!kwRow(1, 2, 30) || !kwRow(1, 2, 30).fehltage), 'Undo nimmt die Fehltage überall zurück');
  KWNav._selectedCells = new Set();
  KWNav._fehltageUebernehmen(zelle(2, 33), [zelle(2, 33)], 2);
  check(kwRow(1, 2, 33)?.fehltage === 2 && kwRow(1, 2, 33).maengel_codes === 'H' && /^KW 33 H:2/.test(UndoManager.last().desc), 'H ohne Auswahl: eine Woche mit Einzel-Undo wie bisher');
  check(/const sel = this\._getSelectedOrFocused\(\);\s*const ziele = sel\.length > 1 && sel\.includes\(cell\) \? sel : \[cell\]/.test(read('src/js/modules/kw-nav.js')) && /this\._fehltageUebernehmen\(cell, ziele, val\)/.test(read('src/js/modules/kw-nav.js')), 'Das H-Popover übergibt die markierten Wochen');

  // KW-Fenster (Leertaste/Enter) für alle markierten Wochen
  const mz = [zelle(2, 30), zelle(2, 31, 'A'), zelle(2, 32)];
  KWNav._selectedCells = new Set(mz);
  let modalTitel = '', modalBody = '';
  App.openModal = (t, b) => { modalTitel = t; modalBody = b; };
  KH.editKW(100, 2, 30, mz[0]);
  check(modalTitel === '3 KWs – AJ2/KW30–32' && /3 markierte Wochen/.test(modalBody) && /unterschiedlich belegt/.test(modalBody) && !/id="kwc_A" checked/.test(modalBody), 'KW-Fenster gilt für alle markierten Wochen; A nur in einer Woche → nicht vorbelegt, Hinweis');
  check(KH._kwModalContext.ziele.length === 3 && KH._kwModalZiele(100, 2, 30).length === 3 && KH._kwModalZiele(100, 2, 31).length === 1, 'Kontext kennt die drei Wochen; ein anderer Aufruf bleibt bei einer Woche');
  elems.kwc_B = { checked: true }; elems.kwFehltage = { value: '1' }; elems.kwBemText = { value: 'Berichte lückenhaft' };
  KH.saveKW(100, 2, 30);
  check([30, 31, 32].every(kw => kwRow(1, 2, kw)?.maengel_codes === 'B,H' && kwRow(1, 2, kw).fehltage === 1 && kwRow(1, 2, kw).bemerkung === 'Berichte lückenhaft'), 'Speichern schreibt Codes, Fehltage und Bemerkung in alle drei Wochen (A weicht dem gezeigten Stand)');
  const gesamtBem = String(App.scalar('SELECT bemerkung FROM kontrollergebnisse WHERE id=100') || '');
  check(gesamtBem.split('\n').filter(z => z.startsWith('[AJ2/KW30')).join('|') === '[AJ2/KW30–32] Berichte lückenhaft', `Ergebnis-Bemerkung: ein Eintrag mit dem Bereich (neben den automatischen Code-Zeilen): ${JSON.stringify(gesamtBem)}`);
  check(KH._kwModalContext === null && KWNav._selectedCells.size === 0 && /^3 KWs B H/.test(UndoManager.last().desc), 'Kontext und Auswahl aufgeräumt, ein Undo-Eintrag');
  UndoManager.undo();
  check(kwRow(1, 2, 31).maengel_codes === 'A' && !kwRow(1, 2, 31).bemerkung && (!kwRow(1, 2, 32) || !kwRow(1, 2, 32).maengel_codes), 'Undo stellt alle drei Wochen wieder her');
  UndoManager.redo();
  KWNav._selectedCells = new Set(mz);
  KH.editKW(100, 2, 30, mz[0]);
  check(/id="kwc_B" checked/.test(modalBody) && /id="kwc_H" checked/.test(modalBody) && /value="1" min="0" max="7"/.test(modalBody) && /Berichte lückenhaft<\/textarea>/.test(modalBody) && !/unterschiedlich belegt/.test(modalBody), 'Gleich belegte Wochen: Häkchen, Fehltage und Bemerkung vorbelegt, kein Hinweis');
  KH.saveKWOk(100, 2, 30);
  check([30, 31, 32].every(kw => kwRow(1, 2, kw)?.maengel_codes === '' && kwRow(1, 2, kw).geprueft === 1) && /^3 KWs ✓ OK/.test(UndoManager.last().desc), '„Keine Beanstandungen“ im Fenster wirkt auf alle markierten Wochen');
  UndoManager.undo();
  KWNav._selectedCells = new Set(mz);
  KH.editKW(100, 2, 30, mz[0]);
  KH.clearKW(100, 2, 30);
  check([30, 31, 32].every(kw => !kwRow(1, 2, kw) || !kwRow(1, 2, kw).maengel_codes) && /^3 KWs geleert/.test(UndoManager.last().desc), 'Leeren im Fenster wirkt auf alle markierten Wochen');
  // Ohne Auswahl wie bisher
  KWNav._selectedCells = new Set();
  KH.editKW(100, 2, 33, zelle(2, 33, 'H', 2));
  check(modalTitel === 'KW 33 – Ausbildungsjahr 2' && KH._kwModalContext.ziele.length === 1, 'Ohne Auswahl: Fenster für eine Woche');
  elems.kwc_B = { checked: false }; elems.kwFehltage = { value: '0' }; elems.kwBemText = { value: '' };
  KH.clearKW(100, 2, 33);
  check(/^KW 33 geleert/.test(UndoManager.last().desc), 'Einzelne Woche: Undo-Text wie bisher');
  delete elems.kwc_B; delete elems.kwFehltage; delete elems.kwBemText;
  check(/Leertaste\/Enter<\/strong> bei Auswahl/.test(read('src/js/modules/views.js')) && /<strong>H<\/strong> bei Auswahl/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt H und das KW-Fenster bei Mehrfachauswahl');
}

console.log('\n══ Geprüfte Wochen bleiben grün, „geprüft bis“ im Azubi-Kopf ══');
{
  // Rückmeldung: „Markierungen (OK) bleiben nicht grün, wenn man raus und wieder rein geht“
  const SRC = read('src/js/modules/kontrolle.js');
  check(/else if \(isPastPruef \|\| isSessionKW \|\| isHOnly\) cls = 'kw-ok';/.test(SRC), 'Raster: in dieser Durchsicht geprüfte Wochen bekommen beim Neuzeichnen wieder die grüne Fläche (kw-ok), nicht nur den Rahmen');
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES (40,'Vier','Vera',1,'2025-09-01','2028-08-31')`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,geprueft_kws) VALUES (400,10,40,'{}')`);
  const leer = KH.geprueftStand(40, 400);
  check(leer && leer.bis === null && leer.lueckenlos === 0 && leer.faellig > 0, `Noch nichts geprüft: kein „bis“ (${leer && leer.faellig} Wochen bis zum Termin fällig)`);
  check(/noch keine Woche geprüft/.test(KH._geprueftChipHtml(40, 400)), 'Chip: „noch keine Woche geprüft“');
  KWNav.trackSessionKW(400, 1, 45, 40);   // „geprüft bis hier“ = KW 36 … 45
  const st = KH.geprueftStand(40, 400);
  check(st.bis && st.bis.kw === 45 && st.lueckenlos === 10 && st.geprueft === 10, `Nach „geprüft bis KW 45“: lückenlos 10 Wochen bis KW 45 (${st.lueckenlos}, bis KW ${st.bis && st.bis.kw})`);
  check(App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=40 AND geprueft=1') === 10, 'Die zehn Wochen sind dauerhaft als geprüft gespeichert (kw_status.geprueft)');
  const chip = KH._geprueftChipHtml(40, 400);
  check(/id="keGeprueftStand"/.test(chip) && /geprüft bis KW 45 \(1\. Lj\.\)/.test(chip) && /bis zum Termin ungeprüft/.test(chip) && !/ voll"/.test(chip), `Chip: „geprüft bis KW 45 (1. Lj.) · n Wochen bis zum Termin ungeprüft“`);
  // Eine Lücke: Woche mit Mangel nach der Lücke zählt als kontrolliert, „lückenlos bis“ endet vor der Lücke
  // (eine Eingabe im Raster kaskadiert „geprüft bis hier“ – hier ein Eintrag von früher, z. B. aus der Nacherfassung)
  db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (40,1,48,'A',0,0)`);
  const st2 = KH.geprueftStand(40, 400);
  check(st2.bis.kw === 45 && st2.geprueft === 11, 'Woche mit Eintrag nach einer Lücke zählt als kontrolliert, „lückenlos bis“ bleibt vor der Lücke');
  // Alles bis heute geprüft → grün „lückenlos“
  const info = App.rasterInfo(40);
  const heute = App.rasterZelleAm(40, '2026-03-10');
  if (heute) {
    KWNav.trackSessionKW(400, heute.aj, heute.kw, 40);
    const st3 = KH.geprueftStand(40, 400);
    check(st3.luecken === 0 && st3.geprueft === st3.faellig && / voll"/.test(KH._geprueftChipHtml(40, 400)) && /✓ lückenlos geprüft bis/.test(KH._geprueftChipHtml(40, 400)), `Bis zum Termin alles kontrolliert: „✓ lückenlos geprüft bis …“ (${st3.geprueft}/${st3.faellig})`);
  } else check(info.wochen.length > 0, 'Heute liegt außerhalb der Ausbildungszeit – „lückenlos“ nicht prüfbar');
  // Termin am 10.03.2026 liegt vor heute: gerechnet wird bis zum Termin, nicht bis heute
  const bisT = KH.geprueftStand(40, 400);
  check(bisT.bisWann === 'bis zum Termin' && bisT.faellig === App.rasterInfo(40).wochen.filter(z => z.aktiv && z.pos <= App.rasterZelleAm(40, '2026-03-10').pos).length, `Stand rechnet bis zum Termin, nicht bis heute (${bisT.faellig} Wochen bis 10.03.2026)`);
  check(/KontrolleHandler\._geprueftChipAuffrischen\(\)/.test(read('src/js/modules/kw-nav.js')) && /\$\{this\._geprueftChipHtml\(s\.id, ke\.id\)\}/.test(SRC), 'Chip steht im Azubi-Kopf und folgt jeder Eingabe im Raster');
  check(/\.azubi-sticky \.as-geprueft \{[^}]*font-size: 12px/.test(read('src/css/styles.css')), 'Chip mit 12 px Schrift');
}

console.log('\n══ Einzelansicht öffnet oben ══');
{
  const K = fs.readFileSync(path.join(ROOT, 'src/js/modules/kontrolle.js'), 'utf8');
  const enter = K.slice(K.indexOf('  enterSchüler() {'), K.indexOf('  _nachOben() {'));
  const render = K.slice(K.indexOf('  renderSchueler() {'), K.indexOf('  _wvDefaultFuer(ergebnis) {'));
  check(/this\.renderSchueler\(\);[\s\S]*this\._nachOben\(\);\s*this\.startLiveSync\(\);/.test(enter), 'enterSchüler setzt die Seite nach dem Zeichnen nach oben');
  check(/_nachOben\(\) \{[\s\S]{0,200}mc\.scrollTop = 0;[\s\S]{0,120}App\.kopfZeigen\(\)/.test(K), '_nachOben: Scrollbereich auf 0, Kopfzeile wieder zeigen');
  check(!/_nachOben\(\)/.test(render) && !/scrollTop = 0/.test(render), 'renderSchueler selbst scrollt nicht (Neuzeichnen während der Arbeit bleibt, wo es ist)');
  // Übersicht merkt sich ihre Stelle (je Termin) und kehrt aus der Einzelansicht dorthin zurück
  const ueb = K.slice(K.indexOf('  renderUebersicht() {'), K.indexOf('  _uebScroll: null,'));
  check(/this\._uebScrollMerken\(\);\s*this\.renderSchueler\(\);/.test(enter) && /_uebScrollMerken\(\) \{\s*if \(!document\.querySelector\('#kontrolleContent \.ueb-leiste'\)\) return;/.test(K),
    'Beim Öffnen eines Azubis merkt sich die Übersicht ihre Scrollstelle – nur, wenn sie gerade zu sehen ist');
  check(/const ausEinzel = !!document\.querySelector\('#kontrolleContent \.ke-leiste'\);/.test(ueb) && /if \(ausEinzel\) this\._uebScrollWiederherstellen\(terminId\);/.test(ueb),
    'renderUebersicht stellt die Stelle nur wieder her, wenn es aus der Einzelansicht kommt');
  check(/m && m\.terminId === terminId && m\.top != null \? m\.top : 0/.test(K) && /this\._uebScroll = null;/.test(K.slice(K.indexOf('  loadTermin(terminId) {'), K.indexOf('  renderUebersicht() {'))),
    'Die gemerkte Stelle gilt je Termin; ein anderer Termin beginnt oben');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
