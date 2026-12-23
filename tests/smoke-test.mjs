// ═══════════════════════════════════════════════════════════════════
//  Laufzeit-Smoke-Test: startet dist/berichtsheftkontrolle.html im
//  echten Chromium, klickt alle Ansichten/Tabs/Modals durch und meldet
//  jeden Konsolenfehler. Findet Fehler, die statische Prüfung nicht sieht.
//
//  Voraussetzung: playwright-core + Chromium (im Dev-Container vorhanden)
//  Ausführen:  node tests/smoke-test.mjs
//  Ohne Playwright wird der Test übersprungen (Exit 0).
// ═══════════════════════════════════════════════════════════════════
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const APP = 'file://' + path.join(ROOT, 'dist/berichtsheftkontrolle.html');

const CHROME_CANDIDATES = [
  '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  process.env.CHROME_PATH,
];
const exe = CHROME_CANDIDATES.find(p => p && fs.existsSync(p));

// Auflösung auch über NODE_PATH (Playwright liegt im Dev-Container außerhalb
// des Projekts – das Tool selbst hat bewusst keine npm-Abhängigkeiten).
let chromium;
const modCandidates = ['playwright-core', 'playwright',
  ...(process.env.NODE_PATH || '').split(':').filter(Boolean)
    .flatMap(base => [path.join(base, 'playwright-core', 'index.mjs'), path.join(base, 'playwright', 'index.mjs')])
    .map(p => url.pathToFileURL(p).href)];
for (const cand of modCandidates) {
  try { ({ chromium } = await import(cand)); if (chromium) break; } catch { /* nächster Kandidat */ }
}
if (!chromium || !exe) {
  console.log('⊘ Smoke-Test übersprungen (Playwright oder Chromium nicht verfügbar)');
  process.exit(0);
}

const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text().slice(0, 250)); });
page.on('pageerror', e => errors.push('[pageerror] ' + (e.message || String(e)).slice(0, 250)));

let failed = 0, passed = 0;
const App_suchNorm = (x) => String(x ?? '').normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const check = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.error('  ✗ FEHLER: ' + m); } };

await page.goto(APP, { waitUntil: 'load' });
await page.waitForTimeout(1500);
// Startbildschirm: ein sichtbarer Hauptknopf, Demo unter „Weitere Möglichkeiten“
const haupt = await page.evaluate(() => Array.from(document.querySelectorAll('#connectScreen .btn-primary')).filter(b => b.offsetParent !== null).length);
check(haupt === 1, `Startbildschirm zeigt genau einen Hauptknopf (${haupt})`);
const demo = page.locator('button:has-text("Demo-Modus")');
check(await demo.count() > 0 && !(await demo.first().isVisible()), 'Demo-Modus liegt eingeklappt unter „Weitere Möglichkeiten“');
await page.locator('#connectMehr summary').click();
await page.waitForTimeout(200);
check(await demo.first().isVisible(), '„Weitere Möglichkeiten“ klappt die Nebenwege auf');
await demo.first().click();
await page.waitForTimeout(2500);
check(await page.locator('#appMain').isVisible(), 'App nach Demo-Start sichtbar');

const anzahl = await page.evaluate(() => App.scalar('SELECT COUNT(*) FROM schueler'));
check(anzahl > 0, `Demo-Datenbank gefüllt (${anzahl} Schüler)`);

console.log('\n══ Alle Ansichten ══');
for (const v of ['dashboard','stammdaten','import','planung','kontrolle','nacherfassung','wiedervorlagen','berichte','einstellungen','hilfe']) {
  const before = errors.length;
  await page.evaluate(vv => App.navigate(vv), v);
  await page.waitForTimeout(600);
  const len = await page.evaluate(() => (document.getElementById('mainContent')?.innerHTML || '').length);
  check(errors.length === before && len > 500, `Ansicht "${v}" (${len} Zeichen)`);
}

console.log('\n══ Stammdaten-Tabs ══');
await page.evaluate(() => App.navigate('stammdaten'));
await page.waitForTimeout(400);
for (const tab of ['azubis','jahrgaenge','schulen','klassen','betriebe','fachrichtungen','pruefer']) {
  const before = errors.length;
  await page.evaluate(t => StammdatenTab.show(t), tab);
  await page.waitForTimeout(350);
  check(errors.length === before, `Tab "${tab}"`);
}

console.log('\n══ Kernfunktionen ══');
{
  const before = errors.length;
  const n = await page.evaluate(() => { GlobalSearch.search('mueller'); return GlobalSearch._results.length; });
  check(errors.length === before && n >= 0, `Globale Suche liefert ${n} Treffer`);
}
{
  const before = errors.length;
  const n = await page.evaluate(() => BerichteHandler._dqRun().length);
  check(errors.length === before, `Datenqualitätsprüfung läuft (${n} Befunde)`);
}
{
  const before = errors.length;
  const r = await page.evaluate(() => {
    // Termin mit den meisten Schülern – sonst testet man ein leeres Raster
    const t = App.query(`SELECT kt.id FROM kontrolltermine kt
      ORDER BY (SELECT COUNT(*) FROM kontrolltermin_schueler WHERE kontrolltermin_id=kt.id) DESC LIMIT 1`)[0];
    if (!t) return 'kein Termin';
    App.navigate('kontrolle'); KontrolleHandler.loadTermin(t.id);
    return KontrolleHandler.currentSchuelerList?.length ?? 0;
  });
  await page.waitForTimeout(900);
  check(errors.length === before, `Kontrolldurchführung geladen (${r} Schüler)`);
}
for (const call of ['BerichteHandler.datenqualitaet()','BerichteHandler.zulassungsliste()','GlobalSearch.showCheatSheet()']) {
  const before = errors.length;
  await page.evaluate(c => eval(c), call);
  await page.waitForTimeout(400);
  await page.evaluate(() => App.closeModal());
  check(errors.length === before, `Dialog ${call}`);
}

// PDF-Briefe an Betriebe im Briefbogen des RP: Erzeugung läuft im echten
// Browser mit jsPDF + autoTable, vor und nach der Kontrolle, ohne Fehler
{
  const before = errors.length;
  const r = await page.evaluate(() => {
    const out = {};
    const fertig = App.query("SELECT kt.id FROM kontrolltermine kt WHERE kt.status='durchgefuehrt' ORDER BY (SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=kt.id) DESC LIMIT 1")[0];
    // Offener Termin, der Betriebe mit Azubis hat (fremde Ämter zählen nicht), sonst gibt es keinen Brief
    const offen = App.query("SELECT kt.id FROM kontrolltermine kt WHERE kt.status!='durchgefuehrt' ORDER BY kt.geplant_datum").find(k => Workflows._betriebeDesTermins(k.id, false).betriebe.length > 0);
    if (fertig) { const b = Workflows.exportSeriendruckPDF(fertig.id, false, null, { bytes: true }); out.fertig = b ? b.length : 0; }
    if (offen) { const b = Workflows.exportSeriendruckPDF(offen.id, false, null, { bytes: true }); out.offen = b ? b.length : 0; }
    return out;
  });
  check(errors.length === before && (r.fertig || 0) > 2000, `PDF-Brief nach der Kontrolle erzeugt (${r.fertig || 0} Bytes)`);
  check(errors.length === before && (r.offen || 0) > 2000, `PDF-Brief vor der Kontrolle erzeugt (${r.offen || 0} Bytes)`);
}

// Brief-Editor: Vorschau im Briefbogen, Felder direkt änderbar, Ausgabe als
// PDF, Word (gültiges XML) und E-Mail-Entwurf mit Antwortadresse
{
  const before = errors.length;
  const terminId = await page.evaluate(() => {
    const t = App.query("SELECT kt.id FROM kontrolltermine kt WHERE kt.status='durchgefuehrt' ORDER BY (SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=kt.id) DESC LIMIT 1")[0];
    if (!t) return null;
    Workflows.briefeBearbeiten(t.id);
    return t.id;
  });
  await page.waitForTimeout(400);
  const felder = await page.locator('.bz-blatt .bz-feld').count();
  check(terminId && felder >= 15, `Brief-Editor zeigt den Brief mit änderbaren Feldern (${felder})`);
  if (process.env.BRIEF_SCREENSHOT) await page.screenshot({ path: process.env.BRIEF_SCREENSHOT, fullPage: false });
  const betreff = page.locator('.bz-blatt .bz-betreff');
  await betreff.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' (geändert)');
  const r = await page.evaluate(() => {
    const m = BriefEditor.aktuell();
    const docx = BriefEditor.docxBytes([m]);
    const z = new PizZip(docx);
    const ok = (x) => !new DOMParser().parseFromString(x, 'application/xml').querySelector('parsererror');
    const pdf = Workflows.briefPdfBytes([m]);
    const eml = m.email ? BriefEditor.emlFuer(m, { anhang: 'beide', boegen: true }) : '';
    return { betreff: m.betreff, xml: ok(z.file('word/document.xml').asText()) && ok(z.file('word/footer1.xml').asText()) && ok(z.file('word/styles.xml').asText()) && ok(z.file('[Content_Types].xml').asText()),
      bild: !!z.file(/word\/media\/logo\./).length, pdf: pdf.length, eml: eml.length, reply: /Reply-To:[^\r]*\r\n <Freisprechung\.GB@rpf\.bwl\.de>/.test(eml), mail: !!m.email, n: BriefEditor.modelle().length };
  });
  check(/\(geändert\)$/.test(r.betreff), 'Tippen im Brief ändert den Betreff im Modell');
  check(r.xml && r.bild, 'Word-Datei: wohlgeformtes XML, Logo eingebettet');
  check(r.pdf > 2000, `PDF aus dem bearbeiteten Brief (${r.pdf} Bytes)`);
  check(!r.mail || (r.eml > r.pdf && r.reply), 'E-Mail-Entwurf mit PDF und Word als Anhang, Antwort an das Funktionspostfach');
  await page.evaluate(() => App.closeModal());
  check(errors.length === before, 'Brief-Editor ohne Konsolenfehler');
}

// Rückfrage während einer Ladeanzeige (Feldfall Import → „Aktiver Jahrgang“):
// Die Ladeanzeige (z-index 10000) lag über der Rückfrage, der Import wartete
// endlos. Jetzt tritt sie für die Rückfrage zurück und kommt danach wieder.
{
  const before = errors.length;
  await page.evaluate(() => { App.showLoading('Importiere Azubi-Daten…'); window.__antwort = App.confirm('Jahrgang setzen?', { titel: 'Aktiver Jahrgang', ok: 'Jahrgang setzen' }); });
  await page.waitForTimeout(200);
  const vorher = await page.evaluate(() => {
    const ok = document.getElementById('dlgOk'); const r = ok.getBoundingClientRect();
    const oben = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { laden: document.getElementById('loadingOverlay').style.display, klickbar: oben === ok || ok.contains(oben) };
  });
  check(vorher.laden === 'none' && vorher.klickbar, 'Rückfrage während der Ladeanzeige ist sichtbar und klickbar');
  await page.click('#dlgOk');
  const nachher = await page.evaluate(async () => ({ antwort: await window.__antwort, laden: document.getElementById('loadingOverlay').style.display, text: document.getElementById('loadingText').textContent }));
  check(nachher.antwort === true && nachher.laden === 'flex' && /Importiere Azubi-Daten/.test(nachher.text), 'Nach der Antwort läuft die Ladeanzeige weiter');
  await page.evaluate(() => App.hideLoading());
  check(errors.length === before, 'Ladeanzeige + Rückfrage ohne Konsolenfehler');
}

// Dialog schließen und in eine andere Ansicht springen (ein Klick): der
// asynchrone Zurück-Schritt aus closeModal() nahm den neuen Hash wieder zurück
// und die Ansicht sprang auf die alte.
{
  const before = errors.length;
  await page.evaluate(() => App.navigate('wiedervorlagen'));
  await page.waitForTimeout(300);
  const wv = await page.evaluate(() => { const w = App.query('SELECT w.id FROM wiedervorlagen w JOIN kontrollergebnisse ke ON ke.id=w.kontrollergebnis_id LIMIT 1')[0]; if (w) WiedervorlagenHandler.details(w.id); return !!w; });
  if (wv) {
    await page.waitForTimeout(300);
    await page.locator('#modalContent button:has-text("Zur Kontrolle springen")').click();
    await page.waitForTimeout(1300);
    const nach = await page.evaluate(() => ({ view: App.currentView, hash: location.hash, termin: !!document.getElementById('terminWahlCard') || !!document.getElementById('lockableContent') }));
    check(nach.view === 'kontrolle' && nach.hash === '#kontrolle', `Sprung aus einem Dialog bleibt in der Zielansicht (${nach.view} ${nach.hash})`);
    await page.evaluate(() => { App.navigate('wiedervorlagen'); });
    await page.waitForTimeout(200);
    await page.goBack(); await page.waitForTimeout(300);
    check(await page.evaluate(() => App.currentView) === 'kontrolle', 'Zurück-Taste führt danach in die vorige Ansicht');
  } else check(true, 'Sprung aus einem Dialog (keine Wiedervorlage in den Demodaten – übersprungen)');
  check(errors.length === before, 'Sprung aus einem Dialog ohne Konsolenfehler');
}

