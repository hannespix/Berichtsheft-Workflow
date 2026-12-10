// ═══════════════════════════════════════════════════════════════════
//  Feiertage Baden-Württemberg im Kern (BwFeiertage):
//  gesetzliche Feiertage aus dem Osterdatum, zusätzliche arbeitsfreie
//  Tage aus den Einstellungen, Arbeitstage Mo–Fr ohne Feiertage
//  (Fehlzeiten-Quote), Feiertage je Woche des KW-Rasters, Hinweis bei
//  mehr Fehltagen als Arbeitstagen, Berichtsheft-PDF, Verdrahtung
//  Ausführen:  node tests/feiertage-test.mjs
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
const toasts = [];
const el = () => ({ value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {}, querySelector: () => null, querySelectorAll: () => [] });
const sandbox = {
  console: { log() {}, warn() {}, error() {} }, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} }, UndoManager: { push() {}, clear() {} },
  confirm: () => true, esc: (x) => String(x ?? ''), todayStr: () => '2026-12-07', formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '', getKW: () => 50,
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App; globalThis.__FT = BwFeiertage;', sandbox, { filename: 'app-core.js' });
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'], ['src/js/modules/kontrolle.js', 'KontrolleHandler'], ['src/js/modules/kw-nav.js', 'KWNav'], ['src/js/modules/heft-pdf.js', 'HeftPdf']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const { __App: App, __FT: FT, KWNav, HeftPdf: HP } = sandbox;
App.db = db; App.demoMode = true; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.toast = (text, art) => { toasts.push({ text: String(text), art }); };
App.migrateDB();

db.run("INSERT OR IGNORE INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (901,'TGL','GaLaBau Test','Gärtner')");
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'Schule A','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2028','Sommer',2028,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G1a')");
db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,fachrichtung_id,klasse_id,jahrgang_id,ausbildungsbeginn,ausbildungsende,regulaer_dauer_monate) VALUES (1,'Muster','Mia',1,901,1,1,'2025-09-01','2028-08-31',36)");
db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,fachrichtung_id,klasse_id,jahrgang_id,regulaer_dauer_monate) VALUES (2,'Ohne','Beginn',1,901,1,1,36)");
const iso = (d) => FT._iso(d);

