// ═══════════════════════════════════════════════════════════════════
//  Audit Dez. 2026, Daten: Jahrgang löschen verschont gemischte Termine,
//  Import führt verschiedene Betriebsnummern nie zusammen, Verknüpfung von
//  Freitext nur eindeutig, Kampagne AP Winter / fehlende Kohorte, Termin
//  bearbeiten verliert nichts, Jahresbericht früherer Schuljahre, bestandene
//  Wiederholungsprüfung, Rückholung bei neu angelegtem Jahrgang,
//  Wiedervorlagen Abwesender.
//  Ausführen:  node tests/daten-audit-test.mjs
// ═══════════════════════════════════════════════════════════════════
import fs from 'node:fs'; import path from 'node:path'; import url from 'node:url'; import vm from 'node:vm'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const SQL = await require(path.join(ROOT, 'libs/sql-wasm.js'))({ locateFile: f => path.join(ROOT, 'libs', f) });
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

function umgebung() {
  const els = {}, listen = {}, meldungen = [];
  // map_<feld> (Spaltenzuordnung des Imports): Spalte heißt wie das Feld
  const el = id => ({ id, value: String(id || '').startsWith('map_') ? id.slice(4) : '', checked: false, innerHTML: '', textContent: '', style: {}, dataset: {}, options: [], classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {}, focus() {}, addEventListener() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
  const get = id => els[id] || (els[id] = el(id));
  const sb = { console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array, performance,
    document: { getElementById: get, querySelector: () => null, querySelectorAll: q => listen[q] || [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {} } },
    navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, initSqlJs: async () => SQL, Papa: {}, XLSX: {}, location: { pathname: '/x.html', protocol: 'http:', hash: '' }, history: { pushState() {}, replaceState() {}, back() {} }, MutationObserver: class { observe() {} }, addEventListener() {} };
  sb.window = sb; sb.globalThis = sb; vm.createContext(sb);
  vm.runInContext(read('src/js/app-core.js') + '\n;globalThis.App = App;', sb);
  for (const [f, n] of [['utils', ''], ['modules/phasen', 'Phasen'], ['modules/import-handler', 'ImportHandler'], ['modules/planung', 'PlanungHandler'], ['modules/berichte', 'BerichteHandler'], ['modules/db-tools', 'DbTools'], ['modules/stammdaten', 'StammdatenTab'], ['modules/kontrolle', 'KontrolleHandler']])
    vm.runInContext(read(`src/js/${f}.js`) + (n ? `\n;globalThis.${n} = ${n};` : ''), sb, { filename: f });
  sb.esc = s => String(s ?? '');
  const A = sb.App, db = new SQL.Database(); A.db = db; A._sqlJsFactory = SQL; db.run(A.SCHEMA);
  A.toast = m => meldungen.push(String(m));
  for (const k of ['markDirty', 'scheduleAutoSave', 'showLoading', 'hideLoading', 'closeModal', 'openModal', 'updateBadges']) A[k] = () => {};
  A.confirm = async () => true; A.currentUser = 'T'; A.dbFileHandle = {}; A.sofortSpeichern = async () => true; A.migrateDB();
  db.run("DELETE FROM fachrichtungen"); db.run("INSERT INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (1,'036','GaLaBau','Gärtner')");
  db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Lahr','Lahr')");
  return { A, db, sb, get, listen, meldungen, els, n: (q, p) => A.scalar(q, p) };
}
const jg = (db, id, typ, jahr) => db.run('INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr) VALUES (?,?,?,?)', [id, typ[0] + jahr, typ, jahr]);
const kl = (db, id, jgId) => db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,fachrichtung_id,klassenbezeichnung) VALUES (?,1,?,1,?)", [id, jgId, 'K' + id]);

console.log('══ Jahrgang löschen: gemischte Termine bleiben ══');
{
  const { db, sb, n } = umgebung();
  jg(db, 1, 'Sommer', 2021); jg(db, 2, 'Sommer', 2028); kl(db, 11, 1); kl(db, 12, 2);
  db.run("INSERT INTO schueler (id,nachname,vorname,jahrgang_id,klasse_id,aktiv) VALUES (1,'Alt','A',1,11,0),(2,'Neu','B',2,12,1)");
  db.run("INSERT INTO kontrolltermine (id,jahrgang_id,geplant_datum,status) VALUES (100,1,'2020-11-01','durchgefuehrt'),(101,1,'2020-12-01','durchgefuehrt'),(102,1,'2027-01-15','geplant')");
  db.run("INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (100,11),(101,11),(101,12),(102,11),(102,12)");
  db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis) VALUES (1,100,1,'in_ordnung'),(2,101,1,'in_ordnung'),(3,101,2,'post_an_rp')");
  const v = sb.DbTools.jahrgangLoeschenVorschau([1]);
  check(v.terminIds.join() === '100' && v.termineGeteilt === 2, `Nur der reine Termin steht zum Löschen an (${v.terminIds}), zwei gemischte bleiben`);
  sb.DbTools._jahrgaengeLoeschenAusfuehren([1], 'x');
  check(n('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=2') === 1 && n('SELECT COUNT(*) FROM kontrolltermine WHERE id IN (101,102)') === 2, 'Ergebnis des aktiven Azubis und der geplante gemeinsame Termin sind noch da');
  check(n('SELECT jahrgang_id FROM kontrolltermine WHERE id=101') === null && n('SELECT COUNT(*) FROM schueler') === 1, 'Der Jahrgang löst sich nur vom Termin');
}