// Export an jeder Tabelle: Leiste unter den Listen, Auswahl = angehakte
// Zeilen, sonst alle angezeigten; Betriebe als Adressliste.
{
  const before = errors.length;
  await page.evaluate(() => {
    window.__wb = []; window.__clip = [];
    window.__xlsxAlt = XLSX.writeFile; window.__kopAlt = App.kopieren;
    XLSX.writeFile = (wb, name) => { window.__wb.push({ name, blaetter: wb.SheetNames.map(n => ({ n, aoa: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }) })) }); };
    App.kopieren = async (t, m) => { window.__clip.push({ t, m }); return true; };
    App.navigate('stammdaten'); StammdatenTab.show('betriebe');
  });
  await page.waitForTimeout(400);
  const leiste = await page.evaluate(() => { const b = document.querySelector('#mainContent .tab-export'); return b ? { text: b.querySelector('.te-zahl').textContent, knoepfe: [...b.querySelectorAll('button')].map(x => x.dataset.te).join(','), unterTabelle: b.previousElementSibling && b.previousElementSibling.dataset.export, zeilen: document.querySelectorAll('#betriebeTableBody tr').length } : null; });
  check(!!leiste && leiste.unterTabelle === 'betriebe' && leiste.knoepfe === 'xlsx,kopie,mail' && leiste.text === `${leiste.zeilen} Betriebe`, `Export-Leiste unter der Betriebsliste (${leiste && leiste.text})`);
  await page.locator('#mainContent .tab-export [data-te="xlsx"]').click();
  let wb = await page.evaluate(() => window.__wb.pop());
  check(!!wb && /^Betriebe_Adressliste_\d{4}-\d{2}-\d{2}\.xlsx$/.test(wb.name) && wb.blaetter[0].n === 'Betriebe' && wb.blaetter[0].aoa.length === leiste.zeilen + 1 && wb.blaetter[0].aoa[0].slice(4, 8).join('|') === 'Ansprechpartner|Straße|PLZ|Ort', 'Alle Betriebe als Excel-Adressliste');
  await page.evaluate(() => { const c = document.querySelectorAll('.chk-betr'); c[0].click(); c[2].click(); });
  await page.waitForTimeout(300);
  const wahl = await page.evaluate(() => ({ text: document.querySelector('#mainContent .tab-export .te-zahl').textContent, oben: getComputedStyle(document.getElementById('bulkBarBetriebe')).display, namen: [...document.querySelectorAll('.chk-betr:checked')].map(c => c.closest('tr').querySelector('strong').textContent.trim()) }));
  check(wahl.text === '2 Betriebe ausgewählt' && wahl.oben === 'flex', 'Auswahl: Leiste zählt die angehakten Betriebe, Auswahl-Leiste oben erscheint');
  await page.locator('#mainContent .tab-export [data-te="xlsx"]').click();
  wb = await page.evaluate(() => window.__wb.pop());
  check(!!wb && /_Auswahl_/.test(wb.name) && wb.blaetter[0].aoa.length === 3 && wb.blaetter[0].aoa.slice(1).map(r => r[1]).join('|') === wahl.namen.join('|'), 'Excel enthält nur die ausgewählten Betriebe');
  await page.locator('#mainContent .tab-export [data-te="kopie"]').click();
  await page.locator('#bulkBarBetriebe button:has-text("E-Mail-Adressen")').click();
  await page.waitForTimeout(150);
  const clip = await page.evaluate(() => window.__clip.splice(0));
  check(clip.length === 2 && clip[0].t.split('\n').length === 3 && /\t/.test(clip[0].t) && /@/.test(clip[1].t) && /Bcc/.test(clip[1].m), 'Kopieren (Tabelle) und E-Mail-Adressen der Auswahl');
  // Suche blendet Zeilen aus → der Export folgt der Anzeige
  await page.evaluate(() => StammdatenTab._betriebeAlle(false));
  const wort = await page.evaluate(() => document.querySelector('#betriebeTableBody tr').dataset.search.split(' ')[0]);
  await page.locator('input[placeholder="Betrieb suchen…"]').fill(wort);
  await page.waitForTimeout(350);
  const gefiltert = await page.evaluate(() => ({ text: document.querySelector('#mainContent .tab-export .te-zahl').textContent, sichtbar: [...document.querySelectorAll('#betriebeTableBody tr')].filter(r => r.style.display !== 'none').length }));
  check(gefiltert.sichtbar >= 1 && gefiltert.sichtbar < leiste.zeilen && gefiltert.text === `${gefiltert.sichtbar} Betrieb${gefiltert.sichtbar === 1 ? '' : 'e'}`, `Suche: Leiste zählt nur die angezeigten Betriebe (${gefiltert.text})`);
  // Azubi-Liste: eine Seite am Bildschirm, der Export nimmt die ganze gefilterte Liste
  await page.evaluate(() => StammdatenTab.show('azubis'));
  await page.waitForTimeout(500);
  const az = await page.evaluate(() => ({ text: document.querySelector('#mainContent .tab-export .te-zahl').textContent, seite: document.querySelectorAll('.chk-azubi').length, gesamt: StammdatenTab._getFilteredAzubis().length }));
  await page.locator('#mainContent .tab-export [data-te="xlsx"]').click();
  wb = await page.evaluate(() => window.__wb.pop());
  check(az.text === `${az.gesamt} Azubis` && !!wb && wb.blaetter[0].aoa.length === az.gesamt + 1 && az.gesamt >= az.seite, `Azubi-Liste: Export der ganzen gefilterten Liste (${az.gesamt}), nicht nur der Seite (${az.seite})`);
  // Tabelle ohne eigene Datenquelle (Dialog): Export so, wie sie dasteht
  await page.evaluate(() => { const id = App.scalar('SELECT k.berufsschule_id FROM schueler s JOIN klassen k ON s.klasse_id=k.id WHERE s.aktiv=1 GROUP BY k.berufsschule_id ORDER BY COUNT(*) DESC LIMIT 1'); StammdatenTab.showSchuleAzubis(id); });
  await page.waitForTimeout(500);
  const dlg = await page.locator('#modalContent .tab-export [data-te="xlsx"]').count();
  if (dlg) {
    await page.locator('#modalContent .tab-export [data-te="xlsx"]').first().click();
    wb = await page.evaluate(() => window.__wb.pop());
    const zeilen = await page.evaluate(() => document.querySelector('#modalContent table.data-table').tBodies[0].rows.length);
    check(!!wb && wb.blaetter[0].aoa.length === zeilen + 1 && wb.blaetter[0].aoa[0].includes('Name') && !wb.blaetter[0].aoa[0].some(h => /^Spalte|Aktion/.test(h)), 'Liste in einem Dialog: Export der angezeigten Spalten ohne Symbol- und Aktionsspalten');
  } else check(true, 'Liste in einem Dialog (zu wenige Zeilen in den Demodaten – übersprungen)');
  await page.evaluate(() => { App.closeModal(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => App.navigate('dashboard'));
  await page.waitForTimeout(500);
  check(await page.evaluate(() => document.querySelectorAll('#mainContent .tab-export').length) === 0, 'Startseite bleibt ohne Export-Leisten');
  await page.evaluate(() => { XLSX.writeFile = window.__xlsxAlt; App.kopieren = window.__kopAlt; });
  check(errors.length === before, 'Export ohne Konsolenfehler');
}

// Vom Azubi aus zum Termin: Menü „Termin“ auf der Azubi-Seite – einem neuen
// Termin zuweisen, von dort in einen anderen verschieben, Einzeltermin starten.
{
  const before = errors.length;
  const sid = await page.evaluate(() => {
    const s = App.query("SELECT s.id FROM schueler s WHERE s.aktiv=1 AND NOT EXISTS (SELECT 1 FROM kontrolltermin_schueler k WHERE k.schueler_id=s.id) ORDER BY s.id LIMIT 1")[0];
    AzubiSeite.oeffnen(s.id); return s.id;
  });
  await page.waitForTimeout(500);
  const menue = await page.evaluate(() => { const d = document.querySelector('.az-titel details.az-termin'); return d ? [...d.querySelectorAll('.menue-liste *')].map(x => x.textContent.trim()).filter(Boolean).join('|') : ''; });
  check(/Einzeltermin jetzt starten/.test(menue) && /Einem Termin zuweisen/.test(menue), 'Azubi-Seite: Menü „Termin“ mit „Einzeltermin jetzt starten“ und „Einem Termin zuweisen“');
  // Neuen Termin für den Azubi planen
  await page.evaluate((id) => AzubiSeite.terminZuweisen(id), sid);
  await page.waitForTimeout(300);
  await page.locator('#uzArt_neu').click();
  await page.locator('#uzDatum').fill('2027-01-12');
  await page.locator('#modalContent button:has-text("Zuweisen")').click();
  await page.waitForTimeout(400);
  const nach1 = await page.evaluate((id) => ({
    knoepfe: [...document.querySelectorAll('#modalContent button')].map(b => b.textContent.trim()).join('|'),
    termin: (App.query("SELECT kt.id FROM kontrolltermin_schueler k JOIN kontrolltermine kt ON kt.id=k.kontrolltermin_id WHERE k.schueler_id=? AND kt.geplant_datum='2027-01-12'", [id])[0] || {}).id || 0,
  }), sid);
  check(nach1.termin > 0 && /Hier bleiben/.test(nach1.knoepfe) && /Termin öffnen/.test(nach1.knoepfe) && /Durchsicht öffnen/.test(nach1.knoepfe), 'Azubi einem neuen Termin zugewiesen; danach „Hier bleiben“, „Termin öffnen“, „Durchsicht öffnen“');
  await page.locator('#modalContent button:has-text("Hier bleiben")').click();
  await page.waitForTimeout(500);
  const zeile = await page.evaluate(() => { const r = document.querySelector('#azTeil_kontrollen tr.az-geplant'); return r ? r.textContent.replace(/\s+/g, ' ') : ''; });
  check(/12\.01\.2027/.test(zeile) && /geplant/.test(zeile) && /einzeln zugeordnet/.test(zeile), 'Azubi-Seite → Kontrollen zeigt den geplanten Termin (einzeln zugeordnet)');
  // Von dort in einen anderen (neuen) Termin verschieben
  await page.evaluate(([id, tid]) => AzubiSeite.terminZuweisen(id, tid), [sid, nach1.termin]);
  await page.waitForTimeout(300);
  const hatHeraus = await page.locator('#uzHeraus').count();
  await page.locator('#uzArt_neu').click();
  await page.locator('#uzDatum').fill('2027-02-09');
  if (hatHeraus) await page.locator('#uzHeraus').check();
  await page.locator('#modalContent button:has-text("Zuweisen")').click();
  await page.waitForTimeout(400);
  const nach2 = await page.evaluate(([id, tid]) => ({
    alt: App.scalar('SELECT COUNT(*) FROM kontrolltermin_schueler WHERE kontrolltermin_id=? AND schueler_id=?', [tid, id]),
    neu: App.scalar("SELECT COUNT(*) FROM kontrolltermin_schueler k JOIN kontrolltermine kt ON kt.id=k.kontrolltermin_id WHERE k.schueler_id=? AND kt.geplant_datum='2027-02-09'", [id]),
  }), [sid, nach1.termin]);
  check(hatHeraus === 1 && nach2.alt === 0 && nach2.neu === 1, 'Verschieben: Azubi steht im neuen Termin und nicht mehr im bisherigen');
  await page.evaluate(() => App.closeModal());
  await page.waitForTimeout(400);
  // Einzeltermin sofort starten → Durchsicht bei diesem Azubi
  await page.evaluate((id) => AzubiSeite.einzelterminStarten(id), sid);
  await page.waitForTimeout(900);
  // Im Demo-Modus ist noch kein Prüfer gewählt: die Durchsicht wartet und öffnet den Azubi danach
  const wartet = await page.evaluate(() => KontrolleHandler._wartetAufPruefer === true);
  if (wartet) {
    await page.evaluate(() => { const sel = document.getElementById('topbarUserSelect'); const o = [...sel.options].find(x => x.value); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForTimeout(700);
  }
  const start = await page.evaluate((id) => ({
    view: App.currentView, modus: KontrolleHandler._viewMode,
    azubi: (KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex] || {}).id === id,
    termin: App.query('SELECT typ, geplant_datum, pruefer FROM kontrolltermine WHERE id=?', [KontrolleHandler.currentTerminId])[0] || {},
    heute: App._heuteIso(), raster: !!document.querySelector('.kw-grid'),
  }), sid);
  check(start.view === 'kontrolle' && start.modus === 'einzeln' && start.azubi && start.termin.typ === 'einsendung' && start.termin.geplant_datum === start.heute && start.raster, `„Einzeltermin jetzt starten“ öffnet die Durchsicht dieses Azubis (${start.view}/${start.modus})`);
  check(errors.length === before, 'Vom Azubi zum Termin ohne Konsolenfehler');
}

// Feldfall „Weiß“: Namen mit ß/Umlaut beim Hinzufügen zu einem Termin finden
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    // ein Azubi außerhalb der geladenen Durchsicht heißt jetzt „Weiß“, ein zweiter „Ärmel“
    const drin = new Set((KontrolleHandler.currentSchuelerList || []).map(s => s.id));
    const frei = App.query('SELECT id FROM schueler WHERE aktiv=1 ORDER BY id DESC').map(x => x.id).filter(id => !drin.has(id));
    App.run("UPDATE schueler SET nachname='Weiß' WHERE id=?", [frei[0]]);
    App.run("UPDATE schueler SET nachname='Ärmel' WHERE id=?", [frei[1]]);
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht();
    KontrolleHandler.showAddSchueler();
    await new Promise(z => setTimeout(z, 200));
    const suche = (q) => { KontrolleHandler._liveSearchSchueler(q); return document.getElementById('addSchuelerResults').textContent.replace(/\s+/g, ' '); };
    const a = suche('weiss'), b = suche('Weiß'), c = suche('ärmel'), d = suche('wei');
    // Termin-Dialog: Einzelne Azubis hinzufügen
    App.closeModal(); await new Promise(z => setTimeout(z, 300));
    PlanungHandler.addTermin(); await new Promise(z => setTimeout(z, 300));
    PlanungHandler._searchEinsendSchueler('weiss');
    const e = document.getElementById('mKtEinsendResults').textContent.replace(/\s+/g, ' ');
    PlanungHandler._searchEinsendSchueler('aermel');
    const f = document.getElementById('mKtEinsendResults').textContent.replace(/\s+/g, ' ');
    App.closeModal();
    return { a, b, c, d, e, f };
  });
  check(/Weiß,/.test(r.a) && /Weiß,/.test(r.b) && /Ärmel,/.test(r.c) && r.d.trim().startsWith('Weiß,'), 'Durchsicht „+ Azubi hinzufügen“: „weiss“ und „Weiß“ finden Weiß, „ärmel“ findet Ärmel, Nachname steht vorn');
  check(/Weiß/.test(r.e) && /Ärmel/.test(r.f), 'Termin-Dialog „Einzelne Azubis hinzufügen“: „weiss“ findet Weiß, „aermel“ findet Ärmel');
  await page.waitForTimeout(300);
  check(errors.length === before, 'Namenssuche ohne Konsolenfehler');
}

// ── Berichtsheft digital: Spalte „Heft · Notiz“ in der Übersicht, Einzelansicht, Abschluss-Dialog ──
console.log('\n══ Berichtsheft digital vorgelegt / nachgereicht ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(z => setTimeout(z, ms));
    App.closeModal(); await warte(300);
    // der geplante Termin mit den meisten Azubis (frühere Blöcke legen Einzeltermine an)
    const t = App.query("SELECT id FROM kontrolltermine WHERE status='geplant' AND COALESCE(archiviert_am,'')=''")
      .map(x => ({ id: x.id, n: App.getTerminSchueler(x.id).length })).sort((a, b) => b.n - a.n)[0];
    if (!t || t.n < 2) return null;
    App.navigate('kontrolle'); await warte(300);
    if (!KontrolleHandler.activePruefer) KontrolleHandler.activePruefer = App.currentUser || App.query('SELECT name FROM pruefer WHERE aktiv=1 LIMIT 1')[0].name;
    KontrolleHandler.loadTermin(t.id); await warte(600);
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(200);
    const auswahl = [...document.querySelectorAll('.ueb-heft')], notizen = [...document.querySelectorAll('.ueb-notiz')];
    const zeilen = document.querySelectorAll('.ueb-tabelle tbody tr[data-sid]').length;
    if (auswahl.length < 2) return { zeilen, felder: auswahl.length };
    const sid = parseInt(auswahl[0].dataset.sid);
    KontrolleHandler.heftFormSetzen(sid, 'digital_offen'); await warte(200);
    const feld = document.querySelector(`.ueb-notiz[data-sid="${sid}"]`);
    feld.value = 'schickt PDF bis Freitag'; feld.dispatchEvent(new Event('change', { bubbles: true })); await warte(100);
    const ke = App.query('SELECT heft_form, heft_notiz FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [t.id, sid])[0];
    const fortschritt = document.querySelector('.fortschritt .fs-text').textContent.replace(/\s+/g, ' ');
    const sel = document.querySelector(`.ueb-heft[data-sid="${sid}"]`);
    const zeile = sel.closest('tr');
    const breite = { text: sel.scrollWidth, feld: sel.clientWidth };
    // Einzelansicht zeigt dieselben Felder
    KontrolleHandler.currentIndex = KontrolleHandler.currentSchuelerList.findIndex(x => x.id === sid);
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.enterSchüler(); await warte(500);
    const einzel = { form: document.getElementById('keHeftForm')?.value, notiz: document.getElementById('keHeftNotiz')?.value };
    // Abschluss-Dialog nennt das Heft und schlägt die Wiedervorlage vor
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(200);
    KontrolleHandler.abschliessen(); await warte(400);
    const wiz = document.getElementById('wizDigital');
    const abschluss = { text: wiz ? wiz.textContent.replace(/\s+/g, ' ') : '', wv: !!document.getElementById('wizDigitalWV')?.checked, frist: document.getElementById('wizDigitalFrist')?.value || '' };
    App.closeModal(); await warte(300);
    // Ergebnis eintragen → Heft liegt digital vor
    KontrolleHandler._markOK([sid]);
    const danach = App.query('SELECT heft_form, ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [t.id, sid])[0];
    KontrolleHandler.renderUebersicht();
    return { zeilen, felder: auswahl.length, notizFelder: notizen.length, ke, fortschritt, blau: /blue/.test(zeile.getAttribute('style') || ''), breite, einzel, abschluss, danach };
  });
  if (r && r.felder >= 2) {
    check(r.felder === r.zeilen && r.notizFelder === r.zeilen, `Übersicht: je Azubi eine Auswahl „Heft“ und ein Notizfeld (${r.felder}/${r.zeilen})`);
    check(r.ke.heft_form === 'digital_offen' && r.ke.heft_notiz === 'schickt PDF bis Freitag', '„Wird digital nachgereicht“ und Notiz werden gespeichert');
    check(/davon 1 wird digital nachgereicht/.test(r.fortschritt) && r.blau, `Fortschrittszeile und Zeilenfarbe zeigen das nachzureichende Heft (${r.fortschritt.slice(-70)})`);
    check(r.breite.text <= r.breite.feld + 1, `Längste Auswahl „wird digital nachgereicht“ ist nicht abgeschnitten (${r.breite.text}/${r.breite.feld})`);
    check(r.einzel.form === 'digital_offen' && r.einzel.notiz === 'schickt PDF bis Freitag', 'Einzelansicht zeigt dieselbe Vorlage und Notiz');
    check(/wird digital nachgereicht \(1\)/.test(r.abschluss.text) && /schickt PDF bis Freitag/.test(r.abschluss.text) && r.abschluss.wv && /^\d{4}-\d{2}-\d{2}$/.test(r.abschluss.frist), 'Abschluss-Dialog: Wiedervorlage mit Frist vorgeschlagen');
    check(r.danach.ergebnis === 'in_ordnung' && r.danach.heft_form === 'digital', 'Ergebnis eingetragen → Vorlage springt auf „digital“');
  } else check(true, 'Berichtsheft digital (kein passender Termin in den Demodaten – übersprungen)');
  await page.waitForTimeout(300);
  check(errors.length === before, 'Berichtsheft digital ohne Konsolenfehler');
}

