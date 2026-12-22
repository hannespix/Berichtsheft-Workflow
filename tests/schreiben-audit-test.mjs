// ═══════════════════════════════════════════════════════════════════
//  Audit Dez. 2026, Schreiben: richtige Vorlage zur Wiedervorlage, Bestätigung
//  bei gemischtem Betrieb, Ort im Satz (Berufsschule / freier Ort / keiner),
//  Mahnung ohne „keine offenen Mängel“, Stand der Liste über Betrieb statt
//  Zeilennummer, Brief-Entwürfe, Anlagen, Sonderzeichen im PDF, ZIP-Namen.
//  Ausführen:  node tests/schreiben-audit-test.mjs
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
vm.runInContext(read('src/js/modules/brief-editor.js') + '\n;globalThis.BriefEditor = BriefEditor;', sandbox, { filename: 'brief-editor.js' });
sandbox.KontrolleHandler.ZULASSUNG_TROTZ_PREFIX = '[Zulassung trotz Abweichung]';

db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Lahr','Lahr')");
db.run("INSERT INTO klassen (id,berufsschule_id,klassenbezeichnung) VALUES (1,1,'G2')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Zwei Azubis','B1','zwei@example.org'),(11,'Alpha','B2','alpha@example.org'),(12,'Brief','B3','')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,betrieb_id,email,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Ok','Olaf',1,1,10,'olaf@example.org','2025-09-01','2028-08-31','93'),(2,'Fehlt','Fred',1,1,10,'fred@example.org','2025-09-01','2028-08-31','93'),
  (3,'Mangel','Mia',1,1,11,'mia@example.org','2025-09-01','2028-08-31','93'),(4,'Weg','Willi',1,1,12,'','2025-09-01','2028-08-31','93')`);
db.run("INSERT INTO kontrolltermine (id,geplant_datum,status,pruefer,berufsschule_id) VALUES (100,'2026-12-01','durchgefuehrt','Muster, Max',1)");
db.run('INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (100,1)');
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,p_1_4_auszubildende) VALUES (501,100,1,'in_ordnung',1,'nein'),(502,100,2,'',0,''),(503,100,3,'nachholung_naechste_durchsicht',1,''),(504,100,4,'',0,'')`);
db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes) VALUES (3,1,40,'F')");
db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (71,502,2,'nachholung_abwesend','2027-01-10','offen'),(72,503,3,'nachholung_naechste_durchsicht','','offen'),(73,504,4,'nachholung_naechste_durchsicht','2026-12-05','ueberfaellig')`);
App.invalidateTerminCache();

console.log('══ Schreiben zur Wiedervorlage ══');
{
  const mail = id => { modal = null; Workflows.emailBetriebWV(id); return sandbox._pendingEmail; };
  const m = mail(72);
  check(m.typ === 'wv_mahnung' && !/nicht anwesend/.test(m.body) && /KW 40/.test(m.body) && /bis spätestens zur nächsten Durchsicht/.test(m.body), 'Durchgesehen mit Mängeln „bis zur nächsten Durchsicht“: Mängelmitteilung, nicht „war nicht anwesend“');
  const n = mail(71);
  check(n.typ === 'nachholung' && /nicht anwesend/.test(n.body) && !/\{[a-z_]+\}/.test(n.body), 'Wirklich abwesend: Nachhol-Aufforderung mit Datum und Form');
  App.run("UPDATE betriebe SET email='brief@example.org' WHERE id=12");
  const e = mail(73);
  check(e.typ === 'wv_erinnerung' && /noch nicht vorgelegt \(am Kontrolltag nicht anwesend\)/.test(e.body) && !/keine offenen Mängel/.test(e.body), 'Erinnerung bei Abwesenden sagt, was fehlt');
  App.run("UPDATE betriebe SET email='' WHERE id=12");
  App.run("UPDATE kw_status SET maengel_codes='' WHERE schueler_id=3"); App.run("UPDATE kontrollergebnisse SET p_1_1_ausbildungsplan='nicht_vorhanden' WHERE id=503");
  const p = mail(72);
  check(/Ausbildungsplan/.test(p.body) && !/keine offenen Mängel/.test(p.body), 'Nur ein Pflichtteil fehlt: er steht in der Mitteilung');
  check(!/Anlage/.test(Workflows._mailVorlage('wv_mahnung', { azubi: 'X', maengel: '', frist: '', ohne_bogen: true }).body), 'Ohne bewertete Durchsicht wird keine Anlage versprochen');
}

console.log('══ Bestätigung bei gemischtem Betrieb ══');
{
  Workflows.emailBetriebIndividuell(100);
  const d = Workflows._individualData, i = d.betriebe.findIndex(g => g.betriebId === 10 || g.name.includes('Zwei'));
  const m = Workflows._betriebMailInhalt(i);
  check(m.typ === 'betrieb_ok' && !/kein weiterer Handlungsbedarf/.test(m.body) && /noch offenen Punkte/.test(m.body), 'Einer in Ordnung, einer abwesend: kein „kein weiterer Handlungsbedarf“');
  check(/Ergebnis und Nachholung/.test(m.betreff) && !/waren ohne Beanstandung/.test(m.body), 'Betreff und Einleitung behaupten nicht „alle ohne Beanstandung“');
  Workflows._betriebVersandVermerken(m, 'Test');
  const w = App.query('SELECT versand_datum v FROM wiedervorlagen WHERE id=71')[0], n = App.query('SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=71').map(r => r.notiz).join();
  check(w.v === '2026-12-18' && /Nachhol-Aufforderung/.test(n), 'Die Bitte um Nachholung ist an der Wiedervorlage vermerkt');
  const ai = d.betriebe[i].azubis.findIndex(a => a.id === 1);
  check(/Bitte holen Sie Folgendes nach/.test(Workflows._azubiMailInhalt(i, ai).body), 'Azubi ohne Beanstandung erfährt fehlende Teile (1.4)');
  check(/im Anhang/.test(Workflows._azubiMailInhalt(i, ai, ['Bogen.pdf']).body) && !/im Anhang/.test(Workflows._azubiMailInhalt(i, ai, []).body), 'E-Mail-Link ohne Anhang verspricht keinen Bogen');
}

console.log('══ Stand der Liste ══');
{
  const d = Workflows._individualData, k = d.betriebe.findIndex(g => g.name.includes('Zwei'));
  d.status[k] = { zeit: '10:00' }; d.vorlage[k] = 'betrieb_maengel'; d.statusAzubi[k + '_0'] = { zeit: '10:01' };
  db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (9,'Aaa neu','B9','neu@example.org')"); App.run('UPDATE schueler SET betrieb_id=9 WHERE id=4');
  Workflows.emailBetriebIndividuell(100);
  const n = Workflows._individualData, k2 = n.betriebe.findIndex(g => g.name.includes('Zwei'));
  check(k2 !== k && n.status[k2] && !n.status[k] && n.vorlage[k2] === 'betrieb_maengel' && n.statusAzubi[k2 + '_0'], `Kommt ein Betrieb dazu, bleibt „geöffnet“ beim richtigen (Zeile ${k} → ${k2})`);
  App.run('UPDATE schueler SET betrieb_id=12 WHERE id=4'); App.run("UPDATE kontrolltermine SET status='geplant' WHERE id=100");
  Workflows.emailBetriebIndividuell(100);
  check(Object.keys(Workflows._individualData.status).length === 0, 'Ankündigung und Ergebnis haben getrennten Stand');
  App.run("UPDATE kontrolltermine SET status='durchgefuehrt' WHERE id=100");
}

console.log('══ Ort im Satz ══');
{
  const text = (o) => { App.run('UPDATE kontrolltermine SET berufsschule_id=?, ort=?, typ=? WHERE id=100', [o.bs || null, o.ort || '', o.typ || 'schulkontrolle']); App.invalidateTerminCache();
    const t = Workflows._ctxTermin(100); return App.renderVorlage(o.v || 'betrieb_ankuendigung', { ...t.ctx, anrede: '', azubi_block: '', azubi_namen: '' }); };
  check(/findet an der BS Lahr in Lahr die/.test(text({ bs: 1 }).body), 'Berufsschule: „an der BS Lahr in Lahr“');
  const f = text({ ort: 'Regierungspräsidium Freiburg' });
  check(/findet \(Ort: Regierungspräsidium Freiburg\) die/.test(f.body) && !/in der Berufsschule/.test(f.body), 'Freier Ort: „(Ort: …)“ statt „an der Regierungspräsidium“');
  db.run("DELETE FROM kontrolltermin_klassen"); db.run('INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,1),(100,2),(100,3),(100,4)');
  const k = text({ typ: 'einsendung', v: 'nachholung' }), b = text({ typ: 'einsendung', v: 'betrieb_bcc' });
  check(!/\?|an der|nicht anwesend/.test(k.body.split('Mit freundlichen')[0]) && /lag kein Berichtsheft vor/.test(k.body), 'Einsendung ohne Ort: weder „an der ?“ noch „nicht anwesend“');
  check(!/ – \?| –  |– $/.test(b.betreff) && /Berichtsheftdurchsicht am 01\.12\.2026/.test(b.betreff), `Betreff ohne leeren Ort (${b.betreff})`);
  db.run('DELETE FROM kontrolltermin_schueler'); db.run('INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (100,1)'); text({ bs: 1 });
}

console.log('══ Digital nachreichen ohne Signatur ══');
{
  const ctx = { pruefer: '', pruefer_email: '', rp_adresse: '', datum: '1.12.', schule: 'BS', frist: '2.1.', azubi_block: '', azubi_namen: '', anrede: '' };
  for (const v of ['digital_nachreichen', 'azubi_digital_nachreichen']) check(/per E-Mail an \S+@\S+/.test(App.renderVorlage(v, { ...ctx }).body), `${v}: Adresse steht auch bei „Keine Signatur“ im Text`);
}

console.log('══ Briefe ══');
{
  const BE = sandbox.BriefEditor; BE.zeichnen = () => {};
  Workflows.briefeBearbeiten(100, { nurOhneEmail: true });
  const a = BE.aktuell();
  check(a && a.anlagen === '', 'Betrieb mit lauter Abwesenden: keine Anlagen im Brief');
  App.nachholungSetzen(100, { datum: '2027-02-02' }); Workflows.briefeBearbeiten(100, { nurOhneEmail: true });
  check(BE.aktuell() !== a && /2\.02\.2027/.test(BE.aktuell().text), 'Unbearbeiteter Brief zeigt beim nächsten Öffnen den neuen Stand');
  BE.aktuell().betreff = 'Von Hand'; BE.aktuell()._geaendert = true; Workflows.briefeBearbeiten(100, { nurOhneEmail: true });
  check(BE.aktuell().betreff === 'Von Hand', 'Bearbeiteter Brief bleibt');
  check(BE.entwurf(100, { key: BE.aktuell().key, typ: 'brief_betrieb' }).betreff !== 'Von Hand', 'aber nicht für eine andere Art Schreiben (Ankündigung ↔ Ergebnis)');
}

console.log('══ Sonderzeichen und Dateinamen ══');
{
  check(App.pdfZeichen('Kovačević, Łukasz Yıldız') === 'Kovacevic, Lukasz Yildiz' && App.pdfZeichen('Müller – „Größe“ § 43 €') === 'Müller – „Größe“ § 43 €' && App.pdfZeichen(['ş', 'Žan']).join() === 's,Žan', 'PDF: fremde Buchstaben werden lesbar, Umlaute und Anführungszeichen bleiben');
  check(App.safeFilename(['Kovačević', 'Łukasz', 'Müller'], 'pdf') === 'Kovacevic_Lukasz_Mueller.pdf', 'Dateinamen ohne Lücken');
  const zip = new sandbox.PizZip(); const n = [1, 2, 3].map(() => { const x = Workflows._zipName(zip, ['01', 'Azubi', 'Müller', 'Max'], 'eml'); zip.file(x, 'x'); return x; });
  check(new Set(n).size === 3 && n[1] === '01_Azubi_Mueller_Max_2.eml', 'Gleichnamige Azubis: jeder Entwurf bleibt in der ZIP');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
