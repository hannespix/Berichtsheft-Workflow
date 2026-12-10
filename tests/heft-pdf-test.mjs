// ═══════════════════════════════════════════════════════════════════
//  Berichtsheft-PDF automatisch prüfen (heft-pdf.js):
//  Seiten des AuGaLa-Vordrucks lesen (Kopf, Wetter, Tagesberichte,
//  überlaufende Zeilen), Tage einordnen (Betrieb, Schule, Urlaub,
//  krank, Feiertag), Regeln je Woche (C, D, E, F, G, Fehltage),
//  Zuordnung zum Azubi, Vorschau und Übernahme ins KW-Raster
//  Ausführen:  node tests/heft-pdf-test.mjs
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
const HP_SRC = read('src/js/modules/heft-pdf.js');

let ok = 0, fehler = 0;
const check = (bed, text) => { if (bed) { ok++; console.log('  ✓ ' + text); } else { fehler++; console.log('  ✗ FEHLER: ' + text); } };

// ── Vordruckseite „Tagesberichte“ nachbauen (Maße des Exports in Punkt, A4 hoch) ──
const TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const START = [287.7, 368.4, 448.1, 528.5, 608.1, 688.0];   // Grundlinie der ersten Zeile je Tagesfeld
const SCHRITT = 13.54;
function seiteTB({ nr = 1, kw, von, bis, wetter = [], tage = [], we = [], kopf = 'Ausbildungsnachweis (Tagesberichte)', extra = [] }) {
  const items = [];
  const t = (s, x, y, g = 10) => items.push({ s, x, y, g, br: s.length * g * 0.5, dreh: false });
  const dr = (s, x, y, br, g = 11) => items.push({ s, x, y, g, br, dreh: true });
  t('2.1', 561.6, 38.5); t(kopf, 308.9, 39.7, 12);
  t('Tagesberichte für die', 56.7, 81.2, 14); t('Kalenderwoche vom', 229.1, 81.2, 14);
  t('s', 456.3, 81.2, 14); t('i', 451.6, 81.2, 14); t('b', 443.0, 81.2, 14);
  t('Wetter', 71.3, 107.8, 11); t('Niederschlag', 125.5, 101.4, 11); t('Höchst-', 218.0, 101.4, 11); t('Tiefst-', 300.8, 101.4, 11); t('Wetter-', 436.1, 101.4, 11);
  t('in l/m', 141.3, 114.6, 11); t('2', 172.5, 111.0, 6.6); t('temperatur', 209.4, 114.6, 11); t('temperatur', 288.8, 114.6, 11); t('beschreibung', 420.5, 114.6, 11);
  TAGE.forEach((n, i) => t(n, 56.7, 131.0 + 15.67 * i, 11));
  t('Sonnt', 56.7, 225.0, 11); items.push({ s: 'ag', x: 84.2, y: 225.0, g: 12, br: 12, dreh: false });
  t('Baustelle: Persönlich ausgeführte Tätigkeiten,', 93.5, 251.2, 11);
  t('Inhalte der überbetrieblichen Ausbildung, Berufsschulthemen, Ausfallzeiten usw.', 93.5, 264.4, 11);
  t('Unterschriften:', 56.7, 767.5, 12); t('Auszubildende(r)', 56.7, 800.7, 12); t('Ausbilder(in)', 269.3, 800.7, 12); t('Datum', 436.7, 800.7, 12);
  dr('Montag', 76.3, 326.7, 35); dr('Dienstag', 76.3, 409.7, 41); dr('Mittwoch', 76.3, 491.1, 44); dr('Donnerstag', 76.3, 576.1, 53); dr('Freitag', 76.3, 646.3, 33);
  dr('Samstag /', 70.8, 733.0, 47); dr('Sonntag', 81.8, 728.7, 38);
  // Felder: Wetter (9 pt), Tagesberichte (10 pt) in der Reihenfolge der Tage, Kopf
  wetter.forEach((w, i) => { if (!w) return; [123.9, 203.3, 282.6, 362.0].forEach((x, sp) => { if (w[sp]) t(w[sp], x, 130.7 + 15.67 * i, 9); }); });
  [...tage, ...Array(5).fill(null)].slice(0, 5).concat([we]).forEach((zeilen, i) => {
    (Array.isArray(zeilen) ? zeilen : zeilen ? [zeilen] : []).forEach((z, n) => t(z, 100.1, START[i] + n * SCHRITT, 10));
  });
  if (kw !== undefined && kw !== null) t(kw + '.', 202.7, 80.7, 10);
  if (von) t(von, 373.4, 80.7, 10);
  if (bis) t(bis, 472.1, 80.7, 10);
  dr('Mia', 83.4, 573.3, 309, 68); dr('Muster', 131.5, 621.4, 339, 68);
  extra.forEach(e => items.push(e));
  return { nr, b: 595.276, h: 841.89, items };
}
const W_OK = ['0l/m2', '12°C', '4°C', 'Bewölkt'];
const de = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
const montagAm = (iso) => new Date(iso + 'T12:00:00');
// Eine Woche mit Vorgaben je Tag: 'B' Betrieb mit Wetter, 'b' Betrieb ohne Wetter, '-' leer, sonst Text
function woche(nr, montagIso, tage, opts = {}) {
  const m = montagAm(montagIso), so = new Date(m); so.setDate(so.getDate() + 6);
  const do_ = new Date(m); do_.setDate(do_.getDate() + 3);
  const j = do_.getFullYear(), ersterDo = new Date(j, 0, 4, 12); ersterDo.setDate(ersterDo.getDate() - ((ersterDo.getDay() + 6) % 7) + 3);
  const kw = 1 + Math.round((do_ - ersterDo) / 604800000);
  const texte = [], wetter = [];
  tage.forEach((x) => {
    if (x === 'B') { texte.push(['Baustelle Musterstadt', 'Pflaster verlegt und abgerüttelt']); wetter.push(W_OK); }
    else if (x === 'b') { texte.push(['Baustelle Musterstadt', 'Hecke geschnitten']); wetter.push(null); }
    else if (x === '-') { texte.push(null); wetter.push(null); }
    else if (Array.isArray(x)) { texte.push(x[0]); wetter.push(x[1] === undefined ? W_OK : x[1]); }
    else { texte.push(x); wetter.push(W_OK); }
  });
  return seiteTB(Object.assign({ nr, kw, von: de(m), bis: de(so), tage: texte, wetter }, opts));
}

// ── Modul allein laden (lesen/auswerten/prüfen brauchen weder App noch DOM) ──
const rein = { console };
vm.createContext(rein);
// Der Feiertags-Baustein liegt im Kern – nur diesen Block dazuladen
const FT_SRC = APP_SRC.match(/\/\/ ── BwFeiertage:anfang ──[\s\S]*?\/\/ ── BwFeiertage:ende ──/)[0];
vm.runInContext(FT_SRC + '\n' + HP_SRC + '\n;globalThis.HeftPdf = HeftPdf;', rein, { filename: 'heft-pdf.js' });
const H = rein.HeftPdf;

