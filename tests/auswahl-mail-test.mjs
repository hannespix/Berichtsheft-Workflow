// ═══════════════════════════════════════════════════════════════════
//  Durchsicht: Bögen und E-Mails an Betriebe nur für die Auswahl –
//  aus der Übersicht (markierte Azubis) und aus der Einzelansicht
//  Ausführen:  node tests/auswahl-mail-test.mjs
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
  console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} }, UndoManager: { push() {}, clear() {} },
  esc: (x) => String(x ?? ''), todayStr: () => '2026-12-18', dateStr: (d) => d.toISOString().slice(0, 10),
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '',
  addDaysStr: (n) => { const d = new Date('2026-12-18T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
  wvArtLabel: (a) => a,
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
vm.runInContext(read('src/js/modules/workflows.js') + '\n;globalThis.Workflows = Workflows;', sandbox, { filename: 'workflows.js' });
vm.runInContext(read('libs/pizzip.js'), sandbox, { filename: 'pizzip.js' });
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
const { __App: App, Workflows } = sandbox;
let modal = null; const toasts = [], dateien = [], schritte = [];
App.db = db; App.toast = (m) => { toasts.push(String(m)); }; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.openModal = (titel, body, fuss) => { modal = { titel, body, fuss }; }; App.closeModal = () => {};
App.downloadBlob = (daten, name, mime) => { dateien.push({ daten, name, mime }); };
App._heuteIso = () => '2026-12-18';
App.migrateDB();
App.currentUser = 'Muster, Max';
const schrittEcht = App.terminSchritt.bind(App);
App.terminSchritt = (tid, s) => { schritte.push([tid, s]); return schrittEcht(tid, s); };

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };

// ── Testbestand (erfundene Namen): laufender Termin 100, abgeschlossener 200 ──
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Zwei','B-1','zwei@example.org'),(11,'Gärtnerei Eins','B-2','eins@example.org'),(12,'Gärtnerei Brief','B-3','')");
db.run("INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,email,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Adler','Anna',1,1,1,10,'anna@example.org','2025-09-01','2028-08-31','93'),
  (2,'Berg','Ben',1,1,1,10,'','2025-09-01','2028-08-31','93'),
  (3,'Conrad','Clara',1,1,1,11,'','2025-09-01','2028-08-31','93'),
  (4,'Dorn','Dana',1,1,1,12,'','2025-09-01','2028-08-31','93'),
  (5,'Ernst','Emil',1,1,1,11,'','2025-09-01','2028-08-31','93'),
  (6,'Fremd','Finn',1,1,1,11,'','2025-09-01','2028-08-31','95')`);
db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (100,1,'2026-12-17','Muster, Max','geplant','schulkontrolle'),(200,1,'2026-11-17','Muster, Max','durchgefuehrt','schulkontrolle')");
db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,1),(100,2),(100,3),(100,4),(100,5),(100,6),(200,1),(200,2),(200,3)");
// Termin 100 läuft: 1 in Ordnung, 2 Mängel, 3 noch offen, 4 in Ordnung (Betrieb ohne E-Mail), 5 abwesend, 6 fremdes Amt
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,bemerkung) VALUES
  (501,100,1,'in_ordnung',1,''),(502,100,2,'post_an_rp',1,'Ordner fehlt'),(503,100,3,'',1,''),(504,100,4,'in_ordnung',1,''),(505,100,5,'',0,''),(506,100,6,'in_ordnung',1,''),
  (601,200,1,'in_ordnung',1,''),(602,200,2,'in_ordnung',1,''),(603,200,3,'',1,'')`);
db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes) VALUES (2,2,41,'F','')");
try { App.invalidateTerminCache(); } catch (e) {}
sandbox.PDFExport = { bogenBytes: (tid, sid) => ({ name: `BH-Durchsicht_${sid}.pdf`, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, sid & 255]) }) };
const D = () => Workflows._individualData;
const namen = (g) => g.azubis.map(a => a.nachname).join(',');
const status = (id) => App.query('SELECT status, COALESCE(nachbereitet_am,\'\') AS n FROM kontrolltermine WHERE id=?', [id])[0];

