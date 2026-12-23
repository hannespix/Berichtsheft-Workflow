// ═══════════════════════════════════════════════════════════════════
//  Kontrollplanung: Schultermin-Workflow
//  Ausführen:  node tests/planung-test.mjs
//
//  Der reale Ablauf: Termine finden AN einzelnen Berufsschulen statt;
//  kontrolliert werden dort ALLE anwesenden Azubis (definierte Menge über
//  kontrolltermin_schueler) – auch Landesfachklassen-Gäste und Azubis mit
//  fremdem zuständigen Amt. Deren Ergebnisse werden anschließend je Amt an
//  die zuständigen Ausbildungsberater weitergegeben.
// ═══════════════════════════════════════════════════════════════════
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const initSqlJs = require(path.join(ROOT, 'libs/sql-wasm.js'));
const SQL = await initSqlJs({ locateFile: f => path.join(ROOT, 'libs', f) });
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/js/app-core.js'), 'utf8');
const PLANUNG_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/planung.js'), 'utf8');
const KONTROLLE_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/kontrolle.js'), 'utf8');
const NACHERF_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/nacherfassung.js'), 'utf8');
const PDF_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/pdf-export.js'), 'utf8');
const WORKFLOWS_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/workflows.js'), 'utf8');

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);

const el = () => ({ textContent: '', innerHTML: '', style: {}, classList: { add() {}, remove() {}, toggle() {} } });
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, Set, Map,
  TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: el, createElement: el, querySelectorAll: () => [], addEventListener() {}, hidden: false,
    body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  initSqlJs: async () => SQL, KontrolleHandler: { activePruefer: 'test' }, TableSort: { init() {} },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
const App = sandbox.__App;
App.db = db; App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.migrateDB();

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

// ── Testbestand: 2 Schulen, LFK, gemischte Ämter und Lehrjahre ──
db.run(`DELETE FROM fachrichtungen`);
db.run(`INSERT INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (1,'GL','GaLaBau','Gärtner'),(2,'OB','Obstbau','Gärtner')`);
db.run(`INSERT INTO berufsschulen (id,name) VALUES (1,'BS Freiburg'),(2,'BS Heidelberg')`);
db.run(`INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr) VALUES (1,'S2027','Sommer',2027),(2,'W2028','Winter',2028)`);
db.run(`INSERT INTO klassen (id,berufsschule_id,jahrgang_id,fachrichtung_id,klassenbezeichnung,lehrjahr) VALUES
  (1,1,1,1,'GaLa 2',2),(2,1,2,2,'Obst 2',2),(3,1,2,1,'GaLa 1',1)`);
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,fachrichtung_id,zustaendiges_amt,zwischenpruefung) VALUES
  (1,'Eigen','A',1,1,1,1,'93','H2026'),
  (2,'Fremd','B',1,1,1,1,'94','H2026'),
  (3,'Gast','C',1,2,2,2,'76',''),
  (4,'Inaktiv','D',0,1,1,1,'93',''),
  (5,'Erstes','E',1,3,1,1,'93','')`);

console.log('══ gf(termine): Termine ohne Klassen bleiben unter Filtern sichtbar ══');
{
  // Einsendungs-Termin: NUR Einzelschüler (der klassische Fall, der verschwand)
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,typ) VALUES (10,'2026-11-20','einsendung')`);
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (10,2)`);
  // Klassen-Termin als Kontrast
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,jahrgang_id) VALUES (20,'2026-11-21',1)`);
  db.run(`INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (20,1)`);
  const ids = () => App.query(`SELECT kt.id FROM kontrolltermine kt WHERE 1=1${App.gf('kt')}`).map(r => r.id).sort((a, b) => a - b);
  App.filterAmt = ['94'];
  check(JSON.stringify(ids()) === '[10,20]', 'Amt-Filter 94: Einsendung (über Einzelschüler) UND Klassen-Termin sichtbar');
  App.filterAmt = ['93'];
  check(ids().includes(20) && !ids().includes(10), 'Amt-Filter 93: Klassen-Termin ja, 94er-Einsendung nein (korrekt)');
  App.filterAmt = [];
  App.filterFachrichtungen = [1];
  check(JSON.stringify(ids()) === '[10,20]', 'Fachrichtungs-Filter: Einsendung über den Einzelschüler weiterhin sichtbar');
  App.filterFachrichtungen = [];
  App.filterJahrgang = [1];
  check(JSON.stringify(ids()) === '[10,20]', 'Jahrgangs-Filter: Einsendung matcht über den Einzelschüler (jahrgang_id des Termins ist NULL)');
  App.filterJahrgang = [];
}

console.log('\n══ getTerminSchueler: definierte Azubi-Menge des Termins ══');
{
  // Klassen-Termin 20: Klasse 1 hat Azubi 1 (93), 2 (94), 4 (inaktiv)
  let liste = App.getTerminSchueler(20).map(s => s.id).sort();
  check(JSON.stringify(liste) === '[1,2]', `Klassen-Termin: nur AKTIVE Klassenmitglieder (inkl. fremdes Amt): ${JSON.stringify(liste)}`);
  // Ad-hoc kontrollierter Gast (nur KE, kein kts) muss enthalten sein
  db.run(`INSERT INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis) VALUES (20,3,'in_ordnung')`);
  liste = App.getTerminSchueler(20).map(s => s.id).sort();
  check(liste.includes(3), 'Ad-hoc kontrollierter Gast (nur Kontrollergebnis) erscheint in der Terminliste/Exporten');
  // Inaktiver mit dokumentiertem Ergebnis bleibt ebenfalls
  db.run(`INSERT INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis) VALUES (20,4,'post_an_rp')`);
  liste = App.getTerminSchueler(20).map(s => s.id).sort();
  check(liste.includes(4), 'Inzwischen inaktiver Azubi mit erfasstem Ergebnis bleibt dem Termin erhalten');
}

