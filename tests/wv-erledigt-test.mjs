// ═══════════════════════════════════════════════════════════════════
//  Wiedervorlage erledigt: der Durchsichtsbogen nennt sie nicht mehr,
//  die Bestätigung an den Betrieb (Vorlage, Text, Entwurf mit Bogen,
//  Verlauf) ist direkt nach dem Erledigen möglich
//  Ausführen:  node tests/wv-erledigt-test.mjs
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
const speicher = {};
const sandbox = {
  console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: (k) => (k in speicher ? speicher[k] : null), setItem: (k, v) => { speicher[k] = String(v); }, removeItem: (k) => { delete speicher[k]; } },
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
vm.runInContext(read('src/js/modules/wiedervorlagen.js') + '\n;globalThis.WiedervorlagenHandler = WiedervorlagenHandler;', sandbox, { filename: 'wiedervorlagen.js' });
vm.runInContext(read('src/js/modules/pdf-export.js') + '\n;globalThis.PDFExport = PDFExport;', sandbox, { filename: 'pdf-export.js' });
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
sandbox.KWNav = { CODE_LABELS: { A: 'Unterschrift Azubi', E: 'Inhaltlich lückenhaft', F: 'Komplette Berichte fehlen' } };
sandbox.Views = { wiedervorlagen() {} };
const { __App: App, Workflows, WiedervorlagenHandler: WVH, PDFExport } = sandbox;
let modal = null, geschlossen = 0; const toasts = [], dateien = [];
App.db = db; App.toast = (m) => { toasts.push(String(m)); }; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.openModal = (titel, body, fuss) => { modal = { titel, body, fuss }; }; App.closeModal = () => { geschlossen++; };
App.downloadBlob = (daten, name, mime) => { dateien.push({ daten: String(daten), name, mime }); };
App._heuteIso = () => '2026-12-18';
App.migrateDB();
App.currentUser = 'Muster, Max';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };

// ── Testbestand (erfundene Namen): Termin am 17.11.2026, abgeschlossen ──
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email,ansprechpartner) VALUES (10,'Gärtnerei Nachtrag','B-1','nachtrag@example.org',''),(11,'Gärtnerei Mangel','B-2','mangel@example.org',''),(12,'Gärtnerei Ohne','B-3','','')");
db.run("INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Adler','Anna',1,1,1,10,'2025-09-01','2028-08-31','93'),
  (2,'Berg','Ben',1,1,1,11,'2025-09-01','2028-08-31','93'),
  (3,'Conrad','Clara',1,1,1,11,'2025-09-01','2028-08-31','93'),
  (4,'Dorn','Dana',1,1,1,12,'2025-09-01','2028-08-31','93'),
  (5,'Ernst','Emil',1,1,1,10,'2025-09-01','2028-08-31','93')`);
db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (100,1,'2026-11-17','Muster, Max','durchgefuehrt','schulkontrolle'),(90,1,'2026-05-12','Muster, Max','durchgefuehrt','schulkontrolle')");
db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,1),(100,2),(100,3),(100,4),(100,5),(90,5)");
// 1 Adler: abwesend, nachträglich durchgesehen → in Ordnung, Wiedervorlage automatisch erledigt
// 2 Berg:  Mängel, Nachweis per E-Mail, Wiedervorlage von Hand erledigt (Wochen behoben)
// 3 Conrad: Mängel, Wiedervorlage offen
// 4 Dorn:  Mängel, erledigt, aber eine Woche steht noch offen; Betrieb ohne E-Mail
// 5 Ernst: abwesend, Wiedervorlage erledigt ohne Durchsicht; bewertet nur im Mai
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,bemerkung) VALUES
  (501,100,1,'in_ordnung',0,''),(502,100,2,'berichte_bis_termin_email',1,'Bitte Ordner mitbringen'),
  (503,100,3,'post_an_rp',1,''),(504,100,4,'berichte_bis_termin_email',1,''),(505,100,5,'',0,''),(495,90,5,'in_ordnung',1,'')`);
