// ═══════════════════════════════════════════════════════════════════
//  Globale Filter: Mehrfachauswahl + AP∪ZP-Vereinigung
//  Ausführen:  node tests/filter-test.mjs
//
//  AP-Jahrgänge und ZP-Kohorten sind kombinierbar: Sind beide Dimensionen
//  eingeschränkt, wirkt die Auswahl als VEREINIGUNG (Azubi gehört zu einem
//  gewählten AP-Jahrgang ODER einer gewählten ZP-Kohorte). Getestet werden
//  gf() für alle Entitäten, getStandortgruppen mit Wertelisten und die
//  Mehrfachauswahl im Planungs-Dialog (Quelltext-Zusicherungen).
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
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/js/app-core.js'), 'utf8');
const PLANUNG_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/planung.js'), 'utf8');
const STAMM_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/stammdaten.js'), 'utf8');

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

// ── Testbestand: 2 AP-Jahrgänge, 2 ZP-Kohorten, gemischte Azubis ──
db.run(`INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr) VALUES
  (1,'S2027','Sommer',2027),(2,'W2028','Winter',2028),(3,'S2029','Sommer',2029)`);
db.run(`INSERT INTO berufsschulen (id,name) VALUES (1,'BS Nord'),(2,'BS Süd')`);
db.run(`DELETE FROM fachrichtungen`); // migrateDB legt Standard-Fachrichtungen an
db.run(`INSERT INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (1,'GL','GaLaBau','Gärtner'),(2,'ZI','Zierpflanzenbau','Gärtner')`);
db.run(`INSERT INTO klassen (id,berufsschule_id,jahrgang_id,fachrichtung_id,klassenbezeichnung) VALUES
  (1,1,1,1,'GaLa S2027'),(2,2,2,2,'Zier W2028'),(3,1,3,1,'GaLa S2029')`);
