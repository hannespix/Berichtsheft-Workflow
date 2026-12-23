// ═══════════════════════════════════════════════════════════════════
//  Nachholung für Abwesende: Datum, Form (E-Mail, Post, persönlich) und
//  Ort je Termin für die Schreiben der Nachbereitung – Vorgaben, Eingabe,
//  angelegter Nachholtermin, Sätze, E-Mail an Betrieb und Azubi, Brief,
//  Wiedervorlagen, Vorlagen-Migration, Verdrahtung
//  Ausführen:  node tests/nachholung-test.mjs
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
  esc: (x) => String(x ?? ''), todayStr: () => '2026-12-07', dateStr: (d) => d.toISOString().slice(0, 10),
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '',
  addDaysStr: (n) => { const d = new Date('2026-12-07T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
vm.runInContext(read('src/js/modules/workflows.js') + '\n;globalThis.Workflows = Workflows;', sandbox, { filename: 'workflows.js' });
vm.runInContext(read('src/js/modules/planung.js') + '\n;globalThis.PlanungHandler = PlanungHandler;', sandbox, { filename: 'planung.js' });
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
const { __App: App, Workflows, PlanungHandler: PH } = sandbox;
App.db = db; App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {}; App.openModal = () => {}; App.closeModal = () => {};
App._heuteIso = () => '2026-12-07';
App.migrateDB();
App.currentUser = 'Muster, Max';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };

// ── Testbestand: Termin am 17.11.2026, zwei Azubis abwesend (ein Betrieb nur
//    mit Abwesenden, ein Betrieb gemischt), Wiedervorlagen aus dem Abschluss ──
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg'),(2,'Gartenbauschule','Offenburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2'),(2,2,1,'O2')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Abwesend','B-1','abwesend@example.org'),(11,'Gärtnerei Gemischt','B-2','gemischt@example.org')");
db.run("INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,email,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Adler','Anna',1,1,1,10,'anna@example.org','2025-09-01','2028-08-31','93'),
  (2,'Berg','Ben',1,1,1,11,'','2025-09-01','2028-08-31','93'),
  (3,'Conrad','Clara',1,1,1,11,'','2025-09-01','2028-08-31','93')`);
db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (100,1,'2026-11-17','Muster, Max','durchgefuehrt','schulkontrolle'),(300,NULL,'2026-11-18','Muster, Max','durchgefuehrt','schulkontrolle')");
db.run("INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (300,2)");
db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,1),(100,2),(100,3)");
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (501,100,1,'',0),(502,100,2,'',0),(503,100,3,'in_ordnung',1)`);
db.run("INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (801,501,1,'nachholung_abwesend','2026-12-08','offen'),(802,502,2,'nachholung_abwesend','2026-12-01','ueberfaellig'),(803,503,3,'post_an_rp','2026-12-08','offen')");
db.run("INSERT INTO einstellungen (schluessel,wert) VALUES ('rp_email','berichtsheft@rpf.bwl.de')");
try { App.invalidateTerminCache(); } catch (e) {}
sandbox.PDFExport = { bogenBytes: (tid, sid) => ({ name: `BH-Durchsicht_${sid}.pdf`, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, sid & 255]) }) };
const wv = (id) => App.query('SELECT frist_datum, status FROM wiedervorlagen WHERE id=?', [id])[0];
const ALT_B = 'Wir bitten Sie, das vollständig geführte und unterschriebene Berichtsheft bis spätestens 28.12.2026 zur Durchsicht vorzulegen (per Post an die unten genannte Adresse oder nach Absprache persönlich).';
const ALT_A = 'Bitte legen Sie das vollständig geführte und unterschriebene Berichtsheft bis spätestens 28.12.2026 zur Durchsicht vor (per Post an die unten genannte Adresse oder nach Absprache persönlich).';

console.log('══ Schema und Vorgabe ══');
{
  check(/archiviert_am TEXT DEFAULT '',\n      nachholung TEXT DEFAULT ''\n    \);/.test(APP_SRC) && /run\("ALTER TABLE kontrolltermine ADD COLUMN nachholung TEXT DEFAULT ''"\)/.test(APP_SRC) && /this\.db\.run\("ALTER TABLE kontrolltermine ADD COLUMN nachholung TEXT DEFAULT ''"\)/.test(APP_SRC),
    'kontrolltermine.nachholung in Schema, migrateDB und _migrateDiskDb');
  const n = App.nachholung(100);
  check(n.datum === '2026-12-28' && n.formen.join() === 'post,persoenlich' && n.ort === '' && n.quelle === 'standard' && !n.vonHand && n.termin === null,
    `Ohne Eingabe: Standardfrist (21 Tage), per Post oder persönlich, kein Ort (${n.datum} · ${n.formen.join()})`);
  check(App.nachreichSatz(n, 'betrieb') === ALT_B && App.nachreichSatz(n, 'azubi') === ALT_A, 'Der Satz entspricht dann wörtlich dem bisherigen Text der Vorlagen');
  check(!App.nachholIstTermin(n) && App.nachholKurz(n) === 'bis 28.12.2026 · per Post, persönlich', `Kurzfassung für Listen (${App.nachholKurz(n)})`);
}