console.log('══ Rückholung, wenn der Jahrgang inzwischen neu angelegt ist ══');
{
  const { A, db, sb } = umgebung();
  jg(db, 10, 'Sommer', 2021); kl(db, 11, 10); db.run("INSERT INTO betriebe (id,betriebsnummer,name,ort) VALUES (5,'B1','Rosen','Lahr')");
  db.run("INSERT INTO schueler (id,nachname,vorname,ibykus_id,jahrgang_id,klasse_id,betrieb_id,aktiv,fachrichtung_id) VALUES (1,'Alt','A','I1',10,11,5,0,1)");
  const adb = await sb.DbTools._archivDbBauen([10], SQL); sb.DbTools._jahrgaengeLoeschenAusfuehren([10], 'x');
  db.run('DELETE FROM betriebe'); jg(db, 77, 'Sommer', 2021); db.run("INSERT INTO betriebe (id,betriebsnummer,name,ort) VALUES (88,'B1','Rosen GmbH','Lahr'),(5,'B9','Ganz anders','Ulm')");
  sb.DbTools._archivWiederherstellenAus(adb.db || adb, [1]);
  const s = A.query('SELECT s.jahrgang_id jg, k.jahrgang_id kjg, s.betrieb_id b FROM schueler s LEFT JOIN klassen k ON k.id=s.klasse_id WHERE s.id=1')[0];
  check(s && s.jg === 77 && s.kjg === 77 && s.b === 88, `Azubi hängt am heutigen Jahrgang, dessen Klasse und dem richtigen Betrieb (${JSON.stringify(s)})`);
}

