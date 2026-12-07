// ═══════════════════════════════════════════════════════════════════
//  Test der Datenqualitäts-Prüfung (BerichteHandler._dqRun)
//  Ausführen:  node tests/dq-test.mjs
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
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/js/app-core.js'), 'utf8');
const BER_SRC = fs.readFileSync(path.join(ROOT, 'src/js/modules/berichte.js'), 'utf8');

const db = new SQL.Database();
db.run(APP_SRC.match(/SCHEMA: `([\s\S]*?)`,/)[1]);
db.run("INSERT INTO betriebe (id,name,ort,telefon,email,betriebsnummer) VALUES (1,'Gärtnerei Gut','Radolfzell','07732-1','g@g.de','B-1'), (2,'Ohne Kontakt','','','','')");
db.run("INSERT INTO berufsschulen (id,name,ort,email) VALUES (1,'BS Radolfzell','Radolfzell',''), (2,'BS Konstanz','Konstanz','bs@ks.de')");
db.run("INSERT INTO klassen (id,berufsschule_id,klassenbezeichnung,lehrjahr) VALUES (1,1,'GaLa 1',NULL), (2,2,'GaLa 2',2)");
db.run("INSERT INTO abschlussjahrgaenge (id,bezeichnung,typ,jahr) VALUES (1,'S2027','Sommer',2027)");
db.run(`INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,fachrichtung_id,betrieb_id,aktiv,ibykus_id,email,ausbildungsbeginn,ausbildungsende,geburtsdatum,zustaendiges_amt) VALUES
  (1,'Sauber','Susi',2,1,1,1,1,'IBK-1','s@s.de','2024-09-01','2027-08-31','2005-03-10','FR'),
  (2,'Luecke','Lars',NULL,NULL,NULL,NULL,1,'','','','','',''),
  (3,'Verdreht','Vera',2,1,1,1,1,'IBK-3','v@v.de','2027-01-01','2024-01-01','2004-01-01','FR'),
  (4,'Doppelt','Dora',2,1,1,1,1,'IBK-DUP','','2024-09-01','2027-08-31','2003-05-05','FR'),
  (5,'Doppelt2','Doris',2,1,1,1,1,'IBK-DUP','','2024-09-01','2027-08-31','2003-06-06','FR'),
  (6,'Vorbei','Volker',2,1,1,2,1,'IBK-6','','2020-09-01','2023-08-31','2002-01-01','FR'),
  (17,'Spaet','Sven',2,1,1,1,1,'IBK-17','','2024-12-01','2027-11-30','2005-01-01','FR')`);