console.log('\n══ Datum, Kalenderwoche, Feiertage ══');
{
  check(H._iso(H._datumAus('23.11.2026')) === '2026-11-23' && H._iso(H._datumAus('3.1.26')) === '2026-01-03', 'Datum aus „23.11.2026“ und „3.1.26“');
  check(H._datumAus('31.02.2026') === null && H._datumAus('Baustelle 12') === null, 'Unmögliches Datum und Text ohne Datum ergeben kein Datum');
  const kw = (iso) => { const k = H._isoKW(H._ausIso(iso)); return k.kw + '/' + k.jahr; };
  check(kw('2025-12-29') === '1/2026' && kw('2026-12-28') === '53/2026' && kw('2027-01-04') === '1/2027' && kw('2026-11-26') === '48/2026', 'ISO-Kalenderwoche über den Jahreswechsel (KW 1/2026 ab 29.12.2025, KW 53/2026)');
  check(H._iso(H._montagVonKW(2026, 48)) === '2026-11-23' && H._iso(H._montag(H._ausIso('2026-11-29'))) === '2026-11-23', 'Montag einer Kalenderwoche und eines Datums');
  const f = H.feiertage(2026);
  check(f['2026-04-03'] === 'Karfreitag' && f['2026-04-06'] === 'Ostermontag' && f['2026-05-14'] === 'Christi Himmelfahrt' && f['2026-05-25'] === 'Pfingstmontag' && f['2026-06-04'] === 'Fronleichnam', 'Bewegliche Feiertage 2026 (Karfreitag bis Fronleichnam)');
  check(f['2026-01-06'] && f['2026-11-01'] && f['2026-10-03'] && !f['2026-12-24'] && !f['2026-10-31'], 'Feste Feiertage in Baden-Württemberg (Dreikönig, Allerheiligen – kein Reformationstag, kein Heiligabend)');
  check(H.feiertage(2025)['2025-04-18'] === 'Karfreitag' && H.feiertage(2027)['2027-03-29'] === 'Ostermontag', 'Ostern 2025 und 2027');
}

console.log('\n══ Eine Seite lesen ══');
{
  const s = seiteTB({ nr: 21, kw: 47, von: '16.11.2026', bis: '22.11.2026',
    wetter: [['0,5l/m2', '12°C', '9°C', 'Bewölkt Regen'], ['1,5l/m2', '16°C', '9°C', 'Regen'], null, ['5l/m2', '', '8°C', ''], W_OK],
    tage: [['Heute Zaun gesetzt', 'Pfosten einbetoniert'], ['Baustelle Nordpark'], ['Beete vorbereitet'], ['Stauden gepflanzt'], ['Rasen angesät']] });
  const w = H._tagesberichtSeite(s, 1.354);
  check(w.kw === 47 && H._iso(w.von) === '2026-11-16' && H._iso(w.bis) === '2026-11-22' && w.seite === 21, 'Kopf: KW, „vom“ und „bis“');
  check(w.tage.length === 5 && w.tage[0].text === 'Heute Zaun gesetzt\nPfosten einbetoniert' && w.tage[4].text === 'Rasen angesät', 'Tagesberichte Montag bis Freitag mit ihren Zeilen');
  check(w.tage[0].wetter.ns === '0,5l/m2' && w.tage[0].wetter.hoch === '12°C' && w.tage[0].wetter.tief === '9°C' && w.tage[0].wetter.text === 'Bewölkt Regen', 'Wetter: vier Spalten je Tag');
  check(H.wetterStand(w.tage[2].wetter) === 'fehlt' && H.wetterStand(w.tage[3].wetter) === 'teil' && H.wetterStand(w.tage[4].wetter) === 'ok', 'Wetter fehlt / unvollständig / vollständig');
  check(!w.tage.some(t => /Mia|Muster|Unterschriften|Baustelle: Persönlich/.test(t.text)) && !w.wochenende, 'Vordrucktext und Wasserzeichen landen nicht im Tagesbericht');
  check(w.leer === false, 'Ausgefüllte Seite gilt nicht als leer');
}
{
  // Überlauf: sechs und mehr Zeilen reichen ins Feld des nächsten Tages (im Druck abgeschnitten)
  const lang = ['Zeile 1', 'Zeile 2', 'Zeile 3', 'Zeile 4', 'Zeile 5', 'Zeile 6 Überlauf', 'Zeile 7 Überlauf'];
  const s = seiteTB({ kw: 45, von: '02.11.2026', bis: '08.11.2026', tage: [lang, ['Dienstag eigener Bericht'], lang, ['Donnerstag eigener Bericht'], lang], we: ['Samstag gearbeitet'] });
  const w = H._tagesberichtSeite(s, 1.354);
  check(w.tage[0].text.split('\n').length === 7 && w.tage[1].text === 'Dienstag eigener Bericht', 'Überlaufende Zeilen bleiben beim Montag, der Dienstag behält seinen Bericht');
  check(w.tage[2].text.split('\n').length === 7 && w.tage[3].text === 'Donnerstag eigener Bericht', 'Mittwoch läuft über, Donnerstag bleibt eigenständig (Abstand 12,7 statt 13,5 pt)');
  check(w.tage[4].text.split('\n').length === 7 && w.wochenende === 'Samstag gearbeitet', 'Freitag läuft über, das Wochenendfeld behält seinen Eintrag');
  // Überlauf in einen LEEREN Folgetag: der bleibt leer
  const s2 = seiteTB({ kw: 45, von: '02.11.2026', bis: '08.11.2026', tage: [lang, null, ['Mittwoch']] });
  const w2 = H._tagesberichtSeite(s2, 1.354);
  check(w2.tage[0].text.split('\n').length === 7 && w2.tage[1].text === '' && w2.tage[2].text === 'Mittwoch', 'Überlauf macht aus einem leeren Folgetag keinen Bericht');
  check(H._zeilenSchritt([s]) === 1.35, 'Zeilenabstand wird aus dem Dokument gelernt (13,54 pt bei 10 pt)');
}
{
  // Zeile aus mehreren Stücken (pdf.js trennt bei Schriftwechsel)
  const s = seiteTB({ kw: 47, von: '16.11.2026', bis: '22.11.2026', tage: [null, null, null, null, null] });
  s.items.push({ s: 'Beton', x: 100.1, y: START[0], g: 10, br: 26, dreh: false }, { s: '0/16', x: 129.5, y: START[0], g: 10, br: 20, dreh: false }, { s: 'm³', x: 149.6, y: START[0], g: 10, br: 12, dreh: false });
  const w = H._tagesberichtSeite(s, 1.354);
  check(w.tage[0].text === 'Beton 0/16m³', 'Stücke einer Zeile werden zusammengezogen (Lücke = Leerzeichen)');
}

