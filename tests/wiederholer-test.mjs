// ═══════════════════════════════════════════════════════════════════
//  Wiederholer: Berichtsheft nicht mehr nötig (heftStand, Termine, Kampagne)

//  Ausführen:  node tests/wiederholer-test.mjs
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

let ok = 0, fehler = 0;
const check = (bed, text) => { if (bed) { ok++; console.log('  ✓ ' + text); } else { fehler++; console.log('  ✗ FEHLER: ' + text); } };

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);

const speicher = {};
const el = () => ({ textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {} });
const sandbox = {
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: (k) => (k in speicher ? speicher[k] : null), setItem(k, v) { speicher[k] = String(v); }, removeItem(k) { delete speicher[k]; } },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: { push() {}, clear() {} },
  confirm: () => true, formatDate: (d) => String(d || '').split('-').reverse().join('.'), todayStr: () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }, esc: (x) => String(x ?? ''),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'], ['src/js/modules/kontrolle.js', 'KontrolleHandler'], ['src/js/modules/kw-nav.js', 'KWNav'], ['src/js/modules/workflows.js', 'Workflows'], ['src/js/modules/wiederholer.js', 'Wiederholer']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const App = sandbox.__App, KH = sandbox.KontrolleHandler;
App.db = db; App.demoMode = true; App.markDirty = () => {}; App.toast = () => {};
KH.renderUebersicht = () => {}; KH._uebSammelZeigen = () => {}; KH.saveAndRelease = () => {}; KH.enterSchüler = () => {};
KH.isLockedByOther = () => false;

const WH = sandbox.Wiederholer, WF = sandbox.Workflows;
App.logChange = () => {}; App.renderCurrentView = () => {};
// Daten relativ zu heute, damit der Test an jedem Kalendertag gilt
const iso = (monate, tage = 0) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + monate); d.setDate(1 + tage); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
db.run("INSERT INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (1,'010','GaLaBau','Gärtner')");
db.run("INSERT INTO berufsschulen (id,name) VALUES (1,'Schule A')");
db.run("INSERT INTO klassen (id,berufsschule_id,klassenbezeichnung,fachrichtung_id) VALUES (1,1,'GaLaBau',1)");
const azubi = (id, nach, beginn, ende, mehr = {}) => {
  db.run('INSERT INTO schueler (id,nachname,vorname,aktiv,fachrichtung_id,klasse_id,ausbildungsstaette,ausbildungsbeginn,ausbildungsende) VALUES (?,?,?,1,1,1,?,?,?)', [id, nach, 'V' + id, 'Betrieb ' + id, beginn, ende]);
  Object.entries(mehr).forEach(([k, v]) => db.run(`UPDATE schueler SET ${k}=? WHERE id=?`, [v, id]));
};
const alt = iso(-40), neuEnde = iso(8);
azubi(1, 'Regel', iso(-15), iso(21));
azubi(2, 'Durchgefallen', alt, neuEnde, { pruefungserfolg: 'nicht_bestanden' });
azubi(3, 'Zugelassen', alt, neuEnde);
azubi(4, 'Verlaengert', alt, neuEnde);
azubi(5, 'Teilzeit', alt, neuEnde);
azubi(6, 'Letztesjahr', iso(-28), iso(8));
azubi(7, 'Veraltet', iso(-60), iso(-20));
db.run("INSERT INTO ausbildungsphasen (schueler_id,von,typ,teilzeit_prozent) VALUES (5,?,'ausbildung',75)", [alt]);
db.run("INSERT INTO kontrolltermine (id,geplant_datum,status,klasse_id) VALUES (1,?,'durchgefuehrt',1),(2,?,'durchgefuehrt',1),(3,?,'geplant',1)", [iso(-12), iso(-1), iso(1)]);
db.run("INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (1,1),(2,1),(3,1)");
db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,zulassung_ap) VALUES (1,1,3,'in_ordnung',1),(2,2,6,'in_ordnung',1)");
const stand = (id, d) => App.heftStandVon(App.query('SELECT * FROM schueler WHERE id=?', [id])[0], d);

console.log('\n══ Regel: wer legt sein Heft noch vor? ══');
check(!stand(1).frei && stand(1).art === '', 'reguläre Ausbildung: legt vor');
check(stand(2).frei && stand(2).art === 'pruefung', 'Abschlussprüfung nicht bestanden: kein Heft mehr nötig');
check(stand(3).frei && stand(3).art === 'zulassung', 'früher zugelassen und über die reguläre Zeit hinaus: kein Heft mehr nötig');
check(!stand(4).frei && stand(4).art === 'vermutet', 'nur länger als drei Jahre: vermutet, wird aber weiter eingeladen');
check(!stand(5).frei && stand(5).art === '', 'Teilzeit eingetragen: keine Vermutung');
check(!stand(6).frei, 'gerade erst zugelassen, Prüfung steht noch aus: legt weiter vor');
check(stand(6, iso(12)).frei, 'derselbe zu einem Termin im nächsten Jahr: Wiederholer');
check(stand(7).art === '', 'abgelaufener Vertrag (veralteter Import): keine Vermutung');
db.run("UPDATE schueler SET pruefungserfolg_wdh1='bestanden' WHERE id=2");
check(!stand(2).frei, 'Wiederholung bestanden: Regel greift nicht mehr');
db.run("UPDATE schueler SET pruefungserfolg_wdh1='' WHERE id=2");
{ const m = App.heftStand(App.query('SELECT * FROM schueler')); check(m.size === 7 && [...m].filter(([, s]) => s.frei).length === 2, 'alle auf einmal gerechnet'); }