console.log('══ Ein Azubi aus der Einzelansicht (Termin läuft noch) ══');
{
  modal = null;
  Workflows.emailBetriebIndividuell(100, { nurIds: [1] });
  const d = D();
  check(d && d.betriebe.length === 1 && namen(d.betriebe[0]) === 'Adler' && d.auswahl && d.auswahl.ids.join() === '1', 'Liste: nur der Betrieb des Azubis, nur dieser Azubi');
  check(d.isDone === true && Workflows._betriebVorlageFuer(0) === 'betrieb_ok', 'Vorlage nach der Durchsicht („ohne Beanstandung“), obwohl der Termin noch nicht abgeschlossen ist');
  check(/E-Mails an 1 Betrieb – Auswahl: 1 Azubi$/.test(modal.titel) && /mail-auswahl-hinweis/.test(modal.body) && /noch nicht abgeschlossen; er gilt dadurch nicht als nachbereitet/.test(modal.body), 'Titel und Hinweis nennen die Auswahl');
  check(/<div id="mailArten"><\/div><div id="nachholOption"><\/div>/.test(modal.body), 'Ein Betrieb, niemand abwesend: keine Häkchen „E-Mails für“, keine Zeile „Nachholung“');
  const m = Workflows._betriebMailInhalt(0);
  check(/Adler/.test(m.body) && !/Berg/.test(m.body) && !/Berg/.test(m.html), 'Text und Tabellen nennen den zweiten Azubi desselben Betriebs nicht');
  const e = Workflows._betriebEntwurf(0);
  check(e && e.boegen === 1 && e.anhaenge[0].name === 'BH-Durchsicht_1.pdf' && /To: zwei@example\.org/.test(e.eml), 'Entwurf: genau der Bogen dieses Azubis im Anhang');
  dateien.length = 0; schritte.length = 0;
  Workflows.betriebEntwurfLaden(0);
  check(dateien.length === 1 && /\.eml$/.test(dateien[0].name) && schritte.length === 0 && status(100).status === 'geplant' && status(100).n === '', 'Entwurf gespeichert – der Termin bleibt geplant und gilt nicht als nachbereitet');
  const az = Workflows._azubiMailEmpfaenger();
  check(az.length === 1 && az[0].to === 'anna@example.org', 'Eigene E-Mail an den Azubi (eigene Adresse) bleibt möglich');
}

