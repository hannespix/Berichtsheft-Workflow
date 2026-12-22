// ═══════════════════════════════════════════════════════════════════
//  Audit Dez. 2026, Durchsicht: Strg-Kombinationen im Raster, EIN
//  Rückgängig-Verfahren (App.undoSchritt: Vorher/Nachher-Bild) für Raster,
//  Ergebnis und Sammelaktionen, Nacherfassung löscht nichts, „Zul.“ folgt
//  dem Befund zurück, Kollegen-Sperre bei Sammelaktionen, Bemerkung nach
//  „behoben“, Sprung in die Einzelansicht, Auto-Weiter, Folge-Dialoge.
//  Ausführen:  node tests/durchsicht-audit-test.mjs
// ═══════════════════════════════════════════════════════════════════
import fs from 'node:fs'; import path from 'node:path'; import url from 'node:url'; import vm from 'node:vm'; import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const SQL = await require(path.join(ROOT, 'libs/sql-wasm.js'))({ locateFile: f => path.join(ROOT, 'libs', f) });
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const HEUTE = '2026-03-10';
const elems = {}, zellen = [];
const el = () => ({ textContent: '', innerHTML: '', value: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {}, focus() {} });
const timer = [];
const sandbox = {
  console, setTimeout: (f, ms) => { timer.push([f, ms]); return timer.length; }, clearTimeout() {}, setInterval() {}, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array, confirm: () => true,
  document: { getElementById: id => elems[id] || null, querySelector: () => null, querySelectorAll: () => [], createElement: el, addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: (() => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem(k, v) { m.set(k, String(v)); }, removeItem(k) { m.delete(k); } }; })(),
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} }, PDFExport: {}, Workflows: {}, Views: { wiedervorlagen() {} }, TerminSeite: undefined,
  esc: s => String(s ?? ''), todayStr: () => HEUTE, formatDate: d => String(d || ''), formatDateTime: d => String(d || ''), wvArtLabel: a => a,
  addDaysStr: n => { const d = new Date(HEUTE + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }, dateStr: d => d.toISOString().slice(0, 10),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox; vm.createContext(sandbox);
vm.runInContext(read('src/js/app-core.js') + '\n;globalThis.App = App;', sandbox);
for (const [f, n] of [['undo-manager', 'UndoManager'], ['phasen', 'Phasen'], ['kontrolle', 'KontrolleHandler'], ['kw-nav', 'KWNav'], ['nacherfassung', 'NacherfassungHandler'], ['wiedervorlagen', 'WiedervorlagenHandler'], ['bulk-wv', 'BulkWV']])
  vm.runInContext(read(`src/js/modules/${f}.js`) + `\n;globalThis.${n} = ${n};`, sandbox);
const { App, KontrolleHandler: KH, KWNav, NacherfassungHandler: NE, WiedervorlagenHandler: WV, UndoManager: UM, BulkWV } = sandbox;
let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };
const toasts = [];
App.toast = m => toasts.push(m); App.markDirty = () => {}; App.scheduleAutoSave = () => {}; App.closeModal = () => {}; App.navigate = v => { App.currentView = v; }; App.confirm = async () => true;
KH.renderSchueler = () => {}; KH.renderUebersicht = () => {}; KH.saveAndRelease = () => {}; KH.startLiveSync = () => {};
const neu = () => {
  App.db = new SQL.Database(); App.db.run(App.SCHEMA); App.migrateDB();
  App.db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,ausbildungsbeginn,ausbildungsende) VALUES (1,'Weiß','Anna',1,'2023-09-01','2026-08-31'),(2,'Zweit','Bernd',1,'2023-09-01','2026-08-31'),(3,'Dritt','Clara',1,'2023-09-01','2026-08-31')`);
  App.db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (10,'2026-03-10','geplant')`);
  App.db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,geprueft_kws) VALUES (100,10,1,'{}'),(200,10,2,'{}'),(300,10,3,'{}')`);
  KH.currentTerminId = 10; KH.currentSchuelerList = App.query('SELECT * FROM schueler ORDER BY id'); KH.activePruefer = 'Berater'; KH.currentIndex = 0; KH._viewMode = 'einzeln'; KH.currentLock = null;
  App.currentView = 'kontrolle'; App._otherPositions = []; UM.clear(); toasts.length = 0; timer.length = 0;
};
const kw = (aj, w, sid = 1) => App.query('SELECT maengel_codes c, behobene_codes b, fehltage f, geprueft g, bemerkung m FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, w])[0];
const ke = (id = 100) => App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [id])[0];
const wvs = (sid = 1) => App.query('SELECT * FROM wiedervorlagen WHERE schueler_id=? ORDER BY id', [sid]);
const anzahl = () => App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=1');
const bild = () => JSON.stringify([App.query('SELECT schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes,fehltage,geprueft,bemerkung FROM kw_status ORDER BY 1,2,3'), App.query('SELECT id,ergebnis,bemerkung,geprueft_kws,zulassung_ap,pruefer,p_1_1_ausbildungsplan,fehltage_gesamt,heft_form FROM kontrollergebnisse ORDER BY id'), App.query('SELECT id,schueler_id,art,frist_datum,status,erledigt_bemerkung FROM wiedervorlagen ORDER BY id'), App.query('SELECT kontrollergebnis_id,kalenderwoche,maengel_codes FROM kw_maengel ORDER BY 1,2')]);
const zelle = (aj, w, sid = 1, k = 100) => { const r = kw(aj, w, sid); return { dataset: { ke: String(k), aj: String(aj), kw: String(w), sid: String(sid), codes: r ? r.c : '', fehltage: r ? String(r.f || '') : '' }, classList: { contains: c => c === 'kw-cell', add() {}, remove() {}, toggle() {} }, querySelector: () => null, appendChild() {}, focus() {} }; };
const taste = (c, key, mehr = {}) => { sandbox.document.activeElement = c; let halt = false; KWNav.handleKeyDown({ key, preventDefault() { halt = true; }, ...mehr }); sandbox.document.activeElement = null; return halt; };

console.log('══ Strg-Kombinationen tragen nichts ein ══');
{
  neu();
  for (const k of ['c', 'f', 'a', 'd', 'o', '0', 'Delete']) taste(zelle(1, 40), k, { ctrlKey: true });
  taste(zelle(1, 40), 'f', { metaKey: true }); taste(zelle(1, 40), 'f', { altKey: true });
  check(anzahl() === 0 && ke().geprueft_kws === '{}', 'Strg+C, Strg+F, Strg+A … lassen das Raster unberührt');
  taste(zelle(1, 40), 'f');
  check(kw(1, 40)?.c === 'F', 'Ohne Strg setzt F den Code wie bisher');
}

console.log('══ Rückgängig nimmt alles zurück – und Wiederholen alles vor ══');
{
  const probe = (name, vorbereiten, tun) => {
    neu(); vorbereiten && vorbereiten(); UM.clear();
    const a = bild(); tun(); const b = bild();
    const n = UM._stack.length;
    UM.undo(); const zurueck = bild(); UM.redo(); const vor = bild();
    check(a !== b && n === 1 && zurueck === a && vor === b, `${name}: ein Schritt, Undo = vorher, Redo = nachher${n !== 1 ? ` (${n} Schritte)` : ''}${zurueck !== a ? ' [Undo ≠ vorher]' : ''}${vor !== b ? ' [Redo ≠ nachher]' : ''}`);
  };
  const mitA = () => KWNav.persistCodes(100, 1, 45, 'A,H', 2, 1);
  probe('F (mit „geprüft bis hier“ für alle Wochen davor)', null, () => taste(zelle(2, 10), 'f'));
  probe('F wieder wegnehmen', () => KWNav.persistCodes(100, 1, 45, 'F', 0, 1), () => taste(zelle(1, 45), 'f'));
  probe('O auf einer Woche mit Mangel', mitA, () => taste(zelle(1, 45), 'o'));
  probe('Fehltage 3', mitA, () => taste(zelle(1, 45), '3'));
  probe('Entf', mitA, () => taste(zelle(1, 45), 'Delete'));
  const mehrere = fn => () => { KWNav._selectedCells = new Set([zelle(1, 44), zelle(1, 45), zelle(1, 46)]); fn(); KWNav._selectedCells = new Set(); };
  probe('Mehrere Wochen: +C', mitA, mehrere(() => taste([...KWNav._selectedCells][0], 'c')));
  probe('Mehrere Wochen: O', mitA, mehrere(() => taste([...KWNav._selectedCells][0], 'o')));
  probe('Mehrere Wochen: Entf', mitA, mehrere(() => taste([...KWNav._selectedCells][0], 'Delete')));
  const altWV = () => { App.db.run("INSERT INTO wiedervorlagen (id,schueler_id,art,frist_datum,status) VALUES (5,1,'post_an_rp','2026-02-01','offen')"); };
  probe('Ergebnis „In Ordnung“ (Pflichtteile, Wochen, Wiedervorlagen)', altWV, () => KH.saveField('ergebnis', 'in_ordnung'));
  probe('Mängel-Ergebnis (Wiedervorlage, Bemerkung, Prüfer)', mitA, () => KH.saveField('ergebnis', 'berichte_bis_termin_email'));
  probe('Sammelaktion „In Ordnung“ aus der Übersicht', altWV, () => KH._markOK([1, 2, 3]));
}
{
  neu();
  taste(zelle(1, 45), 'f'); UM.undo();
  check(!kw(1, 45) && !ke().bemerkung && ke().geprueft_kws === '{}', 'Versehentliches F: nach Strg+Z kein „behoben“, keine Bemerkung, keine grünen Wochen');
  // Kollege und eigener Text zwischen Eingabe und Undo
  neu();
  taste(zelle(1, 45), 'f');
  App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=100', ['Bitte sauberer schreiben.\n' + ke().bemerkung]);
  App.run("UPDATE kw_status SET maengel_codes='F,G' WHERE schueler_id=1 AND kalenderwoche=45");
  UM.undo();
  check(kw(1, 45)?.c === 'F,G' && /sauberer schreiben/.test(ke().bemerkung), 'Inzwischen Geändertes bleibt beim Rückgängig stehen (Code des Kollegen, eigener Text)');
}

console.log('══ Ergebnis zurücksetzen, Beratungsgespräch, Zulassung ══');
{
  neu();
  KH.saveField('ergebnis', 'post_an_rp'); check(wvs().length === 1, 'Mängel-Ergebnis legt die Wiedervorlage an');
  KH.saveField('ergebnis', ''); check(wvs().length === 0, 'Ergebnis zurückgesetzt: ihre Wiedervorlage geht mit');
  KH.saveField('ergebnis', 'post_an_rp'); App.run("UPDATE wiedervorlagen SET versand_datum='2026-03-10'"); KH.saveField('ergebnis', '');
  check(wvs().length === 1, 'Schon verschickt: die Wiedervorlage bleibt');
  neu();
  App.db.run("INSERT INTO wiedervorlagen (id,schueler_id,art,frist_datum,status) VALUES (5,1,'post_an_rp','2026-02-01','offen'),(6,1,'beratung_betrieb','2026-04-01','offen'),(7,2,'beratung_betrieb','2026-04-01','offen')");
  KH.saveField('ergebnis', 'in_ordnung'); KH._markOK([2]);
  check(wvs()[0].status === 'erledigt' && wvs()[1].status === 'offen' && wvs(2)[0].status === 'offen', '„In Ordnung“ erledigt Nachweise, nicht das Beratungsgespräch mit dem Betrieb');
  neu();
  KH.saveField('ergebnis', 'in_ordnung'); App.run('UPDATE kontrollergebnisse SET bescheinigungen_anzahl=6 WHERE id=100'); App.run('UPDATE kontrollergebnisse SET zulassung_ap=1 WHERE id=100');
  check(KH.zulassungsBefund(KH.currentSchuelerList[0], ke()).ok, 'Ausgangslage: Voraussetzung erfüllt, Häkchen gesetzt');
  taste(zelle(3, 5), 'f');
  check(ke().zulassung_ap === 0 && toasts.some(t => /zurückgenommen/.test(t)), 'Mangel danach: das Häkchen wird zurückgenommen (mit Meldung)');
  UM.undo(); check(ke().zulassung_ap === 1, 'Rückgängig setzt es wieder');
  App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=100', [KH.ZULASSUNG_TROTZ_PREFIX + ' Entscheidung des Ausschusses']);
  taste(zelle(3, 5), 'f'); check(ke().zulassung_ap === 1, 'Begründete Einzelfallentscheidung bleibt');
}

console.log('══ Kollegen-Sperre bei Sammelaktionen ══');
{
  neu();
  App._otherPositions = [{ pruefer: 'Kollege', terminId: 10, schuelerId: 2 }];
  await KH.markOffeneOK();
  check(ke(100).ergebnis === 'in_ordnung' && ke(200).ergebnis === '' && ke(300).ergebnis === 'in_ordnung', '„Offene → In Ordnung“ lässt den Azubi des Kollegen aus');
  check(toasts.some(t => /1 ausgelassen.*Zweit \(Kollege\)/.test(t)), 'Die Meldung nennt ihn');
  KH.quickMarkOK(2); check(ke(200).ergebnis === '', 'Auch der Einzelknopf in der Übersicht');
}

console.log('══ Nacherfassung ergänzt, statt zu löschen ══');
{
  neu();
  KWNav.persistCodes(100, 3, 8, 'A,H', 3, 1);
  App.db.run("INSERT INTO kontrolltermine (id,geplant_datum,status) VALUES (20,'2026-03-01','durchgefuehrt')");
  const s = KH.currentSchuelerList[0];
  const k = NE.erfasseAzubi(20, s, { ergebnis: 'post_an_rp', codes: '', bemerkung: '', wvDate: '2026-04-01', fehltageGesamt: null, bisKW: 8 }, '2026-03-01', 'Berater');
  check(kw(3, 8).c === 'A,H' && kw(3, 8).f === 3 && !kw(3, 8).b, '„geprüft bis KW 8“ lässt Mängel und Fehltage der KW 8 stehen');
  NE.erfasseAzubi(20, s, { ergebnis: 'berichte_bis_termin_email', codes: 'fa', bemerkung: '', wvDate: '', fehltageGesamt: null, bisKW: 8 }, '2026-03-01', 'Berater');
  check(kw(3, 8).c === 'A,F,H', 'Codes ohne Komma („fa“) werden einzeln gelesen und ergänzt');
  const w = App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=?', [k])[0];
  check(w.status === 'offen' && w.frist_datum === '' && w.art === 'berichte_bis_termin_email', 'Mängel ohne Datum: Wiedervorlage bleibt offen, ohne Termin');
  check(App.scalar('SELECT ergebnis FROM durchsicht_snapshots WHERE kontrollergebnis_id=?', [k]) === 'berichte_bis_termin_email', 'Archiv-Bogen folgt der Korrektur');
  check(NE._codes('A F') === 'A,F' && NE._codes('b,B, x') === 'B' && NE._codes('') === '', 'Schreibweisen der Codes');
}

console.log('══ Bemerkung folgt „behoben“ ══');
{
  neu();
  KWNav.persistCodes(100, 1, 40, 'F', 0, 1); KWNav.persistCodes(100, 1, 41, 'F', 0, 1);
  KH.saveField('ergebnis', 'berichte_bis_termin_email');
  check(/KW 40, 41/.test(ke().bemerkung), 'Ausgangslage: „… nachholen (KW 40, 41)“');
  const id = wvs()[0].id;
  await WV.doErledigen(id, { datum: HEUTE, bem: '', nachweis: '', behoben: true });
  check(ke().bemerkung === '', 'Wiedervorlage erledigt und Wochen behoben: der Satz ist weg (Bogen für die Bestätigung)');
  WV._wochenZurueckholen(App.query('SELECT * FROM wiedervorlagen WHERE id=?', [id])[0]);
  check(/KW 40, 41/.test(ke().bemerkung), 'Wochen zurückgeholt: der Satz ist wieder da');
  taste(zelle(1, 41), 'Delete');
  check(/KW 40\)/.test(ke().bemerkung) && kw(1, 41).b === 'F', 'Entf im Raster zieht den Satz ebenso nach');
  App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum='2026-01-05', erledigt_bemerkung='per Post' WHERE id=?", [id]);
  App.db.run("INSERT INTO wiedervorlagen (id,schueler_id,art,frist_datum,status) VALUES (77,1,'post_an_rp','','offen')");
  BulkWV.getSelected = () => [id, 77]; elems.mBulkWVDatum = { value: HEUTE }; elems.mBulkWVBem = { value: 'Sammel' };
  BulkWV.doErledigt();
  check(wvs().find(w => w.id === id).erledigt_datum === '2026-01-05' && wvs().find(w => w.id === 77).status === 'erledigt', 'Sammel-Erledigen: schon erledigte behalten Datum und Nachweis');
}

console.log('══ Sprung, Auto-Weiter, Folge-Dialoge, Suche ══');
{
  neu();
  const lauf = () => { while (timer.length) timer.shift()[0](); };
  KH._viewMode = 'uebersicht'; let geoeffnet = null;
  const lt = KH.loadTermin, es = KH.enterSchüler;
  KH.loadTermin = id => { KH.currentTerminId = Number(id); KH.currentIndex = 0; }; KH.enterSchüler = () => { geoeffnet = KH.currentIndex; };
  KH.goToKontrolle(10, 1); lauf();
  check(geoeffnet === 0 && KH._viewMode === 'einzeln', '„Zur Kontrolle springen“ öffnet auch den ersten Azubi, in der Einzelansicht');
  KH.goToKontrolle(10, 999); lauf(); check(toasts.some(t => /nicht im Termin/.test(t)), 'Azubi nicht im Termin: Meldung');
  let sprung = 0; KH.renderUebersicht = () => { sprung++; }; KH.weiterModus = () => 'uebersicht';
  KH.currentIndex = 0; KH._viewMode = 'einzeln'; timer.length = 0;
  KH.saveField('ergebnis', 'in_ordnung'); KH.currentIndex = 1; lauf();
  check(sprung === 0 && KH._viewMode === 'einzeln', 'Schon weitergeblättert: kein verspäteter Rücksprung');
  KH.currentIndex = 0; KH.saveField('ergebnis', ''); KH.saveField('ergebnis', 'in_ordnung'); lauf();
  check(sprung === 1 && KH._viewMode === 'uebersicht', 'Sonst zurück zur Übersicht wie angekündigt');
  KH.loadTermin = lt; KH.enterSchüler = es;
  // Folge-Dialoge nacheinander
  const echt = sandbox.setTimeout; sandbox.setTimeout = (f, ms) => setTimeout(f, Math.min(ms, 5));
  let offen = false; elems.modalOverlay = { classList: { contains: () => offen } }; App.currentView = 'kontrolle';
  const spur = []; const p = KH._folgeDialoge([['A', () => { spur.push('A'); offen = true; }], ['B', () => { spur.push('B'); }]], 10, 1);
  await new Promise(r => setTimeout(r, 60)); check(spur.join() === 'A', 'Zweites Fenster wartet, solange das erste offen ist');
  offen = false; await p; check(spur.join() === 'A,B', 'Nach dem Schließen folgt das nächste');
  toasts.length = 0; App.currentView = 'dashboard'; await KH._folgeDialoge([['Betriebe anschreiben', () => spur.push('C')]], 10, 1);
  check(!spur.includes('C') && toasts.some(t => /noch offen: Betriebe anschreiben/.test(t)), 'Ansicht verlassen: Hinweis statt hereinplatzendem Fenster');
  sandbox.setTimeout = echt; delete elems.modalOverlay;
  elems.searchDropdown = el(); KH.searchSchueler('weiss');
  check(/Weiß/.test(elems.searchDropdown.innerHTML), 'Suche in der Einzelansicht: „weiss“ findet „Weiß“');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