console.log('══ Import: Betriebe ══');
const zeile = o => ({ nachname: '', vorname: 'V', ausbildungsstaette: 'Müller', betrieb_ort: 'Freiburg', betriebsnummer: '', betrieb_email: '', beruf_code: '036', ausbildungsbeginn: '01.09.2025', ausbildungsende: '31.08.2028', pruefungstermin: 'S2028', bav_status: 'BESTAET', berufsschule: '', ...o });
{
  const { A, db, sb, n } = umgebung(); const IH = sb.ImportHandler; IH._datumsFormat = 'TMJ';
  db.run("INSERT INTO betriebe (id,betriebsnummer,name,ort,email) VALUES (1,'100','Müller','Freiburg','eins@x.de'),(3,NULL,'Stauden Kehl','Kehl','')");
  await IH.doImport([zeile({ nachname: 'Eins', ibykus_id: 'I1', betriebsnummer: '100' }), zeile({ nachname: 'Zwei', ibykus_id: 'I2', betriebsnummer: '200', betrieb_email: 'zwei@x.de' }), zeile({ nachname: 'Drei', ibykus_id: 'I3', ausbildungsstaette: 'Stauden Kehl', betrieb_ort: 'Kehl', betriebsnummer: '300' })]);
  const b = id => A.query('SELECT b.* FROM schueler s JOIN betriebe b ON b.id=s.betrieb_id WHERE s.ibykus_id=?', [id])[0];
  check(b('I1').id === 1 && b('I2').id !== 1 && b('I1').email === 'eins@x.de' && b('I2').email === 'zwei@x.de', 'Gleicher Name und Ort, andere Betriebsnummer: zwei Betriebe, keine fremde E-Mail');
  check(b('I3').id === 3 && b('I3').betriebsnummer === '300', 'Betrieb ohne Nummer wird gefunden und bekommt seine Nummer');
  A.aliasSetzen('betrieb', 'Gärtnerei Süd', 1);
  await IH.doImport([zeile({ nachname: 'Vier', ibykus_id: 'I4', ausbildungsstaette: 'Gärtnerei Süd', betrieb_ort: 'Ulm', betriebsnummer: '400' }), zeile({ nachname: 'Fünf', ibykus_id: 'I5', ausbildungsstaette: 'Gärtnerei Süd', betrieb_ort: 'Freiburg i. Br.', betriebsnummer: '500' })]);
  check(b('I4').id !== 1 && b('I5').id === 1, 'Alias gilt nur am selben Ort (Ulm neu, Freiburg i. Br. → Freiburg)');
  // Zusammengeführte Betriebe bleiben zusammen, auch mit anderem Ort
  db.run("INSERT INTO betriebe (id,betriebsnummer,name,ort) VALUES (20,'600','Baum & Co','Singen'),(21,NULL,'Baum und Co','Radolfzell')");
  A.mergeBetriebe(20, [21]);
  await IH.doImport([zeile({ nachname: 'Sechs', ibykus_id: 'I6', ausbildungsstaette: 'Baum und Co', betrieb_ort: 'Radolfzell' })]);
  check(b('I6').id === 20, 'Zusammengeführter Betrieb mit anderem Ort: kein neuer Doppelgänger');
}

console.log('══ Import: bestandene Wiederholungsprüfung ══');
{
  const { A, db, sb } = umgebung(); const IH = sb.ImportHandler; IH._datumsFormat = 'TMJ';
  const st = id => A.query('SELECT status, ap_bestanden b, aktiv, inaktiv_grund g FROM schueler WHERE ibykus_id=?', [id])[0];
  await IH.doImport([zeile({ nachname: 'Wdh', ibykus_id: 'W1', bav_status: 'ENDE', pruefungserfolg: '2', pruefungserfolg_wdh1: '1' }), zeile({ nachname: 'Ab', ibykus_id: 'W2', bav_status: 'ENDE', pruefungserfolg: '2' })]);
  check(st('W1').status === 'ap_bestanden' && st('W1').b === 1 && st('W2').status === 'abgebrochen', 'Neuanlage: Wiederholung bestanden = Abschluss, sonst wie bisher');
  db.run("INSERT INTO schueler (nachname,vorname,ibykus_id,aktiv,status,bav_status,pruefungserfolg,inaktiv_grund) VALUES ('Alt','V','W3',0,'abgebrochen','ENDE','nicht_bestanden','BAV beendet (IBYKUS)'),('Hand','V','W4',0,'abgebrochen','ENDE','nicht_bestanden','Vertrag gelöst')");
  await IH.doImport([zeile({ nachname: 'Alt', ibykus_id: 'W3', bav_status: 'ENDE', pruefungserfolg: '2', pruefungserfolg_wdh2: '1' }), zeile({ nachname: 'Hand', ibykus_id: 'W4', bav_status: 'ENDE', pruefungserfolg: '2', pruefungserfolg_wdh1: '1' })]);
  check(st('W3').status === 'ap_bestanden' && st('W3').b === 1, 'Vom Import als „abgebrochen“ geführt: wird berichtigt');
  check(st('W4').status === 'abgebrochen', 'Von Hand gesetzter Grund bleibt');
}