console.log('\n══ Eingabe: Datum, Form, Ort ══');
{
  check(App.nachholungSetzen(100, { datum: '2027-01-15' }) === true && App.nachholungSetzen(100, { datum: '2027-01-15' }) === false, 'Datum setzen schreibt einmal, unverändert nichts');
  let n = App.nachholung(100);
  check(n.datum === '2027-01-15' && n.quelle === 'eingabe' && n.vonHand && n.formen.join() === 'post,persoenlich', 'Datum von Hand gilt, die Form bleibt bei der Vorgabe');
  App.nachholungSetzen(100, { formen: ['persoenlich', 'unsinn', 'email'] });
  n = App.nachholung(100);
  check(n.formen.join() === 'email,persoenlich', `Formen: nur bekannte, in fester Reihenfolge (${n.formen.join()})`);
  check(App.nachreichSatz(n, 'betrieb') === `Wir bitten Sie, das vollständig geführte und unterschriebene Berichtsheft bis spätestens 15.01.2027 zur Durchsicht vorzulegen (als PDF per E-Mail an ${App.antwortEmail()} oder nach Absprache persönlich).`,
    'E-Mail + persönlich: „als PDF per E-Mail an ‹Postfach› oder nach Absprache persönlich“');
  App.nachholungSetzen(100, { formen: ['email', 'post', 'persoenlich'], ort: '  10 Uhr,   RP Freiburg  ' });
  n = App.nachholung(100);
  check(n.ort === '10 Uhr, RP Freiburg' && /\(als PDF per E-Mail an \S+, per Post an die unten genannte Adresse oder persönlich \(10 Uhr, RP Freiburg\)\)\.$/.test(App.nachreichSatz(n, 'azubi')),
    'Alle drei Formen mit Ort: Aufzählung mit „oder“, der Ort steht bei „persönlich“');
  App.nachholungSetzen(100, { formen: ['email'] });
  check(/zur Durchsicht vor \(als PDF per E-Mail an \S+\)\.$/.test(App.nachreichSatz(App.nachholung(100), 'azubi')) && !App.nachholIstTermin(App.nachholung(100)), 'Nur E-Mail: Frist mit einem Weg');
  App.nachholungSetzen(100, { formen: ['persoenlich'] });
  n = App.nachholung(100);
  check(App.nachholIstTermin(n) && App.nachreichSatz(n, 'betrieb') === 'Der Nachholtermin ist am Freitag, 15.01.2027 (10 Uhr, RP Freiburg). Wir bitten Sie, dafür zu sorgen, dass das vollständig geführte und unterschriebene Berichtsheft an diesem Termin persönlich zur Durchsicht vorgelegt wird.',
    'Nur persönlich: das Datum ist ein Termin mit Wochentag und Ort (Betrieb)');
  check(App.nachreichSatz(n, 'azubi') === 'Der Nachholtermin ist am Freitag, 15.01.2027 (10 Uhr, RP Freiburg). Bitte legen Sie das vollständig geführte und unterschriebene Berichtsheft an diesem Termin persönlich zur Durchsicht vor.',
    'Nur persönlich: eigener Satz für den Azubi');
  check(App.nachholZeile(n) === 'Berichtsheft am Nachholtermin (Freitag, 15.01.2027, 10 Uhr, RP Freiburg) persönlich vorlegen' && App.nachholKurz(n) === 'am 15.01.2027 · persönlich', 'Zeile je Azubi und Kurzfassung nennen den Termin');
  App.nachholungSetzen(100, { ort: 'x'.repeat(300) });
  check(App.nachholung(100).ort.length === App.NACHHOL_ORT_MAX, 'Ort ist auf 120 Zeichen begrenzt');
  App.nachholungSetzen(100, { ort: '' });
  check(App.nachholung(100).ort === '' && /^Der Nachholtermin ist am Freitag, 15\.01\.2027\. /.test(App.nachreichSatz(App.nachholung(100), 'betrieb')), 'Leerer Ort: keine Klammer');
  App.nachholungSetzen(100, { formen: [], datum: '', ort: null });
  check(App.scalar('SELECT nachholung FROM kontrolltermine WHERE id=100') === '' && App.nachholung(100).quelle === 'standard', 'Alles zurückgesetzt: die Spalte ist wieder leer, es gilt die Vorgabe');
  App.nachholungSetzen(100, { datum: 'unsinn' });
  check(App.nachholung(100).datum === '2026-12-28', 'Ungültiges Datum wird nicht gespeichert');
  db.run("UPDATE kontrolltermine SET nachholung='kein json' WHERE id=100");
  check(App.nachholung(100).quelle === 'standard', 'Unlesbarer Inhalt zählt wie leer');
  db.run("UPDATE kontrolltermine SET nachholung='' WHERE id=100");
}

