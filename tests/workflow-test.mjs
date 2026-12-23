// ═══════════════════════════════════════════════════════════════════
//  Bedienfluss & Sicherheit (Audit 5): Vorlagen/Textbausteine,
//  Dateinamen, Papierkorb (Azubi + Termin), Lösch-Logbuch
//  Ausführen:  node tests/workflow-test.mjs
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
  console, setTimeout: (f) => { if (typeof f === 'function') f(); }, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Promise, Set, Map, TextEncoder, TextDecoder, Uint8Array,
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el,
    addEventListener() {}, hidden: false, activeElement: null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
  navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  initSqlJs: async () => SQL, TableSort: { init() {}, initAll() {} },
  UndoManager: { push() {}, clear() {} },
  esc: (x) => String(x ?? ''), todayStr: () => '2026-09-15', dateStr: (d) => d.toISOString().slice(0, 10),
  formatDate: (d) => d ? String(d).split('-').reverse().join('.') : '',
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(APP_SRC + '\n;globalThis.__App = App;', sandbox, { filename: 'app-core.js' });
vm.runInContext(read('src/js/modules/workflows.js') + '\n;globalThis.Workflows = Workflows;', sandbox, { filename: 'workflows.js' });
sandbox.KontrolleHandler = { activePruefer: 'Muster, Max' };
const { __App: App, Workflows } = sandbox;
App.db = db; App.toast = () => {}; App.markDirty = () => {}; App.scheduleAutoSave = () => {};
App.migrateDB();
App.currentUser = 'Muster, Max';

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

// ── Testbestand ──
db.run(`INSERT INTO berufsschulen (id,name,ort) VALUES (1,'BS Freiburg, Hauptstelle','Freiburg')`);
db.run(`INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr,aktiv) VALUES (1,'S2027','Sommer',2027,1)`);
db.run(`INSERT INTO klassen (id,berufsschule_id,jahrgang_id,klassenbezeichnung) VALUES (1,1,1,'G2a')`);
db.run(`INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (10,'Gärtnerei Beispiel','B-1','betrieb@example.org')`);
db.run(`INSERT INTO pruefer (name,email) VALUES ('Muster, Max','max.muster@rpf.bwl.de')`);
db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt,ibykus_id) VALUES
  (1,'Muster','Anna',1,1,1,10,'2024-09-01','2027-08-31','93','IB-1'),
  (2,'Fremd','Ben',1,1,1,10,'2024-09-01','2027-08-31','94','IB-2')`);
db.run(`INSERT INTO kontrolltermine (id,klasse_id,jahrgang_id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (100,1,1,1,'2026-11-17','Muster, Max','geplant','schulkontrolle')`);
db.run(`INSERT INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (100,1)`);
db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,fehltage_gesamt,bemerkung) VALUES
  (500,100,1,'nachholung_naechste_durchsicht',2,'Berichte teilweise ohne Datum'),(501,100,2,'in_ordnung',0,'')`);
db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft,erstellt_bei) VALUES (1,2,40,'F',0,1,500),(1,2,41,'B,H',2,1,500),(1,2,42,'',0,1,500)`);
db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (700,500,1,'nachholung','2026-12-15','offen')`);
db.run(`INSERT INTO wiedervorlage_notizen (wiedervorlage_id,notiz,erstellt_von) VALUES (700,'Telefonat mit Betrieb','Muster, Max')`);
db.run(`INSERT INTO schueler_bemerkungen (schueler_id,text,erstellt_von) VALUES (1,'Aktenvermerk','Muster, Max')`);
db.run(`INSERT INTO einstellungen (schluessel,wert) VALUES ('rp_adresse_post','Regierungspräsidium Freiburg\nAbt. 3'),('rp_email','berichtsheft@rpf.bwl.de')`);

console.log('══ Vorlagen / Textbausteine ══');
{
  // Fehltage-Warnung: in der Standardliste UND in bestehenden Datenbanken nachgetragen
  check(/Achtung Fehltage/.test(App.TB_FEHLTAGE) && /10 %/.test(App.TB_FEHLTAGE), `Textbaustein zur Fehltage-Warnung: „${App.TB_FEHLTAGE}"`);
  const src = read('src/js/app-core.js');
  check(/'Ausbildungsnachweis nicht chronologisch geordnet',\n\s+this\.TB_FEHLTAGE/.test(src), 'Steht in der Standardliste für neue Datenbanken');
  check(/tb_fehltage_ergaenzt/.test(src) && /tb\.push\(this\.TB_FEHLTAGE\)/.test(src), 'Wird in bestehenden Datenbanken einmalig nachgetragen');
  // Nachtrag am echten Migrationspfad prüfen
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung','[\"Alter Baustein\"]')");
  App.run("DELETE FROM einstellungen WHERE schluessel='tb_fehltage_ergaenzt'");
  App.migrateDB();
  const tb = App.getTextbausteine();
  check(tb.includes('Alter Baustein') && tb.includes(App.TB_FEHLTAGE), 'Bestehende Liste bleibt erhalten, die Warnung kommt hinzu');
  const vorher = tb.length;
  App.migrateDB();
  check(App.getTextbausteine().length === vorher, 'Ein zweiter Start trägt ihn nicht erneut ein');
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung','[\"Nur einer\"]')");
  App.migrateDB();
  check(App.getTextbausteine().length === 1, 'Eine bewusste Löschung kommt nicht zurück (Merker gesetzt)');

  check(Object.keys(App.VORLAGEN).length >= 10, `${Object.keys(App.VORLAGEN).length} Vorlagentypen vorhanden`);
  const v = App.getVorlage('schule_anfrage');
  check(v && !v.angepasst && v.body.includes('{schule}'), 'Standardtext wird geliefert, nicht als angepasst markiert');
  check(App.fuellePlatzhalter('Hallo {schule} – {unbekannt}', { schule: 'BS X' }) === 'Hallo BS X – {unbekannt}', 'Unbekannte Platzhalter bleiben stehen, keine "undefined"');
  check(App.fuellePlatzhalter('{anzahl}', { anzahl: 0 }) === '0', 'Nullwert 0 wird eingesetzt (nicht als fehlend behandelt)');
  App.saveVorlage('schule_anfrage', 'Eigener Betreff {schule}', 'Eigener Text {datum}');
  const v2 = App.getVorlage('schule_anfrage');
  check(v2.angepasst && v2.betreff === 'Eigener Betreff {schule}', 'Angepasste Vorlage wird gespeichert und als angepasst erkannt');
  const r = App.renderVorlage('schule_anfrage', { schule: 'BS Y', datum: '01.02.2026' });
  check(r.betreff === 'Eigener Betreff BS Y' && r.body === 'Eigener Text 01.02.2026', 'renderVorlage füllt Betreff und Text');
  App.saveVorlage('schule_anfrage', v.betreff, v.body);
  check(!App.getVorlage('schule_anfrage').angepasst, 'Speichern des Standardtexts entfernt die Überschreibung');
  App.saveVorlage('schule_anfrage', 'x', 'y'); App.resetVorlage('schule_anfrage');
  check(!App.getVorlage('schule_anfrage').angepasst && App.getVorlage('schule_anfrage').body === v.body, 'resetVorlage stellt den Standardtext her');
  const abs = App.absenderCtx('Muster, Max');
  check(abs.pruefer_email === 'max.muster@rpf.bwl.de' && abs.rp_email === 'berichtsheft@rpf.bwl.de' && abs.rp_adresse.startsWith('Regierungspräsidium'), 'absenderCtx: Prüfer-E-Mail aus Stammdaten, RP-Adresse + Funktions-E-Mail aus Einstellungen');
  const ctx = (Workflows._ctxTermin(100) || {}).ctx;
  check(ctx && ctx.schule === 'BS Freiburg, Hauptstelle' && ctx.anzahl === '2', `_ctxTermin: Schule + Anzahl (${ctx && ctx.schule}, ${ctx && ctx.anzahl})`);
  check(ctx && ctx.datum === '17.11.2026' && /Dienstag/.test(ctx.wochentag), `_ctxTermin: Datum + Wochentag (${ctx && ctx.wochentag})`);
  const mail = App.renderVorlage('schule_anfrage', ctx);
  check(!/\{(schule|datum|anzahl|pruefer|rp_adresse)\}/.test(mail.body), 'Terminanfrage: alle Kern-Platzhalter gefüllt');
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('aemter_email','{\"94\":\"ab@rps.bwl.de\"}')");
  check(App.aemterEmails()['94'] === 'ab@rps.bwl.de', 'Ämter-E-Mails aus Einstellungen (JSON)');
}

console.log('══ Dateinamen ══');
{
  check(App.safeFilename(['Übergabe', 'Amt 94', 'BS Freiburg, Hauptstelle', '2026-11-17'], 'xlsx') === 'Uebergabe_Amt_94_BS_Freiburg_Hauptstelle_2026-11-17.xlsx', 'Umlaute transliteriert, Sonderzeichen → _, Endung angehängt');
  check(App.safeFilename('Straße/Weg:Test', '.pdf') === 'Strasse_Weg_Test.pdf', 'Pfad-Zeichen entschärft, Punkt der Endung toleriert');
  check(App.safeFilename(['', null, 'A']) === 'A', 'Leere Teile werden übersprungen');
}

