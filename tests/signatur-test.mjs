// ═══════════════════════════════════════════════════════════════════
//  E-Mail-Signatur mit Verweisen, Logo und Linien: Auszeichnung im
//  Signaturtext → Textfassung (E-Mail-Link, Kopieren) und HTML-Fassung
//  (Outlook-Entwürfe), Logo als eingebettetes Bild, Migration der Vorgabe
//  Ausführen:  node tests/signatur-test.mjs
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
sandbox.KontrolleHandler = { activePruefer: 'Sig, Tina' };
const { __App: App, Workflows } = sandbox;
App.db = db; App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {}; App.openModal = () => {}; App.closeModal = () => {};
App._heuteIso = () => '2026-12-18';
App.migrateDB();
App.currentUser = 'Sig, Tina';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ FEHLER: ' + m); } };
const b64 = (eml, nr) => Buffer.from(eml.split('Content-Transfer-Encoding: base64\r\n\r\n')[nr].split('\r\n\r\n')[0].split('\r\n--')[0].replace(/\r\n/g, ''), 'base64').toString('utf8');

// Erfundene Signatur mit allen Auszeichnungen
const SIG = `Mit freundlichen Grüßen
Tina Sig

[Logo]
---
**Tina Sig** Ausbildungsberatung 🌻
Musterstraße 1

Telefon: (+49) 761 208-0000
Mobil: 0171 2345678
Fax: 0761 208-9999
E-Mail: tina.sig@example.org oder postfach@example.org
Internet: [www.example.org](https://www.example.org)
---
Netzwerke:
[Facebook](https://www.facebook.com/beispiel/) | [X](https://x.com/beispiel)
---
klein: Datenschutz: [auf unserer Internetseite](https://example.org/dse.pdf) oder auf Anfrage.`;
const SIG_TEXT = `Mit freundlichen Grüßen
Tina Sig

Tina Sig Ausbildungsberatung 🌻
Musterstraße 1

Telefon: (+49) 761 208-0000
Mobil: 0171 2345678
Fax: 0761 208-9999
E-Mail: tina.sig@example.org oder postfach@example.org
Internet: www.example.org

Netzwerke:
Facebook | X

Datenschutz: auf unserer Internetseite oder auf Anfrage.`;
db.run("INSERT INTO pruefer (name,email,signatur) VALUES ('Sig, Tina','tina.sig@example.org',?),('Schlicht, Sam','sam@example.org','Mit freundlichen Grüßen\nSam Schlicht\nReferat 31'),('Ohne, Otto','otto@example.org','')", [SIG]);

console.log('══ Textfassung (E-Mail-Link, Kopieren, Text-Teil des Entwurfs) ══');
{
  check(App.signaturText(SIG) === SIG_TEXT, 'Auszeichnung fällt weg: Verweise zeigen ihr Wort, Logo und Linien verschwinden, „klein:“ entfällt');
  check(App.signaturText('Zeile\r\n\r\n\r\n\r\nEnde  \n\n') === 'Zeile\n\nEnde' && App.signaturText('') === '' && App.signaturText(null) === '', 'Leerzeilen zusammengezogen, Ränder weg, leer bleibt leer');
  check(App.signaturText('Mit freundlichen Grüßen\nSam Schlicht\nReferat 31') === 'Mit freundlichen Grüßen\nSam Schlicht\nReferat 31', 'Eine schlichte Signatur bleibt, wie sie ist');
  check(App.signaturGestaltet(SIG) && !App.signaturGestaltet('Mit freundlichen Grüßen\nSam Schlicht\nwww.example.org') && App.signaturGestaltet('x\n---\ny') && App.signaturGestaltet('**fett**') && App.signaturGestaltet('[a](https://b.de)'), 'signaturGestaltet erkennt Auszeichnung');
  const body = App.mitSignatur('Sehr geehrte Damen und Herren,\n\nText.\n\nMit freundlichen Grüßen\nTina Sig\nRP Freiburg\n\nAnlage: Bogen', 'Sig, Tina');
  check(body === 'Sehr geehrte Damen und Herren,\n\nText.\n\nAnlage: Bogen\n\n' + SIG_TEXT + '\n', 'mitSignatur setzt die Textfassung ein (keine eckigen Klammern, keine Sternchen im E-Mail-Text)');
}