db.run(`INSERT INTO betriebe (id,name,betriebsnummer) VALUES (1,'Gärtnerei A',NULL),(2,'Gärtnerei B',NULL)`);
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,jahrgang_id,klasse_id,fachrichtung_id,betrieb_id,zwischenpruefung,zustaendiges_amt,bav_status) VALUES
  (1,'Eins','A',1,1,1,1,1,'H2026','FR',''),
  (2,'Zwei','B',1,2,2,2,2,'F2027','KA',''),
  (3,'Drei','C',1,1,1,1,1,'F2027','FR',''),
  (4,'Vier','D',1,3,3,1,2,'H2027','FR',''),
  (5,'Fuenf','E',1,NULL,NULL,NULL,NULL,'','FR','')`);
db.run(`INSERT INTO kontrolltermine (id,geplant_datum,jahrgang_id) VALUES (10,'2026-09-01',1),(20,'2026-09-02',2),(30,'2026-09-03',3)`);
db.run(`INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (10,1),(20,2),(30,3)`);

const ids = (sql) => App.query(sql).map(r => r.id).sort((a, b) => a - b);

console.log('══ gf(schueler): AP und ZP einzeln (wie bisher) ══');
{
  App.filterJahrgang = [1]; App.filterZp = [];
  check(JSON.stringify(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`)) === '[1,3]',
    'Nur AP S2027 → Azubis 1 und 3');
  App.filterJahrgang = []; App.filterZp = ['F2027'];
  check(JSON.stringify(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`)) === '[2,3]',
    'Nur ZP F2027 → Azubis 2 und 3');
}

console.log('\n══ gf(schueler): AP + ZP kombiniert = Vereinigung ══');
{
  // Das Nutzer-Szenario: mehrere ZP-Kohorten UND mehrere AP-Jahrgänge zugleich
  App.filterJahrgang = [1, 2]; App.filterZp = ['H2026', 'H2027'];
  const r = ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`);
  check(JSON.stringify(r) === '[1,2,3,4]',
    `AP {S2027,W2028} ∪ ZP {H2026,H2027} → Azubis 1,2,3,4 (bekommen: ${JSON.stringify(r)})`);
  // Eine UND-Verknüpfung hätte hier nur Azubi 1 geliefert (jg 1 UND zp H2026)
  App.filterJahrgang = [2]; App.filterZp = ['H2026'];
  const r2 = ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`);
  check(JSON.stringify(r2) === '[1,2]',
    `AP W2028 ∪ ZP H2026 → Azubis 1 und 2, nicht leer (UND wäre falsch): ${JSON.stringify(r2)}`);
}

console.log('\n══ gf: Sentinels ("Keine") bleiben wirksam ══');
{
  App.filterJahrgang = [-1]; App.filterZp = [];
  check(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`).length === 0, 'Keine AP → leere Liste');
  App.filterJahrgang = [-1]; App.filterZp = ['H2026'];
  check(JSON.stringify(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`)) === '[1]',
    'Keine AP + ZP H2026 → nur die ZP-Kohorte (Vereinigung mit leerer Menge)');
}

console.log('\n══ gf: Vereinigung auf allen Entitäten ══');
{
  App.filterJahrgang = [2]; App.filterZp = ['H2026'];
  check(JSON.stringify(ids(`SELECT k.id FROM klassen k WHERE 1=1${App.gf('k')}`)) === '[1,2]',
    'Klassen: GaLa S2027 (über ZP-Schüler) + Zier W2028 (über AP)');
  check(JSON.stringify(ids(`SELECT bs.id FROM berufsschulen bs WHERE 1=1${App.gf('bs')}`)) === '[1,2]',
    'Schulen: beide Standorte betroffen');
  check(JSON.stringify(ids(`SELECT b.id FROM betriebe b WHERE 1=1${App.gf('b')}`)) === '[1,2]',
    'Betriebe: beide Betriebe betroffen');
  check(JSON.stringify(ids(`SELECT kt.id FROM kontrolltermine kt WHERE 1=1${App.gf('kt')}`)) === '[10,20]',
    'Termine: Termin des AP-Jahrgangs + Termin mit ZP-Schülern');
  // Weitere Dimensionen bleiben UND-verknüpft
  App.filterFachrichtungen = [2];
  check(JSON.stringify(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`)) === '[2]',
    'Fachrichtung wirkt zusätzlich als UND-Einschränkung');
  App.filterFachrichtungen = [];
  App.filterJahrgang = []; App.filterZp = [];
}

console.log('\n══ getStandortgruppen: Wertelisten + Vereinigung ══');
{
  const alle = App.getStandortgruppen({});
  check(alle.reduce((n, g) => n + g.schueler.length, 0) === 5, 'Ohne Filter: alle 5 Azubis gruppiert');
  const g1 = App.getStandortgruppen({ jahrgangId: [1, 2] });
  check(g1.reduce((n, g) => n + g.schueler.length, 0) === 3, 'Liste von AP-Jahrgängen wird akzeptiert (3 Azubis)');
  const g2 = App.getStandortgruppen({ jahrgangId: 2, zwischenpruefung: ['H2026', 'H2027'] });
  const g2ids = g2.flatMap(g => g.schueler.map(s => s.id)).sort();
  check(JSON.stringify(g2ids) === '[1,2,4]',
    `AP W2028 ∪ ZP {H2026,H2027} → Azubis 1,2,4 (bekommen: ${JSON.stringify(g2ids)})`);
  const g3 = App.getStandortgruppen({ amt: ['FR'], fachrichtungId: [1] });
  check(g3.flatMap(g => g.schueler.map(s => s.id)).sort().join(',') === '1,3,4',
    'Amt- und Fachrichtungs-Listen wirken als UND');
}