console.log('\n══ Ganzes Heft auswerten ══');
{
  const s14 = { nr: 8, b: 595.276, h: 841.89, items: [] };
  const t = (s, x, y, g = 12) => s14.items.push({ s, x, y, g, br: s.length * g * 0.5, dreh: false });
  t('Der / die Auszubildende', 382.7, 39.7); t('Name:', 56.7, 82.9); t('Vorname(n):', 56.7, 116.1); t('geboren am:', 56.7, 149.3); t('in:', 225.4, 149.3);
  t('Zeit der aktuellen Ausbildung: von', 56.7, 451.6); t('bis', 344.7, 451.6); t('Name:', 56.7, 578.8);
  t('Muster', 92.4, 82.9, 10); t('Mia', 124.5, 116.1, 10); t('14.03.2008', 122.9, 149.3, 10); t('Musterstadt', 241.5, 149.3, 10); t('01.09.2025', 239.0, 451.3, 10); t('31.08.2028', 362.6, 451.3, 10);
  const deck = { nr: 1, b: 595.276, h: 841.89, items: [{ s: 'Berichtsheft /', x: 118.9, y: 295.4, g: 38, br: 177, dreh: false }, { s: 'Muster, Mia', x: 60, y: 73.7, g: 11, br: 88, dreh: false }] };
  // Pflanze der Woche: Inhaltsverzeichnis – darunter liegt im Export der Tagesbericht-Vordruck
  const pfl = seiteTB({ nr: 232, kopf: 'Pflanze der Woche', extra: [
    { s: 'Inhaltsverzeichnis', x: 56.6, y: 82.2, g: 14, br: 120, dreh: false }, { s: 'Botanischer Name', x: 328.8, y: 116.3, g: 12, br: 102, dreh: false },
    ...['36 / 2025', '37 / 2025', '38 / 2025', '38 / 2025'].map((s, i) => ({ s, x: 80.1, y: 137.1 + 23.25 * i, g: 9, br: 45, dreh: false }))] });
  const pflBlatt = seiteTB({ nr: 233, kopf: 'Pflanze der Woche', kw: 36, von: '01.09.2025', bis: '07.09.2025' });
  const erfIdx = seiteTB({ nr: 286, kopf: 'Erfahrungsberichte und Projekte', extra: [
    { s: 'Inhaltsverzeichnis:', x: 57, y: 81, g: 14, br: 120, dreh: false }, { s: 'Erfahrungsberichte, Projekte, sonstige eigene Erarbeitungen', x: 57, y: 98, g: 14, br: 300, dreh: false },
    { s: 'Bericht Trockenmauer', x: 80, y: 123, g: 10, br: 90, dreh: false }, { s: 'Bericht Teichbau', x: 80, y: 147, g: 10, br: 60, dreh: false }, { s: 'Bericht Baumpflanzung', x: 80, y: 170, g: 10, br: 60, dreh: false }, { s: 'Musterdorf', x: 150, y: 170, g: 10, br: 40, dreh: false }] });
  const erfBlatt = seiteTB({ nr: 287, kopf: 'Erfahrungsberichte und Projekte', extra: [{ s: 'Bericht Trockenmauer', x: 60, y: 98, g: 10, br: 90, dreh: false }] });
  const leer = seiteTB({ nr: 60 });
  const foto = { nr: 19, b: 595.276, h: 841.89, items: [{ s: 'Mittwoch', x: 60, y: 73, g: 11, br: 40, dreh: false }] };
  const dok = { datum: '2026-11-26', seiten: [deck, s14, woche(18, '2026-11-16', ['B', 'B', 'B', 'B', 'B']), foto, woche(21, '2026-11-09', ['B', 'B', 'B', 'B', 'B']), leer, pfl, pflBlatt, erfIdx, erfBlatt, { nr: 290, b: 595, h: 842, items: [] }] };
  const heft = H.auswerten(dok);
  check(heft.format === 'augala' && heft.wochen.length === 2 && heft.seiten === 11, 'Zwei Wochen erkannt – Seiten „Pflanze der Woche“ und „Erfahrungsberichte“ mit unterlegtem Vordruck zählen nicht');
  check(heft.leereSeiten === 1 && heft.ohneText === 1, 'Leere Vordruckseite und Seite ohne Text werden gezählt, nicht gewertet');
  check(heft.pflanzen === 3 && heft.erfahrung === 3, 'Zählung: 3 Pflanzen der Woche (doppelte KW einmal), 3 Erfahrungsberichte');
  check(heft.person.nachname === 'Muster' && heft.person.vorname === 'Mia' && H._iso(heft.person.geboren) === '2008-03-14' && H._iso(heft.person.von) === '2025-09-01' && H._iso(heft.person.bis) === '2028-08-31', 'Person aus Seite 1.4: Name, Geburtsdatum, Ausbildungszeit');
  const ohne14 = H.auswerten({ seiten: [deck, woche(18, '2026-11-16', ['B', 'B', 'B', 'B', 'B'])] });
  check(ohne14.person.nachname === 'Muster' && ohne14.person.vorname === 'Mia', 'Ohne Seite 1.4: Name vom Deckblatt');
  const nurWz = H.auswerten({ seiten: [woche(18, '2026-11-16', ['B', 'B', 'B', 'B', 'B'])] });
  check(nurWz.person.nachname === 'Muster' && nurWz.person.vorname === 'Mia', 'Ohne Deckblatt: Name aus dem Wasserzeichen');
  const fremd = H.auswerten({ seiten: [{ nr: 1, b: 595, h: 842, items: [{ s: 'Rechnung Nr. 4711', x: 50, y: 80, g: 12, br: 100, dreh: false }] }] });
  check(fremd.format === '' && fremd.wochen.length === 0, 'Fremde PDF: kein Format erkannt');
}

console.log('\n══ Tage einordnen ══');
{
  const art = (t) => H.tagArt(t);
  check(art('') === 'leer' && art('  \n ') === 'leer', 'Leerer Eintrag');
  check(['Krank', 'krank (Grippe)', 'Krankgeschrieben', 'war krank', 'Ich war krank', 'AU', 'Arbeitsunfähig', 'Krankheit'].every(t => art(t) === 'krank'), 'Krank in allen üblichen Schreibweisen');
  check(art('Baustelle Krankenhaus Musterstadt\nHecke geschnitten') === 'betrieb' && art('Berufsschule\nPflanzenkrankheiten und Schädlinge') === 'schule' && art('Krankenkasse Unterlagen abgegeben, danach Hof gekehrt') === 'betrieb', '„Krankenhaus“, „Pflanzenkrankheiten“ und „Krankenkasse“ sind keine Krankheitstage');
  check(art('Baustelle Bühl\nvormittags gepflastert\nKrank') === 'krank', 'Eine Zeile „Krank“ im Eintrag zählt');
  check(['Urlaub', 'urlaub', 'Betriebsurlaub', 'Frei', 'Überstunden abgebaut', 'Überstundenabbau', 'Brückentag', 'Resturlaub', 'Betriebsferien', 'Winterpause'].every(t => art(t) === 'urlaub'), 'Urlaub und freie Tage');
  check(art('Freischneider gewartet und Fläche gemäht') === 'betrieb' && art('Freitag Baustelle aufgeräumt') === 'betrieb', '„Freischneider“ und „Freitag“ sind kein freier Tag');
  check(['Feiertag', 'Tag der Arbeit', 'Fronleichnam', 'Allerheiligen', 'Karfreitag'].every(t => art(t) === 'feiertag'), 'Feiertage beim Namen');
  check(['Berufsschule', 'Berufsschule\nFachkunde Bodenkunde', 'Schule', 'BS Fachrechnen', 'Blockunterricht', 'Berufschule Deutsch'].every(t => art(t) === 'schule'), 'Berufsschule');
  check(art('Deula Lehrgang Pflasterbau') === 'ueberb' && art('Überbetriebliche Ausbildung Pflasterkurs') === 'ueberb' && art('AuGaLa Kurs Vermessung') === 'ueberb', 'Überbetriebliche Ausbildung (Deula, AuGaLa)');
  check(art('Baustelle Nordpark\nPlanum fertig gemacht und danach Schlechtwetter gemacht') === 'betrieb' && art('Neubau Schule Nordpark') === 'betrieb', 'Arbeitsberichte bleiben Betrieb (auch „Schlechtwetter gemacht“, Baustelle „Schule“)');
  check(!H.schulThema('Berufsschule') && !H.schulThema('Schule') && !H.schulThema('Berufsschule 1. Tag') && !H.schulThema('BS'), 'Berufsschule ohne Themen');
  check(H.schulThema('Berufsschule Fachrechnen') && H.schulThema('Berufsschule\nFachkunde\nDeutsch') && H.schulThema('Schule: Pflanzenkunde'), 'Berufsschule mit Themen');
  check(['ÜBA', 'Lehrgang', 'Überbetriebliche Ausbildung', 'DEULA', 'AuGaLa Lehrgang 2. Tag', 'ÜA'].every(t => !H.uebaThema(t)), 'Überbetriebliche Ausbildung ohne Themen');
  check(['Deula Lehrgang Pflasterbau', 'Überbetriebliche Ausbildung Pflasterkurs', 'AuGaLa Kurs Vermessung', 'ÜBA Motorsäge', 'Lehrgang\nTreppenbau und Mauerbau'].every(t => H.uebaThema(t)), 'Überbetriebliche Ausbildung mit Themen');
}

