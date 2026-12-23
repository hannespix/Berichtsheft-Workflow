// ═══════════════════════════════════════════════════════════════════
//  Warnung bei veralteter Programmdatei: Stand je Rechner im Ordner _bhk
//  Ausführen:  node tests/programmstand-test.mjs
// ═══════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { makeStore, getSQL, makeSeed, makeClient, makeChecker, ROOT } from './_sync-harness.mjs';

const { check, state } = makeChecker();
const SQL = await getSQL();
const seed = new Uint8Array(makeSeed(SQL));
let T = Date.parse('2027-01-12T08:00:00Z');
const store = makeStore(); store.now = () => T;
const ALT = '2027-01-10 09:00 UTC', NEU = '2027-01-12 07:30 UTC';
const datei = (n) => { const f = store.files.get(n); return f ? JSON.parse(new TextDecoder().decode(f.data)) : null; };
async function rechner(name, build) {
  const c = await makeClient(SQL, store, name, seed, { quiet: true, clientId: name.toLowerCase() });
  const sess = {};
  c._sandbox.sessionStorage = { getItem: k => sess[k] ?? null, setItem(k, v) { sess[k] = v; } };
  c.BUILD = build; c.currentUser = name; c.banner = null; c.meldungen = [];
  c._programmBanner = (n) => { c.banner = c._programmText(n, sess.bhk_neugeladen === c.BUILD); };
  c.toast = (m) => c.meldungen.push(m);
  return c;
}

console.log('══ Stand ablegen und vergleichen ══');
const pix = await rechner('Pix', ALT), zilz = await rechner('Zilz', ALT);
await pix.programmStandPruefen('Start');
check(datei('programm_pix.json').build === ALT && datei('programm_pix.json').wer === 'Pix', 'eigener Stand liegt im Ordner');
let r = await zilz.programmStandPruefen('Start');
check(!r.neuer && !r.aelter.length && !zilz.banner && !zilz.meldungen.length, 'gleiche Stände: kein Hinweis');
const w = store.writes; T += 3600000; await zilz.programmStandPruefen('Rundgang');
check(store.writes === w, 'nichts Neues: keine Schreibzugriffe');

console.log('\n══ Ein Kollege hat die neue Datei ══');
pix.BUILD = NEU; r = await pix.programmStandPruefen('Start');
check(r.aelter.length === 1 && r.aelter[0].wer === 'Zilz' && /Zilz/.test(pix.meldungen[0]), 'neuer Rechner nennt den älteren');
await pix.programmStandPruefen('Rundgang');
check(pix.meldungen.length === 1, 'nur einmal je Sitzung');
r = await zilz.programmStandPruefen('Rundgang');
check(r.neuer && r.neuer.wer === 'Pix' && /veraltet/.test(zilz.banner) && /Seite neu laden/.test(zilz.banner), 'alter Rechner bekommt den Hinweis zum Neuladen');
let gespeichert = 0, neu = 0;
zilz.sofortSpeichern = async () => { gespeichert++; return true; };
zilz._sandbox.location = { reload() { neu += gespeichert; } };
await zilz.programmNeuLaden();
check(gespeichert === 1 && neu === 1, 'Neu laden sichert zuerst');
await zilz.programmStandPruefen('Start');
check(/alte Kopie/.test(zilz.banner) && /Arbeitsordner/.test(zilz.banner), 'nach vergeblichem Neuladen: Hinweis auf die alte Kopie');
zilz.BUILD = NEU; zilz.banner = null; r = await zilz.programmStandPruefen('Start');
check(!r.neuer && !zilz.banner, 'neue Datei geladen: Hinweis weg');

console.log('\n══ Rechner ohne Stand, alte Einträge, zweite Registerkarte ══');
store.files.set(pix._oplogPrefix() + 'altpc_g1.jsonl', { data: new Uint8Array(2), mtime: T });
store.files.set(pix._oplogPrefix() + 'zilztabcd_g0.jsonl', { data: new Uint8Array(2), mtime: T });
r = await pix.programmStandPruefen('x');
check(r.aelter.length === 1 && /tpc/.test(r.aelter[0].wer) && r.aelter[0].build === '', 'schreibt, ohne Stand: Programm von vor dieser Funktion; zweite Registerkarte zählt nicht');
store.files.delete(pix._oplogPrefix() + 'altpc_g1.jsonl');
store.files.set('programm_fern.json', { data: new TextEncoder().encode(JSON.stringify({ build: '2028-01-01 00:00 UTC', wer: 'X', am: '2026-12-01T00:00:00Z' })), mtime: T });
store.files.set('programm_kaputt.json', { data: new TextEncoder().encode('{'), mtime: T });
r = await pix.programmStandPruefen('x');
check(r && !r.neuer, 'lange nicht gesehene und unlesbare Einträge zählen nicht');
const tab = await rechner('Tab', NEU); tab._tabIsPrimary = false; await tab.programmStandPruefen('x');
check(!store.files.has('programm_tab.json'), 'zweite Registerkarte legt nichts ab');
const dev = await rechner('Dev', 'dev');
check((await dev.programmStandPruefen('x')) === null && !store.files.has('programm_dev.json'), 'Entwicklungsstand prüft nichts');

console.log('\n══ Verdrahtung ══');
const A = fs.readFileSync(path.join(ROOT, 'src/js/app-core.js'), 'utf8'), V = fs.readFileSync(path.join(ROOT, 'src/js/modules/views.js'), 'utf8');
check(/programmStandPruefen\('Start'\), 5000/.test(A) && /this\.programmStandPruefen\('Rundgang'\)/.test(A), 'nach dem Start und im Rundgang');
check(/Programmstand:<\/strong>/.test(V) && /Diese Programmdatei ist veraltet/.test(V), 'Wartung und Hilfe');
check(/^\d\d\.\d\d\.\d{4}, \d\d:\d\d$/.test(pix.buildText(NEU)), 'Stand lesbar in Ortszeit');
console.log(`\n═══ Ergebnis: ${state.passed} OK, ${state.failed} Fehler ═══`);
process.exit(state.failed ? 1 : 0);