console.log('══ Papierkorb: Azubi ══');
{
  const vorher = { ke: App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=1'), kw: App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=1'),
    wv: App.scalar('SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=1'), not: App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=700'),
    bem: App.scalar('SELECT COUNT(*) FROM schueler_bemerkungen WHERE schueler_id=1') };
  App.deleteSchuelerKaskade(1);
  check(!App.scalar('SELECT COUNT(*) FROM schueler WHERE id=1') && !App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=1') && !App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=700'), 'Kaskade löscht Azubi samt KW-Status, WV und Notizen');
  const pk = App.papierkorbListe();
  check(pk.length === 1 && pk[0].art === 'schueler' && pk[0].ref_id === 1 && pk[0].label.startsWith('Muster, Anna'), `Papierkorb-Eintrag angelegt (${pk[0] && pk[0].label})`);
  check(pk[0].geloescht_von === 'Muster, Max', 'Löschender Nutzer wird festgehalten');
  const log = App.query("SELECT * FROM aenderungslog WHERE schueler_id=1 AND aktion='geloescht'");
  check(log.length === 1 && /Muster, Anna/.test(log[0].alter_wert) && /IB-1/.test(log[0].alter_wert), 'Löschung steht im Änderungs-Logbuch (mit IBYKUS-ID)');
  check(App.scalar("SELECT COUNT(*) FROM bhk_tombstones WHERE tabelle='schueler' AND key='1'") === 1, 'Tombstone für den Azubi gesetzt');
  const r = App.papierkorbWiederherstellen(pk[0].id);
  check(r.ok && r.zeilen > 0, `Wiederherstellung meldet Erfolg (${r.zeilen} Zeilen)`);
  const nachher = { ke: App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=1'), kw: App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=1'),
    wv: App.scalar('SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=1'), not: App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=700'),
    bem: App.scalar('SELECT COUNT(*) FROM schueler_bemerkungen WHERE schueler_id=1') };
  check(JSON.stringify(vorher) === JSON.stringify(nachher), `Alle abhängigen Zeilen wieder da (${JSON.stringify(nachher)})`);
  const s1 = App.query('SELECT * FROM schueler WHERE id=1')[0];
  check(s1 && s1.nachname === 'Muster' && s1.betrieb_id === 10 && s1.klasse_id === 1, 'Azubi mit ursprünglicher ID, Betrieb und Klasse zurück');
  check(App.scalar('SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=100 AND schueler_id=1') === 500, 'Kontrollergebnis behält seine ID (Verknüpfungen intakt)');
  check(App.scalar("SELECT COUNT(*) FROM bhk_tombstones WHERE tabelle='schueler' AND key='1'") === 0, 'Tombstone durch Re-Anlage aufgehoben (kein Wieder-Löschen beim Abgleich)');
  check(App.papierkorbListe().length === 0, 'Papierkorb-Eintrag nach Wiederherstellung entfernt');
  check(App.query("SELECT * FROM aenderungslog WHERE schueler_id=1 AND aktion='wiederhergestellt'").length === 1, 'Wiederherstellung im Logbuch');
  // Doppelte Wiederherstellung: Azubi existiert bereits wieder
  App.deleteSchuelerKaskade(2);
  const pk2 = App.papierkorbListe()[0];
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv) VALUES (2,'Fremd','Ben',1)`);
  const r2 = App.papierkorbWiederherstellen(pk2.id);
  check(!r2.ok && r2.vorhanden, 'Wiederherstellung verweigert, wenn der Azubi inzwischen wieder existiert');
  App.papierkorbEintragLoeschen(pk2.id);
  App.deleteSchuelerKaskade(2, { ohnePapierkorb: true });
  check(App.papierkorbListe().length === 0, 'Option ohnePapierkorb legt keinen Eintrag an');
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,zustaendiges_amt) VALUES (2,'Fremd','Ben',1,1,1,10,'94')`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,fehltage_gesamt) VALUES (501,100,2,'in_ordnung',0)`);
}

console.log('══ Papierkorb: Kontrolltermin ══');
{
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (100,2)`);
  App.deleteTerminKaskade(100);
  check(!App.scalar('SELECT COUNT(*) FROM kontrolltermine WHERE id=100') && !App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=100') && !App.scalar('SELECT COUNT(*) FROM wiedervorlagen WHERE id=700'), 'Termin-Kaskade entfernt Termin, Ergebnisse und WV');
  const pk = App.papierkorbListe();
  check(pk.length === 1 && pk[0].art === 'termin' && /2026-11-17/.test(pk[0].label) && /BS Freiburg/.test(pk[0].label), `Termin-Eintrag im Papierkorb (${pk[0] && pk[0].label})`);
  const r = App.papierkorbWiederherstellen(pk[0].id);
  check(r.ok, 'Termin wiederhergestellt');
  check(App.scalar('SELECT berufsschule_id FROM kontrolltermine WHERE id=100') === 1, 'Termin mit Schule zurück');
  check(App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=100') === 2, 'Beide Kontrollergebnisse zurück');
  check(App.scalar('SELECT COUNT(*) FROM kontrolltermin_klassen WHERE kontrolltermin_id=100') === 1 && App.scalar('SELECT COUNT(*) FROM kontrolltermin_schueler WHERE kontrolltermin_id=100') === 1, 'Klassen- und Einzel-Zuordnung zurück');
  check(App.scalar("SELECT status FROM wiedervorlagen WHERE id=700") === 'offen' && App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=700') === 1, 'Wiedervorlage samt Notiz zurück');
  check(App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=1') === 3, 'KW-Status des Azubis war vom Termin-Löschen nie betroffen');
}

console.log('══ Papierkorb: Größenschutz & Aufräumen ══');
{
  const alt = App.PAPIERKORB_MAX_BYTES;
  App.PAPIERKORB_MAX_BYTES = 50;
  App.deleteTerminKaskade(100);
  check(App.papierkorbListe().length === 0, 'Zu großes Paket wird nicht abgelegt (Löschen funktioniert trotzdem)');
  App.PAPIERKORB_MAX_BYTES = alt;
  db.run("INSERT INTO bhk_papierkorb (art,ref_id,label,daten,geloescht_am) VALUES ('schueler',999,'alt','{}',datetime('now','localtime','-100 days'))");
  App.migrateDB();
  check(App.papierkorbListe().length === 0, 'Einträge älter als 90 Tage werden beim Start bereinigt');
  check(App.ID_TABLES.has('bhk_papierkorb'), 'bhk_papierkorb vergibt globale IDs (Mehrbenutzer)');
}

console.log('\n══ Audit 7 Paket E: Nachbereitung und Bedienung ══');
{
  const K_SRC = read('src/js/modules/kontrolle.js');
  const V_SRC = read('src/js/modules/views.js');
  const W_SRC = read('src/js/modules/workflows.js');
  // E1: Vorlage je Betrieb – Abwesende sind keine „ohne Beanstandung"
  const gOk = { azubis: [{ ke: { ergebnis: 'in_ordnung' } }] };
  const gAbw = { azubis: [{ ke: { ergebnis: '', anwesend: 0 } }] };
  const gMix = { azubis: [{ ke: { ergebnis: 'in_ordnung' } }, { ke: { ergebnis: 'post_an_rp' } }] };
  check(Workflows._betriebVorlageTyp(gOk, true) === 'betrieb_ok' && Workflows._betriebVorlageTyp(gMix, true) === 'betrieb_maengel', 'Betrieb: ohne Beanstandung bzw. Mängelmitteilung nach der Kontrolle');
  check(Workflows._betriebVorlageTyp(gAbw, true) === 'nachholung', 'Betrieb mit nur abwesenden Azubis bekommt die Nachhol-Aufforderung');
  check(Workflows._betriebVorlageTyp(gOk, false) === 'betrieb_ankuendigung', 'Vor der Kontrolle: Ankündigung');
  check(/nicht anwesend/.test(Workflows._azubiBlock([{ nachname: 'A', vorname: 'B', ke: { ergebnis: '', anwesend: 0 } }], true)), 'Azubi-Block nennt Abwesende ausdrücklich');
  check(/const typ = isDone \? this\._betriebVorlageTyp\(g, true\) : 'brief_betrieb';/.test(W_SRC), 'PDF-Briefe nach der Kontrolle nutzen die Ergebnis-Vorlagen statt der Terminankündigung');
  // E5: fremde Ämter nicht anschreiben, Nachholungs-WV mit Nachhol-Text, Versandnachweis
  // eigener Bestand (Termin 100 wurde oben im Papierkorb-Test gelöscht)
  db.run(`INSERT INTO betriebe (id,name,betriebsnummer,email) VALUES (11,'Gärtnerei Zwei','B-2','zwei@example.org')`);
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt,ibykus_id) VALUES
    (801,'Eigen','Emma',1,1,1,11,'2024-09-01','2027-08-31','93','IB-801'),
    (802,'Fremd','Fritz',1,1,1,11,'2024-09-01','2027-08-31','94','IB-802')`);
  db.run(`INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (800,1,'2026-10-06','Muster, Max','durchgefuehrt','schulkontrolle')`);
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (800,801),(800,802)`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (8001,800,801,'',0),(8002,800,802,'in_ordnung',1)`);
  App.invalidateTerminCache();
  const bt = Workflows._betriebeDesTermins(800, true);
  check(bt.fremde.length === 1 && bt.fremde[0].id === 802 && !bt.schueler.some(s => s.id === 802), `Azubi eines fremden Amts ist von Betriebs-Anschreiben ausgenommen (fremde: ${bt.fremde.length})`);
  check(bt.betriebe.length === 1 && Workflows._betriebVorlageTyp(bt.betriebe[0], true) === 'nachholung', 'Betrieb des abwesenden eigenen Azubis bekommt die Nachhol-Aufforderung');
  check(/if \(App\.istFremdesAmt\(s\)\) return;/.test(K_SRC), 'Abschluss-Assistent legt für fremde Ämter keine Nachhol-Wiedervorlage an');
  check(Workflows._wvVorlageTyp({ art: 'nachholung_naechste_durchsicht', kontrollergebnis_id: 8001 }, false) === 'nachholung' && Workflows._wvVorlageTyp({ art: 'nachholung_naechste_durchsicht', kontrollergebnis_id: 8002 }, false) === 'wv_mahnung' && Workflows._wvVorlageTyp({ art: 'nachholung_abwesend' }, false) === 'nachholung' && Workflows._wvVorlageTyp({ art: 'post_an_rp' }, false) === 'wv_mahnung' && Workflows._wvVorlageTyp({ art: 'nachholung' }, true) === 'wv_erinnerung', 'WV-Mail: Nachholung → Nachhol-Aufforderung, Mangel → Mängelmitteilung, überfällig → Erinnerung');
  const cols = App.query('PRAGMA table_info(wiedervorlagen)').map(c => c.name);
  check(cols.includes('versand_datum') && cols.includes('versand_art') && cols.includes('mahnstufe'), 'Wiedervorlagen tragen Versandnachweis und Mahnstufe');
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (850,8001,801,'nachholung_naechste_durchsicht','2026-10-27','offen')`);
  const notizenVorher = App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=850');
  Workflows.versandVermerken(850, 'email', 'nachholung');
  let w = App.query('SELECT * FROM wiedervorlagen WHERE id=850')[0];
  check(w.versand_datum === '2026-09-15' && w.versand_art === 'email' && w.mahnstufe === 1, `Erstes Anschreiben: Versanddatum + Mahnstufe 1 (${w.versand_datum}/${w.mahnstufe})`);
  Workflows.versandVermerken(850, 'email', 'wv_erinnerung', 'neue Frist 01.10.2026');
  w = App.query('SELECT * FROM wiedervorlagen WHERE id=850')[0];
  check(w.mahnstufe === 2, 'Erinnerung erhöht die Mahnstufe');
  check(App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=850') === notizenVorher + 2, 'Jeder Versand hinterlässt eine Notiz');
  check(/versandVermerken\(p\.wvId, 'email', p\.typ/.test(W_SRC), 'Öffnen der WV-Mail vermerkt den Versand');
  const diskDb = new SQL.Database();
  diskDb.run(`CREATE TABLE wiedervorlagen (id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER, frist_datum TEXT)`);
  for (const t of ['schueler','kontrolltermine','kontrollergebnisse','berufsschulen','klassen','abschlussjahrgaenge','fachrichtungen']) diskDb.run(`CREATE TABLE ${t} (id INTEGER PRIMARY KEY AUTOINCREMENT)`);
  App._migrateDiskDb(diskDb);
  const dCols = []; const st = diskDb.prepare('PRAGMA table_info(wiedervorlagen)'); while (st.step()) dCols.push(st.getAsObject().name); st.free();
  check(dCols.includes('versand_datum') && dCols.includes('mahnstufe'), 'Versand-Spalten auch auf der Disk-Datenbank');
  diskDb.close();
  // E2/E3/E4/E6: Quelltext-Prüfungen
  check((APP_SRC.match(/_modalBackPending/g) || []).length >= 5, 'Dialogwechsel: ausstehender Zurück-Schritt wird gemerkt und vom popstate konsumiert');
  check(APP_SRC.indexOf('// ── Restore current user ──') < APP_SRC.indexOf('// ── Restore last position after reload ──'), 'Benutzer wird VOR der letzten Ansicht wiederhergestellt');
  check(/async disconnectDB\(\) \{[\s\S]*?await this\.doAutoSave\(\);/.test(APP_SRC) && /App\.disconnectDB\(\)\.then\(\(\)=>App\.start\(\)\)/.test(APP_SRC), '„Verbindung trennen" wartet auf den Auto-Save');
  check(/_wartetAufPruefer = true;/.test(K_SRC) && /KontrolleHandler\._wartetAufPruefer\) \{ KontrolleHandler\.loadTermin/.test(APP_SRC), 'Kontrolle verlangt einen gewählten Prüfer und lädt nach der Wahl nach');
  check((APP_SRC.match(/INSERT OR IGNORE INTO pruefer/g) || []).length === 1, 'Klarnamen-Prüfer nur noch im SEED_DATA neuer Datenbanken');
  check(!/8-Sekunden/.test(V_SRC) && !/Sperrsystem \(Locking\)/.test(V_SRC) && !/v2\.0/.test(V_SRC) && /App\.VERSION/.test(V_SRC), 'Hilfe: 3-s-Protokollabgleich, Bearbeitungshinweis statt Sperrsystem, Version aus App.VERSION');
}

console.log('\n══ Stufe 2 (3): Wiedervorlage-Nachweis, Akte-Dateien beim endgültigen Löschen ══');
{
  vm.runInContext(read('src/js/modules/wiedervorlagen.js') + '\n;globalThis.WiedervorlagenHandler = WiedervorlagenHandler;', sandbox, { filename: 'wiedervorlagen.js' });
  const WV = sandbox.WiedervorlagenHandler;
  App.closeModal = () => {}; App.openModal = () => {};
  db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (801,2,40,'A,C',0,1),(801,2,41,'D',0,1)`);
  App.run("UPDATE kontrollergebnisse SET ergebnis='post_an_rp', anwesend=1 WHERE id=8001");
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (851,8001,801,'post_an_rp','2026-10-20','offen')`);
  App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum='2026-09-15', erledigt_bemerkung='Test' WHERE id=850");
  check(App.getSchuelerAmpel(801).color === 'red', 'Vorher: Eskalation / WV offen (rot)');
  const r = await WV.doErledigen(851, { datum: '2026-10-05', bem: 'Heft per Post eingegangen', nachweis: 'post', behoben: true });
  const w = App.query('SELECT * FROM wiedervorlagen WHERE id=851')[0];
  check(w.status === 'erledigt' && w.erledigt_datum === '2026-10-05' && /^Nachweis \(Post\): Heft per Post/.test(w.erledigt_bemerkung), `Nachweis-Art und Bemerkung an der WV (${w.erledigt_bemerkung})`);
  check(r.behoben === 2 && App.scalar("SELECT COUNT(*) FROM kw_status WHERE schueler_id=801 AND maengel_codes != ''") === 0 && App.scalar("SELECT behobene_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40") === 'A,C', 'Offene Mängel als behoben protokolliert (Historie bleibt)');
  const amp = App.getSchuelerAmpel(801);
  check(amp.color === 'green' && amp.nachgewiesen === true, `Ampel erkennt „nachgewiesen" (${amp.label})`);
  check(!/speichereDateien|mWvDatei/.test(read('src/js/modules/wiedervorlagen.js')) && !/schueler_dateien/.test(read('src/js/modules/schueler-akte.js')), 'Wiedervorlage ohne Datei-Anhang, Akte ohne Datei-Upload');
  check((APP_SRC.match(/_loescheAkteDateien\(/g) || []).length >= 5, 'Endgültiges Löschen (Papierkorb-Eintrag, Leeren, 90-Tage-Bereinigung, Kaskade ohne Papierkorb) entfernt die Akten-Dateien');

  // ── Versehentlich erledigt → wieder öffnen (Statusänderung) ──
  console.log('\n  ── Wiedervorlage wieder öffnen ──');
  const heute = '2026-09-15';   // todayStr() der Sandbox
  const notizenAlt = App.query('SELECT id FROM wiedervorlage_notizen WHERE wiedervorlage_id=851').map(n => n.id);
  db.run("UPDATE wiedervorlagen SET frist_datum='2026-09-01' WHERE id=851");   // abgelaufen
  check(JSON.parse(w.erledigt_behoben).length === 2 && JSON.parse(w.erledigt_behoben).some(z => z[0] === 2 && z[1] === 40 && z[2] === 'A,C'), `Beim Erledigen gemerkt, welche Wochen als behoben markiert wurden (${w.erledigt_behoben})`);
  check(WV._statusNachFrist('2020-01-01') === 'ueberfaellig' && WV._statusNachFrist('2999-01-01') === 'offen' && WV._statusNachFrist('') === 'offen', 'Status folgt der Frist: abgelaufen → überfällig, ohne Datum → offen');
  // Statusauswahl der Liste
  const wahlErl = WV.statusWahlHtml({ id: 851, status: 'erledigt', nachname: 'Muster', vorname: 'Mia' });
  const wahlUeb = WV.statusWahlHtml({ id: 9, status: 'ueberfaellig', nachname: 'A', vorname: 'B' });
  check(/<select class="wv-status wv-status--erledigt" aria-label="Status der Wiedervorlage von Muster, Mia ändern"/.test(wahlErl) && /onchange="WiedervorlagenHandler\.statusSetzen\(851, this\.value, this\)"/.test(wahlErl) && /<option value="offen">Wieder öffnen<\/option>/.test(wahlErl) && /<option value="erledigt" selected>Erledigt<\/option>/.test(wahlErl), 'Statusauswahl einer erledigten Wiedervorlage: „Wieder öffnen“ wählbar');
  check(/wv-status--ueberfaellig/.test(wahlUeb) && /<option value="offen" selected>Überfällig<\/option>/.test(wahlUeb) && /<option value="erledigt">Erledigt<\/option>/.test(wahlUeb), 'Offene/überfällige: aktueller Stand gewählt, „Erledigt“ wählbar');
  const gerufen = [];
  const merkE = WV.erledigenDirekt, merkW = WV.wiederOeffnen;
  WV.erledigenDirekt = (id) => gerufen.push('erledigen:' + id); WV.wiederOeffnen = (id) => gerufen.push('oeffnen:' + id);
  const el = { value: 'offen' };
  WV.statusSetzen(851, 'offen', el);
  check(gerufen.join() === 'oeffnen:851' && el.value === 'erledigt', 'Auswahl „Offen“ bei erledigter → Dialog „Wieder öffnen“, Auswahl zeigt bis zur Bestätigung den gespeicherten Stand');
  WV.statusSetzen(851, 'erledigt', el);
  check(gerufen.length === 1, 'Gleicher Status → nichts passiert');
  WV.erledigenDirekt = merkE; WV.wiederOeffnen = merkW;
  // Dialog
  let dlg = null; App.openModal = (t, b, f) => { dlg = { t, b, f }; };
  if (typeof sandbox.wvArtLabel !== 'function') sandbox.wvArtLabel = (art) => String(art || '');
  WV.wiederOeffnen(851);
  check(dlg && /wieder öffnen/.test(dlg.t) && /id="mWvFristNeu" value="2026-09-01"/.test(dlg.b) && /Die Frist ist abgelaufen/.test(dlg.b) && /id="mWvWochen" checked/.test(dlg.b) && /<strong>2<\/strong> über diese Wiedervorlage als behoben markierten Wochen/.test(dlg.b) && /WiedervorlagenHandler\.doWiederOeffnen\(851\)/.test(dlg.f), 'Dialog: Frist (abgelaufen), Wochen zurückholen vorbelegt, Knopf „Wieder öffnen“');
  App.openModal = () => {};
  // Durchführung
  const notizenVor = App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=851') || 0;
  check(WV.doWiederOeffnen(851, { frist: '20.10.2026', wochen: true, still: true }) === null && App.scalar('SELECT status FROM wiedervorlagen WHERE id=851') === 'erledigt', 'Ungültige Frist → nichts geändert');
  const ro = WV.doWiederOeffnen(851, { grund: 'versehentlich erledigt', wochen: true, still: true });
  const w2 = App.query('SELECT * FROM wiedervorlagen WHERE id=851')[0];
  check(ro && ro.status === 'ueberfaellig' && ro.wochen === 2 && w2.status === 'ueberfaellig' && w2.erledigt_datum === '' && w2.erledigt_bemerkung === '' && w2.frist_datum === '2026-09-01' && (w2.erledigt_behoben || '') === '', `Wieder offen: Frist abgelaufen → überfällig, Erledigungsdaten geleert (${w2.status})`);
  check(App.scalar("SELECT maengel_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40") === 'A,C' && (App.scalar("SELECT behobene_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40") || '') === '' && App.scalar("SELECT maengel_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=41") === 'D', 'Als behoben markierte Wochen sind wieder offene Mängel');
  const notiz = App.query('SELECT * FROM wiedervorlage_notizen WHERE wiedervorlage_id=851 ORDER BY id DESC LIMIT 1')[0];
  check((App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=851') || 0) === notizenVor + 1 && /^Wieder geöffnet – war am 05\.10\.2026 als erledigt markiert \(Nachweis \(Post\): Heft per Post eingegangen\)/.test(notiz.notiz) && /2 Wochen wieder als offener Mangel/.test(notiz.notiz) && /Grund: versehentlich erledigt/.test(notiz.notiz), `Verlauf: Notiz mit früherem Erledigungsdatum, Bemerkung und Grund (${notiz.notiz})`);
  check(App.getSchuelerAmpel(801).color === 'red', 'Ampel wieder rot');
  check(WV.doWiederOeffnen(851, { still: true }) === null, 'Offene Wiedervorlage: „Wieder öffnen“ ohne Wirkung');
  // Neue Frist beim Öffnen; inzwischen wieder eingetragene Mängel bleiben unberührt
  await WV.doErledigen(851, { datum: heute, bem: '', nachweis: 'email', behoben: true });
  App.run("UPDATE kw_status SET maengel_codes='B', behobene_codes='A,C' WHERE schueler_id=801 AND kalenderwoche=40");   // nach dem Erledigen neu beanstandet
  const ro2 = WV.doWiederOeffnen(851, { frist: '2999-01-31', wochen: true, still: true });
  check(ro2.status === 'offen' && ro2.frist === '2999-01-31' && App.scalar('SELECT frist_datum FROM wiedervorlagen WHERE id=851') === '2999-01-31' && App.scalar("SELECT maengel_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40") === 'A,B,C', `Neue Frist → offen; zurückgeholte Codes kommen zu inzwischen eingetragenen dazu (${App.scalar("SELECT maengel_codes FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40")})`);
  check(/Frist 01\.09\.2026 → 31\.01\.2999/.test(App.query('SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=851 ORDER BY id DESC LIMIT 1')[0].notiz), 'Notiz nennt die Friständerung');
  // Ohne Häkchen bleiben die Wochen behoben, die Merkliste bleibt für später
  await WV.doErledigen(851, { datum: heute, bem: '', nachweis: 'post', behoben: true });
  const ro3 = WV.doWiederOeffnen(851, { wochen: false, still: true });
  check(ro3.wochen === 0 && App.scalar("SELECT COUNT(*) FROM kw_status WHERE schueler_id=801 AND maengel_codes != ''") === 0 && JSON.parse(App.scalar('SELECT erledigt_behoben FROM wiedervorlagen WHERE id=851')).length === 2, 'Ohne „Wochen zurückholen“ bleiben die Mängel behoben');
  // Einzel-Markierung im Details-Dialog wird ebenfalls gemerkt
  db.run("UPDATE wiedervorlagen SET erledigt_behoben='' WHERE id=851");
  db.run("UPDATE kw_status SET maengel_codes='A,C', behobene_codes='' WHERE schueler_id=801 AND kalenderwoche=40");
  const merkD = WV.details, merkC = WV.checkAutoErledigt; WV.details = () => {}; WV.checkAutoErledigt = () => {};
  WV.markCodeBehoben(App.scalar('SELECT id FROM kw_status WHERE schueler_id=801 AND kalenderwoche=40'), 'A', 851);
  WV.details = merkD; WV.checkAutoErledigt = merkC;
  check(App.scalar('SELECT erledigt_behoben FROM wiedervorlagen WHERE id=851') === '[[2,40,"A"]]', `Einzeln als behoben markierter Code steht in der Merkliste (${App.scalar('SELECT erledigt_behoben FROM wiedervorlagen WHERE id=851')})`);
  // „nächste Durchsicht“ (ohne Datum) bleibt ohne Datum und wird offen
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status,erledigt_datum,erledigt_bemerkung) VALUES (852,NULL,801,'nachholung_naechste_durchsicht','','erledigt','2026-10-01','x')`);
  const ro4 = WV.doWiederOeffnen(852, { still: true });
  check(ro4.status === 'offen' && App.scalar('SELECT frist_datum FROM wiedervorlagen WHERE id=852') === '', 'Ohne Frist („nächste Durchsicht“): wieder offen, weiter ohne Datum');
  db.run('DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id=852'); db.run('DELETE FROM wiedervorlagen WHERE id=852');
  // Filter: eben geänderte Zeilen bleiben sichtbar, bis der Filter gewechselt wird
  {
    const zeile = (id, st) => ({ dataset: { id: String(id), status: st, versand: '0' }, style: {}, _h: { hidden: true }, querySelector() { return this._h; } });
    const rows = [zeile(1, 'offen'), zeile(2, 'erledigt'), zeile(3, 'erledigt')];
    const dAlt = sandbox.document.querySelectorAll;
    sandbox.document.querySelectorAll = (sel) => sel === '#wvTableBody tr' ? rows : [];
    WV._soeben.clear(); WV._soeben.add(2);
    WV.filter('unerledigt');
    check(rows[0].style.display === '' && rows[1].style.display === '' && rows[2].style.display === 'none' && rows[1]._h.hidden === false && rows[2]._h.hidden === true, 'Filter „Unerledigt“: eben erledigte Zeile bleibt mit „eben geändert“ sichtbar');
    WV.filter('unerledigt', true);
    check(rows[1].style.display === 'none' && WV._soeben.size === 0, 'Filter von Hand gewechselt → „eben geändert“ vergessen');
    sandbox.document.querySelectorAll = dAlt;
  }
  // Verdrahtung: Liste, Menü, Details, Sammelleiste, Schema in drei Stellen, Hilfe
  {
    const V = read('src/js/modules/views.js'), W = read('src/js/modules/wiedervorlagen.js'), B = read('src/js/modules/bulk-wv.js'), CSS = read('src/css/styles.css');
    check(/<td data-sort="\$\{w\.status\}">\$\{WiedervorlagenHandler\.statusWahlHtml\(w\)\}<\/td>/.test(V) && /<tr data-id="\$\{w\.id\}" data-status=/.test(V), 'Liste: Status-Spalte ist die Auswahl, Zeile trägt die Kennung');
    check(/label: '↺ Wieder öffnen', onclick: `WiedervorlagenHandler\.wiederOeffnen\(\$\{w\.id\}\)`/.test(V) && /onclick="BulkWV\.wiederOeffnenSelected\(\)"/.test(V) && /wiederOeffnenSelected\(\)/.test(B) && /doWiederOeffnen\(id, \{ wochen: true, grund: 'Sammelaktion', still: true \}\)/.test(B), 'Zeilenmenü der erledigten und Sammelleiste: „↺ Wieder öffnen“');
    check(/w\.status === 'erledigt' \? `<button class="btn btn-secondary" onclick="WiedervorlagenHandler\.wiederOeffnen\(\$\{id\}\)"/.test(W), 'Details-Dialog: Knopf „↺ Wieder öffnen“ bei erledigten');
    check(/filterVorher/.test(V) && /WiedervorlagenHandler\.filter\(this\.value, true\)/.test(V), 'Liste behält den gewählten Filter über das Neuzeichnen');
    check((APP_SRC.match(/erledigt_behoben TEXT DEFAULT ''/g) || []).length === 3, 'Spalte erledigt_behoben: SCHEMA, migrateDB und _migrateDiskDb');
    check(/\.badge-done, \.wv-status--erledigt/.test(CSS) && /\.wv-status \{[^}]*font-size: 12px/.test(CSS), 'Statusauswahl im Aussehen der Status-Marke, Schrift 12 px');
    check(/Status ändern \/ versehentlich erledigt/.test(V), 'Hilfe erklärt die Statusänderung');
  }
  // Ausgangslage für die folgenden Blöcke wiederherstellen (WV 851 erledigt per Nachweis)
  db.run("UPDATE kw_status SET maengel_codes='', behobene_codes='A,C' WHERE schueler_id=801 AND kalenderwoche=40");
  db.run("UPDATE kw_status SET maengel_codes='', behobene_codes='D' WHERE schueler_id=801 AND kalenderwoche=41");
  db.run("UPDATE wiedervorlagen SET status='erledigt', frist_datum='2026-10-20', erledigt_datum='2026-10-05', erledigt_bemerkung='Nachweis (Post): Heft per Post eingegangen', erledigt_behoben='' WHERE id=851");
  db.run(`DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id=851${notizenAlt.length ? ' AND id NOT IN (' + notizenAlt.join(',') + ')' : ''}`);
  WV._soeben.clear();
}

console.log('\n══ Stufe 3 (2): Ampeln, Sammel-Erinnerung, Hersendung, Kontexthilfe, Rollen ══');
{
  sandbox.wvArtLabel = (a) => ({ post_an_rp: 'Vorlage per Post im RP', nachholung_naechste_durchsicht: 'Nachholung' })[a] || a;
  const kz = App.betriebKennzahlen(11);
  check(kz.azubis === 2 && kz.mangelAzubis === 1 && kz.wvOffen === 0 && ['gelb', 'gruen', 'rot'].includes(kz.ampel), `Betriebs-Kennzahlen (${kz.mangelAzubis} Mangel-Azubi, Ampel ${kz.ampel}, Ø ${kz.nachweisTage} Tage)`);
  check(kz.ampel === 'gelb' && !kz.wiederholer, 'Ein Azubi mit Mängeln, keine offene WV → gelb, kein Wiederholungsbetrieb');
  db.run(`INSERT INTO kontrolltermine (id,geplant_datum,status,typ,berufsschule_id) VALUES (801,'2026-06-01','durchgefuehrt','schulkontrolle',1)`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (8011,801,802,'nachholung_naechste_durchsicht',1)`);
  const kz2 = App.betriebKennzahlen(11);
  check(kz2.wiederholer && kz2.ampel === 'rot' && App.wiederholungsbetriebe().some(b => b.id === 11), 'Zwei Azubis mit Mängeln in 24 Monaten → Wiederholungsbetrieb (rot)');
  const sk = App.schuleKennzahlen(1);
  check(typeof sk.abdeckung === 'number' && typeof sk.mangelQuote === 'number' && ['rot', 'gelb', 'gruen', 'grau'].includes(sk.ampel), `Schul-Kennzahlen: Abdeckung ${sk.abdeckung} %, Mängelquote ${sk.mangelQuote} %, Ampel ${sk.ampel}`);
  // Sammel-Erinnerung
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (852,8001,801,'post_an_rp','2026-09-01','offen'),(853,8011,802,'nachholung_naechste_durchsicht','2026-10-30','offen')`);
  const gr = Workflows._sammelGruppen(false);
  const g11 = gr.find(g => g.betriebId === 11);
  check(g11 && g11.wvs.length === 1 && g11.wvs[0].id === 852, 'Sammel-Erinnerung gruppiert offene WV je Betrieb, fremde Ämter (Azubi 802) bleiben außen vor');
  check(Workflows._sammelGruppen(true).find(g => g.betriebId === 11)?.wvs.length === 1 && g11.wvs[0].ueberfaellig, 'Filter „nur überfällige" (Frist 01.09. < 15.09.)');
  check(/Frist 01\.09\.2026 \(überschritten\)/.test(Workflows._sammelBlock(g11)), `Azubi-Block nennt Art, Frist und Überschreitung (${Workflows._sammelBlock(g11)})`);
  check(!!App.VORLAGEN.wv_sammel && /\{azubi_block\}/.test(App.VORLAGEN.wv_sammel.body), 'Vorlage „Sammel-Erinnerung" vorhanden');
  // Hersendung, Kontexthilfe, Rollen (Quelltext)
  check(/istEinsendung \? 'Heft da' : 'Anw\.'/.test(read('src/js/modules/kontrolle.js')) && /Erinnerung: \$\{fehlendeHefte\.length\} Heft\(e\) fehlen/.test(read('src/js/modules/kontrolle.js')), 'Hersendung: Eingangsliste „Heft da" und Erinnerung an Betriebe fehlender Hefte');
  check(App.HILFE_MAP.kontrolle === 'help_5' && App.HILFE_MAP.wiedervorlagen === 'help_6' && App.HILFE_MAP.wartung === 'help_10' && /App\.kontextHilfe\(\)/.test(read('src/js/modules/keyboard-shortcuts.js')) && /_hilfeLinkEinblenden/.test(APP_SRC), 'F1 und ?-Link führen zur Hilfe der aktuellen Ansicht');
  check(/id="help_neu"/.test(read('src/js/modules/views.js')), '„Was ist neu" in der Hilfe');
  check(App.ROLLEN.assistenz.features.kontrolle === false && App.ROLLEN.berater.features.kontrolle === true && App.SIDEBAR_FEATURES.kontrolle && /data-feature="kontrolle"/.test(read('index.html')), 'Rollenprofile über die Sidebar-Schalter (Assistenz ohne Durchführung)');
  check(/Anschreiben: \$\{w\.mahnstufe \|\| 1\}×/.test(read('src/js/modules/schueler-akte.js')), 'Aktenvermerk zeigt die Versandhistorie der Wiedervorlagen');
}

console.log('\n══ E-Mails an Betriebe: Arbeitsliste, kompakter Mängel-Block, Versandnachweis ══');
{
  const W_SRC = read('src/js/modules/workflows.js');
  // Kompakter Block: je Code eine Zeile mit Wochen (Wortlaut der automatischen Bemerkung), Pflichtteile, keine Fehltage-Zeile
  const a = { nachname: 'Kopp', vorname: 'Lukas', ke: { id: 1, ergebnis: 'berichte_bis_termin_email', anwesend: 1, p_1_1_ausbildungsplan: 'nein', f_1_2_vertragliche_regelungen: '' },
    maengel: [{ ausbildungsjahr: 2, kalenderwoche: 40, maengel_codes: 'F' }, { ausbildungsjahr: 2, kalenderwoche: 41, maengel_codes: 'B,F,H' }, { ausbildungsjahr: 2, kalenderwoche: 44, maengel_codes: 'D' }, { ausbildungsjahr: 1, kalenderwoche: 50, maengel_codes: 'I' }] };
  const block = Workflows._azubiBlock([a], true);
  check(/^  - Kopp, Lukas: Berichte per E-Mail nachreichen/.test(block), 'Azubi-Zeile mit Ergebnis');
  check(/→ Fehlende Tagesberichte nachholen \(2 Wochen: AJ 2: KW 40, 41\)/.test(block) && /→ Unterschriften des Ausbilders \/ der Ausbilderin nachholen \(1 Woche: AJ 2: KW 41\)/.test(block), 'Je Code eine Zeile mit den Wochen statt je Woche eine Zeile');
  check(block.indexOf('Ausbilders') < block.indexOf('Fehlende Tagesberichte'), 'Reihenfolge wie in der Bemerkung (B vor F)');
  check(/→ Wetterangaben nachtragen \(1 Woche: AJ 2: KW 44\)\n/.test(block + '\n') && !/ohne Zusatzvereinbarung/.test(block), 'Wetter steht als Mangel ohne Hinweis-Zusatz – für alle Pflicht, auch ohne Zusatzvereinbarung');
  // Bemerkung des Prüfers im Block, Schlusssatz der Bestätigung „ohne Beanstandung“ nach Bemerkungen
  const autoZeile = App.autoHinweisStamm('B') + ' (1 Woche: AJ 2: KW 41)';
  // Haupt- und Unterpunkt nie doppelt: fehlt der Plan, steht nur „fehlt“
  {
    // Schreiben tragen die ausformulierte Fassung (App.HINWEISE_MAIL), die Bemerkung die kurze
    const U11 = App.HINWEISE_MAIL.p_1_1_unterschrift.nein, G11 = App.HINWEISE_MAIL.p_1_1_gefuehrt.nein, F11 = App.HINWEISE_MAIL.p_1_1_ausbildungsplan.fehlt;
    const mitKe = ke => Workflows._azubiBlock([{ nachname: 'Kopp', vorname: 'Lukas', maengel: [], ke: { id: 1, ergebnis: 'berichte_bis_termin_email', anwesend: 1, ...ke } }], true);
    const fehltBlock = mitKe({ p_1_1_ausbildungsplan: 'nein', p_1_1_gefuehrt: 'nein', p_1_1_unterschrift: 'nein' });
    check(fehltBlock.includes('→ ' + F11) && !fehltBlock.includes(G11) && !fehltBlock.includes(U11), 'Plan fehlt: nur der Satz „fehlt“, „nicht geführt“ und „Unterschrift fehlt“ entfallen');
    const daBlock = mitKe({ p_1_1_ausbildungsplan: 'ja', p_1_1_gefuehrt: 'nein', p_1_1_unterschrift: 'nein' });
    check(daBlock.includes('→ ' + G11) && daBlock.includes('→ ' + U11) && !daBlock.includes(F11) && daBlock.indexOf(G11) < daBlock.indexOf(U11) && daBlock.split(U11).length === 2, 'Plan vorhanden: „nicht geführt“ und „Unterschrift fehlt“ je einmal, in fester Reihenfolge');
    const nurU = mitKe({ p_1_1_ausbildungsplan: 'ja', p_1_1_unterschrift: 'nein' });
    check(nurU.includes('→ ' + U11) && !nurU.includes(G11), 'Nur „Unterschrift fehlt“ steht für sich');
  }
  const ok = { nachname: 'Roth', vorname: 'Isa', ke: { id: 2, ergebnis: 'in_ordnung', anwesend: 1, bemerkung: 'Heft sehr ordentlich, Wetter bitte künftig täglich\n' + autoZeile + '\n[AJ2/KW40] Skizze fehlt\n[Zulassung trotz Abweichung] intern' }, maengel: [] };
  const okBlock = Workflows._azubiBlock([ok], true);
  check(/^  - Roth, Isa: In Ordnung\n    Bemerkung: Heft sehr ordentlich, Wetter bitte künftig täglich\n {15}\[AJ2\/KW40\] Skizze fehlt$/.test(okBlock), `Bemerkung des Prüfers steht im Block – ohne automatische Code-Zeile und ohne internen Zulassungsvermerk: ${JSON.stringify(okBlock)}`);
  check(Workflows._bemerkungFuerBetrieb({ bemerkung: autoZeile + '\n  \n' }).length === 0 && Workflows._bemerkungFuerBetrieb(null).length === 0, 'Nur automatische Zeilen oder keine Bemerkung → nichts');
  check(Workflows._betriebHinweis([ok]) === 'bitte beachten Sie die Bemerkungen zu den einzelnen Auszubildenden.' && Workflows._betriebHinweis([{ ...ok, ke: { ...ok.ke, bemerkung: autoZeile } }]) === 'es besteht kein weiterer Handlungsbedarf.' && Workflows._betriebHinweis([]) === 'es besteht kein weiterer Handlungsbedarf.', 'Schlusssatz: mit Bemerkung „bitte beachten“, sonst „kein weiterer Handlungsbedarf“');
  check(App.VORLAGEN.betrieb_ok.platzhalter.includes('hinweis') && /Ausbildungsnachweise – \{hinweis\}/.test(App.VORLAGEN.betrieb_ok.body) && !/kein weiterer Handlungsbedarf/.test(App.VORLAGEN.betrieb_ok.body), 'Vorlage „ohne Beanstandung“ nutzt den Platzhalter {hinweis}');
  const okMail = App.renderVorlage('betrieb_ok', { azubi_block: okBlock, hinweis: Workflows._betriebHinweis([ok]), anrede: '', datum: '16.09.2026', schule: 'BS', schule_ort: '', pruefer: 'P', rp_adresse: '' });
  check(/Ausbildungsnachweise – bitte beachten Sie die Bemerkungen zu den einzelnen Auszubildenden\./.test(okMail.body) && /Bemerkung: Heft sehr ordentlich/.test(okMail.body), 'Bestätigung „ohne Beanstandung“ mit Bemerkung: Block und Schlusssatz weisen darauf hin');
  // Einmalige Migration einer von Hand angepassten Vorlage
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_betrieb_ok_body','Eigener Text.\n\nDanke – es besteht kein weiterer Handlungsbedarf.\n\nGruß')");
  App.run("DELETE FROM einstellungen WHERE schluessel='vorlage_hinweis_v1'");
  App.migrateDB();
  check(App.getVorlage('betrieb_ok').body === 'Eigener Text.\n\nDanke – {hinweis}\n\nGruß' && App.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_hinweis_v1'") === '1', 'Angepasste Vorlage: alter Schlusssatz einmalig durch {hinweis} ersetzt');
  App.migrateDB();
  check(App.getVorlage('betrieb_ok').body === 'Eigener Text.\n\nDanke – {hinweis}\n\nGruß', 'Migration läuft nicht doppelt');
  App.run("DELETE FROM einstellungen WHERE schluessel='vorlage_betrieb_ok_body'");
  check(/hinweis: this\._betriebHinweis\(d\.isDone \? g\.azubis : \[\]\)/.test(W_SRC) && /hinweis: this\._betriebHinweis\(isDone \? g\.azubis : \[\]\)/.test(W_SRC), 'E-Mail-Arbeitsliste und Brief-PDF übergeben den Hinweis');
  check(/→ Sonstige Beanstandungen, siehe Bemerkung \(1 Woche: AJ 1: KW 50\)/.test(block) && !/Fehltage/.test(block), 'Sonstiges mit Wochen, Fehltage ohne Zeile');
  check(/→ Der individuelle Ausbildungsplan \(Teil 1\.1\) fehlt im Berichtsheft\. Bitte legen Sie ihn bei/.test(block) && !/→ 1\.1 Ausbildungsplan fehlt/.test(block), 'Fehlender Pflichtteil steht ausformuliert im Block (nicht die Kurzfassung der Bemerkung)');
  check(!/AJ 2, KW 40:/.test(block), 'Alte Wochen-Zeilen sind weg');
  check(/mit Zusatzvereinbarung/.test(Workflows._azubiBlock([{ ...a, ke: { ...a.ke, f_1_2_vertragliche_regelungen: 'ja' } }], true)) === false && /Wetterangaben nachtragen \(1 Woche: AJ 2: KW 44\)\n/.test(Workflows._azubiBlock([{ ...a, ke: { ...a.ke, f_1_2_vertragliche_regelungen: 'ja' } }], true) + '\n'), 'Mit Zusatzvereinbarung derselbe Wortlaut');
  // mailto-Grenze
  check(Workflows.mailtoPasst('a@b.de', 'Test', 'kurz') === true && Workflows.mailtoPasst('a@b.de', 'Test', 'ä'.repeat(400)) === false, 'mailtoPasst: kurz ja, 400 Umlaute (kodiert 2400 Zeichen) nein');
  sandbox.location = { href: '' };
  const clip = []; sandbox.navigator.clipboard = { writeText: async (t) => { clip.push(t); } };
  const toasts = []; App.toast = (m, t) => toasts.push(m);
  let r = Workflows.openMailto('a@b.de', 'Betreff', 'kurz');
  check(r.geoeffnet === true && r.zwischenablage === false && /^mailto:a@b\.de\?subject=Betreff&body=kurz$/.test(sandbox.location.href), 'Kurzer Text: kompletter Link');
  r = Workflows.openMailto('a@b.de', 'Betreff', 'ä'.repeat(400), '', '', { still: true });
  check(r.geoeffnet === true && r.zwischenablage === true && sandbox.location.href === 'mailto:a@b.de?subject=Betreff' && clip[clip.length - 1] === 'ä'.repeat(400) && toasts.length === 0, 'Langer Text: Link nur mit Betreff, Text in der Zwischenablage, mit still kein Toast');
  Workflows.openMailto('a@b.de', 'Betreff', 'ä'.repeat(400));
  check(toasts.some(m => /Strg\+V/.test(m)), 'Ohne still: der bekannte Hinweis als Toast');
  // Arbeitsliste an einem durchgeführten Termin: zwei Betriebe, einer ohne E-Mail
  sandbox.addDaysStr = (n) => { const d = new Date('2026-09-15T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  db.run(`INSERT INTO betriebe (id,name,betriebsnummer,email,ansprechpartner) VALUES (21,'Gärtnerei Mail','B-21','mail@example.org','Frau Grün'),(22,'Gärtnerei Brief','B-22','','')`);
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,klasse_id,jahrgang_id,betrieb_id,ausbildungsbeginn,ausbildungsende,zustaendiges_amt,ibykus_id) VALUES
    (901,'Eins','Erik',1,1,1,21,'2024-09-01','2027-08-31','93','IB-901'),(902,'Zwei','Zoe',1,1,1,21,'2024-09-01','2027-08-31','93','IB-902'),(903,'Drei','Dora',1,1,1,22,'2024-09-01','2027-08-31','93','IB-903')`);
  db.run(`INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (900,1,'2026-09-16','Muster, Max','durchgefuehrt','schulkontrolle')`);
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (900,901),(900,902),(900,903)`);
  db.run(`INSERT INTO kontrollergebnisse (id,kontrolltermin_id,schueler_id,ergebnis,anwesend) VALUES (9001,900,901,'post_an_rp',1),(9002,900,902,'in_ordnung',1),(9003,900,903,'',0)`);
  db.run(`INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft) VALUES (901,2,40,'A,F',0,1)`);
  db.run(`INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,status) VALUES (950,9001,901,'post_an_rp','2026-09-26','offen')`);
  // Azubi-E-Mails: 901 hat eine (→ CC), 902 keine, 903 gehört zum anderen Betrieb
  db.run(`UPDATE schueler SET email=' Erik.Eins@example.org ' WHERE id=901`);
  db.run(`UPDATE schueler SET email='dora@example.org' WHERE id=903`);
  App.invalidateTerminCache();
  let modal = null; App.openModal = (t, b, f) => { modal = { t, b, f }; }; App.closeModal = () => {};
  Workflows.emailBetriebIndividuell(900);
  check(modal && /E-Mails an 2 Betriebe/.test(modal.t) && /id="betriebMailListe"/.test(modal.b) && /id="betriebMailFuss"/.test(modal.f), 'Ein Dialog mit Liste und Fußzeile');
  check(Workflows._betriebMailOffen().length === 1 && /✉︎ Nächste einzeln öffnen \(Gärtnerei Mail\)/.test(modal.f), 'Fußzeile: „Nächste einzeln öffnen“ im Menü – der Betrieb ohne E-Mail zählt nicht');
  check(/Gärtnerei Mail/.test(modal.b) && /Mängelmitteilung/.test(modal.b) && /→ Unterschriften des\/der Auszubildenden nachholen \(1 Woche: AJ 2: KW 40\)/.test(modal.b) && /Keine E-Mail hinterlegt/.test(modal.b) && /✎ Brief/.test(modal.b) && /Workflows\.briefeBearbeiten\(900, \{ nurKey:/.test(modal.b), 'Zeilen: Vorlage, Nachzuholendes je Azubi, Brief-Knopf ohne E-Mail');
  check(!/E-Mail \$\{i\} von \$\{mit\.length\}/.test(W_SRC) && !/btnNaechsteMail/.test(W_SRC) && /_naechsteBetriebMail\(\) \{/.test(W_SRC), 'Keine Kette von Zwischendialogen mehr');
  const d = Workflows._individualData;
  check(Workflows._betriebMailOffen().length === 1 && Workflows._betriebMailOffen()[0].g.name === 'Gärtnerei Mail', 'Offen ist genau der Betrieb mit E-Mail');
  toasts.length = 0;
  Workflows._naechsteBetriebMail();
  check(d.status[0] && /^geöffnet \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}/.test(d.status[0].zeit) && /^mailto:mail@example\.org\?subject=/.test(sandbox.location.href), 'Nächste öffnen: Outlook-Link gestartet, Zeile als geöffnet gemerkt');
  const w950 = App.query('SELECT * FROM wiedervorlagen WHERE id=950')[0];
  check(w950.versand_datum === '2026-09-15' && w950.versand_art === 'email' && w950.mahnstufe === 1, `Versandnachweis an der Wiedervorlage des Azubis (${w950.versand_datum}, Stufe ${w950.mahnstufe})`);
  const notizen = () => App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=950');
  check(notizen() === 1 && /Mängelmitteilung per E-Mail versendet/.test(App.scalar('SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=950')), 'Notiz „Mängelmitteilung per E-Mail versendet“');
  {
    const offen = App.nachbereitungStand(900).schritte.flatMap(x => x.offen.map(o => o.name));
    check(!App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900') && offen.includes('Gärtnerei Brief') && offen.length === 2, `Noch offen: Schule und der Betrieb ohne E-Mail (${offen.join(', ')})`);
    App.nachbereitungVonHand(900, 'schule', 'hand'); App.nachbereitungVonHand(900, 'betriebe', 'hand');
    check(App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900') === App._heuteIso(), 'Alle Schritte erledigt → Termin nachbereitet');
  }
  check(Workflows._betriebMailOffen().length === 0 && /Alle 1 E-Mails an Betriebe erledigt/.test(Workflows._betriebMailFussHtml()), 'Fußzeile: alle erledigt');
  check(/✓ geöffnet/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)) && /E-Mail-Link erneut öffnen/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Zeile zeigt „geöffnet“, das Menü „erneut öffnen“');
  Workflows._openIndividualEmail(900, 0);
  check(notizen() === 1 && App.scalar('SELECT mahnstufe FROM wiedervorlagen WHERE id=950') === 1, 'Erneutes Öffnen ist kein zweites Anschreiben (keine zweite Notiz, Mahnstufe bleibt)');
  check(!toasts.some(m => /geöffnet$/.test(m)), 'Kein „E-Mail an … geöffnet“-Toast mehr – der Stand steht in der Zeile');
  // Zu langer Text: Zeile kündigt es an, Öffnen legt den Text in die Zwischenablage
  d.betriebe[0].azubis[0].maengel = Array.from({ length: 20 }, (_, i) => ({ ausbildungsjahr: 1 + (i % 3), kalenderwoche: 36 + i, maengel_codes: 'A,B,C,E,F,G' }));
  check(Workflows._betriebMailPasst(0) === false && /Text zu lang für den Link/.test(Workflows._betriebMailZeile(d.betriebe[0], 0).replace(/✓ geöffnet[^<]*/, '')) === false, 'Geöffnete Zeile zeigt den Vorab-Hinweis nicht mehr (Status hat Vorrang)');
  delete d.status[0];
  check(/er ist zu lang für den Link und wird kopiert/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Der Menüeintrag kündigt „zu lang für den Link“ an');
  clip.length = 0;
  Workflows._openIndividualEmail(900, 0);
  check(d.status[0].zwischenablage === true && clip.length === 1 && /Fehlende Tagesberichte nachholen/.test(clip[0]) && /^Berichtsheftkontrolle – Ergebnis für Eins, Erik(?: \(\d\. Lj\.\))? \/ Zwei, Zoe(?: \(\d\. Lj\.\))?$/.test(decodeURIComponent(String(sandbox.location.href).replace(/^mailto:mail@example\.org\?subject=/, ''))) && !/[&?]body=/.test(sandbox.location.href), 'Zu lang: Link nur mit Betreff (ohne CC), Text in der Zwischenablage, Zeile merkt es');
  check(/Text liegt in der Zwischenablage – in Outlook mit Strg\+V einfügen/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Zeile sagt nach dem Öffnen: Strg+V in Outlook');
  Workflows._betriebMailKopieren(0);
  await new Promise(r => setTimeout(r, 0));
  check(/^An: mail@example\.org\nBetreff: /.test(clip[clip.length - 1]) && !/CC:/.test(clip[clip.length - 1]), '„▤ Text“ kopiert Empfänger, Betreff und Text – ohne CC');
  check(/E-Mails an die Betriebe nach der Kontrolle/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt die Arbeitsliste');
  App.toast = () => {};
}

console.log('\n══ Outlook-Entwürfe (.eml) mit Durchsichtsbögen als ZIP ══');
{
  const W_SRC = read('src/js/modules/workflows.js');
  // .eml-Aufbau
  const b64dec = (s) => Buffer.from(s.replace(/\s/g, ''), 'base64').toString('utf8');
  const eml = App.emlErzeugen({ to: 'mail@example.org', subject: 'Berichtsheftkontrolle – Ergebnis für Müller, Jörg', body: 'Sehr geehrte Damen und Herren,\n\nÄnderung nötig.\n', anhaenge: [{ name: 'BH-Durchsicht_Müller Jörg.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]) }] });
  check(/^X-Unsent: 1\r\n/.test(eml) && /\r\nTo: mail@example\.org\r\n/.test(eml) && /\r\nMIME-Version: 1\.0\r\n/.test(eml), 'Kopf: X-Unsent (Outlook öffnet als Entwurf), Empfänger, MIME, CRLF');
  const subj = eml.match(/\r\nSubject: =\?UTF-8\?B\?([^?]+)\?=\r\n/);
  check(subj && b64dec(subj[1]) === 'Berichtsheftkontrolle – Ergebnis für Müller, Jörg', 'Betreff mit Umlauten als kodiertes Wort');
  const grenze = eml.match(/boundary="([^"]+)"/)[1];
  const teile = eml.split('--' + grenze).slice(1, -1);
  check(teile.length === 2 && /Content-Type: text\/plain; charset="utf-8"\r\nContent-Transfer-Encoding: base64/.test(teile[0]), 'Zwei Teile: Text (base64, utf-8) und Anhang');
  check(b64dec(teile[0].split('\r\n\r\n')[1]) === 'Sehr geehrte Damen und Herren,\n\nÄnderung nötig.\n', 'Text kommt unverändert zurück (Umlaute, Zeilenumbrüche)');
  check(/Content-Type: application\/pdf; name="BH-Durchsicht_Mueller_Joerg\.pdf"\r\nContent-Disposition: attachment; filename="BH-Durchsicht_Mueller_Joerg\.pdf"\r\nContent-Transfer-Encoding: base64/.test(teile[1]) && b64dec(teile[1].split('\r\n\r\n')[1]) === '%PDF-', 'PDF-Anhang mit sicherem Dateinamen, Inhalt base64');
  check(/\r\n--[^\r\n]+--\r\n$/.test(eml), 'Abschluss-Grenze am Ende');
  const ohne = App.emlErzeugen({ to: 'a@b.de', subject: 'Test', body: 'kurz' });
  check(!/multipart/.test(ohne) && /Content-Type: text\/plain; charset="utf-8"/.test(ohne) && /Subject: Test\r\n/.test(ohne), 'Ohne Anhang: einfacher Text-Teil, ASCII-Betreff unkodiert');
  {
    const mh = App.emlErzeugen({ to: 'a@b.de', subject: 'x', body: 'Text', html: '<p>Tabelle</p>' });
    const g = mh.match(/Content-Type: multipart\/alternative; boundary="([^"]+)"/);
    check(g && !/multipart\/mixed/.test(mh) && mh.indexOf('text/plain') < mh.indexOf('text/html') && new RegExp('--' + g[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '--').test(mh), 'Mit HTML ohne Anhang: multipart/alternative, zuerst Text, dann HTML, sauber geschlossen');
  }
  check(/\r\n\r\n[A-Za-z0-9+\/=\r\n]+$/.test(App.emlErzeugen({ to: 'a@b.de', subject: 'x', body: 'ä'.repeat(3000) })) && App.emlErzeugen({ to: 'a@b.de', subject: 'x', body: 'ä'.repeat(3000) }).split('\r\n').every(z => z.length <= 78), 'Langer Text: base64 in Zeilen von höchstens 76 Zeichen – keine Längengrenze');
  // ZIP je Termin: eine .eml je Betrieb mit E-Mail, Bögen der bewerteten Azubis, LIESMICH
  vm.runInContext(read('libs/pizzip.js'), sandbox, { filename: 'pizzip.js' });
  check(typeof sandbox.PizZip === 'function', 'PizZip aus libs/ steht bereit');
  sandbox.PDFExport = { bogenBytes: (tid, sid) => ({ name: `BH-Durchsicht_${sid}.pdf`, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, sid & 255]) }) };
  let download = null; App.downloadBlob = (bytes, name, mime) => { download = { bytes, name, mime }; };
  db.run("UPDATE kontrolltermine SET nachbereitet_am='' WHERE id=900");
  db.run("UPDATE wiedervorlagen SET versand_datum='', versand_art='', mahnstufe=0 WHERE id=950");
  db.run('DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id=950');
  App.invalidateTerminCache();
  Workflows.emailBetriebIndividuell(900);
  const d = Workflows._individualData;
  d.status = {};
  d.statusAzubi = {};
  check(/btn-primary" onclick="Workflows\.betriebMailsAlsZip\(\)"[^>]*>⬇ Alle als Outlook-Entwürfe \(ZIP\): 1 Betrieb \+ \d+ Azubis?</.test(Workflows._betriebMailFussHtml()) && (Workflows._betriebMailFussHtml().match(/class="btn btn-primary/g) || []).length === 1, 'ZIP ist der einzige Hauptknopf, der E-Mail-Link steht im Menü');
  Workflows.betriebMailsAlsZip();
  check(download && download.name === 'E-Mails_Betriebe_BS_Freiburg_Hauptstelle_2026-09-16.zip' && download.mime === 'application/zip', `ZIP heruntergeladen (${download && download.name})`);
  const zip = new sandbox.PizZip(download.bytes);
  const namen = Object.keys(zip.files).sort();
  console.log('    ZIP: ' + namen.join(', '));
  check(namen.includes('01_Betrieb_Gaertnerei_Mail.eml') && namen.includes('01_Azubi_Eins_Erik.eml') && namen.includes('LIESMICH.txt') && namen.filter(n => /_Betrieb_/.test(n)).length === 1, `Inhalt: eine .eml je Betrieb mit E-Mail, je Azubi mit E-Mail eine eigene, LIESMICH (${namen.join(', ')})`);
  const emlB = zip.file('01_Betrieb_Gaertnerei_Mail.eml').asText();
  check(/^X-Unsent: 1\r\n/.test(emlB) && /To: mail@example\.org/.test(emlB) && /filename="BH-Durchsicht_901\.pdf"/.test(emlB) && /filename="BH-Durchsicht_902\.pdf"/.test(emlB) && (emlB.match(/Content-Disposition: attachment/g) || []).length === 2, 'Entwurf des Betriebs: Empfänger, je ein Bogen für die bewerteten Azubis');
  // Datenschutz: niemand in Kopie, jeder Azubi bekommt nur das Eigene
  check(!/\r\nCc:/i.test(emlB) && !/Erik\.Eins@example\.org/.test(emlB) && !/dora@example\.org/.test(emlB), 'Betriebs-Entwurf ohne CC – keine Azubi-Adresse im Kopf');
  const emlA = zip.file('01_Azubi_Eins_Erik.eml').asText();
  // Textfassung (text/plain) eines Entwurfs – auch in multipart/alternative
  const teilA = (eml) => { const m = eml.match(/Content-Type: text\/plain; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+\/=\r\n]+?)(?:\r\n\r\n|\r\n--|$)/); return m ? b64dec(m[1]) : ''; };
  const textA = teilA(emlA);
  check(/^X-Unsent: 1\r\n/.test(emlA) && /\r\nTo: Erik\.Eins@example\.org\r\n/.test(emlA) && !/\r\nCc:/i.test(emlA) && !/mail@example\.org/.test(emlA.split('\r\n\r\n')[0]), 'Azubi-Entwurf: an die eigene Adresse (getrimmt), niemand in Kopie');
  check((emlA.match(/Content-Disposition: attachment/g) || []).length === 1 && /filename="BH-Durchsicht_901\.pdf"/.test(emlA) && !/BH-Durchsicht_902/.test(emlA), 'Azubi-Entwurf trägt nur den eigenen Bogen');
  check(/^Guten Tag Erik Eins,/.test(textA) && /Fehlende Tagesberichte nachholen \(1 Woche: AJ 2: KW 40\)/.test(textA) && /Ihr Ausbildungsbetrieb \(Gärtnerei Mail\) hat ebenfalls eine Mitteilung über das Ergebnis erhalten\./.test(textA) && /Durchsichtsbogen zu Ihrem Berichtsheft finden Sie im Anhang/.test(textA), `Azubi-Text: Anrede, eigene Nacharbeit, Hinweis „Betrieb ebenfalls informiert“, Bogen im Anhang (${JSON.stringify(textA.slice(0, 80))})`);
  // ── HTML-Fassung mit Tabellen (Nov. 2026: „schöner formatiert, mit Tabelle zum Herauskopieren“) ──
  {
    const htmlVon = (eml) => { const m = eml.match(/Content-Type: text\/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+\/=\r\n]+?)(?:\r\n\r\n|\r\n--|$)/); return m ? b64dec(m[1]) : ''; };
    const htmlB = htmlVon(emlB), textB = teilA(emlB);
    check(/Content-Type: multipart\/mixed/.test(emlB) && /Content-Type: multipart\/alternative/.test(emlB) && emlB.indexOf('multipart/alternative') < emlB.indexOf('Content-Disposition: attachment'), 'Entwurf: Text- und HTML-Fassung (multipart/alternative) vor den Anhängen');
    check(/<table[^>]*border-collapse:collapse/.test(htmlB) && /Ergebnis je Auszubildender\/Auszubildendem/.test(htmlB) && /Was ist noch zu erledigen\?/.test(htmlB) && /<th[^>]*>Was ist nachzuholen\?<\/th>/.test(htmlB) && /<th[^>]*>Erledigt am<\/th>/.test(htmlB), 'HTML: Übersicht je Azubi und Liste „Was ist noch zu erledigen?“ als Tabellen');
    check(/Eins, Erik/.test(htmlB) && /Fehlende Tagesberichte nachholen \(1 Woche: AJ 2: KW 40\)/.test(htmlB) && /Mängel/.test(htmlB) && /In Ordnung/.test(htmlB), 'HTML: Namen, Ergebnis (In Ordnung / Mängel) und offene Punkte stehen in den Tabellen');
    {
      const teil2 = htmlB.split('Was ist noch zu erledigen?')[1] || '';
      check((teil2.match(/Eins, Erik/g) || []).length === 1 && /– Fehlende Tagesberichte nachholen/.test(teil2), 'Erledigen-Tabelle: jeder Azubi genau eine Zeile, Punkte als Liste in derselben Zelle');
      check(/eine Zeile je Auszubildender\/Auszubildendem/.test(teil2), 'Erledigen-Tabelle sagt: eine Zeile je Azubi');
    }
    // ── Lehrjahr (Klassenstufe) – Betriebe mit Azubis in verschiedenen Lehrjahren ──
    {
      const W = Workflows;
      const st = d.betriebe[0].azubis.map(a => W._azubiStand(a));
      const mitLj = st.filter(x => x.lehrjahr);
      check(mitLj.length >= 1 && mitLj.every(x => /^\d\. Lehrjahr$/.test(x.lehrjahr)), `Lehrjahr je Azubi zum Termin (${st.map(x => x.name + ': ' + (x.lehrjahr || '–')).join(', ')})`);
      check(/<th[^>]*>Lehrjahr<\/th>/.test(htmlB) && /<th[^>]*>Lehrjahr<\/th>[\s\S]*Was ist nachzuholen/.test(htmlB.split('Was ist noch zu erledigen?')[1] || ''), 'Beide Tabellen der Betriebs-E-Mail haben die Spalte „Lehrjahr“');
      check(new RegExp('  - Eins, Erik \\(' + (W._ljZahl(d.betriebe[0].azubis.find(a => a.id === 901))) + '\\. Lehrjahr\\): ').test(textB), 'Textfassung: „Name (n. Lehrjahr): Ergebnis“');
      check(/<th[^>]*>Lehrjahr<\/th>/.test(W._betriebTabellenHtml(d.betriebe[0].azubis, false)), 'Vor der Kontrolle: Namensliste mit Lehrjahr');
      const L = (arr) => W.lehrjahreText(arr.map(n => ({ lehrjahr: n })));
      check(L([2]) === '2. Lehrjahr' && L([2, 1, 2]) === '1. und 2. Lehrjahr' && L([3, 1, 2]) === '1., 2. und 3. Lehrjahr' && L([null]) === '' && L([]) === '', 'lehrjahreText: einzeln, zwei, drei, ohne Angabe');
      const c = W._lehrjahrCtx([{ lehrjahr: 1 }, { lehrjahr: 2 }], null, 'GaLa1 + GaLa2');
      check(c.lehrjahr === '1. und 2. Lehrjahr' && c.lehrjahr_satz === 'Betroffen sind die Auszubildenden im 1. und 2. Lehrjahr (Klassen GaLa1 + GaLa2).' && c.lehrjahr_betreff === ' – 1. und 2. Lehrjahr' && c.lehrjahr_klammer === ', 1. und 2. Lehrjahr', 'Platzhalter {lehrjahr}, {lehrjahr_satz}, {lehrjahr_betreff}, {lehrjahr_klammer}');
      const leer = W._lehrjahrCtx([{ lehrjahr: null }], null, '–');
      check(leer.lehrjahr === '' && leer.lehrjahr_satz === '' && leer.lehrjahr_betreff === '', 'Ohne bekanntes Lehrjahr: Platzhalter leer');
      // BCC: Satz im Text, Lehrjahr im Betreff; leerer Satz hinterlässt keine Lücke
      const ctxB = { ...W._ctxTermin(900).ctx };
      const rB = W._mailVorlage('betrieb_bcc', W._antwortCtx(ctxB));
      check(ctxB.lehrjahr && rB.betreff.endsWith(' – ' + ctxB.lehrjahr) && rB.body.includes(ctxB.lehrjahr_satz) && !/\n{3,}/.test(rB.body), `Rundmail an Betriebe (BCC): Lehrjahr im Betreff und als Satz (${rB.betreff})`);
      const rA = W._mailVorlage('azubi_bcc', W._antwortCtx(ctxB));
      check(rA.betreff.includes(ctxB.lehrjahr) && rA.body.includes(ctxB.lehrjahr_satz), 'Rundmail an Azubis (BCC): Lehrjahr im Betreff und als Satz');
      const rL = W._mailVorlage('betrieb_bcc', W._antwortCtx({ ...ctxB, lehrjahr: '', lehrjahr_satz: '', lehrjahr_betreff: '' }));
      check(!/\n{3,}/.test(rL.body) && !/Betroffen sind/.test(rL.body), 'Ohne Lehrjahr: kein Satz, keine Leerzeilen-Lücke');
      // Angepasste Vorlage aus der Zeit vor dem Lehrjahr: Zusatz wird nachgerüstet
      const altVorlage = App.getVorlage;
      App.getVorlage = (typ) => typ === 'betrieb_bcc' ? { betreff: 'Durchsicht am {datum}', body: 'Hallo,\n\nam {datum} ist Durchsicht.\n\nGruß' } : altVorlage.call(App, typ);
      const rN = W._lehrjahrNachruesten('betrieb_bcc', { betreff: 'Durchsicht am 16.09.2026', body: 'Hallo,\n\nam 16.09.2026 ist Durchsicht.\n\nGruß' }, ctxB);
      App.getVorlage = altVorlage;
      check(rN.betreff === 'Durchsicht am 16.09.2026' + ctxB.lehrjahr_betreff && rN.body === 'Hallo,\n\nam 16.09.2026 ist Durchsicht.\n\n' + ctxB.lehrjahr_satz + '\n\nGruß', 'Angepasste Rundmail-Vorlage ohne {lehrjahr}: Betreffzusatz und Satz nach dem ersten Absatz');
      check(/Workflows\._lehrjahrNachruesten\('betrieb_bcc'|this\._lehrjahrNachruesten\('betrieb_bcc'/.test(read('src/js/modules/workflows.js')) && /this\._lehrjahrNachruesten\('azubi_bcc'/.test(read('src/js/modules/workflows.js')), 'Beide Rundmails rüsten das Lehrjahr nach');
      // Betreff der Ergebnis-Mail nennt das Lehrjahr kurz
      check(/\(\d\. Lj\.\)/.test(W._betriebMailInhalt(0).betreff), 'Betreff der Betriebs-E-Mail: „Name (n. Lj.)“');
    }
    check(/muss nicht zurückgesendet werden/.test(Workflows.CHECKLISTE_HINWEIS) && Workflows.CHECKLISTE_PRUEFPUNKTE.length >= 8 && /Workflows\.betriebMailOption\('checkliste'/.test(Workflows._betriebMailOptionenHtml()), 'Checkliste: Hinweis „nur Unterstützung, keine Rücksendung“, Prüfpunkte, Option in der Liste');
    check(/Anlagen \(2\)/.test(htmlB) && /BH-Durchsicht_901\.pdf/.test(htmlB) && /Anlagen \(2\):\n  - BH-Durchsicht_901\.pdf\n  - BH-Durchsicht_902\.pdf/.test(textB), 'Anlagen in HTML- und Textfassung aufgezählt');
    check(!/\u0001/.test(htmlB + textB) && /  - Eins, Erik(?: \(\d\. Lehrjahr\))?: /.test(textB), 'Textfassung behält den Block je Azubi, keine Marke bleibt stehen');
    check(/<style|class=/.test(htmlB) === false && /bgcolor="#2A2623"/.test(htmlB) && /mso-data-placement:same-cell|<td/.test(htmlB) && /lang="de"/.test(htmlB), 'HTML nur mit Inline-Stilen (Outlook), Kopfzeile schwarz, lang="de"');
    const htmlA = htmlVon(emlA);
    check(/Bitte holen Sie Folgendes nach/.test(htmlA) && /<table/.test(htmlA) && /Fehlende Tagesberichte nachholen/.test(htmlA) && !/Gärtnerei Mail hat|BH-Durchsicht_902/.test(htmlA), 'Azubi-Entwurf: Nacharbeit als Tabelle, nur der eigene Bogen');
    // Stand je Azubi – eine Quelle für Brief und Mail
    const st = d.betriebe[0].azubis.map(a => Workflows._azubiStand(a));
    check(st.some(x => x.art === 'maengel' && x.status === 'Mängel' && x.nachzuholen.length) && st.every(x => ['ok', 'maengel', 'offen'].includes(x.art)), 'Stand je Azubi: ok / maengel / offen mit offenen Punkten');
    // Ankündigung vor der Kontrolle: einfache Namensliste als Tabelle
    check(/<table/.test(Workflows._betriebTabellenHtml(d.betriebe[0].azubis, false)) && !/Was ist noch zu erledigen/.test(Workflows._betriebTabellenHtml(d.betriebe[0].azubis, false)), 'Vor der Kontrolle: Tabelle nur mit den Namen');
    // E-Mail-Link (mailto) bleibt reiner Text ohne Anlagenliste
    check(!/Anlagen/.test(Workflows._betriebMailInhalt(0).body) && /<html/.test(Workflows._betriebMailInhalt(0).html), 'Ohne Entwurf (E-Mail-Link): Text ohne Anlagenliste, HTML für die Vorschau');
    // Einzelner Entwurf je Betrieb, fehlende Bögen werden gemeldet
    const pdfAlt = sandbox.PDFExport.bogenBytes;
    sandbox.PDFExport.bogenBytes = (tid, sid) => { if (sid === 902) throw new Error('kein Logo'); return pdfAlt(tid, sid); };
    const e = Workflows._betriebEntwurf(0);
    check(e && e.anhaenge.length === 1 && e.fehlend.length === 1 && /Anlagen \(1\)/.test(e.m.html), `Fehler beim Bogen: Entwurf mit den übrigen Bögen, fehlender wird gemeldet (${e && e.fehlend.join(', ')})`);
    sandbox.PDFExport.bogenBytes = pdfAlt;
    const toasts = []; const tAlt = App.toast; App.toast = (m, art) => toasts.push(m);
    download = null;
    Workflows.betriebEntwurfLaden(0);
    App.toast = tAlt;
    check(download && /^Betrieb_Gaertnerei_Mail_2026-09-16\.eml$/.test(download.name) && /X-Unsent: 1/.test(String(download.bytes)) && toasts.some(t => /2 Bögen/.test(t)), `⬇ Entwurf: eine .eml nur für diesen Betrieb mit allen Bögen (${download && download.name})`);
    check(/Workflows\.betriebEntwurfLaden\(0\)/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Betriebszeile hat den Knopf „⬇ Entwurf“');
    // Ergebnis im Dateinamen des Bogens
    const PDF_SRC = read('src/js/modules/pdf-export.js');
    const PE = vm.runInNewContext('(' + PDF_SRC.match(/bogenStatus\(ke\) \{[\s\S]*?\n  \}/)[0].replace(/^bogenStatus/, 'function') + ')');
    check(PE({ ergebnis: 'in_ordnung' }) === 'OK' && PE({ ergebnis: 'post_an_rp' }) === 'Maengel' && PE({ ergebnis: 'nachholung_naechste_durchsicht' }) === 'Maengel' && PE({ ergebnis: '' }) === '' && PE(null) === '', 'Status im Dateinamen: OK / Maengel / ohne Ergebnis leer');
    check(/BH-Durchsicht_\$\{status \? status \+ '_' : ''\}\$\{schuelerList\[0\]\.nachname\}/.test(PDF_SRC), 'Bogen eines Azubis heißt „BH-Durchsicht_OK_Name…“ bzw. „BH-Durchsicht_Maengel_Name…“');
  }
  const andere = d.betriebe[0].azubis.filter(x => x.id !== 901).map(x => x.nachname);
  check(andere.length >= 1 && andere.every(n => !textA.includes(n)) && !/\n{3,}/.test(textA), `Azubi-Text nennt keinen anderen Azubi des Betriebs (${andere.join(', ')}) und hat keine Leerlücken`);
  check(Workflows._azubiMailEmpfaenger().every(x => x.to && x.to.includes('@')) && Workflows._azubiMailAdresse({ email: ' a@x.de ' }) === 'a@x.de' && Workflows._azubiMailAdresse({ email: 'kein-at' }) === '' && Workflows._azubiMailAdresse({}) === '', 'Azubi-Adressen: getrimmt, ohne ungültige oder leere');
  const zeileB = Workflows._betriebMailZeile(d.betriebe[0], 0);
  check(/eigene E-Mail an Erik\.Eins@example\.org/.test(zeileB) && !/CC Azubi/.test(zeileB) && /Workflows\._openAzubiEmail\(0,\s*\d+\)/.test(zeileB) && /Workflows\._azubiMailVorschau\(0,\s*\d+\)/.test(zeileB) && /azubiEntwurfLaden\(0,\s*\d+\)/.test(zeileB) && /✓ Entwurf erzeugt \d\d\.\d\d\.\d{4}/.test(zeileB), 'Betriebszeile: je Azubi „eigene E-Mail an …“ mit Öffnen/Vorschau statt „CC Azubi“');
  // Typ je Azubi: in Ordnung → eigene Bestätigung, auch wenn der Betrieb eine Mängelmitteilung bekommt
  {
    const ia = d.betriebe[0].azubis.findIndex(x => x.id === 901);
    check(Workflows._azubiMailInhalt(0, ia).typ === 'azubi_maengel', 'Azubi mit Mängeln → azubi_maengel');
    const merk = d.betriebe[0].azubis[ia];
    d.betriebe[0].azubis[ia] = { ...merk, ke: { ...merk.ke, ergebnis: 'in_ordnung', bemerkung: 'Sehr ordentlich' }, maengel: [] };
    const mo = Workflows._azubiMailInhalt(0, ia);
    check(mo.typ === 'azubi_ok' && /ohne Beanstandung/.test(mo.body) && /Bemerkung: Sehr ordentlich/.test(mo.body) && !/Bitte holen Sie Folgendes nach/.test(mo.body), `Azubi ohne Beanstandung → eigene Bestätigung mit Bemerkung (${mo.typ})`);
    d.betriebe[0].azubis[ia] = { ...merk, ke: { ...merk.ke, ergebnis: '', anwesend: 0 }, maengel: [] };
    const mn = Workflows._azubiMailInhalt(0, ia);
    check(mn.typ === 'azubi_nachholung' && /nicht anwesend/.test(mn.body) && /\d\d\.\d\d\.\d{4}/.test(mn.body), `Abwesender Azubi → eigene Nachhol-Aufforderung mit Frist (${mn.typ})`);
    d.isDone = false;
    const mv = Workflows._azubiMailInhalt(0, ia);
    check(mv.typ === 'azubi_ankuendigung' && /wurde ebenfalls über den Termin informiert/.test(mv.body) && !/Anhang/.test(mv.body), `Vor der Kontrolle → eigene Terminankündigung (${mv.typ})`);
    d.isDone = true; d.betriebe[0].azubis[ia] = merk;
    // Option aus / Adresse = Betrieb
    d.opts.azubis = false;
    check(Workflows._azubiMailEmpfaenger().length === 0 && !/eigene E-Mail an/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Option „Eigene E-Mail je Azubi“ aus → keine Azubi-Entwürfe');
    d.opts.azubis = true;
    const gleich = { ...merk, email: 'MAIL@example.org' };
    d.betriebe[0].azubis[ia] = gleich;
    check(!Workflows._azubiMailEmpfaenger().some(x => x.a === gleich), 'Azubi-Adresse = Betriebs-Adresse → kein zweiter Entwurf');
    d.betriebe[0].azubis[ia] = merk;
    check(['azubi_ankuendigung', 'azubi_ok', 'azubi_maengel', 'azubi_nachholung'].every(k => App.VORLAGEN[k] && /\{azubi_anrede\}/.test(App.VORLAGEN[k].body) && /\{betrieb_hinweis\}/.test(App.VORLAGEN[k].body) && !/\{azubi_block\}/.test(App.VORLAGEN[k].body)), 'Vier Azubi-Vorlagen: Anrede, Betriebs-Hinweis, kein Sammelblock');
    check(!/_betriebMailCc/.test(read('src/js/modules/workflows.js')) && !/cc: m\.cc/.test(read('src/js/modules/workflows.js')) && !/cc: m\.cc/.test(read('src/js/modules/brief-editor.js')), 'Kein Weg setzt mehr Azubis in Kopie (Arbeitsliste, mailto, Brief-Editor)');
  }
  // ── E-Mail-Signatur je Prüfer ──
  {
    console.log('\n  ── E-Mail-Signatur je Prüfer ──');
    const text = 'Sehr geehrte Damen und Herren,\n\nText.\n\nMit freundlichen Grüßen\nMax Muster\nmax@example.org\nRP Freiburg, Adresse\n\nAnlage: Durchsichtsbogen X';
    check(App.mitSignatur(text, 'Niemand Bekannt') === text && App.mitSignatur(text, '') === text && App.signaturVon('') === '', 'Ohne hinterlegte Signatur bleibt der Text unverändert');
    db.run("INSERT OR IGNORE INTO pruefer (name, email) VALUES ('Sig Tester','sig@example.org'),('Ohne Sig','ohne@example.org')");
    db.run("UPDATE pruefer SET signatur=? WHERE name='Sig Tester'", ['Mit freundlichen Grüßen\nSig Tester\n\nSig Tester Ausbildungsberatung 🌻\nTelefon: 0761 208-0000\n\n']);
    const m1 = App.mitSignatur(text, 'Sig Tester');
    check(m1 === 'Sehr geehrte Damen und Herren,\n\nText.\n\nAnlage: Durchsichtsbogen X\n\nMit freundlichen Grüßen\nSig Tester\n\nSig Tester Ausbildungsberatung 🌻\nTelefon: 0761 208-0000\n', `Schlussblock (Grußformel, Name, E-Mail, Adresse) weicht der Signatur, „Anlage“ rückt davor (${JSON.stringify(m1.slice(-90))})`);
    check((m1.match(/Mit freundlichen Grüßen/g) || []).length === 1 && !/Max Muster|RP Freiburg, Adresse|max@example\.org/.test(m1), 'Grußformel steht genau einmal, der alte Absenderblock ist weg');
    db.run("UPDATE pruefer SET signatur='Ohne Gruß\nReferat 31' WHERE name='Ohne Sig'");
    check(/Text\.\n\nAnlage: Durchsichtsbogen X\n\nMit freundlichen Grüßen\nOhne Gruß\nReferat 31\n$/.test(App.mitSignatur(text, 'Ohne Sig')), 'Signatur ohne Grußformel bekommt „Mit freundlichen Grüßen“ davor');
    check(App.mitSignatur('Nur Text ohne Gruß', 'Sig Tester').startsWith('Nur Text ohne Gruß\n\nMit freundlichen Grüßen\nSig Tester'), 'Vorlage ohne Grußformel: Signatur wird angehängt');
    // Prüferliste: die angemeldete Person zuerst, sonst die erste mit Signatur
    const ichAlt = App.currentUser;
    App.currentUser = 'Ohne Sig';
    check(/^Ohne Gruß/.test(App.signaturVon('Sig Tester, Ohne Sig')), 'Prüferliste: die angemeldete Person unterschreibt, wenn sie dazugehört');
    App.currentUser = 'Jemand Anderes';
    check(/Sig Tester Ausbildungsberatung/.test(App.signaturVon('Unbekannt, Sig Tester')), 'Prüferliste sonst: die erste Person mit Signatur');
    // Arbeitsliste: Signatur der gewählten Person in Betriebs- und Azubi-Mail, im Entwurf (UTF-8) und nicht bei „keine“
    const sigAlt = d.opts.signatur;
    d.opts.signatur = 'p:Sig Tester';
    const mb = Workflows._betriebMailInhalt(0), ia = d.betriebe[0].azubis.findIndex(x => x.id === 901), ma = Workflows._azubiMailInhalt(0, ia);
    check(/Mit freundlichen Grüßen\nSig Tester\n\nSig Tester Ausbildungsberatung 🌻\nTelefon: 0761 208-0000\n$/.test(mb.body) && (mb.body.match(/Mit freundlichen Grüßen/g) || []).length === 1, 'Arbeitsliste: Betriebs-Mail endet mit der Signatur der gewählten Person');
    check(/Sig Tester Ausbildungsberatung 🌻\nTelefon: 0761 208-0000\n$/.test(ma.body) && /hat ebenfalls eine Mitteilung/.test(ma.body), 'Arbeitsliste: Azubi-Mail ebenso');
    const eml = App.emlErzeugen({ to: 'x@example.org', subject: mb.betreff, body: mb.body });
    check(b64dec(eml.split('\r\n\r\n').slice(1).join('\r\n\r\n')).includes('Ausbildungsberatung 🌻'), 'Entwurf (.eml) trägt die Signatur samt Sonderzeichen (UTF-8)');
    check(/Sig Tester · eigene Signatur/.test(Workflows._betriebMailOptionenHtml()) && !/Ohne Sig · eigene Signatur<\/option>\s*<option[^>]*>Ohne Sig/.test(Workflows._betriebMailOptionenHtml()), 'Auswahl „Signatur“ kennzeichnet Personen mit eigener Signatur');
    d.opts.signatur = 'keine';
    const mk = Workflows._betriebMailInhalt(0);
    check(!/Sig Tester/.test(mk.body) && !/Mit freundlichen Grüßen/.test(mk.body), '„Keine Signatur“ bleibt ohne Grußformel und ohne Signatur');
    d.opts.signatur = sigAlt; App.currentUser = ichAlt;
    // Briefe bleiben beim Briefbogen
    check(/const \{ betreff, body \} = this\._okGemischt\(typ, App\.renderVorlage\(typ, this\._antwortCtx\(\{ \.\.\.t\.ctx, anrede: this\._anredeWennAn\(g\.ap\)/.test(read('src/js/modules/workflows.js')) && (read('src/js/modules/workflows.js').match(/this\._mailVorlage\(/g) || []).length === 10, 'Alle zehn E-Mail-Wege gehen über _mailVorlage, der Brief nicht');
    // Vorgabe einmalig, danach gilt der Prüfer-Dialog (auch „leer“)
    db.run("INSERT OR IGNORE INTO pruefer (name) VALUES ('Hannes Pix')");
    db.run("UPDATE pruefer SET signatur='' WHERE name='Hannes Pix'"); db.run("DELETE FROM einstellungen WHERE schluessel='signatur_vorgabe_v1'");
    App.migrateDB();
    const vorgabe = App.scalar("SELECT signatur FROM pruefer WHERE name='Hannes Pix'") || '';
    // Die Vorgabe trägt Auszeichnung (Verweise, Logo, Linien) – die Textfassung für die E-Mail nicht
    const vorgabeText = App.signaturText(vorgabe);
    check(/^Mit freundlichen Grüßen\nHannes Pix\n\nHannes Pix Ausbildungsberatung Gartenbau 🌻\nReferat 31 - Recht und Verwaltung, Bildung\nBertoldstraße 43\n79098 Freiburg\n\nTelefon: \(\+49\) 761 208-1356\n/.test(vorgabeText) && /postalisch auf Anfrage\.$/.test(vorgabeText) && !/\]\(https?:|\*\*|\[Logo\]|^---$|klein:/m.test(vorgabeText) && /\[Logo\]/.test(vorgabe), 'Vorgabe: hinterlegte Signatur wird einmalig eingetragen (Textfassung ohne Auszeichnung)');
    db.run("UPDATE pruefer SET signatur='' WHERE name='Hannes Pix'");
    App.migrateDB();
    check((App.scalar("SELECT signatur FROM pruefer WHERE name='Hannes Pix'") || '') === '', 'Geleerte Signatur kommt nicht von selbst zurück');
    db.run("UPDATE pruefer SET signatur='Eigene' WHERE name='Hannes Pix'"); db.run("DELETE FROM einstellungen WHERE schluessel='signatur_vorgabe_v1'");
    App.migrateDB();
    check(App.scalar("SELECT signatur FROM pruefer WHERE name='Hannes Pix'") === 'Eigene', 'Eine schon eingetragene Signatur wird nicht überschrieben');
    // Schema an drei Stellen, Prüfer-Dialog
    const ST = read('src/js/modules/stammdaten.js');
    check((APP_SRC.match(/signatur TEXT DEFAULT ''/g) || []).length === 3, 'Spalte pruefer.signatur: SCHEMA, migrateDB und _migrateDiskDb');
    check(/<textarea class="form-control" id="mPrSignatur"/.test(ST) && /label for="mPrSignatur"/.test(ST) && /App\.run\('UPDATE pruefer SET signatur=\? WHERE name=\?', \[sig, n\]\)/.test(ST), 'Prüfer-Dialog: Feld „E-Mail-Signatur“, gespeichert als eigene Anweisung');
    check(/E-Mail-Signatur/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt die Signatur');
    db.run("DELETE FROM pruefer WHERE name IN ('Sig Tester','Ohne Sig')");
  }
  // ── Vorlage von Hand wählen: für alle, je Betrieb, je Azubi ──
  {
    console.log('\n  ── Vorlage von Hand wählen ──');
    const ia = d.betriebe[0].azubis.findIndex(x => x.id === 901);
    const io = d.betriebe[0].azubis.findIndex(x => x.id !== 901);
    check(Workflows._betriebVorlageFuer(0) === 'betrieb_maengel' && Workflows._azubiVorlageFuer(0, ia) === 'azubi_maengel' && d.vorlageAlle === '' && Object.keys(d.vorlage).length === 0, 'Ohne Wahl: Vorlage automatisch nach dem Ergebnis');
    let z = Workflows._betriebMailZeile(d.betriebe[0], 0);
    check(/<select class="mail-vorlage" aria-label="Vorlage der E-Mail an Gärtnerei Mail"[^>]*onchange="Workflows\.betriebVorlageSetzen\(0,this\.value\)">\s*<option value="" selected>Standard: Mängelmitteilung<\/option>/.test(z) && ['betrieb_ankuendigung', 'betrieb_maengel', 'betrieb_ok', 'nachholung'].every(t => z.includes(`<option value="${t}">`)), 'Betriebszeile: Auswahl mit „Standard: Mängelmitteilung“ und den vier Betriebs-Vorlagen');
    check(new RegExp(`aria-label="Vorlage der E-Mail an Erik Eins"[^>]*onchange="Workflows\\.azubiVorlageSetzen\\(0,${ia},this\\.value\\)">\\s*<option value="" selected>Standard: Ergebnis mit Nacharbeit</option>`).test(z) && ['azubi_ankuendigung', 'azubi_maengel', 'azubi_ok', 'azubi_nachholung'].every(t => z.includes(`<option value="${t}">`)), 'Azubi-Zeile: eigene Auswahl mit den vier Azubi-Vorlagen');
    const opt = Workflows._betriebMailOptionenHtml();
    check(/id="betriebMailVorlageAlle"[^>]*onchange="Workflows\.betriebVorlageAlle\(this\.value\)">\s*<option value="" selected>automatisch nach Ergebnis<\/option>/.test(opt) && /<option value="nachholung">für alle: Nachhol-Aufforderung \(abwesend\)<\/option>/.test(opt), 'Optionen: „Vorlage“ für alle E-Mails des Termins');
    // je Betrieb
    const stAlt = d.status[0], saAlt = d.statusAzubi['0_' + ia];
    d.status[0] = { zeit: '10:00', entwurf: true };
    Workflows.betriebVorlageSetzen(0, 'betrieb_ok');
    const mb = Workflows._betriebMailInhalt(0);
    check(mb.typ === 'betrieb_ok' && /ohne Beanstandung/i.test(mb.betreff + mb.body) && Workflows._azubiVorlageFuer(0, ia) === 'azubi_maengel', `Betrieb von Hand auf „ohne Beanstandung“ – Text folgt, die Azubi-Mails bleiben bei ihrer Vorlage (${mb.typ})`);
    z = Workflows._betriebMailZeile(d.betriebe[0], 0);
    check(/<select class="mail-vorlage von-hand" aria-label="Vorlage der E-Mail an Gärtnerei Mail"/.test(z) && /<option value="betrieb_ok" selected>ohne Beanstandung<\/option>/.test(z) && /Vorlage seither geändert – Entwürfe neu erzeugen/.test(z), 'Zeile zeigt die Wahl und meldet den schon erzeugten Entwurf als überholt');
    Workflows.betriebVorlageSetzen(0, 'gibt_es_nicht');
    check(Workflows._betriebVorlageFuer(0) === 'betrieb_maengel' && d.vorlage[0] === undefined, 'Unbekannter Wert oder „Standard“ → wieder automatisch');
    // je Azubi
    d.statusAzubi['0_' + ia] = { zeit: '10:00', entwurf: true };
    Workflows.azubiVorlageSetzen(0, ia, 'azubi_ok');
    const ma = Workflows._azubiMailInhalt(0, ia);
    check(ma.typ === 'azubi_ok' && /ohne Beanstandung/.test(ma.body) && d.statusAzubi['0_' + ia].veraltet === true && Workflows._betriebMailInhalt(0).typ === 'betrieb_maengel', 'Azubi von Hand auf „ohne Beanstandung“ – nur diese E-Mail ändert sich');
    // für alle; die Wahl in der Zeile hat Vorrang
    Workflows.betriebVorlageAlle('nachholung');
    check(Workflows._betriebMailInhalt(0).typ === 'nachholung' && Workflows._azubiMailInhalt(0, ia).typ === 'azubi_ok' && Workflows._azubiVorlageFuer(0, io) === 'azubi_nachholung' && /Standard: Nachhol-Aufforderung \(abwesend\)/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)) && /<option value="nachholung" selected>/.test(Workflows._betriebMailOptionenHtml()), 'Für alle „Nachhol-Aufforderung“: Betriebe und Azubis folgen, die Wahl in der Zeile bleibt');
    Workflows.betriebVorlageSetzen(0, 'betrieb_ankuendigung');
    check(Workflows._betriebMailInhalt(0).typ === 'betrieb_ankuendigung', 'Wahl je Betrieb schlägt die Wahl für alle');
    // Erneutes Öffnen desselben Termins behält die Wahl, ein anderer Termin nicht
    const merkD = Workflows._individualData;
    Workflows.emailBetriebIndividuell(900);
    const d2 = Workflows._individualData;
    check(d2 !== merkD && d2.vorlageAlle === 'nachholung' && d2.vorlage[0] === 'betrieb_ankuendigung' && d2.vorlageAzubi['0_' + ia] === 'azubi_ok', 'Erneut geöffnet: gewählte Vorlagen bleiben');
    Workflows.betriebVorlageAlle(''); Workflows.betriebVorlageSetzen(0, ''); Workflows.azubiVorlageSetzen(0, ia, '');
    check(Workflows._betriebMailInhalt(0).typ === 'betrieb_maengel' && Workflows._azubiMailInhalt(0, ia).typ === 'azubi_maengel' && Object.keys(d2.vorlage).length === 0 && Object.keys(d2.vorlageAzubi).length === 0, 'Alles zurück auf Standard → wieder automatisch');
    Workflows._individualData = merkD; merkD.vorlageAlle = ''; merkD.vorlage = {}; merkD.vorlageAzubi = {};
    if (stAlt) d.status[0] = stAlt; else delete d.status[0];
    if (saAlt) d.statusAzubi['0_' + ia] = saAlt; else delete d.statusAzubi['0_' + ia];
    check(/\.mail-vorlage \{[^}]*font-size: 12px/.test(read('src/css/styles.css')) && /Vorlage von Hand/.test(read('src/js/modules/views.js')), 'Auswahl mit 12 px Schrift, Hilfe beschreibt die Wahl');
  }
  check(/Fehlende Tagesberichte nachholen \(1 Woche: AJ 2: KW 40\)/.test(teilA(emlB)), 'Text des Entwurfs = Mängelmitteilung mit kompaktem Mängel-Block');
  check(/Doppelklick|doppelklicken/.test(zip.file('LIESMICH.txt').asText()) && /\d+ Durchsichtsbögen/.test(zip.file('LIESMICH.txt').asText()) && /1 Entwürfe? an Betriebe/.test(zip.file('LIESMICH.txt').asText()) && /\d+ Entwürfe? an Auszubildende/.test(zip.file('LIESMICH.txt').asText()), 'LIESMICH erklärt den Weg, zählt Betriebe, Azubis und Bögen');
  check(d.status[0] && d.status[0].entwurf === true && /✓ Entwurf erzeugt \d\d\.\d\d\.\d{4}, \d\d:\d\d/.test(Workflows._betriebMailZeile(d.betriebe[0], 0)), 'Zeile zeigt „Entwurf erzeugt“ mit Datum und Uhrzeit');
  const w = App.query('SELECT * FROM wiedervorlagen WHERE id=950')[0];
  check(w.versand_datum === '2026-09-15' && w.mahnstufe === 1 && /Entwurf \(\.eml\) erzeugt/.test(App.scalar('SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=950')), 'Versandnachweis mit Notiz „Entwurf (.eml) erzeugt“');
  check(App.scalar('SELECT nachbereitet_am FROM kontrolltermine WHERE id=900') === App._heuteIso() && /Alle 1 E-Mails an Betriebe erledigt/.test(Workflows._betriebMailFussHtml()), 'Termin nachbereitet, Fußzeile „alle erledigt“');
  Workflows.betriebMailsAlsZip();
  check(App.scalar('SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id=950') === 1, 'Erneutes Erzeugen ist kein zweites Anschreiben');
  Workflows._openIndividualEmail(900, 0);
  check(/^mailto:mail@example\.org\?subject=/.test(sandbox.location.href) && !/[?&]cc=/.test(sandbox.location.href), `mailto-Weg an den Betrieb ohne CC (${sandbox.location.href.slice(0, 60)}…)`);
  Workflows._openAzubiEmail(0, d.betriebe[0].azubis.findIndex(x => x.id === 901));
  check(/^mailto:Erik\.Eins(@|%40)example\.org\?subject=/.test(sandbox.location.href) && !/[?&]cc=/.test(sandbox.location.href), `mailto-Weg an den Azubi einzeln (${sandbox.location.href.slice(0, 70)}…)`);
  check(/opts && opts\.bytes\) return \{ name: dateiname, bytes: new Uint8Array\(doc\.output\('arraybuffer'\)\) \}/.test(read('src/js/modules/pdf-export.js')) && /bogenBytes\(terminId, schuelerId\) \{/.test(read('src/js/modules/pdf-export.js')), 'PDFExport liefert den Bogen als Bytes für den Anhang');
  check(!/emlProbe/.test(APP_SRC) && !/Probe-E-Mail/.test(read('src/js/modules/views.js')), 'Kein Probe-Knopf – der Weg ist direkt eingebaut');
  check(/Alle als Outlook-Entwürfe \(ZIP\)/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt die Entwürfe');

  // ── Optionen: Ansprechpartner, Signatur, Bögen (je Person gemerkt) ──
  const merker = new Map();
  sandbox.localStorage = { getItem: (k) => merker.has(k) ? merker.get(k) : null, setItem(k, v) { merker.set(k, String(v)); }, removeItem(k) { merker.delete(k); } };
  db.run("INSERT INTO pruefer (name,email,aktiv) VALUES ('Zweit, Zoe','zoe@rpf.bwl.de',1)");
  Workflows.emailBetriebIndividuell(900);
  const dd = Workflows._individualData;
  check(dd.opts.anrede === false && dd.opts.signatur === 'ich' && dd.opts.boegen === true, 'Standard: keine namentliche Anrede, Signatur = angemeldete Person, Bögen anhängen');
  const oh = Workflows._betriebMailOptionenHtml();
  check(/betriebMailOption\('anrede', this\.checked\)/.test(oh) && /betriebMailOption\('signatur', this\.value\)/.test(oh) && /betriebMailOption\('boegen', this\.checked\)/.test(oh), 'Optionsleiste über der Liste: Anrede, Signatur, Bögen');
  const wahl = Workflows._signaturWahl().map(w => w.wert);
  check(wahl[0] === 'ich' && wahl.includes('p:Zweit, Zoe') && wahl[wahl.length - 1] === 'keine', `Signatur-Auswahl: ich, andere Prüfer, keine (${wahl.join(' · ')})`);
  let inhalt = Workflows._betriebMailInhalt(0);
  check(!/sehr geehrte\/r/.test(inhalt.body) && /Sehr geehrte Damen und Herren,\n/.test(inhalt.body), 'Standard: nur „Sehr geehrte Damen und Herren“, kein Ansprechpartner');
  check(/Mit freundlichen Grüßen\nMuster, Max\nRegierungspräsidium Freiburg\nAbt\. 3$/.test(inhalt.body.trim()), 'Standard-Signatur: angemeldete Person mit RP-Adresse');
  Workflows.betriebMailOption('anrede', true);
  inhalt = Workflows._betriebMailInhalt(0);
  check(/Sehr geehrte Damen und Herren,\nsehr geehrte\/r Frau Grün,/.test(inhalt.body) && merker.get(App.uKey('mail_anrede2')) === '1', 'Anrede an: Ansprechpartner namentlich, Wahl gemerkt');
  Workflows.betriebMailOption('signatur', 'p:Zweit, Zoe');
  inhalt = Workflows._betriebMailInhalt(0);
  check(/Mit freundlichen Grüßen\nZweit, Zoe\n/.test(inhalt.body) && !/Muster, Max/.test(inhalt.body), 'Anderer Prüfer als Signatur');
  Workflows.betriebMailOption('signatur', 'keine');
  inhalt = Workflows._betriebMailInhalt(0);
  check(!/Mit freundlichen Grüßen/.test(inhalt.body) && !/Zweit, Zoe|Muster, Max|Abt\. 3/.test(inhalt.body) && /§ 43 Abs\. 1 Nr\. 2 BBiG\)\.\n$/.test(inhalt.body), 'Keine Signatur: Text endet vor der Grußformel – Outlook hängt die eigene an');
  check(merker.get(App.uKey('mail_signatur')) === 'keine', 'Signaturwahl gemerkt');
  Workflows.betriebMailOption('boegen', false);
  dd.status = {};
  Workflows.betriebMailsAlsZip();
  const zip2 = new sandbox.PizZip(download.bytes);
  const eml2 = zip2.file('01_Betrieb_Gaertnerei_Mail.eml').asText();
  check(!/multipart\/mixed/.test(eml2) && !/Content-Disposition: attachment/.test(eml2) && /multipart\/alternative/.test(eml2), 'Bögen abgewählt: Entwurf ohne Anhang (Text- und HTML-Fassung bleiben)');
  Workflows.emailBetriebIndividuell(900);
  check(Workflows._individualData.opts.anrede === true && Workflows._individualData.opts.signatur === 'keine' && Workflows._individualData.opts.boegen === false, 'Optionen beim nächsten Öffnen wieder da (je Person gemerkt)');
  Workflows.betriebMailOption('anrede', false); Workflows.betriebMailOption('signatur', 'ich'); Workflows.betriebMailOption('boegen', true);
  check(/Optionen<\/strong> über der Liste/.test(read('src/js/modules/views.js')), 'Hilfe beschreibt die Optionen');
}

// ── Durchsichtsbogen (PDF): nur der aktuelle Stand, kompakte Codes, Landes-CI ──
{
  console.log('\n— Durchsichtsbogen: aktueller Stand, Codes, CI —');
  const P = read('src/js/modules/pdf-export.js');
  const raster = P.slice(P.indexOf('3) KW-RASTER'), P.indexOf('4) LEGENDE'));
  check(!/behoben/.test(raster.replace(/\/\/.*$/gm, '')), 'Raster zeichnet keine behobenen Codes mehr (kein „(H)“ über „H1“) – nur der aktuelle Stand');
  check(/const real = codes\.filter\(c => c !== 'H'\)/.test(raster) && /if \(fehl > 0 && !anzeige\.includes\('H'\)\) anzeige\.push\('H'\)/.test(raster) && /c === 'H' && fehl > 0 \? `H\$\{fehl\}` : c/.test(raster), 'Fehltage erscheinen genau einmal als H<n>, auch ohne H-Code');
  check(/anzeige\.join\(' '\) : anzeige\.join\(''\)/.test(raster) && /while \(fs > 4\.5 && doc\.getTextWidth\(text\) > CWz - 1\.5\)/.test(raster), 'Viele Codes kompakt und verkleinert – nichts läuft in die Nachbarzelle');
  check(/App\.istZulassungsMangel\(real\.join\(','\), ke\)/.test(raster) && /COL_AMBER_LIGHT/.test(raster) && /COL_GREEN_LIGHT/.test(raster), 'Zulassungsmangel rot, Hinweis-Code orange, geprüft grün');
  check(/!z\.aktiv && !codes\.length && !fehl/.test(raster) && /COL_INACTIVE/.test(raster), 'Wochen außerhalb der Ausbildungszeit grau – Einträge dort werden trotzdem gezeigt');
  check(/App\.rasterInfo\(s\.id\)/.test(raster) && /App\.rasterJahrLabel\(s\.id, jahr, ljInfo\)/.test(raster) && /`Schuljahr \$\{kopf\.schuljahr\}`/.test(raster) && /kopf\.zeitraum, kopf\.lehrjahr/.test(raster), 'Rasterkopf: Ausbildungsjahr · Schuljahr bzw. Zeitraum · Lehrjahr (Zeilen = Ausbildungsjahre ab dem Beginn, über rasterJahrLabel)');
  check(/schuelerAJs\.length >= 4 \|\| rasterZeilenGesamt > 12 \? 8\.5 : CH_STD/.test(raster) && /App\.rasterZeilen\(jahr\.zellen, !!jahr\.waisen\)/.test(raster) && /LM \+ row\.spalten\[ci\] \* CW/.test(raster), 'Mehr als zwölf Rasterzeilen (früher Beginn, vier Lehrjahre) mit niedrigeren Zellen; Zeilen spaltengleich');
  check(/_logoDataUrl\(\) \{/.test(P) && /COL_GELB/.test(P) && /BaWue|Baden-Württemberg|topbar-logo/.test(P) && /doc\.addImage\(logo\.data/.test(P), 'Kopf mit Landeslogo und gelbem Akzent (Landes-CI)');
  check(/lx \+= 3 \+ doc\.getTextWidth\(`=\$\{label\}`\) \+ 4/.test(P) && /Math\.max\(lx \+ 4, LM \+ 118\)/.test(P), 'Legende: Codes nach Textbreite gesetzt, Farbfelder erst dahinter (keine Überlappung)');
  check(/const fzGesamt = PDFExport\.fehltageGesamtFuer\(ke, s\.id\)/.test(P) && /fz\.arbeitstageBisher/.test(P), 'Fehltage gesamt über fehltageGesamtFuer (live für die jüngste Durchsicht) mit Anteil an der bisherigen Ausbildungszeit');
  check(/const zulZeile = !!\(ke && \(ke\.zulassung_ap === 1 \|\| ke\.pruefungsausschuss === 1\)\);\s*if \(zulZeile\) leftH \+= 4 \+ 3;/.test(P) && /if \(zulZeile\) \{\s*curY \+= 4;/.test(P), 'Zulassungs-/PA-Zeile zählt zur Kastenhöhe (hing vorher auf der unteren Linie)');
  check(/FEHLTAGE_HINWEIS: 'Weichen die angegebenen Fehltage von den Fehltagen in Ihrer betrieblichen Dokumentation ab, wenden Sie sich bitte an die Ausbildungsberatung\.'/.test(P) && /splitTextToSize\(PDFExport\.FEHLTAGE_HINWEIS, halfW\)/.test(P) && /fzHinweis\.forEach\(z => \{ curY \+= 2\.6; doc\.text\(z, LM \+ 3, curY\); \}\)/.test(P) && /leftH \+= fzHinweis\.length \* 2\.6 \+ 1\.5/.test(P), 'Hinweis unter den Fehltagen (Abweichung zur betrieblichen Dokumentation → Ausbildungsberatung), Kastenhöhe rechnet ihn mit');
}

// ── PDF-Briefe an Betriebe im Briefbogen des RP ──
{
  console.log('\n— PDF-Briefe im Briefbogen (Logo, Infoblock, Übersicht, Unterschrift, Anlagen, Fußzeile) —');
  const W = read('src/js/modules/workflows.js'), A = read('src/js/app-core.js'), V = read('src/js/modules/views.js'), ST = read('src/js/modules/stammdaten.js');
  check(/exportSeriendruckPDF\(terminId, nurOhneEmail, nurKey, opts\)/.test(W) && /if \(opts && opts\.bytes\) return bytes;/.test(W) && /return new Uint8Array\(doc\.output\('arraybuffer'\)\)/.test(W), 'Briefe auch als Bytes abrufbar (Smoke-Test, Anhänge)');
  check(/this\._briefZeichnen\(doc, m\)/.test(W) && /_briefFuss\(doc, p - ersteSeite \+ 1, gesamt, m\)/.test(W) && /doc\.setPage\(p\)/.test(W), 'Je Brief Kopf, Fuß und „Seite x von y“ nachträglich auf allen Seiten');
  check(/App\.briefEinstellung\('ruecksende'\)/.test(W) && /App\.briefEinstellung\('abteilung'\)/.test(W) && /App\.briefEinstellung\('geschaeftszeichen'\)/.test(W) && /App\.briefEinstellung\('datenschutz'\)/.test(W) && /App\.briefEinstellung\('fusszeile'\)/.test(W) && /App\.briefEinstellung\('anlagen'\)/.test(W), 'Alle Texte des Briefbogens aus den Einstellungen');
  check(/label: 'Telefon:', wert: absender\.pruefer_telefon/.test(W) && /label: 'E-Mail:', wert: App\.antwortEmail\(\) \|\| absender\.pruefer_email/.test(W) && /Kontrolle am:/.test(W) && /'Berufsschule:', wert: t\.ctx\.schule/.test(W), 'Infoblock: Name, Telefon, E-Mail (Funktionspostfach), Geschäftszeichen, Datum, Kontrolltermin, Schule');
  check(/BRIEF_TABELLE_KOPF: \['Auszubildende\/r', 'Ergebnis der Durchsicht', 'Wiedervorlage bis', 'Fehltage'\]/.test(W) && /head: \[tab\.kopf\.map\(T\)\]/.test(W) && /typeof doc\.autoTable === 'function'/.test(W), 'Übersicht je Azubi als Tabelle (autoTable), mit Rückfall');
  check(/y \+= 12;\s*\/\/ Raum für die handschriftliche Unterschrift/.test(W) && /doc\.text\('Anlagen', L, y\)/.test(W) && /doc\.line\(5, 105, 10, 105\); doc\.line\(5, 210, 10, 210\); doc\.line\(5, 148\.5, 12, 148\.5\)/.test(W), 'Unterschriftenraum, Anlagen, Falz- und Lochmarken');
  check(/const pdfText = \(s\) => String\(s \|\| ''\)\.replace\(\/→\/g, '–'\)/.test(W) && /betreff: pdfText\(betreff\)/.test(W), 'Pfeile und Häkchen der Vorlage werden für Helvetica ersetzt (sonst „!\'“ im Druck)');
  check(/while \(fs > 7 && doc\.getTextWidth\(String\(wert\)\) > 38\)/.test(W), 'Lange Werte im Infoblock (E-Mail, Schule) werden verkleinert statt mitten im Wort umbrochen');
  check(/rp_adresse: '', rp_name: ''/.test(W) && /^\s*Mit freundlichen Gr/.test('Mit freundlichen Grüßen') && /findIndex\(z => \/\^\\s\*Mit freundlichen Gr\/i\.test\(z\)\)/.test(W), 'Absenderblock der Vorlage entfällt im Brief (steht im Kopf), Grußformel wird erkannt');
  check(/const typ = isDone \? this\._betriebVorlageTyp\(g, true\) : 'brief_betrieb';/.test(W), 'Vorlagenwahl unverändert: vor der Kontrolle Ankündigung, danach Ergebnis-Vorlagen');
  // Einstellungen: Standardwerte des RP Freiburg, gespeicherter Wert gewinnt (auch leer)
  check(App.BRIEF_STANDARD && /^Abteilung 3 – Landwirtschaft/.test(App.BRIEF_STANDARD.abteilung) && /79095 Freiburg/.test(App.BRIEF_STANDARD.ruecksende) && App.BRIEF_STANDARD.fusszeile.split('|').length === 6 && /A-01/.test(App.BRIEF_STANDARD.datenschutz) && App.BRIEF_STANDARD.anlagen.split('\n').length === 2, 'Standardtexte des Briefbogens (Abteilung 3, Rücksendeangabe, 6 Fußzeilen-Einträge, Datenschutz A-01, 2 Anlagen)');
  check(App.briefEinstellung('abteilung') === App.BRIEF_STANDARD.abteilung, 'Ohne Eintrag gilt der Standardtext');
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('brief_geschaeftszeichen','')");
  App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('brief_abteilung','Abteilung 3 – Referat 31')");
  check(App.briefEinstellung('geschaeftszeichen') === '' && App.briefEinstellung('abteilung') === 'Abteilung 3 – Referat 31', 'Gespeicherter Wert gewinnt – auch ein geleertes Geschäftszeichen');
  App.run("DELETE FROM einstellungen WHERE schluessel IN ('brief_geschaeftszeichen','brief_abteilung')");
  // Prüfer-Telefon in den Absenderdaten
  App.run("UPDATE pruefer SET telefon='0761 208-1267' WHERE name='Muster, Max'");
  check(App.absenderCtx('Muster, Max').pruefer_telefon === '0761 208-1267' && App.absenderCtx('Unbekannt').pruefer_telefon === '', 'absenderCtx liefert das Telefon des Prüfers');
  check(/telefon TEXT DEFAULT ''/.test(A.match(/CREATE TABLE IF NOT EXISTS pruefer \([\s\S]*?\);/)[0]) && /run\("ALTER TABLE pruefer ADD COLUMN telefon TEXT DEFAULT ''"\)/.test(A) && /this\.db\.run\("ALTER TABLE pruefer ADD COLUMN telefon TEXT DEFAULT ''"\)/.test(A), 'pruefer.telefon in Schema, migrateDB und _migrateDiskDb');
  check(/id="mPrTelefon"/.test(ST) && /editPruefer\(id\) \{/.test(ST) && /telefon=excluded\.telefon/.test(ST) && /<th>Telefon<\/th>/.test(ST), 'Prüfer-Dialog mit Telefon, Bearbeiten-Knopf, Spalte');
  check(/id="setBriefAbteilung"/.test(V) && /id="setBriefFuss"/.test(V) && /id="setBriefAnlagen"/.test(V) && /\['brief_geschaeftszeichen', 'setBriefGz'\]/.test(V) && /\$\{t\.kontakt\}\$\{t\.briefkopf\}/.test(V), 'Einstellungen: Karte „Briefbogen“ im Reiter Kontakt, Speichern aller Felder');
  check(/Briefbogen für PDF-Briefe an Betriebe<\/strong>/.test(V) && /Briefbogen des Regierungspräsidiums: Logo, Rücksendeangabe/.test(V), 'Hilfe beschreibt Briefbogen und Einstellungen');
}

console.log('\n══ Serien-E-Mail mit allen im BCC: Betriebe und Azubis ══');
{
  const W_SRC = read('src/js/modules/workflows.js'), TS_SRC = read('src/js/modules/termin-seite.js'), K_SRC2 = read('src/js/modules/kontrolle.js'), V_SRC = read('src/js/modules/views.js');
  // Eigener Termin mit fünf einzeln zugeordneten Azubis (frühere Blöcke haben Termin 100 verändert)
  db.run(`INSERT INTO kontrolltermine (id,berufsschule_id,geplant_datum,pruefer,status,typ) VALUES (950,1,'2026-12-03','Muster, Max','geplant','schulkontrolle')`);
  db.run(`INSERT INTO schueler (id,nachname,vorname,aktiv,zustaendiges_amt,ausbildungsstaette) VALUES (951,'Arndt','Anna',1,'93','Betrieb Eins'),(952,'Berg','Bernd',1,'93','Betrieb Eins'),(953,'Conrad','Clara',1,'93','Betrieb Zwei'),(954,'Dorn','Dora',1,'93','Betrieb Zwei'),(955,'Ernst','Emil',1,'93','Betrieb Drei')`);
  db.run(`INSERT INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (950,951),(950,952),(950,953),(950,954),(950,955)`);
  try { App.invalidateTerminCache(); } catch (e) {}
  const liste = App.getTerminSchueler(950).slice().sort((x, y) => x.id - y.id);
  check(liste.length === 5, `Termin 950 hat fünf Azubis (${liste.length})`);
  const vorher = liste.map(s => [s.id, s.email || '', s.zustaendiges_amt || '']);
  // Adressen: erster und zweiter Azubi mit E-Mail (zweiter doppelt in anderer Schreibweise beim dritten), ein Azubi eines fremden Amts
  db.run("UPDATE schueler SET email='', zustaendiges_amt='93' WHERE id IN (" + liste.map(s => s.id).join(',') + ')');
  db.run("UPDATE schueler SET email='anna@example.org' WHERE id=?", [liste[0].id]);
  db.run("UPDATE schueler SET email=' Bernd@Example.org ', zustaendiges_amt='94' WHERE id=?", [liste[1].id]);
  if (liste[2]) db.run("UPDATE schueler SET email='ANNA@example.org' WHERE id=?", [liste[2].id]);
  if (liste[3]) db.run("UPDATE schueler SET email='keine-adresse' WHERE id=?", [liste[3].id]);
  const e = Workflows.azubiBccEmpfaenger(950, false);
  check(e.fremde.length === 1 && e.kreis.length === liste.length - 1 && e.emails.join() === 'anna@example.org', 'Empfänger: Azubis mit eigener Adresse, ohne Doppel; fremde Ämter zunächst ausgenommen');
  check(e.ohne.length === e.kreis.length - (liste[2] ? 2 : 1) && e.ohne.every(s => !String(s.email || '').includes('@')), 'Azubis ohne (gültige) Adresse werden genannt');
  const eAlle = Workflows.azubiBccEmpfaenger(950, true);
  check(eAlle.kreis.length === liste.length && eAlle.emails.join() === 'anna@example.org,Bernd@Example.org', 'Mit Häkchen auch die Azubis fremder Ämter (Adresse getrimmt)');

  let modal = null; const altOpen = App.openModal, altClose = App.closeModal, altDl = App.downloadBlob, altKop = App.kopieren, altToast = App.toast;
  App.openModal = (t, b, f) => { modal = { t, b, f }; }; App.closeModal = () => {}; App.toast = () => {};
  Workflows.emailAzubisBCC(950);
  check(/Serien-E-Mail an 1 Azubi \(BCC\)/.test(modal.t) && /<strong>1<\/strong> von \d+ Azubis mit eigener E-Mail-Adresse/.test(modal.b) && /anna@example\.org/.test(modal.b) && !/Bernd@/.test(modal.b), 'Dialog nennt Zahl und Adressen der Azubis');
  check(/ohne E-Mail \(über den Betrieb oder die Schule erreichen\)/.test(modal.b) && /id="bccFremde"/.test(modal.b) && /auch die 1 Azubi fremder Ämter anschreiben/.test(modal.b) && /die Azubis sehen sich gegenseitig nicht/.test(modal.b), 'Hinweise: ohne Adresse, fremde Ämter per Häkchen, BCC');
  check(/id="bccSubject" value="Berichtsheftdurchsicht am [^"]+ – bitte Berichtsheft mitbringen"/.test(modal.b) && /Guten Tag,\n\nam \d\d\.\d\d\.\d{4} findet an der /.test(modal.b) && /Ihr Ausbildungsbetrieb wird ebenfalls über den Termin informiert\./.test(modal.b) && !/\{[a-z_]+\}/.test(modal.b), 'Vorlage „azubi_bcc“ gefüllt, kein offener Platzhalter');
  check(/Workflows\._bccEntwurf\(\)/.test(modal.f) && /Workflows\._openBCCMail\(\)/.test(modal.f) && /Workflows\._kopiereBccAdressen\(\)/.test(modal.f) && /Workflows\._kopiereBccText\(\)/.test(modal.f), 'Ausgaben: Outlook-Entwurf, E-Mail öffnen, Adressen und Text kopieren');
  check(Workflows._bccEmails.join() === 'anna@example.org' && Workflows._bcc.schluessel === 'azubis:950', 'Empfängerliste gemerkt');
  Workflows.emailAzubisBCC(950, true);
  check(/Serien-E-Mail an 2 Azubis \(BCC\)/.test(modal.t) && /id="bccFremde" checked/.test(modal.b) && Workflows._bccEmails.length === 2, 'Häkchen „fremde Ämter“ nimmt die Azubis dazu');

  // Ausgaben: Felder des Dialogs, Entwurf mit Bcc, mailto
  const felder = { bccSubject: { value: 'Betreff neu', isConnected: true }, bccBody: { value: 'Text neu\nZeile 2', isConnected: true } };
  const altGet = sandbox.document.getElementById; sandbox.document.getElementById = (id) => felder[id] || null;
  const eml = Workflows.bccEml();
  check(/^X-Unsent: 1\r\n/.test(eml) && /\r\nBcc: anna@example\.org,\r\n Bernd@Example\.org\r\n/.test(eml) && !/\r\nCc: /.test(eml), 'Outlook-Entwurf: alle Empfänger im Bcc (eine Adresse je Zeile), niemand in An/Cc sichtbar');
  check(/\r\nSubject: /.test(eml) && eml.includes(Buffer.from('Text neu\nZeile 2', 'utf8').toString('base64')), 'Entwurf übernimmt den im Dialog angepassten Betreff und Text');
  let dl = null; App.downloadBlob = (d, name, mime) => { dl = { d, name, mime }; };
  Workflows._bccEntwurf();
  check(dl && /^Ankuendigung_Azubis_.*_2026-09-15\.eml$/.test(dl.name) && dl.mime === 'message/rfc822' && /\r\nBcc: /.test(dl.d), `Entwurf wird als .eml angeboten (${dl && dl.name})`);
  let mailto = null; const altMailto = Workflows.openMailto; Workflows.openMailto = (...a) => { mailto = a; return { geoeffnet: true }; };
  Workflows._openBCCMail();
  check(mailto && mailto[1] === 'Betreff neu' && mailto[2] === 'Text neu\nZeile 2' && mailto[3] === '' && mailto[4] === 'anna@example.org,Bernd@Example.org', 'E-Mail-Link: Empfänger im bcc, kein cc');
  const kop = []; App.kopieren = async (t, m) => { kop.push([t, m]); return true; };
  Workflows._kopiereBccAdressen(); Workflows._kopiereBccText();
  check(kop[0][0] === 'anna@example.org; Bernd@Example.org' && /2 Adressen kopiert/.test(kop[0][1]) && kop[1][0] === 'Text neu\nZeile 2', 'Adressen und Text kopieren');
  // Neuzeichnen (Häkchen) behält Getipptes
  Workflows.emailAzubisBCC(950, false);
  check(/id="bccSubject" value="Betreff neu"/.test(modal.b) && /Text neu\nZeile 2<\/textarea>/.test(modal.b), 'Häkchen-Wechsel behält den schon angepassten Betreff und Text');
  sandbox.document.getElementById = altGet;

  // Betriebe laufen über denselben Dialog
  Workflows.emailBetriebeBCC(950);
  check(/Serien-E-Mail an \d+ Betriebe \(BCC\)/.test(modal.t) && /die Betriebe sehen sich gegenseitig nicht/.test(modal.b) && /Workflows\._bccEntwurf\(\)/.test(modal.f) && Workflows._bcc.schluessel === 'betriebe:950' && !/Betreff neu/.test(modal.b), 'Betriebe: derselbe Dialog, jetzt auch mit Outlook-Entwurf; eigener Text');
  Workflows.openMailto = altMailto; App.openModal = altOpen; App.closeModal = altClose; App.downloadBlob = altDl; App.kopieren = altKop; App.toast = altToast;

  // Kern und Verdrahtung
  const ohneBcc = App.emlErzeugen({ to: 'a@b.de', subject: 'x', body: 'y' });
  check(!/\r\nBcc:/.test(ohneBcc) && /\r\nBcc: a@x\.de,\r\n b@x\.de\r\n/.test(App.emlErzeugen({ to: '', bcc: 'a@x.de; b@x.de', subject: 'x', body: 'y' })), 'emlErzeugen: Bcc nur auf Wunsch, Liste oder Text mit ; / ,');
  check(App.VORLAGEN.azubi_bcc && /BCC/.test(App.VORLAGEN.azubi_bcc.titel) && /Wetterbeobachtungen/.test(App.VORLAGEN.azubi_bcc.body) && /Mit freundlichen Grüßen\n\{pruefer\}\n\{rp_adresse\}$/.test(App.VORLAGEN.azubi_bcc.body), 'Vorlage „azubi_bcc“ steht unter den Vorlagen (anpassbar), Schlussblock für die Signatur');
  check(/this\._mailVorlage\('azubi_bcc', this\._antwortCtx\(t\.ctx\)\)/.test(W_SRC) && /this\._mailVorlage\('betrieb_bcc', this\._antwortCtx\(t\.ctx\)\)/.test(W_SRC), 'Beide Serien-E-Mails über _mailVorlage (Signatur) und die Antwortadresse');
  check(/this\._zeile\('Azubis ankündigen', azubis \+ angek\('azubi_vor'\), st\.abg \? '' : `<button[^`]*onclick="Workflows\.emailAzubisBCC\(\$\{id\}\)"/.test(TS_SRC) && /Workflows\.azubiBccEmpfaenger\(id, false\)/.test(TS_SRC), 'Termin-Seite → Vorbereitung: Zeile „Azubis ankündigen“ mit Zahl der Adressen');
  check(/onclick: `Workflows\.emailAzubisBCC\(\$\{tid\}\)`/.test(K_SRC2) && /onclick: `Workflows\.emailAzubisBCC\(\$\{t\.id\}\)`/.test(V_SRC) && /onclick="Workflows\.emailAzubisBCC\(\$\{terminId\}\);return false"/.test(W_SRC), 'Einstiege: Menü „Termin“ der Durchsicht, ⋯-Menü der Termine-Liste, Dialog „Betriebe anschreiben“');
  check(/Azubis anschreiben \(BCC\)<\/strong>/.test(V_SRC), 'Hilfe beschreibt die Serien-E-Mail an die Azubis');
  db.run('DELETE FROM kontrolltermin_schueler WHERE kontrolltermin_id=950'); db.run('DELETE FROM kontrolltermine WHERE id=950'); db.run('DELETE FROM schueler WHERE id BETWEEN 951 AND 955');
  try { App.invalidateTerminCache(); } catch (e) {}
}

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
