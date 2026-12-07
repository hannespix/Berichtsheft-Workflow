// ═══════════════════════════════════════════════════════════════════
//  Mehrere Ansprechpartner und E-Mail-Adressen je Betrieb:
//  ausbilder.empfaenger (Schema + beide Migrationen), Empfänger eines
//  Betriebs (App.emailListe / betriebEmpfaenger / betriebEmails),
//  Reiter „Ansprechpartner“ im Betriebs-Dialog (Prüfen, Speichern nur
//  des Geänderten), alle Versandwege an mehrere Adressen (Arbeitsliste,
//  BCC, Wiedervorlage, Sammel-Erinnerung, Entwurf .eml, mailto),
//  Export, Zählungen, Import
//  Ausführen:  node tests/ansprechpartner-test.mjs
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
const ST = read('src/js/modules/stammdaten.js'), W = read('src/js/modules/workflows.js');

let ok = 0, fehler = 0;
const check = (bed, text) => { if (bed) { ok++; console.log('  ✓ ' + text); } else { fehler++; console.log('  ✗ FEHLER: ' + text); } };

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);
const els = {}, modale = [], toasts = [], geoeffnet = [];
let zeilen = [];   // Zeilen des Reiters „Ansprechpartner“, wie der Dialog sie liefert
const el = () => ({ value: '', checked: false, textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
  appendChild() {}, remove() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [], insertAdjacentHTML() {} });
// Eine Zeile des Dialogs als Attrappe: Felder über ihre Klasse
const zeile = (d) => ({ dataset: { id: d.id ? String(d.id) : '' }, querySelector: (sel) => {
  const k = sel.replace('.', '');
  const feld = { mAuVor: 'vorname', mAuNach: 'nachname', mAuFunk: 'funktion', mAuEmail: 'email', mAuTel: 'telefon', mAuMobil: 'mobil' }[k];
  if (k === 'mAuMail') return { checked: !!d.empfaenger };
  return feld ? { value: d[feld] || '' } : null;
} });
const sandbox = {
  console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: (id) => els[id] || null, querySelector: () => null, createElement: el, addEventListener() {}, hidden: false, activeElement: null,
    querySelectorAll: (sel) => sel === '#mBeAusbilderList .ap-zeile' ? zeilen.map(zeile) : [],
    body: { classList: { add() {}, remove() {}, contains: () => false, toggle() {} } } },
  navigator: { clipboard: { writeText: async () => {} } }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { set href(u) { geoeffnet.push(u); } },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} }, UndoManager: { push() {}, clear() {} },
  confirm: () => true, esc: (x) => String(x ?? ''), todayStr: () => '2026-12-07',
  addDaysStr: (n) => { const d = new Date('2026-12-07T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
  formatDate: (d) => d ? String(d).slice(0, 10).split('-').reverse().join('.') : '', getKW: () => 50, svgIcon: () => '', Papa: {},
  wvArtLabel: (a) => a || '–', Views: { wiedervorlagen() {} }, SchuelerView: { render() {} }, SchuelerAkte: { getCount: () => 0 }, GlobalSearch: {},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'], ['src/js/modules/kontrolle.js', 'KontrolleHandler'], ['src/js/modules/kw-nav.js', 'KWNav'],
  ['src/js/modules/stammdaten.js', 'StammdatenTab'], ['src/js/modules/workflows.js', 'Workflows'], ['src/js/modules/tabellen-export.js', 'TabellenExport']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const { __App: App, StammdatenTab: S, Workflows: WF, TabellenExport: TE, KontrolleHandler: KH } = sandbox;
App.db = db; App.demoMode = true; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.toast = (text, art) => { toasts.push({ text: String(text), art }); };
App.openModal = (titel, html, fuss) => { modale.push({ titel: String(titel), html: String(html), fuss: String(fuss || '') }); };
App.closeModal = () => {};
App.migrateDB();
App.currentUser = 'Pix';
S.show = () => {};

// ── Testdaten: drei Betriebe, ein Termin ──
db.run("INSERT OR IGNORE INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (901,'TGL','GaLaBau Test','Gärtner')");
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'Schule A','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2a')");
db.run("INSERT INTO pruefer (name,email,aktiv) VALUES ('Pix','pix@example.org',1)");
db.run(`INSERT INTO betriebe (id,name,betriebsnummer,email,ansprechpartner) VALUES
  (10,'Grünbau','B-10','info@gruenbau.example','Herr Grün'),
  (11,'Alpha Garten','B-11','',''),
  (12,'Blumen Zeh','B-12','buero@zeh.example; Chef@Zeh.example',''),
  (13,'Ohne Kontakt','B-13','','')`);
db.run(`INSERT INTO ausbilder (id,betrieb_id,nachname,vorname,funktion,email,telefon,empfaenger) VALUES
  (1,10,'Baum','Bea','Ausbilder/in','bea.baum@gruenbau.example','0761 1',1),
  (2,10,'','','Büro','INFO@gruenbau.example','',1),
  (3,10,'Still','Sven','Ausbilder/in','sven@gruenbau.example','',0),
  (4,10,'Ohne','Otto','Meister','','0761 2',1),
  (5,11,'Alt','Anja','Ausbilder/in','anja@alpha.example','',1),
  (6,13,'Nur','Nina','Ausbilder/in','nina@ohne.example','',0)`);
const azubi = (id, nach, vor, betrieb, mail) => db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,fachrichtung_id,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt,email) VALUES (?,?,?,1,901,1,1,?,'2025-09-01','2028-08-31',?,?)",
  [id, nach, vor, betrieb, App.EIGENES_AMT, mail || '']);