console.log('══ HTML-Fassung ══');
{
  const h = App.signaturHtml(SIG, { logo: 'cid' });
  check(/<a href="https:\/\/www\.example\.org" style="[^"]*text-decoration:underline">www\.example\.org<\/a>/.test(h) && /<a href="https:\/\/www\.facebook\.com\/beispiel\/"[^>]*>Facebook<\/a> \| <a href="https:\/\/x\.com\/beispiel"[^>]*>X<\/a>/.test(h), 'Verweise [Text](Adresse) werden zu Links');
  check(/<strong>Tina Sig<\/strong> Ausbildungsberatung 🌻/.test(h), '**fett** wird fett, das Emoji bleibt');
  check(/<a href="mailto:tina\.sig@example\.org"[^>]*>tina\.sig@example\.org<\/a> oder <a href="mailto:postfach@example\.org"/.test(h), 'E-Mail-Adressen werden von selbst zu Verweisen');
  check(/Telefon: <a href="tel:\+497612080000"[^>]*>\(\+49\) 761 208-0000<\/a>/.test(h) && /Mobil: <a href="tel:\+491712345678"[^>]*>0171 2345678<\/a>/.test(h) && /Fax: 0761 208-9999/.test(h) && !/tel:[^"]*9999/.test(h), 'Telefon und Mobil als tel-Verweis (0… → +49…), Fax nicht');
  check((h.match(/<table role="presentation" width="355"/g) || []).length === 3 && /border-top:1px solid #2A2623/.test(h), 'Drei Trennlinien als Tabellen (Outlook)');
  check(/<p style="[^"]*font-size:12px[^"]*color:#56524E">Datenschutz: <a href="https:\/\/example\.org\/dse\.pdf"[^>]*>auf unserer Internetseite<\/a> oder auf Anfrage\.<\/p>/.test(h) && !/klein:/.test(h), '„klein:“ → kleinere, leisere Schrift (nicht unter 12 px)');
  check(!/<img/.test(h) && !/\[Logo\]/.test(h), 'Ohne Logo in der App: kein Bild, kein Platzhalter-Rest');
  check(!/\[[^\]]+\]\(/.test(h) && !/\*\*/.test(h) && !/---/.test(h), 'Keine Reste der Auszeichnung im HTML');
  check(/Mit freundlichen Grüßen<br>Tina Sig<\/p>/.test(h) && /Musterstraße 1<\/p>/.test(h), 'Zeilen eines Blocks mit Umbruch, Leerzeile = neuer Absatz');
  // Sicherheit: alles andere wird maskiert, nur http(s), mailto und tel werden Verweise
  const boese = App.signaturHtml('<script>alert(1)</script>\n[klick](javascript:alert(1))\n[ok](https://a.de/"onmouseover="x)\n**<b>**', {});
  check(!/<script>/.test(boese) && /&lt;script&gt;/.test(boese) && !/href="javascript:/.test(boese) && !/"onmouseover="/.test(boese) && /<strong>&lt;b&gt;<\/strong>/.test(boese), 'HTML im Signaturtext wird maskiert, javascript:-Adressen werden kein Verweis');
  // mit Logo
  App._sigLogo = { dataUrl: 'data:image/png;base64,AAAA', bytes: new Uint8Array([137, 80, 78, 71]), breite: 212, hoehe: 51, name: 'rpf-logo.png', typ: 'image/png' };
  const mit = App.signaturHtml(SIG, { logo: 'cid' }), vorschau = App.signaturHtml(SIG, { logo: true });
  check(/<img src="cid:bhk-logo@rpf" width="212" height="51" alt="Baden-Württemberg – Regierungspräsidium Freiburg"/.test(mit) && mit.indexOf('<img') < mit.indexOf('<table'), 'Mit Logo: eingebettetes Bild (cid) an der Stelle von [Logo], mit Alternativtext');
  check(/<img src="data:image\/png;base64,AAAA"/.test(vorschau) && App.signaturVorschau('<img src="cid:bhk-logo@rpf">') === '<img src="data:image/png;base64,AAAA">', 'Vorschau im Tool zeigt das Logo als data-URL');
  check(!/<img/.test(App.signaturHtml(SIG, {})), 'Ohne Wunsch kein Logo');
}

console.log('══ Entwurf (.eml) ══');
{
  const text = App.mitSignatur('Sehr geehrte Damen und Herren,\n\ndas Berichtsheft ist ohne Beanstandung.\n\nMit freundlichen Grüßen\nTina Sig', 'Sig, Tina');
  const sg = App.signaturIn(text);
  check(sg && sg.text === SIG_TEXT && text.slice(sg.von, sg.bis) === SIG_TEXT && sg.roh === SIG, 'signaturIn findet die Signatur im E-Mail-Text');
  check(App.signaturIn('Text ohne Signatur') === null && App.signaturIn('') === null, 'Ohne Signatur im Text: nichts');
  const html = Workflows._mailHtml('Betreff', text, '', ['Bogen.pdf']);
  check(/<p style="margin:0 0 12px 0">das Berichtsheft ist ohne Beanstandung\.<\/p>/.test(html) && /<a href="https:\/\/x\.com\/beispiel"/.test(html) && /cid:bhk-logo@rpf/.test(html) && !/Facebook \| X<\/p>/.test(html), '_mailHtml: Text davor wie bisher, die Signatur gestaltet statt als Textabsätze');
  check(html.indexOf('cid:bhk-logo@rpf') < html.indexOf('Anlagen (1)'), 'Anlagenliste steht nach der Signatur');
  const pdf = { name: 'Bogen.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]) };
  const e = App.emlErzeugen({ to: 'betrieb@example.org', subject: 'Betreff', body: text, html, anhaenge: [pdf] });
  const iMixed = e.indexOf('multipart/mixed'), iRel = e.indexOf('multipart/related; type="multipart/alternative"'), iAlt = e.indexOf('Content-Type: multipart/alternative'), iBild = e.indexOf('Content-ID: <bhk-logo@rpf>'), iPdf = e.indexOf('filename="Bogen.pdf"');
  check(iMixed > 0 && iRel > iMixed && iAlt > iRel && iBild > iAlt && iPdf > iBild, 'Aufbau wie Outlook: mixed → related → alternative (Text, HTML) → Logo eingebettet → Anhang');
  check(/Content-Type: image\/png; name="rpf-logo\.png"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <bhk-logo@rpf>\r\nContent-Disposition: inline; filename="rpf-logo\.png"/.test(e), 'Logo als inline-Teil mit Content-ID (nicht in der Anhangsleiste)');
  const grenzen = [...e.matchAll(/boundary="([^"]+)"/g)].map(m => m[1]);
  check(grenzen.length === 3 && grenzen.every(g => e.includes('--' + g + '--')), 'Alle drei Grenzen sauber geschlossen');
  check(b64(e, 1) === text && !/\[Logo\]|\]\(https/.test(b64(e, 1)), 'Text-Teil: die Textfassung ohne Auszeichnung');
  const ohneAnhang = App.emlErzeugen({ to: 'a@example.org', subject: 'x', body: text, html });
  check(!/multipart\/mixed/.test(ohneAnhang) && /multipart\/related/.test(ohneAnhang) && /Content-ID: <bhk-logo@rpf>/.test(ohneAnhang), 'Ohne Anhang: related um die beiden Fassungen');
  // Aufrufer ohne HTML-Fassung (Rundmail, Brief-Editor): sie entsteht aus dem Text
  const auto = App.emlErzeugen({ to: 'a@example.org', bcc: ['b@example.org'], subject: 'Rundmail', body: text });
  check(/multipart\/alternative/.test(auto) && /Content-ID: <bhk-logo@rpf>/.test(auto) && /x\.com\/beispiel/.test(b64(auto, 2)), 'Entwurf ohne eigene HTML-Fassung bekommt sie samt Signatur von selbst');
  const schlicht = App.mitSignatur('Hallo,\n\nText.\n\nMit freundlichen Grüßen\nX', 'Schlicht, Sam');
  check(!/multipart/.test(App.emlErzeugen({ to: 'a@example.org', subject: 'x', body: schlicht })), 'Schlichte Signatur ohne Auszeichnung: reiner Text-Entwurf wie bisher');
  check(!/multipart/.test(App.emlErzeugen({ to: 'a@example.org', subject: 'x', body: 'Ohne Signatur' })), 'Ohne Signatur: unverändert');
  // ohne Logo in der App: kein eingebettetes Bild, kein toter Verweis
  App._sigLogo = null;
  const h2 = Workflows._mailHtml('Betreff', text, '', []);
  const e2 = App.emlErzeugen({ to: 'a@example.org', subject: 'x', body: text, html: h2 });
  check(!/cid:/.test(h2) && !/multipart\/related/.test(e2) && /multipart\/alternative/.test(e2), 'Ohne Logo: kein Bild im HTML, kein related-Teil');
  App._sigLogo = undefined;
}

console.log('══ Vorgabe und Migration ══');
{
  const neu = App.SIGNATUR_VORGABEN['Hannes Pix'];
  const altText = App.signaturText(neu);
  check(/^\[Logo\]$/m.test(neu) && (neu.match(/^---$/gm) || []).length === 3 && /\*\*Hannes Pix\*\* Ausbildungsberatung/.test(neu) && /\[Facebook\]\(https:\/\/www\.facebook\.com\/RegierungspraesidiumFreiburg\/\) \| \[Instagram\]\(https:\/\/www\.instagram\.com\/regierungspraesidium_freiburg\/\) \| \[X\]\(https:\/\/x\.com\/RPFreiburg\)/.test(neu) && /^klein: Informationen zum Schutz/m.test(neu), 'Vorgabe trägt Logo, drei Linien, fetten Namen, die drei Netzwerke und den kleinen Datenschutzhinweis');
  check(/Facebook \| Instagram \| X\n\nInformationen zum Schutz personenbezogener Daten finden Sie auf unserer Internetseite oder postalisch auf Anfrage\.$/.test(altText) && /Internet: www\.rp-freiburg\.de\n\nDas Regierungspräsidium/.test(altText), 'Ihre Textfassung ist der bisherige Wortlaut');
  const lauf = (wert) => { db.run("INSERT OR IGNORE INTO pruefer (name) VALUES ('Hannes Pix')"); db.run("UPDATE pruefer SET signatur=? WHERE name='Hannes Pix'", [wert]); db.run("DELETE FROM einstellungen WHERE schluessel='signatur_vorgabe_v2'"); App.migrateDB(); return App.scalar("SELECT signatur FROM pruefer WHERE name='Hannes Pix'"); };
  check(lauf(altText) === neu, 'Wer die bisherige Text-Vorgabe trägt, bekommt die gestaltete Fassung');
  check(lauf('Eigene Signatur\nReferat 31') === 'Eigene Signatur\nReferat 31', 'Eine eigene Signatur bleibt unverändert');
  check((lauf('') || '') === '', 'Eine geleerte Signatur bleibt leer');
  const eigen = neu.replace('🌻', '🌳');
  check(lauf(eigen) === eigen, 'Eine schon gestaltete, angepasste Signatur bleibt');
  db.run("UPDATE pruefer SET signatur=? WHERE name='Hannes Pix'", [altText]); App.migrateDB();
  check(App.scalar("SELECT signatur FROM pruefer WHERE name='Hannes Pix'") === altText, 'Die Umstellung läuft nur einmal (wer danach zum Text zurückkehrt, behält ihn)');
  db.run("DELETE FROM pruefer WHERE name='Hannes Pix'");
}

console.log('══ Verdrahtung ══');
{
  const ST = read('src/js/modules/stammdaten.js'), W = read('src/js/modules/workflows.js'), C = read('src/css/styles.css');
  check(/id="mPrSignatur" rows="11" spellcheck="false" oninput="StammdatenTab\.signaturVorschau\(\)"/.test(ST) && /id="mPrSignaturVorschau" class="sig-vorschau"/.test(ST) && /_signaturVorschauHtml\(roh\) \{[\s\S]{0,300}App\.signaturHtml\(t, \{ logo: true \}\)/.test(ST), 'Prüfer-Dialog: Vorschau der Signatur, läuft beim Tippen mit');
  check(/<code>\[Text\]\(https:\/\/…\)<\/code> Verweis · <code>\*\*Text\*\*<\/code> fett · <code>---<\/code> Trennlinie · <code>\[Logo\]<\/code> Landeslogo · <code>klein: Text<\/code>/.test(ST), 'Dialog erklärt die fünf Auszeichnungen');
  check(/const inhalt = App\.signaturVorschau\(/.test(W) && /App\.signaturHtml\(sig\.roh, \{ logo: 'cid' \}\)/.test(W), 'Arbeitsliste: Vorschau zeigt das Logo, der Entwurf bettet es ein');
  check(/\.sig-vorschau \{/.test(C) && /\.sig-hilfe code \{/.test(C), 'Stile für Hilfe und Vorschau');
  check(/signatur_vorgabe_v2/.test(APP_SRC) && /emlErzeugen\(\{ to, cc, bcc, subject, body, html, anhaenge, replyTo, inline \}\)/.test(APP_SRC), 'Migration und eingebettete Bilder im Kern');
}

console.log(`\n═══ ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
