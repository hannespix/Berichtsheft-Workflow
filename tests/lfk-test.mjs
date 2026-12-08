// ══════════════════════════════════════════════════════════════════
//  Landesfachklasse: feste Schule je Fachrichtung
//  Ausführen:  node tests/lfk-test.mjs
//
//  Die Landesfachklasse Baumschule ist von Offenburg an die Edith-Stein-
//  Schule Freiburg umgezogen. Bisher kam die Schule allein aus der Angabe,
//  die IBYKUS beim Azubi nennt – dort steht noch die alte Schule. Die Regel
//  (Fachrichtung → ab Jahr) trägt deshalb jetzt auch die Schule.
// ══════════════════════════════════════════════════════════════════
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const initSqlJs = require(path.join(ROOT, 'libs/sql-wasm.js'));
const SQL = await initSqlJs({ locateFile: f => path.join(ROOT, 'libs', f) });
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const APP_SRC = read('src/js/app-core.js');
const VIEWS_SRC = read('src/js/modules/views.js');
const PLANUNG_SRC = read('src/js/modules/planung.js');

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

// ── Testbestand (erfundene Namen): Stichtag 08.12.2026 → S2027 = 3. Jahr ──
const HEUTE = '2026-12-08';
db.run(`DELETE FROM fachrichtungen`);
db.run(`INSERT INTO fachrichtungen (id,code,bezeichnung,typ) VALUES
  (1,'033','Baumschule','Gärtner'),(2,'034','Obstbau','Gärtner'),(3,'036','GaLaBau','Gärtner'),(4,'173','Baumschule','Fachwerker')`);
db.run(`INSERT INTO berufsschulen (id,name,ort) VALUES
  (1,'Edith-Stein-Schule','Freiburg'),(2,'Gewerbliche Schule Offenburg','Offenburg'),
  (3,'BS Heidelberg','Heidelberg'),(4,'Edith-Stein-Schule','Ravensburg')`);