azubi(1, 'Adler', 'Anna', 10, 'bea.baum@gruenbau.example');   // dieselbe Adresse wie die Ausbilderin
azubi(2, 'Bauer', 'Ben', 11, 'ben@example.org');
azubi(3, 'Conrad', 'Cora', 12, '');
azubi(4, 'Dorn', 'Dana', 13, '');
db.run("INSERT INTO kontrolltermine (id,klasse_id,jahrgang_id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (20,1,1,1,'2026-12-01','Pix','geplant','schulkontrolle')");
db.run("INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (20,1)");
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,geprueft_kws) VALUES
  (201,20,1,'nachholung_naechste_durchsicht',1,'{}'),(202,20,2,'in_ordnung',1,'{}'),(203,20,3,'in_ordnung',1,'{}'),(204,20,4,'in_ordnung',1,'{}')`);
db.run("INSERT INTO wiedervorlagen (id,schueler_id,kontrollergebnis_id,art,frist_datum,status) VALUES (301,1,201,'berichte_bis_termin_email','2026-12-20','offen'),(302,3,203,'berichte_bis_termin_email','2026-11-01','offen')");
KH.activePruefer = 'Pix';

console.log('\n══ Schema und Migration ══');
{
  check(App.query('PRAGMA table_info(ausbilder)').some(c => c.name === 'empfaenger'), 'Spalte ausbilder.empfaenger im Schema');
  check((APP_SRC.match(/ALTER TABLE ausbilder ADD COLUMN empfaenger INTEGER DEFAULT 0/g) || []).length === 2, 'Spalte in migrateDB und _migrateDiskDb');
  const alt = new SQL.Database();
  alt.run("CREATE TABLE ausbilder (id INTEGER PRIMARY KEY, betrieb_id INTEGER, nachname TEXT DEFAULT '', vorname TEXT DEFAULT '', telefon TEXT DEFAULT '', email TEXT DEFAULT '', mobil TEXT DEFAULT '', funktion TEXT DEFAULT '')");
  alt.run("INSERT INTO ausbilder (id,betrieb_id,nachname,email) VALUES (1,1,'Alt','alt@example.org')");
  try { App._migrateDiskDb(alt); } catch (e) {}
  const sp = alt.exec('PRAGMA table_info(ausbilder)')[0].values.map(r => r[1]);
  check(sp.includes('empfaenger') && alt.exec('SELECT empfaenger FROM ausbilder WHERE id=1')[0].values[0][0] === 0, 'Alte Datenbank: Spalte kommt dazu, vorhandene Ansprechpartner sind zunächst keine Empfänger');
}

console.log('\n══ Empfänger eines Betriebs ══');
{
  check(App.emailListe('a@x.de; b@y.de, c@z.de  d@w.de').join('|') === 'a@x.de|b@y.de|c@z.de|d@w.de', 'Mehrere Adressen in einem Feld: Semikolon, Komma oder Leerzeichen');
  check(App.emailListe('A@x.de; a@X.de; <b@y.de>; kein-at; ').join('|') === 'A@x.de|b@y.de', 'Doppelte (Groß/Klein) nur einmal, spitze Klammern weg, Unvollständiges fällt heraus');
  check(App.emailListe('').length === 0 && App.emailListe(null).length === 0 && App.emailListe(['a@x.de', 'A@X.DE']).length === 1, 'Leeres Feld und Listen');
  const e = App.betriebEmpfaenger(10);
  check(e.map(x => x.email).join('|') === 'info@gruenbau.example|bea.baum@gruenbau.example', 'Betrieb 10: Adresse des Betriebs zuerst, dann Ansprechpartner mit Haken – „Büro“ mit derselben Adresse nicht doppelt');
  check(e[0].haupt === true && e[1].haupt === false && e[1].name === 'Bea Baum' && e[1].funktion === 'Ausbilder/in', 'Empfänger tragen Name und Funktion');
  check(!App.betriebEmails(10).includes('sven@gruenbau.example'), 'Ansprechpartner ohne Haken bekommt keine Schreiben');
  check(App.betriebEmails(11).join() === 'anja@alpha.example', 'Betrieb ohne eigene Adresse: der Ansprechpartner mit Haken ist Empfänger');
  check(App.betriebEmails(12).join('|') === 'buero@zeh.example|Chef@Zeh.example' && App.betriebEmailText(12) === 'buero@zeh.example; Chef@Zeh.example', 'Zwei Adressen im Feld E-Mail des Betriebs');
  check(App.betriebEmails(13).length === 0 && App.betriebEmailText(13) === '', 'Ansprechpartner ohne Haken zählt nicht – Betrieb bleibt ohne Adresse');
  check(App.betriebEmails(null, 'frei@example.org').join() === 'frei@example.org' && App.betriebEmails(null).length === 0, 'Ohne Betriebs-Kennung gilt nur das übergebene Feld');
  check(App.betriebEmails(10, '').join() === 'INFO@gruenbau.example,bea.baum@gruenbau.example', 'Übergebenes (leeres) Hauptfeld gewinnt gegen die Datenbank; Ansprechpartner nach Namen (ohne Namen zuerst)');
  const mit = App.query(`SELECT id FROM betriebe b WHERE ${App.betriebHatEmailSql('b')} ORDER BY id`).map(r => r.id).join(',');
  check(mit === '10,11,12', 'SQL-Baustein „Betrieb hat eine Empfänger-Adresse“ (13 nicht)');
}

console.log('\n══ Betriebs-Dialog: Reiter Ansprechpartner ══');
{
  check(/>Ansprechpartner<\/button>/.test(ST) && !/>Ausbilder<\/button>/.test(ST) && /\+ Ansprechpartner/.test(ST), 'Reiter und Knopf heißen „Ansprechpartner“');
  const html = S._apZeileHtml({ id: 7, vorname: 'Bea', nachname: 'Baum', funktion: 'Büro', email: 'b@x.de', empfaenger: 1 });
  check(/data-id="7"/.test(html) && /class="mAuMail" checked/.test(html) && /erhält E-Mails/.test(html) && /list="apFunktionen"/.test(html), 'Zeile mit Kennung, Haken „erhält E-Mails“ und Funktionsvorschlägen');
  check(['Vorname', 'Nachname', 'Funktion', 'E-Mail', 'Telefon', 'Mobil'].every(l => html.includes(`aria-label="${l}"`)) && /aria-label="Ansprechpartner entfernen"/.test(html), 'Alle Felder und der Entfernen-Knopf sind beschriftet');
  check(!/class="mAuMail" checked/.test(S._apZeileHtml({ id: 8, nachname: 'Still' })), 'Ohne Haken bleibt das Kästchen leer');
  check(/_apZeileHtml\(\{ empfaenger: 1 \}\)/.test(ST), 'Neu angelegte Zeile ist als Empfänger vorgewählt');
  check(S.AP_FUNKTIONEN.includes('Büro') && S.AP_FUNKTIONEN.includes('Ausbilder/in'), 'Vorschläge für die Funktion (Ausbilder/in, Büro …)');
  check(S._emailFeld(' a@x.de,b@y.de ;a@X.de') === 'a@x.de; b@y.de' && S._emailFeld('') === '', 'Feld E-Mail des Betriebs wird einheitlich mit „; “ gespeichert');

  // Prüfen
  els.mBeEmail = { value: 'info@gruenbau.example; falsch' };
  zeilen = [];
  check(/„falsch“ ist unvollständig/.test(S._apPruefen()), 'Unvollständige Adresse im Feld E-Mail wird gemeldet');
  els.mBeEmail = { value: 'info@gruenbau.example' };
  zeilen = [{ funktion: 'Büro', email: '', empfaenger: 1 }];
  check(/Büro soll E-Mails erhalten, hat aber keine E-Mail-Adresse/.test(S._apPruefen()), 'Haken ohne Adresse wird gemeldet');
  zeilen = [{ vorname: 'Bea', nachname: 'Baum', email: 'a@x.de; b@y.de', empfaenger: 1 }];
  check(/Bea Baum: E-Mail-Adresse .* ist unvollständig/.test(S._apPruefen()), 'Je Ansprechpartner eine Adresse');
  zeilen = [{ funktion: 'Büro', email: 'buero@gruenbau.example', empfaenger: 1 }, { nachname: 'Tel', telefon: '0761 3' }];
  check(S._apPruefen() === '', 'Gültige Eingaben: nichts zu melden');
  check(S._apAusDialog().length === 2 && S._apAusDialog()[0].funktion === 'Büro' && S._apAusDialog()[0].nachname === '', 'Eine Zeile nur mit Funktion und Adresse („Büro“) zählt – ein Name ist nicht nötig');
  zeilen = [{}, { vorname: '  ' }];
  check(S._apAusDialog().length === 0, 'Leere Zeilen fallen weg');

  // Speichern: nur Geändertes, Kennungen bleiben
  const gelaufen = [];
  const run = App.run.bind(App); App.run = (sql, p) => { if (/ausbilder/.test(sql)) gelaufen.push(sql.replace(/\s+/g, ' ').slice(0, 90)); return run(sql, p); };
  const stand = () => App.query('SELECT * FROM ausbilder WHERE betrieb_id=10 ORDER BY id');
  const vorher = stand();
  zeilen = vorher.map(a => ({ ...a }));
  check(S._apSpeichern(10) === 0 && gelaufen.length === 0, 'Unverändert gespeichert: keine einzige Anweisung');
  zeilen = vorher.map(a => ({ ...a }));
  zeilen[2].empfaenger = 1;                                  // Sven bekommt E-Mails
  zeilen[0].telefon = '0761 99';                             // Bea: neue Nummer
  zeilen.splice(3, 1);                                       // Otto entfernt
  zeilen.push({ funktion: 'Personal', email: 'personal@gruenbau.example', empfaenger: 1 });
  zeilen.push({ nachname: 'Leise', vorname: 'Lea', email: 'lea@gruenbau.example', empfaenger: 0 });
  gelaufen.length = 0;
  const n = S._apSpeichern(10);
  const nach = stand();
  check(n === 5 && nach.length === 5 && nach.slice(0, 3).map(a => a.id).join() === '1,2,3', 'Geändert, entfernt, neu: bestehende Kennungen bleiben');
  check(nach[0].telefon === '0761 99' && nach[2].empfaenger === 1 && !nach.some(a => a.nachname === 'Ohne'), 'Feldänderung, Haken und Entfernen gespeichert');
  const neu = nach.find(a => a.funktion === 'Personal'), lea = nach.find(a => a.nachname === 'Leise');
  check(neu && neu.empfaenger === 1 && neu.nachname === '' && lea && lea.empfaenger === 0, 'Neue Zeilen: „Personal“ mit Haken, die zweite ohne');
  check(gelaufen.some(s => /^UPDATE ausbilder SET empfaenger=/.test(s)) && gelaufen.some(s => /^INSERT INTO ausbilder \(betrieb_id,nachname/.test(s)) && !gelaufen.some(s => /INSERT INTO ausbilder[^)]*empfaenger/.test(s)) && !gelaufen.some(s => /DELETE FROM ausbilder WHERE betrieb_id/.test(s)),
    'Der Haken geht als eigene Anweisung (ältere Programmstände übernehmen Name und Adresse); kein „alles löschen und neu anlegen“ mehr');
  App.run = run;
  check(App.betriebEmails(10).length === 4 && !App.betriebEmails(10).includes('lea@gruenbau.example') && App.betriebEmails(10).includes('personal@gruenbau.example'), 'Lea (ohne Haken) fehlt, „Personal“ ist dabei');
  // Empfängerzeile im Dialog
  els.mBeEmpfaenger = el(); els.mBeEmail = { value: 'info@gruenbau.example' };
  zeilen = [{ funktion: 'Büro', email: 'buero@gruenbau.example', empfaenger: 1 }, { nachname: 'Aus', email: 'aus@gruenbau.example', empfaenger: 0 }];
  S._apStand();
  check(/Schreiben an den Betrieb gehen an:<\/strong> info@gruenbau\.example; buero@gruenbau\.example$/.test(els.mBeEmpfaenger.innerHTML), 'Dialog zeigt laufend, an wen die Schreiben gehen');
  els.mBeEmail = { value: '' }; zeilen = [];
  S._apStand();
  check(/per Brief/.test(els.mBeEmpfaenger.innerHTML), 'Ohne Adresse: Hinweis „per Brief“');
  // Betriebsliste
  const zelle = S._betriebMailZelle({ id: 10, email: 'info@gruenbau.example', empfaenger_count: 3 });
  check(/>info@gruenbau\.example<\/a>/.test(zelle) && /class="ap-mehr"[^>]*>\+3</.test(zelle) && /mailto:info@gruenbau\.example;personal@gruenbau\.example;bea\.baum@gruenbau\.example;sven@gruenbau\.example"/.test(zelle), 'Betriebsliste: erste Adresse, „+3“ für die weiteren, Link an alle');
  check(S._betriebMailZelle({ id: 13, email: '', empfaenger_count: 0 }).includes('–'), 'Betrieb ohne Adresse: Strich');
}

console.log('\n══ Versand an mehrere Adressen ══');
{
  const { betriebe } = WF._betriebeDesTermins(20, true);
  const g = (id) => betriebe.find(b => b.betriebId === id);
  check(g(10).email === 'info@gruenbau.example; personal@gruenbau.example; bea.baum@gruenbau.example; sven@gruenbau.example', 'Arbeitsliste: Betrieb 10 mit allen vier Empfängern im Feld „An“');
  check(g(11).email === 'anja@alpha.example' && g(12).email === 'buero@zeh.example; Chef@Zeh.example' && g(13).email === '', 'Betrieb nur mit Ansprechpartner · zwei Adressen im Hauptfeld · ohne Adresse (Brief)');
  // Entwurf: An-Zeile als Liste
  const eml = App.emlErzeugen({ to: g(10).email, cc: 'x@example.org; y@example.org', subject: 'Test', body: 'Text' });
  check(/\r\nTo: info@gruenbau\.example,\r\n personal@gruenbau\.example,\r\n bea\.baum@gruenbau\.example,\r\n sven@gruenbau\.example\r\n/.test(eml), 'Outlook-Entwurf: alle Empfänger in der An-Zeile (Komma, gefaltet)');
  check(/\r\nCc: x@example\.org,\r\n y@example\.org\r\n/.test(eml), 'Cc ebenfalls als Liste');
  check(/\r\nTo: einer@example\.org\r\n/.test(App.emlErzeugen({ to: 'einer@example.org', subject: 's', body: 'b' })), 'Eine Adresse bleibt unverändert');
  // mailto: Semikolon
  const u = WF._mailtoUrl(g(12).email, 'Betreff', 'Text', 'a@x.de, b@y.de');
  check(u.base.startsWith('mailto:buero@zeh.example;Chef@Zeh.example?subject=') && /cc=a%40x\.de%3Bb%40y\.de/.test(u.rest), 'E-Mail-Link: mehrere Empfänger mit Semikolon (Outlook)');
  check(WF.mailtoPasst(g(10).email, 'Betreff', 'kurz') === true, 'Längenprüfung rechnet mit der ganzen Empfängerliste');
  // BCC an alle Betriebe
  modale.length = 0;
  WF._bccDialog = (o) => { modale.push(o); };
  WF.emailBetriebeBCC(20);
  const bcc = modale[0];
  check(bcc && bcc.emails.length === 7 && bcc.emails.includes('anja@alpha.example') && bcc.emails.includes('Chef@Zeh.example') && new Set(bcc.emails.map(x => x.toLowerCase())).size === 7, 'BCC-Rundmail: alle Empfänger-Adressen aller Betriebe, jede einmal');
  check(/1 ohne E-Mail/.test(bcc.kopfHtml) && /Ohne Kontakt/.test(bcc.kopfHtml), 'Betrieb ohne jede Adresse steht weiter unter „ohne E-Mail“');
  // Eigene Azubi-Mail: nicht, wenn die Adresse schon unter den Empfängern des Betriebs ist
  WF._individualData = { terminId: 20, betriebe, status: {}, statusAzubi: {}, opts: {} };
  const az = WF._azubiMailEmpfaenger();
  check(az.length === 1 && az[0].to === 'ben@example.org', 'Azubi mit der Adresse eines Ansprechpartners bekommt keinen zweiten Entwurf');
  // Wiedervorlage
  modale.length = 0;
  WF.emailBetriebWV(301);
  check(sandbox._pendingEmail.to === g(10).email && /An:<\/strong> info@gruenbau\.example; personal@gruenbau\.example; bea\.baum@gruenbau\.example/.test(modale[0].html), 'Schreiben zur Wiedervorlage geht an alle Empfänger des Betriebs');
  geoeffnet.length = 0;
  WF._wvMailOeffnen();
  check(geoeffnet.length === 1 && geoeffnet[0].startsWith('mailto:info@gruenbau.example;personal@gruenbau.example;bea.baum@gruenbau.example;sven@gruenbau.example?subject='), 'Der Link öffnet die E-Mail mit allen Adressen');
  // Sammel-Erinnerung
  const gr = WF._sammelGruppen(false);
  check(gr.find(x => x.betriebId === 10).email === g(10).email && gr.find(x => x.betriebId === 12).email === 'buero@zeh.example; Chef@Zeh.example', 'Sammel-Erinnerung je Betrieb an alle Empfänger');
  // Brief-Modell (E-Mail-Entwurf aus dem Brief-Editor)
  check(/email: g\.email \|\| ''/.test(W), 'Brief-Editor übernimmt die Empfängerliste des Betriebs');
}

console.log('\n══ Listen, Export, Zählungen, Import ══');
{
  const r = TE.emailAdressen('betriebe', [10, 11, 12, 13]);
  check(r.adressen.length === 7 && r.ohne === 1 && r.adressen[0] === 'info@gruenbau.example' && r.adressen.includes('anja@alpha.example'), '„E-Mail-Adressen“ der Betriebsliste: alle Empfänger, Betrieb ohne Adresse gezählt');
  const bl = TE.blaetter('betriebe', [10, 13]);
  const i = bl[0].kopf.indexOf('E-Mail-Empfänger (alle)');
  check(i > 0 && bl[0].zeilen[0][i].split('; ').length === 4 && bl[0].zeilen[1][i] === '', 'Excel-Adressliste: Spalte „E-Mail-Empfänger (alle)“');
  const ap = bl.find(b => b.name === 'Ansprechpartner');
  check(ap && ap.kopf[ap.kopf.length - 1] === 'Erhält E-Mails' && ap.zeilen.some(z => z[4] === 'Personal' && z[8] === 'ja') && ap.zeilen.some(z => z[2] === 'Leise' && z[8] === ''), 'Blatt „Ansprechpartner“ mit Spalte „Erhält E-Mails“');
  check(/NOT \$\{App\.betriebHatEmailSql\('b'\)\}/.test(read('src/js/modules/views.js')), 'Startseite zählt „Betriebe ohne E-Mail“ über die Empfänger');
  const f = App.query(`SELECT s.id FROM schueler s WHERE ${App.EXTRA_FILTER_DEFS ? App.EXTRA_FILTER_DEFS.ohne_email.sqlS() : (APP_SRC.match(/ohne_email:[^\n]*sqlS: \(\) => "([^"]+)"/) || [])[1]} ORDER BY s.id`).map(x => x.id).join(',');
  check(f === '4', 'Filter „Ohne E-Mail“: nur der Azubi, dessen Betrieb gar keine Empfänger-Adresse hat');
  const imp = read('src/js/modules/import-handler.js');
  check(/if \(email && !App\.emailListe\(b\.email\)\.some\(x => x\.toLowerCase\(\) === email\.toLowerCase\(\)\)\) App\.run\('UPDATE betriebe SET email=\?/.test(imp), 'IBYKUS-Import lässt das Feld E-Mail stehen, wenn seine Adresse schon darin steht (weitere Adressen bleiben)');
  check(/Ansprechpartner des Betriebs/.test(ST) && /class="ap-hinweis"/.test(ST) && /\.ap-zeile \{/.test(read('src/css/styles.css')), 'Hinweistext im Dialog und Stile vorhanden');
  check(/Ansprechpartner je Betrieb/.test(read('src/js/modules/views.js')), 'Hilfe erklärt Ansprechpartner und mehrere Adressen');
}

console.log(`\n${ok} bestanden, ${fehler} fehlgeschlagen`);
process.exit(fehler ? 1 : 0);