console.log('\n══ Quelltext-Zusicherungen: keine Exklusivität mehr, Planung mehrfach ══');
{
  check(!/deaktiviert/.test(APP_SRC.match(/refreshJgDropdown\(\) \{[\s\S]*?\n  \},/)[0]),
    'Jahrgangs-Dropdown kennt keinen Exklusiv-Modus mehr');
  check(/_applyJgZp\(\)/.test(APP_SRC), 'Kombinierte AP/ZP-Übernahme vorhanden');
  check(/jgHit \|\| zpHit/.test(PLANUNG_SRC), 'Planung: AP/ZP-Vereinigung in der Klassenliste');
  check(/_terminFilterHtml\(/.test(PLANUNG_SRC) && /chk-tf-/.test(PLANUNG_SRC),
    'Planung: Termin-Dialog nutzt Mehrfachauswahl-Filter');
  check(/this\._terminFilterHtml\(d\.jahrgaenge/.test(PLANUNG_SRC) && /addTermin\(\) \{ this\._terminDialog\(null\); \}/.test(PLANUNG_SRC) && /editTermin\(id\) \{ this\._terminDialog\(id\); \}/.test(PLANUNG_SRC),
    'Mehrfachauswahl in BEIDEN Dialogen (Neu + Bearbeiten)');
  check(!/option value="">Abschlussprüfung: Alle/.test(PLANUNG_SRC),
    'Alte Einfachauswahl-Selects sind entfernt');
  // Stammdaten-Azubi-Liste: eigene JG/ZP-Mehrfachauswahl mit Vereinigung
  check(/chk-az-jg/.test(STAMM_SRC) && /chk-az-zp/.test(STAMM_SRC),
    'Stammdaten: JG- und ZP-Checkboxen in der Azubi-Liste');
  check(/teile\.join\(' OR '\)/.test(STAMM_SRC),
    'Stammdaten: JG/ZP-Auswahl wirkt als Vereinigung');
  check(!/option value="">Alle JG</.test(STAMM_SRC),
    'Stammdaten: alte JG-Einfachauswahl ist ersetzt');
}

console.log('\n══ Zusatzfilter ("+ Filter"): Mehrfachauswahl mit ODER-Verknüpfung ══');
{
  // z.B. mehrere Zwischenprüfungstermine gleichzeitig im Chip-Filter
  App.extraFilters = [{ field: 'zwischenpruefung', value: ['H2026', 'H2027'] }];
  const r = ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`);
  check(JSON.stringify(r) === '[1,4]', `ZP-Chip {H2026,H2027} → Azubis 1 und 4 (bekommen: ${JSON.stringify(r)})`);
  check(App._efAktiv({ value: ['x'] }) === true && App._efAktiv({ value: [] }) === false && App._efAktiv({ value: '' }) === false,
    'Leere Auswahl gilt als inaktiv (kein Filter)');
  // Alt-Zustand (Einzelwert als String) funktioniert weiter
  App.extraFilters = [{ field: 'zwischenpruefung', value: 'F2027' }];
  check(JSON.stringify(ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`)) === '[2,3]',
    'Einzelwert (Alt-Format) wird weiterhin unterstützt');
  App.extraFilters = [];
  // „Inaktive Azubi“ hebt die Vorgabe „Aktive BAV“ auf – sonst blieben beendete
  // (= meist inaktive) Azubis trotz „Aktive + Inaktive“ unsichtbar
  App.filterBavStatus = 'aktiv';
  check(/NOT LIKE '%Ende%'/.test(App.gf('s')), 'Vorgabe „Aktive BAV“: beendete Verträge ausgeblendet');
  App.extraFilters = [{ field: 'status_inaktiv', value: 'alle' }];
  check(!/Ende/.test(App.gf('s')) && App._extraFilterSql().overrideAktiv === true, '„Aktive + Inaktive“: Vorgabe „Aktive BAV“ setzt aus');
  App.extraFilters = [{ field: 'status_inaktiv', value: 'ja' }];
  check(!/Ende/.test(App.gf('s')) && /s\.aktiv = 0/.test(App.gf('s')), '„Nur inaktive“: ebenfalls ohne BAV-Vorgabe');
  App.filterBavStatus = 'ende';
  check(/s\.bav_status LIKE '%Ende%'/.test(App.gf('s')), 'Ausdrücklich „Beendete BAV“ bleibt auch mit Inaktiv-Filter');
  App.filterBavStatus = 'aktiv'; App.extraFilters = [];
  check(/chk-ef-/.test(APP_SRC) && /_efChange/.test(APP_SRC), 'Chip-Filter rendern Häkchen-Dropdowns');
}

