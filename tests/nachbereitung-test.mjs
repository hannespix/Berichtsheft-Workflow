// ═══════════════════════════════════════════════════════════════════
//  Nachbereitung als Schrittliste: gespeicherter Versandstand je Termin
//  Ausführen:  node tests/nachbereitung-test.mjs
// ═══════════════════════════════════════════════════════════════════
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';
import { makeStore, makeSeed, makeClient } from './_sync-harness.mjs';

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

// ── Testbestand (erfundene Namen): Termin 100 durchgeführt, zwei Betriebe, ein fremdes Amt ──
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Zwei','B-1','zwei@example.org'),(11,'Gärtnerei Eins','B-2','')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,email,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Adler','Anna',1,1,1,10,'anna@example.org','2025-09-01','2028-08-31','93'),
  (2,'Berg','Ben',1,1,1,10,'','2025-09-01','2028-08-31','93'),
  (3,'Conrad','Cleo',1,1,1,11,'','2025-09-01','2028-08-31','93'),
  (4,'Dorn','Dana',1,1,1,11,'','2025-09-01','2028-08-31','71'),
  (5,'Ernst','Emil',1,1,1,10,'','2025-09-01','2028-08-31','93')`);
const termin = (id, typ, ort) => {
  db.run(`INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ,ort) VALUES (${id},1,'2026-12-16','Muster, Max','durchgefuehrt','${typ}','${ort || ''}')`);
  [1, 2, 3, 4, 5].forEach(s => db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (${id},${s})`));
  db.run(`INSERT INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (${id},1,'post_an_rp',1),(${id},2,'in_ordnung',1),(${id},3,'',0),(${id},4,'in_ordnung',1),(${id},5,'',1)`);
};
termin(100, 'schulkontrolle'); termin(200, 'einsendung'); termin(300, 'schulkontrolle', 'Büro Freiburg');
App.invalidateTerminCache();
const sch = (id, key) => App.nachbereitungStand(id).schritte.find(x => x.key === key);
const nb = (id) => App.scalar("SELECT COALESCE(nachbereitet_am,'') FROM kontrolltermine WHERE id=?", [id]);

console.log('══ Schritte eines Termins ══');
{
  const n = App.nachbereitungStand(100);
  check(n.schritte.map(s => s.key).join() === 'schule,betriebe,aemter' && !n.ok && n.fertig === 0, 'Schule, Betriebe, andere Ämter – alles offen');
  check(sch(100, 'betriebe').soll === 2 && sch(100, 'betriebe').offen.find(o => o.name === 'Gärtnerei Eins').ohneMail, 'zwei Betriebe, der ohne E-Mail ist gekennzeichnet; das fremde Amt zählt nicht mit');
  check(!sch(200, 'schule') && !sch(300, 'schule') && sch(300, 'betriebe'), 'Einsendung und freier Ort: kein Schritt „Schule“');
}

console.log('══ Versand hakt ab, ein geändertes Ergebnis öffnet wieder ══');
{
  Workflows.emailBetriebIndividuell(100);
  const i = Workflows._individualData.betriebe.findIndex(g => g.name === 'Gärtnerei Zwei');
  Workflows.betriebEntwurfLaden(i);
  let s = sch(100, 'betriebe');
  check(s.fertig === 1 && s.offen.length === 1 && /^Entwurf erzeugt \d\d\.\d\d\.\d{4}, \d\d:\d\d \(Muster, Max\)$/.test(App.versandText(s.letzte)), `Entwurf: Betrieb erledigt (${App.versandText(s.letzte)})`);
  Workflows._individualData = null;
  Workflows.emailBetriebIndividuell(100);
  check(Workflows._individualData.status[i] && Workflows._individualData.status[i].entwurf && /Muster, Max/.test(modal.body), 'Nach dem Neuladen steht der Stand wieder in der Liste');
  check(/Noch offene als Outlook-Entwürfe \(ZIP\): 1 Azubi</.test(modal.fuss), 'Der Hauptknopf nimmt nur, was noch offen ist (die eigene E-Mail des Azubis)');
  App.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung' WHERE kontrolltermin_id=100 AND schueler_id=1");
  s = sch(100, 'betriebe');
  check(s.fertig === 0 && s.offen.find(o => o.name === 'Gärtnerei Zwei').geaendert, 'Ergebnis nach dem Versand geändert: Betrieb wieder offen');
  Workflows.emailBetriebIndividuell(100);
  check(!Workflows._individualData.status[i] && /Ergebnis seither geändert – noch einmal senden/.test(modal.body), 'Die Liste sagt es an der Zeile');
  App.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung' WHERE kontrolltermin_id=100 AND schueler_id=5");
  check(sch(100, 'betriebe').offen.some(o => o.name === 'Gärtnerei Zwei'), 'Ein nachträglich bewerteter Azubi braucht ebenfalls eine Mitteilung');
}