console.log('\n══ E-Mails der Nachbereitung ══');
Workflows.emailBetriebIndividuell(100);
let d = Workflows._individualData;
const iA = d.betriebe.findIndex(b => b.betriebId === 10), iG = d.betriebe.findIndex(b => b.betriebId === 11);
{
  check(Workflows._betriebVorlageFuer(iA) === 'nachholung' && Workflows._betriebVorlageFuer(iG) === 'betrieb_ok', 'Betrieb nur mit Abwesenden: Nachhol-Aufforderung; gemischter Betrieb: Ergebnis-Mail');
  let m = Workflows._betriebMailInhalt(iA);
  check(m.body.includes(ALT_B) && m.html.includes('bis spätestens 28.12.2026') && !/\{nachreich_satz\}|\{frist\}/.test(m.body + m.html), 'Vorgabe: Text und HTML-Fassung tragen den bisherigen Satz, kein offener Platzhalter');
  let a = Workflows._azubiMailInhalt(iA, 0);
  check(a && a.typ === 'azubi_nachholung' && a.body.includes(ALT_A), 'Eigene E-Mail an den Azubi: Satz in der Azubi-Fassung');
  // Eingabe über die Optionszeile
  Workflows.nachholOption('datum', '2027-01-15');
  sandbox.document.querySelectorAll = (sel) => sel === '#nachholOption .nachhol-form' ? [{ checked: true, value: 'email' }, { checked: false, value: 'post' }, { checked: false, value: 'persoenlich' }] : [];
  Workflows.nachholOption('form');
  sandbox.document.querySelectorAll = () => [];
  m = Workflows._betriebMailInhalt(iA); a = Workflows._azubiMailInhalt(iA, 0);
  check(/bis spätestens 15\.01\.2027 zur Durchsicht vorzulegen \(als PDF per E-Mail an \S+\)\./.test(m.body) && /bis spätestens 15\.01\.2027 zur Durchsicht vor \(als PDF per E-Mail an \S+\)\./.test(a.body),
    'Optionszeile: Datum und Form „per E-Mail“ stehen in beiden E-Mails');
  check(wv(801).frist_datum === '2027-01-15' && wv(802).frist_datum === '2027-01-15' && wv(802).status === 'offen' && wv(803).frist_datum === '2026-12-08',
    'Wiedervorlagen der Abwesenden folgen dem Datum (überfällig → offen), andere Wiedervorlagen bleiben');
  // gemischter Betrieb: die Zeile des abwesenden Azubis nennt Datum und Form
  m = Workflows._betriebMailInhalt(iG);
  check(/Berg, Ben[^\n]*: am Kontrolltag nicht anwesend – Berichtsheft bis 15\.01\.2027 zur Durchsicht vorlegen \(als PDF per E-Mail an \S+\)/.test(m.body), 'Gemischter Betrieb (Textfassung): Zeile des Abwesenden mit Datum und Form');
  const st = Workflows._azubiStand(d.betriebe[iG].azubis.find(x => x.id === 2));
  check(st.frist === '15.01.2027' && /^Berichtsheft bis 15\.01\.2027 zur Durchsicht vorlegen \(als PDF per E-Mail an \S+\) – am Kontrolltag nicht anwesend\.$/.test(st.nachzuholen[0]) && m.html.includes('Berichtsheft bis 15.01.2027 zur Durchsicht vorlegen'),
    'Tabelle „Was ist noch zu erledigen?“: Zeile und Spalte „bis“ mit dem Datum der Nachholung');
  Workflows.nachholOption('datum', 'kein-datum');
  check(App.nachholung(100).datum === '2027-01-15', 'Ungültige Eingabe in der Zeile ändert nichts');
  // Entwürfe, die schon erzeugt waren, gelten nach einer Änderung als überholt
  d.status[iA] = { zeit: '10:00', entwurf: true };
  Workflows.nachholOption('ort', 'Zimmer 12');
  check(d.status[iA].veraltet === true, 'Schon erzeugter Nachhol-Entwurf wird nach einer Änderung als überholt markiert');
  delete d.status[iA];
}