console.log('\n══ Kontroll-Vorlagen: Kohorten aus Datum + Stammdaten ══');
{
  // PlanungHandler in derselben Sandbox laden (nutzt das App-Objekt oben)
  sandbox.esc = (x) => String(x ?? '');
  sandbox.todayStr = () => '2026-08-14';
  sandbox.formatDate = (d) => String(d || '');
  vm.runInContext(PLANUNG_SRC + '\n;globalThis.__PH = PlanungHandler;', sandbox, { filename: 'planung.js' });
  const PH = sandbox.__PH;
  // Erwartungswerte mit denselben Formeln aus dem echten Datum ableiten
  // (der Test muss in jedem Monat laufen) und die nötigen Kohorten anlegen
  const heute = new Date(), j = heute.getFullYear(), m = heute.getMonth();
  // Fenster Nov./Dez. läuft bis 18. Dezember, danach zielt die Vorlage auf das
  // nächste Fenster (Ziel ist immer AP S/ZP F im Jahr nach dem Fenster)
  const folgeJahr = PH._kampFensterRoh('kontrolle23', heute).bis.getFullYear() + 1;
  check(PH._kampFensterRoh('kontrolle23', new Date(2026, 11, 18)).bis.getFullYear() === 2026 && PH._kampFensterRoh('kontrolle23', new Date(2026, 11, 22)).bis.getFullYear() === 2027, 'Fenster Kontrolle 2.+3. AJ endet am 18. Dezember');
  // Fenster ZP Herbst läuft bis 20. November (der Tag zählt ganz), danach gilt das Folgejahr
  const zpHJahr = (m < 10 || (m === 10 && heute.getDate() <= 20)) ? j : j + 1;
  db.run(`INSERT OR IGNORE INTO abschlussjahrgaenge (bezeichnung,typ,jahr) VALUES ('S${folgeJahr}','Sommer',${folgeJahr})`);
  db.run(`INSERT INTO schueler (nachname,vorname,aktiv,zwischenpruefung) VALUES
    ('VorlF','T',1,'F${folgeJahr}'),('VorlH','T',1,'H${folgeJahr - 1}'),('VorlZH','T',1,'H${zpHJahr}')`);
  const vorlagen = PH._kontrollVorlagen();
  const v23 = vorlagen.find(v => v.key === 'kontrolle23');
  check(v23.jgLabels.includes('S' + folgeJahr) && v23.zps.includes('F' + folgeJahr) && v23.zps.includes('H' + (folgeJahr - 1)),
    `2.+3. AJ: AP S${folgeJahr} ∪ ZP F${folgeJahr} ∪ ZP H${folgeJahr - 1} (${[...v23.jgLabels, ...v23.zps].join(' + ')})`);
  check(v23.fehlt.length === 0, 'Alle Kohorten der Vorlage in den Stammdaten gefunden');
  const vApW = vorlagen.find(v => v.key === 'apW');
  check(vApW.jgLabels.length === 1 && vApW.jgLabels[0].startsWith('W'),
    `AP Winter: nächster Winter-Jahrgang aus den Stammdaten (${vApW.jgLabels[0]})`);
  const vZpH = vorlagen.find(v => v.key === 'zpH');
  check(vZpH.zps.length === 1 && vZpH.zps[0] === 'H' + zpHJahr, `ZP Herbst: ${vZpH.zps[0]}`);
  // Anwenden setzt die globalen Filter (Vereinigung greift dann über gf())
  App.renderCurrentView = () => {};
  PH._applyVorlage('kontrolle23');
  check(App.filterJahrgang.length === v23.jgIds.length && App.filterZp.length === v23.zps.length,
    'Ein Klick setzt AP- und ZP-Filter gleichzeitig');
  const treffer = ids(`SELECT s.id FROM schueler s WHERE s.aktiv=1${App.gf('s')}`);
  check(treffer.length > 0, `Vorlage liefert Azubis über die Vereinigung (${treffer.length} Treffer)`);
  App.filterJahrgang = []; App.filterZp = []; App.extraFilters = [];
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