console.log('\n══ Regeln je Woche ══');
const RAHMEN = { beginn: '2025-09-01', ende: '2028-08-31', stichtag: '2026-11-26' };
const pruefe = (seiten, rahmen) => H.pruefen(H.auswerten({ seiten, datum: '2026-11-26' }), Object.assign({}, RAHMEN, rahmen || {}));
const wo = (b, montag) => b.wochen.find(w => w.montag === montag);
{
  const b = pruefe([
    woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']),                       // vollständig
    woche(2, '2026-11-09', ['B', 'B', '-', 'B', '-']),                       // zwei Berichte fehlen
    woche(3, '2026-11-02', ['-', '-', '-', '-', '-']),                       // leere Woche
    woche(4, '2026-10-26', ['B', 'b', 'B', 'b', 'B']),                       // Wetter fehlt an zwei Tagen
    woche(5, '2026-10-19', ['Berufsschule', 'Berufsschule\nFachkunde', 'B', 'B', 'B']),
    woche(6, '2026-10-12', ['Krank', 'Krank', ['Krank', null], 'B', 'Urlaub']),
    woche(7, '2026-11-23', ['B', 'B', 'B', '-', '-']),                       // laufende Woche (Stichtag Do 26.11.)
  ]);
  check(wo(b, '2026-11-16').status === 'ok' && wo(b, '2026-11-16').codes.length === 0, 'Vollständige Woche: in Ordnung');
  const e = wo(b, '2026-11-09');
  check(e.codes.join('') === 'E' && e.gruende.E === 'Tagesbericht fehlt: Mi, Fr' && e.fehlend === 2 && e.status === 'befund', 'Einzelne Tage ohne Bericht → E (lückenhaft) mit den Tagen');
  const f = wo(b, '2026-11-02');
  check(f.codes.join('') === 'F' && /kein Tagesbericht/.test(f.gruende.F), 'Kein einziger Bericht in der Woche → F (fehlen komplett)');
  const d = wo(b, '2026-10-26');
  check(d.codes.join('') === 'D' && d.gruende.D === 'Wetter fehlt: Di, Do', 'Bericht ohne Wetter → D mit den Tagen');
  const c = wo(b, '2026-10-19');
  check(c.codes.join('') === 'C' && c.gruende.C === 'Berufsschule ohne Themen: Mo' && c.tage[1].art === 'schule', 'Berufsschule ohne Themen → C, mit Themen in Ordnung');
  // Code C gilt auch für die überbetriebliche Ausbildung (Dez. 2026)
  {
    const u = pruefe([woche(1, '2026-11-16', ['ÜBA', 'Deula Lehrgang Pflasterbau', 'Lehrgang', 'Berufsschule', 'B'])]).wochen[0];
    check(u.codes.join('') === 'C' && u.gruende.C === 'Berufsschule ohne Themen: Do · ÜBA ohne Themen: Mo, Mi', `ÜBA-Tage ohne Themen → C, getrennt von der Berufsschule genannt (${u.gruende.C})`);
    check(u.tage[0].art === 'ueberb' && u.tage[0].mangel.join() === 'thema' && u.tage[1].mangel.length === 0, 'ÜBA-Tag mit Thema bleibt ohne Befund');
    const nur = pruefe([woche(1, '2026-11-16', ['Überbetriebliche Ausbildung', 'B', 'B', 'B', 'B'])]).wochen[0];
    check(nur.codes.join('') === 'C' && nur.gruende.C === 'ÜBA ohne Themen: Mo', 'Nur ÜBA betroffen: Grund ohne Berufsschule');
    check(H.CODE_TEXT.C === 'Berufsschul-/ÜBA-Themen fehlen', 'Vorschau beschriftet C mit beidem');
  }
  const k = wo(b, '2026-10-12');
  check(k.fehltage === 3 && k.codes.length === 0 && k.status === 'befund', 'Drei Krankheitstage → 3 Fehltage, kein Mangel (auch ohne Wetter am Krankheitstag)');
  check(k.tage[4].art === 'urlaub' && k.tage[4].mangel.length === 0, 'Urlaub ist ein Eintrag – nichts zu beanstanden');
  check(wo(b, '2026-11-23').status === 'laufend' && wo(b, '2026-11-23').codes.length === 0, 'Laufende Woche (Freitag nicht vor dem Stichtag) wird nicht gewertet');
  check(b.zahlen.gewertet === 6 && b.zahlen.ok === 1 && b.zahlen.fehltage === 3 && b.zahlen.laufend === 1 && b.zahlen.je.E === 1 && b.zahlen.je.F === 1 && b.zahlen.je.D === 1 && b.zahlen.je.C === 1, 'Kennzahlen');
  check(b.erste === '2026-10-12' && b.letzte === '2026-11-23' && b.ab === '2026-10-12', 'Erste und letzte Woche im Heft; gewertet wird ab der ersten');
}
{
  // Feiertage: leerer Feiertag ist kein fehlender Bericht
  const b = pruefe([woche(1, '2026-03-30', ['B', 'B', 'B', 'B', '-']), woche(2, '2026-04-06', ['-', 'B', 'B', 'B', 'B']), woche(3, '2026-05-11', ['B', 'B', 'B', 'Feiertag', 'B'])]);
  check(wo(b, '2026-03-30').status === 'ok' && wo(b, '2026-03-30').tage[4].art === 'feiertag' && wo(b, '2026-03-30').tage[4].feiertag === 'Karfreitag', 'Karfreitag ohne Eintrag: kein Mangel');
  check(wo(b, '2026-04-06').status === 'ok' && wo(b, '2026-05-11').status === 'ok', 'Ostermontag leer und „Feiertag“ an Himmelfahrt: in Ordnung');
}
{
  // Fehlende Wochen, „werten ab“, Ausbildungsbeginn
  const seiten = [woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']), woche(2, '2026-10-26', ['B', 'B', 'B', 'B', 'B'])];
  const b = pruefe(seiten);
  const l = wo(b, '2026-11-02');
  check(l && !l.imHeft && l.status === 'fehlt' && l.codes.join('') === 'F' && l.gruende.F === 'Woche fehlt im Heft' && wo(b, '2026-11-09').status === 'fehlt', 'Wochen zwischen erster und letzter Woche, die im Heft fehlen → F');
  check(b.wochen.length === 4 && b.zahlen.fehlt === 2, 'Vor der ersten Woche im Heft wird nichts ergänzt');
  const b2 = pruefe(seiten, { ab: '2026-10-05' });
  check(b2.wochen.length === 7 && wo(b2, '2026-10-05').status === 'fehlt' && b2.ab === '2026-10-05', '„Werten ab“ früher: die Wochen davor zählen als fehlend');
  const b3 = pruefe(seiten, { ab: '2026-11-09' });
  check(wo(b3, '2026-10-26').status === 'vorher' && b3.zahlen.gewertet === 2, '„Werten ab“ später: frühere Wochen im Heft bleiben außen vor');
  const b4 = pruefe([woche(1, '2025-08-25', ['-', '-', '-', '-', '-']), woche(2, '2025-09-01', ['B', 'B', 'B', 'B', 'B'])], { stichtag: '2025-10-01', ab: '2025-08-25' });
  check(wo(b4, '2025-08-25').faellig === 0 && !wo(b4, '2025-08-25').codes.length, 'Tage vor dem Ausbildungsbeginn sind nicht fällig');
  const b5 = pruefe([woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B'])], { stichtag: '2026-11-21' });
  check(wo(b5, '2026-11-16').status === 'ok', 'Stichtag am Samstag: die Woche davor ist fällig');
  const b6 = pruefe([woche(1, '2026-11-16', ['B', 'B', 'B', 'B', '-'])], { stichtag: '2026-11-20' });
  check(wo(b6, '2026-11-16').status === 'laufend', 'Stichtag am Freitag: die Woche läuft noch');
}
{
  // Wetter-Regeln
  const seiten = [woche(1, '2026-11-16', [['Berufsschule\nFachkunde', null], ['Deula Lehrgang Pflasterbau', null], ['Baustelle', ['', '12°C', '', 'Regen']], 'B', ['Urlaub', null]])];
  const mild = wo(pruefe(seiten), '2026-11-16');
  check(mild.codes.length === 0 && mild.hinweis === 'Wetter unvollständig: Mi' && mild.status === 'ok', 'Vorgabe: Schule/Lehrgang ohne Wetter und unvollständiges Wetter sind kein Mangel (nur Hinweis)');
  const schule = wo(pruefe(seiten, { wetterSchule: true }), '2026-11-16');
  check(schule.codes.join('') === 'D' && schule.gruende.D === 'Wetter fehlt: Mo, Di', 'Option „Wetter auch an Berufsschul- und Lehrgangstagen“');
  const streng = wo(pruefe(seiten, { wetterStreng: true }), '2026-11-16');
  check(streng.codes.join('') === 'D' && /Wetter fehlt: Mi/.test(streng.gruende.D), 'Option „unvollständiges Wetter als fehlend werten“');
}
{
  // Kopf der Seite: Datum und KW
  const falsch = seiteTB({ nr: 1, kw: 46, von: '16.11.2026', bis: '22.11.2026', tage: Array(5).fill(['Baustelle']), wetter: Array(5).fill(W_OK) });
  const b = pruefe([falsch]);
  check(wo(b, '2026-11-16').codes.join('') === 'G' && /KW 46 passt nicht zum Datum \(richtig: KW 47\)/.test(wo(b, '2026-11-16').gruende.G), 'KW passt nicht zum Datum → G');
  const dienstag = seiteTB({ nr: 1, kw: 47, von: '17.11.2026', bis: '22.11.2026', tage: Array(5).fill(['Baustelle']), wetter: Array(5).fill(W_OK) });
  check(/kein Montag/.test(wo(pruefe([dienstag]), '2026-11-16').gruende.G), 'Beginn ist kein Montag → G, die Woche wird trotzdem zugeordnet');
  const ohneBis = seiteTB({ nr: 1, kw: 47, von: '16.11.2026', tage: Array(5).fill(['Baustelle']), wetter: Array(5).fill(W_OK) });
  check(/„bis“ fehlt/.test(wo(pruefe([ohneBis]), '2026-11-16').gruende.G), 'Datum „bis“ fehlt → G');
  // Ohne Datum: Lage aus der Nachbarseite (Hefte laufen fortlaufend)
  const ohneDatum = seiteTB({ nr: 2, kw: 46, tage: Array(5).fill(['Baustelle']), wetter: Array(5).fill(W_OK) });
  const b2 = pruefe([woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']), ohneDatum]);
  check(wo(b2, '2026-11-09') && wo(b2, '2026-11-09').imHeft && wo(b2, '2026-11-09').codes.join('') === 'G' && b2.ohneDatum.length === 0, 'Seite ohne Datum, aber mit KW: aus der Nachbarwoche eingeordnet, Code G');
  const garNichts = seiteTB({ nr: 3, tage: Array(5).fill(['Baustelle']), wetter: Array(5).fill(W_OK) });
  const b3 = pruefe([woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']), garNichts]);
  check(b3.ohneDatum.length === 1 && b3.ohneDatum[0].seite === 3 && b3.wochen.length === 1, 'Seite mit Berichten ohne KW und Datum: gemeldet, nicht gewertet');
  // Dieselbe Woche auf zwei Seiten
  const b4 = pruefe([woche(1, '2026-11-16', ['B', 'B', '-', '-', '-']), woche(2, '2026-11-16', ['-', '-', 'B', 'B', 'B'])]);
  check(b4.wochen.length === 1 && wo(b4, '2026-11-16').doppelt && wo(b4, '2026-11-16').status === 'ok' && wo(b4, '2026-11-16').seiten.join(',') === '1,2', 'Zwei Seiten für dieselbe Woche werden zusammengelegt');
}

// ══════════════════════════════════════════════════════════════
//  Mit Datenbank: Zuordnung, Vorschau, Übernahme
// ══════════════════════════════════════════════════════════════
const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);
const speicher = {}, els = {}, modale = [], toasts = [];
const el = () => ({ textContent: '', innerHTML: '', style: {}, dataset: {}, disabled: false, scrollTop: 0, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, appendChild() {}, remove() {}, querySelector: () => null, querySelectorAll: () => [] });
const heute = '2026-12-04';
const sandbox = {
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: (id) => els[id] || null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: (k) => (k in speicher ? speicher[k] : null), setItem(k, v) { speicher[k] = String(v); }, removeItem(k) { delete speicher[k]; } },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: { _letzter: null, push(text, undo, redo) { this._letzter = { text, undo, redo }; }, clear() {} },
  confirm: () => true, esc: (x) => String(x ?? ''), todayStr: () => heute,
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '', getKW: () => 49,
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
for (const [f, name] of [['src/js/modules/phasen.js', 'Phasen'], ['src/js/modules/kontrolle.js', 'KontrolleHandler'], ['src/js/modules/kw-nav.js', 'KWNav'], ['src/js/modules/heft-pdf.js', 'HeftPdf']]) {
  vm.runInContext(read(f) + `\n;globalThis.${name} = ${name};`, sandbox, { filename: path.basename(f) });
}
const App = sandbox.__App, KH = sandbox.KontrolleHandler, KWNav = sandbox.KWNav, HP = sandbox.HeftPdf;
App.db = db; App.demoMode = true; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.toast = (text, art) => { toasts.push({ text: String(text), art }); };
App.openModal = (titel, html, fuss) => { modale.push({ titel, html: String(html), fuss: String(fuss || '') }); };
App.closeModal = () => {}; App.showLoading = () => {}; App.hideLoading = () => {};
App.migrateDB();
App.currentUser = 'Pix';
let gezeichnet = 0;
KH.renderSchueler = () => { gezeichnet++; }; KH.renderUebersicht = () => {}; KH.isLockedByOther = () => null; KH._geprueftChipAuffrischen = () => {};
const geoeffnet = [];
sandbox.AzubiSeite = { kontrolleOeffnen: (t, s) => geoeffnet.push([t, s]) };
sandbox.StammdatenTab = { einzelterminAnlegen: (ids) => { db.run("INSERT INTO kontrolltermine (id,jahrgang_id,geplant_datum,typ,status,pruefer) VALUES (77,1,?,'einsendung','geplant','Pix')", [heute]); ids.forEach(i => db.run('INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (77,?)', [i])); return 77; } };

db.run("INSERT OR IGNORE INTO fachrichtungen (id,code,bezeichnung,typ) VALUES (901,'TGL','GaLaBau Test','Gärtner')");
db.run("INSERT INTO berufsschulen (id,name,ort) VALUES (1,'Schule A','Freiburg')");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2028','Sommer',2028,1)");
db.run("INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G1a')");
db.run("INSERT INTO pruefer (name,email,aktiv) VALUES ('Pix','pix@example.org',1)");
const azubi = (id, nach, vor, aktiv = 1) => db.run("INSERT INTO schueler (id,nachname,vorname,aktiv,fachrichtung_id,klasse_id,jahrgang_id,ausbildungsstaette,ausbildungsbeginn,ausbildungsende,regulaer_dauer_monate) VALUES (?,?,?,?,901,1,1,'Grünbau GmbH','2025-09-01','2028-08-31',36)", [id, nach, vor, aktiv]);
azubi(1, 'Muster', 'Mia'); azubi(2, 'Bauer', 'Ben'); azubi(3, 'Weiß', 'Jörg-Peter'); azubi(4, 'Muster', 'Mia', 0); azubi(5, 'Ernst', 'Emil');
db.run("INSERT INTO kontrolltermine (id,klasse_id,jahrgang_id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (10,1,1,1,'2026-12-04','Pix','geplant','einsendung')");
db.run("INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (10,1),(10,2)");
db.run("INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend,geprueft_kws) VALUES (101,10,1,'',1,'{}'),(102,10,2,'',1,'{}')");
els.kontrolleContent = el(); els.hpInhalt = el(); els.hpFussText = el(); els.hpOk = el(); els.hpZiel = el(); els.hpZielOk = el(); els.modalContent = el();
KH.currentTerminId = 10; KH.activePruefer = 'Pix'; KH._viewMode = 'einzeln';
KH.currentSchuelerList = App.query('SELECT * FROM schueler WHERE id IN (1,2) ORDER BY nachname');   // Bauer (0), Muster (1)
KH.currentIndex = 1;
App._otherPositions = [];
const kw = (sid, aj, k) => App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, k])[0] || { fehlt: true, maengel_codes: '', fehltage: 0, geprueft: 0, behobene_codes: '', bemerkung: '' };
const ke = (sid) => App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=10 AND schueler_id=?', [sid])[0];
const heftAus = (seiten, person) => { const h = HP.auswerten({ seiten, datum: '2026-11-26' }); if (person) h.person = Object.assign({ geboren: null, von: null, bis: null }, person); return h; };
const SEITEN = [
  woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']),                         // KW 47: in Ordnung
  woche(2, '2026-11-09', ['B', 'B', '-', 'B', 'B']),                         // KW 46: E
  woche(3, '2026-11-02', ['B', 'b', 'B', 'B', 'B']),                         // KW 45: D
  woche(4, '2026-10-26', ['Krank', 'Krank', 'B', 'B', 'B']),                 // KW 44: 2 Fehltage
  woche(5, '2026-10-19', ['B', 'B', 'B', 'B', 'B']),                         // KW 43: in Ordnung (vorher D → behoben)
  woche(6, '2026-10-12', ['B', 'B', 'B', 'B', 'B']),                         // KW 42: in Ordnung (vorher A von Hand, 1 Fehltag)
];

console.log('\n══ Zuordnung zum Azubi ══');
{
  check(HP._treffer({ nachname: 'Muster', vorname: 'Mia' }).map(s => s.id).join(',') === '1,4', 'Treffer nach Name – aktive zuerst, inaktive danach');
  check(HP._treffer({ nachname: 'WEISS', vorname: 'Jörg' }).map(s => s.id).join(',') === '3' && HP._treffer({ nachname: 'Weiß', vorname: 'Joerg-Peter' }).length === 1, 'Name tolerant gegen Groß/Klein, ß/ss, Umlaute und Doppelvornamen');
  check(HP._treffer({ nachname: 'Muster', vorname: 'Max' }).length === 0 && HP._treffer({ nachname: '' }).length === 0, 'Anderer Vorname oder kein Name: kein Treffer');
  // 1. Der geöffnete Azubi ist der aus dem Heft → gleich die Vorschau
  modale.length = 0;
  HP._zuordnen(heftAus(SEITEN, { nachname: 'Muster', vorname: 'Mia' }));
  check(modale.length === 1 && /Berichtsheft prüfen – Muster, Mia/.test(modale[0].titel) && HP._v && HP._v.sid === 1 && HP._v.keId === 101, 'Heft des geöffneten Azubis: Vorschau ohne Rückfrage');
  // 2. Anderer Azubi derselben Durchsicht → dorthin springen, Vorschau nach dem Zeichnen
  modale.length = 0; geoeffnet.length = 0;
  HP._zuordnen(heftAus(SEITEN, { nachname: 'Bauer', vorname: 'Ben' }));
  check(geoeffnet.length === 1 && geoeffnet[0].join(',') === '10,2' && HP._wartet && HP._wartet.sid === 2 && modale.length === 0, 'Heft eines anderen Azubis dieser Durchsicht: dessen Einzelansicht wird geöffnet');
  HP.nachRender();
  check(HP._wartet && modale.length === 0, 'Solange noch der andere Azubi gezeigt wird, wartet die Vorschau');
  KH.currentIndex = 0; HP.nachRender();
  check(!HP._wartet && modale.length === 1 && /Bauer, Ben/.test(modale[0].titel), 'Steht die Einzelansicht, folgt die Vorschau');
  KH.currentIndex = 1;
  // 3. Azubi nicht in der Durchsicht → Zuordnung mit Terminwahl
  modale.length = 0;
  HP._zuordnen(heftAus(SEITEN, { nachname: 'Ernst', vorname: 'Emil' }));
  check(modale.length === 1 && modale[0].titel === 'Berichtsheft zuordnen' && HP._z.sid === 5 && /Ernst, Emil/.test(els.hpZiel.innerHTML) && /Neuer Einzeltermin heute/.test(els.hpZiel.innerHTML), 'Azubi außerhalb der Durchsicht: Zuordnungsdialog mit „Neuer Einzeltermin heute“');
  check(HP._z.termin === 'neu', 'Ohne geplanten Termin ist der neue Einzeltermin vorgewählt');
  geoeffnet.length = 0; HP._zielOk();
  check(geoeffnet.length === 1 && geoeffnet[0].join(',') === '77,5' && App.scalar('SELECT COUNT(*) FROM kontrolltermin_schueler WHERE kontrolltermin_id=77 AND schueler_id=5') === 1 && HP._wartet.terminId === 77, 'Bestätigen legt den Einzeltermin an und öffnet die Durchsicht beim Azubi');
  HP._wartet = null;
  // 4. Unbekannter Name → Suche, geöffneter Azubi wird angeboten
  modale.length = 0;
  HP._zuordnen(heftAus(SEITEN, { nachname: 'Unbekannt', vorname: 'Ute' }));
  check(modale[0].titel === 'Berichtsheft zuordnen' && /keinen Azubi in der Datenbank/.test(els.hpZiel.innerHTML) && /gerade geöffnet/.test(els.hpZiel.innerHTML) && HP._z.sid === 1, 'Unbekannter Name: Hinweis, Suche und der geöffnete Azubi als Angebot');
  HP._z.suche = 'weiss'; HP._zielZeigen();
  check(/Weiß, Jörg-Peter/.test(els.hpZiel.innerHTML), 'Suche im Zuordnungsdialog findet „Weiß“ über „weiss“');
  check(HP._termineFuer(1).map(t => t.id).join(',') === '10' && HP._termineFuer(5).map(t => t.id).includes(77), 'Geplante Termine eines Azubis (einzeln zugeordnet, mit Bogen oder über die Klasse)');
}

console.log('\n══ Vorschau und Übernahme ══');
{
  // Vorgeschichte: KW 43 trug D (Wetter fehlte), KW 42 trägt A von Hand und einen Fehltag
  db.run("INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft,erstellt_bei) VALUES (1,2,43,'D',0,1,101),(1,2,42,'A,H',1,1,101)");
  modale.length = 0; toasts.length = 0;
  const heft = heftAus(SEITEN, { nachname: 'Muster', vorname: 'Mia' });
  heft.pflanzen = 12; heft.erfahrung = 3;
  HP.vorschau(heft, 10, 1);
  const v = HP._v, z = (montag) => v.zeilen.find(x => x.W.montag === montag);
  check(v.rahmen.beginn === '2025-09-01' && v.rahmen.ende === '2028-08-31' && v.rahmen.stichtag === '2026-11-26', 'Rahmen: Ausbildungszeit aus den Stammdaten, Stichtag = Datum der PDF');
  check(v.zeilen.length === 6 && v.zeilen.every(x => x.zelle && x.zelle.aj === 2), 'Sechs Wochen, jede mit ihrer Zelle im Raster (Schuljahr 2026/27 = Raster 2)');
  check(z('2026-11-09').codes.join('') === 'E' && z('2026-11-02').codes.join('') === 'D' && z('2026-10-26').fehltage === 2, 'Befund je Woche in der Vorschau');
  check(HP._neuCodes(z('2026-10-19')).join(',') === '' && z('2026-10-19').vorher.codes === 'D', 'Nachgereicht: das frühere D fällt weg');
  check(HP._neuCodes(z('2026-10-12')).join(',') === 'A,H' && z('2026-10-12').fehltage === 1, 'Von Hand gesetztes A und der frühere Fehltag bleiben (im Heft steht dazu nichts)');
  const html = els.hpInhalt.innerHTML;
  check(/Tagesbericht fehlt: Mi/.test(html) && /Wetter fehlt: Di/.test(html) && /krank: Mo, Di/.test(html) && /bisher: A H · 1 Fehltag/.test(html), 'Vorschau nennt Gründe, Krankheitstage und den bisherigen Stand');
  check(/12<\/strong> Pflanzen der Woche/.test(html) && /3<\/strong> Erfahrungsberichte/.test(html) && /Unterschriften werden bei digitalen Heften nicht geprüft/.test(html), 'Vorschau: Zählfelder und Hinweis zu den Unterschriften');
  check((html.match(/class="hp-code/g) || []).length >= 20 && /aria-label="KW 46\/2026: Tagesberichte lückenhaft"/.test(html) && /aria-pressed="true"/.test(html), 'Codes als beschriftete Umschalter (aria-label, aria-pressed)');
  check(!/Achtung: Im Heft steht/.test(html), 'Name passt: keine Warnung');
  // Von Hand ändern: E weg, F an; Fehltage setzen
  HP._code('2026-11-09', 'F');
  check(z('2026-11-09').codes.join('') === 'F', 'F ersetzt E (schließen sich aus)');
  HP._code('2026-11-09', 'E');
  check(z('2026-11-09').codes.join('') === 'E', 'E ersetzt F');
  HP._fehltage('2026-11-16', '9');
  check(z('2026-11-16').fehltage === 5, 'Fehltage je Woche höchstens 5');
  HP._fehltage('2026-11-16', '0');
  // Rahmen ändern rechnet neu, Handänderungen bleiben
  HP._code('2026-11-16', 'G');
  HP._rahmen('wetterSchule', true);
  check(HP._v.zeilen.find(x => x.W.montag === '2026-11-16').codes.join('') === 'G' && speicher[App.uKey('heftpdf_wetter_schule')] === '1', 'Neu rechnen behält Handänderungen; Option wird je Person gemerkt');
  HP._code('2026-11-16', 'G'); HP._rahmen('wetterSchule', false);

  gezeichnet = 0; sandbox.UndoManager._letzter = null;
  HP.uebernehmen();
  check(!kw(1, 2, 47).fehlt && kw(1, 2, 47).geprueft === 1 && kw(1, 2, 47).maengel_codes === '', 'KW 47: geprüft ohne Befund');
  check(kw(1, 2, 46).maengel_codes === 'E' && kw(1, 2, 46).bemerkung === 'PDF: Tagesbericht fehlt: Mi', 'KW 46: E mit Vermerk an der Woche');
  check(kw(1, 2, 45).maengel_codes === 'D' && /Wetter fehlt: Di/.test(kw(1, 2, 45).bemerkung), 'KW 45: D');
  check(kw(1, 2, 44).maengel_codes === 'H' && kw(1, 2, 44).fehltage === 2, 'KW 44: zwei Fehltage (H)');
  check(kw(1, 2, 43).maengel_codes === '' && kw(1, 2, 43).behobene_codes === 'D' && kw(1, 2, 43).geprueft === 1, 'KW 43: D als behoben vermerkt (Nachreichung)');
  check(kw(1, 2, 42).maengel_codes === 'A,H' && kw(1, 2, 42).fehltage === 1, 'KW 42: von Hand Gesetztes unverändert');
  const k = ke(1);
  check(k.heft_form === 'digital' && /PDF vom 26\.11\.2026 automatisch geprüft/.test(k.heft_notiz), 'Heft „digital vorgelegt“ und interne Notiz');
  check(k.pflanzenberichte_anzahl === 12 && k.sachberichte_anzahl === 3, 'Zählfelder übernommen');
  check(k.fehltage_gesamt === 3, 'Fehltage gesamt nachgeführt (2 + 1)');
  check(/Wetterangaben nachtragen/.test(k.bemerkung) && /Lückenhafte Tagesberichte vervollständigen/.test(k.bemerkung), 'Automatische Bemerkung folgt den Codes');
  check(k.ergebnis === '' && toasts.some(t => /6 Wochen aus der PDF übernommen: 3 in Ordnung, 3 mit Befund, 3 Fehltag/.test(t.text) && /Ergebnis wählen/.test(t.text)), 'Ergebnis bleibt offen; Meldung fasst zusammen');
  check(gezeichnet >= 1 && HP._v === null, 'Einzelansicht neu gezeichnet, Vorschau geschlossen');
  check(sandbox.UndoManager._letzter && /6 KWs aus PDF geprüft/.test(sandbox.UndoManager._letzter.text), 'Ein gesammelter Rückgängig-Schritt');
  sandbox.UndoManager._letzter.undo();
  check(kw(1, 2, 46).maengel_codes === '' && kw(1, 2, 43).maengel_codes === 'D' && kw(1, 2, 44).fehltage === 0 && kw(1, 2, 42).maengel_codes === 'A,H', 'Rückgängig stellt die Wochen wieder her');
  sandbox.UndoManager._letzter.redo();
  check(kw(1, 2, 46).maengel_codes === 'E' && kw(1, 2, 43).maengel_codes === '' && kw(1, 2, 44).fehltage === 2, 'Wiederholen setzt den Befund erneut');
  // Zweite, saubere Einsendung: E und D fallen weg → behoben
  const sauber = heftAus(SEITEN.map((s, i) => i === 1 ? woche(2, '2026-11-09', ['B', 'B', 'B', 'B', 'B']) : i === 2 ? woche(3, '2026-11-02', ['B', 'B', 'B', 'B', 'B']) : s), { nachname: 'Muster', vorname: 'Mia' });
  HP.vorschau(sauber, 10, 1); HP.uebernehmen();
  check(kw(1, 2, 46).maengel_codes === '' && kw(1, 2, 46).behobene_codes === 'E' && kw(1, 2, 46).bemerkung === '' && kw(1, 2, 45).behobene_codes === 'D', 'Erneute Einsendung ohne Lücken: Codes als behoben, Vermerk geräumt');
  check(!/Wetterangaben nachtragen/.test(ke(1).bemerkung), 'Automatische Bemerkung nimmt die behobenen Punkte heraus');
}
{
  // Ergebnis „In Ordnung“ auf Wunsch gleich setzen; Schutzprüfungen
  const heft = heftAus([woche(1, '2026-11-16', ['B', 'B', 'B', 'B', 'B']), woche(2, '2026-11-09', ['B', 'B', 'B', 'B', 'B'])], { nachname: 'Bauer', vorname: 'Ben' });
  KH.currentIndex = 0;
  let gespeichert = null;
  const echt = KH.saveField; KH.saveField = (f, w) => { gespeichert = [f, w]; };
  HP.vorschau(heft, 10, 2);
  check(/Ergebnis „In Ordnung“ gleich mit setzen/.test(els.hpInhalt.innerHTML) && HP._v.okSetzen === false, 'Ohne Befund: Angebot „Ergebnis In Ordnung setzen“ (Vorgabe aus)');
  HP._okSetzen(true); HP.uebernehmen();
  check(gespeichert && gespeichert.join(',') === 'ergebnis,in_ordnung' && speicher[App.uKey('heftpdf_ok_setzen')] === '1', 'Mit Haken: Ergebnis über saveField gesetzt, Wahl gemerkt');
  KH.saveField = echt;
  // Anderer Azubi inzwischen geöffnet → nichts schreiben
  HP.vorschau(heft, 10, 2); KH.currentIndex = 1; toasts.length = 0;
  const vorher = App.scalar('SELECT COUNT(*) FROM kw_status');
  HP.uebernehmen();
  check(App.scalar('SELECT COUNT(*) FROM kw_status') === vorher && toasts.some(t => /nicht mehr geöffnet/.test(t.text)), 'Ist inzwischen ein anderer Azubi geöffnet, wird nichts geschrieben');
  // Kollege bearbeitet den Azubi
  KH.currentIndex = 0; KH.isLockedByOther = () => 'Zilz'; toasts.length = 0;
  HP.uebernehmen();
  check(toasts.some(t => /wird gerade von Zilz bearbeitet/.test(t.text)) && HP._v, 'Kollegen-Sperre: Übernahme abgewiesen, Vorschau bleibt');
  KH.isLockedByOther = () => null;
  // Fremdes Heft beim geöffneten Azubi: Warnung in der Vorschau
  HP.vorschau(heftAus(SEITEN, { nachname: 'Muster', vorname: 'Mia' }), 10, 2);
  check(/Achtung: Im Heft steht „Muster, Mia“, geöffnet ist Bauer, Ben/.test(els.hpInhalt.innerHTML), 'Name im Heft passt nicht zum Azubi: deutliche Warnung');
  KH.currentIndex = 1;
}
{
  // KW 53/2026 hat im Raster ein eigenes Feld (seit Dez. 2026; vorher zählte sie zur KW 52)
  const heft = heftAus([woche(1, '2026-12-21', ['B', 'B', '-', 'Krank', 'F']), woche(2, '2026-12-28', ['Krank', 'Krank', 'B', 'B', '-'])], { nachname: 'Muster', vorname: 'Mia' });
  heft.datum = '2027-01-08';
  const altHeute = sandbox.todayStr; sandbox.todayStr = () => '2027-01-08';
  HP.vorschau(heft, 10, 1);
  check(HP._v.zeilen.length === 2 && HP._v.zeilen[0].zelle.kw === 52 && HP._v.zeilen[1].zelle.kw === 53 && HP._v.zeilen[1].zelle.aj === HP._v.zeilen[0].zelle.aj, 'KW 52 und KW 53/2026 treffen zwei Zellen desselben Schuljahres');
  HP.uebernehmen();
  const z52 = kw(1, 2, 52), z53 = kw(1, 2, 53);
  check(z52 && z53 && z52.fehltage === 1 && z53.fehltage === 2 && z52.fehltage + z53.fehltage === 3, `Jede Woche in ihrem Feld: Fehltage 1 in KW 52, 2 in KW 53 (${z52 && z52.maengel_codes}/${z53 && z53.maengel_codes})`);
  sandbox.todayStr = altHeute;
}

console.log('\n══ Datei annehmen ══');
{
  check(HP._istPdf({ name: 'Heft.PDF', type: '' }) && HP._istPdf({ name: 'x', type: 'application/pdf' }) && !HP._istPdf({ name: 'liste.csv', type: 'text/csv' }), 'PDF an Typ oder Endung erkannt');
  let gelesen = 0; toasts.length = 0;
  const echt = HP.lesen; HP.lesen = async () => { gelesen++; return { seiten: [], datum: null }; };
  await HP.datei({ name: 'liste.csv', type: 'text/csv', size: 10 });
  await HP.datei({ name: 'riesig.pdf', type: 'application/pdf', size: HP.MAX_BYTES + 1 });
  check(gelesen === 0 && toasts.length === 2 && /zu groß/.test(toasts[1].text), 'Keine PDF oder zu groß: abgewiesen, ohne zu lesen');
  // Gescannte PDF (kein Text) und fremder Aufbau
  modale.length = 0;
  HP.lesen = async () => ({ seiten: Array.from({ length: 20 }, (_, i) => ({ nr: i + 1, b: 595, h: 842, items: [] })), datum: null });
  await HP.datei({ name: 'scan.pdf', type: 'application/pdf', size: 100, arrayBuffer: async () => new ArrayBuffer(8) });
  check(modale.length === 1 && modale[0].titel === 'Berichtsheft nicht erkannt' && /keinen lesbaren Text/.test(modale[0].html), 'Eingescannte PDF: klare Meldung statt Vorschau');
  modale.length = 0;
  HP.lesen = async () => ({ seiten: Array.from({ length: 5 }, (_, i) => ({ nr: i + 1, b: 595, h: 842, items: Array.from({ length: 10 }, () => ({ s: 'Text', x: 50, y: 100, g: 10, br: 20, dreh: false })) })), datum: null });
  await HP.datei({ name: 'fremd.pdf', type: 'application/pdf', size: 100, arrayBuffer: async () => new ArrayBuffer(8) });
  check(/Aufbau dieser PDF wurde nicht erkannt/.test(modale[0].html) && /AuGaLa/.test(modale[0].html), 'Fremdes Format: Meldung nennt, was erkannt wird');
  toasts.length = 0;
  HP.lesen = async () => { const e = new Error('No password given'); e.name = 'PasswordException'; throw e; };
  const laut = console.error; console.error = () => {};
  await HP.datei({ name: 'zu.pdf', type: 'application/pdf', size: 100, arrayBuffer: async () => new ArrayBuffer(8) });
  console.error = laut;
  check(toasts.some(t => /Kennwort geschützt/.test(t.text)) && HP._laeuft === false, 'Kennwortgeschützte PDF: verständliche Meldung, Sperre wieder frei');
  HP.lesen = echt;
}

console.log('\n══ Verdrahtung ══');
{
  const idx = read('index.html'), build = read('build.sh'), K = read('src/js/modules/kontrolle.js'), U = read('src/js/utils.js'), css = read('src/css/styles.css');
  check(/src\/js\/modules\/heft-pdf\.js/.test(idx) && /"src\/js\/modules\/heft-pdf\.js"/.test(build), 'heft-pdf.js in index.html und build.sh');
  check(fs.existsSync(path.join(ROOT, 'libs/pdf.min.js')) && fs.existsSync(path.join(ROOT, 'libs/pdf.worker.min.js')) && /PDF_KERN="libs\/pdf\.min\.js"/.test(build) && /bhkPdfKern/.test(build) && /bhkPdfWorker/.test(build), 'pdf.js liegt in libs/ und wird als Text eingebettet (erst bei Bedarf geladen)');
  check(!/<script[^>]*src="libs\/pdf/.test(idx), 'index.html lädt pdf.js nicht beim Start');
  check(!/<\/script/i.test(read('libs/pdf.min.js')) && !/<\/script/i.test(read('libs/pdf.worker.min.js')), 'pdf.js enthält keine Zeichenfolge, die das Einbetten abbricht');
  check(/HeftPdf\.nachRender\(\)/.test(K) && /HeftPdf\.waehlen\(\)/.test(K) && /HeftPdf\.init\(\)/.test(U), 'Einzelansicht meldet sich bei HeftPdf, Knopf in der Heft-Karte, Start in utils.js');
  check(/classList\.remove\('hp-dialog'\)/.test(APP_SRC), 'closeModal nimmt die Dialogklasse zurück');
  check(/body\.hp-ziehen::after/.test(css) && /\.hp-code\.an/.test(css) && /\.modal\.hp-dialog/.test(css), 'Stile für Ablagefläche, Codes und Vorschau');
  check(!/fetch\(|XMLHttpRequest|https?:\/\//.test(HP_SRC), 'heft-pdf.js lädt nichts aus dem Netz');
  check(/isEvalSupported: false/.test(HP_SRC) && /disableFontFace: true/.test(HP_SRC), 'pdf.js läuft ohne eval und ohne Schriften in die Seite zu laden');
  const dist = path.join(ROOT, 'dist/berichtsheftkontrolle.html');
  if (fs.existsSync(dist)) {
    const d = fs.readFileSync(dist, 'utf8');
    check(/<script type="text\/plain" id="bhkPdfKern">/.test(d) && /<script type="text\/plain" id="bhkPdfWorker">/.test(d) && /const HeftPdf = \{/.test(d), 'Gebaute Datei enthält PDF-Leser (als Text) und das Modul');
  }
}

console.log(`\n${ok} bestanden, ${fehler} fehlgeschlagen`);
process.exit(fehler ? 1 : 0);
