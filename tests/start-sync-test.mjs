// ═══════════════════════════════════════════════════════════════════
//  Audit Dez. 2026, Sync-Kern: Startschranke (F5 am Kontrolltag verlor
//  Ergebnisse), Absturzpuffer vor dem Zurückholen nie überschreiben, neue
//  Protokoll-Generation nach dem Aufräumen (Urlaub), Last-Write-Wins je
//  SPALTE, Stempel für Einstellungen und Löschen einer Woche, Sperre in
//  Serverzeit, Stichtag an der Grenze August/September. Virtuelle Uhr.
//  Ausführen:  node tests/start-sync-test.mjs
// ═══════════════════════════════════════════════════════════════════
import vm from 'node:vm';
import { makeStore, getSQL, makeSeed, makeClient, makeChecker, APP_SRC } from './_sync-harness.mjs';

const { check, state } = makeChecker();
const SQL = await getSQL();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const START = Date.parse('2026-12-01T09:00:00');
const welt = (sql) => { const w = { store: makeStore(), t: START }; w.store.now = () => w.t; w.seed = makeSeed(SQL, sql); return w; };
const client = (w, name, opts = {}) => makeClient(SQL, w.store, name, opts.db || w.seed, { quiet: true, ...opts });
const q = (a, sql, p = []) => a.scalar(sql, p);
const abgleich = async (w, ...cs) => { for (const c of cs) { w.t += 500; await c._saveV3(); } for (const c of cs) await c._pollOplogs(); };

console.log('══ F5 am Kontrolltag: automatisch angelegte Zeilen verdrängen keine Ergebnisse ══');
{
  const w = welt();
  const anlegen = (a, sid) => a.run('INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,geprueft_kws) VALUES (?,?,?)', [77, sid, '{}']);
  const stand = a => a.query('SELECT schueler_id s, ergebnis e, anwesend a FROM kontrollergebnisse WHERE kontrolltermin_id=77 ORDER BY 1').map(r => `${r.s}:${r.e || '–'}/${r.a}`).join(' ');
  let Z = await client(w, 'Zilz', { clientId: 'zilz1' });
  [1, 2, 3].forEach(s => anlegen(Z, s));
  w.t += 600000;
  const id = s => q(Z, 'SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=77 AND schueler_id=?', [s]);
  Z.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung', pruefer=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?", ['Zilz', 'Zilz', id(1)]);
  Z.run("UPDATE kontrollergebnisse SET ergebnis=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?", ['post_an_rp', 'Zilz', id(2)]);
  Z.run("UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE kontrolltermin_id=? AND schueler_id=?", [0, 'Zilz', 77, 3]);
  await Z._saveV3();
  const vorher = stand(Z);
  w.t += 600000;
  Z = await client(w, 'Zilz', { clientId: 'zilz1', skipBootstrap: true });
  [1, 2, 3].forEach(s => anlegen(Z, s)); // Übersicht zeichnet, bevor die Protokolle gelesen sind
  await Z._bootstrapV3();
  check(stand(Z) === vorher && /1:in_ordnung/.test(vorher), `Ergebnisse stehen nach dem Neuladen noch da (${stand(Z)})`);
  w.t += 1000; await Z._saveV3(); w.t += 3600000; await Z._compact('groesse');
  const P = await client(w, 'Pix', { clientId: 'pix1', db: w.store.files.get('test.sqlite').data });
  check(stand(P) === vorher, 'Auch nach der Kompaktierung bei den Kollegen');
}