db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status,erledigt_datum,erledigt_bemerkung) VALUES
  (801,501,1,'nachholung_naechste_durchsicht','2026-12-08','erledigt','2026-12-17','Automatisch erledigt – Berichtsheft bei erneuter Durchsicht in Ordnung'),
  (802,502,2,'berichte_bis_termin_email','2026-12-08','erledigt','2026-12-16','Nachweis (E-Mail)'),
  (803,503,3,'post_an_rp','2026-12-28','offen','',''),
  (804,504,4,'berichte_bis_termin_email','2026-12-08','erledigt','2026-12-16','Nachweis (E-Mail)'),
  (805,505,5,'nachholung_naechste_durchsicht','2026-12-08','erledigt','2026-12-15','Nachweis (Post)')`);
db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes) VALUES (2,2,40,'','E'),(3,2,41,'F',''),(4,2,42,'A','')");
try { App.invalidateTerminCache(); } catch (e) {}
const boegen = [];
const bogenEcht = PDFExport.bogenBytes;
PDFExport.bogenBytes = (tid, sid) => { boegen.push([tid, sid]); return { name: `BH-Durchsicht_OK_${sid}.pdf`, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, sid & 255]) }; };
const wv = (id) => App.query('SELECT * FROM wiedervorlagen WHERE id=?', [id])[0];
const notizen = (id) => App.query('SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=? ORDER BY id', [id]).map(r => r.notiz);
const ke = (id) => App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [id])[0];
const alle = (keId) => App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC', [keId]);

console.log('══ Durchsichtsbogen: nur eine offene Wiedervorlage ══');
{
  const P = read('src/js/modules/pdf-export.js');
  check(/const wvAlle = ke \? App\.query\('SELECT \* FROM wiedervorlagen WHERE kontrollergebnis_id=\? ORDER BY id DESC', \[ke\.id\]\) : \[\];\n\s*const wv = wvAlle\.filter\(w => w\.status !== 'erledigt'\)\.slice\(0, 1\);/.test(P),
    'Bogen liest die Wiedervorlagen des Ergebnisses und druckt nur eine offene');
  check(!/const wv = ke \? App\.query\('SELECT \* FROM wiedervorlagen WHERE kontrollergebnis_id=\?', \[ke\.id\]\) : \[\];/.test(P), 'Die alte Abfrage ohne Blick auf den Status ist weg');
  check(/const wvErledigt = PDFExport\.erledigtZeile\(ke, wvAlle\);\n\s*if \(wvErledigt\) leftH \+= 5;/.test(P) && /if \(wvErledigt\) \{\n\s*curY \+= 5;[\s\S]{0,200}COL_GREEN\);\n\s*doc\.text\(wvErledigt, LM \+ 3, curY\);/.test(P),
    'Erledigt-Zeile zählt in der Kastenhöhe mit und steht grün im Ergebnis-Kasten');
  check(PDFExport.erledigtZeile(ke(501), alle(501)) === '', 'In Ordnung nach nachträglicher Durchsicht: keine Zeile zur Wiedervorlage');
  check(PDFExport.erledigtZeile(ke(502), alle(502)) === 'Erledigt am 16.12.2026 – Nachweis erbracht', 'Mängel + von Hand erledigt: „Erledigt am … – Nachweis erbracht“');
  check(PDFExport.erledigtZeile(ke(503), alle(503)) === '', 'Offene Wiedervorlage: keine Erledigt-Zeile (sie steht rot mit Frist da)');
  check(PDFExport.erledigtZeile(ke(505), alle(505)) === '' && PDFExport.erledigtZeile(null, []) === '' && PDFExport.erledigtZeile(ke(503), []) === '', 'Ohne Ergebnis, ohne Bogen, ohne Wiedervorlage: nichts');
  check(PDFExport.erledigtZeile({ ergebnis: 'post_an_rp' }, [{ status: 'erledigt', erledigt_datum: '2026-12-01', erledigt_bemerkung: 'Automatisch erledigt – Berichtsheft bei erneuter Durchsicht in Ordnung' }]) === 'Erledigt am 01.12.2026 – bei erneuter Durchsicht in Ordnung',
    'Älterer Bogen, später in Ordnung: „bei erneuter Durchsicht in Ordnung“');
  check(PDFExport.bogenStatusFuer(ke(502)) === 'Erledigt' && PDFExport.bogenStatusFuer(ke(503)) === 'Maengel' && PDFExport.bogenStatusFuer(ke(501)) === 'OK' && PDFExport.bogenStatusFuer(ke(505)) === '' && PDFExport.bogenStatusFuer(null) === '',
    'Dateiname des Bogens: „Erledigt“ bei Mängeln mit erledigter Wiedervorlage, sonst OK / Maengel wie bisher');
  check(PDFExport.erledigtZeile({ ergebnis: 'post_an_rp' }, [{ status: 'offen' }, { status: 'erledigt', erledigt_datum: '2026-12-01' }]) === '', 'Eine weitere offene Wiedervorlage desselben Ergebnisses gewinnt');
}

console.log('══ Stand in E-Mail-Tabellen und Brief-Übersicht ══');
{
  const a = (sid, keId) => ({ ...App.query('SELECT * FROM schueler WHERE id=?', [sid])[0], ke: ke(keId), maengel: App.query('SELECT * FROM kw_status WHERE schueler_id=? AND maengel_codes != ""', [sid]) });
  check(Workflows._azubiStand(a(2, 502)).frist === 'erledigt 16.12.2026', 'Mängel mit erledigter Wiedervorlage: „erledigt 16.12.2026“ statt der alten Frist');
  check(Workflows._azubiStand(a(3, 503)).frist === '28.12.2026', 'Offene Wiedervorlage: Frist wie bisher');
  check(Workflows._azubiStand(a(1, 501)).frist === '–', 'In Ordnung: keine Frist, auch wenn eine erledigte Wiedervorlage dranhängt');
  const e = Workflows._azubiStand(a(5, 505));
  check(e.frist === 'erledigt 15.12.2026' && !e.nachzuholen.some(z => /nicht anwesend/.test(z)), 'Abwesend, Wiedervorlage erledigt: keine Nachhol-Aufforderung mehr');
}

console.log('══ Vorlage nach dem Stand der Wiedervorlage ══');
{
  check(Workflows._wvVorlageTyp({ art: 'berichte_bis_termin_email', status: 'erledigt' }, false) === 'wv_erledigt' && Workflows._wvVorlageTyp({ art: 'nachholung_naechste_durchsicht', status: 'erledigt' }, true) === 'wv_erledigt',
    'Erledigt → Bestätigung (auch wenn die Frist abgelaufen war)');
  check(Workflows._wvVorlageTyp({ art: 'beratung_betrieb', status: 'erledigt' }, false) === 'beratung_betrieb', 'Beratungsgespräch bleibt die Einladung');
  check(Workflows._wvVorlageTyp({ art: 'post_an_rp', status: 'offen' }, false) === 'wv_mahnung' && Workflows._wvVorlageTyp({ art: 'post_an_rp', status: 'offen' }, true) === 'wv_erinnerung' && Workflows._wvVorlageTyp({ art: 'nachholung_abwesend', status: 'offen' }, false) === 'nachholung',
    'Offen: Mängelmitteilung, Erinnerung, Nachhol-Aufforderung wie bisher');
  const v = App.VORLAGEN.wv_erledigt;
  check(v && /\{ergebnis_satz\}/.test(v.body) && /\{offen_block\}/.test(v.body) && /\{anlage_satz\}/.test(v.body) && !/Wiedervorlage|Frist|bis spätestens/i.test(v.body + v.betreff), 'Vorlage wv_erledigt: Ergebnis, offene Punkte, Anlage – kein Wort von Wiedervorlage oder Frist');
}

console.log('══ Bestätigung nach nachträglicher Durchsicht (in Ordnung) ══');
{
  modal = null; boegen.length = 0;
  Workflows.emailBetriebWV(801);
  const p = sandbox._pendingEmail;
  check(modal && /Bestätigung an Betrieb \(Wiedervorlage erledigt\)/.test(modal.titel), 'Dialog heißt „Bestätigung an Betrieb (Wiedervorlage erledigt)“');
  check(p.typ === 'wv_erledigt' && p.to === 'nachtrag@example.org' && p.fristNeu === null, 'Vorlage wv_erledigt an den Betrieb, keine neue Frist');
  check(p.subject === 'Berichtsheft von Anna Adler – ohne Beanstandung', 'Betreff: „Berichtsheft von Anna Adler – ohne Beanstandung“');
  check(/das nachgereichte Berichtsheft von Anna Adler \(2\. Lehrjahr\) wurde am 17\.12\.2026 durchgesehen: Es ist ohne Beanstandung\./.test(p.body), 'Satz: nachgereichtes Heft durchgesehen, ohne Beanstandung (mit Lehrjahr und Datum)');
  check(/Den aktuellen Durchsichtsbogen fügen wir als Anlage bei\./.test(p.body) && !/Wiedervorlage|bis spätestens|08\.12\.2026|\{[a-z_]+\}/.test(p.body), 'Text nennt den Bogen, keine Wiedervorlage, keine alte Frist, kein offener Platzhalter');
  check(!/\n\n\n/.test(p.body), 'Leere Bausteine hinterlassen keine Lücken');
  check(/wv-erledigt-hinweis/.test(modal.body) && /Outlook-Entwurf enthält den aktuellen Durchsichtsbogen/.test(modal.body) && !/wvFristNeu/.test(modal.body), 'Dialog: Hinweis „erledigt“, Anlage genannt, kein Feld für eine neue Frist');
  check(/id="wvEntwurfBtn"[^>]*onclick="Workflows\._wvEntwurfLaden\(\)"[^>]*>⬇ Outlook-Entwurf mit Bogen</.test(modal.fuss) && /Workflows\._wvMailOeffnen\(\)/.test(modal.fuss) && />Schließen</.test(modal.fuss), 'Fußzeile: Hauptknopf „⬇ Outlook-Entwurf mit Bogen“, daneben „In Outlook öffnen“ und „Schließen“');
  check(!/wvMailNichtMehr/.test(modal.body), 'Von Hand geöffnet: kein Häkchen „nicht mehr von selbst öffnen“');
  const vorher = { ...wv(801) };
  dateien.length = 0; toasts.length = 0; geschlossen = 0;
  Workflows._wvEntwurfLaden();
  const d = dateien[0];
  check(dateien.length === 1 && /^Betrieb_.*Adler.*2026-12-18\.eml$/.test(d.name) && d.mime === 'message/rfc822', 'Entwurf als .eml mit Betrieb, Azubi und Datum im Namen');
  check(/^X-Unsent: 1\r\n/.test(d.daten) && /To: nachtrag@example\.org/.test(d.daten) && /multipart\/mixed/.test(d.daten) && /multipart\/alternative/.test(d.daten), 'Entwurf: unversendet, an den Betrieb, Text + HTML + Anhang');
  check(/Content-Disposition: attachment; filename="BH-Durchsicht_OK_1\.pdf"/.test(d.daten) && boegen.length === 1 && boegen[0][0] === 100 && boegen[0][1] === 1, 'Der Bogen der nachträglich bewerteten Durchsicht hängt an');
  const n = notizen(801), nachher = wv(801);
  check(n.length === 1 && /^Bestätigung nach Erledigung per E-Mail an den Betrieb, Entwurf \(\.eml\) erzeugt$/.test(n[0]), 'Verlauf: eine Notiz „Bestätigung nach Erledigung …“');
  check(nachher.status === 'erledigt' && (nachher.mahnstufe || 0) === (vorher.mahnstufe || 0) && (nachher.versand_datum || '') === (vorher.versand_datum || '') && nachher.frist_datum === vorher.frist_datum, 'Wiedervorlage bleibt erledigt – keine Mahnstufe, kein Versanddatum, Frist unverändert');
  check(geschlossen === 1 && toasts.some(t => /Entwurf mit Durchsichtsbogen gespeichert/.test(t)), 'Dialog zu, Meldung nennt den Bogen');
}

console.log('══ Bestätigung nach Nachweis (Mängel behoben) ══');
{
  modal = null; boegen.length = 0;
  Workflows.emailBetriebWV(802);
  const p = sandbox._pendingEmail;
  check(p.subject === 'Berichtsheft von Ben Berg – Nachweis erbracht', 'Betreff: „… – Nachweis erbracht“');
  check(/die Nachweise zum Berichtsheft von Ben Berg \(2\. Lehrjahr\) sind eingegangen und wurden am 16\.12\.2026 geprüft\. Die beanstandeten Punkte sind erledigt\./.test(p.body), 'Satz: Nachweise eingegangen, Punkte erledigt');
  check(/Bemerkung: Bitte Ordner mitbringen/.test(p.body) && !/Bitte achten Sie bis zur nächsten Durchsicht/.test(p.body), 'Eigene Bemerkung des Prüfers steht dabei, keine Liste offener Punkte');
  // mailto-Weg: Notiz ohne Entwurf-Zusatz
  let mailto = null; const alt = Workflows.openMailto; Workflows.openMailto = (to, s, b) => { mailto = { to, s, b }; };
  Workflows._wvMailOeffnen();
  Workflows.openMailto = alt;
  check(mailto && mailto.to === 'mangel@example.org' && notizen(802).length === 1 && notizen(802)[0] === 'Bestätigung nach Erledigung per E-Mail an den Betrieb' && wv(802).status === 'erledigt', '„In Outlook öffnen“: derselbe Text, Notiz im Verlauf, Wiedervorlage bleibt erledigt');
}

console.log('══ Bestätigung mit Rest, ohne Adresse, ohne bewertete Durchsicht ══');
{
  modal = null;
  Workflows.emailBetriebWV(804);
  const p = sandbox._pendingEmail;
  check(p.subject === 'Berichtsheft von Dana Dorn – Nachreichung abgeschlossen' && /wurde am 16\.12\.2026 erneut geprüft; die Nachreichung ist damit abgeschlossen\./.test(p.body), 'Noch offene Wochen: „Nachreichung abgeschlossen“');
  check(/Bitte achten Sie bis zur nächsten Durchsicht noch auf Folgendes:\n  → /.test(p.body), 'Offene Punkte stehen als Liste darunter');
  check(/Keine E-Mail hinterlegt/.test(modal.body) && /_betriebEmailNachtragenWV\(12, 804\)/.test(modal.fuss), 'Betrieb ohne Adresse: Hinweis und „E-Mail nachtragen“');
  dateien.length = 0; toasts.length = 0;
  Workflows._wvEntwurfLaden();
  check(dateien.length === 0 && toasts.some(t => /Keine E-Mail-Adresse/.test(t)) && notizen(804).length === 0, 'Ohne Adresse kein Entwurf und kein Vermerk');

  modal = null; boegen.length = 0;
  Workflows.emailBetriebWV(805);
  const q = sandbox._pendingEmail;
  check(/BH-Durchsicht|Outlook-Entwurf enthält den aktuellen Durchsichtsbogen/.test(modal.body) && Workflows._wvMailCtx.bogen && Workflows._wvMailCtx.bogen.terminId === 90, 'Abwesend ohne neues Ergebnis: der Bogen der jüngsten BEWERTETEN Durchsicht (Mai)');
  db.run("UPDATE kontrollergebnisse SET ergebnis='' WHERE id=495");
  Workflows.emailBetriebWV(805);
  const r = sandbox._pendingEmail;
  check(Workflows._wvMailCtx.bogen === null && /keine – für diesen Azubi gibt es noch keine bewertete Durchsicht/.test(modal.body) && !/Durchsichtsbogen fügen wir/.test(r.body) && />⬇ Outlook-Entwurf</.test(modal.fuss),
    'Gar keine bewertete Durchsicht: kein Bogen, kein Satz zur Anlage, Entwurf ohne Anhang');
  dateien.length = 0;
  Workflows._wvEntwurfLaden();
  check(dateien.length === 1 && !/multipart\/mixed/.test(dateien[0].daten) && /multipart\/alternative/.test(dateien[0].daten), 'Entwurf ohne Anhang: nur Text und HTML');
  db.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung' WHERE id=495");
  void q;
}

console.log('══ Offene Wiedervorlage: Entwurf mit Bogen auch für die Mängelmitteilung ══');
{
  modal = null; boegen.length = 0; dateien.length = 0;
  Workflows.emailBetriebWV(803);
  const p = sandbox._pendingEmail;
  check(p.typ === 'wv_mahnung' && /Mängelmitteilung an Betrieb \(Wiedervorlage\)$/.test(modal.titel) && /bis spätestens 28\.12\.2026/.test(p.body) && />Abbrechen</.test(modal.fuss), 'Offen: Mängelmitteilung mit Frist wie bisher');
  check(/⬇ Outlook-Entwurf mit Bogen/.test(modal.fuss), 'Neu: auch hier der Entwurf mit Bogen');
  Workflows._wvEntwurfLaden();
  const d = dateien[0], w3 = wv(803);
  check(d && /filename="BH-Durchsicht_OK_3\.pdf"/.test(d.daten) && w3.mahnstufe === 1 && w3.versand_datum === '2026-12-18' && /^Mängelmitteilung per E-Mail versendet, Entwurf \(\.eml\) erzeugt$/.test(notizen(803)[0]), 'Entwurf mit Bogen, Versandnachweis und Mahnstufe 1 wie beim Öffnen in Outlook');
  const text = Buffer.from(d.daten.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n\r\n')[0].replace(/\r\n/g, ''), 'base64').toString('utf8');
  check(!/Anlage: Durchsichtsbogen/.test(text) && /Anlagen \(1\):\n  - BH-Durchsicht_OK_3\.pdf/.test(text), 'Im Entwurf steht die Anlagenliste mit Dateinamen statt der Zeile „Anlage: Durchsichtsbogen …“');
  // Bogen lässt sich nicht erzeugen → Entwurf ohne Anhang, deutliche Meldung
  const ok = PDFExport.bogenBytes; PDFExport.bogenBytes = () => { throw new Error('kein Logo'); };
  dateien.length = 0; toasts.length = 0;
  Workflows.emailBetriebWV(803); Workflows._wvEntwurfLaden();
  PDFExport.bogenBytes = ok;
  check(dateien.length === 1 && !/multipart\/mixed/.test(dateien[0].daten) && toasts.some(t => /Durchsichtsbogen ließ sich nicht erzeugen/.test(t)), 'Fehler beim Bogen wird gemeldet, nicht verschluckt');
}

console.log('══ Erledigen-Dialog: danach die E-Mail ══');
{
  db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (506,90,1,'berichte_bis_termin_email',1)");
  db.run("INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (810,506,1,'berichte_bis_termin_email','2026-12-28','offen'),(811,NULL,1,'beratung_betrieb','2026-12-28','offen')");
  check(WVH.mailNachErledigen() === true, 'Vorgabe: E-Mail nach dem Erledigen anbieten');
  modal = null; WVH.erledigenDirekt(810);
  check(/id="mWvMail" checked/.test(modal.body) && /Danach die E-Mail an den Betrieb vorbereiten – Bestätigung mit dem aktuellen Durchsichtsbogen/.test(modal.body), 'Dialog „Wiedervorlage erledigen“: Häkchen „Danach die E-Mail an den Betrieb vorbereiten“, vorgewählt');
  modal = null; WVH.erledigenDirekt(811);
  check(!/mWvMail/.test(modal.body), 'Beratungsgespräch: kein Häkchen');
  modal = null;
  const r = await WVH.doErledigen(810, { datum: '2026-12-18', bem: 'per E-Mail', nachweis: 'email', behoben: false, mail: true });
  check(r && wv(810).status === 'erledigt' && modal && /Bestätigung an Betrieb \(Wiedervorlage erledigt\)/.test(modal.titel) && sandbox._pendingEmail.wvId === 810 && sandbox._pendingEmail.typ === 'wv_erledigt', 'Mit Häkchen öffnet sich nach dem Erledigen sofort die Bestätigung');
  db.run("UPDATE wiedervorlagen SET status='offen', erledigt_datum='', erledigt_bemerkung='' WHERE id=810");
  modal = null;
  await WVH.doErledigen(810, { datum: '2026-12-18', bem: '', nachweis: 'email', behoben: false, mail: false });
  check(wv(810).status === 'erledigt' && modal === null, 'Ohne Häkchen bleibt es beim Erledigen');
  // Die Wahl im Dialog wird gemerkt
  const feld = { mWvDatum: { value: '2026-12-18' }, mWvBem: { value: '', focus() {} }, mWvNachweis: { value: 'post' }, mWvBehoben: { checked: false }, mWvMail: { checked: false } };
  db.run("UPDATE wiedervorlagen SET status='offen' WHERE id=810");
  sandbox.document.getElementById = (id) => feld[id] || null;
  modal = null; await WVH.doErledigen(810);
  check(modal === null && WVH.mailNachErledigen() === false, 'Häkchen im Dialog abgewählt: keine E-Mail, die Wahl gilt künftig');
  modal = null; WVH.erledigenDirekt(810);
  check(/id="mWvMail"  style/.test(modal.body) || (/id="mWvMail"/.test(modal.body) && !/id="mWvMail" checked/.test(modal.body)), 'Beim nächsten Mal ist das Häkchen nicht vorgewählt');
  feld.mWvMail.checked = true; db.run("UPDATE wiedervorlagen SET status='offen' WHERE id=810");
  modal = null; await WVH.doErledigen(810);
  check(modal && WVH.mailNachErledigen() === true, 'Wieder angehakt: E-Mail öffnet sich, Wahl gemerkt');
  sandbox.document.getElementById = () => null;
}

console.log('══ Namentliche Anrede ist aus ══');
{
  // Wie aus dem Import: als Ansprechpartner steht nur der Vorname
  db.run("UPDATE betriebe SET vorname='Daniel', ansprechpartner='Daniel', name='Muster' WHERE id=11");
  const text = (id) => { Workflows.emailBetriebWV(id); return sandbox._pendingEmail.body; };
  check(Workflows.anredeAn() === false, 'Vorgabe: keine namentliche Anrede');
  check(!/sehr geehrte\/r/.test(text(802)) && /^Sehr geehrte Damen und Herren,\n\n/.test(text(802)), 'Bestätigung zur Wiedervorlage: nur „Sehr geehrte Damen und Herren“ – kein „sehr geehrte/r Daniel,“');
  check(!/sehr geehrte\/r/.test(text(803)), 'Mängelmitteilung zur Wiedervorlage ebenso');
  let sammel = null; const om = App.openModal; App.openModal = () => {};
  Workflows.sammelErinnerung(false); const gi = Workflows._sammel.findIndex(g => g.name === 'Muster');
  App.openModal = om;
  check(gi >= 0 && Workflows._sammel[gi].ap === 'Daniel Muster', 'Sammel-Erinnerung kennt die Ansprechperson mit vollem Namen (falls die Anrede eingeschaltet wird)');
  speicher[App.uKey('mail_anrede')] = '1';
  check(Workflows.anredeAn() === false && !/sehr geehrte\/r/.test(text(802)), 'Ein früher gesetztes Häkchen (alter Schlüssel) zählt nicht mehr');
  speicher[App.uKey('mail_anrede2')] = '1';
  check(Workflows.anredeAn() === true && /Sehr geehrte Damen und Herren,\nsehr geehrte\/r Daniel Muster,\n/.test(text(802)) && !/sehr geehrte\/r Daniel,/.test(text(802)), 'Bewusst eingeschaltet: voller Name, nie der Vorname allein');
  delete speicher[App.uKey('mail_anrede2')]; delete speicher[App.uKey('mail_anrede')];
  const F = read('src/js/modules/workflows.js');
  check((F.match(/anrede: this\._anredeWennAn\(/g) || []).length === 4 && (F.match(/this\._anrede\(/g) || []).length === 2 && /anrede: o\.anrede \? this\._anrede\(g\.ap\) : ''/.test(F), 'Alle Schreiben an Betriebe hängen an der einen Option (Wiedervorlage, Nachholung, Sammel-Erinnerung, Brief, Arbeitsliste)');
  void sammel;
}

console.log('══ Verdrahtung ══');
{
  const K = read('src/js/modules/kontrolle.js'), V = read('src/js/modules/views.js'), W = read('src/js/modules/wiedervorlagen.js'), F = read('src/js/modules/workflows.js'), C = read('src/css/styles.css');
  check(/this\._mailNachNachtrag\(keId, openWVs\);/.test(K) && /_mailNachNachtrag\(keId, wvs\) \{[\s\S]{0,900}status !== 'durchgefuehrt'\) return;[\s\S]{0,400}Workflows\.emailBetriebWV\(wv\.id, \{ auto: true \}\)/.test(K),
    'Durchsicht: nach „In Ordnung“ in einem abgeschlossenen Termin wird die Bestätigung angeboten');
  check(/w\.kontrollergebnis_id === keId && w\.art !== 'beratung_betrieb'/.test(K) && /WiedervorlagenHandler\.mailNachErledigen\(\)\) return;/.test(K), 'Nur für die Wiedervorlage dieses Ergebnisses und nur, wenn die Person es nicht abgewählt hat');
  check(/wvMailNichtMehr" onchange="App\.uSet\('wv_mail_nach', this\.checked \? '0' : '1'\)"/.test(F), 'Von selbst geöffnet: Häkchen „nicht mehr von selbst öffnen“');
  check(/label: '✉︎ Bestätigung an den Betrieb', onclick: `Workflows\.emailBetriebWV\(\$\{w\.id\}\)`/.test(V), 'Liste: erledigte Zeile hat im ⋯-Menü „Bestätigung an den Betrieb“');
  check(/'✉︎ Bestätigung an den Betrieb' : '✉︎ Betrieb kontaktieren'/.test(W), 'Details-Dialog: Knopf heißt bei erledigter Wiedervorlage „Bestätigung an den Betrieb“');
  check(/const ke = this\._wvBogenKe\(w\);\n\s*if \(ke\) PDFExport\.generateSingle\(ke\.kontrolltermin_id, w\.schueler_id\);/.test(F), '„PDF jetzt erstellen“ nimmt denselben Bogen wie der Entwurf');
  check(/\.wv-erledigt-hinweis \{[^}]*var\(--clr-green\)[^}]*var\(--clr-green-light\)/.test(C) && /\.wv-mail-auto \{/.test(C), 'Stile ohne feste Farben');
  check(/id: 'wv_erledigt'|wv_erledigt/.test(read('src/js/modules/views.js')) || /Object\.(keys|entries)\(App\.VORLAGEN\)/.test(read('src/js/modules/views.js')), 'Vorlage ist unter Einstellungen → Kontakt → Vorlagen bearbeitbar');
  void bogenEcht;
}

console.log(`\n═══ ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
