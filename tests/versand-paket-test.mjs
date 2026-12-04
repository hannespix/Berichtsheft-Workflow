// ═══════════════════════════════════════════════════════════════════
//  Versandpaket für Outlook: Paket im Arbeitsordner (je Empfänger ein
//  Ordner mit Text und NUR den eigenen Anhängen, Liste zuletzt),
//  Rückmeldung des Makros (gesendet.txt) → Status und Versandnachweis,
//  Probelauf, Auslassen schon gesendeter E-Mails, Verwerfen, Makrotext.
//  Ausführen:  node tests/versand-paket-test.mjs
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
const sandbox = {
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: (k) => (k in speicher ? speicher[k] : null), setItem(k, v) { speicher[k] = String(v); }, removeItem(k) { delete speicher[k]; } },
  location: { protocol: 'http:', pathname: '/', host: '' },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: { push() {}, clear() {} },
  esc: (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
  todayStr: () => '2026-09-20', dateStr: (d) => d.toISOString().slice(0, 10),
  addDaysStr: (n) => { const d = new Date('2026-09-20T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '',
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(read('libs/pizzip.js'), sandbox, { filename: 'pizzip.js' });
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
vm.runInContext(read('src/js/modules/workflows.js') + '\n;globalThis.Workflows = Workflows;', sandbox, { filename: 'workflows.js' });
vm.runInContext(read('src/js/modules/versand-paket.js') + '\n;globalThis.VersandPaket = VersandPaket;', sandbox, { filename: 'versand-paket.js' });
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
const { __App: App, Workflows, VersandPaket } = sandbox;
const toasts = [];
App.db = db; App.toast = (m, t) => { toasts.push({ m: String(m), t }); }; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.showLoading = () => {}; App.hideLoading = () => {}; App.ladeText = () => {};
App.migrateDB();
App.currentUser = 'Muster, Max';
let modal = null; App.openModal = (t, b, f) => { modal = { t, b, f }; }; App.closeModal = () => {};
let frage = [], antwort = true; App.confirm = async (text) => { frage.push(String(text)); return antwort; };
let promptWert = ''; App.prompt = async () => promptWert;

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

// ── Arbeitsordner im Speicher (File System Access API) ──
const schreibfolge = [];
let schreibFehlerBei = null;
const ordner = (name, pfad) => {
  const kinder = new Map();
  return {
    kind: 'directory', name, _kinder: kinder,
    async getDirectoryHandle(n, o = {}) {
      if (!kinder.has(n)) { if (!o.create) { const e = new Error('nicht gefunden'); e.name = 'NotFoundError'; throw e; } kinder.set(n, ordner(n, pfad + n + '/')); }
      const k = kinder.get(n); if (k.kind !== 'directory') throw new Error('TypeMismatch'); return k;
    },
    async getFileHandle(n, o = {}) {
      if (!kinder.has(n)) { if (!o.create) { const e = new Error('nicht gefunden'); e.name = 'NotFoundError'; throw e; } kinder.set(n, datei(n, pfad + n)); }
      const k = kinder.get(n); if (k.kind !== 'file') throw new Error('TypeMismatch'); return k;
    },
    async *entries() { for (const [n, h] of kinder) yield [n, h]; },
    async removeEntry(n) { kinder.delete(n); },
  };
};
const datei = (name, pfad) => {
  const h = { kind: 'file', name, bytes: new Uint8Array(0),
    async createWritable() {
      if (schreibFehlerBei && schreibFehlerBei.test(pfad)) throw new Error('Netzlaufwerk nicht erreichbar');
      let neu = new Uint8Array(0);
      return { async write(b) { neu = b instanceof Uint8Array ? b : new TextEncoder().encode(String(b)); }, async close() { h.bytes = neu; schreibfolge.push(pfad); } };
    },
    async getFile() { return { async arrayBuffer() { return h.bytes.buffer.slice(h.bytes.byteOffset, h.bytes.byteOffset + h.bytes.byteLength); } }; },
  };
  return h;
};
const wurzel = ordner('Arbeitsordner', '');
App.dirHandle = wurzel; App.demoMode = false;
const versand = () => wurzel._kinder.get('Versand');
const pakete = () => [...versand()._kinder.entries()].filter(([, h]) => h.kind === 'directory').map(([n, h]) => ({ n, h })).sort((a, b) => (a.n < b.n ? -1 : 1));
const text = (h) => VersandPaket.text(h.bytes);

// ── Testbestand: Termin 900 durchgeführt, zwei Betriebe mit E-Mail, einer ohne ──
db.run(`INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg, Hauptstelle','Freiburg')`);
db.run(`INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)`);
db.run(`INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2a')`);
db.run(`INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')`);
db.run(`INSERT INTO einstellungen (schluessel,wert) VALUES ('rp_adresse_post','Regierungspräsidium Freiburg\nAbt. 3'),('rp_email','berichtsheft@rpf.bwl.de')`);
db.run(`INSERT INTO betriebe (id,name,betriebsnummer,email,ansprechpartner) VALUES (21,'Gärtnerei Mail & Söhne','B-21','mail@example.org','Frau Grün'),(22,'Gärtnerei Brief','B-22','',''),(23,'Baumschule Tanne','B-23','tanne@example.org','')`);
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt,ibykus_id,email) VALUES
  (901,'Eins','Erik',1,1,1,21,'2024-09-01','2027-08-31','93','IB-901','erik.eins@example.org'),
  (902,'Zwei','Zoe',1,1,1,21,'2024-09-01','2027-08-31','93','IB-902',''),
  (903,'Drei','Dora',1,1,1,22,'2024-09-01','2027-08-31','93','IB-903','dora@example.org'),
  (904,'Vier','Vera',1,1,1,23,'2024-09-01','2027-08-31','93','IB-904','')`);
db.run(`INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (900,1,'2026-09-16','Muster, Max','durchgefuehrt','schulkontrolle')`);
db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (900,901),(900,902),(900,903),(900,904)`);
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (9001,900,901,'post_an_rp',1),(9002,900,902,'in_ordnung',1),(9003,900,903,'in_ordnung',1),(9004,900,904,'in_ordnung',1)`);
db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (901,2,40,'A,F',0,1)`);
db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (950,9001,901,'post_an_rp','2026-09-26','offen')`);
App.invalidateTerminCache();
// Bögen und Checkliste ohne PDF-Bibliothek: je Azubi ein eigener, erkennbarer Inhalt
sandbox.PDFExport = { bogenBytes: (terminId, sid) => ({ name: `BH-Durchsicht_${sid === 901 ? 'Maengel' : 'OK'}_Azubi${sid}.pdf`, bytes: new Uint8Array([37, 80, 68, 70, sid % 256]) }) };
Workflows.checklisteBytes = (idx) => ({ name: `Checkliste_Nacharbeit_${idx}.pdf`, bytes: new Uint8Array([37, 80, 68, 70, 1]) });

console.log('══ Kodierung und Liste ══');
{
  const b = VersandPaket.utf16('Äpfel\t€ 😀\r\n');
  check(b[0] === 0xFF && b[1] === 0xFE && b.length === 2 + 'Äpfel\t€ 😀\r\n'.length * 2, 'UTF-16LE mit Marke FF FE (so liest das Makro die Bytes direkt in einen String)');
  check(VersandPaket.text(b) === 'Äpfel\t€ 😀\r\n', 'Hin und zurück ohne Verlust (Umlaute, Euro, Emoji)');
  check(VersandPaket.text(new TextEncoder().encode('\uFEFF001\r\n')) === '001\r\n', 'UTF-8-Merkdateien werden ebenfalls gelesen');
  check(VersandPaket._feld('Betreff\tmit\r\nUmbruch ') === 'Betreff mit Umbruch', 'Felder der Liste: keine Tabulatoren, keine Zeilenumbrüche');
}

console.log('══ Paket zusammenstellen ══');
Workflows.emailBetriebIndividuell(900);
{
  check(/id="versandBox"/.test(modal.b) && /Versandpaket schreiben \(4 E-Mails\)/.test(modal.b) && /Probelauf: 3 an mich/.test(modal.b) && /Einrichtung \(einmalig\)/.test(modal.b), 'E-Mail-Liste zeigt die Versand-Box mit der Zahl der E-Mails (2 Betriebe + 2 Azubis)');
  check(/BerichtsheftVersand/.test(modal.b) && /Outlook-Entwürfe \(ZIP\)/.test(modal.f), 'Hinweistext nennt das Makro; der bisherige ZIP-Weg bleibt');
  const p = VersandPaket.paket({ jetzt: new Date(2026, 8, 20, 9, 5, 7) });
  check(p.mails.length === 4 && p.mails.map(m => m.art).join('') === 'BAAB', 'Je Empfänger genau eine E-Mail: Betrieb, sein Azubi mit eigener Adresse, Azubi des Betriebs ohne Adresse, zweiter Betrieb');
  check(p.mails.every(m => m.an && !/[;,]/.test(m.an)), 'Jede E-Mail hat genau EINEN Empfänger');
  check(p.name === '2026-09-20_090507_T900' && p.modus === 'SENDEN', `Paketname mit Zeit und Termin (kurz – Pfadlänge): ${p.name}`);
  const [b1, a1, a2, b2] = p.mails;
  check(b1.an === 'mail@example.org' && b1.schluessel === '21' && b1.typ === 'betrieb_maengel' && b1.wv.join() === '950', 'Betrieb: Adresse, Schlüssel, Vorlage und die offene Wiedervorlage für den Versandnachweis');
  check(b1.dateien.map(d => d.name).join() === 'BH-Durchsicht_Maengel_Azubi901.pdf,BH-Durchsicht_OK_Azubi902.pdf,Checkliste_Nacharbeit_0.pdf', 'Betrieb bekommt die Bögen ALLER seiner Azubis und die Checkliste');
  check(b1.dateien.map(d => d.datei).join() === 'a1.pdf,a2.pdf,a3.pdf', 'Im Paket heißen die Anhänge kurz a1.pdf, a2.pdf … (Pfadlänge) – der richtige Name steht in anhang.txt');
  check(a1.an === 'erik.eins@example.org' && a1.schluessel === '901' && a1.dateien.length === 1 && a1.dateien[0].name === 'BH-Durchsicht_Maengel_Azubi901.pdf' && a1.wv.length === 0, 'Azubi bekommt NUR den eigenen Bogen');
  check(!/Zwei|Zoe/.test(a1.html + a1.text), 'In der E-Mail an den Azubi steht nichts über die Kollegin im selben Betrieb');
  check(a2.an === 'dora@example.org' && a2.dateien.length === 1 && a2.dateien[0].name === 'BH-Durchsicht_OK_Azubi903.pdf' && !p.mails.some(m => /Brief/.test(m.name)), 'Betrieb ohne E-Mail bekommt keine E-Mail (→ Brief); seine Azubi mit eigener Adresse bekommt ihre mit dem eigenen Bogen');
  check(b2.an === 'tanne@example.org' && b2.typ === 'betrieb_ok' && b2.wv.length === 0, 'Betrieb ohne Beanstandung: Bestätigung, kein Versandnachweis nötig');
  check(b1.ordner === '001_B_Gaertnerei_M' && /^002_A_Eins_Erik$/.test(a1.ordner), `Ordner je E-Mail, kurz gehalten: ${b1.ordner}, ${a1.ordner}`);
  // Pfadlänge (Feldfall: Arbeitsordner 134 Zeichen tief, Schreiben brach mit „not found“ ab)
  const lang = 'BH-Durchsicht_Maengel_Haas_Stefan_Justus-von-Liebig-Schule_Baumschu._W2027___Gemüseba._S2026_20251112.pdf';
  check(VersandPaket.kurzName(lang) === lang.replace('ü', 'ue'), 'Üblicher langer Bogen-Name bleibt in der E-Mail vollständig (nur ohne Umlaut)');
  const sehrLang = 'BH-Durchsicht_Maengel_Haas_Stefan_' + 'Sehr-lange-Schule_'.repeat(6) + '20251112.pdf';
  const kurz = VersandPaket.kurzName(sehrLang);
  check(kurz.length === 120 && /^BH-Durchsicht_Maengel_Haas_Stefan_/.test(kurz) && /_20251112\.pdf$/.test(kurz) && !/[^\x20-\x7E]/.test(kurz), `Überlanger Name auf 120 Zeichen, Anfang und Datum bleiben: …${kurz.slice(-30)}`);
  check(VersandPaket.kurzName('Checkliste_Nacharbeit_Gärtnerei_2026.pdf') === 'Checkliste_Nacharbeit_Gaertnerei_2026.pdf', 'Kurze Namen bleiben (nur ohne Umlaute)');
  check(VersandPaket.laengsterPfad(p) === p.name.length + 1 + b1.ordner.length + 1 + 'anhang.txt'.length && VersandPaket.laengsterPfad(p) <= 60, `Längster Pfad im Paket: ${VersandPaket.laengsterPfad(p)} Zeichen – unabhängig von den Namen der Anhänge`);
  check(VersandPaket.terminKennung(900) === '900' && /^x[0-9a-z]{9,11}$/.test(VersandPaket.terminKennung(3592615384540673)) && VersandPaket.terminKennung(3592615384540673) !== VersandPaket.terminKennung(3592615384540674), `Lange Termin-Kennungen stehen kurz im Paketnamen: ${VersandPaket.terminKennung(3592615384540673)}`);
  // Mit dem Pfad aus dem Feldfall bleibt alles weit unter der Grenze von Windows
  const feld = 'P:\\Ausbildung Agrar\\Ausbildung Gärtner\\31B 8412.55-3 Azubi Gärtner\\07 Berichtsheft\\Berichtsheftkontrolle Workflow Pix_11_2026\\Versand';
  const feldPaket = '2026-12-04_101502_T' + VersandPaket.terminKennung(3592615384540673) + '_Probe';
  check(feld.length + 1 + feldPaket.length + 1 + b1.ordner.length + 1 + 'anhang.txt'.length < 220, `Feldfall: ${feld.length + 1 + feldPaket.length + 1 + b1.ordner.length + 1 + 'anhang.txt'.length} Zeichen statt über 260`);
  check(/<table/.test(b1.html) && /Sehr geehrte/.test(b1.text), 'HTML-Fassung mit Tabellen und Textfassung');
  const man = VersandPaket.manifest(p).split('\r\n');
  check(man[0] === 'BHK-VERSAND\t1' && man[1] === 'MAKRO\t3' && /^TITEL\tBS Freiburg, Hauptstelle – 16\.09\.2026$/.test(man[2]) && man[3] === 'MODUS\tSENDEN', 'Kopf der Liste: Kennung, Makro-Fassung, Titel, Modus');
  check(man.includes('ANTWORT\t' + App.antwortEmail()) && App.antwortEmail().includes('@'), 'Antwortadresse (Funktionspostfach) steht in der Liste');
  const zeile = man.find(z => z.startsWith('MAIL\t001')).split('\t');
  check(zeile.length === 10 && zeile[2] === b1.ordner && zeile[3] === 'mail@example.org' && zeile[5] === '3' && zeile[6] === 'B' && zeile[7] === '21' && zeile[8] === 'betrieb_maengel' && zeile[9] === '950', 'MAIL-Zeile: Nummer, Ordner, Empfänger, Betreff, Zahl der Anhänge, Art, Schlüssel, Vorlage, Wiedervorlagen');
  check(man.filter(z => z.startsWith('MAIL\t')).every(z => z.split('\t').length === 10), 'Jede MAIL-Zeile hat zehn Felder (kein Tabulator aus Betreff oder Name)');
  const d = VersandPaket.dateien(p);
  check(d[d.length - 1].name === 'versand.txt' && d[d.length - 1].ordner === '' && d.filter(x => x.name === 'versand.txt').length === 1, 'Die Liste versand.txt steht als LETZTE Datei – das Makro sieht kein halbes Paket');
  check(d.filter(x => x.name === 'mail.htm').length === 4 && d.filter(x => x.name === 'mail.txt').length === 4 && d.filter(x => x.name === 'anhang.txt').length === 4 && d.length === 4 * 3 + 3 + 1 + 1 + 2 + 1, 'Je E-Mail mail.htm, mail.txt, die Anhänge und ihre Liste anhang.txt');
  check(VersandPaket.text(d.find(x => x.ordner === b1.ordner && x.name === 'anhang.txt').bytes) === 'a1.pdf\tBH-Durchsicht_Maengel_Azubi901.pdf\r\na2.pdf\tBH-Durchsicht_OK_Azubi902.pdf\r\na3.pdf\tCheckliste_Nacharbeit_0.pdf\r\n', 'anhang.txt: Datei im Paket, Tabulator, Name in der E-Mail');
  check(/\r\n/.test(VersandPaket.text(d.find(x => x.name === 'mail.txt').bytes)) && !/[^\r]\n/.test(VersandPaket.text(d.find(x => x.name === 'mail.txt').bytes)), 'Textfassung mit Windows-Zeilenenden');
  // zwei Anhänge gleichen Namens bleiben beide erhalten
  const alt = sandbox.PDFExport.bogenBytes;
  sandbox.PDFExport.bogenBytes = (t, sid) => ({ name: 'BH-Durchsicht_OK_Meier_Kim.pdf', bytes: new Uint8Array([sid % 256]) });
  const pd = VersandPaket.paket({});
  check(pd.mails[0].dateien[0].name === 'BH-Durchsicht_OK_Meier_Kim.pdf' && pd.mails[0].dateien[1].name === 'BH-Durchsicht_OK_Meier_Kim_2.pdf', 'Gleichnamige Anhänge im selben Ordner bekommen einen Zusatz');
  sandbox.PDFExport.bogenBytes = alt;
}

console.log('══ Paket in den Arbeitsordner schreiben ══');
let erstes = null;
{
  toasts.length = 0; schreibfolge.length = 0;
  erstes = await VersandPaket.erzeugen({ jetzt: new Date(2026, 8, 20, 9, 5, 7) });
  check(erstes && erstes.mails.length === 4 && pakete().length === 1 && pakete()[0].n === erstes.name, 'Ein Paket unter Versand/<Paket>/');
  const pk = pakete()[0].h;
  check([...pk._kinder.keys()].join() === [...erstes.mails.map(m => m.ordner), 'versand.txt'].join(), 'Je E-Mail ein Unterordner, dazu versand.txt');
  const o1 = pk._kinder.get(erstes.mails[0].ordner), o2 = pk._kinder.get(erstes.mails[1].ordner);
  check([...o1._kinder.keys()].sort().join() === 'a1.pdf,a2.pdf,a3.pdf,anhang.txt,mail.htm,mail.txt', 'Ordner des Betriebs: Text, seine drei Anhänge und ihre Liste');
  check([...o2._kinder.keys()].sort().join() === 'a1.pdf,anhang.txt,mail.htm,mail.txt' && o2._kinder.get('a1.pdf').bytes[4] === 901 % 256 && text(o2._kinder.get('anhang.txt')) === 'a1.pdf\tBH-Durchsicht_Maengel_Azubi901.pdf\r\n', 'Ordner des Azubis: Text und nur der eigene Bogen (Inhalt unverändert)');
  const iManifest = schreibfolge.findIndex(x => x.endsWith('/versand.txt')), iLetzteMail = Math.max(...schreibfolge.map((x, i) => (/\/\d{3}_[AB]_/.test(x) ? i : -1)));
  check(iManifest > iLetzteMail, 'versand.txt wird nach allen E-Mail-Dateien geschrieben');
  check(/^BHK-VERSAND\t1\r\n/.test(text(pk._kinder.get('versand.txt'))) && pk._kinder.get('versand.txt').bytes[0] === 0xFF, 'versand.txt in UTF-16 mit Kennung');
  check(/<table/.test(text(o1._kinder.get('mail.htm'))), 'mail.htm enthält die HTML-Fassung');
  check(versand()._kinder.has('Makro_BerichtsheftVersand.txt') && /Public Sub BerichtsheftVersand\(\)/.test(text(versand()._kinder.get('Makro_BerichtsheftVersand.txt'))) && versand()._kinder.has('LIESMICH.txt'), 'Makro und LIESMICH liegen im Ordner Versand');
  check(toasts.some(t => /Versandpaket geschrieben – 4 E-Mail\(s\)/.test(t.m) && /Alt\+F8/.test(t.m)), 'Meldung nennt die Zahl und den nächsten Schritt in Outlook');
  const d = Workflows._individualData;
  check(d.versand['B:21'].status === 'WARTET' && d.versand['A:901'].status === 'WARTET' && !d.status[0], 'Stand: alle warten auf das Makro – noch nichts als erledigt vermerkt');
  check(/wartet auf das Outlook-Makro/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Zeile des Betriebs sagt „wartet auf das Outlook-Makro“');
  check(/4 warten auf Outlook/.test(VersandPaket.boxHtml()) && /Alt\+F8 → „BerichtsheftVersand“/.test(VersandPaket.boxHtml()) && /VersandPaket\.verwerfen\(/.test(VersandPaket.boxHtml()), 'Box zeigt das Paket, den nächsten Schritt und „Verwerfen“');
  check(App.scalar('SELECT COALESCE(mahnstufe,0) FROM wiedervorlagen WHERE id=950') === 0, 'Kein Versandnachweis, solange Outlook nichts gesendet hat');
}

console.log('══ Rückmeldung des Makros einlesen ══');
{
  const pk = pakete()[0].h;
  // Das Makro hat drei gesendet, die vierte scheiterte
  const prot = `001\tOK\t2026-09-20 09:10:01\t\r\n002\tOK\t2026-09-20 09:10:03\t\r\n003\tOK\t2026-09-20 09:10:04\t\r\n004\tFEHLER\t2026-09-20 09:10:05\tFehler -2147467259: Empfänger unbekannt\r\n`;
  (await pk.getFileHandle('gesendet.txt', { create: true })).bytes = VersandPaket.utf16(prot);
  let r = await VersandPaket.einlesen(900);
  const d = Workflows._individualData;
  check(r.neu === 3, 'Drei neu gesendete E-Mails übernommen');
  check(d.status[0] && d.status[0].outlook === 'OK' && d.status[0].zeit === '20.09. 09:10' && d.statusAzubi['0_0'].outlook === 'OK' && d.statusAzubi['1_0'].outlook === 'OK' && !d.status[1], 'Betrieb und Azubis: „über Outlook gesendet“ mit Zeit; der Betrieb ohne Adresse bleibt offen (Brief)');
  const z = Workflows._betriebMailZeile(d.betriebe[0], 0);
  check(/✓ über Outlook gesendet 20\.09\. 09:10/.test(z) && (z.match(/über Outlook gesendet/g) || []).length === 2, 'Zeile zeigt den Versand an Betrieb und Azubi');
  const idxTanne = d.betriebe.findIndex(g => g.name === 'Baumschule Tanne');
  check(!d.status[idxTanne] && /Outlook meldet einen Fehler: Fehler -2147467259: Empfänger unbekannt/.test(Workflows._betriebMailZeile(d.betriebe[idxTanne], idxTanne)), 'Fehler steht mit Grund an der Zeile, die E-Mail bleibt offen');
  const wv = App.query('SELECT mahnstufe, versand_datum, versand_art FROM wiedervorlagen WHERE id=950')[0];
  check(wv.mahnstufe === 1 && wv.versand_datum === '2026-09-20' && wv.versand_art === 'email', 'Versandnachweis an der Wiedervorlage des Betriebs');
  check(App.scalar("SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=950 AND notiz LIKE '%über Outlook gesendet%'") === 1, 'Notiz „über Outlook gesendet“ im Verlauf');
  check(text(pk._kinder.get('eingelesen.txt')).trim().split(/\r?\n/).join() === '001,002,003', 'eingelesen.txt merkt, was übernommen ist');
  r = await VersandPaket.einlesen(900);
  check(r.neu === 0 && App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=950') === 1, 'Zweites Einlesen vermerkt nichts doppelt');
  check(VersandPaket.offeneZahl() === 1 && /Versandpaket schreiben \(1 E-Mail\)/.test(VersandPaket.boxHtml()) && /3 gesendet/.test(VersandPaket.boxHtml()) && /1 mit Fehler/.test(VersandPaket.boxHtml()) && /Fehler anzeigen \(1\)/.test(VersandPaket.boxHtml()), 'Box: 3 gesendet, 1 mit Fehler, noch 1 E-Mail offen');
  check(App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900') == null || App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900') === '', 'Termin noch nicht nachbereitet (ein Betrieb offen)');
  // Erneutes Öffnen der Liste behält den Stand
  Workflows.emailBetriebIndividuell(900);
  await new Promise(r2 => setImmediate(r2));
  check(Workflows._individualData.status[0].outlook === 'OK' && /über Outlook gesendet/.test(modal.b), 'Nach dem erneuten Öffnen der Liste steht der Versand weiter da');
}

console.log('══ Zweites Paket: schon Gesendete auslassen, altes ersetzen ══');
{
  toasts.length = 0;
  const p2 = await VersandPaket.erzeugen({ jetzt: new Date(2026, 8, 20, 9, 30, 0) });
  check(p2.mails.length === 1 && p2.mails[0].an === 'tanne@example.org' && p2.uebersprungen === 3, 'Neues Paket enthält nur die noch nicht gesendete E-Mail');
  check(toasts.some(t => /3 schon gesendete ausgelassen/.test(t.m)), 'Meldung nennt die ausgelassenen');
  const [alt, neu] = pakete();
  check(alt.h._kinder.has('verworfen.txt') && /ersetzt durch/.test(text(alt.h._kinder.get('verworfen.txt'))) && !neu.h._kinder.has('verworfen.txt'), 'Das alte Paket mit der offenen E-Mail ist verworfen – sie geht nicht doppelt hinaus');
  const stand = await VersandPaket.standLaden(900);
  check(stand.pakete.length === 2 && stand.pakete[0].offen === 0 && stand.pakete[1].offen === 1 && stand.status['B:21'].status === 'OK' && stand.status['B:23'].status === 'WARTET', 'Stand: Gesendetes bleibt gesendet, die offene wartet im neuen Paket');
  // Makro sendet die letzte: Termin gilt als nachbereitet
  (await neu.h.getFileHandle('gesendet.txt', { create: true })).bytes = VersandPaket.utf16('001\tFEHLER\t2026-09-20 09:31:00\tkurz weg\r\n001\tOK\t2026-09-20 09:32:00\t\r\n');
  const r = await VersandPaket.einlesen(900);
  const d = Workflows._individualData, i = d.betriebe.findIndex(g => g.name === 'Baumschule Tanne');
  check(r.neu === 1 && d.status[i].outlook === 'OK' && d.versand['B:23'].status === 'OK', 'Fehlversuch und späterer Erfolg im Protokoll: es gilt „gesendet“');
  check(!!App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900'), 'Alle Betriebe mit E-Mail erledigt → Termin nachbereitet');
  check(VersandPaket.offeneZahl() === 0, 'Nichts mehr offen');
  // Alles gesendet: Rückfrage, dann alle noch einmal
  frage = []; antwort = false;
  check((await VersandPaket.erzeugen({})) === null && /schon über Outlook gesendet/.test(frage[0] || '') && pakete().length === 2, 'Alles gesendet: Rückfrage – „Nein“ schreibt kein Paket');
  antwort = true;
  const p3 = await VersandPaket.erzeugen({ jetzt: new Date(2026, 8, 20, 10, 0, 0) });
  check(p3.mails.length === 4 && pakete().length === 3, '„Alle noch einmal“ schreibt ein volles Paket');
  await VersandPaket.verwerfen(p3.name);
  check(pakete()[2].h._kinder.has('verworfen.txt') && /verworfen/.test(VersandPaket.boxHtml()), '„Verwerfen“ legt verworfen.txt ins Paket (das Makro übergeht es)');
  check(Workflows._individualData.versand['B:21'].status === 'OK', 'Verworfenes Paket ändert nichts am Stand „gesendet“');
}

console.log('══ Probelauf, Entwürfe, Fehler, ohne Ordner ══');
{
  toasts.length = 0;
  const vorher = App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen');
  const pp = await VersandPaket.erzeugen({ probe: true, jetzt: new Date(2026, 8, 20, 11, 0, 0) });
  check(pp.probe && pp.mails.length === 3 && pp.mails.every(m => m.an === 'max.muster@rpf.bwl.de' && /^\[Probelauf\] /.test(m.betreff) && m.wv.length === 0), 'Probelauf: höchstens drei E-Mails, alle an die eigene Adresse, Betreff „[Probelauf] …“');
  check(/_T900_Probe$/.test(pp.name) && /^PROBE\t1$/m.test(VersandPaket.manifest(pp)) && /Probelauf – geht nur an Sie/.test(pp.titel), 'Paket ist als Probelauf gekennzeichnet');
  const probe = pakete().find(x => x.n === pp.name).h;
  (await probe.getFileHandle('gesendet.txt', { create: true })).bytes = VersandPaket.utf16('001\tOK\t2026-09-20 11:01:00\t\r\n002\tOK\t2026-09-20 11:01:02\t\r\n003\tOK\t2026-09-20 11:01:04\t\r\n');
  const r = await VersandPaket.einlesen(900);
  check(r.neu === 0 && App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen') === vorher && /Probelauf/.test(VersandPaket.boxHtml()), 'Probelauf zählt nicht als Versand: kein Nachweis, kein Status');
  // ohne hinterlegte Adresse fragt der Probelauf nach
  db.run("UPDATE pruefer SET email='' WHERE name='Muster, Max'");
  promptWert = '';
  check((await VersandPaket.erzeugen({ probe: true })) === null, 'Probelauf ohne eigene Adresse und ohne Eingabe: kein Paket');
  promptWert = 'ich@example.org';
  const pq = await VersandPaket.erzeugen({ probe: true, jetzt: new Date(2026, 8, 20, 11, 5, 0) });
  check(pq.mails.every(m => m.an === 'ich@example.org'), 'Eingegebene Adresse wird genommen');
  check(pakete().find(x => x.n === pp.name).h._kinder.has('verworfen.txt') === false, 'Ein schon gesendeter Probelauf wird nicht nachträglich verworfen');
  // nur als Entwürfe
  VersandPaket.nurEntwurfSetzen(true);
  check(VersandPaket.nurEntwurf() && /checked/.test(VersandPaket.boxHtml().match(/<input type="checkbox"[^>]*>/)[0]), 'Option „nur als Entwürfe ablegen“ wird je Person gemerkt');
  const pe = VersandPaket.paket({ entwurf: VersandPaket.nurEntwurf() });
  check(pe.modus === 'ENTWURF' && /^MODUS\tENTWURF$/m.test(VersandPaket.manifest(pe)), 'Liste trägt MODUS ENTWURF');
  VersandPaket.nurEntwurfSetzen(false);
  // Schreibfehler: kein halbes Paket für das Makro
  toasts.length = 0; schreibFehlerBei = /versand\.txt$/;
  const anzahl = pakete().length;
  const pf = await VersandPaket.erzeugen({ alle: true, jetzt: new Date(2026, 8, 20, 12, 0, 0) });
  schreibFehlerBei = null;
  const halb = pakete().find(x => x.n.startsWith('2026-09-20_120000'));
  check(pf === null && toasts.some(t => t.t === 'error' && /nicht vollständig geschrieben/.test(t.m) && /Datei „2026-09-20_120000_T900\/versand\.txt“/.test(t.m)) && !halb, 'Bricht das Schreiben ab, nennt die Meldung die Datei, und der halbe Ordner wird wieder entfernt');
  const stand = await VersandPaket.standLaden(900);
  check(stand.pakete.length === anzahl, 'Kein halbes Paket bleibt zurück');
  // Browser meldet „nicht gefunden“ (zu langer Pfad): Hinweis auf die Ursache
  toasts.length = 0;
  {
    // der erste Schreibversuch auf a1.pdf scheitert wie im Feldfall mit NotFoundError
    const fehler = Object.assign(new Error('A requested file or directory could not be found at the time an operation was processed.'), { name: 'NotFoundError' });
    const altSchreibe = VersandPaket._schreibe;
    VersandPaket._schreibe = async function(dir, name, bytes) { if (name === 'a1.pdf') throw fehler; return altSchreibe.call(this, dir, name, bytes); };
    sandbox.location = { protocol: 'file:', pathname: '/P:/Ausbildung/Berichtsheft/berichtsheftkontrolle.html', host: '' };
    const pn = await VersandPaket.erzeugen({ alle: true, jetzt: new Date(2026, 8, 20, 12, 10, 0) });
    VersandPaket._schreibe = altSchreibe; schreibFehlerBei = null;
    check(pn === null && toasts.some(t => t.t === 'error' && /could not be found/.test(t.m) && /Pfad ist zu lang \(Windows erlaubt 260 Zeichen, hier \d+\)/.test(t.m)) && !pakete().some(x => x.n.startsWith('2026-09-20_121000')), 'Meldung „nicht gefunden“: Hinweis auf die Pfadlänge mit der tatsächlichen Zahl');
    // Arbeitsordner so tief, dass selbst die kurzen Namen nicht passen: vorher abweisen
    toasts.length = 0;
    sandbox.location = { protocol: 'file:', pathname: '/P:/' + 'Sehr langer Ordnername/'.repeat(9) + 'berichtsheftkontrolle.html', host: '' };
    const pt = await VersandPaket.erzeugen({ alle: true, jetzt: new Date(2026, 8, 20, 12, 20, 0) });
    check(pt === null && toasts.some(t => t.t === 'error' && /zu tief im Netzlaufwerk/.test(t.m)) && !pakete().some(x => x.n.startsWith('2026-09-20_122000')), 'Liegt der Arbeitsordner zu tief, wird vor dem Schreiben abgewiesen – mit Abhilfe');
    sandbox.location = { protocol: 'http:', pathname: '/', host: '' };
  }
  // ENTWURF-Rückmeldung
  const pg = await VersandPaket.erzeugen({ alle: true, entwurf: true, jetzt: new Date(2026, 8, 20, 12, 30, 0) });
  (await pakete().find(x => x.n === pg.name).h.getFileHandle('gesendet.txt', { create: true })).bytes = VersandPaket.utf16('001\tENTWURF\t2026-09-20 12:31:00\t\r\n');
  Workflows._individualData.status = {}; Workflows._individualData.statusAzubi = {};
  await VersandPaket.einlesen(900);
  check(Workflows._individualData.status[0].outlook === 'OK', 'Schon gesendet schlägt „als Entwurf abgelegt“ aus einem späteren Paket');
  check(VersandPaket.statusText({ outlook: 'ENTWURF' }) === 'als Entwurf in Outlook abgelegt' && VersandPaket.statusText({ outlook: 'OK' }) === 'über Outlook gesendet', 'Statustexte');
  // ohne Arbeitsordner (Demo): ZIP mit derselben Struktur
  let geladen = null; App.downloadBlob = (daten, name, mime) => { geladen = { daten, name, mime }; };
  App.dirHandle = null; toasts.length = 0;
  const pz = await VersandPaket.erzeugen({ alle: true, jetzt: new Date(2026, 8, 20, 13, 0, 0) });
  const zip = geladen && new sandbox.PizZip(geladen.daten);
  const namen = zip ? Object.keys(zip.files) : [];
  check(pz && geladen && /^Versandpaket_2026-09-20_130000_T900\.zip$/.test(geladen.name) && namen.includes(`${pz.name}/versand.txt`) && namen.includes('Makro_BerichtsheftVersand.txt') && namen.some(n => n.endsWith('/mail.htm')), 'Ohne Arbeitsordner: ZIP mit Paket, Makro und LIESMICH');
  check(toasts.some(t => /entpacken/.test(t.m)) && /als ZIP-Datei/.test(VersandPaket.boxHtml()), 'Meldung und Box sagen, dass das ZIP in den Ordner „Versand“ entpackt werden muss');
  App.dirHandle = wurzel;
}

console.log('══ Makro aus Excel: Fehler 287 und Hinweise ══');
{
  const px = await VersandPaket.erzeugen({ alle: true, entwurf: true, jetzt: new Date(2026, 8, 20, 14, 0, 0) });
  const h = pakete().find(x => x.n === px.name).h;
  (await h.getFileHandle('gesendet.txt', { create: true })).bytes = VersandPaket.utf16('001\tENTWURF\t2026-09-20 14:01:00\tohne Antwortadresse (Outlook lässt sie von hier nicht zu)\r\n002\tFEHLER\t2026-09-20 14:01:02\tFehler 287 (Senden): Anwendungs- oder objektdefinierter Fehler - Outlook lässt das von hier nicht zu (das Makro läuft nicht in Outlook selbst)\r\n');
  await VersandPaket.einlesen(900);
  const box = VersandPaket.boxHtml();
  check(/Hinweise anzeigen \(1\)/.test(box) && /ohne Antwortadresse/.test(box), 'Gelungene E-Mail mit Anmerkung des Makros: „Hinweise anzeigen“');
  check(/Outlook lässt das Makro von außen nicht zugreifen \(Fehler 287\)/.test(box) && /in Outlook selbst laufen/.test(box), 'Fehler 287 im Protokoll: Box erklärt die Ursache und verweist auf die Einrichtung');
  await VersandPaket.verwerfen(px.name);
  check(!/von außen nicht zugreifen/.test(VersandPaket.boxHtml()), 'Nach dem Verwerfen des Pakets verschwindet der Hinweis');
}

console.log('══ Einrichtung ══');
{
  VersandPaket.einrichtung();
  check(/Serienversand über Outlook einrichten/.test(modal.t) && /Alt<\/kbd>\+<kbd>F11/.test(modal.b) && /Einfügen → Modul/.test(modal.b) && /BerichtsheftVersand/.test(modal.b) && /id="versandMakro"/.test(modal.b), 'Dialog: Schritte und Makrotext');
  check(/Makros in diesem Projekt sind deaktiviert/.test(modal.b) && /SELFCERT\.EXE/.test(modal.b) && /Probelauf/.test(modal.b), 'Dialog nennt den Probelauf und die Wege bei gesperrten Makros (Makroeinstellungen, selbst signieren)');
  check(/Fehler 287/.test(modal.b) && /höchstens <strong>Entwürfe<\/strong>/.test(modal.b), 'Dialog erklärt die Grenze des Wegs über Excel (Fehler 287: kein Senden, keine Antwortadresse)');
  check(/Workflows\.emailBetriebIndividuell\(900\)/.test(modal.f), 'Zurück zur E-Mail-Liste');
  sandbox.location = { protocol: 'file:', pathname: '/P:/Abt3/Berichtsheft/berichtsheftkontrolle.html', host: '' };
  check(VersandPaket.pfadHinweis() === 'P:\\Abt3\\Berichtsheft\\Versand', `Pfad des Ordners aus dem Ort der Programmdatei: ${VersandPaket.pfadHinweis()}`);
  sandbox.location = { protocol: 'file:', pathname: '/Freigabe/Abt3/Berichtsheft/berichtsheftkontrolle.html', host: 'server01' };
  check(VersandPaket.pfadHinweis() === '\\\\server01\\Freigabe\\Abt3\\Berichtsheft\\Versand', `… auch als Netzwerkpfad: ${VersandPaket.pfadHinweis()}`);
  sandbox.location = { protocol: 'http:', pathname: '/', host: 'localhost' };
  check(VersandPaket.pfadHinweis() === '', 'Ohne file:// kein geratener Pfad');
}

console.log('══ Makrotext (VBA) ══');
{
  const m = VersandPaket.MAKRO, zeilen = m.split('\n');
  const code = zeilen.map(z => z.replace(/"(?:[^"]|"")*"/g, '""').replace(/'.*$/, '').trim()).filter(Boolean);
  check(/^\r?$/.test('') && VersandPaket.makroText().split('\r\n').length === zeilen.length && !/[^\r]\n/.test(VersandPaket.makroText()), 'Ausgabe mit Windows-Zeilenenden');
  check(/^Public Sub BerichtsheftVersand\(\)$/m.test(m) && /^Public Sub BerichtsheftVersandOrdner\(\)$/m.test(m), 'Zwei Einstiege: BerichtsheftVersand und BerichtsheftVersandOrdner');
  check(!/^\s*Option /m.test(m) && !code.some((z, i) => /^(Private |Public )?Const /.test(z)) && !/^\s*Declare /m.test(m), 'Kein „Option Explicit“, keine Konstanten oder Declare auf Modulebene – lässt sich in jedes Modul einfügen');
  const zaehl = (re) => code.filter(z => re.test(z)).length;
  check(zaehl(/^(Public |Private )?Sub /) === zaehl(/^End Sub$/) && zaehl(/^(Public |Private )?Function /) === zaehl(/^End Function$/), `Sub/Function ausgeglichen (${zaehl(/^End Sub$/)} Subs, ${zaehl(/^End Function$/)} Functions)`);
  // Mehrzeilige Köpfe (Zeilenfortsetzung) zusammenziehen
  const logisch = []; { let puffer = ''; code.forEach(z => { if (/ _$/.test(z)) puffer += z.slice(0, -1); else { logisch.push(puffer + z); puffer = ''; } }); }
  const bloeckeIf = logisch.filter(z => /^(If|ElseIf) .* Then$/.test(z) && /^If /.test(z)).length;
  check(bloeckeIf === logisch.filter(z => z === 'End If').length, `If-Blöcke ausgeglichen (${bloeckeIf})`);
  check(logisch.filter(z => /^For /.test(z)).length === logisch.filter(z => /^Next( |$)/.test(z)).length && logisch.filter(z => /^Do( |$)/.test(z)).length === logisch.filter(z => /^Loop( |$)/.test(z)).length
    && logisch.filter(z => /^Select Case /.test(z)).length === logisch.filter(z => z === 'End Select').length, 'For/Next, Do/Loop, Select/End Select ausgeglichen');
  check(logisch.every(z => !/^If .* Then \S/.test(z) || !/ Else$/.test(z)), 'Einzeilige If ohne hängendes Else');
  // Klammern und Anführungszeichen je logischer Zeile
  const roh = []; { let puffer = ''; zeilen.forEach(z => { const t = z.replace(/\s+$/, ''); if (/ _$/.test(t)) puffer += t.slice(0, -1); else { roh.push(puffer + t); puffer = ''; } }); }
  check(roh.every(z => { const ohne = z.replace(/"(?:[^"]|"")*"/g, ''); const k = ohne.replace(/'.*$/, ''); return !/"/.test(k) && (k.match(/\(/g) || []).length === (k.match(/\)/g) || []).length; }), 'Anführungszeichen und Klammern je Zeile ausgeglichen');
  check(zeilen.every(z => z.length <= 250), 'Keine überlangen Zeilen');
  check(![...m].some(c => c.charCodeAt(0) > 255) && !/[`]|\$\{/.test(m) && !/<\/script/i.test(m), 'Nur Zeichen aus Windows-1252 (der VBA-Editor kennt kein Unicode), nichts, was die HTML-Datei stört');
  // Jede benutzte Hilfsfunktion ist definiert, jede definierte wird benutzt
  const definiert = [...m.matchAll(/^(?:Public |Private )(?:Sub|Function) (\w+)\(/gm)].map(x => x[1]);
  const benutzt = new Set([...m.matchAll(/\b(Bhk\w+)\b/g)].map(x => x[1]));
  check([...benutzt].every(n => definiert.includes(n)) && definiert.filter(n => n.startsWith('Bhk')).every(n => (m.match(new RegExp('\\b' + n + '\\b', 'g')) || []).length >= 2), `Alle Hilfsfunktionen definiert und benutzt (${definiert.length})`);
  // Variablen: alles, dem zugewiesen wird, ist deklariert (Dim oder Parameter)
  const prozeduren = m.split(/^(?=(?:Public |Private )(?:Sub|Function) )/m).slice(1);
  const fehlend = [];
  prozeduren.forEach(pr => {
    const kopf = pr.split(/\r?\n/).reduce((acc, z) => (acc.fertig ? acc : { text: acc.text + z.replace(/ _$/, ''), fertig: !/ _\s*$/.test(z) }), { text: '', fertig: false }).text;
    const name = kopf.match(/(?:Sub|Function) (\w+)/)[1];
    const bekannt = new Set([name.toLowerCase()]);
    [...kopf.matchAll(/(?:ByVal|ByRef) (\w+)/g)].forEach(x => bekannt.add(x[1].toLowerCase()));
    [...pr.matchAll(/^\s*Dim (.+)$/gm)].forEach(x => x[1].split(',').forEach(t => { const n = t.trim().match(/^(\w+)/); if (n) bekannt.add(n[1].toLowerCase()); }));
    pr.split(/\r?\n/).slice(1).forEach(z => {
      const c = z.replace(/"(?:[^"]|"")*"/g, '""').replace(/'.*$/, '');
      const zu = c.match(/^\s*(?:Set |If .* Then )?(\w+)(?:\([^)]*\))? = /);
      if (zu && !bekannt.has(zu[1].toLowerCase())) fehlend.push(name + ':' + zu[1]);
      const fuer = c.match(/^\s*For (\w+) = /); if (fuer && !bekannt.has(fuer[1].toLowerCase())) fehlend.push(name + ':' + fuer[1]);
    });
  });
  check(fehlend.length === 0, 'Jede Variable ist deklariert (läuft auch unter „Option Explicit“)' + (fehlend.length ? ' – fehlt: ' + fehlend.join(', ') : ''));
  // Verhalten, auf das sich das Tool verlässt
  check(/Left\$\(inhalt, 11\) <> "BHK-VERSAND"/.test(m) && /Case "MAIL"/.test(m) && /Case "MODUS"/.test(m) && /Case "ANTWORT"/.test(m) && /Case "MAKRO"/.test(m), 'Makro liest die Liste: Kennung, MAIL, MODUS, ANTWORT, MAKRO');
  check(/BhkDateiDa\(pfad & "verworfen\.txt"\)/.test(m) && /"gesendet\.txt"/.test(m) && /t\(1\) = "OK" Or t\(1\) = "ENTWURF"/.test(m), 'Übergeht verworfene Pakete und schon gesendete Nummern');
  check(/m\.To = an\b/.test(m) && !/\.CC\b|\.BCC\b/i.test(m), 'Genau ein Empfänger im Feld „An“ – kein CC, kein BCC');
  check(/BhkLiesText\(ordner & "anhang\.txt"\)/.test(m) && /k <> soll/.test(m) && /Anhang " & quelle\(j\) & " fehlt/.test(m), 'Anhänge laut anhang.txt; stimmt die Zahl nicht oder fehlt eine Datei, wird nicht gesendet');
  check(/FileCopy ordner & quelle\(j\), zwischen & ziel\(j\)/.test(m) && /m\.Attachments\.Add zwischen & ziel\(j\)/.test(m) && /BhkLoeschen zwischen & ziel\(j\)/.test(m) && /Environ\$\("TEMP"\)/.test(m), 'Anhang bekommt seinen richtigen Namen über eine Kopie im TEMP-Ordner, die sofort wieder gelöscht wird');
  check(/BhkNameGueltig\(t\(0\)\)/.test(m) && /InStr\(n, "\\"\) = 0/.test(m), 'Dateinamen aus der Liste dürfen keine Pfade sein');
  check(/m\.ReplyRecipients\.Add adresse/.test(m) && /m\.HTMLBody = /.test(m) && /m\.Send/.test(m) && /m\.Save/.test(m), 'Antwortadresse, HTML-Text, Senden bzw. als Entwurf speichern');
  // Feldfall: aus Excel gestartet → Fehler 287 (Outlook sperrt fremde Programme)
  check(/If Not BhkAntwortSetzen\(m, antwortAn\) Then anmerkung = /.test(m) && /BhkEineMail = "OK:" & anmerkung/.test(m) && /Left\$\(meldung, 3\) = "OK:"/.test(m), 'Gesperrte Antwortadresse bricht nicht ab: E-Mail gelingt mit Hinweis');
  check(/"Fehler " & CStr\(Err\.Number\) & " \(" & schritt & "\): "/.test(m) && /schritt = "Senden"/.test(m) && /schritt = "Anhang"/.test(m) && /If Err\.Number = 287 Then/.test(m), 'Fehlermeldung nennt den Schritt und erklärt Fehler 287');
  check(/If sperre >= 3 Then/.test(m) && /Das Makro muss in Outlook selbst laufen/.test(m) && /"Erster Grund: " & grund/.test(m), 'Drei Sperren in Folge beenden den Lauf mit Erklärung; der Abschluss nennt den ersten Grund');
  check(/AscW\(Left\$\(s, 1\)\) = -257/.test(m) && /marke\(0\) = 255/.test(m) && /marke\(1\) = 254/.test(m), 'Liest und schreibt UTF-16 mit Marke');
  check(/mindest > BhkFassung\(\)/.test(m) && new RegExp('BhkFassung = ' + VersandPaket.MAKRO_FASSUNG + '\\b').test(m), 'Fassung des Makros passt zur Liste; ein zu altes Makro meldet sich');
  check(/Resume Verwerfen/.test(m) && /Resume Fertig/.test(m), 'Fehler je E-Mail werden abgefangen und im Protokoll vermerkt, der Lauf geht weiter');
  check(/CreateObject\("Outlook\.Application"\)/.test(m) && !/FileSystemObject|ADODB|WScript/.test(m), 'Nur Bordmittel von VBA – läuft in Outlook, ersatzweise in Excel oder Word');
}