// ── Teil 1 des Berichtshefts: Reihenfolge, Kennzeichnung, neue Auswahlwerte, 1.5 als Anzahl + Zusammenstellung ──
console.log('\n══ Pflichtteile und Hinweise (Teil 1) ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(z => setTimeout(z, ms));
    App.closeModal(); await warte(300);
    const t = App.query("SELECT id FROM kontrolltermine WHERE status='geplant' AND COALESCE(archiviert_am,'')=''")
      .map(x => ({ id: x.id, n: App.getTerminSchueler(x.id).length })).sort((a, b) => b.n - a.n)[0];
    if (!t || t.n < 2) return null;
    App.navigate('kontrolle'); await warte(300);
    if (!KontrolleHandler.activePruefer) KontrolleHandler.activePruefer = App.currentUser || App.query('SELECT name FROM pruefer WHERE aktiv=1 LIMIT 1')[0].name;
    KontrolleHandler.loadTermin(t.id); await warte(600);
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = KontrolleHandler.currentSchuelerList.length - 1; KontrolleHandler.enterSchüler(); await warte(600);
    const karte = document.querySelector('.pfl-karte');
    if (!karte) return { karte: false };
    const sid = KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex].id;
    const ke = () => App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [t.id, sid])[0];
    const waehle = async (sel, wert) => { const e = karte.querySelector(sel); e.value = wert; e.dispatchEvent(new Event('change', { bubbles: true })); await warte(150); };
    App.run("UPDATE kontrollergebnisse SET bemerkung='', p_1_1_ausbildungsplan='', p_1_4_auszubildende='', p_1_5_bescheinigungen='', p_1_5_gefuehrt='', f_1_6_ausbildungsbetrieb='' WHERE id=?", [ke().id]);
    KontrolleHandler.renderSchueler(); await warte(400);
    const k2 = document.querySelector('.pfl-karte');
    const nummern = [...k2.querySelectorAll('.pfl-nr')].map(e => e.textContent.trim()).join(' ');
    const marken = [...k2.querySelectorAll('.pfl-liste .pfl-marke')].map(e => e.textContent.trim()).join(' | ');
    const optionen14 = [...k2.querySelectorAll('[data-field="p_1_4_auszubildende"] option')].map(o => o.textContent.trim()).join(' / ');
    const w = async (sel, wert) => { const e = document.querySelector('.pfl-karte ' + sel); e.value = wert; e.dispatchEvent(new Event('change', { bubbles: true })); await warte(200); };
    await w('[data-field="p_1_4_auszubildende"]', 'unterschrift');
    await w('#keZusammenstellung', 'nein');
    await w('[data-field="f_1_6_ausbildungsbetrieb"]', 'skizze');
    await w('#keUbaAnzahl', '2');
    const nach = ke();
    const feld = document.getElementById('keBemerkung');
    return { karte: true, nummern, marken, optionen14, p14: nach.p_1_4_auszubildende, p15: nach.p_1_5_bescheinigungen, g15: nach.p_1_5_gefuehrt, f16: nach.f_1_6_ausbildungsbetrieb, anz: nach.bescheinigungen_anzahl,
      bem: nach.bemerkung, feldBem: feld ? feld.value : '', schrift: feld ? getComputedStyle(feld).fontSize : '', uba: document.getElementById('keUbaStand').textContent.trim(),
      farbe14: document.querySelector('.pfl-karte [data-field="p_1_4_auszubildende"]').className, wege: [...document.querySelectorAll('#keWeg option')].map(o => o.value).join(' ') };
  });
  if (r && r.karte) {
    check(r.nummern === '1.1 1.2 1.4 1.5 1.6', `Teile aufsteigend nach Nummern (${r.nummern})`);
    check(r.marken === 'Pflicht§ 43 | Hinweis | Pflicht | Pflicht§ 43 | Hinweis', `Kennzeichnung Pflicht / § 43 / Hinweis (${r.marken})`);
    check(r.optionen14 === '– / geführt / nicht geführt / Unterschrift fehlt / nicht vorhanden', '1.4 mit vier Auswahlwerten');
    check(r.p14 === 'unterschrift' && r.f16 === 'skizze' && r.p15 === 'ja' && r.g15 === 'nein' && r.anz === 2, 'Neue Werte werden gespeichert (1.4 Unterschrift fehlt, 1.6 Skizze, 1.5 Zusammenstellung nicht geführt, Anzahl 2)');
    check(r.bem === '1.4 Angaben zur/zum Auszubildenden: Unterschrift fehlt.\n1.5 Zusammenstellung der ÜBA-Bescheinigungen wird nicht geführt.\n1.6 Betriebsskizze fehlt.' && r.feldBem === r.bem, 'Kurze Sätze stehen in der Bemerkung (auch im Feld)');
    check(r.schrift === '14px' && /pfl-wahl--teil/.test(r.farbe14) && /^2\/\d+ \(/.test(r.uba), `Bemerkung 14 px, Auswahl eingefärbt, ÜBA-Stand „${r.uba}“`);
    check(r.wege === 'naechste_durchsicht email post persoenlich', 'Nachweisweg „fehlendes Wetter“ wird nicht mehr angeboten');
  } else check(true, 'Pflichtteile (kein passender Termin in den Demodaten – übersprungen)');
  await page.waitForTimeout(300);
  check(errors.length === before, 'Pflichtteile ohne Konsolenfehler');
}

// ── Termin der Wiedervorlage ist freiwillig: Vorschlag, ✕, „Termin im RP“ ──
console.log('\n══ Wiedervorlage: Termin freiwillig ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(z => setTimeout(z, ms));
    App.closeModal(); await warte(300);
    if (App.currentView !== 'kontrolle' || !KontrolleHandler.currentTerminId) return null;
    const liste = KontrolleHandler.currentSchuelerList;
    const tid = KontrolleHandler.currentTerminId;
    const i = liste.findIndex(s => { const k = App.query('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0]; return k && !k.ergebnis; });
    if (i < 0) return null;
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = i; KontrolleHandler.enterSchüler(); await warte(600);
    const stand = () => ({ label: document.getElementById('wvLabel').textContent, datum: document.getElementById('wvDatum').value, x: document.getElementById('wvLeeren').style.display !== 'none' });
    const wv = () => App.query('SELECT w.art, w.frist_datum, w.status FROM wiedervorlagen w JOIN kontrollergebnisse k ON k.id=w.kontrollergebnis_id WHERE k.kontrolltermin_id=? AND k.schueler_id=? ORDER BY w.id DESC', [tid, liste[i].id])[0];
    KontrolleHandler.setzeBefund('maengel'); await warte(200);
    const weg = document.getElementById('keWeg');
    weg.value = 'email'; weg.dispatchEvent(new Event('change', { bubbles: true })); await warte(300);
    const email = { ...stand(), wv: wv() };
    document.getElementById('wvLeeren').click(); await warte(300);
    const leer = { ...stand(), wv: wv() };
    weg.value = 'persoenlich'; weg.dispatchEvent(new Event('change', { bubbles: true })); await warte(300);
    const rp = { ...stand(), wv: wv() };
    // aufräumen: Azubi wieder ohne Ergebnis
    KontrolleHandler.setzeBefund(''); await warte(200);
    return { email, leer, rp, text: App.wvFristText({ art: 'berichte_bis_termin_email', frist_datum: '' }) };
  });
  if (r) {
    check(/^\d{4}-\d{2}-\d{2}$/.test(r.email.datum) && r.email.x && r.email.label === 'Wiedervorlage' && r.email.wv.frist_datum === r.email.datum, 'Mängel per E-Mail: Datum vorgeschlagen, ✕ sichtbar');
    check(r.leer.datum === '' && !r.leer.x && r.leer.wv.frist_datum === '' && r.leer.wv.status === 'offen' && r.text === 'ohne Termin', '✕ entfernt den Termin – Wiedervorlage bleibt offen, „ohne Termin“');
    check(r.rp.label === 'Termin im RP' && r.rp.datum === '' && r.rp.wv.art === 'persoenliche_vorlage_rp' && r.rp.wv.frist_datum === '', 'Persönliche Vorlage: Feld heißt „Termin im RP“ und bleibt leer');
  } else check(true, 'Wiedervorlage-Termin (kein offener Azubi in der Durchsicht – übersprungen)');
  await page.waitForTimeout(300);
  check(errors.length === before, 'Wiedervorlage-Termin ohne Konsolenfehler');
}

console.log('\n── E-Mail an die Betriebe: Tabellen und Bögen ──');
{
  const before = errors.length;
  const r = await page.evaluate(() => {
    const t = App.query("SELECT kontrolltermin_id t FROM kontrollergebnisse WHERE ergebnis!='' GROUP BY kontrolltermin_id ORDER BY COUNT(*) DESC LIMIT 1")[0];
    if (!t) return null;
    const alt = App.query('SELECT status FROM kontrolltermine WHERE id=?', [t.t])[0].status;
    App.run("UPDATE kontrolltermine SET status='durchgefuehrt' WHERE id=?", [t.t]); App.invalidateTerminCache();
    Workflows.emailBetriebIndividuell(t.t);
    const d = Workflows._individualData;
    const idx = d.betriebe.findIndex(g => g.azubis.some(a => a.ke && a.ke.ergebnis));
    const g = d.betriebe[idx]; const merk = g.email; if (!g.email) g.email = 'betrieb@example.org';
    const e = Workflows._betriebEntwurf(idx);
    const bewertet = g.azubis.filter(a => a.ke && a.ke.ergebnis);
    g.email = merk;
    App.closeModal();
    App.run('UPDATE kontrolltermine SET status=? WHERE id=?', [alt, t.t]); App.invalidateTerminCache();
    const liste = e.anhaenge.find(a => /^Checkliste_/.test(a.name));
    const pdf = liste ? new TextDecoder('latin1').decode(liste.bytes) : '';
    const checkliste = { da: !!liste, acro: /\/AcroForm/.test(pdf), kaestchen: (pdf.match(/\/FT \/Btn/g) || []).length, leer: !/\/V \/On/.test(pdf), felder: (pdf.match(/\/FT \/Tx/g) || []).length, mail: /Checkliste als PDF bei/.test(e.m.html) && /muss nicht zurückgesendet/.test(e.m.body) };
    return { checkliste, n: bewertet.length - 0, namen: e.anhaenge.filter(a => !/^Checkliste_/.test(a.name)).map(a => a.name), ok: bewertet.filter(a => a.ke.ergebnis === 'in_ordnung').length, fehlend: e.fehlend, html: /Ergebnis je Auszubildender/.test(e.m.html) && /<table/.test(e.m.html), eml: /multipart\/alternative/.test(e.eml) && /Content-Type: application\/pdf/.test(e.eml) };
  });
  if (r) {
    check(r.namen.length === r.n && !r.fehlend.length && r.eml && r.html, `Entwurf an einen Betrieb: alle ${r.n} Bögen der bewerteten Azubis (echte PDFs), HTML-Tabellen`);
    check(r.checkliste.da && r.checkliste.acro && r.checkliste.kaestchen >= 9 && r.checkliste.leer && r.checkliste.mail, `Checkliste als PDF-Formular angehängt: ${r.checkliste.kaestchen} Kästchen (leer), ${r.checkliste.felder} Felder „erledigt am“, Hinweis „keine Rücksendung“ in der E-Mail`);
    check(r.namen.every(n => /^BH-Durchsicht_(OK|Maengel|Erledigt)_/.test(n)) && r.namen.filter(n => /^BH-Durchsicht_OK_/.test(n)).length === r.ok, `Dateinamen nennen das Ergebnis (${r.namen[0]})`);
  } else check(true, 'Betriebs-E-Mail (kein bewerteter Termin – übersprungen)');
  check(errors.length === before, 'Betriebs-E-Mail ohne Konsolenfehler');
}

console.log('\n── E-Mail an die Betriebe: getrennt nach Klasse ──');
{
  const before = errors.length;
  const r = await page.evaluate(() => {
    const t = App.query("SELECT kontrolltermin_id t FROM kontrollergebnisse WHERE ergebnis!='' GROUP BY kontrolltermin_id ORDER BY COUNT(*) DESC LIMIT 1")[0];
    if (!t) return null;
    const alt = App.query('SELECT status FROM kontrolltermine WHERE id=?', [t.t])[0].status;
    App.run("UPDATE kontrolltermine SET status='durchgefuehrt' WHERE id=?", [t.t]); App.invalidateTerminCache();
    Workflows.emailBetriebIndividuell(t.t);
    const d = Workflows._individualData;
    const wahl = document.getElementById('betriebMailGliederung');
    const optionen = wahl ? [...wahl.options].map(o => o.value).join() : '';
    const klein = wahl ? parseFloat(getComputedStyle(wahl).fontSize) < 12 : true;
    const idx = d.betriebe.findIndex(g => g.azubis.length >= 2);
    let erg = null;
    if (idx >= 0) {
      const g = d.betriebe[idx]; const merk = g.email, gl = d.opts.gliederung; if (!g.email) g.email = 'betrieb@example.org';
      // Klassen nur im Speicher setzen – die Datenbank bleibt unberührt
      g.azubis.forEach((a, i) => { a.schulklasse = i === 0 ? 'SmokeB' : 'SmokeA'; });
      d._gliederCache = {};
      const ohne = Workflows._betriebEntwurf(idx);
      d.opts.gliederung = 'klasse';
      const e = Workflows._betriebEntwurf(idx);
      const vorschau = Workflows._betriebMailInhalt(idx);
      d.opts.gliederung = gl; g.email = merk;
      const liste = e.anhaenge.find(a => /^Checkliste_/.test(a.name));
      const pdf = liste ? new TextDecoder('latin1').decode(liste.bytes) : '';
      erg = { n: g.azubis.length, ohneKopf: !/Klasse Smoke/.test(ohne.m.body) && !/Klasse Smoke/.test(ohne.m.html),
        text: e.m.body.indexOf('Klasse SmokeA (' + (g.azubis.length - 1) + '):') >= 0 && e.m.body.indexOf('Klasse SmokeA') < e.m.body.indexOf('Klasse SmokeB (1):'),
        html: (e.m.html.match(/>Klasse Smoke[AB] <span/g) || []).length >= 2 && /Klasse SmokeA/.test(vorschau.html),
        checkliste: !!liste && /Klasse SmokeA/.test(pdf) && /Klasse SmokeB/.test(pdf) && /\/AcroForm/.test(pdf), fehlend: e.fehlend.length };
    }
    App.closeModal();
    App.run('UPDATE kontrolltermine SET status=? WHERE id=?', [alt, t.t]); App.invalidateTerminCache();
    return { optionen, klein, erg };
  });
  if (r) {
    check(r.optionen === 'keine,klasse,fachrichtung' && !r.klein, 'Optionen der Arbeitsliste: Auswahl „Azubis“ (alle zusammen · nach Klasse · nach Fachrichtung), Schrift ≥ 12 px');
    if (r.erg) {
      check(r.erg.ohneKopf && r.erg.text && r.erg.html, `Betrieb mit ${r.erg.n} Azubis: ohne Auswahl wie bisher, mit „nach Klasse“ Überschriften in Text und Tabellen`);
      check(r.erg.checkliste && !r.erg.fehlend, 'Checkliste (PDF-Formular) trägt dieselben Zwischenüberschriften');
    } else check(true, 'Gliederung (kein Betrieb mit zwei Azubis im Termin – übersprungen)');
  } else check(true, 'Gliederung (kein bewerteter Termin – übersprungen)');
  check(errors.length === before, 'Gliederung ohne Konsolenfehler');
}

console.log('\n── Geprüfte Wochen bleiben grün nach Verlassen und Wiederöffnen ──');
{
  const before = errors.length;
  // Termin mit Azubis suchen (die Demodaten sind zufällig – manche Termine sind leer)
  let tid = null;
  await page.evaluate(() => App.navigate('kontrolle')); await page.waitForTimeout(500);
  for (const id of await page.evaluate(() => App.query("SELECT id FROM kontrolltermine WHERE status='geplant' ORDER BY geplant_datum LIMIT 6").map(r => r.id))) {
    await page.evaluate((id) => { KontrolleHandler.activePruefer = App.currentUser; KontrolleHandler.loadTermin(id); }, id);
    await page.waitForTimeout(700);
    if (await page.evaluate(() => (KontrolleHandler.currentSchuelerList || []).length > 0)) { tid = id; break; }
  }
  if (tid) {
    const offen = () => page.evaluate(() => { KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = 0; KontrolleHandler.enterSchüler(); });
    await offen(); await page.waitForSelector('.kw-cell', { timeout: 10000, state: 'attached' });
    // Die Einzelansicht setzt den Fokus 40 ms nach dem Zeichnen selbst auf die erste
    // offene Woche – erst danach die Zielzelle wählen, sonst trifft „O“ die falsche Woche
    await page.waitForTimeout(200);
    const stand = () => page.evaluate(() => ({ ok: document.querySelectorAll('.kw-cell.kw-ok').length,
      sessOhneGruen: document.querySelectorAll('.kw-cell.kw-session:not(.kw-ok):not(.kw-issue):not(.kw-hinweis):not(.kw-behoben)').length,
      chip: (document.getElementById('keGeprueftStand') || {}).textContent || '' }));
    const ziel = await page.evaluate(() => {
      const z = [...document.querySelectorAll('.kw-cell:not(.kw-inactive):not(.kw-ok):not(.kw-issue)')];
      const c = z[Math.min(z.length - 1, 6)]; if (!c) return null;
      c.focus(); KWNav.focusCell(c, { shiftKey: false }); return { aj: c.dataset.aj, kw: c.dataset.kw };
    });
    if (ziel) {
      await page.keyboard.press('o'); await page.waitForTimeout(400);
      const nach = await stand();
      await page.evaluate(() => { KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); }); await page.waitForTimeout(300);
      await offen(); await page.waitForSelector('.kw-cell', { timeout: 10000, state: 'attached' });
      const wieder = await stand();
      const zelle = await page.evaluate((z) => { const c = document.querySelector(`.kw-cell[data-aj="${z.aj}"][data-kw="${z.kw}"]`); return c ? c.className : 'eingeklappt'; }, ziel);
      check(nach.ok > 0 && wieder.sessOhneGruen === 0 && (/kw-ok/.test(zelle) || zelle === 'eingeklappt'), `Mit „O“ geprüfte Wochen sind nach dem Wiederöffnen weiter grün (${wieder.ok} grün, Zelle: ${zelle})`);
      check(/geprüft bis KW \d+/.test(wieder.chip), `Azubi-Kopf zeigt den Stand: „${wieder.chip}“`);
    } else check(true, 'Grün nach Wiederöffnen (keine freie Woche – übersprungen)');
  } else check(true, 'Grün nach Wiederöffnen (kein geplanter Termin – übersprungen)');
  check(errors.length === before, 'Grün nach Wiederöffnen ohne Konsolenfehler');
}