console.log('══ Freitext-Betrieb verknüpfen ══');
{
  const { A, db, sb, meldungen } = umgebung();
  db.run("INSERT INTO betriebe (id,betriebsnummer,name,zusatzbezeichnung,ort) VALUES (1,'1','Baumschule Bauernfeind','','Ulm'),(2,'2','Rosen','','Lahr'),(3,'3','Weber','Gartenbau Weber','Kehl'),(4,'4','Doppel','','Lahr'),(5,'5','Doppel','','Kehl')");
  db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsstaette) VALUES (1,'A','A',1,'Bauer (Lahr)'),(2,'B','B',1,'Rosengarten Meier (Kehl)'),(3,'C','C',1,'rosen (Lahr)'),(4,'D','D',1,'Weber, Gartenbau Weber (Kehl)'),(5,'E','E',1,'Doppel'),(6,'F','F',1,'Doppel (Kehl)')");
  A.migrateDB();
  const b = id => A.scalar('SELECT betrieb_id FROM schueler WHERE id=?', [id]);
  check(b(1) === null && b(2) === null, 'Beim Start: „Bauer“ hängt nicht an „Bauernfeind“, „Rosengarten“ nicht an „Rosen“');
  check(b(3) === 2 && b(4) === 3 && b(6) === 5 && b(5) === null, 'Genauer Name mit passendem Ort wird verknüpft, Mehrdeutiges nicht');
  sb.StammdatenTab._autoLinkBetriebe(true);
  check(b(5) === null && meldungen.some(m => /1 nicht eindeutig/.test(m)) && A.query('SELECT name, ort FROM betriebe WHERE id=?', [b(1)])[0].ort === 'Lahr', '„Auto-Verknüpfen“ legt Fehlende mit Ort an und meldet Mehrdeutige');
}

console.log('══ Kampagnen ══');
{
  const { db, sb, get } = umgebung(); const P = sb.PlanungHandler;
  jg(db, 1, 'Winter', 2026); jg(db, 2, 'Winter', 2027); jg(db, 3, 'Sommer', 2029); kl(db, 1, 3);
  const w = d => P._kontrollVorlagen(new Date(d + 'T12:00:00')).find(x => x.key === 'apW');
  check(w('2026-09-15').jgLabels.join() === 'W2027' && w('2026-11-10').jgLabels.join() === 'W2027', 'Zulassung AP Winter im Herbst 2026: W2027 (Prüfung Januar 2027), nicht das schon geprüfte W2026');
  check(w('2026-12-22').fehlt.join() === 'AP W2028', 'Danach W2028 – fehlt er, sagt es die Vorlage');
  for (let i = 1; i <= 5; i++) db.run("INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,aktiv,fachrichtung_id) VALUES (?,?,?,1,3,1,1)", [i, 'N' + i, 'V']);
  get('kampVorlage').value = 'zpF'; P._kampLaden();
  check(P._kampGruppen.length === 0 && /fehlt: ZP F/.test(get('kampListe').innerHTML), 'Kohorte fehlt in den Stammdaten: leere Liste mit Hinweis statt aller Azubis');
}