console.log('══ Verdrahtung ══');
{
  const html = read('index.html'), build = read('build.sh');
  check(/src\/js\/modules\/versand-paket\.js/.test(html) && /src\/js\/modules\/versand-paket\.js/.test(build), 'Modul in index.html und build.sh');
  check(html.indexOf('versand-paket.js') > html.indexOf('workflows.js'), 'Geladen nach workflows.js');
  const css = read('src/css/styles.css');
  check(/\.versand-box \{/.test(css) && !/\.versand-[a-z]+ [^}]*font-size: (?:[0-9]|1[01])px/.test(css), 'Stile vorhanden, Schrift nicht unter 12 px');
  const hilfe = read('src/js/modules/views.js');
  check(/Versandpaket schreiben – alle auf einmal über Outlook senden/.test(hilfe) && /mehrere hundert E-Mails/.test(hilfe) && /Makros deaktiviert sind/.test(hilfe), 'Hilfe: Abschnitt und zwei FAQ-Einträge');
  const wf = read('src/js/modules/workflows.js');
  check(/VersandPaket\.aktualisieren\(true\)/.test(wf) && /VersandPaket\.zeilenHinweis\('B', g\.key\)/.test(wf) && /VersandPaket\.zeilenHinweis\('A', a\.id\)/.test(wf), 'E-Mail-Liste liest den Stand beim Öffnen und zeigt ihn je Zeile');
  check(!/setInterval/.test(read('src/js/modules/versand-paket.js')), 'Kein eigener Takt auf dem Netzlaufwerk – gelesen wird beim Öffnen und auf Knopfdruck');
}

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