console.log('\n══ getTerminSchule: Ort des Termins ══');
{
  check(App.getTerminSchule(20)?.name === 'BS Freiburg', 'Fallback: Stammschule der ersten Klasse');
  db.run(`UPDATE kontrolltermine SET berufsschule_id=2 WHERE id=20`);
  App.invalidateTerminCache && App.invalidateTerminCache();
  check(App.getTerminSchule(20)?.name === 'BS Heidelberg', 'Explizites berufsschule_id (z.B. LFK-Standort) hat Vorrang');
  check(App.getTerminSchule(10) === null || App.getTerminSchule(10) === undefined || App.getTerminSchule(10) === null,
    'Einsendung ohne Ort → keine (falsche) Schule');
  db.run(`UPDATE kontrolltermine SET berufsschule_id=1 WHERE id=10`);
  check(App.getTerminSchule(10)?.name === 'BS Freiburg', 'Einsendung MIT gesetztem Ort liefert die Schule');
  // Freier Ort (Büro des RP, Betrieb, Zwischenprüfung): kontrolltermine.ort gewinnt
  db.run(`UPDATE kontrolltermine SET ort='RP Freiburg, Zimmer 411' WHERE id=10`);
  const frei = App.getTerminSchule(10);
  check(frei && frei.frei === true && frei.name === 'RP Freiburg, Zimmer 411' && frei.id === null && frei.ort === '', 'Freier Ort gewinnt vor der Berufsschule und kommt als Schein-Schule { frei, name }');
  db.run(`UPDATE kontrolltermine SET ort='   ' WHERE id=10`);
  check(App.getTerminSchule(10)?.name === 'BS Freiburg', 'Nur Leerzeichen zählen nicht als freier Ort');
  db.run(`UPDATE kontrolltermine SET ort='' WHERE id=10`);
  const A = read('src/js/app-core.js'), P = read('src/js/modules/planung.js');
  check(/ort TEXT DEFAULT '',\n      archiviert_am TEXT DEFAULT '',\n      nachholung TEXT DEFAULT ''\n    \);\n    CREATE TABLE IF NOT EXISTS termin_versand/.test(A) && /run\("ALTER TABLE kontrolltermine ADD COLUMN ort TEXT DEFAULT ''"\)/.test(A) && /this\.db\.run\("ALTER TABLE kontrolltermine ADD COLUMN ort TEXT DEFAULT ''"\)/.test(A), 'kontrolltermine.ort in Schema, migrateDB und _migrateDiskDb');
  check(/this\._ortFelderHtml\(t\)/.test(P) && /addTermin\(\) \{ this\._terminDialog\(null\); \}/.test(P) && /editTermin\(id\) \{ this\._terminDialog\(id\); \}/.test(P) && /<option value="frei"/.test(P) && /id="mKtOrtFrei"/.test(P) && /berufsschule_id=\?,ort=\? WHERE id=\?/.test(P) && /typ,berufsschule_id,ort\) VALUES/.test(P), 'Beide Termin-Dialoge bieten „Anderer Ort (eintragen)“; Speichern schreibt ihn (neu und bearbeiten)');
  check(/const koll = ortFrei \? \[\] : App\.terminKollisionen/.test(P) && /if \(!selectedKlassen\.length && !ortId && !ortFrei\)/.test(P), 'Freier Ort: keine Doppeltermin-Prüfung je Schule, zählt als Ort');

  // ── UI-Vereinfachung Paket 5: Termin-Dialog in zwei Schritten ──
  const CSS5 = fs.readFileSync(path.join(ROOT, 'src/css/styles.css'), 'utf8');
  check(/_terminDialog\(id\) \{/.test(P) && /_terminDialogDaten\(id\) \{/.test(P) && /_terminDialogHtml\(d\) \{/.test(P) && /_terminDialogFussHtml\(id\) \{/.test(P), 'Paket 5: ein gemeinsamer Dialog (Daten, HTML, Fußzeile) für neu und bearbeiten');
  check(/id="ktSchritt1" class="kt-seite"/.test(P) && /id="ktSchritt2" class="kt-seite" style="display:none"/.test(P) && /class="kt-schritte"/.test(P) && /id="ktTab1"/.test(P) && /id="ktTab2"/.test(P), 'Paket 5: zwei Seiten „Wo und wann“ und „Wer“ mit Schrittleiste');
  const s1 = P.slice(P.indexOf('id="ktSchritt1"'), P.indexOf('id="ktSchritt2"'));
  const s2 = P.slice(P.indexOf('id="ktSchritt2"'), P.indexOf('_terminDialogFussHtml(id) {'));
  check(/id="btnTypSchule"/.test(s1) && /id="mKtTyp"/.test(s1) && /this\._ortFelderHtml\(t\)/.test(s1) && /id="mKtDatum"/.test(s1) && /class="chk-pruefer"/.test(s1), 'Schritt 1 enthält Art, Ort, Datum und Prüfer');
  check(/<details id="bpKwPicker" class="kt-kw">/.test(s1) && /id="bpKwGrid"/.test(s1), 'Schritt 1: KW-Kalender als Aufklapper am Datumsfeld');
  check(/<details id="ktFilter" class="kt-filter">/.test(s2) && /this\._terminFilterHtml\(d\.jahrgaenge/.test(s2) && /id="terminKlassenList" class="kt-liste"/.test(s2) && /id="smartStandortBox"/.test(s2) && /<details id="sectionEinsendungExtra" class="kt-einzeln"/.test(s2) && /id="mKtEinsendSuche"/.test(s2) && /id="mKtBem"/.test(s2), 'Schritt 2 enthält eingeklappte Filter, Klassenliste, Smart-Standort, einzelne Azubis als Aufklapper und Bemerkung am Ende');
  check(/id="ktZurueck"/.test(P) && /id="ktWeiter"/.test(P) && /onclick="PlanungHandler\.saveTermin\(\$\{id \|\| ''\}\)">Speichern/.test(P), 'Fußzeile: Zurück, Weiter und Speichern (immer sichtbar)');
  check(/_ktSchritt\(n\) \{/.test(P) && /if \(n === 2\) this\._ktSchuleVorbelegen\(\);/.test(P) && /_ktSchuleVorbelegen\(\) \{/.test(P) && /if \(this\._editTerminId \|\| this\._ktBsVorbelegt\) return;/.test(P) && /this\._tfChange\('bs'\);/.test(P), 'Beim Wechsel auf „Wer“ wird die Schule aus Schritt 1 einmal als Schul-Filter vorgewählt (nur neuer Termin)');
  check(/_kwGewaehlt\(dateStr\) \{/.test(P) && /onclick="PlanungHandler\._kwGewaehlt\('\$\{dateStr\}'\)"/.test(P) && /p\.open = false;/.test(P), 'KW-Klick setzt das Datum und klappt den Kalender zu');
  check(/_ktFilterStand\(\) \{/.test(P) && /this\._ktFilterStand\(\);\n  \},/.test(P) && /id="ktFilterStand"/.test(P), 'Aufklapper „Klassen eingrenzen“ nennt die Zahl der aktiven Filter');
  check(/this\.updateBpHint\(\);\n  \},\n  \/\/ Freier Ort aus dem Dialog/.test(P), 'Ort geändert → KW-Kalender folgt dem Ort');
  check(/if \(!dt\) \{ this\._ktSchritt\(1\);/.test(P) && /if \(!pr\) \{ this\._ktSchritt\(1\);/.test(P) && /\{ this\._ktSchritt\(2\); return App\.toast\('Mindestens eine Klasse oder einen Azubi auswählen/.test(P), 'Speichern springt vor der Fehlermeldung zum passenden Schritt');
  check(/mc\.classList\.add\('kt-dialog'\)/.test(P) && /mc\.classList\.remove\('kt-dialog'\)/.test(APP_SRC) && /\.modal\.kt-dialog \{ display: flex; flex-direction: column; overflow: hidden; \}/.test(CSS5) && /\.modal\.kt-dialog \.modal-body \{ overflow-y: auto;/.test(CSS5), 'Kopf, Schritte und Fußzeile stehen, nur der Inhalt scrollt; closeModal räumt die Klasse weg');
  check(!/Neuer Kontrolltermin \/ Einsendung/.test(P) && !/btnTypEinsend'\)\.style\.background/.test(P) && (P.match(/App\.openModal\(/g) || []).length === 3, 'Alte Doppel-Dialoge (zwei Typ-Knöpfe mit Inline-Styles, zwei Vorlagen) sind weg');
}

console.log('\n══ getStandortgruppen: Lehrjahr-Filter (2.+3. LJ an der Schule) ══');
{
  const alle = App.getStandortgruppen({});
  check(alle.reduce((n, g) => n + g.schueler.length, 0) === 4, 'Ohne Filter: alle 4 aktiven Azubis');
  const lj23 = App.getStandortgruppen({ lehrjahre: [2, 3] });
  const ids23 = lj23.flatMap(g => g.schueler.map(s => s.id)).sort();
  check(JSON.stringify(ids23) === '[1,2,3]', `Lehrjahre 2+3: Erstjahres-Azubi fällt raus (${JSON.stringify(ids23)})`);
  const amtListe = App.getStandortgruppen({ lehrjahre: [2, 3] }).flatMap(g => g.schueler)
    .filter(s => s.zustaendiges_amt && s.zustaendiges_amt !== App.EIGENES_AMT).map(s => s.id).sort();
  check(JSON.stringify(amtListe) === '[2,3]', 'Fremde Ämter sind in den Standortgruppen enthalten (werden mitkontrolliert)');
}

console.log('\n══ Weitergabe-Datenbasis: fremde Ämter je Termin ══');
{
  const fremde = App.getTerminSchueler(20).filter(s => (s.zustaendiges_amt || '') !== '' && s.zustaendiges_amt !== App.EIGENES_AMT);
  const nachAmt = {};
  fremde.forEach(s => { (nachAmt[s.zustaendiges_amt] = nachAmt[s.zustaendiges_amt] || []).push(s.id); });
  check(Object.keys(nachAmt).sort().join(',') === '76,94', `Gruppierung je Amt: ${JSON.stringify(nachAmt)}`);
  check(App.EIGENES_AMT === '93' && App.amtLabel('94').startsWith('94'), 'EIGENES_AMT und Amt-Beschriftung vorhanden');
}

console.log('\n══ Quelltext-Zusicherungen: Workflow-Reparaturen ══');
{
  check(/BEWUSST UNGEFILTERT/.test(PLANUNG_SRC) && !/WHERE 1=1\$\{gfK\}/.test(PLANUNG_SRC),
    'Termin-Dialog lädt Klassen/Azubis ohne globale Filter (fremde Ämter wählbar)');
  check(/INSERT OR IGNORE INTO kontrolltermin_schueler[\s\S]{0,200}currentTerminId, schuelerId/.test(KONTROLLE_SRC),
    '"+ Schüler hinzufügen" bindet den Azubi als Einzel-Zuordnung an den Termin');
  check(/mitInhalt/.test(PLANUNG_SRC) && /ke\.e !== ''/.test(PLANUNG_SRC),
    'Termin-Bearbeitung schützt Kontrollergebnisse mit Inhalt vor dem Aufräumen');
  check(/UPDATE kontrolltermine SET klasse_id=\? WHERE id=\?', \[selectedKlassen\[0\] \|\| null, id\]/.test(PLANUNG_SRC),
    'Legacy klasse_id wird auch beim Entfernen aller Klassen geleert');
  check(/menge = new Set\(this\._standortSchuelerIds/.test(PLANUNG_SRC),
    'Standortgruppen-Klick MERGT die Azubis statt die Auswahl zu ersetzen');
  check(/_kampAnlegen/.test(PLANUNG_SRC) && /kontrolltermin_schueler \(kontrolltermin_id, schueler_id\) VALUES \(\?,\?\)', \[newId, s\.id\]/.test(PLANUNG_SRC),
    'Kampagnen-Assistent legt je Schule einen Termin mit exakter Azubi-Menge an');
  check(/fremdeAemter/.test(PLANUNG_SRC) && /exportAmtPDF/.test(PLANUNG_SRC) && /exportAmtExcel/.test(PLANUNG_SRC),
    'Weitergabe an fremde Ämter (PDF + Excel je Amt) vorhanden');
  check(!/SELECT DISTINCT k\.id FROM klassen k WHERE k\.berufsschule_id=\?", \[bsId\]\)/.test(NACHERF_SRC),
    'Nacherfassung verknüpft nicht mehr pauschal alle Klassen der Schule');
  check(/schuelerInfo\[s\.id\]/.test(PDF_SRC) && /getAktuelleSchule/.test(PDF_SRC),
    'Durchsichtsbogen trägt Schule/Klasse des AZUBIS (inkl. LFK), nicht pauschal die des Termins');
  check(/getTerminSchule\(terminId\)/.test(WORKFLOWS_SRC),
    'Schul-E-Mail geht an den ORT des Termins (nicht an die Stammschule der ersten Klasse)');
  check(/doJahresplan/.test(PLANUNG_SRC) === false,
    'Alter 1-Termin-pro-Klasse-Assistent ist ersetzt');
  check(/lj: \[1, 2, 3, 4\]\.map/.test(PLANUNG_SRC),
    'Termin-Dialog hat eine Lehrjahr-Mehrfachauswahl');
  check(/App\.filterAmt = \[\];/.test(PLANUNG_SRC),
    'Kontroll-Vorlagen schalten den Amt-Filter aus (fremde Ämter mitkontrollieren)');
}

console.log('\n══ Audit 7 A6: Schülerzahl eines Termins zählt Einzel-Zuordnungen ══');
{
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,typ) VALUES (777,'2026-11-24','geplant','schulkontrolle')`);
  const ids = App.query('SELECT id FROM schueler WHERE aktiv=1 LIMIT 3').map(r => r.id);
  ids.forEach(id => db.run('INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (777,?)', [id]));
  App.invalidateTerminCache();
  App.preloadTerminKlassen([777]);
  check(App.getTerminSchuelerCount(777) === ids.length, `Kampagnen-Termin ohne Klassen zeigt ${ids.length} Azubis statt 0 (${App.getTerminSchuelerCount(777)})`);
}

console.log('\n══ Audit 7 Paket D: Planung im Termin-Modell ══');
{
  sandbox.formatDate = (d) => String(d || ''); sandbox.esc = (x) => String(x ?? ''); sandbox.todayStr = () => new Date().toISOString().slice(0, 10);
  vm.runInContext(PLANUNG_SRC + '\n;globalThis.PlanungHandler = PlanungHandler;', sandbox, { filename: 'planung.js' });
  const PH = sandbox.PlanungHandler;
  // D1: Kohortenjahr aus dem Kampagnenfenster – im Januar 2026 liegt das
  // Nov./Dez.-Fenster im Jahr 2026, die Kohorte ist also AP S2027 (nicht S2026)
  const jan = new Date(2026, 0, 15);
  const f = PH._kampFensterRoh('kontrolle23', jan);
  check(f.von.getFullYear() === 2026 && f.von.getMonth() === 10, `Januar 2026: Fenster der 2.+3.-AJ-Kontrolle = Nov./Dez. 2026 (${f.von.getFullYear()}-${f.von.getMonth() + 1})`);
  const v = PH._kontrollVorlagen(jan).find(x => x.key === 'kontrolle23');
  check(v.jgLabels.includes('S2027') && !v.jgLabels.includes('S2026'), `Kohorte dazu ist AP S2027 (${v.jgLabels.join(',')})`);
  const vApril = PH._kontrollVorlagen(new Date(2026, 3, 1)).find(x => x.key === 'zpF');
  check(vApril.zps.includes('F2027') || vApril.fehlt.includes('ZP F2027'), 'April 2026: ZP-Frühjahr-Kampagne zielt auf F2027 (Fenster Jan.–März 2027)');
  const vSep = PH._kontrollVorlagen(new Date(2026, 8, 11)).find(x => x.key === 'kontrolle23');
  check(vSep.jgLabels.includes('S2027'), 'September 2026: weiterhin AP S2027 (Fenster Nov./Dez. 2026)');

  // D2: Lehrjahr zum Stichtag der Kampagne, nicht zu heute. Der Azubi beginnt
  // zum laufenden Schuljahr (1.9.), damit die Prüfung datumsunabhängig ist –
  // mit dem Startmonat „heute“ zählte ein Beginn im November/Dezember nach
  // der Lehrjahr-Logik als Vorlauf und der Stichtag lag im 1. Lehrjahr
  const heute = new Date();
  const sjStart = heute.getMonth() >= 8 ? heute.getFullYear() : heute.getFullYear() - 1;
  const beginn = `${sjStart}-09-01`;
  const ende = `${sjStart + 3}-08-31`;
  const refDate = `${sjStart + 2}-02-15`;
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,fachrichtung_id,zustaendiges_amt,ausbildungsbeginn,ausbildungsende) VALUES (901,'Zukunft','Z',1,3,2,1,'93',?,?)`, [beginn, ende]);
  const heuteLJ2 = App.getStandortgruppen({ lehrjahre: [2] }).some(g => g.schueler.some(x => x.id === 901));
  const spaeterLJ2 = App.getStandortgruppen({ lehrjahre: [2], refDate }).some(g => g.schueler.some(x => x.id === 901));
  check(!heuteLJ2 && spaeterLJ2, `Lehrjahr-Filter zum Stichtag ${refDate}: heutiger 1.-Lehrjahr-Azubi zählt dann als 2. Lehrjahr`);
  check(/opts\.refDate = /.test(PLANUNG_SRC) && /if \(terminDatum\) opts\.refDate = terminDatum;/.test(PLANUNG_SRC), 'Assistent und Termin-Dialog übergeben den Stichtag');

  // D3/D4: Gruppen eines Kampagnen-Termins (nur Einzel-Zuordnung, keine Klassen)
  db.run(`UPDATE kontrolltermine SET berufsschule_id=1 WHERE id=777`);
  App.invalidateTerminCache();
  const gr = App.terminGruppen(777);
  check(gr.length > 0 && gr.reduce((n, g) => n + g.count, 0) === App.getTerminSchueler(777).length, `Kampagnen-Termin: Gruppen aus den Azubis (${gr.map(g => g.fr + ' ' + g.aj + '. AJ: ' + g.count).join(' | ')})`);
  check(App.formatTerminFrAj(777) !== '–', `Fachrichtung/AJ des Kampagnen-Termins nicht mehr „–" (${App.formatTerminFrAj(777)})`);
  const VIEWS_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8');
  check((VIEWS_SRC.match(/App\.getTerminSchule\(t\.id\)/g) || []).length >= 3 && !/const schule = klassen\.length \? klassen\[0\]\.schule : '–';\n/.test(VIEWS_SRC.split('Durchsichtsbögen exportieren')[0].split('Nächste Kontrolltermine')[1] || ''), 'Dashboard/Kalender/Berichte zeigen den Ort des Termins (getTerminSchule)');
  check(/terminDays\[day\] = terminDays\[day\] \|\| \[\]/.test(VIEWS_SRC), 'Kalender fasst mehrere Termine je Tag');
  check(/App\.terminGruppen\(t\.termin\.id/.test(WORKFLOWS_SRC) && /!klassen\.length && schuelerList\.length/.test(WORKFLOWS_SRC), 'Terminanfrage: Gruppen, Klassen und Fachrichtung auch aus den Azubis');

  // D5: Kalender-Helfer
  check(App.hatKW53(2026) && !App.hatKW53(2025) && App.hatKW53(2020) && !App.hatKW53(2027), 'KW 53 nach ISO-Regel (2026 und 2020 ja, 2025 und 2027 nein)');
  check(App.schuljahrZu('2026-11-24') === '2026/2027' && App.schuljahrZu('2027-03-01') === '2026/2027' && App.schuljahrZu('2027-08-15') === '2027/2028', 'Schuljahr zu einem Datum');
  check(/App\.hatKW53\(year1\)/.test(fs.readFileSync(path.join(ROOT, 'src/js/modules/stammdaten.js'), 'utf8')), 'Blockplan-Raster nutzt die ISO-Regel');
  check(/App\.schuljahrZu\(document\.getElementById\('mKtDatum'\)/.test(PLANUNG_SRC) && /if \(!schulIds\.length && ortId\) schulIds = \[ortId\];/.test(PLANUNG_SRC), 'KW-Kalender im Dialog: Schuljahr des Termindatums, Schule auch über den Ort');
  check(/berufsschule_id=\? AND schuljahr=\?'/.test(PLANUNG_SRC.split('_kampBlockplanKws(bsId, datum)')[1] || ''), 'Datumsvorschläge lesen den Blockplan je Schuljahr');

  // D6: Schule zum Standortnamen, Doppeltermine
  check(App.berufsschuleIdZuName('BS Freiburg') === 1 && App.berufsschuleIdZuName('Freiburg') === 1, 'Berufsschule zu Standortname (exakt und enthalten)');
  check(App.berufsschuleIdZuName('Landesfachklasse BS Heidelberg Obstbau') === 2 && App.berufsschuleIdZuName('Nirgendwo') === null, 'Freitext-LFK-Standort findet die Schule, Unbekanntes nicht');
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,typ,berufsschule_id,pruefer) VALUES (778,'2026-11-30','geplant','schulkontrolle',1,'Test')`);
  const k1 = App.terminKollisionen(1, '2026-11-24', 14);
  check(k1.some(t => t.id === 778), 'Doppeltermin ±14 Tage an derselben Schule erkannt');
  check(!App.terminKollisionen(1, '2026-11-24', 14, 778).some(t => t.id === 778), 'Beim Bearbeiten zählt der eigene Termin nicht');
  check(App.terminKollisionen(1, '2027-01-20', 14).length === 0 && App.terminKollisionen(null, '2026-11-30').length === 0, 'Außerhalb des Umkreises bzw. ohne Schule keine Kollision');
  check(/App\.terminKollisionen\(ortId, dt, 14, id \|\| null\)/.test(PLANUNG_SRC) && /const doppelt = \[\];/.test(PLANUNG_SRC), 'Termin-Dialog und Assistent fragen bei Doppelterminen nach');
  check(/ortSel\.value = String\(bsId\)/.test(PLANUNG_SRC), 'Standort-Klick setzt den Ort des Termins');
}

console.log('\n══ Stufe 2 (1): Termin-Statuskette, Arbeitsliste, WV-Filter, ICS ══');
{
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,typ,berufsschule_id,pruefer) VALUES (790,'2026-12-01','geplant','schulkontrolle',1,'Test')`);
  App.currentUser = 'Muster, Max';
  let k = App.terminKette(App.query('SELECT * FROM kontrolltermine WHERE id=790')[0]);
  check(k.schritt === 'nicht_angefragt', 'Neuer Termin: noch nicht angefragt');
  App.terminSchritt(790, 'angefragt');
  let t = App.query('SELECT * FROM kontrolltermine WHERE id=790')[0];
  check(t.angefragt_am && t.angefragt_von === 'Muster, Max' && App.terminKette(t).schritt === 'angefragt', `Schul-Mail vermerkt „angefragt" mit Datum und Person (${t.angefragt_am}/${t.angefragt_von})`);
  App.terminSchritt(790, 'bestaetigt');
  t = App.query('SELECT * FROM kontrolltermine WHERE id=790')[0];
  check(t.bestaetigt_am && App.terminKette(t).schritt === 'bestaetigt', 'Zusage der Schule → bestätigt');
  db.run(`UPDATE kontrolltermine SET status='durchgefuehrt' WHERE id=790`);
  t = App.query('SELECT * FROM kontrolltermine WHERE id=790')[0];
  check(App.terminKette(t).schritt === 'offen_nachbereitung', 'Durchgeführt ohne Nachbereitung wird als offen erkannt');
  App.terminSchritt(790, 'nachbereitet');
  t = App.query('SELECT * FROM kontrolltermine WHERE id=790')[0];
  check(t.nachbereitet_am && App.terminKette(t).schritt === 'nachbereitet', 'Abschluss-Assistent/Ergebnis-Mail → nachbereitet');
  App.terminSchritt(790, 'anfrage_zurueck');
  t = App.query('SELECT * FROM kontrolltermine WHERE id=790')[0];
  check(t.angefragt_am === '' && t.bestaetigt_am === '', 'Anfrage-Vermerk lässt sich zurücksetzen');
  const W_SRC = WORKFLOWS_SRC;
  check(/if \(p\.isDone\) \{ App\.versandMerken\(p\.terminId, 'schule', ''/.test(W_SRC) && /else App\.terminSchritt\(p\.terminId, 'angefragt'\)/.test(W_SRC) && /bitte nicht doppelt anfragen/.test(W_SRC), 'Schul-Mail setzt den Schritt und warnt vor doppelter Anfrage');
  check(!/App\.terminSchritt\(tid, 'nachbereitet'\)/.test(KONTROLLE_SRC) && /App\.nachbereitungPruefen\(tid\)/.test(KONTROLLE_SRC), 'Der Abschluss allein gilt nicht als Nachbereitung');
  const diskDb = new SQL.Database();
  diskDb.run(`CREATE TABLE kontrolltermine (id INTEGER PRIMARY KEY AUTOINCREMENT, geplant_datum TEXT, status TEXT)`);
  for (const tb of ['schueler','kontrollergebnisse','berufsschulen','klassen','abschlussjahrgaenge','fachrichtungen','wiedervorlagen']) diskDb.run(`CREATE TABLE ${tb} (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
  App._migrateDiskDb(diskDb);
  const cols = []; const st = diskDb.prepare('PRAGMA table_info(kontrolltermine)'); while (st.step()) cols.push(st.getAsObject().name); st.free();
  check(['angefragt_am','angefragt_von','bestaetigt_am','nachbereitet_am'].every(c => cols.includes(c)), 'Statuskette-Spalten auch auf der Disk-Datenbank');
  diskDb.close();
  // Arbeitsliste + WV-Filter (Quelltext)
  const VIEWS_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8');
  check(/Arbeitsliste – heute \/ diese Woche/.test(VIEWS_SRC) && /termineOhneAbschluss/.test(VIEWS_SRC) && /termineOhnePruefer/.test(VIEWS_SRC) && /wvOhneVersand/.test(VIEWS_SRC) && /termineNichtAngefragt/.test(VIEWS_SRC), 'Dashboard-Arbeitsliste: überfällig, fällig, ohne Versand, ohne Abschluss, ohne Prüfer, nicht angefragt');
  check(/<option value="unerledigt" selected>/.test(VIEWS_SRC) && /status === 'unerledigt'\) show = st !== 'erledigt'/.test(fs.readFileSync(path.join(ROOT, 'src/js/modules/wiedervorlagen.js'), 'utf8')), 'WV-Liste: Standardfilter „unerledigt" (offen + überfällig)');
  // ICS
  const ics = App.icsText([{ uid: 'bhk-termin-790', date: '2026-12-01', title: 'BH-Kontrolle: BS Freiburg, Hauptstelle', location: 'BS Freiburg, Freiburg', description: 'Prüfer: Test' },
                           { uid: 'bhk-wv-5', todo: true, date: '2026-12-15', title: 'Wiedervorlage: Muster', description: 'Nachholung' }]);
  check(/UID:bhk-termin-790@berichtsheftkontrolle/.test(ics) && /DTSTAMP:\d{8}T\d{6}Z/.test(ics) && /DTEND;VALUE=DATE:20261202/.test(ics) && /LOCATION:BS Freiburg\\, Freiburg/.test(ics), 'ICS-Termin: stabile UID, DTSTAMP, DTEND (Folgetag), LOCATION maskiert');
  check(/BEGIN:VTODO[\s\S]*UID:bhk-wv-5@berichtsheftkontrolle[\s\S]*DUE;VALUE=DATE:20261215[\s\S]*END:VTODO/.test(ics), 'Wiedervorlagen als Aufgaben (VTODO mit Fälligkeit)');
  check(/SUMMARY:BH-Kontrolle: BS Freiburg\\, Hauptstelle/.test(ics), 'Komma im Schulnamen maskiert');
}

console.log('\n══ Stufe 3 (1): Jahresablauf, Ferien, Kampagnen-Ausschluss, Nachholtermin ══');
{
  const PH = sandbox.PlanungHandler;
  check(App.ferienBW().length >= 12 && App.istFerien('2025-12-25') === 'Weihnachtsferien 2025/26' && App.istFerien('2026-03-10') === '', 'Ferien BW: Richtwerte, Weihnachten erkannt, Schultag nicht');
  db.run(`INSERT INTO einstellungen (schluessel,wert) VALUES ('ferien_bw','[{"name":"Test","von":"2030-01-01","bis":"2030-01-05"}]')`);
  check(App.istFerien('2030-01-03') === 'Test' && App.istFerien('2025-12-25') === '', 'Eigene Ferienliste ersetzt die Richtwerte');
  db.run("DELETE FROM einstellungen WHERE schluessel='ferien_bw'");
  const st = App.jahresstand();
  check(typeof st.azubis === 'number' && typeof st.termineOffen === 'number' && 'kampagne' in st && 'importAlterTage' in st, 'Jahresstand liefert Kennzahlen des Ablaufs');
  check(App.naechsterSchritt({ pruefer: 0 }).schritt === 'pruefer' && App.naechsterSchritt({ pruefer: 1, azubis: 0 }).schritt === 'import', 'Schnellstart: erst Prüfer, dann Import');
  check(App.naechsterSchritt({ pruefer: 1, azubis: 5, ohneAbschluss: 2 }).schritt === 'abschluss' && App.naechsterSchritt({ pruefer: 1, azubis: 5, wvUeberfaellig: 3 }).schritt === 'wv', 'Nächster Schritt: offene Abschlüsse vor überfälligen WV');
  check(App.naechsterSchritt({ pruefer: 1, azubis: 5, kampagne: { termine: 0, tageBis: 30, titel: 'K', vonIso: '2026-11-20' } }).schritt === 'kampagne', 'Kampagne ohne Termine in den nächsten 8 Wochen → planen');
  check(App.naechsterSchritt({ pruefer: 1, azubis: 5, importAlterTage: 200, kampagne: { termine: 3, tageBis: 30 } }).schritt === 'import' && App.naechsterSchritt({ pruefer: 1, azubis: 5, importAlterTage: 10, kampagne: { termine: 3, tageBis: 30 } }).schritt === 'ok', 'Alter Import → aktualisieren, sonst alles im grünen Bereich');
  // Kampagnen-Ausschluss bereits kontrollierter Azubis
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,durchgefuehrt_datum,status,typ,berufsschule_id) VALUES (795,'2026-10-06','2026-10-06','durchgefuehrt','schulkontrolle',1)`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (7951,795,1,'in_ordnung',1),(7952,795,2,'',0),(7953,795,3,'',0)`);
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (795,1),(795,2),(795,3)`);
  App.invalidateTerminCache();
  const gr = [{ schule: 'BS Freiburg', schueler: [{ id: 1 }, { id: 2 }] }, { schule: 'Nur Eins', schueler: [{ id: 1 }] }];
  const r = PH._ohneKontrollierte(gr, '2026-08-01');
  check(r.ausgeschlossen === 2 && r.gruppen.length === 1 && r.gruppen[0].schueler.length === 1 && r.gruppen[0].schueler[0].id === 2, 'Seit Schuljahresbeginn kontrollierte Azubis fallen aus der Kampagne, leere Gruppen verschwinden');
  check(PH._ohneKontrollierte(gr, '2026-12-01').ausgeschlossen === 0, 'Stichtag nach der Kontrolle → niemand ausgeschlossen');
  // Nachholtermin aus Abwesenden: Azubi 1 (Amt 93, eigen) abwesend, Azubi 2 (Amt 94) und 3 (Amt 76) fremd
  App.run("UPDATE kontrollergebnisse SET anwesend=0, ergebnis='' WHERE id=7951");
  App.run("UPDATE kontrollergebnisse SET anwesend=1, ergebnis='in_ordnung' WHERE id=7952");
  const nh = PH._nachholterminAnlegen(795, '2026-10-27');
  check(nh.ok && nh.anzahl === 1, `Nachholtermin nur mit den abwesenden Azubis des eigenen Amts (${nh.anzahl})`);
  const nt = App.query('SELECT * FROM kontrolltermine WHERE id=?', [nh.id])[0];
  check(nt && nt.geplant_datum === '2026-10-27' && nt.berufsschule_id === 1 && /Nachholtermin zu (06\.10\.2026|2026-10-06)/.test(nt.bemerkung), 'Nachholtermin an derselben Schule mit Bezug auf den Ursprungstermin');
  check(App.getTerminSchueler(nh.id).map(s => s.id).join(',') === '1', 'Zugeordnet ist genau der abwesende eigene Azubi');
  check(!PH._nachholterminAnlegen(790, '2026-12-10').ok, 'Termin ohne Abwesende → kein Nachholtermin');
  const VIEWS_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8');
  check(/Wo stehen wir\?/.test(VIEWS_SRC) && /Schnellstart – in drei Schritten/.test(VIEWS_SRC) && /Nächster Schritt: \$\{esc\(ns\.text\)\}/.test(VIEWS_SRC), 'Dashboard: Jahresablauf-Startseite und Schnellstart');
  check(/jahreskalender\(sjStart, bsId\)/.test(VIEWS_SRC) && /Diese Woche \(KW/.test(VIEWS_SRC) && /blockKws/.test(VIEWS_SRC) && /ferien\.find/.test(VIEWS_SRC), 'Jahreskalender mit Kampagnenfenstern, Blockwochen, Ferien und „Diese Woche"');
  check(/kampOhneKontrollierte/.test(PLANUNG_SRC) && /nachholterminAnlegen\(\$\{t\.id\}\)/.test(VIEWS_SRC), 'Assistent-Schalter und Nachholtermin-Knopf verdrahtet');
}

console.log('\n══ Stufe 3 (3): LFK-Regeln, Blockplan-Übernahme, Kontrolltag-Cockpit ══');
{
  check(App.lfkRegeln()['034'] === 2 && App.lfkRegeln()['032'] === 3, 'LFK-Standardregeln (Obstbau ab 2., Gemüsebau ab 3. Jahr)');
  App.lfkRegelnSetzen('034;3\n099;2');
  check(App.lfkRegeln()['034'] === 3 && App.lfkRegeln()['099'] === 2 && !App.lfkRegeln()['032'], 'Eigene Regeltabelle ersetzt den Standard');
  App.lfkRegelnSetzen('');
  check(App.lfkRegeln()['032'] === 3, 'Leere Eingabe = Standard');
  check(!/const lfkRegeln = \{/.test(APP_SRC) && /this\.lfkRegeln\(\)\[frCode\]/.test(APP_SRC), 'getAktuelleSchule liest die Regeltabelle');
  const n = App.blockplanAusText(1, '2025/2026', '1: 36-38, 2\nLJ 2; 50-3\nquatsch');
  check(n === 4 + 6, `Blockplan aus Text: Einzelwochen und Bereiche über den Jahreswechsel (${n} Wochen)`);
  check(App.scalar("SELECT COUNT(*) FROM blockplan WHERE berufsschule_id=1 AND schuljahr='2025/2026' AND lehrjahr=2") === 6 && App.scalar("SELECT COUNT(*) FROM blockplan WHERE berufsschule_id=1 AND schuljahr='2025/2026' AND lehrjahr=2 AND kalenderwoche IN (52,1)") === 2, 'Bereich 50-3 umfasst 50,51,52,1,2,3 (2025 ohne KW 53)');
  check(App.blockplanAusText(1, '2026/2027', '3: 52-1') === 3, 'Im 53-Wochen-Jahr 2026 umfasst 52-1 auch die KW 53');
  const k = App.blockplanKopieren(1, '2025/2026', '2027/2028');
  check(k === 10 && App.scalar("SELECT COUNT(*) FROM blockplan WHERE berufsschule_id=1 AND schuljahr='2027/2028'") === 10, 'Schuljahr kopieren übernimmt alle Wochen');
  // Cockpit: drei Ergebnisse um 9:00, 9:12, 9:24 → Ø 12 Min., 2 offen → fertig um 9:48
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,typ) VALUES (796,'2026-09-11','geplant','schulkontrolle')`);
  db.run(`INSERT INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis,anwesend,geaendert_am) VALUES (796,1,'in_ordnung',1,'2026-09-11 09:00:00'),(796,2,'in_ordnung',1,'2026-09-11 09:12:00'),(796,3,'post_an_rp',1,'2026-09-11 09:24:00'),(796,901,'',1,''),(796,4,'',1,'')`);
  const c = App.kontrolltagCockpit(796, new Date('2026-09-11T09:24:00'));
  check(c.fertig === 3 && c.offen === 2 && c.minutenProAzubi === 12 && c.prognose && c.prognose.getHours() === 9 && c.prognose.getMinutes() === 48, `Cockpit: Ø ${c.minutenProAzubi} Min., ${c.offen} offen → fertig ${c.prognose?.getHours()}:${c.prognose?.getMinutes()}`);
  check(App.kontrolltagCockpit(796, new Date('2026-09-12T09:24:00')).minutenProAzubi === null, 'Ohne heutige Ergebnisse keine Prognose');
  check(/await App\.prompt\('Begründung für die Übergabe an den Prüfungsausschuss/.test(KONTROLLE_SRC) && /\[PA\] \$\{grund\.trim\(\)\}/.test(KONTROLLE_SRC), 'Prüfungsausschuss verlangt eine Begründung, die in der Bemerkung landet');
  check(/StammdatenTab\._blockplanKopieren\(\)/.test(fs.readFileSync(path.join(ROOT, 'src/js/modules/stammdaten.js'), 'utf8')) && /id="setLfkRegeln"/.test(fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8')), 'Blockplan-Knöpfe und LFK-Regeltabelle in der Oberfläche');
}

console.log('\n══ Alte Termine ausblenden (Regel statt Archiv-Status) ══');
{
  const h = '2026-09-16';
  check(App.terminAktuell({ status: 'geplant', geplant_datum: '2025-01-01' }, h) === 'anstehend', 'Geplanter Termin in der Vergangenheit bleibt „anstehend/offen" (Abschluss fehlt)');
  check(App.terminAktuell({ status: 'durchgefuehrt', geplant_datum: '2026-08-01' }, h) === 'kuerzlich', 'Durchgeführt vor 6 Wochen → kürzlich');
  check(App.terminAktuell({ status: 'durchgefuehrt', geplant_datum: '2026-06-01' }, h) === 'alt', 'Durchgeführt vor > 90 Tagen → alt');
  const VIEWS_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8');
  check(/optgroup label="Anstehend \/ offen/.test(VIEWS_SRC) && /ältere Termine anzeigen/.test(VIEWS_SRC) && /\^Nacherfassung\/\.test\(t\.bemerkung/.test(VIEWS_SRC), 'Durchführung: Dropdown in Anstehend / Kürzlich, ältere und Nacherfassungen nur auf Wunsch');
  check(/<option value="nachbereitung">/.test(VIEWS_SRC) && /<option value="alt">/.test(VIEWS_SRC) && /data-alt=/.test(VIEWS_SRC), 'Planung: Filter „Nachbereitung offen" und „Archiv"');
  check(/st === 'durchgefuehrt' && !alt/.test(PLANUNG_SRC) && /status === 'nachbereitung'/.test(PLANUNG_SRC), 'Planungsfilter blendet alte durchgeführte Termine standardmäßig aus');
  check(/kt\.geplant_datum BETWEEN '\$\{berVon\}' AND '\$\{berBis\}'/.test(VIEWS_SRC) && /Schuljahr \$\{o\}/.test(VIEWS_SRC), 'Berichte: Export-Liste nach Schuljahr (Standard laufendes)');
}

console.log('\n══ Termine archivieren ══');
{
  const PH = sandbox.PlanungHandler;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/js/modules/sammel.js'), 'utf8') + '\n;globalThis.Sammel = Sammel;', sandbox, { filename: 'sammel.js' });
  const Sammel = sandbox.Sammel;
  const heute = App._heuteIso();
  const zukunft = `${new Date().getFullYear() + 1}-05-10`;
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,pruefer,typ) VALUES (9601,'${zukunft}','geplant','Pix','schulkontrolle'),(9602,'${heute}','durchgefuehrt','Pix','schulkontrolle'),(9603,'${zukunft}','geplant','','schulkontrolle')`);
  const offenVor = App.scalar(`SELECT COUNT(*) FROM kontrolltermine WHERE status='geplant' AND ${App.TERMIN_NICHT_ARCHIVIERT} AND geplant_datum >= ?`, [heute]);
  check(App.terminAktuell(App.query('SELECT * FROM kontrolltermine WHERE id=9601')[0]) === 'anstehend' && App.terminAktuell(App.query('SELECT * FROM kontrolltermine WHERE id=9602')[0]) === 'kuerzlich', 'Vorher: geplanter Termin „anstehend“, eben durchgeführter „kürzlich“');
  // Archivieren
  check(App.terminArchivieren([9601, 9602]) === 2 && App.scalar('SELECT archiviert_am FROM kontrolltermine WHERE id=9601') === heute, 'terminArchivieren setzt das Datum, zählt die geänderten Termine');
  check(App.terminArchivieren(9601) === 0 && App.terminArchivieren([0, 424242]) === 0, 'Schon archiviert bzw. unbekannt → keine Änderung');
  const t1 = App.query('SELECT * FROM kontrolltermine WHERE id=9601')[0], t2 = App.query('SELECT * FROM kontrolltermine WHERE id=9602')[0];
  check(App.terminAktuell(t1) === 'alt' && App.terminAktuell(t2) === 'alt' && t1.status === 'geplant' && t2.status === 'durchgefuehrt', 'Archivierte zählen als „alt“ (Terminwahl der Durchsicht) – der Status bleibt');
  check(App.scalar(`SELECT COUNT(*) FROM kontrolltermine WHERE status='geplant' AND ${App.TERMIN_NICHT_ARCHIVIERT} AND geplant_datum >= ?`, [heute]) === offenVor - 1, 'Archivierter geplanter Termin zählt nicht mehr zu den offenen Terminen');
  // Filter der Termine-Liste
  const zeile = (id, st, alt, archiv, nb) => ({ dataset: { id: String(id), status: st, alt: alt ? '1' : '0', archiv: archiv ? '1' : '0', nachbereitet: nb ? '1' : '0' }, style: {} });
  const rows = [zeile(9601, 'geplant', true, true), zeile(9603, 'geplant', false, false), zeile(9602, 'durchgefuehrt', true, true), zeile(1, 'durchgefuehrt', false, false)];
  const qAlt = sandbox.document.querySelectorAll, gAlt = sandbox.document.getElementById;
  sandbox.document.querySelectorAll = (sel) => sel === '#planTableBody tr' ? rows : [];
  sandbox.document.getElementById = () => null;
  const sichtbar = (f) => { PH.filterStatus(f); return rows.filter(r => r.style.display !== 'none').map(r => r.dataset.id).join(); };
  check(sichtbar('geplant') === '9603' && sichtbar('nachbereitung') === '1' && sichtbar('durchgefuehrt') === '1', 'Filter „Geplante“, „Nachbereitung offen“ und „Durchgeführt“ zeigen archivierte Termine nicht');
  check(sichtbar('alt') === '9601,9602' && sichtbar('all') === '9601,9603,9602,1', 'Filter „Archiv“ zeigt sie, „Alle“ zeigt alles');
  sandbox.document.querySelectorAll = qAlt; sandbox.document.getElementById = gAlt;
  // Zurückholen und Sammelauswahl
  let neu = 0; PH._auffrischen = () => { neu++; };
  check(PH.terminArchivieren(9601, false) === 1 && (App.scalar('SELECT archiviert_am FROM kontrolltermine WHERE id=9601') || '') === '' && neu === 1 && App.terminAktuell(App.query('SELECT * FROM kontrolltermine WHERE id=9601')[0]) === 'anstehend', 'Aus dem Archiv holen: Termin steht wieder in den laufenden Listen, Liste neu gezeichnet');
  Sammel._ids = new Set([9601, 9603]);
  check(Sammel._alleArchiviert() === false && Sammel.archivieren(true) === 2 && Sammel._ids.size === 0 && App.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE id IN (9601,9603) AND archiviert_am != ''") === 2, 'Auswahlleiste: mehrere Termine auf einmal archiviert, Auswahl aufgehoben');
  Sammel._ids = new Set([9601, 9603]);
  check(Sammel._alleArchiviert() === true && Sammel.archivieren(false) === 2 && App.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE id IN (9601,9603) AND archiviert_am != ''") === 0, 'Auswahl nur aus archivierten → „Aus dem Archiv holen“');
  // Schema an drei Stellen, Verdrahtung
  const V = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8'), P = fs.readFileSync(path.join(ROOT, 'src/js/modules/planung.js'), 'utf8'),
    S = fs.readFileSync(path.join(ROOT, 'src/js/modules/sammel.js'), 'utf8'), T = fs.readFileSync(path.join(ROOT, 'src/js/modules/termin-seite.js'), 'utf8'), K = fs.readFileSync(path.join(ROOT, 'src/js/modules/kontrolle.js'), 'utf8');
  check((APP_SRC.match(/archiviert_am TEXT DEFAULT ''/g) || []).length === 3, 'Spalte archiviert_am: SCHEMA, migrateDB und _migrateDiskDb');
  {
    const diskDb = new SQL.Database();
    diskDb.run(`CREATE TABLE kontrolltermine (id INTEGER PRIMARY KEY AUTOINCREMENT, geplant_datum TEXT, status TEXT)`);
    for (const tb of ['schueler','kontrollergebnisse','berufsschulen','klassen','abschlussjahrgaenge','fachrichtungen','wiedervorlagen']) diskDb.run(`CREATE TABLE ${tb} (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
    App._migrateDiskDb(diskDb);
    const cols = []; const st = diskDb.prepare('PRAGMA table_info(kontrolltermine)'); while (st.step()) cols.push(st.getAsObject().name); st.free();
    check(cols.includes('archiviert_am'), 'archiviert_am auch auf der Disk-Datenbank');
    diskDb.close();
  }
  check(/data-archiv="\$\{t\.archiviert_am \? 1 : 0\}"/.test(V) && /label: '▣ Archivieren', onclick: `PlanungHandler\.terminArchivieren\(\$\{t\.id\}, true\)`/.test(V) && /label: '↺ Aus dem Archiv holen', onclick: `PlanungHandler\.terminArchivieren\(\$\{t\.id\}, false\)`/.test(V) && /badge-archiv/.test(V), 'Termine-Liste: Zeilenmenü „Archivieren“ / „Aus dem Archiv holen“, Marke „Archiviert“');
  check(/<option value="alt">Archiv \(archiviert oder älter als 90 Tage\)<\/option>/.test(V) && /planFilterVorher/.test(V), 'Filter „Archiv“ benannt, gewählter Filter bleibt über das Neuzeichnen');
  check(/onclick: 'Sammel\.archivieren\(true\)'/.test(S) && /PlanungHandler\.terminArchivieren\(\$\{t\.id\}, true\)/.test(T), 'Auswahlleiste und Termin-Seite bieten das Archivieren an');
  check((V.match(/COALESCE\(kt\.archiviert_am,''\)=''/g) || []).length >= 5 && /status='geplant' AND COALESCE\(kt\.archiviert_am,''\)='' ORDER BY/.test(P) && /status='geplant' AND COALESCE\(archiviert_am,''\)='' ORDER BY geplant_datum/.test(K), 'Startseite, ICS-Export und Zieltermine lassen archivierte Termine aus');
  check(/Termine archivieren/.test(V), 'Hilfe beschreibt das Archivieren');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