console.log('══ Startschranke ══');
{
  const w = welt();
  const A = await client(w, 'Zilz', { skipBootstrap: true });
  const spur = [];
  A.showLoading = (t) => spur.push('laden:' + t); A.hideLoading = () => spur.push('ende');
  A.toast = (m) => spur.push('toast:' + m);
  let los; A._startFertig = new Promise(r => { los = r; });
  const p = A._startSchranke(() => spur.push('ansicht'));
  await sleep(20);
  check(spur.length === 1 && /Protokollen/.test(spur[0]), 'Vor dem Einlesen: nur die Ladeanzeige, keine Ansicht');
  los(); await p;
  check(spur.slice(1).join() === 'ende,ansicht' && A._ansichtBereit === true, 'Danach Ladeanzeige weg und Ansicht geöffnet');
  spur.length = 0; A.START_MAX_MS = 30; A._startFertig = new Promise(() => {});
  await A._startSchranke(() => spur.push('ansicht'));
  check(spur.at(-1) === 'ansicht' && spur.some(s => /antwortet sehr langsam/.test(s)), 'Zeitlimit: Warnung, dann trotzdem weiter');
  spur.length = 0; A._startFertig = null; A._startSchranke(() => spur.push('ansicht'));
  check(spur.join() === 'ansicht', 'Ohne Ordner (Demo): sofort, ohne Ladeanzeige');
  const pol = APP_SRC.split('  startPolling() {')[1].split('\n  },')[0];
  check(/this\._startFertig = \(async/.test(pol) && /await this\._restoreDirtyOps\(\)/.test(pol), '_startFertig wartet auf Protokolle und Absturzpuffer');
}

console.log('══ Absturzpuffer: Schreibzugriff vor dem Zurückholen ══');
{
  const w = welt("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id) VALUES (5,77,1); INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,frist_datum) VALUES (9,5,1,'2026-01-01')");
  const idb = new Map();
  const fake = { transaction: () => ({ objectStore: () => ({ put: r => idb.set(r.id, structuredClone(r)), delete: k => idb.delete(k), get: k => { const r = {}; setTimeout(() => { r.result = idb.get(k); r.onsuccess(); }, 0); return r; } }) }) };
  const scharf = a => { const o = vm.runInContext('(function(){' + APP_SRC + '\n;return App;})()', a._sandbox); a._persistDirtyOps = o._persistDirtyOps; a.markDirty = o.markDirty; a._getIDB = async () => fake; };
  let Z = await client(w, 'Zilz', { clientId: 'zilz1' }); scharf(Z); Z._restoreFertigFuer = Z._idbOpsKey();
  Z.run('INSERT INTO schueler_bemerkungen (schueler_id,text) VALUES (?,?)', [1, 'offline erfasst']);
  Z.run("UPDATE kontrollergebnisse SET ergebnis='post_an_rp' WHERE id=?", [5]);
  await sleep(20);
  const n = idb.get(Z._idbOpsKey()).ops.length;
  Z = await client(w, 'Zilz', { clientId: 'zilz1', skipBootstrap: true }); scharf(Z);
  Z.run("UPDATE wiedervorlagen SET status='ueberfaellig' WHERE id=?", [9]); // vor dem Ende des Starts
  await sleep(20);
  check(idb.get(Z._idbOpsKey()).ops.length === n + 1, `Puffer zusammengeführt statt überschrieben (${n} + 1)`);
  await Z._bootstrapV3(); await Z._restoreDirtyOps(); await sleep(20);
  check(q(Z, 'SELECT COUNT(*) FROM schueler_bemerkungen') === 1 && q(Z, 'SELECT ergebnis FROM kontrollergebnisse WHERE id=5') === 'post_an_rp', 'Änderungen der vorigen Sitzung sind wieder da');
  check(new Set(Z._dirtyOps.map(o => o.uid)).size === Z._dirtyOps.length && Z._dirtyOps.length === n + 1, 'Keine Op doppelt im Puffer');
  Z._dirtyOps = []; await Z._persistDirtyOps();
  check(!idb.get(Z._idbOpsKey()), 'Nach dem Zurückholen und Anhängen wird der Puffer wieder geleert');
}

console.log('══ Nach dem Urlaub: neue Generation statt überschriebenem Lesestand ══');
{
  const w = welt();
  const notiz = (a, t) => a.run('INSERT INTO schueler_bemerkungen (schueler_id,text) VALUES (?,?)', [1, t]);
  const neu = a => q(a, "SELECT COUNT(*) FROM schueler_bemerkungen WHERE text LIKE 'neu%'");
  let Z = await client(w, 'Zilz', { clientId: 'zilz1' });
  for (let i = 0; i < 5; i++) { w.t += 1000; notiz(Z, 'alt' + i); } await Z._saveV3();
  w.t += 5 * 86400000;
  const P = await client(w, 'Pix', { clientId: 'pix1' });
  await P._compact('groesse');
  check(![...w.store.files.keys()].some(x => x.startsWith('oplog_test_zilz1')), 'Altes Protokoll ist aufgeräumt');
  w.t += 86400000;
  Z = await client(w, 'Zilz', { clientId: 'zilz1', db: w.store.files.get('test.sqlite').data });
  check(Z._logGen === 1, `Zilz beginnt Generation 1 (${Z._logGen})`);
  for (let i = 0; i < 12; i++) { w.t += 1000; notiz(Z, 'neu' + i); } await Z._saveV3();
  await P._pollOplogs();
  check(neu(P) === 12, `Pix sieht alle zwölf neuen Einträge (${neu(P)})`);
  const Z2 = await client(w, 'Zilz', { clientId: 'zilz1', db: w.store.files.get('test.sqlite').data });
  check(Z2._logGen === 1 && neu(Z2) === 12, 'Neustart mit vorhandenem Protokoll: Generation bleibt');
}

console.log('══ Last-Write-Wins je Spalte ══');
{
  const w = welt("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id) VALUES (5,77,1); INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (9,5,1,'post_an_rp','2026-12-05','offen'); INSERT INTO kw_status (id,schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,geprueft) VALUES (3,1,1,40,'',1)");
  const Z = await client(w, 'Zilz'), P = await client(w, 'Pix');
  w.t += 1000; Z.run("UPDATE wiedervorlagen SET frist_datum=?, status='offen', geaendert_am=datetime('now','localtime') WHERE id=?", ['2026-12-19', 9]);
  Z.run('DELETE FROM kw_status WHERE id=?', [3]);
  Z.run("UPDATE kontrollergebnisse SET p_1_1_gefuehrt=? WHERE id=?", ['nein', 5]);
  Z.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('fehlzeiten_prozent',?)", ['12']);
  w.t += 60000; P.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, geaendert_am=datetime('now','localtime') WHERE id=?", ['2026-12-01', 9]);
  P.run('UPDATE kw_status SET maengel_codes=?, fehltage=?, geprueft=1 WHERE id=?', ['A', 0, 3]);
  P.run("UPDATE kontrollergebnisse SET p_1_5_gefuehrt=? WHERE id=?", ['nein', 5]);
  P.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('fehlzeiten_prozent',?)", ['15']);
  await abgleich(w, P, Z); await P._pollOplogs();
  const wv = a => JSON.stringify(a.query('SELECT status,frist_datum,erledigt_datum FROM wiedervorlagen WHERE id=9')[0]);
  check(wv(Z) === wv(P) && /"erledigt","frist_datum":"2026-12-19"/.test(wv(P)), `Frist von Zilz UND „erledigt“ von Pix, auf beiden Rechnern (${wv(P)})`);
  const kw = a => a.query('SELECT maengel_codes FROM kw_status WHERE schueler_id=1 AND kalenderwoche=40').map(r => r.maengel_codes).join();
  check(kw(Z) === 'A' && kw(P) === 'A', `Später eingetragener Mangel überlebt das ältere Leeren der Woche (${kw(Z)}|${kw(P)})`);
  const pf = a => JSON.stringify(a.query('SELECT p_1_1_gefuehrt a,p_1_5_gefuehrt b FROM kontrollergebnisse WHERE id=5')[0]);
  check(pf(Z) === pf(P) && pf(P) === '{"a":"nein","b":"nein"}', 'Pflichtteile 1.1 und 1.5 haben getrennte Stempel');
  check(Z._spaltenAusSet('p_1_1_gefuehrt=?, pruefungserfolg_wdh1=?').join() === 'p_1_1_gefuehrt,pruefungserfolg_wdh1', 'Spaltennamen mit Ziffern vollständig gelesen');
  const e = a => q(a, "SELECT wert FROM einstellungen WHERE schluessel='fehlzeiten_prozent'");
  check(e(Z) === '15' && e(P) === '15', 'Einstellung: die spätere gilt auf beiden Rechnern');
  // umgekehrt: später geleert, älterer Eintrag kommt nach
  w.t += 1000; Z.run('UPDATE kw_status SET maengel_codes=? WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', ['B', 1, 1, 40]);
  w.t += 1000; P.run('DELETE FROM kw_status WHERE id=?', [q(P, 'SELECT id FROM kw_status WHERE kalenderwoche=40')]);
  await abgleich(w, P, Z); await P._pollOplogs();
  check(kw(Z) === '' && kw(P) === '', 'Später geleerte Woche bleibt leer');
}

console.log('══ Zufallsprobe: überlappende Spalten, Löschen, Einstellungen, verspätetes Anhängen ══');
{
  let gleich = 0; const LAEUFE = 12;
  for (let s = 1; s <= LAEUFE; s++) {
    let x = s * 7919; const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
    const w = welt("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id) VALUES (5,77,1),(6,77,2); INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (9,5,1,'post_an_rp','2026-12-05','offen')");
    const cs = []; for (const n of ['A', 'B', 'C']) cs.push(await client(w, n, { clientId: 'c' + n }));
    for (let i = 0; i < 60; i++) {
      w.t += Math.floor(rnd() * 3000) + 1;
      const c = cs[Math.floor(rnd() * 3)], v = String(i), kw = 40 + Math.floor(rnd() * 3), art = Math.floor(rnd() * 8);
      if (art === 0) c.run("UPDATE wiedervorlagen SET status=?, erledigt_datum=? WHERE id=?", [rnd() < .5 ? 'offen' : 'erledigt', v, 9]);
      else if (art === 1) c.run('UPDATE wiedervorlagen SET frist_datum=?, status=? WHERE id=?', [v, 'offen', 9]);
      else if (art === 2) c.run("UPDATE kontrollergebnisse SET bemerkung=?, geaendert_am=datetime('now','localtime') WHERE id=?", [v, 5]);
      else if (art === 3) c.run('UPDATE kontrollergebnisse SET bemerkung=?, ergebnis=? WHERE id=?', [v, 'in_ordnung', 5]);
      else if (art === 4) c.run('INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?,?)', ['probe', v]);
      else if (art === 5) c.run('DELETE FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [1, 1, kw]);
      else c.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (?,?,?,?,?,1) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET maengel_codes=excluded.maengel_codes, fehltage=excluded.fehltage', [1, 1, kw, v, i]);
      if (rnd() < .25) await cs[Math.floor(rnd() * 3)]._saveV3();
      if (rnd() < .25) await cs[Math.floor(rnd() * 3)]._pollOplogs();
    }
    await abgleich(w, ...cs); await abgleich(w, ...cs);
    cs.push(await client(w, 'D', { clientId: 'cD' })); // frisch gestartet: alles aus den Protokollen
    const bild = a => JSON.stringify([a.query('SELECT status,erledigt_datum,frist_datum FROM wiedervorlagen'), a.query('SELECT bemerkung,ergebnis FROM kontrollergebnisse ORDER BY id'), a.query("SELECT wert FROM einstellungen WHERE schluessel='probe'"), a.query('SELECT kalenderwoche,maengel_codes,fehltage FROM kw_status ORDER BY 1')]);
    const b = cs.map(bild);
    if (b.every(z => z === b[0])) gleich++; else console.error(`   Lauf ${s}:\n   ` + b.join('\n   '));
  }
  check(gleich === LAEUFE, `Alle Rechner und ein frisch gestarteter zeigen dasselbe (${gleich}/${LAEUFE} Läufe)`);
}

console.log('══ Sperre in Serverzeit, Stichtag an der Schuljahresgrenze ══');
{
  const w = welt("UPDATE schueler SET ausbildungsbeginn='2025-09-01', ausbildungsende='2028-08-31'");
  const s2 = Object.assign(makeStore(), { files: w.store.files, now: () => w.t + 30 * 60000 });
  const Z = await client(w, 'Zilz'), P = await makeClient(SQL, s2, 'Pix', w.seed, { quiet: true });
  P._uhrVersatzMs = -30 * 60000;
  const setzen = w.store.files.set.bind(w.store.files); w.store.files.set = (k, v) => setzen(k, { ...v, mtime: w.t });
  check(await Z._acquireLock() && !(await P._acquireLock()) && await Z._lockNochMeins(), 'Vorgehende Uhr übernimmt keine frische Sperre');
  const montag = r => { const c = Z.rasterZelle(Z.rasterInfo(1), r.aj, r.kw); return c && c.sy + (r.kw >= 36 ? 0 : 1) + '/' + r.kw; };
  check(montag(Z.ajKwFuerStichtag(1, '2027-09-03', 35)) === '2027/35' && montag(Z.ajKwFuerStichtag(1, '2027-09-03', 30)) === '2027/30', 'Anfang September in KW 35: Wochen des abgelaufenen Schuljahres, nicht des übernächsten Sommers');
  check(montag(Z.ajKwFuerStichtag(1, '2026-08-31', 36)) === '2026/36', '31.8.2026 liegt in KW 36: schon das neue Schuljahr');
  check(montag(Z.ajKwFuerStichtag(1, '2027-01-02', 53)) === '2027/53' || montag(Z.ajKwFuerStichtag(1, '2027-01-02', 53)) === '2026/53', 'KW 53 am Jahreswechsel unverändert');
}

console.log(`\n═══ Ergebnis: ${state.passed} OK, ${state.failed} Fehler ═══`);
process.exit(state.failed ? 1 : 0);