// ── Berichtsheft-PDF automatisch prüfen: PDF mit jsPDF im Vordruck-Aufbau erzeugen,
//    ins Fenster „ziehen“, zuordnen, Vorschau, übernehmen (pdf.js im echten Browser) ──
console.log('\n══ Berichtsheft-PDF automatisch prüfen ══');
{
  const before = errors.length;
  await page.evaluate(() => { try { App.closeModal(); } catch (e) {} if (!App.currentUser) App.switchUser(App.query('SELECT name FROM pruefer WHERE aktiv=1 LIMIT 1')[0].name); KontrolleHandler.activePruefer = App.currentUser; App.navigate('dashboard'); });
  await page.waitForTimeout(400);
  const vorbereitet = await page.evaluate(() => {
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const de = d => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
    const heute = new Date(); heute.setHours(12, 0, 0, 0);
    // Azubi mit eindeutigem Namen, mitten in der Ausbildung
    const s = App.query('SELECT id FROM schueler WHERE aktiv=1 ORDER BY id LIMIT 1')[0];
    const beginn = new Date(heute); beginn.setMonth(beginn.getMonth() - 14); beginn.setDate(1);
    const ende = new Date(beginn); ende.setFullYear(ende.getFullYear() + 3); ende.setDate(ende.getDate() - 1);
    App.run("UPDATE schueler SET nachname='Pdftest', vorname='Paula', ausbildungsbeginn=?, ausbildungsende=? WHERE id=?", [iso(beginn), iso(ende), s.id]);
    // Die Demo-Daten würfeln Wochen-Einträge – für einen festen Vergleich leeren
    App.run('DELETE FROM kw_status WHERE schueler_id=?', [s.id]);
    try { App._rasterCache && App._rasterCache.clear(); } catch (e) {}
    // Vier volle Wochen vor der laufenden: in Ordnung · Mi ohne Bericht · Di ohne Wetter · zwei Tage krank
    const montag = new Date(heute); montag.setDate(montag.getDate() - ((montag.getDay() + 6) % 7));
    const wochen = [1, 2, 3, 4].map(n => { const m = new Date(montag); m.setDate(m.getDate() - 7 * n); return m; });
    const feiertag = d => !!HeftPdf.feiertagAm(d);
    const START = [287.7, 368.4, 448.1, 528.5, 608.1], TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    doc.setFontSize(11); doc.text('Pdftest, Paula', 60, 73.7);
    doc.setFontSize(30); doc.text('Berichtsheft / Ausbildungsnachweis', 60, 300);
    const erwartet = [];
    wochen.forEach((m, wi) => {
      doc.addPage();
      const so = new Date(m); so.setDate(so.getDate() + 6);
      doc.setFontSize(12); doc.text('Ausbildungsnachweis (Tagesberichte)', 308.9, 39.7);
      doc.setFontSize(14); doc.text('Tagesberichte für die', 56.7, 81.2); doc.text('Kalenderwoche vom', 229.1, 81.2); doc.text('bis', 443, 81.2);
      doc.setFontSize(11); doc.text('Wetter', 71.3, 107.8); doc.text('Niederschlag', 125.5, 101.4); doc.text('Wetterbeschreibung', 420.5, 114.6);
      TAGE.forEach((n, i) => doc.text(n, 56.7, 131 + 15.67 * i)); doc.text('Sonntag', 56.7, 225);
      doc.text('Baustelle: Persönlich ausgeführte Tätigkeiten,', 93.5, 251.2);
      [['Montag', 326.7], ['Dienstag', 409.7], ['Mittwoch', 491.1], ['Donnerstag', 576.1], ['Freitag', 646.3]].forEach(([n, y]) => doc.text(n, 76.3, y, { angle: 90 }));
      doc.text('Samstag /', 70.8, 733, { angle: 90 });
      doc.setFontSize(12); doc.text('Unterschriften:', 56.7, 767.5);
      doc.setFontSize(10); doc.text(HeftPdf._isoKW(m).kw + '.', 202.7, 80.7); doc.text(de(m), 373.4, 80.7); doc.text(de(so), 472.1, 80.7);
      const codes = [];
      for (let i = 0; i < 5; i++) {
        const d = new Date(m); d.setDate(d.getDate() + i);
        const ohneBericht = wi === 1 && i === 2, ohneWetter = wi === 2 && i === 1, krank = wi === 3 && i < 2;
        if (!ohneBericht) { doc.setFontSize(10); (krank ? ['Krank'] : ['Baustelle Musterstadt: Pflaster verlegt', 'und abgerüttelt, Fugen eingekehrt']).forEach((z, n) => doc.text(z, 100.1, START[i] + n * 13.54)); }
        else if (!feiertag(d)) codes.push('E');
        if (!ohneWetter) { doc.setFontSize(9); ['0l/m2', '12°C', '4°C', 'Bewölkt'].forEach((x, sp) => doc.text(x, [123.9, 203.3, 282.6, 362][sp], 130.7 + 15.67 * i)); }
        else if (!feiertag(d)) codes.push('D');
      }
      erwartet.push({ montag: iso(m), codes: codes.join(','), fehltage: wi === 3 ? 2 : 0 });
    });
    window.__heftPdf = new File([doc.output('arraybuffer')], 'Berichtsheft_Pdftest.pdf', { type: 'application/pdf' });
    return { sid: s.id, erwartet };
  });
  // Ablegen wie mit der Maus: dragover zeigt die Ablagefläche, drop startet die Prüfung
  const flaeche = await page.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(window.__heftPdf);
    const ueber = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ueber);
    const an = document.body.classList.contains('hp-ziehen') && ueber.defaultPrevented;
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return an;
  });
  check(flaeche, 'Datei über dem Fenster: Ablagefläche erscheint, der Browser öffnet die Datei nicht selbst');
  await page.waitForFunction(() => document.querySelector('#modalOverlay.active #hpZiel, #modalOverlay.active #hpInhalt'), null, { timeout: 30000 }).catch(() => {});
  const ziel = await page.evaluate(() => ({ titel: document.querySelector('#modalContent h3')?.textContent || '', text: document.getElementById('hpZiel')?.textContent || '', worker: typeof pdfjsLib !== 'undefined' ? String(pdfjsLib.GlobalWorkerOptions.workerSrc).slice(0, 5) : '' }));
  check(ziel.titel === 'Berichtsheft zuordnen' && /Pdftest, Paula/.test(ziel.text) && /4 Wochen mit Tagesberichten/.test(ziel.text), `PDF gelesen (pdf.js, Worker „${ziel.worker}“): Zuordnung nennt Azubi und Wochen`);
  check(/Neuer Einzeltermin heute/.test(ziel.text), 'Zuordnung bietet „Neuer Einzeltermin heute“');
  await page.evaluate(() => { HeftPdf._z.termin = 'neu'; HeftPdf._zielOk(); });
  await page.waitForFunction(() => document.querySelector('#modalOverlay.active #hpInhalt .hp-chips'), null, { timeout: 15000 }).catch(() => {});
  const vor = await page.evaluate(() => ({
    titel: document.querySelector('#modalContent h3')?.textContent || '', breit: document.getElementById('modalContent').classList.contains('hp-dialog'),
    zeilen: HeftPdf._v ? HeftPdf._v.zeilen.map(z => ({ montag: z.W.montag, codes: z.codes.join(','), fehltage: z.fehltage, zelle: !!z.zelle })) : [],
    tags: document.querySelectorAll('#hpInhalt .hp-tag').length, klein: [...document.querySelectorAll('#hpInhalt *')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12).map(e => e.tagName + '.' + e.className).join(' '),
    einzel: KontrolleHandler._viewMode, azubi: (KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex] || {}).nachname,
  }));
  check(/Berichtsheft prüfen – Pdftest, Paula/.test(vor.titel) && vor.breit && vor.einzel === 'einzeln' && vor.azubi === 'Pdftest', 'Einzeltermin angelegt, Einzelansicht geöffnet, Vorschau steht');
  const soll = vorbereitet.erwartet.slice().sort((a, b) => a.montag < b.montag ? -1 : 1);
  check(vor.zeilen.length === 4 && vor.zeilen.every(z => z.zelle) && JSON.stringify(vor.zeilen.map(z => [z.montag, z.codes, z.fehltage])) === JSON.stringify(soll.map(z => [z.montag, z.codes, z.fehltage])), `Befund je Woche wie im Heft (${vor.zeilen.map(z => (z.codes || 'ok') + (z.fehltage ? '+H' + z.fehltage : '')).join(' · ')})`);
  check(vor.tags > 0 && vor.klein === '', `Vorschau zeigt die Tage; keine Schrift unter 12 px ${vor.klein}`);
  await page.evaluate(() => HeftPdf.uebernehmen());
  await page.waitForTimeout(900);
  const nach = await page.evaluate((sid) => ({
    offen: document.getElementById('modalOverlay').classList.contains('active'),
    wochen: App.query("SELECT maengel_codes c, fehltage f, geprueft g FROM kw_status WHERE schueler_id=? ORDER BY id", [sid]),
    ke: App.query('SELECT heft_form, heft_notiz, fehltage_gesamt FROM kontrollergebnisse WHERE schueler_id=? ORDER BY id DESC LIMIT 1', [sid])[0],
    rot: document.querySelectorAll('.kw-cell.kw-issue').length, chip: document.getElementById('keGeprueftStand')?.textContent || '',
    klasse: document.getElementById('modalContent').classList.contains('hp-dialog'),
  }), vorbereitet.sid);
  const mitCodes = soll.filter(z => z.codes).length;
  check(!nach.offen && !nach.klasse && nach.wochen.filter(w => w.c && w.c !== 'H').length === mitCodes && nach.wochen.reduce((n, w) => n + w.f, 0) === 2, `Übernommen: ${mitCodes} Wochen mit Codes, 2 Fehltage im Raster`);
  check(nach.ke.heft_form === 'digital' && /automatisch geprüft/.test(nach.ke.heft_notiz) && nach.rot >= 1, 'Heft steht auf „digital“, Notiz gesetzt, Raster zeigt die Mängel');
  // Eine Datei, die keine PDF ist, wird freundlich abgewiesen (und nicht vom Browser geöffnet)
  const fremd = await page.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File(['a;b'], 'liste.csv', { type: 'text/csv' }));
    const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    return ev.defaultPrevented && !document.getElementById('modalOverlay').classList.contains('active');
  });
  check(fremd, 'Andere Datei abgelegt: abgefangen, keine Prüfung');
  check(errors.length === before, 'Berichtsheft-PDF ohne Konsolenfehler');
}

// ── Mehrere Ansprechpartner je Betrieb: Reiter bedienen, speichern, Empfänger in der E-Mail-Arbeitsliste ──
console.log('\n══ Ansprechpartner je Betrieb ══');
{
  const before = errors.length;
  await page.evaluate(() => { try { App.closeModal(); } catch (e) {} App.navigate('stammdaten'); });
  await page.waitForTimeout(400);
  const bid = await page.evaluate(() => {
    const b = App.query("SELECT b.id FROM betriebe b WHERE b.email != '' AND EXISTS (SELECT 1 FROM schueler s WHERE s.betrieb_id=b.id AND s.aktiv=1) ORDER BY b.id LIMIT 1")[0];
    App.run('DELETE FROM ausbilder WHERE betrieb_id=?', [b.id]);
    StammdatenTab.show('betriebe'); StammdatenTab.editBetrieb(b.id);
    return b.id;
  });
  await page.waitForTimeout(300);
  await page.locator('.modal-tab-btn:has-text("Ansprechpartner")').click();
  await page.locator('button:has-text("+ Ansprechpartner")').click();
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuFunk').fill('Büro');
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuEmail').fill('buero@smoke-betrieb.example');
  await page.locator('button:has-text("+ Ansprechpartner")').click();
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuNach').fill('Leise');
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuEmail').fill('leise@smoke-betrieb.example');
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuMail').uncheck();
  await page.waitForTimeout(150);
  const dlg = await page.evaluate(() => ({ text: document.getElementById('mBeEmpfaenger').textContent, zeilen: document.querySelectorAll('#mBeAusbilderList .ap-zeile').length,
    klein: [...document.querySelectorAll('#mBeTab3 *')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12).length }));
  check(dlg.zeilen === 2 && /gehen an: .*buero@smoke-betrieb\.example$/.test(dlg.text) && !/leise@/.test(dlg.text) && dlg.klein === 0, 'Reiter „Ansprechpartner“: zwei Zeilen, Empfängerzeile folgt den Haken, Schrift ≥ 12 px');
  // Haken ohne Adresse wird abgewiesen
  await page.locator('button:has-text("+ Ansprechpartner")').click();
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .mAuFunk').fill('Inhaber/in');
  await page.locator('.modal-footer button:has-text("Speichern")').click();
  await page.waitForTimeout(200);
  check(await page.evaluate(() => document.getElementById('modalOverlay').classList.contains('active') && /hat aber keine E-Mail-Adresse/.test(document.querySelector('.toast:last-child')?.textContent || document.body.textContent)), 'Haken ohne Adresse: Speichern abgewiesen mit Erklärung');
  await page.locator('#mBeAusbilderList .ap-zeile:last-child .ap-weg').click();
  await page.locator('.modal-footer button:has-text("Speichern")').click();
  await page.waitForTimeout(500);
  const nach = await page.evaluate((bid) => {
    const haupt = App.query('SELECT email FROM betriebe WHERE id=?', [bid])[0].email;
    return { an: App.betriebEmails(bid), haupt, zelle: document.querySelector(`tr[data-id="${bid}"] .ap-mehr`)?.textContent || '',
      zeilen: App.query('SELECT funktion, nachname, empfaenger FROM ausbilder WHERE betrieb_id=? ORDER BY id', [bid]) };
  }, bid);
  check(nach.an.length === 2 && nach.an[0] === nach.haupt && nach.an[1] === 'buero@smoke-betrieb.example' && nach.zeilen.length === 2 && nach.zeilen[0].empfaenger === 1 && nach.zeilen[1].empfaenger === 0, 'Gespeichert: Büro ist Empfänger, der zweite Ansprechpartner nicht');
  check(nach.zelle === '+1', 'Betriebsliste zeigt „+1“ für die weitere Adresse');
  // E-Mail-Arbeitsliste eines Termins mit diesem Betrieb
  const liste = await page.evaluate((bid) => {
    const t = App.query(`SELECT kt.id FROM kontrolltermine kt WHERE EXISTS (SELECT 1 FROM kontrollergebnisse ke JOIN schueler s ON s.id=ke.schueler_id WHERE ke.kontrolltermin_id=kt.id AND s.betrieb_id=?) ORDER BY kt.geplant_datum DESC LIMIT 1`, [bid])[0];
    if (!t) return null;
    const g = Workflows._betriebeDesTermins(t.id, true).betriebe.find(b => b.betriebId === bid);
    return g ? { email: g.email, eml: App.emlErzeugen({ to: g.email, subject: 's', body: 'b' }) } : null;
  }, bid);
  if (liste) check(liste.email.split('; ').length === 2 && /\r\nTo: [^\r]+,\r\n buero@smoke-betrieb\.example\r\n/.test(liste.eml), `E-Mail an den Betrieb geht an beide Adressen (${liste.email})`);
  else check(true, 'E-Mail-Arbeitsliste (kein Termin mit diesem Betrieb – übersprungen)');
  check(errors.length === before, 'Ansprechpartner ohne Konsolenfehler');
}

