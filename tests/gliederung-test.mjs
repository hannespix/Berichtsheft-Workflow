// ═══════════════════════════════════════════════════════════════════
//  E-Mail an die Betriebe: Azubis getrennt nach Klasse oder Fachrichtung
//  (Auswahl vor dem Export) oder alle zusammen alphabetisch wie bisher –
//  Gruppen und Reihenfolge, Textfassung, HTML-Tabellen, Reihenfolge der
//  Bögen im Entwurf, Option je Person, Verdrahtung
//  Ausführen:  node tests/gliederung-test.mjs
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
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
const { __App: App, Workflows } = sandbox;
App.db = db; App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {}; App.openModal = () => {}; App.closeModal = () => {};
App.migrateDB();
App.currentUser = 'Muster, Max';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };

// ── Testbestand: ein Betrieb mit fünf Azubis aus drei Klassen und zwei Fachrichtungen, ein Betrieb mit einer Klasse ──
db.run("INSERT OR IGNORE INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (901,'TGL','Garten- und Landschaftsbau','Gärtner'),(902,'TZP','Zierpflanzenbau','Gärtner')");
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'Stamm 1'),(2,1,1,'Z1')");
db.run("INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Viele','B-1','viele@example.org'),(11,'Gärtnerei Eine Klasse','B-2','eine@example.org')");
db.run("INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')");
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,fachrichtung_id,schulklasse,ausbildungsbeginn,ausbildungsende,zustaendiges_amt) VALUES
  (1,'Adler','Anna',1,1,1,10,901,'G2b','2025-09-01','2028-08-31','93'),
  (2,'Berg','Ben',1,1,1,10,901,'G2a','2025-09-01','2028-08-31','93'),
  (3,'Conrad','Clara',1,1,1,10,902,'G2a','2025-09-01','2028-08-31','93'),
  (4,'Dorn','Dora',1,2,1,10,902,'','2025-09-01','2028-08-31','93'),
  (5,'Ernst','Emil',1,NULL,1,10,NULL,'','2025-09-01','2028-08-31','93'),
  (6,'Fuchs','Finn',1,1,1,11,901,'G2a','2025-09-01','2028-08-31','93'),
  (7,'Graf','Gina',1,1,1,11,902,'G2a','2025-09-01','2028-08-31','93')`);
db.run("INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (100,1,'2026-11-17','Muster, Max','durchgefuehrt','schulkontrolle'),(200,1,'2027-01-12','Muster, Max','geplant','schulkontrolle')");
db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,1),(100,2),(100,3),(100,4),(100,5),(100,6),(100,7),(200,1),(200,2),(200,3),(200,4),(200,5)");
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES
  (501,100,1,'in_ordnung',1),(502,100,2,'nachholung_naechste_durchsicht',1),(503,100,3,'in_ordnung',1),(504,100,4,'nachholung_naechste_durchsicht',1),(505,100,5,'in_ordnung',1),(506,100,6,'in_ordnung',1),(507,100,7,'in_ordnung',1)`);
db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (2,1,40,'F',0,1),(4,1,41,'E',0,1)");
db.run("INSERT INTO einstellungen (schluessel,wert) VALUES ('rp_email','berichtsheft@rpf.bwl.de')");
try { App.invalidateTerminCache(); } catch (e) {}
sandbox.PDFExport = { bogenBytes: (tid, sid) => ({ name: `BH-Durchsicht_${sid}.pdf`, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, sid & 255]) }) };
const b64dec = (s) => Buffer.from(s.replace(/\s/g, ''), 'base64').toString('utf8');
const teil = (eml, typ) => { const m = eml.match(new RegExp(`Content-Type: text/${typ}; charset="utf-8"\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+/=\\r\\n]+?)(?:\\r\\n\\r\\n|\\r\\n--|$)`)); return m ? b64dec(m[1]) : ''; };
const namen = (gr) => gr.map(g => g.label + ': ' + g.azubis.map(a => a.nachname).join(', ')).join(' | ');

