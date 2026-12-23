// ═══════════════════════════════════════════════════════════════════
//  Wiedervorlagen-Liste: Namensfilter, Gruppieren, Sortieren und
//  Sammelaktionen (Gruppe wählen, Frist ändern/entfernen, Erinnerung
//  nur für die Auswahl)
//  Ausführen:  node tests/wv-liste-test.mjs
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
const HEUTE = '2026-12-18';
const sandbox = {
  console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: (k) => (k in speicher ? speicher[k] : null), setItem: (k, v) => { speicher[k] = String(v); }, removeItem: (k) => { delete speicher[k]; } },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} }, UndoManager: { push() {}, clear() {} },
  esc: (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  todayStr: () => HEUTE, dateStr: (d) => d.toISOString().slice(0, 10),
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '',
  addDaysStr: (n) => { const d = new Date(HEUTE + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
  wvArtLabel: (a) => ({ post_an_rp: 'Per Post ans RP', berichte_bis_termin_email: 'Berichte per E-Mail', nachholung_naechste_durchsicht: 'Nachholung nächste Durchsicht', beratung_betrieb: 'Beratungsgespräch' }[a] || a),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
vm.runInContext(read('src/js/modules/workflows.js') + '\n;globalThis.Workflows = Workflows;', sandbox, { filename: 'workflows.js' });
vm.runInContext(read('src/js/modules/wiedervorlagen.js') + '\n;globalThis.WiedervorlagenHandler = WiedervorlagenHandler;', sandbox, { filename: 'wiedervorlagen.js' });
vm.runInContext(read('src/js/modules/bulk-wv.js') + '\n;globalThis.BulkWV = BulkWV;', sandbox, { filename: 'bulk-wv.js' });
vm.runInContext(read('src/js/modules/kontrolle.js').match(/  _uebMarkiere\(text, woerter\) \{[\s\S]*?\n  \},/)[0].replace(/^  _uebMarkiere/, 'globalThis.KontrolleHandler = { _uebMarkiere').replace(/,$/, ' };'), sandbox, { filename: 'markiere.js' });
let neuGezeichnet = 0;
sandbox.Views = { wiedervorlagen() { neuGezeichnet++; } };
const { __App: App, Workflows, WiedervorlagenHandler: WV, BulkWV } = sandbox;
let modal = null; const toasts = [];
App.db = db; App.toast = (m) => { toasts.push(String(m)); }; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.openModal = (titel, body, fuss) => { modal = { titel, body, fuss }; }; App.closeModal = () => {};
App._heuteIso = () => HEUTE;
App.migrateDB();
App.currentUser = 'Muster, Max';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };

// ── Zeilen wie aus der Abfrage der Liste (erfundene Namen) ──
const W = (id, nachname, vorname, o) => ({ id, schueler_id: o.sid || id, nachname, vorname, ausbildungsstaette: o.betrieb ?? '', b_name: '', schulklasse: o.klasse || '', klasse: o.stamm || '',
  art: o.art || 'post_an_rp', frist_datum: o.frist ?? '', status: o.status || 'offen', jahrgang: o.jg || 'S2027', kontrolltermin_id: o.termin || null, kt_datum: o.datum || '' });
const wvs = [
  W(1, 'Weiß', 'Wanda', { betrieb: 'Gärtnerei Zeder', klasse: 'G2b', frist: '2026-12-22', termin: 100, datum: '2026-11-17' }),
  W(2, 'Adler', 'Anna', { betrieb: 'Gärtnerei Ahorn', klasse: 'G2a', frist: '2026-12-01', status: 'ueberfaellig', termin: 100, datum: '2026-11-17' }),
  W(3, 'Müller', 'Max', { betrieb: 'Gärtnerei Ahorn', klasse: 'G10', frist: '2027-03-01', art: 'berichte_bis_termin_email', termin: 200, datum: '2026-12-10' }),
  W(4, 'Berg', 'Ben', { betrieb: '', frist: '', art: 'nachholung_naechste_durchsicht', termin: 200, datum: '2026-12-10', jg: 'W2027' }),
  W(5, 'Conrad', 'Clara', { betrieb: 'Baumschule Birke', klasse: 'G2a', frist: '2026-11-20', status: 'erledigt', termin: 100, datum: '2026-11-17' }),
  W(6, 'Adler', 'Anna', { sid: 2, betrieb: 'Gärtnerei Ahorn', klasse: 'G2a', frist: '', art: 'beratung_betrieb' }),
  W(7, 'Dorn', 'Dana', { betrieb: 'Baumschule Birke', stamm: 'B3', frist: '2027-01-10', art: 'berichte_bis_termin_email' }),
];
const ids = (liste) => liste.map(w => w.id).join();
const O = (gruppe, sort, ab) => ({ gruppe: gruppe || 'keine', sort: sort || 'dringlich', ab: !!ab });
App.getTerminSchule = (tid) => ({ name: tid === 100 ? 'BS Freiburg' : 'Gartenbauschule' });

console.log('══ Sortieren ══');
{
  check(ids(WV._sortiert(wvs, O())) === '2,1,7,3,6,4,5', 'Dringlichkeit (Vorgabe): überfällig, dann offen nach Frist, ohne Datum danach, erledigt am Ende; bei Gleichstand der Name');
  check(ids(WV._sortiert(wvs, O('keine', 'name'))) === '2,6,4,5,7,3,1', 'Name: Nachname, Vorname – Umlaute und ß richtig eingeordnet');
  check(ids(WV._sortiert(wvs, O('keine', 'name', true))) === '1,3,7,5,4,6,2', 'Absteigend kehrt die Reihenfolge um');
  check(ids(WV._sortiert(wvs, O('keine', 'betrieb'))) === '4,5,7,2,6,3,1', 'Betrieb, darin nach Name');
  check(ids(WV._sortiert(wvs, O('keine', 'frist'))) === '5,2,1,7,3,6,4', 'Frist: nach Datum, ohne Datum am Ende');
  check(ids(WV._sortiert(wvs, O('keine', 'status'))) === '2,6,4,7,3,1,5', 'Status: überfällig, offen, erledigt');
  check(ids(wvs) === '1,2,3,4,5,6,7', 'Die übergebene Liste bleibt unverändert');
}

console.log('══ Gruppieren ══');
{
  const g0 = WV._gruppen(wvs, O());
  check(g0.length === 1 && g0[0].label === null && ids(g0[0].zeilen) === '2,1,7,3,6,4,5', 'Ohne Gruppierung: eine Gruppe ohne Kopf');
  const gb = WV._gruppen(wvs, O('betrieb'));
  check(gb.map(g => g.label).join('|') === 'Baumschule Birke|Gärtnerei Ahorn|Gärtnerei Zeder|Ohne Betrieb' && gb.map(g => ids(g.zeilen)).join('|') === '7,5|2,3,6|1|4', 'Betrieb: alphabetisch, „Ohne Betrieb“ am Ende, darin nach Dringlichkeit');
  const gs = WV._gruppen(wvs, O('status'));
  check(gs.map(g => `${g.label}:${g.zeilen.length}`).join('|') === 'Überfällig:1|Offen:5|Erledigt:1', 'Status: Überfällig · Offen · Erledigt');
  const gf = WV._gruppen(wvs, O('faellig'));
  check(gf.map(g => `${g.label}:${ids(g.zeilen)}`).join('|') === 'Überfällig:2|In den nächsten 7 Tagen:1|In den nächsten 4 Wochen:7|Später:3|Bei der nächsten Durchsicht:4|Ohne Termin:6|Erledigt:5', 'Fälligkeit: überfällig · 7 Tage · 4 Wochen · später · nächste Durchsicht · ohne Termin · erledigt');
  const gk = WV._gruppen(wvs, O('klasse'));
  check(gk.map(g => g.label).join('|') === 'Klasse B3|Klasse G2a|Klasse G2b|Klasse G10|Ohne Klasse', 'Klasse: Klasse an der Berufsschule, sonst Stammdaten-Klasse; G2 vor G10; „Ohne Klasse“ am Ende');
  const gt = WV._gruppen(wvs, O('termin'));
  check(gt.map(g => g.label).join('|') === '10.12.2026 · Gartenbauschule|17.11.2026 · BS Freiburg|Ohne Durchsicht' && ids(gt[2].zeilen) === '7,6', 'Durchsicht: jüngster Termin zuerst, mit Schule; ohne Durchsicht am Ende');
  const ga = WV._gruppen(wvs, O('azubi', 'name'));
  check(ga.length === 6 && ga[0].label === 'Adler, Anna' && ids(ga[0].zeilen) === '2,6', 'Azubi: mehrere Wiedervorlagen einer Person stehen zusammen');
  check(WV._gruppen(wvs, O('art')).map(g => g.label).join('|') === 'Beratungsgespräch|Berichte per E-Mail|Nachholung nächste Durchsicht|Per Post ans RP' && WV._gruppen(wvs, O('jahrgang')).map(g => g.label).join('|') === 'S2027|W2027', 'Art und Jahrgang nach Bezeichnung');
  const kopf = WV._gruppenKopf(gb[1]);
  check(/<tr class="ueb-gruppe wv-gruppe" data-gruppe="gärtnerei ahorn">/.test(kopf) && /class="wv-gruppe-chk"[^>]*onchange="BulkWV\.gruppeWaehlen\(this\.dataset\.gruppe, this\.checked\)"[^>]*aria-label="[^"]*Gärtnerei Ahorn/.test(kopf) && /<span class="ueb-gruppe-zahl">3<\/span>/.test(kopf), 'Gruppenkopf: Häkchen für die Gruppe, Beschriftung, Anzahl');
}

console.log('══ Einstellung je Person ══');
{
  check(JSON.stringify(WV.ordnung()) === '{"gruppe":"keine","sort":"dringlich","ab":false}', 'Vorgabe: keine Gruppe, Dringlichkeit, aufsteigend');
  neuGezeichnet = 0;
  WV.gruppeSetzen('betrieb'); WV.sortSetzen('name');
  check(WV.ordnung().gruppe === 'betrieb' && WV.ordnung().sort === 'name' && neuGezeichnet === 2, 'Gruppe und Sortierung werden gemerkt, die Liste zeichnet neu');
  WV.sortSetzen('name', true);
  check(WV.ordnung().ab === true, 'Klick auf den aktiven Spaltenkopf kehrt die Richtung um');
  WV.sortSetzen('frist', true);
  check(WV.ordnung().sort === 'frist' && WV.ordnung().ab === false, 'Anderer Spaltenkopf: neue Sortierung, wieder aufsteigend');
  WV.richtungUmschalten();
  check(WV.ordnung().ab === true, 'Knopf „Reihenfolge umkehren“');
  WV.gruppeSetzen('quatsch'); speicher[App.uKey('wv_sort')] = 'unsinn';
  check(WV.ordnung().gruppe === 'keine' && WV.ordnung().sort === 'dringlich', 'Unbekannte Werte fallen auf die Vorgabe zurück');
  const o = O('keine', 'name', true);
  check(/class="ueb-sort aktiv"[^>]*sortSetzen\('name', true\)[^>]*aria-label="Nach Azubi sortieren, absteigend">Azubi ▼</.test(WV._sortKopf('name', 'Azubi', o)) && /class="ueb-sort"[^>]*>Betrieb</.test(WV._sortKopf('betrieb', 'Betrieb', o)), 'Spaltenkopf als Knopf mit Richtung und Beschriftung für Vorlesehilfen');
  const l = WV._leisteHtml(O('betrieb', 'name'));
  check(/id="wvSuche"[^>]*oninput="WiedervorlagenHandler\.suchen\(this\.value\)"[^>]*aria-label=/.test(l) && /id="wvGruppe"[\s\S]*<option value="betrieb" selected>Betrieb<\/option>/.test(l) && /id="wvSort"[\s\S]*<option value="name" selected>Name<\/option>/.test(l) && /id="wvSucheStand" role="status"/.test(l), 'Leiste: Suchfeld, Gruppieren, Sortieren, Trefferzahl');
  WV.gruppeSetzen('keine'); WV.sortSetzen('dringlich'); if (WV.ordnung().ab) WV.richtungUmschalten();
}

console.log('══ Namensfilter ══');
{
  const span = (roh) => ({ dataset: { roh }, innerHTML: roh });
  const zeile = (w, g) => { const teile = { '.wv-sn': span(w.nachname), '.wv-sv': span(w.vorname), '.wv-sb': span(w.ausbildungsstaette), '.wv-soeben': { hidden: true }, '.chk-wv': { checked: false } };
    return { dataset: { id: String(w.id), status: w.status, versand: '0', gruppe: g }, style: {}, _t: teile, querySelector(sel) { return this._t[sel] || null; } }; };
  const kopf = (g) => ({ dataset: { gruppe: g }, style: {}, _z: { textContent: '' }, querySelector(sel) { return sel === '.ueb-gruppe-zahl' ? this._z : null; } });
  const gb = WV._gruppen(wvs, O('betrieb'));
  const rows = []; const koepfe = {};
  gb.forEach(g => { koepfe[g.label] = kopf(g.key); rows.push(koepfe[g.label]); g.zeilen.forEach(w => rows.push(zeile(w, g.key))); });
  const stand = { textContent: '', innerHTML: '', classList: { _l: false, toggle(k, an) { this._l = an; }, remove() { this._l = false; } } };
  const filterFeld = { value: 'unerledigt' };
  sandbox.document.querySelectorAll = (sel) => sel === '#wvTableBody tr' ? rows : [];
  sandbox.document.getElementById = (id) => id === 'wvSucheStand' ? stand : id === 'wvFilter' ? filterFeld : null;
  wvs.forEach(w => { WV._suchHeu[w.id] = WV._suchHeuVon(w); });
  const sicht = () => rows.filter(r => r.dataset.id != null && r.style.display !== 'none').map(r => r.dataset.id).join();
  WV._soeben.clear(); WV._suchText = '';
  WV.filter('unerledigt');
  check(sicht() === '7,2,3,6,1,4' && koepfe['Baumschule Birke']._z.textContent === '1' && koepfe['Gärtnerei Ahorn']._z.textContent === '3' && stand.textContent === '', 'Ohne Suche: Statusfilter wie bisher, Gruppenkopf zählt die angezeigten Zeilen');
  WV.suchen('weiss');
  check(sicht() === '1' && /<mark class="ueb-mark">Weiß<\/mark>/.test(rows.find(r => r.dataset.id === '1')._t['.wv-sn'].innerHTML) && stand.textContent === '1 von 6', '„weiss“ findet „Weiß“, markiert den Treffer, zeigt „1 von 6“');
  check(koepfe['Gärtnerei Zeder'].style.display === '' && koepfe['Gärtnerei Ahorn'].style.display === 'none' && koepfe['Baumschule Birke'].style.display === 'none', 'Gruppen ohne Treffer verschwinden samt Kopf');
  WV.suchen('ahorn muller');
  check(sicht() === '3', 'Mehrere Wörter in beliebiger Reihenfolge, Betrieb und Name zusammen, „muller“ findet „Müller“');
  WV.suchen('g2a');
  check(sicht() === '2,6', 'Auch die Klasse wird gefunden');
  rows.find(r => r.dataset.id === '2')._t['.chk-wv'].checked = true; rows.find(r => r.dataset.id === '6')._t['.chk-wv'].checked = true;
  rows.find(r => r.dataset.id === '3')._t['.chk-wv'].checked = true;
  WV.suchen('g10');
  check(sicht() === '3' && rows.find(r => r.dataset.id === '2')._t['.chk-wv'].checked === false && rows.find(r => r.dataset.id === '6')._t['.chk-wv'].checked === false && rows.find(r => r.dataset.id === '3')._t['.chk-wv'].checked === true, 'Ausgeblendete Zeilen verlieren ihr Häkchen – Sammelaktionen treffen nur Angezeigtes');
  WV.suchen('post');
  check(sicht() === '', 'Die Art gehört nicht zum Namensfilter (dafür gibt es Gruppieren und Sortieren)');
  WV.suchen('conrad');
  check(sicht() === '' && stand.classList._l === true && /Kein Treffer/.test(stand.innerHTML) && /WiedervorlagenHandler\.inAllenSuchen\(\)/.test(stand.innerHTML), 'Kein Treffer im Status „Unerledigt“: Hinweis mit „in allen suchen“');
  WV.inAllenSuchen();
  check(filterFeld.value === 'all' && sicht() === '5' && stand.textContent === '1 von 7', '„in allen suchen“ stellt auf „Alle anzeigen“ – die erledigte Wiedervorlage erscheint');
  WV.sucheLeeren();
  check(WV._suchText === '' && sicht() === '7,5,2,3,6,1,4' && rows.find(r => r.dataset.id === '5')._t['.wv-sn'].innerHTML === 'Conrad' && stand.textContent === '', 'Suche geleert: alles wieder da, Markierungen weg');
  let geoeffnet = null; const dAlt = WV.details; WV.details = (id) => { geoeffnet = id; };
  sandbox.document.querySelectorAll = (sel) => sel === '#wvTableBody tr' ? rows : sel === '#wvTableBody tr[data-id]' ? rows.filter(r => r.dataset.id != null) : [];
  WV.suchen('weiss'); WV.suchTaste({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  check(geoeffnet === 1, 'Enter öffnet den einzigen Treffer');
  let blur = 0; const ev = { key: 'Escape', preventDefault() {}, stopPropagation() {}, target: { blur() { blur++; } } };
  WV.suchTaste(ev); const leer = WV._suchText === ''; WV.suchTaste(ev);
  check(leer && blur === 1, 'Esc leert, ein zweites Esc verlässt das Feld');
  WV.details = dAlt;
  sandbox.document.querySelectorAll = () => []; sandbox.document.getElementById = () => null;
}

console.log('══ Sammelaktionen ══');
{
  // Auswahl über Zeilen-Attrappen
  const mk = (id, g, an, sichtbar = true) => ({ dataset: { id: String(id), gruppe: g }, style: { display: sichtbar ? '' : 'none' }, _c: { checked: an, value: String(id) }, querySelector() { return this._c; }, classList: { _an: false, toggle(k, v) { this._an = v; } } });
  const rows = [mk(1, 'a', false), mk(2, 'a', false), mk(3, 'b', false), mk(4, 'b', false, false), mk(5, 'b', false)];
  const alle = { checked: false, indeterminate: false }, bar = { style: {} }, zahl = { textContent: '' };
  const gk = [{ dataset: { gruppe: 'a' }, checked: false, indeterminate: false }, { dataset: { gruppe: 'b' }, checked: false, indeterminate: false }];
  sandbox.document.querySelectorAll = (sel) => sel === '#wvTableBody tr[data-id]' ? rows : sel === '.chk-wv:checked' ? rows.filter(r => r._c.checked).map(r => r._c) : sel === '.chk-wv' ? rows.map(r => r._c) : sel === '.wv-gruppe-chk' ? gk : [];
  sandbox.document.getElementById = (id) => ({ chkAllWV: alle, bulkBarWV: bar, bulkCountWV: zahl }[id] || null);
  BulkWV.gruppeWaehlen('b', true);
  check(BulkWV.getSelected().join() === '3,5' && gk[1].checked && !gk[0].checked && alle.indeterminate && bar.style.display === 'flex' && zahl.textContent === 2, 'Häkchen am Gruppenkopf wählt die angezeigten Zeilen der Gruppe (die ausgeblendete nicht)');
  check(rows[2].classList._an === true && rows[0].classList._an === false, 'Gewählte Zeilen sind markiert');
  BulkWV.toggleAll(true);
  check(BulkWV.getSelected().join() === '1,2,3,5' && alle.checked && !alle.indeterminate, 'Kopf-Häkchen wählt alle angezeigten');
  BulkWV.deselectAll();
  check(BulkWV.getSelected().length === 0 && bar.style.display === 'none', 'Auswahl aufheben');
  rows[0]._c.checked = true; BulkWV.klick({ shiftKey: false }, rows[0]._c);
  rows[4]._c.checked = true; BulkWV.klick({ shiftKey: true }, rows[4]._c); BulkWV.updateBar();
  check(BulkWV.getSelected().join() === '1,2,3,5', 'Umschalt+Klick wählt den Bereich der angezeigten Zeilen');
  sandbox.document.querySelectorAll = () => []; sandbox.document.getElementById = () => null;

  // Frist ändern / entfernen – erledigte bleiben unverändert
  db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg')");
  db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Ahorn','B-1','ahorn@example.org'),(11,'Baumschule Birke','B-2','birke@example.org')");
  db.run("INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')");
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,betrieb_id,zustaendiges_amt) VALUES (1,'Adler','Anna',1,10,'93'),(2,'Berg','Ben',1,10,'93'),(3,'Conrad','Clara',1,11,'93'),(4,'Dorn','Dana',1,11,'93')`);
  db.run(`INSERT INTO wiedervorlagen (id,schueler_id,art,frist_datum,status,erledigt_datum) VALUES (801,1,'post_an_rp','2026-12-01','ueberfaellig',''),(802,2,'post_an_rp','2026-12-28','offen',''),(803,3,'post_an_rp','2026-12-05','erledigt','2026-12-06'),(804,4,'post_an_rp','2026-12-30','offen','')`);
  const wv = (id) => App.query('SELECT frist_datum, status FROM wiedervorlagen WHERE id=?', [id])[0];
  const wahl = (liste) => { BulkWV.getSelected = () => liste; };
  const feld = { mBulkWVFrist: { value: '2027-01-15' } };
  sandbox.document.getElementById = (id) => feld[id] || null;
  wahl([801, 803]); modal = null; BulkWV.extendFrist();
  check(/Frist ändern/.test(modal.titel) && /BulkWV\.doExtendFrist\(true\)"[^>]*>Frist entfernen</.test(modal.fuss), 'Dialog „Frist ändern“ mit „Frist entfernen“');
  toasts.length = 0; BulkWV.doExtendFrist();
  check(wv(801).frist_datum === '2027-01-15' && wv(801).status === 'offen' && wv(803).status === 'erledigt' && wv(803).frist_datum === '2026-12-05' && toasts.some(t => /Frist gesetzt für 1 Wiedervorlage · 1 erledigte unverändert/.test(t)), 'Neue Frist: überfällige wird offen, die erledigte bleibt erledigt');
  wahl([802]); BulkWV.doExtendFrist(true);
  check(wv(802).frist_datum === '' && wv(802).status === 'offen' && App.wvFristArt({ art: 'post_an_rp', frist_datum: '' }) === 'ohne', '„Frist entfernen“: ohne Termin, bleibt offen');
  feld.mBulkWVFrist.value = '2026-12-01'; wahl([804]); BulkWV.doExtendFrist();
  check(wv(804).status === 'ueberfaellig', 'Eine Frist in der Vergangenheit steht sofort auf „Überfällig“');
  sandbox.document.getElementById = () => null;

  // Sammel-Erinnerung nur für die Auswahl
  const alleG = Workflows._sammelGruppen(false);
  const nur = Workflows._sammelGruppen(false, [801]);
  check(alleG.length === 2 && alleG.reduce((n, g) => n + g.wvs.length, 0) === 3 && nur.length === 1 && nur[0].name === 'Gärtnerei Ahorn' && nur[0].wvs.length === 1 && nur[0].wvs[0].id === 801, 'Sammel-Erinnerung: mit Auswahl nur deren Wiedervorlagen (der zweite Azubi desselben Betriebs fehlt)');
  modal = null; wahl([801, 803]); BulkWV.erinnerungSelected();
  check(modal && /Sammel-Erinnerung je Betrieb \(1\) – Auswahl/.test(modal.titel) && Workflows._sammelIds.join() === '801,803' && /Workflows\.sammelErinnerung\(this\.checked, Workflows\._sammelIds\)/.test(modal.body), 'Knopf „Erinnerung an Betriebe“: nur die offenen der Auswahl, „nur überfällige“ behält die Auswahl');
  modal = null; toasts.length = 0; wahl([803]); BulkWV.erinnerungSelected();
  check(modal === null && toasts.some(t => /In der Auswahl ist keine offene Wiedervorlage/.test(t)), 'Nur erledigte gewählt: Meldung');
  modal = null; Workflows.sammelErinnerung(false);
  check(modal && /Sammel-Erinnerung je Betrieb \(2\)$/.test(modal.titel) && Workflows._sammelIds === null, 'Ohne Auswahl wie bisher: alle offenen');
}

console.log('══ Verdrahtung ══');
{
  const V = read('src/js/modules/views.js'), K = read('src/js/modules/keyboard-shortcuts.js'), C = read('src/css/styles.css');
  check(/<table class="data-table wv-tabelle" data-export="wiedervorlagen" data-sort-eigen="1">/.test(V) && /\$\{wvs\.length \? WiedervorlagenHandler\._leisteHtml\(ordnung\) : ''\}/.test(V), 'Liste: eigene Sortierung, Leiste über der Tabelle');
  check(/gruppen\.map\(g => \(g\.label == null \? '' : WiedervorlagenHandler\._gruppenKopf\(g\)\) \+ g\.zeilen\.map\(w => `<tr data-id="\$\{w\.id\}" data-status="\$\{w\.status\}" data-versand="[^"]*" data-wh="[^"]*" data-gruppe="\$\{esc\(g\.key\)\}">/.test(V), 'Zeilen stehen gruppiert im Tabellenkörper');
  check(/class="wv-sn" data-roh="\$\{esc\(w\.nachname\)\}"/.test(V) && /class="wv-sv" data-roh=/.test(V) && /class="wv-sb" data-roh=/.test(V), 'Name und Betrieb als Spannen für die Markierung');
  check(/class="chk-wv" value="\$\{w\.id\}" onclick="BulkWV\.klick\(event, this\)" onchange="BulkWV\.updateBar\(\)" aria-label=/.test(V), 'Häkchen je Zeile mit Umschalt+Klick und Beschriftung');
  check(/<div id="bulkBarWV" class="sammel-leiste" style="display:none">/.test(V) && /BulkWV\.erinnerungSelected\(\)/.test(V) && /BulkWV\.extendFrist\(\)"[^>]*>Frist ändern</.test(V) && V.indexOf('id="bulkBarWV"') > V.indexOf('<tbody id="wvTableBody">'), 'Sammelleiste unter der Tabelle im Aussehen der Übersicht, mit „Erinnerung an Betriebe“ und „Frist ändern“');
  check(/WiedervorlagenHandler\._suchText = '';/.test(V) && /const auswahlVorher = WiedervorlagenHandler\._auswahlMerken \|\| null;/.test(V) && /sucheFokus/.test(V), 'Beim Betreten ist die Suche leer; nach Gruppieren/Sortieren bleiben Häkchen und Fokus');
  check(/document\.getElementById\('wvSuche'\)\]\.find\(el => el && el\.offsetParent !== null\)/.test(K), 'Taste „/“ springt ins Suchfeld der Wiedervorlagen');
  check(/\.wv-tabelle tr\.wv-gewaehlt > td:first-child \{[^}]*var\(--clr-forest\)/.test(C) && /\.sammel-leiste \.wv-sl-loeschen \{ color: var\(--clr-red\); \}/.test(C), 'Stile ohne feste Farben');
  check(/kt\.geplant_datum AS kt_datum/.test(V) && /k\.klassenbezeichnung AS klasse/.test(V) && /s\.schulklasse/.test(V), 'Abfrage liefert Termin, Klasse und Klasse an der Berufsschule');
}

console.log(`\n═══ ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