// ── Feiertage Baden-Württemberg: Karte in den Einstellungen, Zusatztag, Marke im KW-Raster ──
console.log('\n══ Feiertage Baden-Württemberg ══');
{
  const before = errors.length;
  await page.evaluate(() => { try { App.closeModal(); } catch (e) {} App.uSet('einst_tab', 'regeln'); App.navigate('einstellungen'); });
  await page.waitForSelector('#setFeiertageZusatz', { timeout: 10000 });
  const karte = await page.evaluate(() => {
    const k = document.getElementById('setFeiertageZusatz').closest('.card');
    return { jahre: k.querySelectorAll('.ft-jahr').length, tage: k.querySelectorAll('.ft-jahr > div').length, text: k.textContent,
      klein: [...k.querySelectorAll('*')].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12).length };
  });
  check(karte.jahre === 2 && karte.tage === 24 && /Karfreitag/.test(karte.text) && /Fronleichnam/.test(karte.text) && karte.klein === 0, 'Einstellungen → Regeln: Karte mit den Feiertagen dieses und des nächsten Jahres, Schrift ≥ 12 px');
  await page.locator('#setFeiertageZusatz').fill('24.12. Heiligabend');
  await page.locator('button[onclick="Views.saveFeiertage()"]').click();
  await page.waitForTimeout(300);
  const nach = await page.evaluate(() => ({ am: App.feiertagAm('2027-12-24'), tage: document.querySelectorAll('#setFeiertageZusatz') .length && document.getElementById('setFeiertageZusatz').closest('.card').querySelectorAll('.ft-jahr > div').length,
    feld: document.getElementById('setFeiertageZusatz').value }));
  check(nach.am === 'Heiligabend' && nach.tage === 26 && nach.feld === '24.12. Heiligabend', 'Zusätzlicher arbeitsfreier Tag gespeichert und in beiden Jahren gelistet');
  await page.locator('#setFeiertageZusatz').fill('');
  await page.locator('button[onclick="Views.saveFeiertage()"]').click();
  await page.waitForTimeout(300);
  check(await page.evaluate(() => App.feiertagAm('2027-12-24') === '' && App.feiertagAm('2027-03-26') === 'Karfreitag'), 'Geleert: wieder nur die gesetzlichen Feiertage');
  // KW-Raster: Wochen mit Feiertag tragen Marke, Tooltip und Zahl der Arbeitstage
  let tid = null;
  await page.evaluate(() => App.navigate('kontrolle')); await page.waitForTimeout(500);
  for (const id of await page.evaluate(() => App.query("SELECT id FROM kontrolltermine ORDER BY geplant_datum DESC LIMIT 8").map(r => r.id))) {
    await page.evaluate((id) => { KontrolleHandler.activePruefer = App.currentUser; KontrolleHandler.loadTermin(id); }, id);
    await page.waitForTimeout(700);
    if (await page.evaluate(() => (KontrolleHandler.currentSchuelerList || []).length > 0)) { tid = id; break; }
  }
  if (tid) {
    await page.evaluate(() => { KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = 0; KontrolleHandler.enterSchüler(); });
    await page.waitForSelector('.kw-cell', { timeout: 10000, state: 'attached' });
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const zellen = [...document.querySelectorAll('.kw-cell[data-at]')];
      const mit = zellen.filter(c => c.querySelector('.kw-ft'));
      const falsch = zellen.filter(c => { const w = App.wocheArbeitstage(+c.dataset.sid, +c.dataset.aj, +c.dataset.kw); return +c.dataset.at !== w.tage || !!c.querySelector('.kw-ft') !== (w.feiertage.length > 0); });
      const erste = mit.find(c => !c.classList.contains('kw-inactive'));
      const hinweis = erste ? KWNav.feiertagHinweis([erste], 5) : '';
      return { zellen: zellen.length, mit: mit.length, falsch: falsch.length, titel: erste ? erste.getAttribute('title') || '' : '', hinweis,
        sichtbar: erste ? getComputedStyle(erste.querySelector('.kw-ft')).display !== 'none' : false, zeile: (document.getElementById('lockableContent') || document.body).textContent };
    });
    check(r.zellen >= 20 && r.mit >= 2 && r.falsch === 0, `Raster: ${r.mit} von ${r.zellen} gezeichneten Wochen mit Feiertag, Marke und Arbeitstage stimmen mit der Rechnung überein (${r.falsch} Abweichungen)`);
    check(/Feiertag: (Mo|Di|Mi|Do|Fr) \d\d\.\d\d\. /.test(r.titel) && /Arbeitstage\)/.test(r.titel) && r.sichtbar, `Tooltip nennt den Feiertag (${r.titel.slice(0, 90)})`);
    check(/5 Fehltage eingetragen/.test(r.hinweis) && /Arbeitstage/.test(r.hinweis), 'Fünf Fehltage in einer Feiertagswoche lösen den Hinweis aus');
  } else check(true, 'KW-Raster (kein Termin mit Azubis – übersprungen)');
  check(errors.length === before, 'Feiertage ohne Konsolenfehler');
}

// ── Fehltage-Zeile unter dem Raster läuft bei jeder Eingabe mit ──
console.log('\n══ Fehltage: Summe und Anteil ohne Neuaufbau ══');
{
  const before = errors.length;
  const offen = await page.evaluate(() => !!document.querySelector('.kw-cell') && !!document.getElementById('fehlProzentZeile'));
  if (offen) {
    const lesen = () => page.evaluate(() => {
      const s = KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex];
      const fz = App.fehlzeitenStand(s);
      return { gesamt: +document.getElementById('fehlGesamt').textContent, zeile: document.getElementById('fehlProzentZeile').textContent.trim(), soll: fz.gesamt, sollText: fz.prozentBisher.toFixed(1) + ' %',
        marke: document.getElementById('fehlProzentZeile').dataset.smoke || '' };
    });
    // Marke am Element: bliebe sie nicht stehen, wäre die Seite neu aufgebaut worden
    await page.evaluate(() => { document.getElementById('fehlProzentZeile').dataset.smoke = 'da'; });
    const vor = await lesen();
    const ziel = await page.evaluate(() => {
      const z = [...document.querySelectorAll('.kw-cell:not(.kw-inactive)')].filter(c => c.offsetParent && !c.querySelector('.kw-fehltage') && +c.dataset.at === 5);
      const c = z[Math.min(z.length - 1, 4)]; if (!c) return null;
      c.focus(); KWNav.focusCell(c, { shiftKey: false }); return c.dataset.kw;
    });
    if (ziel) {
      await page.keyboard.press('3'); await page.waitForTimeout(200);
      const nach = await lesen();
      check(nach.gesamt === vor.gesamt + 3 && nach.soll === nach.gesamt, `Taste 3: Gesamt springt sofort von ${vor.gesamt} auf ${nach.gesamt}`);
      check(nach.zeile.startsWith(nach.sollText) || nach.zeile.startsWith('⚠︎ ' + nach.sollText), `Anteil läuft mit (${nach.zeile.slice(0, 48)} …)`);
      check(nach.zeile !== vor.zeile && nach.marke === 'da', 'Zeile hat sich geändert, ohne dass die Seite neu aufgebaut wurde');
      await page.keyboard.press('0'); await page.waitForTimeout(200);
      const zurueck = await lesen();
      check(zurueck.gesamt === vor.gesamt && zurueck.zeile === vor.zeile, 'Taste 0: Gesamt und Anteil gehen sofort zurück');
    } else check(true, 'Fehltage live (keine freie Woche – übersprungen)');
  } else check(true, 'Fehltage live (keine Einzelansicht offen – übersprungen)');
  check(errors.length === before, 'Fehltage live ohne Konsolenfehler');
}

// ── Landesfachklasse Baumschule: feste Schule aus der Regel, Karte in den Einstellungen ──
console.log('\n══ Landesfachklasse: Baumschule an der Edith-Stein-Schule ══');
{
  const before = errors.length;
  const r = await page.evaluate(() => {
    const fr = App.query("SELECT id FROM fachrichtungen WHERE code='033'")[0];
    const jg = App.query('SELECT id, jahr FROM abschlussjahrgaenge ORDER BY jahr')[0];
    const s = App.query('SELECT id FROM schueler WHERE aktiv=1 ORDER BY id LIMIT 1')[0];
    if (!fr || !jg || !s) return null;
    App.run("UPDATE schueler SET fachrichtung_id=?, jahrgang_id=?, landesfachklasse='Offenburg' WHERE id=?", [fr.id, jg.id, s.id]);
    const z = App.query(`SELECT s.*, f.code as fr_code, bs.name as schule FROM schueler s LEFT JOIN fachrichtungen f ON s.fachrichtung_id=f.id
      LEFT JOIN klassen k ON s.klasse_id=k.id LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE s.id=?`, [s.id])[0];
    // Stichtag im letzten Schuljahr vor der Prüfung = 3. Jahr
    const ak = App.getAktuelleSchule(z, (jg.jahr - 1) + '-11-15');
    const stand = App.lfkSchuleFuer('033');
    return { schule: ak.schule, lfk: ak.isLandesfachklasse, fest: !!ak.lfkFest, id: stand && stand.id, text: App.lfkText(z) };
  });
  if (r) {
    check(r.lfk && r.fest && /Edith-Stein/.test(r.schule) && r.id, `Baumschule im 3. Jahr mit IBYKUS-Angabe „Offenburg“ → ${r.schule} (Schule der Stammdaten)`);
    check(/Edith-Stein/.test(r.text) && /Angabe in IBYKUS: Offenburg/.test(r.text), `Anzeige beim Azubi: ${r.text}`);
    await page.evaluate(() => { App.uSet('einst_tab', 'regeln'); App.navigate('einstellungen'); });
    await page.waitForTimeout(400);
    const k = await page.evaluate(() => {
      const feld = document.getElementById('setLfkRegeln'), stand = document.getElementById('lfkRegelnStand');
      return { text: feld ? feld.value : '', zeilen: stand ? stand.querySelectorAll('tbody tr').length : 0, stand: stand ? stand.textContent : '' };
    });
    check(/^033;3;Edith-Stein-Schule Freiburg$/m.test(k.text) && /^034;2$/m.test(k.text), 'Einstellungen → Regeln: Tabelle nennt die Schule in der dritten Spalte');
    check(k.zeilen >= 8 && /Baumschule/.test(k.stand) && /Edith-Stein/.test(k.stand) && !/nicht unter Stammdaten/.test(k.stand) && /wie in IBYKUS beim Azubi angegeben/.test(k.stand),
      `Stand der Regeln: ${k.zeilen} Zeilen, Schule in den Stammdaten gefunden`);
    await page.evaluate(() => { document.getElementById('setLfkRegeln').value = '033;3;Gartenbauschule Nirgendwo\n034;2'; Views.saveLfkRegeln(); });
    await page.waitForTimeout(200);
    const w = await page.evaluate(() => ({ stand: document.getElementById('lfkRegelnStand').textContent, schule: App.lfkSchuleFuer('033').name }));
    check(/nicht unter Stammdaten → Berufsschulen gefunden/.test(w.stand) && w.schule === 'Gartenbauschule Nirgendwo', 'Unbekannte Schule: gespeichert, mit Warnung');
    await page.evaluate(() => { document.getElementById('setLfkRegeln').value = ''; Views.saveLfkRegeln(); });
    await page.waitForTimeout(200);
    const z = await page.evaluate(() => document.getElementById('setLfkRegeln').value);
    check(/^033;3;Edith-Stein-Schule Freiburg$/m.test(z), 'Leere Tabelle gespeichert → Standard des Programms steht wieder da');
  } else check(true, 'Landesfachklasse (Demo ohne Baumschule – übersprungen)');
  check(errors.length === before, 'Landesfachklasse ohne Konsolenfehler');
}

// ── KW 53 (Jahre mit 53 Wochen): eigenes Feld, geteilt mit der KW 52 ──
console.log('\n══ KW 53: geteiltes Feld 52/53 ══');
{
  const before = errors.length;
  const start = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    if (!App.currentUser) App.switchUser(App.query('SELECT name FROM pruefer WHERE aktiv=1 LIMIT 1')[0].name);
    KontrolleHandler.activePruefer = App.currentUser;
    const t = App.query("SELECT id FROM kontrolltermine WHERE status='geplant' ORDER BY id LIMIT 1")[0];
    if (!t) return null;
    App.navigate('kontrolle'); KontrolleHandler.loadTermin(t.id); await warte(700);
    const s = KontrolleHandler.currentSchuelerList[0];
    if (!s) return null;
    App.run("UPDATE schueler SET ausbildungsbeginn='2025-09-01', ausbildungsende='2028-08-31' WHERE id=?", [s.id]);
    App._rasterCache = null;
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = 0; KontrolleHandler.enterSchüler(); await warte(700);
    if (!document.querySelector('.kw-cell[data-aj="2"][data-kw="50"]')?.offsetParent) { try { KontrolleHandler.toggleAJ(2); } catch (e) {} await warte(400); }
    return { terminId: t.id, sid: s.id };
  });
  if (start) {
    const m = await page.evaluate(() => {
      const q = (aj, kw) => document.querySelector(`.kw-cell[data-aj="${aj}"][data-kw="${kw}"]`);
      const r = (el) => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), b: Math.round(b.width), o: Math.round(b.top) }; };
      const z52 = q(2, 52), z53 = q(2, 53), z1 = q(2, 1), z9 = q(2, 9), z51 = q(2, 51), oben = q(2, 39), neben = q(2, 40);
      if (!z52 || !z53) return null;
      return { k51: r(z51), k52: r(z52), k53: r(z53), k1: r(z1), k9: r(z9), oben: r(oben), neben: r(neben), halb: z52.classList.contains('kw-halb') && z53.classList.contains('kw-halb') && !z51.classList.contains('kw-halb'),
        titel: z53.title, ohne: !q(1, 53) && !q(3, 53), zeile: z52.parentElement === z9.parentElement && z53.parentElement === z9.parentElement };
    });
    check(!!m && m.halb && m.ohne, 'Feld KW 53 nur im Schuljahr 2026/27, KW 52 und 53 als halbe Felder');
    if (m) {
      check(m.zeile && m.k52.o === m.k9.o && m.k53.o === m.k9.o, 'Die Zeile bricht nicht um: KW 49 … 9 stehen in einer Reihe');
      check(Math.abs(m.k52.l - m.oben.l) <= 1 && Math.abs(m.k1.l - m.neben.l) <= 1 && Math.abs(m.k1.b - m.k51.b) <= 1, `Spalten bleiben gleich: KW 52 unter KW 39, KW 1 unter KW 40 (${m.k52.l}/${m.oben.l}, ${m.k1.l}/${m.neben.l})`);
      check(Math.abs(m.k52.b - m.k53.b) <= 1 && m.k52.b * 2 <= m.k51.b + 1 && m.k52.b >= 20, `Beide Hälften gleich breit und zusammen so breit wie ein Feld (${m.k52.b} + ${m.k53.b} ≤ ${m.k51.b})`);
      check(/28\.12\.2026/.test(m.titel) && /03\.01\.2027/.test(m.titel) && /Neujahr/.test(m.titel) && /4 Arbeitstage/.test(m.titel), `Tooltip der KW 53: ${m.titel}`);
      // Tastatur: 51 → 52 → 53 → 1, Kürzel in beiden Hälften, die Zeile bleibt heil
      await page.evaluate(() => { const c = document.querySelector('.kw-cell[data-aj="2"][data-kw="51"]'); c.focus(); KWNav.focusCell(c, { shiftKey: false }); });
      const taste = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(150); return page.evaluate(() => document.activeElement?.dataset?.kw || '?'); };
      const weg = [await taste('ArrowRight')]; await taste('a'); await taste('c'); await taste('e');
      weg.push(await taste('ArrowRight')); await taste('f'); await taste('2');
      weg.push(await taste('ArrowUp')); weg.push(await taste('ArrowDown')); weg.push(await taste('ArrowRight')); weg.push(await taste('ArrowRight'));
      await page.waitForTimeout(950);   // die kurze Rückmeldung an der Zelle (0,8 s) ist dann wieder weg
      check(weg.join() === '52,53,39,52,53,1', `Pfeiltasten: 51 → 52 → 53, hoch zur KW 39, runter, weiter über 53 zur KW 1 (${weg.join(' → ')})`);
      const n = await page.evaluate((sid) => {
        const q = (kw) => document.querySelector(`.kw-cell[data-aj="2"][data-kw="${kw}"]`);
        const r = (kw) => Math.round(q(kw).getBoundingClientRect().top);
        const db = App.query('SELECT kalenderwoche kw, maengel_codes c, fehltage f FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=2 AND kalenderwoche IN (52,53) ORDER BY kalenderwoche', [sid]);
        return { reihe: r(52) === r(9) && r(53) === r(9), halb: q(52).classList.contains('kw-halb') && q(53).classList.contains('kw-halb'), t52: q(52).querySelector('.kw-codes')?.textContent, t53: q(53).querySelector('.kw-codes')?.textContent,
          breit: q(52).scrollWidth <= q(52).clientWidth + 1 && q(53).scrollWidth <= q(53).clientWidth + 1, db, bem: document.getElementById('keBemerkung')?.value || '' };
      }, start.sid);
      check(n.db.length === 2 && n.db[0].c === 'A,C,E' && n.db[1].c === 'F,H' && n.db[1].f === 2, `Jede Woche speichert für sich: KW 52 „${n.db[0] && n.db[0].c}“, KW 53 „${n.db[1] && n.db[1].c}“ mit ${n.db[1] && n.db[1].f} Fehltagen`);
      check(n.reihe && n.halb && n.breit, 'Nach den Eingaben: Felder bleiben halb, nichts bricht um, nichts ragt heraus');
      check(n.t52 === 'ACE' && n.t53 === 'FH2', `Kürzel im halben Feld ohne Leerzeichen: „${n.t52}“ und „${n.t53}“`);
      check(/AJ 2: KW 53\)/.test(n.bem) && /AJ 2: KW 52\)/.test(n.bem), 'Automatische Bemerkung nennt KW 52 und KW 53 getrennt');
      // Durchsichtsbogen: lässt sich erzeugen, die KW 53 steht darin
      const pdf = await page.evaluate(async ([tid, sid]) => {
        const r = await PDFExport.bogenBytes(tid, sid);
        let s = ''; for (let i = 0; i < r.bytes.length; i++) s += String.fromCharCode(r.bytes[i]);
        return { n: r.bytes.length, kw53: /\(53\) Tj/.test(s), ace: /\(ACE\) Tj/.test(s), fh: /\(F H2\) Tj/.test(s) };
      }, [start.terminId, start.sid]);
      check(pdf.n > 5000 && pdf.kw53 && pdf.ace && pdf.fh, `Durchsichtsbogen zeigt KW 53 mit ihren Kürzeln (${pdf.n} Bytes, 53: ${pdf.kw53}, ACE: ${pdf.ace}, F H2: ${pdf.fh})`);
    }
  } else check(true, 'KW 53 (kein geplanter Termin in der Demo – übersprungen)');
  check(errors.length === before, 'KW 53 ohne Konsolenfehler');
}