console.log('══ Gruppen und Reihenfolge ══');
Workflows.emailBetriebIndividuell(100);
const d = Workflows._individualData;
const iViele = d.betriebe.findIndex(b => b.betriebId === 10), iEine = d.betriebe.findIndex(b => b.betriebId === 11);
const viele = d.betriebe[iViele].azubis, eine = d.betriebe[iEine].azubis;
{
  check(d.isDone && viele.length === 5 && eine.length === 2 && d.opts.gliederung === 'keine', 'Arbeitsliste: Betrieb mit fünf Azubis, Vorgabe „alle zusammen“');
  check(viele.map(a => a.nachname).join() === 'Adler,Berg,Conrad,Dorn,Ernst', 'Grundreihenfolge alphabetisch');
  let g = Workflows._gliedern(viele, 'keine');
  check(g.length === 1 && g[0].label === '' && g[0].azubis.length === 5 && Workflows._gliedern(viele).length === 1 && Workflows._gliedern(viele, 'unsinn').length === 1, 'Ohne Gliederung (und bei unbekanntem Wert): eine Gruppe ohne Überschrift');
  g = Workflows._gliedern(viele, 'klasse');
  check(namen(g) === 'Klasse G2a: Berg, Conrad | Klasse G2b: Adler | Klasse Z1: Dorn | Ohne Klasse: Ernst', `Nach Klasse: Klasse an der Berufsschule, sonst Klasse aus den Stammdaten, „Ohne Klasse“ am Ende (${namen(g)})`);
  g = Workflows._gliedern(viele, 'fachrichtung');
  check(namen(g) === 'Fachrichtung Garten- und Landschaftsbau: Adler, Berg | Fachrichtung Zierpflanzenbau: Conrad, Dorn | Ohne Fachrichtung: Ernst', `Nach Fachrichtung, „Ohne Fachrichtung“ am Ende (${namen(g)})`);
  check(Workflows._gliedern(eine, 'klasse').length === 1 && Workflows._gliedern(eine, 'klasse')[0].label === '' && Workflows._gliedern(eine, 'fachrichtung').length === 2, 'Alle Azubis in derselben Klasse: keine Trennung; nach Fachrichtung schon');
  check(Workflows._gegliedert(viele, 'klasse').map(a => a.id).join() === '2,3,1,4,5' && Workflows._gegliedert(viele, 'keine').map(a => a.id).join() === '1,2,3,4,5', 'Reihenfolge der Azubis folgt den Gruppen');
  // Klassen mit Zahlen: natürliche Reihenfolge; „Klasse“ wird nicht doppelt vorangestellt
  const k = (id, schulklasse) => ({ id, nachname: 'N' + id, vorname: 'V', schulklasse });
  g = Workflows._gliedern([k(91, 'G10'), k(92, 'G2'), k(93, 'Klasse 1')], 'klasse');
  check(g.map(x => x.label).join(' | ') === 'Klasse G2 | Klasse G10 | Klasse 1' || g.map(x => x.label).join(' | ') === 'Klasse 1 | Klasse G2 | Klasse G10', `Zahlen natürlich sortiert, „Klasse 1“ bleibt „Klasse 1“ (${g.map(x => x.label).join(' | ')})`);
}