console.log('══ Mehrere markierte Azubis aus der Übersicht ══');
{
  modal = null;
  Workflows.emailBetriebIndividuell(100, { nurIds: [1, 2, 3, 4, 5, 6] });
  const d = D();
  const nach = Object.fromEntries(d.betriebe.map(g => [g.name, namen(g)]));
  check(d.betriebe.length === 3 && nach['Gärtnerei Zwei'] === 'Adler,Berg' && nach['Gärtnerei Eins'] === 'Ernst' && nach['Gärtnerei Brief'] === 'Dorn', 'Je Betrieb nur die markierten Azubis mit Ergebnis oder abwesend');
  check(d.auswahl.ids.slice().sort().join() === '1,2,4,5' && /1 ohne Ergebnis ist nicht dabei\./.test(modal.body) && /1 gehört zu einem anderen Amt/.test(modal.body), 'Ohne Ergebnis (läuft noch) und fremdes Amt bleiben draußen – der Hinweis sagt es');
  check(/id="mailArtAlle"/.test(modal.body) && /class="nachhol-option/.test(modal.body), 'Mehrere Betriebe mit einem Abwesenden: Häkchen „E-Mails für“ und Zeile „Nachholung“ sind da');
  const iZwei = d.betriebe.findIndex(g => g.name === 'Gärtnerei Zwei'), iEins = d.betriebe.findIndex(g => g.name === 'Gärtnerei Eins'), iBrief = d.betriebe.findIndex(g => g.name === 'Gärtnerei Brief');
  check(Workflows._betriebVorlageFuer(iZwei) === 'betrieb_maengel' && Workflows._betriebVorlageFuer(iEins) === 'nachholung' && Workflows._betriebVorlageFuer(iBrief) === 'betrieb_ok', 'Vorlage je Betrieb nach dem Ergebnis der Auswahl: Mängel, Nachholung (abwesend), ohne Beanstandung');
  const e = Workflows._betriebEntwurf(iZwei);
  check(e.boegen === 2 && e.anhaenge.filter(a => /^BH-/.test(a.name)).map(a => a.name).sort().join() === 'BH-Durchsicht_1.pdf,BH-Durchsicht_2.pdf', 'Betrieb mit zwei markierten Azubis: beide Bögen');
  check(/Dorn/.test(modal.body) && /nurIds: Workflows\._individualData\.auswahl \? Workflows\._individualData\.auswahl\.ids : null/.test(Workflows._betriebMailZeile(d.betriebe[iBrief], iBrief)), 'Betrieb ohne E-Mail: „✎ Brief“ reicht die Auswahl weiter');
  dateien.length = 0; schritte.length = 0;
  Workflows.betriebMailsAlsZip();
  const zip = dateien[0] && new sandbox.PizZip(dateien[0].daten);
  const zn = zip ? Object.keys(zip.files).sort() : [];
  check(dateien.length === 1 && /^E-Mails_Betriebe_Auswahl_/.test(dateien[0].name) && zn.filter(n => /_Betrieb_/.test(n)).length === 2 && zn.filter(n => /_Azubi_/.test(n)).length === 1, `ZIP der Auswahl: zwei Betriebe, eine Azubi-E-Mail (${zn.join(', ')})`);
  check(schritte.length === 0 && status(100).n === '', 'Auch nach allen Entwürfen der Auswahl: kein Vermerk „nachbereitet“');
}

console.log('══ Auswahl ohne Mitteilbares ══');
{
  modal = null; toasts.length = 0;
  const vorher = D();
  Workflows.emailBetriebIndividuell(100, { nurIds: [3] });
  check(modal === null && D() === vorher && toasts.some(t => /noch kein Ergebnis – erst bewerten/.test(t)), 'Nur ein Azubi ohne Ergebnis: Meldung statt leerer Liste');
  toasts.length = 0;
  Workflows.emailBetriebIndividuell(100, { nurIds: [6] });
  check(modal === null && toasts.some(t => /anderen Amt/.test(t)), 'Nur fremdes Amt: Meldung');
}

console.log('══ Abgeschlossener Termin: Auswahl und ganze Liste ══');
{
  modal = null;
  Workflows.emailBetriebIndividuell(200, { nurIds: [2, 3] });
  let d = D();
  check(d.betriebe.length === 2 && d.auswahl.ids.slice().sort().join() === '2,3' && !/noch nicht abgeschlossen/.test(modal.body), 'Abgeschlossen: auch ein Azubi ohne Ergebnis gehört zur Auswahl (wie in der Nachbereitung)');
  const iZ = d.betriebe.findIndex(g => namen(g) === 'Berg');
  Workflows._versandBetrieb(iZ, 'entwurf');
  Workflows.emailBetriebIndividuell(200, { nurIds: [3, 2] });
  check(D().status[iZ] && D().status[iZ].entwurf && !D().status[1 - iZ], 'Dieselbe Auswahl erneut geöffnet: der Stand der Zeilen bleibt');
  Workflows.emailBetriebIndividuell(200, { nurIds: [2] });
  check(D().status[0] && /Muster, Max/.test(D().status[0].zeit), 'Andere Auswahl mit demselben Azubi: der Versand ist bekannt (gemerkt je Azubi)');
  Workflows.versandVonHand(0, false);
  check(!D().status[0], '„Wieder als offen führen“ nimmt ihn zurück');
  dateien.length = 0; schritte.length = 0;
  Workflows.betriebEntwurfLaden(0);
  check(dateien.length === 1 && schritte.length === 0 && status(200).n === '', 'Entwurf aus der Auswahl: Termin nicht „nachbereitet“');
  // ganze Liste wie bisher
  modal = null;
  Workflows.emailBetriebIndividuell(200);
  d = D();
  check(d.auswahl === null && d.auswahlKey === '' && d.betriebe.length === 2 && namen(d.betriebe.find(g => g.name === 'Gärtnerei Zwei')) === 'Adler,Berg' && /^✉︎ E-Mails an 2 Betriebe$/.test(modal.titel) && !/mail-auswahl-hinweis/.test(modal.body), 'Ohne Auswahl: die ganze Liste wie bisher');
  dateien.length = 0; schritte.length = 0;
  Workflows.betriebMailsAlsZip();
  check(dateien.length === 1 && !/Auswahl/.test(dateien[0].name) && status(200).n === '' && App.nachbereitungStand(200).schritte.find(s => s.key === 'betriebe').offen.length === 0, 'Ganze Liste: ZIP ohne „Auswahl“ im Namen; Betriebe erledigt, die Schule fehlt noch');
  App.versandMerken(200, 'schule', '', { weg: 'link' }); App.nachbereitungPruefen(200);
  check(schritte.some(s => s[0] === 200 && s[1] === 'nachbereitet') && status(200).n !== '', 'Mit der Schule sind alle Schritte erledigt: nachbereitet');
}

console.log('══ Brief nur für die Auswahl ══');
{
  const alle = Workflows.briefModelle(100, { nurKey: 10 });
  const wahl = Workflows.briefModelle(100, { nurKey: 10, nurIds: [2] });
  check(alle.length === 1 && alle[0].key === '10' && alle[0].typ === 'brief_betrieb' && !alle[0].betriebKey, 'Ohne Auswahl: Brief für den ganzen Betrieb (Termin läuft: Ankündigung)');
  check(wahl.length === 1 && wahl[0].key === '10#2' && wahl[0].betriebKey === '10' && wahl[0].nurIds.join() === '2' && wahl[0].azubiIds.join() === '2', 'Mit Auswahl: eigener Entwurfs-Schlüssel, nur der gewählte Azubi');
  check(wahl[0].isDone === true && wahl[0].typ === 'betrieb_maengel' && !/Adler/.test(wahl[0].text + JSON.stringify(wahl[0].tabelle || '')), 'Brief der Auswahl: Ergebnis-Vorlage, der andere Azubi kommt nicht vor');
  check(/briefModelle\(s\.terminId, \{ nurKey: m\.betriebKey \|\| m\.key, nurIds: m\.nurIds \|\| null \}\)/.test(read('src/js/modules/brief-editor.js')), 'Brief-Editor: „Zurücksetzen“ behält die Auswahl');
}

console.log('══ Verdrahtung in der Durchsicht ══');
{
  const K = read('src/js/modules/kontrolle.js'), C = read('src/css/styles.css');
  check(/onclick="KontrolleHandler\.uebBoegenAuswahl\(\)"[^>]*>▤ Bögen \(PDF\)<\/button>\n\s*<button class="btn btn-sm btn-secondary" onclick="KontrolleHandler\.uebMailAuswahl\(\)"[^>]*>✉︎ E-Mail an Betriebe<\/button>/.test(K), 'Sammelleiste der Übersicht: „▤ Bögen (PDF)“ und „✉︎ E-Mail an Betriebe“');
  check(/uebBoegenAuswahl\(\) \{[\s\S]{0,260}if \(ids\.length === 1\) return PDFExport\.generateSingle\(this\.currentTerminId, ids\[0\]\);\n\s*PlanungHandler\.exportTerminPDF\(this\.currentTerminId, ids\);/.test(K), 'Bögen der Auswahl: ein Azubi → sein Bogen, mehrere → ein PDF nur mit ihnen');
  check(/betriebMailFuer\(ids\) \{[\s\S]{0,300}Workflows\.emailBetriebIndividuell\(this\.currentTerminId, \{ nurIds: liste \}\);/.test(K) && /uebMailAuswahl\(\) \{[\s\S]{0,200}this\.betriebMailFuer\(ids\);/.test(K), 'E-Mail der Auswahl öffnet die Arbeitsliste nur für die markierten Azubis');
  check(/label: '✉︎ E-Mail an den Betrieb \(mit Bogen\)', onclick: `KontrolleHandler\.betriebMailFuer\(\[\$\{s\.id\}\]\)`/.test(K), 'Einzelansicht: ⋯ → „✉︎ E-Mail an den Betrieb (mit Bogen)“');
  check(/\.mail-auswahl-hinweis \{[^}]*var\(--clr-text\)[^}]*var\(--clr-warm\)/.test(C), 'Hinweis ohne feste Farben');
  check(!/terminSchritt\([^)]*'nachbereitet'\)/.test(read('src/js/modules/workflows.js')), 'Kein Versandweg vermerkt „nachbereitet“ selbst – das folgt nur aus den Schritten');
}

console.log(`\n═══ ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