// ── Einzelansicht öffnet oben (vorher blieb der Scrollstand der Übersicht stehen) ──
console.log('\n══ Einzelansicht öffnet oben ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    const mc = document.getElementById('mainContent');
    // Zu kleine Runde (Zufallsdaten der Demo): den Termin mit den meisten Azubis nehmen
    if (KontrolleHandler.currentTerminId && KontrolleHandler.currentSchuelerList.length < 2) {
      const t = App.query('SELECT id FROM kontrolltermine').map(x => ({ id: x.id, n: App.getTerminSchueler(x.id).length })).sort((a, b) => b.n - a.n)[0];
      if (t && t.n > 1) { KontrolleHandler.loadTermin(t.id); await warte(600); }
    }
    if (!KontrolleHandler.currentTerminId || KontrolleHandler.currentSchuelerList.length < 2) return null;
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(400);
    mc.scrollTop = mc.scrollHeight; await warte(400);
    const uebersicht = mc.scrollTop;
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = KontrolleHandler.currentSchuelerList.length - 1; KontrolleHandler.enterSchüler(); await warte(500);
    const geoeffnet = mc.scrollTop, kopf = !document.body.classList.contains('kopf-weg');
    mc.scrollTop = mc.scrollHeight; await warte(400);
    const unten = mc.scrollTop;
    KontrolleHandler.prev(); await warte(500);
    const zurueck = mc.scrollTop;
    mc.scrollTop = Math.min(300, mc.scrollHeight - mc.clientHeight); await warte(400);
    const gesetzt = mc.scrollTop;
    KontrolleHandler.renderSchueler(); await warte(400);
    return { uebersicht, geoeffnet, kopf, unten, zurueck, gesetzt, nachZeichnen: mc.scrollTop };
  });
  if (r) {
    check(r.geoeffnet === 0 && r.kopf, `Aus der gescrollten Übersicht (${r.uebersicht} px) geöffnet: Seite steht oben, Kopfzeile sichtbar`);
    check(r.unten > 0 ? r.zurueck === 0 : true, `„Zurück“/„Weiter“ von unten (${r.unten} px): der nächste Azubi beginnt oben`);
    check(r.nachZeichnen === r.gesetzt, `Neuzeichnen während der Arbeit versetzt die Seite nicht (${r.gesetzt} → ${r.nachZeichnen})`);
  } else check(true, 'Einzelansicht oben (kein Termin geladen – übersprungen)');
  check(errors.length === before, 'Einzelansicht oben ohne Konsolenfehler');
}

// ── Übersicht merkt sich ihre Scrollstelle (Azubi öffnen → zurück) ──
console.log('\n══ Übersicht kehrt an ihre Stelle zurück ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    const mc = document.getElementById('mainContent');
    // Termin mit der längsten Liste laden, damit es etwas zu scrollen gibt
    const t = App.query(`SELECT kt.id, (SELECT COUNT(*) FROM kontrolltermin_klassen kk JOIN schueler s ON s.klasse_id=kk.klasse_id WHERE kk.kontrolltermin_id=kt.id AND s.aktiv=1) n
      FROM kontrolltermine kt WHERE kt.status='geplant' ORDER BY n DESC LIMIT 1`)[0];
    if (!t) return null;
    // Die Demo-Daten sind zufällig: hat kein geplanter Termin eine lange Liste,
    // kommen weitere Azubis als Einzelzuordnung dazu (nur im Speicher der Demo)
    if (t.n < 20) {
      App.query('SELECT id FROM schueler WHERE aktiv=1 ORDER BY id LIMIT 30').forEach(s => App.run('INSERT OR IGNORE INTO kontrolltermin_schueler (kontrolltermin_id, schueler_id) VALUES (?,?)', [t.id, s.id]));
      if (App.invalidateTerminCache) App.invalidateTerminCache();
    }
    KontrolleHandler.activePruefer = App.currentUser;
    KontrolleHandler._viewMode = 'uebersicht';
    KontrolleHandler._geladenerTermin = null;
    App.navigate('kontrolle'); KontrolleHandler.loadTermin(t.id); await warte(800);
    if (KontrolleHandler.currentSchuelerList.length < 4) return { kurz: true, n: KontrolleHandler.currentSchuelerList.length };
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(400);
    const max = mc.scrollHeight - mc.clientHeight;
    if (max < 300) return { kurz: true, max };
    // nicht ganz ans Ende: dort verschiebt die gleitende Kopfzeile das Maximum um ihre Höhe
    const ziel = Math.min(max - 150, 600);
    mc.scrollTop = ziel; await warte(400);
    const start = Math.round(mc.scrollTop);
    // Azubi öffnen (oben), weiterblättern, im Azubi scrollen, über den Knopf zurück
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = 2; KontrolleHandler.enterSchüler(); await warte(500);
    const einzel = Math.round(mc.scrollTop);
    KontrolleHandler.next(); await warte(500);
    mc.scrollTop = 400; await warte(300);
    const knopf = document.querySelector('button[aria-label="Zurück zur Übersicht"], button[title="Zurück zur Übersicht"]');
    knopf.click(); await warte(600);
    const zurueck = Math.round(mc.scrollTop);
    // dasselbe über „Fertig“ (Vorgabe: zurück zur Übersicht)
    KontrolleHandler._viewMode = 'einzeln'; KontrolleHandler.currentIndex = 1; KontrolleHandler.enterSchüler(); await warte(500);
    const modusVorher = KontrolleHandler.weiterModus ? KontrolleHandler.weiterModus() : '';
    if (KontrolleHandler.weiterModusSetzen) KontrolleHandler.weiterModusSetzen('uebersicht');
    KontrolleHandler.fertig(); await warte(900);
    const fertig = Math.round(mc.scrollTop), inUebersicht = KontrolleHandler._viewMode === 'uebersicht';
    if (KontrolleHandler.weiterModusSetzen && modusVorher) KontrolleHandler.weiterModusSetzen(modusVorher);
    // Neuzeichnen in der Übersicht selbst lässt die Stelle stehen
    mc.scrollTop = Math.min(max, 250); await warte(300);
    const gesetzt = Math.round(mc.scrollTop);
    KontrolleHandler.renderUebersicht(); await warte(300);
    return { start, einzel, zurueck, fertig, inUebersicht, gesetzt, nachZeichnen: Math.round(mc.scrollTop) };
  });
  if (r && !r.kurz) {
    check(r.einzel === 0 && Math.abs(r.zurueck - r.start) <= 2, `Übersicht bei ${r.start} px verlassen, Azubi oben geöffnet, zurück: ${r.zurueck} px`);
    check(r.inUebersicht && Math.abs(r.fertig - r.start) <= 2, `Auch über „Fertig“ zurück an dieselbe Stelle (${r.fertig} px)`);
    check(Math.abs(r.nachZeichnen - r.gesetzt) <= 2, `Neuzeichnen der Übersicht versetzt die Liste nicht (${r.gesetzt} → ${r.nachZeichnen})`);
  } else check(false, `Scrollstelle der Übersicht: kein Termin mit langer Liste in der Demo (${JSON.stringify(r)})`);
  check(errors.length === before, 'Scrollstelle der Übersicht ohne Konsolenfehler');
}