console.log('\n══ Gesetzliche Feiertage ══');
{
  const ostern = { 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16', 2030: '2030-04-21', 2038: '2038-04-25' };
  check(Object.entries(ostern).every(([j, d]) => iso(FT.ostern(+j)) === d), 'Ostersonntag 2024–2038 (früh, spät und der späteste mögliche Termin 25.4.)');
  const g = FT.gesetzlich(2026);
  check(Object.keys(g).length === 12, 'Zwölf gesetzliche Feiertage in Baden-Württemberg');
  check(g['2026-01-01'] === 'Neujahr' && g['2026-01-06'] === 'Heilige Drei Könige' && g['2026-04-03'] === 'Karfreitag' && g['2026-04-06'] === 'Ostermontag' && g['2026-05-01'] === 'Tag der Arbeit'
    && g['2026-05-14'] === 'Christi Himmelfahrt' && g['2026-05-25'] === 'Pfingstmontag' && g['2026-06-04'] === 'Fronleichnam' && g['2026-10-03'] === 'Tag der Deutschen Einheit'
    && g['2026-11-01'] === 'Allerheiligen' && g['2026-12-25'] === '1. Weihnachtstag' && g['2026-12-26'] === '2. Weihnachtstag', 'Alle zwölf mit Datum 2026');
  check(!g['2026-10-31'] && !g['2026-12-24'] && !g['2026-12-31'] && !g['2026-08-15'] && !g['2026-11-18'], 'Kein Reformationstag, Heiligabend, Silvester, Mariä Himmelfahrt, Buß- und Bettag');
  check(FT.am('2026-04-03') === 'Karfreitag' && FT.am(new Date(2026, 3, 3, 23, 30)) === 'Karfreitag' && FT.am('2026-04-02') === '' && FT.am('') === '' && FT.am(null) === '', 'Feiertag an einem Datum (Text oder Date), sonst leer');
  const w = FT.inWoche('2026-03-30');
  check(w.length === 1 && w[0].datum === '2026-04-03' && w[0].tag === 4 && w[0].name === 'Karfreitag', 'Karwoche 2026: Freitag ist Feiertag');
  check(FT.inWoche('2026-12-21').map(x => x.tag).join() === '4' && FT.inWoche('2026-05-11').map(x => x.name).join() === 'Christi Himmelfahrt', 'Weihnachten 2026: nur der 25. fällt auf Mo–Fr (der 26. ist Samstag)');
  check(FT.inWoche('2026-09-28').length === 0, 'Tag der Deutschen Einheit 2026 ist ein Samstag – die Woche hat fünf Arbeitstage');
  check(FT.inWoche('2025-12-22').length === 2 && FT.inWoche('2026-11-16').length === 0, 'Weihnachtswoche 2025 mit zwei Feiertagen; normale Woche ohne');
  const l = FT.liste(2026);
  check(l.length === 12 && l[0].datum === '2026-01-01' && l[11].datum === '2026-12-26' && l.every(x => x.gesetzlich) && l.find(x => x.datum === '2026-10-03').wochentag === 6, 'Liste eines Jahres nach Datum, mit Wochentag');
}

console.log('\n══ Zusätzliche arbeitsfreie Tage ══');
{
  const z = FT.zusatzLesen('24.12. Heiligabend\n31.12.\n15.05.2026 Brückentag\n2027-05-07: Brückentag nach Himmelfahrt\nUnsinn\n31.02. gibt es nicht\n\n');
  check(z.length === 4 && z[0].jahr === null && z[0].name === 'Heiligabend' && z[1].name === 'arbeitsfrei' && z[2].jahr === 2026 && z[3].jahr === 2027 && z[3].tag === 7, 'Zeilen: jedes Jahr, ohne Name, mit Jahr, ISO-Schreibweise');
  check(z.fehler.length === 2 && z.fehler[0] === 'Unsinn', 'Unlesbare Zeilen und unmögliche Tage werden gemeldet');
  FT.zusatzSetzen('24.12. Heiligabend\n15.05.2026 Brückentag\n25.12. Betriebsruhe');
  check(FT.am('2026-12-24') === 'Heiligabend' && FT.am('2027-12-24') === 'Heiligabend' && FT.am('2026-05-15') === 'Brückentag' && FT.am('2027-05-15') === '', 'Tag ohne Jahr gilt jedes Jahr, Tag mit Jahr nur dort');
  check(FT.am('2026-12-25') === '1. Weihnachtstag' && FT.liste(2026).filter(x => !x.gesetzlich).length === 2, 'Gesetzlicher Feiertag behält seinen Namen; Zusatztage sind als solche erkennbar');
  check(FT.inWoche('2026-12-21').length === 2 && FT.inWoche('2026-05-11').length === 2, 'Zusatztage zählen in der Woche mit');
  FT.zusatzSetzen('');
  check(FT.am('2026-12-24') === '' && FT.inWoche('2026-12-21').length === 1, 'Leere Liste: nur die gesetzlichen');
}

console.log('\n══ Arbeitstage und Fehlzeiten ══');
{
  check(App.kwFeiertage(14, 2025).map(f => f.name).join() === 'Karfreitag' && App.kwFeiertage(15, 2025)[0].tag === 0 && App.kwFeiertage(47, 2026).length === 0, 'Feiertage einer Rasterwoche (KW 14 im Schuljahr 2025/26 = Karwoche 2026)');
  check(App.kwFeiertage(52, 2025).length === 2 && App.kwFeiertage(1, 2025).map(f => f.name).join() === 'Neujahr' && App.kwFeiertage(0, 2025).length === 0 && App.kwFeiertage(14, null).length === 0, 'Jahreswechsel: KW 52 und KW 1; ohne Schuljahr keine Angabe');
  check(App.feiertageText(App.kwFeiertage(52, 2025)) === 'Do 25.12. 1. Weihnachtstag, Fr 26.12. 2. Weihnachtstag', 'Kurztext für Tooltips');
  const w = App.wocheArbeitstage(1, 1, 14);
  check(w.tage === 4 && w.feiertage[0].name === 'Karfreitag' && App.wocheArbeitstage(1, 1, 47).tage === 5 && App.wocheArbeitstage(1, 1, 52).tage === 3, 'Arbeitstage einer Woche des Azubis: 4 in der Karwoche, 3 an Weihnachten 2025');
  // Drei Jahre ab 1.9.2025: 157 Wochen (2026 hat eine KW 53), darin 27 Feiertage auf Montag bis Freitag
  const info = App.arbeitstageInfo(1, new Date(2026, 11, 7));
  check(info.gesamt.wochen === 157 && info.gesamt.feiertage === 27 && info.gesamt.tage === 758, `Ganze Ausbildung: 157 Wochen, 27 Feiertage, 758 Arbeitstage (${JSON.stringify(info.gesamt)})`);
  check(App.calcArbeitstage('2025-09-01', '2028-08-31', 1) === 758, 'calcArbeitstage rechnet genau (vorher Schätzung 11 Feiertage je Jahr = 747)');
  // Bis 7.12.2026 (KW 50): 66 Wochen; Feiertage Mo–Fr: 3.10., 25./26.12.2025, 1.1., 6.1., 3.4., 6.4., 1.5., 14.5., 25.5., 4.6.2026 = 11
  const bisher = App.calcArbeitstageBisher(1, new Date(2026, 11, 7));
  check(info.bisher.wochen === 66 && info.bisher.feiertage === 11 && bisher === 66 * 5 - 11, `Bisherige Ausbildungszeit am 7.12.2026: 66 Wochen, 11 Feiertage, 319 Arbeitstage (${bisher})`);
  db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (1,1,40,'H',5,1),(1,1,41,'H',5,1),(1,2,40,'H',5,1)");
  const fz = App.fehlzeitenStand({ id: 1, ausbildungsbeginn: '2025-09-01', ausbildungsende: '2028-08-31' }, new Date(2026, 11, 7));
  check(fz.gesamt === 15 && fz.arbeitstageBisher === 319 && fz.feiertageBisher === 11 && Math.abs(fz.prozentBisher - 15 / 319 * 100) < 1e-9, 'Fehlzeiten-Quote bezieht sich auf die Arbeitstage ohne Feiertage');
  // Ohne Ausbildungsbeginn: Wochen ohne Datum → Mittelwert wie früher
  check(App.calcArbeitstage(null, null, 2) === 156 * 5 - 33, 'Azubi ohne Ausbildungsbeginn: Mittelwert 11 Feiertage je Jahr wie bisher');
  // Zusatztage aus den Einstellungen
  const r = App.feiertageZusatzSetzen('24.12. Heiligabend\nQuatsch');
  check(r.anzahl === 1 && r.fehler.join() === 'Quatsch' && App.feiertageZusatzRoh() === '24.12. Heiligabend', 'Einstellung speichert die lesbaren Zeilen und meldet die anderen');
  // 24.12.: 2025 Mi, 2026 Do, 2027 Fr → drei Arbeitstage weniger
  check(App.calcArbeitstage('2025-09-01', '2028-08-31', 1) === 755 && App.feiertagAm('2026-12-24') === 'Heiligabend' && App.feiertageImJahr(2026).length === 13, 'Zusatztag wirkt sofort: drei Arbeitstage weniger, Liste des Jahres mit 13 Tagen');
  App.feiertageZusatzSetzen('');
  check(App.calcArbeitstage('2025-09-01', '2028-08-31', 1) === 758 && App.scalar("SELECT COUNT(*) FROM einstellungen WHERE schluessel='feiertage_zusatz'") === 0, 'Leer gespeichert: Einstellung entfernt, wieder 758');
  // Andere Datenbank geöffnet → Einstellung wird neu gelesen
  db.run("INSERT INTO einstellungen (schluessel,wert) VALUES ('feiertage_zusatz','31.12. Silvester')");
  App._ftDb = null;
  check(App.feiertagAm('2026-12-31') === 'Silvester', 'Einstellung wird je geöffneter Datenbank gelesen');
  db.run("DELETE FROM einstellungen WHERE schluessel='feiertage_zusatz'"); App._ftDb = null; App._rasterCache = null;
}

console.log('\n══ KW-Raster: Hinweis bei zu vielen Fehltagen ══');
{
  const zelle = (aj, kw) => ({ dataset: { sid: '1', aj: String(aj), kw: String(kw) } });
  toasts.length = 0;
  const t = KWNav.feiertagHinweis([zelle(1, 14)], 5);
  check(/5 Fehltage eingetragen/.test(t) && /KW 14: 4 Arbeitstage \(Fr 03\.04\. Karfreitag\)/.test(t) && toasts.length === 1 && toasts[0].art === 'warning', 'Fünf Fehltage in der Karwoche: Hinweis mit Arbeitstagen und Feiertag');
  toasts.length = 0;
  check(KWNav.feiertagHinweis([zelle(1, 14)], 4) === '' && KWNav.feiertagHinweis([zelle(1, 47)], 5) === '' && KWNav.feiertagHinweis([zelle(1, 14)], 0) === '' && toasts.length === 0, 'Vier Fehltage in der Karwoche, fünf in einer normalen Woche, null: kein Hinweis');
  const m = KWNav.feiertagHinweis([zelle(1, 14), zelle(1, 15), zelle(1, 16), zelle(1, 52)], 4);
  check(/KW 52: 3 Arbeitstage/.test(m) && !/KW 14/.test(m) && !/KW 16/.test(m), 'Mehrfachauswahl: nur die Wochen, in denen es nicht aufgeht');
  const K = read('src/js/modules/kontrolle.js'), N = read('src/js/modules/kw-nav.js');
  check(/const ft = z\.sy \? App\.kwFeiertage\(kw, z\.sy\) : \[\];/.test(K) && /class="kw-ft"/.test(K) && /data-at="\$\{5 - ft\.length\}"/.test(K) && /Arbeitstage\)` : '';/.test(K), 'Rasterzelle: Feiertage im Tooltip, Marke und Zahl der Arbeitstage');
  check(/Arbeitstage, ohne \$\{fz\.feiertageBisher\} Feiertage/.test(K), 'Fehlzeiten-Zeile nennt die abgezogenen Feiertage');
  check(/this\.feiertagHinweis\(ziele\.length > 1 \? ziele : \[cell\], val\)/.test(N) && /this\.feiertagHinweis\(targets\.length > 1 \? targets : \[cell\], val\)/.test(N) && /Diese Woche hat \$\{w\.tage\} Arbeitstage/.test(N), 'Hinweis bei Eingabe über H, über die Zifferntasten und im Eingabefeld');
}

console.log('\n══ Berichtsheft-PDF ══');
{
  check(/feiertage\(jahr\) \{ return BwFeiertage\.feiertage\(jahr\); \}/.test(read('src/js/modules/heft-pdf.js')) && !/_ostern\(/.test(read('src/js/modules/heft-pdf.js')), 'PDF-Prüfung nutzt den gemeinsamen Baustein (keine zweite Osterrechnung)');
  const tag = (text) => ({ text, wetter: text && text !== 'Krank' ? { ns: '0', hoch: '5', tief: '1', text: 'Sonne' } : {} });
  const heft = (montag, tage) => ({ format: 'augala', wochen: [{ seite: 1, kw: HP._isoKW(HP._ausIso(montag)).kw, von: HP._ausIso(montag), bis: HP._plus(HP._ausIso(montag), 6), tage: tage.map(tag), wochenende: '' }] });
  const rahmen = { beginn: '2025-09-01', ende: '2028-08-31', stichtag: '2027-01-15' };
  let w = HP.pruefen(heft('2026-03-30', ['Baustelle', 'Baustelle', 'Baustelle', 'Krank', 'Krank']), rahmen).wochen[0];
  check(w.fehltage === 1 && w.tage[4].feiertag === 'Karfreitag', '„Krank“ am Karfreitag ist kein Fehltag – nur der Donnerstag zählt');
  w = HP.pruefen(heft('2026-12-21', ['Baustelle', 'Baustelle', 'Baustelle', '', '']), rahmen).wochen[0];
  check(w.codes.join() === 'E' && /Do/.test(w.gruende.E), 'Ohne Zusatztag: leerer 24.12. (Donnerstag) ist ein fehlender Bericht');
  App.feiertageZusatzSetzen('24.12. Heiligabend');
  w = HP.pruefen(heft('2026-12-21', ['Baustelle', 'Baustelle', 'Baustelle', '', '']), rahmen).wochen[0];
  check(w.codes.length === 0 && w.tage[3].art === 'feiertag' && w.tage[3].feiertag === 'Heiligabend', 'Mit Zusatztag „24.12.“ wird an Heiligabend kein Bericht erwartet');
  App.feiertageZusatzSetzen('');
}

console.log('\n══ Verdrahtung ══');
{
  const V = read('src/js/modules/views.js'), P = read('src/js/modules/planung.js'), css = read('src/css/styles.css');
  check(/\/\/ ── BwFeiertage:anfang ──/.test(APP_SRC) && /\/\/ ── BwFeiertage:ende ──/.test(APP_SRC) && APP_SRC.indexOf('// ── BwFeiertage:anfang ──') < APP_SRC.indexOf('const App = {'), 'Baustein steht vor dem Kern und ist für Tests markiert');
  check(/feiertage: \(\(\) => \{/.test(V) && /\$\{t\.lfk\}\$\{t\.feiertage\}\$\{t\.ferien\}/.test(V) && /id="setFeiertageZusatz"/.test(V) && /saveFeiertage\(\) \{/.test(V), 'Einstellungen → Regeln: Karte „Feiertage Baden-Württemberg“ mit Liste und Zusatztagen');
  check(/const feier = App\.feiertagAm\(dt\);/.test(V) && /Rote, fette Zahl = Feiertag/.test(V), 'Jahreskalender markiert Feiertage');
  check(/Feiertag: \$\{feier\}/.test(P), 'Termin-Dialog nennt einen Feiertag am gewählten Datum');
  check(/\.kw-cell \.kw-ft \{/.test(css) && /\.ft-liste \{/.test(css), 'Stile für Marke und Liste');
  check(/Feiertage \(Baden-Württemberg\)/.test(V) && /help-untertitel">Feiertage/.test(V), 'Hilfe erklärt die Feiertage');
  check(!/Math\.round\(years \* 11\);\s*return Math\.max\(1, totalActiveKWs/.test(APP_SRC), 'Die alte Schätzung ist aus der Rechnung je Azubi verschwunden');
}

console.log(`\n${ok} bestanden, ${fehler} fehlgeschlagen`);
process.exit(fehler ? 1 : 0);