console.log('\n══ Termine und Kampagne ══');
const namen = (t, o) => App.getTerminSchueler(t, o).map(s => s.nachname);
check(!namen(3).includes('Durchgefallen') && !namen(3).includes('Zugelassen') && namen(3).includes('Verlaengert') && namen(3).length === 5, 'geplanter Termin ohne Wiederholer, mit vermuteten');
check(namen(1).includes('Durchgefallen') && namen(1).length === 7, 'durchgeführter Termin unverändert');
check(App.terminWiederholer(3).weg.length === 2 && App.terminWiederholer(3).drin.length === 0 && App.terminWiederholer(1).weg.length === 0, 'Hinweis nennt die Weggelassenen');
db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id) VALUES (10,3,2)");
check(!namen(3).includes('Durchgefallen'), 'leerer Bogen (Termin schon geöffnet) hält niemanden im Termin');
db.run("UPDATE kontrollergebnisse SET bemerkung='liegt doch vor' WHERE id=10");
check(namen(3).includes('Durchgefallen'), 'Bogen mit Eingabe bleibt');
db.run('DELETE FROM kontrollergebnisse WHERE id=10');
db.run('INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (3,2)');
check(namen(3).includes('Durchgefallen') && App.terminWiederholer(3).drin.length === 1, 'einzeln Zugeordnete bleiben und werden genannt');
WH.ausTerminNehmen(3);
check(!namen(3).includes('Durchgefallen') && App.terminWiederholer(3).weg.length === 2, '„Herausnehmen“ löst die Einzelzuordnung');
{ const g = App.getStandortgruppen({}); const alle = g.flatMap(x => x.schueler.map(s => s.id)); check(!alle.includes(2) && !alle.includes(3) && alle.includes(4) && App._wiederholerWeggelassen === 2, 'Kampagne und Standort-Vorschlag ohne Wiederholer, Anzahl gemerkt'); }

console.log('\n══ Von Hand festlegen ══');
App.heftPflichtSetzen([4], 'frei');
check(stand(4).frei && stand(4).art === 'hand' && !namen(3).includes('Verlaengert'), 'bestätigt: fällt heraus');
App.heftPflichtSetzen([4], 'pflicht');
check(!stand(4).frei && stand(4).art === 'hand' && App.query('SELECT heft_pflicht h FROM schueler WHERE id=4')[0].h === 'pflicht:vermutet', '„legt weiter vor“ merkt den Anlass');
db.run("UPDATE schueler SET pruefungserfolg='nicht_bestanden' WHERE id=4");
check(stand(4).frei && stand(4).art === 'pruefung', 'fällt die Person später durch die Prüfung, gilt der neue Anlass');
db.run("UPDATE schueler SET pruefungserfolg='' WHERE id=4");
App.heftPflichtSetzen([3], 'pflicht');
check(!stand(3).frei && namen(3).includes('Zugelassen'), 'auch eine sichere Erkennung lässt sich zurücknehmen');
App.heftPflichtSetzen([3, 4], '');
check(stand(3).frei && stand(4).art === 'vermutet' && App.heftPflichtSetzen([3], '') === 0, 'zurück auf automatisch, schreibt nur Geändertes');

console.log('\n══ Wiedervorlagen und Filter ══');
db.run("INSERT INTO wiedervorlagen (id,schueler_id,kontrollergebnis_id,art,status,frist_datum) VALUES (1,2,NULL,'nachholung_abwesend','offen','2020-01-01'),(2,4,NULL,'nachholung_abwesend','offen','2020-01-01'),(3,4,NULL,'beratung_betrieb','offen','2020-01-01')");
check(WF._sammelGruppen(false).flatMap(g => g.wvs.map(w => w.id)).sort().join() === '2,3', 'Sammel-Erinnerung ohne Wiederholer');
check(WF._sammelGruppen(false, [1]).length === 1, 'ausdrücklich angehakt: doch');
const r = WH.anwenden([4], 'frei', true);
check(r.wv === 1 && App.scalar('SELECT status FROM wiedervorlagen WHERE id=2') === 'erledigt' && App.scalar('SELECT status FROM wiedervorlagen WHERE id=3') === 'offen', 'Bestätigen erledigt die Wiedervorlage zum Heft, nicht das Beratungsgespräch');
check(App.query(`SELECT id FROM schueler s WHERE ${App._heftIdsSql('frei')}`).map(x => x.id).sort().join() === '2,3,4' && App.query(`SELECT id FROM schueler s WHERE s.aktiv=1 AND ${App._heftIdsSql('pflicht')}`).length === 4, 'Filter „kein Heft mehr nötig“ / „legt vor“');

console.log('\n══ Verdrahtung ══');
{
  const V = read('src/js/modules/views.js'), K = read('src/js/modules/kontrolle.js'), T = read('src/js/modules/termin-seite.js'), Z = read('src/js/modules/azubi-seite.js');
  check((APP_SRC.match(/ADD COLUMN heft_pflicht/g) || []).length === 2 && /heft_pflicht TEXT DEFAULT ''/.test(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]), 'Spalte im Schema und in beiden Migrationen');
  check(/aktion: 'Wiederholer\.dialog\(\)'/.test(V) && /Whl\./.test(K) && /_zeile\('Wiederholer'/.test(T) && /AzubiSeite\.heftPflicht\(/.test(Z), 'Startseite, Durchsicht, Termin-Seite, Azubi-Seite');
  check(read('build.sh').includes('modules/wiederholer.js') && read('index.html').includes('modules/wiederholer.js') && /die Abschlussprüfung wiederholt/.test(V), 'Build, Einstiegsseite, Hilfe');
}
console.log(`\n═══ Ergebnis: ${ok} OK, ${fehler} Fehler ═══`);
process.exit(fehler ? 1 : 0);