// ── Suchfeld der Übersicht: filtern, markieren, mit Enter öffnen ──
console.log('\n══ Suchfeld in der Übersicht der Durchsicht ══');
{
  const before = errors.length;
  const lage = () => page.evaluate(() => ({
    zeilen: [...document.querySelectorAll('.ueb-tabelle tbody tr[data-sid]')].filter(t => t.offsetParent).length,
    stand: (document.getElementById('uebSucheStand') || {}).textContent || '',
    marken: [...document.querySelectorAll('.ueb-tabelle mark.ueb-mark')].filter(m => m.offsetParent).map(m => m.textContent),
    ziel: (document.querySelector('.ueb-tabelle tr.ueb-such-ziel') || { dataset: {} }).dataset.sid || null,
    fokus: document.activeElement ? document.activeElement.id : '',
    wert: (document.getElementById('uebSuche') || {}).value,
  }));
  const vorb = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    if (KontrolleHandler.weiterModusSetzen) KontrolleHandler.weiterModusSetzen('uebersicht');
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(300);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const liste = KontrolleHandler.currentSchuelerList;
    const s = liste[liste.length - 1];
    // Suchwort: Anfang des Nachnamens, klein geschrieben und ohne Umlaute
    const wort = App.suchNorm(s.nachname).slice(0, 4);
    const erwartet = liste.filter(x => App.suchPasst(KontrolleHandler._uebSuchHeu(x), App.suchWoerter(wort))).length;
    return { n: liste.length, id: s.id, wort, voll: App.suchNorm(s.vorname) + ' ' + App.suchNorm(s.nachname), erwartet };
  });
  await page.keyboard.press('/'); await page.waitForTimeout(150);
  const a = await lage();
  check(a.fokus === 'uebSuche' && a.zeilen === vorb.n, `Taste / setzt die Schreibmarke ins Suchfeld (${a.zeilen} Azubis sichtbar)`);
  await page.keyboard.type(vorb.wort, { delay: 20 }); await page.waitForTimeout(250);
  const b = await lage();
  check(b.zeilen === vorb.erwartet && b.zeilen >= 1 && b.zeilen < vorb.n && b.stand.startsWith(`${b.zeilen} von ${vorb.n}`), `„${vorb.wort}“ filtert beim Tippen: ${b.stand}`);
  check(b.marken.length >= 1 && b.marken.every(m => App_suchNorm(m) === vorb.wort || vorb.wort.includes(App_suchNorm(m)) || App_suchNorm(m).includes(vorb.wort.slice(0, 2))) && !!b.ziel, `Treffer gelb markiert (${b.marken.slice(0, 3).join(', ')}), ein Treffer als Enter-Ziel hervorgehoben`);
  await page.keyboard.press('Control+a'); await page.keyboard.type(vorb.voll, { delay: 10 }); await page.waitForTimeout(250);
  const c = await lage();
  check(c.zeilen >= 1 && c.ziel === String(vorb.id) || c.zeilen > 1, `Vor- und Nachname grenzen ein (${c.zeilen} Treffer)`);
  // Abgleich zeichnet neu: Text, Fokus und Schreibmarke bleiben
  const d = await page.evaluate(async () => { App._smartRefresh(); await new Promise(r => setTimeout(r, 200)); const f = document.getElementById('uebSuche'); return { fokus: document.activeElement === f, wert: f.value, caret: f.selectionStart, zeilen: [...document.querySelectorAll('.ueb-tabelle tbody tr[data-sid]')].filter(t => t.offsetParent).length }; });
  check(d.fokus && d.wert === vorb.voll && d.caret === vorb.voll.length && d.zeilen === c.zeilen, 'Neuzeichnen durch den Abgleich: Suchtext, Fokus und Schreibmarke bleiben');
  await page.keyboard.press('Enter'); await page.waitForTimeout(700);
  const e = await page.evaluate(() => ({ modus: KontrolleHandler._viewMode, sid: (KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex] || {}).id, kopf: !!document.querySelector('#kontrolleContent .ke-leiste'), top: Math.round(document.getElementById('mainContent').scrollTop) }));
  check(e.modus === 'einzeln' && e.kopf && String(e.sid) === c.ziel && e.top === 0, 'Enter öffnet den markierten Treffer in der Einzelansicht (oben)');
  await page.evaluate(async () => { KontrolleHandler.fertig(); await new Promise(r => setTimeout(r, 900)); });
  const f = await lage();
  const blick = await page.evaluate((id) => { const tr = document.querySelector(`.ueb-tabelle tr[data-sid="${id}"]`); if (!tr) return null; const r = tr.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, c.ziel);
  check(f.zeilen === vorb.n && f.wert === '' && f.fokus === 'uebSuche', 'Nach „Fertig“: Liste wieder vollständig, Suche leer, Schreibmarke im Suchfeld');
  check(blick === true, 'Die Zeile des eben geprüften Azubis steht im Blick');
  await page.keyboard.type('qqqxyz', { delay: 10 }); await page.waitForTimeout(200);
  const g = await lage();
  check(g.zeilen === 0 && /Kein Treffer/.test(g.stand) && /Azubi hinzufügen/.test(g.stand), `Ohne Treffer: „${g.stand}“`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  const h = await lage();
  check(h.zeilen === vorb.n && h.wert === '' && h.fokus === 'uebSuche', 'Esc leert die Suche, alle Azubis wieder sichtbar');
  // „Alle auswählen“ mit Filter nur die angezeigten
  await page.keyboard.type(vorb.wort, { delay: 10 }); await page.waitForTimeout(200);
  await page.locator('#uebAlle').click(); await page.waitForTimeout(200);
  const i = await page.evaluate(() => { const n = KontrolleHandler._uebAuswahl.size; KontrolleHandler.uebAuswahlLeeren(); KontrolleHandler.uebSucheLeeren(false); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return n; });
  check(i === vorb.erwartet, `Häkchen im Tabellenkopf wählt mit aktiver Suche nur die ${vorb.erwartet} angezeigten`);
  check(errors.length === before, 'Suchfeld der Übersicht ohne Konsolenfehler');
}

// ── Nachholung für Abwesende: Datum, Form und Ort in der E-Mail-Liste der Nachbereitung ──
console.log('\n══ Nachholung: Datum, Form und Ort für die Nachhol-Aufforderungen ══');
{
  const before = errors.length;
  const tid = await page.evaluate(async () => {
    const t = App.query(`SELECT kt.id, COUNT(*) n FROM kontrolltermine kt JOIN kontrollergebnisse ke ON ke.kontrolltermin_id=kt.id JOIN schueler s ON s.id=ke.schueler_id AND COALESCE(s.zustaendiges_amt,'') IN ('', ?) WHERE kt.status='durchgefuehrt' GROUP BY kt.id ORDER BY n DESC LIMIT 1`, [App.EIGENES_AMT])[0];
    if (!t) return null;
    // zwei Azubis abwesend ohne Ergebnis (nur im Speicher der Demo)
    // (eigenes Amt – für Azubis fremder Ämter legt das Tool keinen Nachholtermin an)
    const eigene = App.query('SELECT ke.id, s.zustaendiges_amt FROM kontrollergebnisse ke JOIN schueler s ON s.id=ke.schueler_id WHERE ke.kontrolltermin_id=? ORDER BY ke.id', [t.id]).filter(x => !App.istFremdesAmt(x)).slice(0, 2);
    if (eigene.length < 2) return null;
    eigene.forEach(x => App.run("UPDATE kontrollergebnisse SET anwesend=0, ergebnis='', heft_form='' WHERE id=?", [x.id]));
    App.run("UPDATE kontrolltermine SET nachholung='' WHERE id=?", [t.id]);
    App.navigate('planung'); await new Promise(r => setTimeout(r, 300));
    Workflows.emailBetriebIndividuell(t.id); await new Promise(r => setTimeout(r, 400));
    return t.id;
  });
  const lage = () => page.evaluate(() => ({
    da: !!document.querySelector('#modalContent #nachholOption .nachhol-option'),
    datum: (document.getElementById('nachholDatum') || {}).value,
    formen: [...document.querySelectorAll('#nachholOption .nachhol-form')].filter(c => c.checked).map(c => c.value).join(),
    ort: (document.getElementById('nachholOrt') || {}).value, ortAus: (document.getElementById('nachholOrt') || {}).disabled,
    satz: (document.getElementById('nachholSatz') || {}).textContent || '', stand: (document.querySelector('.nachhol-stand') || {}).textContent || '',
  }));
  if (!tid) check(false, 'Nachholung: kein durchgeführter Termin in der Demo');
  else {
    const a = await lage();
    const standard = await page.evaluate(() => App.wvFrist('nachholung_abwesend'));
    check(a.da && a.datum === standard && a.formen === 'post,persoenlich' && /2 Azubis abwesend/.test(a.stand) && /bis spätestens/.test(a.satz), `Zeile „Nachholung“ in der E-Mail-Liste: Standardfrist, per Post oder persönlich (${a.stand})`);
    await page.locator('#nachholDatum').fill('2027-01-12'); await page.locator('#nachholDatum').dispatchEvent('change'); await page.waitForTimeout(250);
    await page.locator('#nachholOption .nachhol-form[value="post"]').click(); await page.waitForTimeout(250);
    await page.locator('#nachholOrt').fill('10 Uhr, Raum 12'); await page.locator('#nachholOrt').dispatchEvent('change'); await page.waitForTimeout(250);
    const b = await lage();
    check(b.datum === '2027-01-12' && b.formen === 'persoenlich' && b.ort === '10 Uhr, Raum 12' && b.satz.includes('Der Nachholtermin ist am Dienstag, 12.01.2027 (10 Uhr, Raum 12).'), `Datum, „nur persönlich“ und Ort eingetragen: ${b.satz.slice(0, 70)}…`);
    const m = await page.evaluate(() => {
      const d = Workflows._individualData;
      const texte = d.betriebe.map((g, idx) => Workflows._betriebMailInhalt(idx)).filter(Boolean);
      const azubi = []; d.betriebe.forEach((g, idx) => g.azubis.forEach((x, ai) => { const r = Workflows._azubiMailInhalt(idx, ai); if (r && r.typ === 'azubi_nachholung') azubi.push(r.body); }));
      return { inMails: texte.filter(t => /Nachholtermin \(Dienstag, 12\.01\.2027, 10 Uhr, Raum 12\)|Der Nachholtermin ist am Dienstag, 12\.01\.2027/.test(t.body)).length,
        inHtml: texte.filter(t => /12\.01\.2027/.test(t.html || '')).length, azubi: azubi.length, azubiMit: azubi.filter(t => /Der Nachholtermin ist am Dienstag, 12\.01\.2027 \(10 Uhr, Raum 12\)\. Bitte legen Sie/.test(t)).length,
        offen: /\{nachreich_satz\}/.test(texte.map(t => t.body).join('')) };
    });
    check(m.inMails >= 1 && m.inHtml >= 1 && !m.offen && m.azubi === m.azubiMit, `Der Termin steht in den E-Mails an die Betriebe (${m.inMails}) und in den eigenen E-Mails der abwesenden Azubis (${m.azubiMit} von ${m.azubi})`);
    await page.locator('#nachholOption a:has-text("als Nachholtermin anlegen")').click(); await page.waitForTimeout(400);
    const c = await lage();
    const nt = await page.evaluate((id) => { const n = App.nachholterminZu(id); return n ? { datum: n.datum, azubis: App.getTerminSchueler(n.id).length } : null; }, tid);
    check(nt && nt.datum === '2027-01-12' && nt.azubis === 2 && /aus dem angelegten Nachholtermin \(12\.01\.2027\)/.test(c.stand) && /Nachholtermin öffnen/.test(c.stand) && c.ort === '10 Uhr, Raum 12', `„als Nachholtermin anlegen“: Termin am 12.01.2027 mit ${nt && nt.azubis} Azubis, die Zeile verweist darauf`);
    // der Stand gilt je Termin: Dialog schließen und neu öffnen
    const neu = await page.evaluate(async (id) => { App.closeModal(); await new Promise(r => setTimeout(r, 300)); Workflows.emailBetriebIndividuell(id); await new Promise(r => setTimeout(r, 400)); return { datum: document.getElementById('nachholDatum').value, ort: document.getElementById('nachholOrt').value }; }, tid);
    check(neu.datum === '2027-01-12' && neu.ort === '10 Uhr, Raum 12', 'Nach dem erneuten Öffnen stehen Datum und Ort wieder da (am Termin gespeichert)');
    // Art der E-Mails: Häkchen Alle · Mängel · In Ordnung · Nachholung filtern Liste und ZIP
    const zeilen = () => page.evaluate(() => ({ sichtbar: [...document.querySelectorAll('#betriebMailListe > [id^="betriebMail_"]')].filter(z => !z.hidden).length,
      alle: Workflows._individualData.betriebe.length, erwartet: Workflows._individualData.betriebe.filter((g, i) => Workflows._betriebMailInAuswahl(i) || Workflows._azubiMailEmpfaenger().some(x => x.idx === i)).length,
      nachhol: Workflows._individualData.betriebe.filter((g, i) => Workflows._betriebMailArten(i).includes('nachholung')).length,
      haken: [...document.querySelectorAll('#mailArten .mail-art')].filter(c => c.checked).map(c => c.value).join(), alleAn: document.getElementById('mailArtAlle').checked,
      fuss: document.getElementById('betriebMailFuss').textContent, rest: (document.querySelector('.mail-arten-rest') || {}).textContent || '' }));
    const e = await zeilen();
    check(e.sichtbar === e.alle && e.alleAn && e.haken === 'maengel,ok,nachholung' && e.nachhol >= 1, `Vier Häkchen „E-Mails für“, zu Beginn alle an (${e.alle} Betriebe, ${e.nachhol} mit Nachholung)`);
    await page.locator('#mailArtAlle').click(); await page.waitForTimeout(200);
    const f = await zeilen();
    check(f.sichtbar === 0 && f.haken === '' && /Keine E-Mail in der gewählten Art/.test(f.fuss), '„Alle“ abgewählt: Liste leer, keine Knöpfe');
    await page.locator('#mailArten .mail-art[value="nachholung"]').click(); await page.waitForTimeout(200);
    const g = await zeilen();
    check(g.haken === 'nachholung' && g.sichtbar === g.erwartet && g.sichtbar >= 1 && g.sichtbar < g.alle && /ausgeblendet/.test(g.rest), `Nur „Nachholung“: ${g.sichtbar} von ${g.alle} Betrieben in der Liste, Hinweis auf die übrigen`);
    await page.locator('#mailArtAlle').click(); await page.waitForTimeout(200);
    const h = await zeilen();
    check(h.sichtbar === h.alle && h.alleAn, '„Alle“ stellt die ganze Liste wieder her');
    await page.evaluate(async () => { App.closeModal(); await new Promise(r => setTimeout(r, 300)); });
  }
  check(errors.length === before, 'Nachholung und Auswahl der E-Mail-Arten ohne Konsolenfehler');
}

console.log('\n══ Wiedervorlage erledigt: Bogen ohne Wiedervorlage, Bestätigung an den Betrieb ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    const bogenText = (tid, sid) => { const b = PDFExport.bogenBytes(tid, sid); let t = ''; for (let i = 0; i < b.bytes.length; i++) t += String.fromCharCode(b.bytes[i]); return t; };
    const t = App.query("SELECT id FROM kontrolltermine WHERE status='durchgefuehrt' ORDER BY geplant_datum DESC, id DESC LIMIT 1")[0];
    if (!t) return null;
    // ein Azubi des eigenen Amts, dessen Betrieb eine E-Mail-Adresse hat (nur im Speicher der Demo)
    const a = App.query(`SELECT ke.id, ke.schueler_id FROM kontrollergebnisse ke JOIN schueler s ON s.id=ke.schueler_id JOIN betriebe b ON b.id=s.betrieb_id
      WHERE ke.kontrolltermin_id=? AND COALESCE(b.email,'')!='' ORDER BY ke.id`, [t.id]).filter(x => !App.istFremdesAmt(App.query('SELECT * FROM schueler WHERE id=?', [x.schueler_id])[0]))[0];
    if (!a) return null;
    App.run('DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=?', [a.id]);
    App.run("UPDATE kontrollergebnisse SET anwesend=1, ergebnis='berichte_bis_termin_email' WHERE id=?", [a.id]);
    App.run("INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum, status) VALUES (?,?,'berichte_bis_termin_email','2027-01-11','offen')", [a.id, a.schueler_id]);
    const wvId = App.scalar('SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=?', [a.id]);
    const vorher = bogenText(t.id, a.schueler_id);
    App.uSet('wv_mail_nach', '1');
    App.navigate('wiedervorlagen'); await warte(300);
    // die Liste folgt den globalen Filtern – die Zeile zählt nur, wenn sie vorher da war
    const zeileVorher = !!document.querySelector(`#wvTableBody tr[data-id="${wvId}"]`);
    WiedervorlagenHandler.erledigenDirekt(wvId); await warte(250);
    const haken = !!document.querySelector('#modalContent #mWvMail:checked');
    await WiedervorlagenHandler.doErledigen(wvId); await warte(500);
    const nachher = bogenText(t.id, a.schueler_id);
    const fuss = [...document.querySelectorAll('#modalContent button')].map(b => b.textContent.trim());
    const e = Workflows._wvEntwurf();
    const out = {
      vorherWv: /Wiedervorlage bis 11\.01\.2027/.test(vorher), nachherWv: /Wiedervorlage bis/.test(nachher), nachherErledigt: /Erledigt am \d\d\.\d\d\.\d{4}/.test(nachher),
      haken, status: App.scalar('SELECT status FROM wiedervorlagen WHERE id=?', [wvId]),
      dialog: !!document.querySelector('#modalContent .wv-erledigt-hinweis'), typ: (window._pendingEmail || {}).typ,
      text: (document.getElementById('wvMailBody') || {}).textContent || '', betreff: (document.getElementById('wvMailBetreff') || {}).textContent || '',
      knopf: fuss.some(x => /Outlook-Entwurf mit Bogen/.test(x)), schliessen: fuss.includes('Schließen'),
      anhang: e ? e.anhaenge.length : -1, anhangName: e && e.anhaenge[0] ? e.anhaenge[0].name : '', mixed: e ? /multipart\/mixed/.test(e.eml) && /^X-Unsent: 1/.test(e.eml) : false,
      zeile: !zeileVorher || !!document.querySelector(`#wvTableBody tr[data-id="${wvId}"]`),
    };
    App.closeModal(); await warte(300);
    return out;
  });
  if (!r) check(false, 'Kein abgeschlossener Termin mit passendem Azubi in der Demo');
  else {
    check(r.vorherWv, 'Offene Wiedervorlage steht auf dem Bogen („Wiedervorlage bis 11.01.2027“)');
    check(r.haken, 'Dialog „Wiedervorlage erledigen“: „Danach die E-Mail an den Betrieb vorbereiten“ ist angehakt');
    check(r.status === 'erledigt' && r.dialog && r.typ === 'wv_erledigt', 'Nach dem Erledigen öffnet sich die Bestätigung an den Betrieb');
    check(!r.nachherWv && r.nachherErledigt, 'Bogen danach: keine „Wiedervorlage bis …“ mehr, stattdessen „Erledigt am …“');
    check(/Berichtsheft von .+ – (Nachweis erbracht|Nachreichung abgeschlossen)/.test(r.betreff) && !/Wiedervorlage|bis spätestens|11\.01\.2027|\{[a-z_]+\}/.test(r.text), `Text ohne Wiedervorlage und Frist: „${r.betreff}“`);
    check(r.knopf && r.schliessen, 'Hauptknopf „⬇ Outlook-Entwurf mit Bogen“, daneben „Schließen“');
    check(r.anhang === 1 && /^BH-Durchsicht_Erledigt_/.test(r.anhangName) && r.mixed, `Entwurf mit dem aktuellen Bogen im Anhang, Dateiname „…Erledigt…“ statt „Maengel“ (${r.anhangName.slice(0, 30)}…)`);
    check(r.zeile, 'Die erledigte Zeile bleibt in der Liste stehen');
  }
  check(errors.length === before, 'Wiedervorlage erledigen und Bestätigung ohne Konsolenfehler');
}

console.log('\n══ Durchsicht: Bögen und E-Mails nur für die markierten Azubis ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    // ein LAUFENDER Termin (geplant) mit Azubis des eigenen Amts, deren Betrieb eine E-Mail hat
    // (gibt die Demo keinen her, wird ein abgeschlossener im Speicher wieder auf „geplant“ gestellt)
    const termine = App.query("SELECT id, status FROM kontrolltermine WHERE COALESCE(archiviert_am,'')='' ORDER BY CASE status WHEN 'geplant' THEN 0 ELSE 1 END, geplant_datum DESC");
    let tid = null, wahl = [];
    for (const t of termine) {
      const liste = App.getTerminSchueler(t.id).filter(x => !App.istFremdesAmt(x) && x.betrieb_id && App.betriebEmailText(x.betrieb_id));
      if (liste.length >= 3) {
        tid = t.id; wahl = liste.slice(0, 3);
        if (t.status !== 'geplant') { App.run("UPDATE kontrolltermine SET status='geplant', nachbereitet_am='' WHERE id=?", [t.id]); try { App.invalidateTerminCache(); } catch (e) {} }
        break;
      }
    }
    if (!tid) return null;
    App.navigate('kontrolle'); await warte(300);
    KontrolleHandler.loadTermin(tid); await warte(600);
    KontrolleHandler._viewMode = 'uebersicht'; KontrolleHandler.renderUebersicht(); await warte(400);
    const ke = (sid) => App.query('SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, sid])[0];
    // zwei bewertet (in Ordnung, Mängel), der dritte bleibt offen – nur im Speicher der Demo
    App.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung', anwesend=1 WHERE id=?", [ke(wahl[0].id).id]);
    App.run("UPDATE kontrollergebnisse SET ergebnis='post_an_rp', anwesend=1 WHERE id=?", [ke(wahl[1].id).id]);
    App.run("UPDATE kontrollergebnisse SET ergebnis='', anwesend=1, heft_form='' WHERE id=?", [ke(wahl[2].id).id]);
    KontrolleHandler.renderUebersicht(); await warte(300);
    wahl.forEach(x => KontrolleHandler.uebWaehlen(x.id, true)); await warte(200);
    const knoepfe = [...document.querySelectorAll('#uebSammel button')].map(b => b.textContent.trim());
    // Bögen nur der Auswahl: ein PDF mit genau diesen Azubis
    let pdfIds = null; const alt = PlanungHandler.exportTerminPDF;
    PlanungHandler.exportTerminPDF = (t, ids) => { pdfIds = { t, ids: (ids || []).slice() }; };
    KontrolleHandler.uebBoegenAuswahl();
    PlanungHandler.exportTerminPDF = alt;
    document.querySelector('#uebSammel button[onclick="KontrolleHandler.uebMailAuswahl()"]').click(); await warte(500);
    const d = Workflows._individualData;
    const titel = (document.querySelector('#modalOverlay h3, #modalOverlay .modal-title, #modalTitle') || {}).textContent || '';
    const out = {
      knoepfe, pdfIds, tid, wahl: wahl.map(x => x.id), titel,
      hinweis: (document.getElementById('mailAuswahlHinweis') || {}).textContent || '',
      betriebe: d ? d.betriebe.length : -1, azubis: d ? d.betriebe.flatMap(g => g.azubis.map(a => a.id)) : [],
      zeilen: document.querySelectorAll('#betriebMailListe [id^="betriebMailZeile_"], #betriebMailListe .mail-zeile').length,
      vorlagen: d ? d.betriebe.map((g, i) => Workflows._betriebVorlageFuer(i)) : [],
      status: App.scalar('SELECT status FROM kontrolltermine WHERE id=?', [tid]),
    };
    // Entwurf des ersten Betriebs: echte Bögen nur der Auswahl
    const e = d ? Workflows._betriebEntwurf(0) : null;
    out.boegen = e ? e.boegen : -1; out.erwartet = d ? d.betriebe[0].azubis.filter(a => a.ke && a.ke.ergebnis).length : -2;
    out.fehlend = e ? e.fehlend.length : -1; out.namen = e ? e.anhaenge.map(a => a.name.slice(0, 22)) : [];
    out.fremdeNamen = d && e ? App.getTerminSchueler(tid).filter(x => !out.azubis.includes(x.id) && x.betrieb_id === d.betriebe[0].betriebId).some(x => e.m.body.includes(x.nachname + ', ' + x.vorname)) : null;
    Workflows.betriebEntwurfLaden(0); await warte(300);
    out.nachbereitet = App.scalar("SELECT COALESCE(nachbereitet_am,'') FROM kontrolltermine WHERE id=?", [tid]);
    App.closeModal(); await warte(300);
    // Einzelansicht: ⋯-Menü
    KontrolleHandler.enterSchüler(KontrolleHandler.currentSchuelerList.findIndex(x => x.id === wahl[0].id)); await warte(600);
    out.menue = [...document.querySelectorAll('.ke-leiste .aktionen-menue [onclick*="betriebMailFuer"], .ke-leiste [onclick*="betriebMailFuer"]')].map(x => x.textContent.trim());
    KontrolleHandler.betriebMailFuer([wahl[0].id]); await warte(400);
    const d1 = Workflows._individualData;
    out.einzeln = d1 ? { betriebe: d1.betriebe.length, azubis: d1.betriebe.flatMap(g => g.azubis.map(a => a.id)), hinweis: !!document.getElementById('mailAuswahlHinweis') } : null;
    App.closeModal(); await warte(300);
    KontrolleHandler.uebAuswahlLeeren && KontrolleHandler.uebAuswahlLeeren();
    return out;
  });
  if (!r) check(false, 'Kein laufender Termin mit drei passenden Azubis in der Demo');
  else {
    check(r.knoepfe.includes('▤ Bögen (PDF)') && r.knoepfe.includes('✉︎ E-Mail an Betriebe'), 'Sammelleiste: „▤ Bögen (PDF)“ und „✉︎ E-Mail an Betriebe“');
    check(r.pdfIds && r.pdfIds.t === r.tid && r.pdfIds.ids.slice().sort().join() === r.wahl.slice().sort().join(), 'Bögen (PDF) gehen nur für die drei markierten Azubis hinaus');
    check(r.azubis.length === 2 && r.azubis.every(id => r.wahl.slice(0, 2).includes(id)) && /1 ohne Ergebnis ist nicht dabei/.test(r.hinweis), `E-Mail-Liste: die zwei bewerteten Azubis, der offene bleibt draußen (${r.betriebe} Betrieb${r.betriebe === 1 ? '' : 'e'})`);
    check(r.vorlagen.length === r.betriebe && r.vorlagen.every(v => v === 'betrieb_ok' || v === 'betrieb_maengel'), `Ergebnis-Vorlagen im laufenden Termin (${[...new Set(r.vorlagen)].join(', ')})`);
    check(r.boegen === r.erwartet && r.boegen >= 1 && r.fehlend === 0 && r.namen.every(n => /^BH-Durchsicht_/.test(n) || /^Checkliste_/.test(n)) && r.fremdeNamen === false, `Entwurf: ${r.boegen} echte${r.boegen === 1 ? 'r Bogen' : ' Bögen'} nur der Auswahl, kein anderer Azubi des Betriebs im Text`);
    check(r.status === 'geplant' && r.nachbereitet === '', 'Termin bleibt geplant und gilt nicht als nachbereitet');
    check(r.menue.some(t => /E-Mail an den Betrieb \(mit Bogen\)/.test(t)), 'Einzelansicht: ⋯ → „✉︎ E-Mail an den Betrieb (mit Bogen)“');
    check(r.einzeln && r.einzeln.betriebe === 1 && r.einzeln.azubis.join() === String(r.wahl[0]) && r.einzeln.hinweis, 'Aus der Einzelansicht: ein Betrieb, genau dieser Azubi');
  }
  check(errors.length === before, 'Auswahl-E-Mails aus der Durchsicht ohne Konsolenfehler');
}