console.log('\n══ Angelegter Nachholtermin ══');
{
  const r = PH._nachholterminAnlegen(100, '2027-01-12');
  const nt = App.query('SELECT * FROM kontrolltermine WHERE id=?', [r.id])[0];
  check(r.ok && r.anzahl === 2 && nt.berufsschule_id === 1 && nt.geplant_datum === '2027-01-12', `Nachholtermin mit den beiden Abwesenden angelegt (${r.anzahl})`);
  let n = App.nachholung(100);
  check(n.quelle === 'termin' && n.datum === '2027-01-12' && n.termin.id === r.id && !n.vonHand, 'Der angelegte Termin gibt das Datum vor – das vorher von Hand eingetragene weicht ihm');
  check(n.ort === 'Zimmer 12' && n.formen.join() === 'email,persoenlich', 'Von Hand gewählte Form und Ort bleiben (der Ort hatte „persönlich“ mit angehakt)');
  check(wv(801).frist_datum === '2027-01-12' && wv(802).frist_datum === '2027-01-12', 'Wiedervorlagen der Abwesenden tragen das Datum des Nachholtermins');
  // ohne eigene Angaben: persönlich am Ort des Termins
  App.nachholungSetzen(100, { formen: [], ort: null });
  n = App.nachholung(100);
  check(n.formen.join() === 'persoenlich' && n.ort === 'BS Freiburg' && App.nachholIstTermin(n), `Ohne eigene Angaben: persönlich am Ort des Nachholtermins, der Ort nicht doppelt (${n.ort})`);
  const m = Workflows._betriebMailInhalt(iA), a = Workflows._azubiMailInhalt(iA, 0);
  check(m.body.includes('Der Nachholtermin ist am Dienstag, 12.01.2027 (BS Freiburg). Wir bitten Sie, dafür zu sorgen') && a.body.includes('Der Nachholtermin ist am Dienstag, 12.01.2027 (BS Freiburg). Bitte legen Sie'),
    'Der angelegte Nachholtermin steht jetzt in den E-Mails an Betrieb und Azubi');
  check(/Berg, Ben[^\n]*: am Kontrolltag nicht anwesend – Berichtsheft am Nachholtermin \(Dienstag, 12\.01\.2027, BS Freiburg\) persönlich vorlegen/.test(Workflows._betriebMailInhalt(iG).body), 'Gemischter Betrieb: Zeile mit dem Nachholtermin');
  // Termin verschoben: die Schreiben folgen ohne weitere Eingabe
  db.run("UPDATE kontrolltermine SET geplant_datum='2027-01-14' WHERE id=?", [r.id]);
  check(App.nachholung(100).datum === '2027-01-14' && Workflows._betriebMailInhalt(iA).body.includes('Donnerstag, 14.01.2027'), 'Nachholtermin verschoben: die Schreiben nennen das neue Datum');
  db.run("UPDATE kontrolltermine SET geplant_datum='2027-01-12' WHERE id=?", [r.id]);
  // Datum von Hand weicht ab → Hinweis; leeren = wieder der Termin
  Workflows.nachholOption('datum', '2027-01-19');
  n = App.nachholung(100);
  check(n.quelle === 'eingabe' && n.abweichend && n.datum === '2027-01-19' && /weicht vom angelegten Nachholtermin am 12\.01\.2027 ab/.test(Workflows._nachholOptionHtml(100)), 'Abweichendes Datum von Hand: gilt, mit Hinweis in der Zeile');
  Workflows.nachholOption('datum', '');
  check(App.nachholung(100).quelle === 'termin' && App.nachholung(100).datum === '2027-01-12', '„Termin übernehmen“ (Datum leeren) stellt auf den Nachholtermin zurück');
  // Altbestand ohne gemerkte Kennung: über die Bemerkung gefunden
  db.run("UPDATE kontrolltermine SET nachholung='' WHERE id=100");
  check(App.nachholterminZu(100) && App.nachholterminZu(100).id === r.id && App.nachholung(100).datum === '2027-01-12', 'Früher angelegter Nachholtermin (ohne gemerkte Kennung) wird über seine Bemerkung gefunden');
  // archiviert oder gelöscht: wieder die Vorgabe
  App.nachholungSetzen(100, { terminId: r.id });
  db.run("UPDATE kontrolltermine SET archiviert_am='2027-02-01' WHERE id=?", [r.id]);
  check(App.nachholterminZu(100) === null && App.nachholung(100).quelle === 'standard', 'Archivierter Nachholtermin zählt nicht mehr');
  db.run("UPDATE kontrolltermine SET archiviert_am='' WHERE id=?", [r.id]);
  // Schule nur über die Klassen bekannt: der Nachholtermin bekommt sie trotzdem
  db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,zustaendiges_amt) VALUES (9,'Zeller','Zoe',1,2,1,10,'93')");
  db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (509,300,9,'',0)");
  try { App.invalidateTerminCache(); } catch (e) {}
  const r3 = PH._nachholterminAnlegen(300, '2027-02-02');
  check(r3.ok && App.scalar('SELECT berufsschule_id FROM kontrolltermine WHERE id=?', [r3.id]) === 2 && App.nachholung(300).ort === 'Gartenbauschule, Offenburg', `Schule des Ausgangstermins nur über die Klasse bekannt: Nachholtermin und Ort übernehmen sie (${App.nachholung(300).ort})`);
}