db.run(`INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr) VALUES (1,'S2027','Sommer',2027),(2,'S2028','Sommer',2028)`);
db.run(`INSERT INTO klassen (id,berufsschule_id,jahrgang_id,fachrichtung_id,klassenbezeichnung,lehrjahr) VALUES
  (1,3,1,1,'Baum 3',3),(2,3,2,1,'Baum 2',2),(3,1,1,3,'GaLa 3',3),(4,3,1,2,'Obst 3',3)`);
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,fachrichtung_id,zustaendiges_amt,landesfachklasse) VALUES
  (1,'Ahorn','Ada',1,1,1,1,'93','Offenburg'),
  (2,'Birke','Ben',1,2,2,1,'93','Offenburg'),
  (3,'Linde','Lea',1,1,1,1,'93',''),
  (4,'Eiche','Emil',1,3,1,3,'93',''),
  (5,'Apfel','Anna',1,4,1,2,'93','Gewerbliche Schule Offenburg'),
  (6,'Ulme','Uwe',1,1,1,4,'93','Offenburg')`);
const azubi = id => App.query(`SELECT s.*, f.code as fr_code, bs.name as schule FROM schueler s
  LEFT JOIN fachrichtungen f ON s.fachrichtung_id=f.id LEFT JOIN klassen k ON s.klasse_id=k.id
  LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE s.id=?`, [id])[0];
const schule = (id, datum) => App.getAktuelleSchule(azubi(id), datum || HEUTE);

console.log('══ Standard: Baumschule ab dem 3. Jahr an der Edith-Stein-Schule Freiburg ══');
{
  check(App.LFK_SCHULEN_STANDARD['033'] === 'Edith-Stein-Schule Freiburg' && App.LFK_SCHULEN_STANDARD['173'] === 'Edith-Stein-Schule Freiburg' && !App.LFK_SCHULEN_STANDARD['034'],
    'Standard: feste Schule nur für Baumschule (Gärtner und Fachwerker)');
  check(App.lfkRegeln()['033'] === 3 && App.lfkSchulen()['033'] === 'Edith-Stein-Schule Freiburg', 'Regel und Schule ohne Einstellung aus dem Standard');
  const a = schule(1);
  check(a.schule === 'Edith-Stein-Schule' && a.isLandesfachklasse === true && a.lfkFest === true && a.lfkAngabe === 'Offenburg',
    `3. Jahr Baumschule mit IBYKUS-Angabe „Offenburg“ → Edith-Stein-Schule (${a.schule})`);
  check(App.lfkSchuleFuer('033').id === 1 && App.lfkSchuleFuer('033').ort === 'Freiburg',
    'Zwei gleichnamige Schulen in den Stammdaten: es zählt die in Freiburg');
  const b = schule(2);
  check(b.schule === 'BS Heidelberg' && b.isLandesfachklasse === false, '2. Jahr Baumschule bleibt an der regulären Schule');
  check(schule(2, '2027-10-01').schule === 'Edith-Stein-Schule' && schule(2, '2027-10-01').isLandesfachklasse === true,
    'Derselbe Azubi zum Termin im nächsten Schuljahr (3. Jahr) → Edith-Stein-Schule');
  const c = schule(3);
  check(c.schule === 'BS Heidelberg' && c.isLandesfachklasse === false, 'Ohne Landesfachklasse in IBYKUS bleibt der Azubi an der regulären Schule');
  check(schule(4).schule === 'Edith-Stein-Schule' && schule(4).isLandesfachklasse === false, 'GaLaBau unberührt');
  const o = schule(5);
  check(o.schule === 'Gewerbliche Schule Offenburg' && o.isLandesfachklasse === true && !o.lfkFest,
    'Obstbau (keine feste Schule): weiter die Angabe aus IBYKUS');
  check(schule(6).schule === 'Edith-Stein-Schule' && schule(6).lfkFest === true, 'Fachwerker Baumschule mit Landesfachklasse folgt derselben Schule');
}

console.log('\n══ Standortgruppen: die Landesfachklasse fällt mit den Klassen der Schule zusammen ══');
{
  const g = App.getStandortgruppen({ refDate: HEUTE });
  const ess = g.find(x => x.schule === 'Edith-Stein-Schule');
  check(ess && ess.schueler.map(s => s.id).sort().join(',') === '1,4,6' && ess.hasLFK && ess.hasRegulaer,
    `Edith-Stein-Schule: GaLaBau-Klasse und Landesfachklasse Baumschule in einer Gruppe (${ess ? ess.schueler.map(s => s.id).sort().join(',') : '–'})`);
  check(!g.some(x => x.schule === 'Offenburg'), 'Keine Gruppe „Offenburg“ mehr für die Baumschule');
  check(g.find(x => x.schule === 'Gewerbliche Schule Offenburg')?.schueler.length === 1, 'Obstbau steht weiter in Offenburg');
  check(App.berufsschuleIdZuName(ess.schule) === 1 || App.berufsschuleIdZuName(ess.schule) === 4, 'Gruppenname ist eine Schule der Stammdaten (Termin bekommt einen Ort)');
}

console.log('\n══ Namensauflösung ══');
{
  const A = t => App.lfkSchuleAufloesen(t);
  check(A('Edith-Stein-Schule Freiburg').id === 1, 'Name + Ort');
  check(A('edith stein schule freiburg').id === 1 && A('Edith‑Stein‑Schule  Freiburg'.replace(/‑/g, '-')).id === 1, 'Groß/Klein und Bindestriche egal');
  check(A('BS Heidelberg').id === 3 && A('Heidelberg').id === 3, 'Genauer Name; Ort allein genügt bei einem Treffer');
  check(A('Offenburg').id === 2, 'Teil des Namens');
  const n = A('Gartenbauschule Nirgendwo');
  check(n.id === null && n.name === 'Gartenbauschule Nirgendwo', 'Unbekannte Schule: Name bleibt, ohne Kennung (Einstellungen warnen)');
  check(A('') === null && App.lfkSchuleFuer('034') === null && App.lfkSchuleFuer('') === null, 'Leer = keine feste Schule');
}

console.log('\n══ Regeltabelle: Code;ab Jahr;Schule ══');
{
  check(App.lfkRegelnText().split('\n').includes('033;3;Edith-Stein-Schule Freiburg') && App.lfkRegelnText().split('\n').includes('034;2'),
    'Text der Tabelle: Schule als dritte Spalte, sonst wie bisher');
  App.lfkRegelnSetzen('033;3;BS Heidelberg\n034;2');
  check(App.lfkRegeln()['033'] === 3 && App.lfkSchulen()['033'] === 'BS Heidelberg' && !App.lfkSchulen()['034'], 'Eigene Schule gespeichert');
  check(schule(1).schule === 'BS Heidelberg' && schule(1).isLandesfachklasse === true, 'Eigene Schule gilt');
  App.lfkRegelnSetzen('033;3\n034;2');
  check(JSON.stringify(App.lfkSchulen()) === '{}' && schule(1).schule === 'Offenburg' && !schule(1).lfkFest,
    'Schule aus der Zeile genommen → wieder die Angabe aus IBYKUS (der Standard kommt nicht von selbst zurück)');
  App.lfkRegelnSetzen('034 2\n033,3');
  check(App.lfkRegeln()['034'] === 2 && App.lfkRegeln()['033'] === 3, 'Alte Schreibweisen (Leerzeichen, Komma) werden weiter gelesen');
  App.lfkRegelnSetzen('033;3;Schule; mit Semikolon');
  check(App.lfkSchulen()['033'] === 'Schule; mit Semikolon', 'Semikolon im Schulnamen bleibt erhalten');
  App.lfkRegelnSetzen('');
  check(App.lfkSchulen()['033'] === 'Edith-Stein-Schule Freiburg' && App.scalar("SELECT COUNT(*) FROM einstellungen WHERE schluessel IN ('lfk_regeln','lfk_schulen')") === 0,
    'Leere Eingabe = Standard des Programms, beide Einstellungen gelöscht');
  // Von Hand angepasste Jahres-Tabelle aus einem älteren Programmstand (ohne lfk_schulen)
  db.run(`INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('lfk_regeln','{"033":3,"034":3}')`);
  check(schule(1).schule === 'Edith-Stein-Schule' && App.lfkRegeln()['034'] === 3,
    'Bestehende eigene Jahres-Tabelle: die neue Schule gilt trotzdem (getrennte Einstellung)');
  db.run(`DELETE FROM einstellungen WHERE schluessel='lfk_regeln'`);
  db.run(`INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('lfk_schulen','kein json')`);
  check(App.lfkSchulen()['033'] === 'Edith-Stein-Schule Freiburg', 'Unlesbare Einstellung → Standard');
  db.run(`DELETE FROM einstellungen WHERE schluessel='lfk_schulen'`);
}

console.log('\n══ Anzeige ══');
{
  check(App.lfkText(azubi(1)) === 'Edith-Stein-Schule (ab dem 3. Ausbildungsjahr · Angabe in IBYKUS: Offenburg)', `Azubi-Seite nennt beide: ${App.lfkText(azubi(1))}`);
  check(App.lfkText(azubi(5)) === 'Gewerbliche Schule Offenburg' && App.lfkText(azubi(3)) === '' && App.lfkText(null) === '', 'Ohne feste Schule die Angabe aus IBYKUS; ohne Angabe leer');
  db.run(`UPDATE schueler SET landesfachklasse='Edith-Stein-Schule' WHERE id=1`);
  check(App.lfkText(azubi(1)) === 'Edith-Stein-Schule (ab dem 3. Ausbildungsjahr)', 'Stimmt IBYKUS schon, steht die Schule nur einmal da');
  db.run(`UPDATE schueler SET landesfachklasse='Offenburg' WHERE id=1`);
  const st = App.lfkRegelnStand();
  const b = st.find(r => r.code === '033'), ob = st.find(r => r.code === '034');
  check(b && b.ab === 3 && b.fachrichtung === 'Baumschule' && b.schule.id === 1 && ob && ob.schule === null && st.find(r => r.code === '173').fachrichtung === 'FW Baumschule',
    'Stand der Regeln für die Einstellungen (Fachrichtung, Jahr, Schule aus den Stammdaten)');
  db.run(`DELETE FROM berufsschulen WHERE name='Edith-Stein-Schule'`);
  check(App.lfkRegelnStand().find(r => r.code === '033').schule.id === null && schule(1).schule === 'Edith-Stein-Schule Freiburg',
    'Schule fehlt in den Stammdaten: Name der Regel gilt, Stand meldet „nicht gefunden“');
}

console.log('\n══ Verdrahtung ══');
{
  check(/const fest = this\.lfkSchuleFuer\(frCode\);/.test(APP_SRC) && /lfkFest: true, lfkAngabe: lfk/.test(APP_SRC), 'getAktuelleSchule fragt die feste Schule ab');
  check(/id="setLfkRegeln"[^>]*>\$\{esc\(App\.lfkRegelnText\(\)\)\}/.test(VIEWS_SRC) && /saveLfkRegeln\(\) \{/.test(VIEWS_SRC) && /_lfkStandHtml\(\) \{/.test(VIEWS_SRC) && /id="lfkRegelnStand"/.test(VIEWS_SRC),
    'Einstellungen: Tabelle mit Schule, Speichern, Stand der Regeln');
  check(/nicht unter Stammdaten → Berufsschulen gefunden/.test(VIEWS_SRC) && /033;3;Edith-Stein-Schule Freiburg/.test(VIEWS_SRC), 'Warnung bei unbekannter Schule und Beispiel in der Karte');
  check(/App\.lfkSchuleFuer\(r\.code\)/.test(PLANUNG_SRC), 'Schul-Filter im Termin-Dialog nennt die feste Schule');
  check(/zeile\('Landesfachklasse', App\.lfkText\(s\)\)/.test(read('src/js/modules/azubi-seite.js')) && /LFK: \$\{esc\(App\.lfkText\(s\)\)\}/.test(read('src/js/modules/import-handler.js')),
    'Azubi-Seite und Azubi-Dialog zeigen die geltende Schule');
  check(/Baumschule geht ab dem 3\. Jahr an die Edith-Stein-Schule Freiburg/.test(VIEWS_SRC), 'Hilfe nennt die Regel');
}

console.log(`\n═══ Ergebnis: ${passed} bestanden, ${failed} fehlgeschlagen ═══`);
process.exit(failed ? 1 : 0);