const sandbox = {
  console, Date, Math, JSON, Set,
  document: { getElementById: () => ({ innerHTML: '' }) },
  App: {
    query(sql, params = []) { const st = db.prepare(sql); st.bind(params); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; },
    scalar(sql, params = []) { const r = sandbox.App.query(sql, params); return r.length ? Object.values(r[0])[0] : null; },
    openModal() {}, closeModal() {}, toast() {},
    // Empfänger eines Betriebs (im Kern: Feld E-Mail + Ansprechpartner mit Haken)
    betriebEmails(id, feld) { return String(feld || '').split(/[;,\s]+/).filter(x => x.includes('@')); },
    STATUS_LABELS: { aktiv: 1, ap_zugelassen: 1, verlaengert: 1, ap_bestanden: 1, abgebrochen: 1 },
    // Lehrjahr-Berechnung wie in app-core (vereinfacht: Monate seit Beginn)
    getCurrentAJ(beginn) { if (!beginn) return null; const d = new Date(beginn), n = new Date('2026-07-30'); const m = (n.getFullYear() - d.getFullYear()) * 12 + (n.getMonth() - d.getMonth()); return Math.min(4, Math.max(1, Math.floor(m / 12) + 1)); },
    getLehrjahr(id) { const s = sandbox.App.query('SELECT ausbildungsbeginn FROM schueler WHERE id=?', [id])[0]; return s ? sandbox.App.getCurrentAJ(s.ausbildungsbeginn) : null; },
  },
  ImportHandler: { editSchueler() {} }, StammdatenTab: { editBetrieb() {}, editKlasse() {}, editSchule() {} },
  esc: (s) => String(s ?? ''), todayStr: () => '2026-07-30', formatDate: (d) => String(d || ''), setTimeout: (f) => f(),
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(BER_SRC + '\n;globalThis.__B = BerichteHandler;', sandbox, { filename: 'berichte.js' });
const B = sandbox.__B;

let failed = 0, passed = 0;
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

const issues = B._dqRun();
const of = (name) => issues.filter(i => i.name.startsWith(name));
const has = (name, frag) => of(name).some(i => i.problem.includes(frag));

check(of('Sauber').length === 0, 'Sauberer Datensatz: keine Befunde');
check(has('Luecke', 'IBYKUS-ID'), 'Fehlende IBYKUS-ID erkannt');
check(has('Luecke', 'Kein zuständiges Amt'), 'Fehlendes zuständiges Amt erkannt');
check(has('Luecke', 'Ausbildungsbeginn fehlt'), 'Fehlender Beginn erkannt');
check(has('Luecke', 'Kein Ausbildungsbetrieb'), 'Fehlender Betrieb erkannt');
check(has('Luecke', 'Keine Klasse'), 'Fehlende Klasse erkannt');
check(has('Verdreht', 'vor dem Beginn'), 'Ende vor Beginn erkannt');
check(has('Doppelt,', 'IBK-DUP') && has('Doppelt2', 'IBK-DUP'), 'Doppelte IBYKUS-ID bei beiden gemeldet');
check(has('Vorbei', 'zurück'), 'Aktiv trotz lange abgelaufenem Ende erkannt');
// § 43 Abs. 1 Nr. 1 BBiG: Vertragsende höchstens zwei Monate nach dem Prüfungstermin des Jahrgangs
check(has('Spaet', '§ 43 Abs. 1 Nr. 1'), 'Vertragsende 30.11.2027 bei Jahrgang S2027 (Sommer ≈ 31.07. + 2 Monate) wird gewarnt');
check(!has('Sauber', '§ 43 Abs. 1 Nr. 1'), 'Vertragsende 31.08.2027 bei S2027 liegt innerhalb der zwei Monate');
check(B._dqPruefungsgrenze({ jg_jahr: 2027, jg_typ: 'Sommer' }) === '2027-09-30' && B._dqPruefungsgrenze({ jg_jahr: 2027, jg_typ: 'Winter' }) === '2027-03-31', 'Grenze: Sommer 30.09., Winter 31.03.');
check(B._dqPruefungsgrenze({ jg_jahr: 2027, jg_typ: 'Sommer', jg_termin: '2027-06-10' }) === '2027-08-10', 'Gepflegter Prüfungstermin + 2 Monate');
check(issues.some(i => i.kat === 'Betrieb' && i.name === 'Ohne Kontakt' && i.problem.includes('Kein Kontakt')), 'Betrieb ohne Kontakt (mit Azubi) erkannt');
check(issues.some(i => i.kat === 'Schule' && i.problem.includes('Keine E-Mail')) === false, 'Schule ohne Azubis wird NICHT gemeldet (BS Radolfzell hat keine aktiven Azubis in Klasse 1)');
check(issues.some(i => i.kat === 'Klasse' && i.problem.includes('Lehrjahr')) === false, 'Klasse ohne Azubis wird nicht gemeldet');
check(issues.every((i, idx) => idx === 0 || ({fehler:0,warnung:1,hinweis:2})[issues[idx-1].sev] <= ({fehler:0,warnung:1,hinweis:2})[i.sev]), 'Sortierung: Fehler vor Warnungen vor Hinweisen');
// Filter + Export-Datenbasis
B._dqIssues = issues; B._dqFilter = { sev: 'fehler', kat: '' };
check(B._dqFiltered().every(i => i.sev === 'fehler'), 'Schweregrad-Filter wirkt');
B._dqFilter = { sev: '', kat: 'Betrieb' };
check(B._dqFiltered().every(i => i.kat === 'Betrieb'), 'Kategorie-Filter wirkt');

console.log('══ Robustheit und Aussagekraft ══');
{
  // BAV-Idents mit JS-Sonderbedeutung dürfen die Prüfung nicht abbrechen
  db.run("INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,fachrichtung_id,betrieb_id,aktiv,ibykus_id,ausbildungsbeginn,ausbildungsende,geburtsdatum) VALUES (90,'Proto','Typ',2,1,1,1,1,'constructor','2024-09-01','2027-08-31','2005-01-01')");
  db.run("INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,fachrichtung_id,betrieb_id,aktiv,ibykus_id,ausbildungsbeginn,ausbildungsende,geburtsdatum) VALUES (91,'Proto2','Typ',2,1,1,1,1,'__proto__','2024-09-01','2027-08-31','2005-01-01')");
  let lief = true;
  try { B._dqRun(); } catch (e) { lief = false; console.error('    ' + e.message); }
  check(lief, 'Prüfung läuft auch bei IBYKUS-IDs wie "constructor"/"__proto__"');
  db.run('DELETE FROM schueler WHERE id IN (90,91)');
}

{
  // Strukturelle Lücke: fehlt ein Feld bei fast allen, wird EINE Sammelmeldung
  // erzeugt statt hunderter Einzelzeilen
  for (let i = 100; i < 130; i++) {
    db.run(`INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,fachrichtung_id,betrieb_id,aktiv,ibykus_id,ausbildungsbeginn,ausbildungsende,geburtsdatum,email) VALUES (${i},'Masse${i}','V',2,1,1,1,1,'IBK-${i}','2024-09-01','2027-08-31','','m${i}@x.de')`);
  }
  const issues = B._dqRun();
  const einzeln = issues.filter(i => i.kat === 'Azubi' && i.problem.includes('Geburtsdatum fehlt')).length;
  const sammel = issues.filter(i => i.kat === 'Struktur').length;
  check(einzeln === 0 && sammel >= 1, `Flächendeckende Lücke als Sammelmeldung (${sammel}) statt ${einzeln} Einzelzeilen`);
  for (let i = 100; i < 130; i++) db.run(`DELETE FROM schueler WHERE id=${i}`);
}

console.log('\n══ Lehrjahr-Regel (Audit 7 A2) ══');
{
  check(!issues.some(i => i.problem.includes('Kein Lehrjahr gepflegt')), 'Kein Hinweis mehr auf ungepflegtes Klassen-Lehrjahr (wird berechnet)');
  db.run("INSERT INTO klassen (id,berufsschule_id,klassenbezeichnung,lehrjahr) VALUES (3,2,'GaLa alt',1)");
  db.run("INSERT INTO schueler (id,nachname,vorname,klasse_id,jahrgang_id,fachrichtung_id,betrieb_id,aktiv,ibykus_id,ausbildungsbeginn,ausbildungsende) VALUES (7,'Zweit','Zoe',3,1,1,1,1,'IBK-7','2024-09-01','2027-08-31')");
  const issues2 = B._dqRun();
  check(issues2.some(i => i.name.startsWith('GaLa alt') && /widerspricht/.test(i.problem)), 'Klassen-Lehrjahr 1 bei Mitgliedern im 2. Jahr wird als Widerspruch gemeldet');
}

console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
process.exit(failed ? 1 : 0);