console.log('\n══ Brief, Nachhol-Dialog, Vorlagen ══');
{
  Workflows.emailBetriebIndividuell(100);
  d = Workflows._individualData;
  const g = d.betriebe.find(b => b.betriebId === 10);
  const modell = Workflows._briefModell(g, d.t, true);
  check(/Der Nachholtermin ist am Dienstag, 12\.01\.2027 \(BS Freiburg\)\./.test(modell.text), 'Brief an den Betrieb nennt den Nachholtermin');
  // Nachhol-Dialog (aus dem Abschluss): Frist des Dialogs gilt nur ohne Eingabe und ohne Termin
  let mail = null; Workflows.openMailto = (to, betreff, body) => { mail = { to, betreff, body }; return { geoeffnet: true }; };
  Workflows.emailNachholung(100, [1, 2], '2026-12-20');
  Workflows._nachholungMail(Workflows._nachholung.betroffen.findIndex(b => b.betriebId === 10));
  check(App.nachholung(100).datum === '2027-01-12' && mail && mail.body.includes('Der Nachholtermin ist am Dienstag, 12.01.2027'), 'Nachhol-Dialog: der angelegte Nachholtermin geht der Frist aus dem Abschluss vor');
  const rNt = App.nachholterminZu(100);
  db.run("UPDATE kontrolltermine SET archiviert_am='2027-02-01' WHERE id=?", [rNt.id]);
  db.run("UPDATE kontrolltermine SET nachholung='' WHERE id=100");
  Workflows.emailNachholung(100, [1, 2], '2026-12-20');
  Workflows._nachholungMail(Workflows._nachholung.betroffen.findIndex(b => b.betriebId === 10));
  check(App.nachholung(100).datum === '2026-12-20' && App.nachholung(100).quelle === 'eingabe' && mail.body.includes('bis spätestens 20.12.2026 zur Durchsicht vorzulegen (per Post an die unten genannte Adresse oder nach Absprache persönlich).'),
    'Nachhol-Dialog ohne Termin: die Frist aus dem Abschluss wird zum Datum der Nachholung');
  db.run("UPDATE kontrolltermine SET archiviert_am='' WHERE id=?", [rNt.id]);
  // digital nachreichen bleibt bei der Frist der Wiedervorlage
  check(Workflows._nachholCtx(100, 'digital_nachreichen', [], 'betrieb').nachreich_satz === undefined && Workflows._nachreichFrist('nachholung', []) === '28.12.2026', '„Digital nachreichen“ unberührt; ohne Termin weiter die Standardfrist');
  // Vorlage ohne Angabe des Aufrufers (Vorschau): bisheriger Wortlaut mit dessen Frist
  const v = App.renderVorlage('nachholung', { frist: '01.02.2027', azubi_block: '-', datum: '17.11.2026', schule: 'BS', anrede: '' });
  check(v.body.includes('bis spätestens 01.02.2027 zur Durchsicht vorzulegen (per Post an die unten genannte Adresse oder nach Absprache persönlich).') && !v.body.includes('{nachreich_satz}'), 'Vorlage ohne Satz vom Aufrufer: bisheriger Wortlaut mit dessen Frist');
  check(App.VORLAGEN.nachholung.body.includes('{nachreich_satz}') && App.VORLAGEN.azubi_nachholung.body.includes('{nachreich_satz}') && App.VORLAGEN.nachholung.platzhalter.includes('nachreich_satz') && App.VORLAGEN.azubi_nachholung.platzhalter.includes('nachreich_satz'),
    'Standard-Vorlagen tragen den Platzhalter {nachreich_satz}');
  // Angepasste Vorlage mit dem alten Satz: einmalig auf den Platzhalter gestellt
  const altBody = 'Hallo,\n\n' + App.NACHREICH_SATZ_ALT.nachholung + '\n\nEigener Zusatz.';
  db.run("DELETE FROM einstellungen WHERE schluessel='vorlage_nachreich_v1'");
  db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_nachholung_body',?)", [altBody]);
  db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_azubi_nachholung_body','Ganz eigener Text bis {frist}.')");
  App.migrateDB();
  check(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_nachholung_body'") === 'Hallo,\n\n{nachreich_satz}\n\nEigener Zusatz.', 'Angepasste Vorlage: der bisherige Satz wird einmalig durch {nachreich_satz} ersetzt');
  check(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_azubi_nachholung_body'") === 'Ganz eigener Text bis {frist}.' && App.renderVorlage('azubi_nachholung', Workflows._nachholCtx(100, 'azubi_nachholung', [], 'azubi')).body === 'Ganz eigener Text bis 20.12.2026.',
    'Ganz eigene Vorlage bleibt; {frist} nennt das Datum der Nachholung');
  db.run("DELETE FROM einstellungen WHERE schluessel LIKE 'vorlage_%nachholung_body'");
}

console.log('\n══ Optionszeile und Verdrahtung ══');
{
  db.run("UPDATE kontrolltermine SET nachholung='' WHERE id=100");
  const rNt = App.query("SELECT id FROM kontrolltermine WHERE bemerkung LIKE 'Nachholtermin zu 17.11.2026%'")[0];
  db.run("UPDATE kontrolltermine SET archiviert_am='2027-02-01' WHERE id=?", [rNt.id]);
  Workflows.emailBetriebIndividuell(100);
  let html = Workflows._betriebMailOptionenHtml();
  check(/<div id="nachholOption">/.test(html) && /id="nachholDatum" value="2026-12-28"/.test(html) && (html.match(/class="nachhol-form"/g) || []).length === 3 && /id="nachholOrt"/.test(html),
    'Nach der Durchsicht: Zeile „Nachholung“ mit Datum, drei Formen und Ort');
  check(/value="post" checked/.test(html) && /value="persoenlich" checked/.test(html) && !/value="email" checked/.test(html) && /Frist bis/.test(html) && /2 Azubis abwesend · Vorschlag: Standardfrist \(21 Tage\)/.test(html),
    'Vorgabe sichtbar: Post und persönlich angehakt, „Frist bis“, Zahl der Abwesenden und Herkunft des Datums');
  check(/Workflows\.nachholterminAusOption\(\)/.test(html) && html.includes('„' + ALT_B + '“'), 'Ohne Nachholtermin: Verweis „als Nachholtermin anlegen“, darunter der Satz der E-Mail');
  db.run("UPDATE schueler SET zustaendiges_amt='76' WHERE id=2");
  check(Workflows._nachholOffen(100) === 1, 'Abwesende fremder Ämter zählen nicht mit (sie laufen über die Übergabe an ihr Amt)');
  db.run("UPDATE schueler SET zustaendiges_amt='93' WHERE id=2");
  check(/aria-label="Nachholung für abwesende Azubis"/.test(html) && /aria-label="Nachreichen bis"/.test(html) && /aria-label="Form der Nachreichung"/.test(html) && /aria-label="Ort und Uhrzeit der persönlichen Vorlage"/.test(html), 'Gruppe und Felder sind beschriftet');
  Workflows.nachholterminAusOption();
  html = Workflows._nachholOptionHtml(100);
  const neu = App.nachholterminZu(100);
  check(neu && neu.id !== rNt.id && neu.datum === '2026-12-28' && /Termin am/.test(html) && /aus dem angelegten Nachholtermin \(28\.12\.2026\)/.test(html) && new RegExp(`TerminSeite\\.oeffnen\\(${neu.id}\\)`).test(html) && !/nachholterminAusOption/.test(html),
    '„als Nachholtermin anlegen“ legt den Termin am eingetragenen Datum an; die Zeile zeigt ihn mit Verweis');
  check(/id="nachholOrt"[^>]*value="BS Freiburg"/.test(html) && !/id="nachholOrt"[^>]*disabled/.test(html) && !/nachhol-ort-ruht/.test(html), 'Ort des Nachholtermins vorbelegt');
  // Ort/Uhrzeit ohne „persönlich“: das Feld bleibt beschreibbar, eine Eingabe hakt „persönlich“ an
  App.nachholungSetzen(100, { formen: ['email', 'post'], ort: '' });
  html = Workflows._nachholOptionHtml(100);
  check(!/id="nachholOrt"[^>]*disabled/.test(html) && /class="form-control nachhol-ort-ruht" id="nachholOrt"/.test(html) && /placeholder="für die persönliche Vorlage"/.test(html), 'Ohne „persönlich“ bleibt das Ortsfeld beschreibbar (nicht gesperrt), der Platzhalter sagt, wofür es ist');
  let meldung = ''; const toastAlt = App.toast; App.toast = (m) => { meldung = m; };
  Workflows.nachholOption('ort', '10 Uhr, Zimmer 3');
  let n2 = App.nachholung(100);
  check(n2.ort === '10 Uhr, Zimmer 3' && n2.formen.join() === 'email,post,persoenlich' && /Persönlich/.test(meldung) && /persönlich \(10 Uhr, Zimmer 3\)\)\.$/.test(App.nachreichSatz(n2, 'betrieb')),
    'Eingabe von Ort/Uhrzeit hakt „persönlich“ mit an und steht im Satz');
  meldung = ''; Workflows.nachholOption('ort', '11 Uhr, Zimmer 3');
  check(App.nachholung(100).formen.join() === 'email,post,persoenlich' && meldung === '', 'Mit „persönlich“ ändert die Eingabe nur den Ort');
  App.nachholungSetzen(100, { formen: ['email'] });
  html = Workflows._nachholOptionHtml(100);
  check(/value="11 Uhr, Zimmer 3"/.test(html) && /steht nur mit „persönlich“ im Text/.test(html) && !/Zimmer 3/.test(App.nachreichSatz(App.nachholung(100), 'betrieb')), '„Persönlich“ abgewählt: der Ort bleibt gemerkt, steht aber nicht im Text – mit Hinweis');
  meldung = ''; Workflows.nachholOption('ort', '');
  check(App.nachholung(100).formen.join() === 'email' && App.nachholung(100).ort === '' && meldung === '', 'Leeren des Feldes hakt nichts an');
  App.toast = toastAlt;
  // vor der Durchsicht keine Zeile
  db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (400,1,'2027-03-01','Muster, Max','geplant','schulkontrolle')");
  db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (400,1)");
  try { App.invalidateTerminCache(); } catch (e) {}
  Workflows.emailBetriebIndividuell(400);
  check(!/nachholOption/.test(Workflows._betriebMailOptionenHtml()), 'Vor der Durchsicht (Ankündigung) erscheint die Zeile nicht');

  const W = read('src/js/modules/workflows.js'), K = read('src/js/modules/kontrolle.js'), P = read('src/js/modules/planung.js'), T = read('src/js/modules/termin-seite.js'), V = read('src/js/modules/views.js'), C = read('src/css/styles.css');
  check(/\.\.\.this\._nachholCtx\(d\.terminId, typ, \[a\], 'azubi'\)/.test(W) && /\.\.\.this\._nachholCtx\(d\.terminId, typ, g\.azubis, 'betrieb'\)/.test(W) && /\.\.\.this\._nachholCtx\(t\.termin && t\.termin\.id, typ, g\.azubis, 'betrieb'\)/.test(W),
    'E-Mail an Betrieb, E-Mail an Azubi und Brief holen Frist und Satz aus einer Quelle');
  check(/<div id="nachholOption" style="margin-bottom:8px">\$\{this\._nachholOptionHtml\(terminId\)\}<\/div>/.test(W), 'Dialog „Nachhol-Aufforderung“ zeigt dieselbe Zeile');
  check(/const nachholFrist = App\.nachholung\(tid\)\.datum;/.test(K), 'Abschluss-Dialog schlägt das Datum der Nachholung vor');
  check(/App\.nachholungSetzen\(terminId, \{ terminId: neuId, datum: '' \}\);\s*App\.nachholWvAngleichen\(terminId\);/.test(P) && /App\.nachholterminZu\(terminId\)/.test(P), 'Nachholtermin anlegen merkt sich am Ausgangstermin und fragt bei einem zweiten nach');
  check(/this\._zeile\('Nachholung', this\._nachholText\(id, st\)/.test(T) && /TerminSeite\.oeffnen\(\$\{nt\.id\}\)/.test(T), 'Termin-Seite: Stand der Nachholung und Sprung zum Nachholtermin');
  check(/Nachholung für Abwesende – Datum, Form und Ort/.test(V) && /\{nachreich_satz\}/.test(V), 'Hilfe erklärt die Zeile und den Platzhalter');
  check(/\.nachhol-option \{[^}]*font-size: 12px/.test(C) && !/\.nachhol-[a-z-]+[^{]*\{[^}]*#[0-9a-fA-F]{3,6}/.test(C), 'Gestaltung: Schrift ≥ 12 px, keine festen Farben');
}

console.log('\n══ Art der E-Mails wählen: Alle · Mängel · In Ordnung · Nachholung ══');
{
  vm.runInContext(read('libs/pizzip.js') + '\n;globalThis.PizZip = (typeof PizZip !== "undefined") ? PizZip : (globalThis.PizZip || this.PizZip);', sandbox, { filename: 'pizzip.js' });
  // Termin 600: Betrieb 20 Mängel + ein Azubi in Ordnung · 21 alles in Ordnung · 22 in Ordnung + abwesend · 23 nur abwesend · 24 Mängel ohne E-Mail
  db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (20,'A Mängel','B-20','b20@example.org'),(21,'B Gut','B-21','b21@example.org'),(22,'C Gut und abwesend','B-22','b22@example.org'),(23,'D Abwesend','B-23','b23@example.org'),(24,'E Ohne Mail','B-24','')");
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,email,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
    (21,'Maier','Mia',1,1,1,20,'mia@example.org','2025-09-01','2028-08-31','93'),(22,'Nagel','Nils',1,1,1,20,'nils@example.org','2025-09-01','2028-08-31','93'),
    (23,'Otto','Ole',1,1,1,21,'','2025-09-01','2028-08-31','93'),(24,'Peters','Pia',1,1,1,22,'','2025-09-01','2028-08-31','93'),
    (25,'Quast','Quinn',1,1,1,22,'','2025-09-01','2028-08-31','93'),(26,'Roth','Rosa',1,1,1,23,'rosa@example.org','2025-09-01','2028-08-31','93'),
    (27,'Sommer','Sven',1,1,1,24,'','2025-09-01','2028-08-31','93')`);
  db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (600,1,'2026-11-24','Muster, Max','durchgefuehrt','schulkontrolle')");
  db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (600,21),(600,22),(600,23),(600,24),(600,25),(600,26),(600,27)");
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (621,600,21,'post_an_rp',1),(622,600,22,'in_ordnung',1),(623,600,23,'in_ordnung',1),(624,600,24,'in_ordnung',1),(625,600,25,'',0),(626,600,26,'',0),(627,600,27,'post_an_rp',1)`);
  try { App.invalidateTerminCache(); } catch (e) {}
  let download = null; App.downloadBlob = (bytes, name, mime) => { download = { bytes, name, mime }; };
  Workflows.emailBetriebIndividuell(600);
  let d = Workflows._individualData;
  const ix = (id) => d.betriebe.findIndex(b => b.betriebId === id);
  const offen = () => Workflows._betriebMailOffen().map(x => x.g.name[0]).join('');
  const azubis = () => Workflows._azubiMailEmpfaenger().map(x => x.a.nachname).join();
  const sichtbar = () => d.betriebe.map((g, idx) => /^<div id="betriebMail_\d+" hidden>/.test(Workflows._betriebMailZeile(g, idx)) ? '' : g.name[0]).join('');
  check(Workflows._betriebMailArten(ix(20)).join() === 'maengel' && Workflows._betriebMailArten(ix(21)).join() === 'ok' && Workflows._betriebMailArten(ix(22)).join() === 'ok,nachholung' && Workflows._betriebMailArten(ix(23)).join() === 'nachholung' && Workflows._betriebMailArten(ix(24)).join() === 'maengel',
    'Art je Betrieb aus der Vorlage; ein abwesender Azubi zählt zusätzlich zur Nachholung');
  let html = Workflows._betriebMailOptionenHtml();
  check(/<div id="mailArten">/.test(html) && /id="mailArtAlle" checked/.test(html) && (html.match(/class="mail-art" value="(maengel|ok|nachholung)" checked/g) || []).length === 3 && /aria-label="Art der E-Mails auswählen"/.test(html),
    'Vier Häkchen über der Liste: Alle, Mängel, In Ordnung, Nachholung – zu Beginn alle an');
  check(/Mängel <span class="mail-arten-zahl">2<\/span>/.test(html) && /In Ordnung <span class="mail-arten-zahl">2<\/span>/.test(html) && /Nachholung <span class="mail-arten-zahl">2<\/span>/.test(html), 'Je Art die Zahl der Betriebe');
  check(offen() === 'ABCD' && azubis() === 'Maier,Nagel,Roth' && sichtbar() === 'ABCDE', 'Alle an: vier Betriebe mit E-Mail offen, drei eigene Azubi-Mails, alle Zeilen sichtbar');
  // nur Mängel
  Workflows.mailArt('alle', false);
  check(offen() === '' && azubis() === '' && sichtbar() === '' && /Keine Art gewählt/.test(Workflows._mailArtenHtml()) && /Keine E-Mail in der gewählten Art/.test(Workflows._betriebMailFussHtml()), '„Alle“ abgewählt: Liste leer, Hinweis statt Knöpfen');
  Workflows.betriebMailsAlsZip();
  check(download === null, 'Ohne gewählte Art entsteht kein ZIP');
  Workflows.mailArt('maengel', true);
  check(offen() === 'A' && azubis() === 'Maier' && sichtbar() === 'AE' && !/id="mailArtAlle" checked/.test(Workflows._mailArtenHtml()), 'Nur Mängel: Mängelmitteilung an den Betrieb, eigene E-Mail nur des Azubis mit Nacharbeit, Betrieb ohne E-Mail (Brief) bleibt');
  check(/3 Betriebe mit einer anderen Art von E-Mail sind ausgeblendet/.test(Workflows._betriebMailListeHtml()) && /Outlook-Entwürfe \(ZIP\): 1 Betrieb \+ 1 Azubi</.test(Workflows._betriebMailFussHtml()), 'Hinweis auf die ausgeblendeten Betriebe; Fußzeile zählt nur die Auswahl');
  // nur In Ordnung
  Workflows.mailArt('maengel', false); Workflows.mailArt('ok', true);
  check(offen() === 'BC' && azubis() === 'Nagel' && sichtbar() === 'ABC', 'Nur In Ordnung: Bestätigungen an die Betriebe; der Azubi ohne Beanstandung im Mängel-Betrieb bekommt seine eigene E-Mail');
  const teil = Workflows._betriebMailZeile(d.betriebe[ix(20)], ix(20));
  check(/nicht in der Auswahl – nur die eigene E-Mail an/.test(teil) && /Nagel/.test(teil) && !/Maier/.test(teil) && !/betriebEntwurfLaden/.test(teil), 'Betrieb außerhalb der Auswahl: nur die Zeile des Azubis mit eigener E-Mail, keine Knöpfe für den Betrieb');
  // nur Nachholung → ZIP
  Workflows.mailArt('ok', false); Workflows.mailArt('nachholung', true);
  check(offen() === 'CD' && azubis() === 'Roth' && sichtbar() === 'CD', 'Nur Nachholung: Betriebe mit einem abwesenden Azubi (auch mit Ergebnis-Mail) und die eigene E-Mail des Abwesenden');
  Workflows.betriebMailsAlsZip();
  let zip = new sandbox.PizZip(download.bytes);
  let dateien = Object.keys(zip.files).sort();
  check(dateien.length === 4 && dateien.filter(n => /_Betrieb_/.test(n)).length === 2 && dateien.filter(n => /_Azubi_Roth/.test(n)).length === 1 && /Auswahl: nur Nachholung/.test(zip.file('LIESMICH.txt').asText()),
    `ZIP enthält nur die gewählte Art: zwei Betriebe, ein Azubi, LIESMICH nennt die Auswahl (${dateien.join(' · ')})`);
  check(!!d.status[ix(22)] && !!d.status[ix(23)] && !d.status[ix(20)] && !d.status[ix(21)] && !App.scalar("SELECT COALESCE(nachbereitet_am,'') FROM kontrolltermine WHERE id=600"),
    'Nur diese Betriebe gelten als erledigt; der Termin ist noch nicht nachbereitet');
  check(/Alle 2 E-Mails an Betriebe erledigt \(Nachholung\)/.test(Workflows._betriebMailFussHtml()), 'Fußzeile: „erledigt“ nennt die Auswahl');
  // Vorlage von Hand ändert die Art
  Workflows.betriebVorlageSetzen(ix(21), 'betrieb_maengel');
  check(Workflows._betriebMailArten(ix(21)).join() === 'maengel' && sichtbar() === 'CD', 'Von Hand gewählte Vorlage bestimmt die Art');
  Workflows.betriebVorlageSetzen(ix(21), '');
  // alle wieder an → Rest erzeugen → Termin nachbereitet
  Workflows.mailArt('alle', true);
  check(offen() === 'AB' && sichtbar() === 'ABCDE' && /id="mailArtAlle" checked/.test(Workflows._mailArtenHtml()), '„Alle“ stellt die ganze Liste wieder her; offen sind nur noch die übrigen');
  Workflows.betriebMailsAlsZip();
  zip = new sandbox.PizZip(download.bytes);
  check(Object.keys(zip.files).filter(n => /_Betrieb_/.test(n)).length === 2 && !/Auswahl:/.test(zip.file('LIESMICH.txt').asText()) && /Nur die noch offenen/.test(zip.file('LIESMICH.txt').asText()) && Workflows._betriebMailOffen().length === 0,
    'Alle Arten: ZIP mit den zwei noch offenen Betrieben, danach ist keiner mehr offen');
  const schritt = () => App.nachbereitungStand(600).schritte.find(x => x.key === 'betriebe');
  check(schritt().offen.length === 1 && schritt().offen[0].ohneMail && !App.scalar("SELECT COALESCE(nachbereitet_am,'') FROM kontrolltermine WHERE id=600"), 'Der Betrieb ohne E-Mail (Brief) ist noch offen – nicht nachbereitet');
  Workflows.versandVonHand(ix(24), true);
  App.nachbereitungStand(600).schritte.forEach(x => { if (x.key !== 'betriebe') App.nachbereitungVonHand(600, x.key, 'hand'); });
  check(App.nachbereitungStand(600).ok && !!App.scalar("SELECT COALESCE(nachbereitet_am,'') FROM kontrolltermine WHERE id=600"), 'Alle Schritte erledigt: nachbereitet');
  Workflows.betriebMailsAlsZip(true);
  check(Object.keys(new sandbox.PizZip(download.bytes).files).filter(n => /_Betrieb_/.test(n)).length === 4, 'Menü „Alle noch einmal“: wieder alle vier Betriebe');
  // Auswahl bleibt beim erneuten Öffnen desselben Termins, gilt nicht vor der Durchsicht
  Workflows.mailArt('ok', false);
  Workflows.emailBetriebIndividuell(600);
  check(Workflows._individualData.arten.ok === false && Workflows._individualData.arten.maengel === true, 'Die Auswahl bleibt beim erneuten Öffnen desselben Termins');
  Workflows.emailBetriebIndividuell(400);
  check(!/mailArten/.test(Workflows._betriebMailOptionenHtml()) && Workflows._betriebMailInAuswahl(0) && Workflows._individualData.arten.ok === true, 'Vor der Durchsicht (Ankündigung): keine Auswahl, alle E-Mails in der Liste');
  const W = read('src/js/modules/workflows.js'), C = read('src/css/styles.css'), V = read('src/js/modules/views.js');
  check((W.match(/this\._nachbereitungMelden\(/g) || []).length >= 5, 'Jeder Versandweg prüft danach alle Schritte des Termins');
  check(/\.mail-arten \{[^}]*font-size: 12px/.test(C) && !/\.mail-arten[a-z-]*[^{]*\{[^}]*#[0-9a-fA-F]{3,6}/.test(C) && /Art der E-Mails wählen/.test(V), 'Gestaltung ohne feste Farben, Hilfe erklärt die Auswahl');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