console.log('══ Termin bearbeiten ══');
{
  const { A, db, sb, get, listen, n } = umgebung(); const P = sb.PlanungHandler; P._auffrischen = () => {};
  jg(db, 1, 'Sommer', 2028); kl(db, 1, 1);
  db.run("INSERT INTO pruefer (id,name,aktiv) VALUES (1,'Neu',1),(2,'Früher',0)");
  db.run("INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,aktiv) VALUES (1,'Da','A',1,1,1),(2,'Weg','B',1,1,0),(3,'Leer','C',1,1,0)");
  db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status) VALUES (5,1,'2026-11-10','Früher, Neu','durchgefuehrt')"); db.run("INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (5,1)");
  db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,heft_form) VALUES (50,5,1,'in_ordnung',1,''),(51,5,2,'',0,'digital_offen'),(52,5,3,'',1,'')");
  db.run("INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (9,51,2,'digital_nachreichen','2027-01-10','offen')");
  check(P._terminDialogDaten(5).pruefer.map(p => p.name).join() === 'Neu,Früher' && P._terminDialogDaten(null).pruefer.length === 1, 'Inaktiver Prüfer des Termins bleibt im Dialog, bei neuen Terminen nicht');
  Object.assign(get('mKtDatum'), { value: '2026-11-10' }); get('mKtTyp').value = 'schulkontrolle'; get('mKtOrt').value = '1'; get('mKtBem').value = 'x';
  listen['.chk-pruefer:checked'] = [{ value: 'Neu' }]; listen['.chk-termin-kl:checked'] = [{ value: '1' }];
  await P.saveTermin(5);
  check(n('SELECT COUNT(*) FROM kontrollergebnisse WHERE id=51') === 1 && n('SELECT COUNT(*) FROM kontrolltermin_schueler WHERE kontrolltermin_id=5 AND schueler_id=2') === 1, 'Bogen des inzwischen inaktiven Azubis (abwesend, digital, Wiedervorlage) bleibt');
  check(n('SELECT COUNT(*) FROM kontrollergebnisse WHERE id=52') === 0, 'Wirklich leere Bögen räumt das Speichern weiter auf');
}

console.log('══ Jahresbericht früherer Schuljahre ══');
{
  const { db, sb } = umgebung();
  db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende,inaktiv_datum) VALUES (1,'Fertig','A',0,'2021-09-01','2024-08-31','2024-07-31'),(2,'Läuft','B',1,'2023-09-01','2026-08-31',''),(3,'Neu','C',1,'2025-09-01','2028-08-31',''),(4,'Lange her','D',0,'2018-09-01','2021-08-31','2021-07-31')");
  db.run("INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (1,'2024-01-10','durchgefuehrt')"); db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis) VALUES (1,1,1,'in_ordnung'),(2,1,2,'post_an_rp')");
  const D = sb.BerichteHandler.jahresberichtDaten(2023, { ohneVorjahr: true });
  check(D.totalSchueler === 2 && D.kontrolliert === 2 && D.okCount === 1 && D.mangelCount === 1, `2023/24: zwei Azubis in Ausbildung, beide kontrolliert (${[D.totalSchueler, D.kontrolliert, D.okCount, D.mangelCount]}) – auch der inzwischen Ausgelernte`);
}

console.log('══ Wiedervorlage Abwesender folgt der Nachholung ══');
{
  const { A, db, sb } = umgebung();
  db.run("INSERT INTO schueler (id,nachname,vorname,aktiv) VALUES (1,'A','A',1),(2,'B','B',1),(3,'C','C',1)"); db.run("INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (5,'2026-11-10','durchgefuehrt')");
  db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (1,5,1,'',0),(2,5,2,'',0),(3,5,3,'nachholung_naechste_durchsicht',1)");
  db.run("INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (1,1,1,'nachholung_abwesend','2026-12-01','offen'),(2,2,2,'nachholung_naechste_durchsicht','2026-12-01','offen'),(3,3,3,'nachholung_naechste_durchsicht','','offen')");
  A.nachholungSetzen(5, { datum: '2099-01-20' });
  check(A.nachholWvAngleichen(5) === 2 && A.query('SELECT frist_datum f FROM wiedervorlagen ORDER BY id').map(r => r.f).join() === '2099-01-20,2099-01-20,', 'Neues Datum gilt für Abwesende (auch für früher angelegte), nicht für „nächste Durchsicht“');
  check(/'nachholung_abwesend',\?,'offen'/.test(read('src/js/modules/kontrolle.js')) && sb.wvArtLabel('nachholung_abwesend') === 'Nachholung (abwesend)', 'Der Abschluss legt sie mit eigener Art und Bezeichnung an');
  const KH = sb.KontrolleHandler; KH._wvNachErgebnis(1, 1, 'post_an_rp');
  check(A.scalar('SELECT frist_datum FROM wiedervorlagen WHERE id=1') === A.wvFrist('post_an_rp'), 'Heft kommt, hat aber Mängel: neue Frist statt des Nachholdatums');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