console.log('\n══ Textfassung ══');
{
  const ohne = Workflows._azubiBlock(viele, true), ohne2 = Workflows._azubiBlock(viele, true, 'keine');
  check(ohne === ohne2 && !/Klasse G2a/.test(ohne) && ohne.indexOf('Adler') < ohne.indexOf('Berg') && ohne.indexOf('Berg') < ohne.indexOf('Conrad'), 'Alle zusammen: unverändert, alphabetisch, keine Überschriften');
  const kl = Workflows._azubiBlock(viele, true, 'klasse');
  check(/^Klasse G2a \(2\):\n  - Berg, Ben/.test(kl) && /\n\nKlasse G2b \(1\):\n  - Adler, Anna/.test(kl) && /\n\nKlasse Z1 \(1\):\n  - Dorn, Dora/.test(kl) && /\n\nOhne Klasse \(1\):\n  - Ernst, Emil/.test(kl), 'Nach Klasse: Überschrift mit Anzahl je Gruppe, Leerzeile dazwischen');
  check(/Berg, Ben[^\n]*\n    → Fehlende Tagesberichte/.test(kl) && (kl.match(/  - /g) || []).length === 5, 'Mängel-Zeilen bleiben beim Azubi, niemand fehlt oder steht doppelt');
  const fr = Workflows._azubiBlock(viele, true, 'fachrichtung');
  check(/^Fachrichtung Garten- und Landschaftsbau \(2\):/.test(fr) && /\n\nFachrichtung Zierpflanzenbau \(2\):\n  - Conrad, Clara/.test(fr) && /\n\nOhne Fachrichtung \(1\):/.test(fr), 'Nach Fachrichtung');
  check(Workflows._azubiBlock(eine, true, 'klasse') === Workflows._azubiBlock(eine, true), 'Betrieb mit einer Klasse: Text wie bisher');
  check(/^Klasse G2a \(2\):\n  - Berg, Ben \(/.test(Workflows._azubiBlock(viele, false, 'klasse')) && !/→/.test(Workflows._azubiBlock(viele, false, 'klasse')), 'Vor der Kontrolle (Ankündigung): Namensliste je Klasse');
}

console.log('\n══ HTML-Fassung ══');
{
  const tabellen = (h) => (h.match(/<table/g) || []).length;
  const ohne = Workflows._betriebTabellenHtml(viele, true), kl = Workflows._betriebTabellenHtml(viele, true, 'klasse'), fr = Workflows._betriebTabellenHtml(viele, true, 'fachrichtung');
  check(tabellen(ohne) === 2 && !/Klasse G2a/.test(ohne) && ohne === Workflows._betriebTabellenHtml(viele, true, 'keine'), 'Alle zusammen: eine Ergebnis-Tabelle und eine Liste „Was ist noch zu erledigen?“ wie bisher');
  check(tabellen(kl) === 4 + 2 && (kl.match(/Ergebnis je Auszubildender/g) || []).length === 1 && /5 Auszubildende · 3 in Ordnung · 2 mit Mängeln/.test(kl), 'Nach Klasse: vier Ergebnis-Tabellen unter EINER Überschrift mit der Gesamtzahl; „zu erledigen“ nur für Klassen mit Nacharbeit (2)');
  check(/>Klasse G2a <span[^>]*>· 2 Auszubildende<\/span><\/p><table/.test(kl) && />Klasse G2b <span[^>]*>· 1 Auszubildende\/r<\/span>/.test(kl) && />Ohne Klasse </.test(kl), 'Zwischenüberschrift je Klasse mit Anzahl direkt über ihrer Tabelle');
  const teilZwei = kl.slice(kl.indexOf('Was ist noch zu erledigen?'));
  check(/Klasse G2a <span[^>]*>· 1 Auszubildende\/r/.test(teilZwei) && /Klasse Z1 /.test(teilZwei) && !/Klasse G2b/.test(teilZwei) && !/Ohne Klasse/.test(teilZwei), '„Was ist noch zu erledigen?“: nur Klassen mit offenen Punkten, Anzahl = Azubis mit Nacharbeit');
  check(kl.indexOf('Berg, Ben') < kl.indexOf('Conrad, Clara') && kl.indexOf('Conrad, Clara') < kl.indexOf('Adler, Anna') && kl.indexOf('Adler, Anna') < kl.indexOf('Dorn, Dora'), 'Reihenfolge der Zeilen folgt den Klassen');
  check(tabellen(fr) === 3 + 2 && />Fachrichtung Zierpflanzenbau <span/.test(fr), 'Nach Fachrichtung: drei Ergebnis-Tabellen');
  check(!/<style|class="/.test(kl) && /font-family:Arial/.test(Workflows._mailGruppenkopf('Klasse X', 2)), 'Weiter nur Inline-Stile (Outlook)');
  const vor = Workflows._betriebTabellenHtml(viele, false, 'klasse');
  check(tabellen(vor) === 4 && ['>1<', '>2<', '>3<', '>4<', '>5<'].every(n => vor.includes(n)) && tabellen(Workflows._betriebTabellenHtml(viele, false)) === 1, 'Vor der Kontrolle: Namensliste je Klasse, Nummern laufen durch');
  check(Workflows._betriebTabellenHtml(eine, true, 'klasse') === Workflows._betriebTabellenHtml(eine, true), 'Betrieb mit einer Klasse: Tabellen wie bisher');
}

console.log('\n══ Option und Entwurf ══');
{
  const merke = {}; App.uSet = (k, v) => { merke[k] = v; }; App.uGet = (k, vorgabe) => (k in merke ? merke[k] : vorgabe);
  let opt = Workflows._betriebMailOptionenHtml();
  check(/id="betriebMailGliederung"[^>]*aria-label="[^"]+"[^>]*onchange="Workflows\.betriebMailOption\('gliederung', this\.value\)">/.test(opt) && /<option value="keine" selected>alle zusammen \(alphabetisch\)<\/option><option value="klasse">getrennt nach Klasse<\/option><option value="fachrichtung">getrennt nach Fachrichtung<\/option>/.test(opt), 'Optionen über der Liste: Auswahl „Azubis“ mit drei Möglichkeiten, Vorgabe wie bisher');
  const e0 = Workflows._betriebEntwurf(iViele);
  check(e0.anhaenge.filter(a => /^BH-/.test(a.name)).map(a => a.name.match(/_(\d+)\.pdf/)[1]).join() === '1,2,3,4,5' && !/Klasse G2a/.test(teil(e0.eml, 'plain')), 'Vorgabe: Bögen alphabetisch, Text ohne Überschriften');
  Workflows.betriebMailOption('gliederung', 'klasse');
  check(d.opts.gliederung === 'klasse' && merke.mail_gliederung === 'klasse' && Workflows._betriebMailOptsLaden().gliederung === 'klasse', 'Auswahl wird je Person gemerkt');
  check(/<option value="klasse" selected>/.test(Workflows._betriebMailOptionenHtml()), 'Auswahl zeigt den gewählten Stand');
  const m = Workflows._betriebMailInhalt(iViele);
  check(/Klasse G2a \(2\):\n  - Berg, Ben/.test(m.body) && />Klasse G2a <span/.test(m.html) && m.betreff === Workflows._betriebMailInhalt(iViele).betreff, 'E-Mail-Inhalt (Vorschau, „Öffnen“, „▤ Text“) folgt der Auswahl – Text und HTML');
  const e1 = Workflows._betriebEntwurf(iViele);
  check(e1.anhaenge.filter(a => /^BH-/.test(a.name)).map(a => a.name.match(/_(\d+)\.pdf/)[1]).join() === '2,3,1,4,5' && e1.fehlend.length === 0, 'Entwurf: Bögen in der Reihenfolge der Klassen');
  const text = teil(e1.eml, 'plain'), html = teil(e1.eml, 'html');
  check(/Klasse G2a \(2\):/.test(text) && /Ohne Klasse \(1\):/.test(text) && />Klasse Z1 <span/.test(html) && (html.match(/<table/g) || []).length >= 6, 'Entwurf (.eml): beide Fassungen getrennt nach Klasse');
  const anl = text.slice(text.indexOf('Anlagen ('));
  check(anl.indexOf('BH-Durchsicht_2.pdf') < anl.indexOf('BH-Durchsicht_1.pdf') && anl.indexOf('BH-Durchsicht_1.pdf') < anl.indexOf('BH-Durchsicht_4.pdf'), 'Anlagenliste in derselben Reihenfolge');
  const eEine = Workflows._betriebEntwurf(iEine);
  check(!/Klasse G2a/.test(teil(eEine.eml, 'plain')) && !/Klasse G2a/.test(teil(eEine.eml, 'html')), 'Betrieb mit nur einer Klasse bleibt ohne Überschriften');
  Workflows.betriebMailOption('gliederung', 'fachrichtung');
  const e2 = Workflows._betriebEntwurf(iViele);
  check(/Fachrichtung Zierpflanzenbau \(2\):\n  - Conrad, Clara/.test(teil(e2.eml, 'plain')) && e2.anhaenge.filter(a => /^BH-/.test(a.name)).map(a => a.name.match(/_(\d+)\.pdf/)[1]).join() === '1,2,3,4,5', 'Nach Fachrichtung: Text getrennt, Bögen in dieser Reihenfolge');
  // Eigene E-Mail je Azubi bleibt unberührt
  db.run("UPDATE schueler SET email='ben@example.org' WHERE id=2");
  Workflows.emailBetriebIndividuell(100);
  const d2 = Workflows._individualData;
  const i2 = d2.betriebe.findIndex(b => b.betriebId === 10), ai = d2.betriebe[i2].azubis.findIndex(a => a.id === 2);
  const az = Workflows._azubiMailInhalt(i2, ai);
  check(d2.opts.gliederung === 'fachrichtung' && az && !/Fachrichtung Garten/.test(az.body) && !/Adler|Conrad|Dorn|Ernst/.test(az.body), 'Neu geöffnete Arbeitsliste behält die Auswahl; die eigene E-Mail je Azubi nennt weiter nur ihn');
  Workflows.betriebMailOption('gliederung', 'quatsch');
  check(d2.opts.gliederung === 'keine' && Workflows._betriebMailInhalt(i2).body.indexOf('Adler, Anna') < Workflows._betriebMailInhalt(i2).body.indexOf('Berg, Ben'), 'Unbekannter Wert fällt auf „alle zusammen“ zurück');
  // Ankündigung vor der Kontrolle
  Workflows.emailBetriebIndividuell(200);
  Workflows.betriebMailOption('gliederung', 'klasse');
  const mv = Workflows._betriebMailInhalt(0);
  check(!Workflows._individualData.isDone && /Klasse G2a \(2\):\n  - Berg, Ben/.test(mv.body) && (mv.html.match(/<table/g) || []).length >= 4, 'Auch die Ankündigung vor der Kontrolle lässt sich nach Klasse trennen');
}

console.log('\n══ Checkliste und Verdrahtung ══');
{
  const W = read('src/js/modules/workflows.js'), V = read('src/js/modules/views.js');
  check(/const gruppen = this\._gliedern\(g\.azubis, d\.opts && d\.opts\.gliederung\);/.test(W) && /if \(gruppe\) gruppenkopf\(gruppe\);/.test(W) && /if \(block\.kopf\) gruppenkopf\(block\.kopf, 7 \+ 14 \+ 9 \* 4\);/.test(W) && /const gruppenkopf = \(text, bedarf\) => \{\s*platz\(bedarf \|\| 26\);/.test(W), 'Checkliste: Reihenfolge und Zwischenüberschriften wie in der E-Mail, Prüfraster je Gruppe, Überschrift nie allein am Seitenende');
  check(/this\._gegliedert\(g\.azubis, d\.opts\.gliederung\)\.forEach\(a => \{\s*const b = bogen\(a\);/.test(W), 'Bögen des Entwurfs in gegliederter Reihenfolge');
  check(/this\._azubiBlock\(g\.azubis, d\.isDone, o\.gliederung\)/.test(W) && /this\._betriebTabellenHtml\(g\.azubis, d\.isDone, o\.gliederung\)/.test(W), 'Mail-Inhalt reicht die Auswahl an Text und Tabellen weiter');
  check(/gliederung: this\._gliederungArt\(App\.uGet\('mail_gliederung', 'keine'\)\)/.test(W), 'Option je Person (mail_gliederung)');
  check(/getrennt nach Klasse/.test(V) && /getrennt nach Fachrichtung/.test(V), 'Hilfe erklärt die Auswahl');
}

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