console.log('\n══ Wiedervorlagen: Namensfilter, Gruppieren, Sammelleiste ══');
{
  const before = errors.length;
  const lage = () => page.evaluate(() => {
    const zeilen = [...document.querySelectorAll('#wvTableBody tr[data-id]')];
    const sicht = zeilen.filter(t => t.offsetParent);
    return {
      alle: zeilen.length, sicht: sicht.length, ids: sicht.map(t => t.dataset.id),
      koepfe: [...document.querySelectorAll('#wvTableBody tr.wv-gruppe')].filter(t => t.offsetParent).map(t => ({ text: t.querySelector('label').textContent.trim(), zahl: parseInt(t.querySelector('.ueb-gruppe-zahl').textContent, 10), key: t.dataset.gruppe })),
      marken: [...document.querySelectorAll('#wvTableBody mark.ueb-mark')].filter(m => m.offsetParent).map(m => m.textContent),
      stand: (document.getElementById('wvSucheStand') || {}).textContent || '', fokus: document.activeElement ? document.activeElement.id : '',
      wert: (document.getElementById('wvSuche') || {}).value, gewaehlt: BulkWV.getSelected().length,
      leiste: (() => { const b = document.getElementById('bulkBarWV'); return b && getComputedStyle(b).display !== 'none' ? [...b.querySelectorAll('button')].map(x => x.textContent.trim()) : null; })(),
      gruppe: (document.getElementById('wvGruppe') || {}).value, sort: (document.getElementById('wvSort') || {}).value,
    };
  });
  const vorb = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    App.uSet('wv_gruppe', 'keine'); App.uSet('wv_sort', 'dringlich'); App.uSet('wv_sort_ab', '0');
    // mindestens vier offene Wiedervorlagen in zwei Betrieben (nur im Speicher der Demo)
    const azubis = App.query(`SELECT s.id, s.nachname, s.vorname, s.ausbildungsstaette FROM schueler s WHERE s.aktiv=1 AND COALESCE(s.ausbildungsstaette,'')!='' ${App.jgWhere('s.jahrgang_id').where} ORDER BY s.ausbildungsstaette, s.nachname LIMIT 60`, App.jgWhere('s.jahrgang_id').params);
    const betriebe = [...new Set(azubis.map(a => a.ausbildungsstaette))].slice(0, 2);
    const wahl = betriebe.flatMap(b => azubis.filter(a => a.ausbildungsstaette === b).slice(0, 2));
    wahl.forEach((a, i) => App.run("INSERT INTO wiedervorlagen (schueler_id, art, frist_datum, status) VALUES (?,'post_an_rp',?,'offen')", [a.id, addDaysStr(10 + i)]));
    App.navigate('wiedervorlagen'); await warte(500);
    const s = wahl[0];
    return { n: wahl.length, betriebe, wort: App.suchNorm(s.nachname).slice(0, 4), nachname: s.nachname,
      erwartet: [...document.querySelectorAll('#wvTableBody tr[data-id]')].filter(t => t.offsetParent && App.suchPasst(WiedervorlagenHandler._suchHeu[t.dataset.id] || '', App.suchWoerter(App.suchNorm(s.nachname).slice(0, 4)))).length };
  });
  const a = await lage();
  check(a.sicht >= vorb.n && a.koepfe.length === 0 && a.gruppe === 'keine' && a.sort === 'dringlich' && a.leiste === null, `Liste mit Leiste: ${a.sicht} Zeilen, keine Gruppen, Sammelleiste noch zu`);
  // „/“ springt ins Suchfeld, Tippen filtert und markiert
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  await page.keyboard.press('/'); await page.waitForTimeout(150);
  const f = await lage();
  await page.keyboard.type(vorb.wort, { delay: 20 }); await page.waitForTimeout(250);
  const b = await lage();
  check(f.fokus === 'wvSuche' && b.sicht === vorb.erwartet && b.sicht >= 1 && b.sicht < a.sicht && b.marken.length >= 1 && new RegExp(`^${b.sicht} von ${a.sicht}$`).test(b.stand), `Taste „/“, „${vorb.wort}“ → ${b.sicht} von ${a.sicht}, Treffer markiert (${b.marken[0]})`);
  // Gruppieren nach Betrieb: Suchfeld und Begriff bleiben
  await page.selectOption('#wvGruppe', 'betrieb'); await page.waitForTimeout(350);
  const c = await lage();
  check(c.gruppe === 'betrieb' && c.wert === vorb.wort && c.sicht === b.sicht && c.koepfe.length >= 1 && c.koepfe.reduce((n, k) => n + k.zahl, 0) === c.sicht, `Gruppiert nach Betrieb: ${c.koepfe.length} Gruppe(n) mit Treffern, der Suchbegriff bleibt`);
  await page.evaluate(() => WiedervorlagenHandler.sucheLeeren()); await page.waitForTimeout(250);
  const d = await lage();
  check(d.sicht === a.sicht && d.koepfe.length >= 2 && d.koepfe.reduce((n, k) => n + k.zahl, 0) === d.sicht && d.marken.length === 0, `Suche geleert: ${d.koepfe.length} Betriebe, Zahlen der Gruppen = ${d.sicht} Zeilen`);
  // Häkchen am Gruppenkopf → Sammelleiste; Sortieren behält die Auswahl
  const erste = d.koepfe[0];
  await page.locator('#wvTableBody tr.wv-gruppe .wv-gruppe-chk').first().click(); await page.waitForTimeout(200);
  const e = await lage();
  check(e.gewaehlt === erste.zahl && e.leiste && ['✓ Als erledigt markieren', '↺ Wieder öffnen', 'Frist ändern', '✉︎ Erinnerung an Betriebe', '⬇ Excel', 'Löschen', 'Auswahl aufheben'].every(t => e.leiste.includes(t)), `Gruppen-Häkchen wählt ${e.gewaehlt} Zeile(n) – Sammelleiste mit allen Aktionen`);
  await page.locator('.wv-tabelle thead .ueb-sort', { hasText: 'Azubi' }).click(); await page.waitForTimeout(350);
  const g = await lage();
  const namen = await page.evaluate(() => { const k = document.querySelector('#wvTableBody tr.wv-gruppe'); const out = []; let n = k.nextElementSibling; while (n && n.dataset.id) { if (n.offsetParent) out.push(n.querySelector('.wv-sn').textContent); n = n.nextElementSibling; } return out; });
  check(g.sort === 'name' && g.gewaehlt === e.gewaehlt && namen.join('|') === [...namen].sort((x, y) => x.localeCompare(y, 'de', { sensitivity: 'base' })).join('|'), 'Klick auf „Azubi“ sortiert in der Gruppe nach Name, die Auswahl bleibt');
  // Frist entfernen für die Auswahl
  const frist = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    const ids = BulkWV.getSelected();
    BulkWV.extendFrist(); await warte(250);
    const knopf = [...document.querySelectorAll('#modalContent button')].find(x => /Frist entfernen/.test(x.textContent));
    knopf.click(); await warte(400);
    return { ids, rest: App.query(`SELECT frist_datum, status FROM wiedervorlagen WHERE id IN (${ids.map(() => '?').join(',')}) AND status!='erledigt'`, ids) };
  });
  check(frist.rest.length >= 1 && frist.rest.every(r => r.frist_datum === '' && r.status === 'offen'), '„Frist ändern → Frist entfernen“ für die Auswahl: ohne Termin, offen');
  await page.evaluate(async () => { App.uSet('wv_gruppe', 'keine'); App.uSet('wv_sort', 'dringlich'); App.uSet('wv_sort_ab', '0'); Views.wiedervorlagen(); await new Promise(r => setTimeout(r, 200)); });
  check(errors.length === before, 'Wiedervorlagen-Liste ohne Konsolenfehler');
}

console.log('\n══ Signatur als HTML: Verweise, Logo, Linien ══');
{
  const before = errors.length;
  const r = await page.evaluate(async () => {
    const warte = (ms) => new Promise(r => setTimeout(r, ms));
    // erfundene Signatur mit allen Auszeichnungen für eine aktive Person (nur im Speicher der Demo)
    const p = App.query('SELECT id, name, signatur FROM pruefer WHERE aktiv=1 ORDER BY id LIMIT 1')[0];
    const sig = 'Mit freundlichen Grüßen\nTest Person\n\n[Logo]\n---\n**Test Person** Ausbildungsberatung\n\nTelefon: 0761 208-0000\nE-Mail: test@example.org\nInternet: [www.example.org](https://www.example.org)\n---\nklein: Datenschutz [auf unserer Internetseite](https://example.org/dse.pdf).';
    App.run('UPDATE pruefer SET signatur=? WHERE id=?', [sig, p.id]);
    const userAlt = App.currentUser; App.switchUser(p.name); await warte(200);
    const t = App.query("SELECT kt.id, COUNT(*) n FROM kontrolltermine kt JOIN kontrollergebnisse ke ON ke.kontrolltermin_id=kt.id WHERE kt.status='durchgefuehrt' GROUP BY kt.id ORDER BY n DESC LIMIT 1")[0];
    App.navigate('planung'); await warte(300);
    Workflows.emailBetriebIndividuell(t.id); await warte(500);
    Workflows.betriebMailOption('signatur', 'ich'); await warte(200);
    const d = Workflows._individualData, idx = d.betriebe.findIndex(g => g.email);
    const e = idx >= 0 ? Workflows._betriebEntwurf(idx) : null;
    const logo = App.signaturLogo();
    if (idx >= 0) { Workflows._betriebMailVorschau(idx); await warte(250); }
    const out = e ? {
      logo: logo ? { b: logo.breite, h: logo.hoehe, kb: Math.round(logo.bytes.length / 1024), png: logo.bytes[0] === 137 && logo.bytes[1] === 80 } : null,
      text: e.m.body, html: e.m.html, related: /multipart\/related; type="multipart\/alternative"/.test(e.eml), cid: /Content-ID: <bhk-logo@rpf>/.test(e.eml),
      inline: /Content-Disposition: inline; filename="rpf-logo\.png"/.test(e.eml), mixed: e.eml.indexOf('multipart/mixed') < e.eml.indexOf('multipart/related'),
      vorschauBild: !!document.querySelector('#betriebMailVorschau_' + idx + ' img[src^="data:image/png"]'),
    } : null;
    App.closeModal(); await warte(300);
    // Prüfer-Dialog: Vorschau läuft beim Tippen mit
    App.navigate('stammdaten'); await warte(300);
    StammdatenTab.editPruefer(p.id); await warte(400);
    const feld = document.getElementById('mPrSignatur'), vor = document.getElementById('mPrSignaturVorschau');
    const dialog = { feld: !!feld, bild: !!(vor && vor.querySelector('img')), links: vor ? vor.querySelectorAll('a').length : 0 };
    if (feld) { feld.value = 'Nur **fett** und [Link](https://example.org)'; feld.dispatchEvent(new Event('input', { bubbles: true })); await warte(150); dialog.nachTippen = vor.innerHTML; }
    App.closeModal(); await warte(300);
    App.run('UPDATE pruefer SET signatur=? WHERE id=?', [p.signatur || '', p.id]);
    if (userAlt) App.switchUser(userAlt);
    return { ...out, dialog, da: !!out };
  });
  if (!r || !r.da) check(false, 'Kein Betrieb mit E-Mail in der Demo');
  else {
    check(r.logo && r.logo.png && r.logo.b === 212 && r.logo.h > 30 && r.logo.h < 80 && r.logo.kb < 120, `Logo aus der App als PNG (${r.logo && r.logo.b}×${r.logo && r.logo.h} px, ${r.logo && r.logo.kb} KB)`);
    check(/Internet: www\.example\.org\n\nDatenschutz auf unserer Internetseite\.\n/.test(r.text) && !/\[Logo\]|\]\(https|\*\*|klein:/.test(r.text), 'Textfassung der E-Mail ohne Auszeichnung');
    check(/<a href="https:\/\/www\.example\.org"/.test(r.html) && /<a href="mailto:test@example\.org"/.test(r.html) && /<a href="tel:\+497612080000"/.test(r.html) && /<strong>Test Person<\/strong>/.test(r.html) && /<img src="cid:bhk-logo@rpf"/.test(r.html), 'HTML-Fassung: Verweise, tel/mailto von selbst, fett, Logo');
    check(r.related && r.cid && r.inline && r.mixed, 'Entwurf: Logo eingebettet (mixed → related → alternative, Content-ID, inline)');
    check(r.vorschauBild, 'Vorschau der Arbeitsliste zeigt das Logo');
    check(r.dialog.feld && r.dialog.bild && r.dialog.links >= 3 && /<strong>fett<\/strong> und <a href="https:\/\/example\.org"/.test(r.dialog.nachTippen || ''), 'Prüfer-Dialog: Vorschau mit Logo und Links, läuft beim Tippen mit');
  }
  check(errors.length === before, 'Signatur ohne Konsolenfehler');
}

if (errors.length) {
  console.log('\n──── Konsolenfehler ────');
  [...new Set(errors)].forEach(e => console.log('  ' + e));
}
console.log(`\n═══ Ergebnis: ${passed} OK, ${failed} Fehler ═══`);
await browser.close();
process.exit(failed ? 1 : 0);