console.log('══ „Nachbereitet“ folgt aus den Schritten ══');
{
  Workflows.emailBetriebIndividuell(100);   // Liste mit dem neuen Ergebnis
  Workflows.betriebEntwurfLaden(Workflows._individualData.betriebe.findIndex(g => g.name === 'Gärtnerei Zwei'));
  App.versandMerken(100, 'schule', '', { weg: 'link' }); App.versandMerken(100, 'amt', '71', { weg: 'link' });
  check(!App.nachbereitungPruefen(100) && nb(100) === '', 'Ein Betrieb fehlt: noch nicht nachbereitet');
  App.nachbereitungVonHand(100, 'betriebe', 'hand');
  check(App.nachbereitungStand(100).ok && nb(100) !== '', '„Anderweitig erledigt“ schließt den Rest ab');
  check(sch(100, 'betriebe').letzte && App.versandVon(100).get('betrieb|1').weg === 'entwurf', 'Schon Verschicktes behält seinen Vermerk');
  App.nachbereitungVonHand(100, 'schule', '');
  check(nb(100) === '' && sch(100, 'schule').fertig === 0, '„Wieder als offen führen“ nimmt Schritt und Vermerk zurück');
  App.nachbereitungVonHand(200, 'aemter', 'entfaellt'); App.nachbereitungVonHand(200, 'betriebe', 'entfaellt');
  check(nb(200) !== '', '„Nicht nötig“ zählt als erledigt');
  App.run("UPDATE kontrolltermine SET status='geplant', nachbereitet_am='' WHERE id=200");
  check(!App.nachbereitungPruefen(200), 'Ein laufender Termin wird nie nachbereitet');
}

console.log('══ Löschen, Papierkorb, Zusammenführen ══');
{
  App.deleteTerminKaskade(100);
  check(App.scalar('SELECT COUNT(*) FROM termin_versand WHERE kontrolltermin_id=100') === 0, 'Termin gelöscht: keine Reste');
  const pk = App.query('SELECT id FROM bhk_papierkorb ORDER BY id DESC LIMIT 1')[0];
  App.papierkorbWiederherstellen(pk.id);
  check(App.versandVon(100).has('amt|71'), 'Wiederhergestellt: der Versandstand ist wieder da');
  App.deleteSchuelerKaskade(1);
  check(!App.versandVon(100).has('betrieb|1') && App.versandVon(100).has('betrieb|2'), 'Azubi gelöscht: nur seine Vermerke entfallen');
}

console.log('══ Zwei Rechner ══');
{
  let T = Date.parse('2026-12-18T09:00:00Z');
  const store = makeStore(); store.now = () => T;
  const seed = new Uint8Array(makeSeed(SQL, "INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (7,'2026-12-16','durchgefuehrt')"));
  const a = await makeClient(SQL, store, 'Pix', seed, { quiet: true, clientId: 'pix' }), b = await makeClient(SQL, store, 'Zilz', seed, { quiet: true, clientId: 'zilz' });
  a.currentUser = 'Pix'; b.currentUser = 'Zilz';
  const runde = async () => { for (const c of [a, b, a, b]) { T += 5000; await c._saveV3(); await c._pollOplogs(); } };
  a.versandMerken(7, 'betrieb', [1, 2], { weg: 'entwurf', stand: { 1: 'in_ordnung', 2: 'post_an_rp' } });
  await runde();
  const r = b.versandVon(7).get('betrieb|2');
  check(r && r.wer === 'Pix' && r.stand === 'post_an_rp', 'Der Kollege sieht, wer den Betrieb angeschrieben hat');
  T += 5000; b.versandMerken(7, 'betrieb', 1, { zurueck: true }); await runde();
  check(!a.versandVon(7).has('betrieb|1') && a.versandVon(7).has('betrieb|2'), 'Zurücknehmen kommt an');
  a.versandMerken(7, 'schule', '', { weg: 'link' }); T += 2000; b.versandMerken(7, 'schule', '', { weg: 'hand' }); await runde();
  const x = a.versandVon(7).get('schule|'), y = b.versandVon(7).get('schule|');
  check(x.weg === 'hand' && y.weg === 'hand' && x.wer === 'Zilz' && y.wer === 'Zilz', 'Beide gleichzeitig: überall gilt der spätere Vermerk');
}

console.log('══ Schema und Verdrahtung ══');
{
  const A = APP_SRC, T = read('src/js/modules/termin-seite.js'), B = read('src/js/modules/brief-editor.js');
  check((A.match(/CREATE TABLE IF NOT EXISTS termin_versand/g) || []).length === 2 && /run\(this\.TERMIN_VERSAND_SQL\)/.test(A) && /this\.db\.run\(this\.TERMIN_VERSAND_SQL\)/.test(A), 'Tabelle in Schema und beiden Migrationen');
  check(/class="nb-schritte"/.test(T) && /schrittVonHand/.test(T) && /TerminSeite\.nachbereitetVermerken\(\)/.test(T), 'Termin-Seite: Schrittliste und „Trotzdem abschließen“');
  check((B.match(/this\._versandMerken\(ms, /g) || []).length === 3, 'Briefe (PDF, Word, E-Mail-Entwurf) werden ebenfalls vermerkt');
}

console.log(`\nErgebnis: ${passed} OK, ${failed} Fehler`);
process.exit(failed ? 1 : 0);
