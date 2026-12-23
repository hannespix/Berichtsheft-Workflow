// KW-Reihenfolge im Ausbildungsjahr (September→August): KW 36 bis KW 35
const KW_ALL = [36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35];
const KW_GRID = [[36,37,38,39,40,41,42,43,44,45,46,47,48],[49,50,51,52,1,2,3,4,5,6,7,8,9],[10,11,12,13,14,15,16,17,18,19,20,21,22],[23,24,25,26,27,28,29,30,31,32,33,34,35]];

const KontrolleHandler = {
  currentTerminId: null,
  currentSchuelerList: [],
  currentIndex: 0,

  startKontrolle(terminId) {
    const sel = document.getElementById('selKontrolltermin');
    if (sel) sel.value = terminId;
    this.loadTermin(terminId);
  },

  // Zentrale Navigation: Kontrolle öffnen und direkt zu einem bestimmten Azubi springen
  // (derselbe Weg wie „Öffnen“ auf der Azubi-Seite: zielAzubiOeffnen stellt auf
  // die Einzelansicht um. Vorher blieb _viewMode auf „uebersicht“ – „In Ordnung“
  // kündigte den Rücksprung an und blieb stehen, ⇧1–6 wirkten nicht, und der
  // nächste Abgleich zeichnete die Übersicht über die laufende Durchsicht.)
  goToKontrolle(terminId, schuelerId) {
    App.closeModal();
    App.navigate('kontrolle');
    setTimeout(() => {
      if (schuelerId) this._zielAzubi = { terminId: Number(terminId), schuelerId: Number(schuelerId) };
      this.startKontrolle(terminId);
      if (!schuelerId) return;
      setTimeout(() => {
        if (!this.zielAzubiOeffnen() && !this._wartetAufPruefer && this.currentTerminId === Number(terminId) && !this.currentSchuelerList.some(s => s.id === Number(schuelerId))) App.toast('Auszubildender nicht im Termin gefunden', 'warning');
      }, 200);
    }, 200);
  },
  // Nach Rückgängig/Wiederholen die Ansicht zeichnen, in der man gerade ist
  _nachUndo() {
    if (App.currentView === 'kontrolle' && this._viewMode === 'uebersicht' && this.currentTerminId && typeof this.renderUebersicht === 'function') this.renderUebersicht();
    else this.renderSchueler();
  },
  // Azubis, die ein Kollege gerade geöffnet hat, aus einer Sammelaktion nehmen
  _ohneGesperrte(ids) {
    const frei = ids.filter(id => !this.isLockedByOther(id));
    const weg = ids.filter(id => !frei.includes(id));
    if (weg.length) {
      const namen = weg.slice(0, 4).map(id => { const s = this.currentSchuelerList.find(x => x.id === id); return `${s ? s.nachname : 'Azubi'} (${this.isLockedByOther(id)})`; }).join(', ');
      App.toast(`${weg.length} ausgelassen – wird gerade bearbeitet: ${namen}${weg.length > 4 ? ' …' : ''}`, 'warning', 7000);
    }
    return frei;
  },

  loadTermin(terminId) {
    if (!terminId) {
      document.getElementById('kontrolleContent').innerHTML = '';
      this.stopLiveSync();
      this.terminWechseln();
      return;
    }
    // Terminwechsel: offene Änderungen des vorigen Termins sofort anhängen
    if (this.currentTerminId && parseInt(terminId) !== this.currentTerminId && App.dbFileHandle && !App.demoMode) App.sofortSpeichern('Terminwechsel').catch(() => {});
    this.currentTerminId = parseInt(terminId);
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!termin) return;
    this._terminZeile();

    // Active prüfer = immer der in der Topbar ausgewählte Benutzer
    this.activePruefer = App.currentUser || '';
    // Ohne Prüfer keine Durchsicht: er unterschreibt den Bogen, steht in
    // der Mängelhistorie und zeigt Kollegen, wo gearbeitet wird
    if (!this.activePruefer) {
      this._wartetAufPruefer = true;
      App.toast('Bitte zuerst oben rechts den Prüfer wählen', 'warning');
      const sel = document.getElementById('topbarUserSelect');
      if (sel) { try { sel.focus(); } catch(e) {} }
      document.getElementById('kontrolleContent').innerHTML = `<div class="card" style="margin-top:16px"><div class="empty-state"><h3>Prüfer wählen</h3>
        <p>Wählen Sie oben rechts Ihren Namen. Der Prüfer wird am Ergebnis festgehalten (Unterschrift im Durchsichtsbogen) und zeigt Kollegen, welchen Azubi Sie gerade bearbeiten.</p></div></div>`;
      return;
    }
    this._wartetAufPruefer = false;
    // Undo-Verlauf gehört zum Termin; Aufteilung und Aufklapp-Zustand ebenso
    if (this._geladenerTermin !== this.currentTerminId) {
      try { UndoManager.clear && UndoManager.clear(); } catch(e) {}
      // Aufteilung aus der DB (gilt auch offline): eigener Bereich wieder herstellen
      const auft = App.terminAufteilung(this.currentTerminId)[this.activePruefer];
      this._bereich = Array.isArray(auft) ? { von: auft[0], bis: auft[1] } : null;
      this._ajZustand = new Map();
      this._uebScroll = null;
      this._uebSuchText = ''; this._uebSuchPos = 0; this._uebSuchSprung = false;
      this._uebAuswahl = new Set();
      this._uebLetzte = null;
      this._geladenerTermin = this.currentTerminId;
    }

    // Load students from ALL linked classes
    this.currentSchuelerList = App.getTerminSchueler(terminId);

    // Also include students from OTHER classes who have a kontrollergebnis for this termin
    // (manually added via "+ Azubi hinzufügen")
    const extraIds = App.query(`SELECT DISTINCT schueler_id FROM kontrollergebnisse WHERE kontrolltermin_id=?`, [terminId]).map(r => r.schueler_id);
    const currentIds = new Set(this.currentSchuelerList.map(s => s.id));
    // Wiederholer mit leerem Bogen bleiben draußen (App.getTerminSchueler)
    const wiederholerWeg = new Set(App.terminWiederholer(terminId).weg.map(s => s.id));
    const missingIds = extraIds.filter(id => !currentIds.has(id) && !wiederholerWeg.has(id));
    if (missingIds.length) {
      const placeholders = missingIds.map(() => '?').join(',');
      const extras = App.query(`SELECT * FROM schueler WHERE id IN (${placeholders}) ORDER BY nachname`, missingIds);
      this.currentSchuelerList.push(...extras);
    }

    if (!this.currentSchuelerList.length) {
      document.getElementById('kontrolleContent').innerHTML = '<div class="card" style="margin-top:16px"><div class="empty-state"><h3>Keine Azubis in diesem Termin</h3><p>Dem Termin sind keine Klassen oder Azubis zugeordnet – im Termin-Dialog (Planung) zuordnen oder Azubis importieren.</p></div></div>';
      return;
    }

    const erster = this._ersterOffenerIndex();
    this.currentIndex = erster >= 0 ? erster : 0;
    this._viewMode = this._viewMode || 'uebersicht';
    this._terminZeile();
    this.renderKontrolleView();
  },

  // ── Terminwahl nach dem Laden auf eine Zeile schrumpfen ──
  // Die Auswahl bleibt im DOM (andere Stellen setzen #selKontrolltermin),
  // „Termin wechseln“ klappt sie wieder auf. Die Folgeaktionen zum Termin
  // (Anfrage, Betriebe, Ämter, PDFs, Druck) hängen als Menü an der Zeile.
  _terminZeile() {
    const kurz = document.getElementById('terminWahlKurz'), voll = document.getElementById('terminWahlVoll');
    if (!kurz || !voll || !this.currentTerminId) return;
    const t = App.query('SELECT * FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
    if (!t) return;
    const abg = t.status === 'durchgefuehrt';
    const liste = this.currentSchuelerList || [];
    const fremde = liste.filter(x => App.istFremdesAmt(x)).length;
    // Eine Zeile: Datum · Ort · Azubis · Prüfer – die Klassen leise darunter
    const ortBs = App.getTerminSchule(t.id);
    const klassen = App.getTerminKlassen(t.id);
    const ort = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
    const d = new Date(t.geplant_datum + 'T12:00:00');
    const wt = isNaN(d) ? '' : d.toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', '');
    const kw = isNaN(d) ? '' : ' (KW ' + App._isoKW(d) + ')';
    const haupt = [`${wt ? wt + ' ' : ''}${formatDate(t.geplant_datum)}${kw}`, t.typ === 'einsendung' ? '✉︎ Einsendung' : '', ort, `${liste.length} Azubi${liste.length === 1 ? '' : 's'}`, t.pruefer || ''].filter(Boolean).join(' · ');
    const frAj = App.formatTerminFrAj(t.id);
    const whWeg = App.terminWiederholer(t.id).weg.length;
    const sub = [frAj && frAj !== '–' ? frAj : '', klassen.map(k => k.klassenbezeichnung).join(' + '), t.bemerkung || '', fremde ? `§ ${fremde} fremde Ämter` : '', whWeg ? `${whWeg} Wiederholer nicht aufgeführt (Heft nicht mehr nötig)` : ''].filter(Boolean).join(' · ');
    kurz.innerHTML = `<div class="termin-zeile">
      <span class="tz-label">Termin</span>
      <span class="tz-text"><strong class="tz-name">${esc(haupt)}</strong>${sub ? `<div class="tz-sub">${esc(sub)}</div>` : ''}</span>
      ${abg ? `<span class="badge-status badge-ok" style="font-size:12px">abgeschlossen ${formatDate(t.durchgefuehrt_datum || t.geplant_datum)}</span>` : ''}
      <span class="tz-nav">
        <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.terminWechseln()" title="Anderen Termin wählen">Termin wechseln</button>
        ${this._menue('Termin', this._terminMenue(t), 'Anwesenheit, Sammelaktionen, Anfrage, Betriebe, Ämter, PDFs und Druck zu diesem Termin')}
      </span>
    </div>`;
    kurz.style.display = ''; voll.style.display = 'none';
    try { document.querySelector('#mainContent .page-header')?.classList.add('kompakt'); } catch(e) {}
  },
  // EIN Menü „Termin ▾“ in der Terminzeile: Anwesenheit und Sammelaktionen der
  // Übersicht, Azubi hinzufügen, Gruppierung, Ausschreiben, dann Anfrage /
  // Ergebnisse, Betriebe, Ämter, PDFs, Druck. Vorher gab es zwei Menüs
  // („Termin ▾“ oben, „Weitere Aktionen ▾“ unter der Tabelle).
  _terminMenue(termin) {
    const terminId = termin.id;
    const liste = this.currentSchuelerList || [];
    const istEinsendung = termin.typ === 'einsendung';
    const keMap = {};
    App.query('SELECT schueler_id, anwesend, ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=?', [terminId]).forEach(k => { keMap[k.schueler_id] = k; });
    const fehlendeHefte = liste.filter(s => { const ke = keMap[s.id]; return ke && ke.anwesend === 0 && !ke.ergebnis && !App.istFremdesAmt(s); }).map(s => s.id);
    const offen = liste.filter(s => { const ke = keMap[s.id]; return !ke || (ke.anwesend !== 0 && !ke.ergebnis); }).length;
    const fremdeCount = liste.filter(s => App.istFremdesAmt(s)).length;
    const zurUebersicht = "KontrolleHandler._viewMode='uebersicht';";
    return [
      { label: '▦ Termin-Seite (Vorbereitung · Nachbereitung · Bögen)', onclick: `TerminSeite.oeffnen(${terminId})`, title: 'Alle Phasen dieses Termins auf einer Seite' },
      { trenner: true },
      { label: istEinsendung ? '✓ Alle Hefte da' : '✓ Alle anwesend', onclick: zurUebersicht + 'KontrolleHandler.quickSetAllAnwesend(true)' },
      { label: istEinsendung ? '✗ Keine Hefte' : '✗ Alle abwesend', onclick: zurUebersicht + 'KontrolleHandler.quickSetAllAnwesend(false)' },
      istEinsendung && fehlendeHefte.length ? { label: `✉︎ Erinnerung: ${fehlendeHefte.length} Heft(e) fehlen`, onclick: `Workflows.emailNachholung(${terminId}, [${fehlendeHefte.join(',')}], App.wvFrist('erinnerung'))`, title: 'Betriebe der noch nicht eingegangenen Berichtshefte erinnern (Vorlage „Nachhol-Aufforderung")' } : null,
      offen ? { label: `✓ ${offen} offene → In Ordnung`, onclick: zurUebersicht + 'KontrolleHandler.markOffeneOK()', title: 'Alle anwesenden Azubis ohne Ergebnis auf „In Ordnung" setzen' } : null,
      { label: '+ Azubi hinzufügen', onclick: 'KontrolleHandler.showAddSchueler()', title: 'Azubi aus anderer Klasse/Schule hinzufügen (z.B. LFK-Gast)' },
      { label: '⇈ Stand dieses Rechners für alle übernehmen (ganzer Termin)', onclick: `Konsole.ausschreibenDialog(${terminId})`, title: 'Zeigen die Rechner verschiedene Stände: den Stand DIESES Rechners für alle Durchsichten dieses Termins als neueste Änderung ins Protokoll schreiben – alle übernehmen ihn' },
      { trenner: true },
      ...this._terminAktionen(termin, fremdeCount),
    ].filter(Boolean);
  },
  // Terminzeile nach einer fremden Termin-Op nachziehen (Abschluss, Status,
  // Nachbereitung durch einen Kollegen) – nur wenn die kurze Zeile sichtbar ist
  _terminZeileAuffrischen() {
    const kurz = document.getElementById('terminWahlKurz');
    if (!kurz || kurz.style.display === 'none' || !this.currentTerminId) return;
    try { App.invalidateTerminCache && App.invalidateTerminCache(); } catch(e) {}
    this._terminZeile();
  },
  terminWechseln() {
    const kurz = document.getElementById('terminWahlKurz'), voll = document.getElementById('terminWahlVoll');
    if (!kurz || !voll) return;
    kurz.style.display = 'none'; voll.style.display = '';
    try { document.querySelector('#mainContent .page-header')?.classList.remove('kompakt'); } catch(e) {}
    const sel = document.getElementById('selKontrolltermin');
    if (sel) {
      // Aktuellen Termin vorwählen, wenn er in der Liste steht
      if (this.currentTerminId && [...sel.options].some(o => o.value === String(this.currentTerminId))) sel.value = String(this.currentTerminId);
      try { sel.focus(); } catch(e) {}
    }
  },
  _terminAktionen(t, fremde) {
    const tid = t.id, abg = t.status === 'durchgefuehrt';
    return [
      { label: abg ? '✉︎ Ergebnisse an die Schule' : '✉︎ Termin bei der Schule anfragen', onclick: `Workflows.emailSchule(${tid})` },
      { label: '▤ Betriebe anschreiben', onclick: `Workflows.seriendruckBetriebe(${tid})` },
      abg ? null : { label: '✉︎ Azubis anschreiben (BCC)', onclick: `Workflows.emailAzubisBCC(${tid})`, title: 'Eine E-Mail an alle Azubis des Termins – alle Empfänger im BCC' },
      fremde ? { label: `§ Fremde Ämter (${fremde})`, onclick: `PlanungHandler.fremdeAemter(${tid})`, title: 'Ergebnisse der Azubis fremder Ämter je Amt weitergeben' } : null,
      { label: '▤ Alle Durchsichtsbögen als PDF', onclick: `PlanungHandler.exportTerminPDF(${tid})` },
      { label: '⎙ Übersichtstabelle drucken', onclick: `KontrolleHandler.printUebersicht(${tid})` },
    ].filter(Boolean);
  },
  // Aufklappmenü – gemeinsamer Helfer im Kern (App.menue), hier nur die Kurzform
  _menue(titel, eintraege, title, klasse) { return App.menue(titel, eintraege, title, klasse); },
  // Kürzel-Leiste (Mängelcodes + Tasten) ein-/ausblenden – Vorgabe: aus
  legendeUmschalten(an) {
    const bar = document.getElementById('kwLegendBar');
    if (!bar) return;
    const zeigen = an == null ? bar.classList.contains('hidden') : !!an;
    bar.classList.toggle('hidden', !zeigen);
    App.uSet('legend_hidden', zeigen ? '0' : '1');
  },
  // Textbaustein aus dem Menü an die Bemerkung anhängen (Index statt Text: kein Anführungszeichen-Problem)
  textbausteinEinfuegen(i) {
    const b = App.getTextbausteine()[i]; const ta = document.getElementById('keBemerkung');
    if (b == null || !ta) return;
    ta.value = ta.value ? (ta.value + '. ' + b) : b;
    this.bemerkungWachsen(ta);
    this.saveField('bemerkung', ta.value);
  },

  // ── Höhe der Ergebnisleiste: Bemerkung wächst mit dem Text, Griff zum
  //    Hochziehen, Höhe je Person gemerkt (`leiste_h`, Pixel; leer = automatisch) ──
  LEISTE_BEM_MIN: 28,          // eine Zeile
  LEISTE_BEM_AUTO_MAX: 112,    // automatisch bis etwa sechs Zeilen
  LEISTE_ANTEIL_MAX: 0.5,      // nie mehr als die halbe Fensterhöhe
  leisteHoehe() {
    const v = parseInt(App.uGet('leiste_h', ''));
    return v > 0 ? v : 0;
  },
  _leisteHoeheMax() {
    const h = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 900;
    return Math.max(this.LEISTE_BEM_MIN, Math.round(h * this.LEISTE_ANTEIL_MAX));
  },
  // Höhe setzen (px) und merken; null/0 = zurück auf automatisch
  leisteHoeheSetzen(px) {
    const v = px ? Math.min(this._leisteHoeheMax(), Math.max(this.LEISTE_BEM_MIN, Math.round(px))) : 0;
    App.uSet('leiste_h', v ? String(v) : '');
    const ta = document.getElementById('keBemerkung');
    if (ta) this.bemerkungWachsen(ta);
    return v;
  },
  // Bemerkungsfeld: fest gemerkte Höhe, sonst so hoch wie der Text (bis zum Automatik-Deckel)
  bemerkungWachsen(ta) {
    if (!ta || !ta.style) return;
    const fest = this.leisteHoehe();
    if (fest) { ta.style.height = Math.min(fest, this._leisteHoeheMax()) + 'px'; ta.style.overflowY = 'auto'; return; }
    ta.style.height = 'auto';
    const inhalt = ta.scrollHeight || 0;
    const h = Math.max(this.LEISTE_BEM_MIN, Math.min(inhalt, this.LEISTE_BEM_AUTO_MAX));
    ta.style.height = h + 'px';
    ta.style.overflowY = inhalt > h ? 'auto' : 'hidden';
  },
  // Griff an der Oberkante der Leiste: Ziehen ändert die Höhe des Bemerkungsfelds,
  // Doppelklick setzt auf automatisch zurück. Nach jedem Neuzeichnen neu verdrahtet.
  _leisteInit() {
    const ta = document.getElementById('keBemerkung');
    if (ta) this.bemerkungWachsen(ta);
    const griff = document.getElementById('keGriff');
    if (!griff || griff._verdrahtet) return;
    griff._verdrahtet = true;
    let startY = 0, startH = 0, aktiv = false;
    griff.addEventListener('pointerdown', (e) => {
      const feld = document.getElementById('keBemerkung'); if (!feld) return;
      aktiv = true; startY = e.clientY; startH = feld.offsetHeight || this.LEISTE_BEM_MIN;
      griff.classList.add('dragging');
      try { griff.setPointerCapture(e.pointerId); } catch(err) {}
      e.preventDefault();
    });
    griff.addEventListener('pointermove', (e) => {
      if (!aktiv) return;
      const feld = document.getElementById('keBemerkung'); if (!feld) return;
      const h = Math.min(this._leisteHoeheMax(), Math.max(this.LEISTE_BEM_MIN, startH + (startY - e.clientY)));
      feld.style.height = h + 'px'; feld.style.overflowY = 'auto';
    });
    const ende = (e) => {
      if (!aktiv) return;
      aktiv = false; griff.classList.remove('dragging');
      const feld = document.getElementById('keBemerkung');
      const h = feld ? feld.offsetHeight : 0;
      // Zurück auf eine Zeile = wieder automatisch
      this.leisteHoeheSetzen(h > this.LEISTE_BEM_MIN + 4 ? h : 0);
    };
    griff.addEventListener('pointerup', ende);
    griff.addEventListener('pointercancel', ende);
    griff.addEventListener('dblclick', () => { this.leisteHoeheSetzen(0); App.toast('Höhe der Ergebnisleiste: automatisch', 'info'); });
    griff.addEventListener('keydown', (e) => {
      const feld = document.getElementById('keBemerkung'); if (!feld) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); this.leisteHoeheSetzen((feld.offsetHeight || this.LEISTE_BEM_MIN) + (e.key === 'ArrowUp' ? 24 : -24)); }
      if (e.key === 'Home' || e.key === 'Escape') { e.preventDefault(); this.leisteHoeheSetzen(0); }
    });
  },
  // Was passiert nach „Fertig“ bzw. nach dem Ergebnis „In Ordnung“?
  // Standard: zurück zur Übersicht – die Hefte liegen am Kontrolltag nicht in
  // Listenreihenfolge, der Prüfer greift das nächste selbst. Alternativ zum
  // nächsten offenen Azubi (frühere Vorgabe) oder in der Ansicht bleiben.
  WEITER_MODI: [['uebersicht', 'zur Übersicht'], ['naechster', 'zum nächsten offenen Azubi'], ['bleiben', 'hier bleiben']],
  weiterModus() {
    const m = App.uGet('weiter_nach', '');
    if (this.WEITER_MODI.some(x => x[0] === m)) return m;
    return App.uGet('auto_next', '1') === '0' ? 'bleiben' : 'uebersicht';
  },
  weiterModusSetzen(m) {
    if (!this.WEITER_MODI.some(x => x[0] === m)) return;
    App.uSet('weiter_nach', m);
    App.toast('Nach „Fertig“ / „In Ordnung“: ' + this.WEITER_MODI.find(x => x[0] === m)[1], 'info');
  },
  // Kompatibilität: Auto-Weiter nach „In Ordnung“ umschalten (nächster ↔ Übersicht)
  autoWeiterUmschalten() {
    this.weiterModusSetzen(this.weiterModus() === 'naechster' ? 'uebersicht' : 'naechster');
  },
  // „Fertig“: sofort schreiben und freigeben, dann je nach Modus weiter
  fertig() {
    const m = this.weiterModus();
    if (m === 'naechster') return this.nextOffen();
    this.saveAndRelease();
    if (m === 'bleiben') { App.toast('Gespeichert und freigegeben', 'success'); return; }
    this._viewMode = 'uebersicht';
    this.renderUebersicht();
  },

  _viewMode: 'uebersicht', // 'uebersicht' or 'einzeln'

  setViewMode(mode) {
    this._viewMode = mode;
    this.renderKontrolleView();
  },

  renderKontrolleView() {
    if (this._viewMode === 'uebersicht') {
      this.renderUebersicht();
    } else {
      this.enterSchüler();
    }
  },

  // ══════════════════════════════════════
  //  ÜBERSICHTSTABELLE
  // ══════════════════════════════════════
  // Pflichtteile für die AP-Zulassung: 1.1 (Ausbildungsplan, Vertragsanlage)
  // und 1.5 (ÜBA-Nachweis, Vertragsanlage) vorhanden, ÜBA-Zahl erreicht – UND
  // 1.1/1.5 nicht als „nicht geführt“, 1.1 nicht als „Unterschrift fehlt“ markiert. Teil 1.4 (Angaben zur Person)
  // ist keine Zulassungsvoraussetzung und zählt nur als Hinweis.
  pflichtteileOK(ke, reqUBA) {
    return ke.p_1_1_ausbildungsplan === 'ja' && ke.p_1_5_bescheinigungen === 'ja'
      && (ke.bescheinigungen_anzahl || 0) >= (reqUBA || 0)
      && ke.p_1_1_gefuehrt !== 'nein' && ke.p_1_5_gefuehrt !== 'nein'
      && ke.p_1_1_unterschrift !== 'nein';
  },
  // Berichtsheft-Voraussetzung nach § 43 Abs. 1 Nr. 2 BBiG für EINEN Azubi:
  // ein Befund mit Klartext-Gründen, den Übersicht, Druckliste, Übersteuerung
  // und Bogen gemeinsam nutzen. Zwischenprüfung, Verzeichnis-Eintrag und
  // Vertragsende (§ 43 Abs. 1 Nr. 1 und 3) prüft die Prüfungsverwaltung.
  zulassungsBefund(s, ke, heute) {
    const gruende = [];
    const fz = App.fehlzeitenStand(s, heute);
    if (fz.warn) gruende.push(`Fehlzeiten ${fz.prozentBisher.toFixed(1)} % der bisherigen Ausbildungszeit (Schwelle ${fz.schwelle} %)`);
    const reqUBA = App.getRequiredUBA(s.fachrichtung_id);
    const pflichtOK = this.pflichtteileOK(ke, reqUBA);
    if (!pflichtOK) {
      const p = [];
      if (ke.p_1_1_ausbildungsplan !== 'ja') p.push('Ausbildungsplan (1.1) fehlt');
      else {
        // Unterpunkte nur, wenn der Plan da ist – sonst sagt „fehlt“ schon alles
        if (ke.p_1_1_gefuehrt === 'nein') p.push('Ausbildungsplan (1.1) nicht geführt');
        if (ke.p_1_1_unterschrift === 'nein') p.push('Ausbildungsplan (1.1): Unterschrift fehlt');
      }
      if (ke.p_1_5_bescheinigungen !== 'ja') p.push('ÜBA-Bescheinigungen (1.5) fehlen');
      else if (ke.p_1_5_gefuehrt === 'nein') p.push('Zusammenstellung (1.5) nicht geführt');
      if ((ke.bescheinigungen_anzahl || 0) < reqUBA) p.push(`ÜBA ${ke.bescheinigungen_anzahl || 0}/${reqUBA}`);
      gruende.push('Pflichtteile: ' + (p.join(', ') || 'unvollständig'));
    }
    const offeneMaengel = App.offeneZulassungsMaengel(s.id, ke);
    if (offeneMaengel) gruende.push(`${offeneMaengel} Woche(n) mit Mängeln an Tagesberichten/Unterschriften (${App.zulassungsCodes(ke).join(' ')})`);
    const wvOffen = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig')", [s.id]) > 0;
    if (wvOffen) gruende.push('Wiedervorlage offen (Nachweis steht aus)');
    const isDone = !!(ke.ergebnis && ke.ergebnis !== '');
    const isOK = ke.ergebnis === 'in_ordnung';
    if (!isDone) gruende.push('Berichtsheft noch nicht bewertet');
    else if (!isOK) gruende.push('Ergebnis der Durchsicht nicht „in Ordnung“');
    // Letztes LEHRJAHR (an der Prüfung verankert), nicht letztes Raster: Ein
    // Oktober-Beginner hat ein Restzeit-Raster nach dem 3. Lehrjahr, ein
    // März-Beginner ein Vorlauf-Raster davor
    const ljInfo = App._lehrjahrInfo(s.id);
    const ljJetzt = App.getLehrjahr(s.id, heute);
    const vorzeitig = s.vorzeitige_zulassung != null ? !!s.vorzeitige_zulassung : !!App.scalar('SELECT vorzeitige_zulassung FROM schueler WHERE id=?', [s.id]);
    const imLetztenAJ = vorzeitig || !ljJetzt || ljJetzt >= ljInfo.letztesLJ;
    return { ok: gruende.length === 0, gruende, fz, fehlWarn: fz.warn, reqUBA, pflichtOK, offeneMaengel, wvOffen, isDone, isOK, imLetztenAJ, vorzeitig };
  },
  // Meldung für die Übersteuerung: welche Voraussetzungen nach § 43 BBiG fehlen
  zulassungsMeldung(befund) {
    return 'Nicht alle Zulassungsvoraussetzungen nach § 43 Abs. 1 Nr. 2 BBiG sind erfüllt:\n' + befund.gruende.map(g => '• ' + g).join('\n');
  },

  // ═══════════════════════════════════════════
  //  ÜBERSICHT: Gruppieren, Sortieren, Klasse, Sammelaktionen
  //  (Wunsch der Sachbearbeitung, Nov. 2026: je nach Berufsschule gibt es bis
  //  zu drei GaLaBau-Klassen, oder Produktionsgärtner mehrerer Fachrichtungen
  //  sitzen in einer Klasse – die Liste soll sich unkompliziert verschieden
  //  gruppieren und in Mengen bearbeiten lassen.)
  //  Die Nummer (#) ist die feste Grundreihenfolge (Name) und gilt für alle
  //  Rechner – daran hängt „Mein Bereich #von–bis“. Gruppierung und Sortierung
  //  sind je Person gemerkt und bestimmen Anzeige, Druckliste und „Weiter“.
  // ═══════════════════════════════════════════
  UEB_GRUPPEN: [['', 'keine'], ['klasse', 'Klasse'], ['fachrichtung', 'Fachrichtung'], ['lehrjahr', 'Lehrjahr'], ['fachklasse', 'Jahrgang · Fachrichtung'], ['betrieb', 'Betrieb'], ['amt', 'Zuständiges Amt'], ['heft', 'Vorlage des Hefts'], ['stand', 'Stand der Durchsicht']],
  UEB_SORT: [['nr', 'Nummer (#)'], ['name', 'Name'], ['klasse', 'Klasse'], ['fachrichtung', 'Fachrichtung'], ['lehrjahr', 'Lehrjahr'], ['betrieb', 'Betrieb'], ['amt', 'Zuständiges Amt'], ['heft', 'Vorlage des Hefts'], ['stand', 'Ergebnis'], ['fehltage', 'Fehltage']],
  UEB_STAND: ['Offen', 'Beanstandet', 'In Ordnung', 'Abwesend'],
  UEB_OHNE: { klasse: 'Ohne Klasse', fachrichtung: 'Ohne Fachrichtung', lehrjahr: 'Ohne Lehrjahr', fachklasse: 'Ohne Zuordnung', betrieb: 'Ohne Betrieb', amt: 'Ohne zuständiges Amt' },
  uebOrdnung() {
    // Vorgabe: keine Gruppe, Reihenfolge der Liste (#) – genau wie bisher
    const gruppe = App.uGet('ueb_gruppe', '') || '', sort = App.uGet('ueb_sort', 'nr') || 'nr';
    return {
      gruppe: this.UEB_GRUPPEN.some(g => g[0] === gruppe) ? gruppe : '',
      sort: this.UEB_SORT.some(x => x[0] === sort) ? sort : 'nr',
      ab: App.uGet('ueb_sort_ab', '0') === '1',
    };
  },
  uebGruppeSetzen(gruppe) { App.uSet('ueb_gruppe', gruppe || ''); this.renderUebersicht(); },
  // Sortierung wählen; derselbe Schlüssel noch einmal (Klick auf den Spaltenkopf) kehrt die Richtung um
  uebSortSetzen(sort, umschalten) {
    const o = this.uebOrdnung();
    if (umschalten && o.sort === sort) App.uSet('ueb_sort_ab', o.ab ? '0' : '1');
    else { App.uSet('ueb_sort', sort); App.uSet('ueb_sort_ab', '0'); }
    this.renderUebersicht();
  },
  uebSortRichtung() { App.uSet('ueb_sort_ab', this.uebOrdnung().ab ? '0' : '1'); this.renderUebersicht(); },
  _uebSortKopf(key, text, o) {
    const aktiv = o.sort === key;
    return `<button type="button" class="ueb-sort${aktiv ? ' aktiv' : ''}" onclick="KontrolleHandler.uebSortSetzen('${key}', true)" title="Nach ${text} sortieren${aktiv ? ' – noch einmal: Richtung umkehren' : ''}" aria-label="Nach ${text} sortieren${aktiv ? (o.ab ? ', absteigend' : ', aufsteigend') : ''}">${text}${aktiv ? (o.ab ? ' ▼' : ' ▲') : ''}</button>`;
  },
  // Nachschlagewerte für Gruppen/Sortierung (einmal je Aufbau)
  _uebKontext(terminId) {
    const fr = {}, klassen = {}, ke = {};
    App.query('SELECT id, bezeichnung, typ FROM fachrichtungen').forEach(f => { fr[f.id] = (f.typ === 'Fachwerker' ? 'FW: ' : '') + f.bezeichnung; });
    App.query('SELECT id, klassenbezeichnung FROM klassen').forEach(k => { klassen[k.id] = k.klassenbezeichnung || ''; });
    App.query("SELECT schueler_id, ergebnis, anwesend, COALESCE(heft_form,'') AS heft_form FROM kontrollergebnisse WHERE kontrolltermin_id=?", [terminId]).forEach(k => { ke[k.schueler_id] = k; });
    const t = App.query('SELECT geplant_datum, durchgefuehrt_datum, typ FROM kontrolltermine WHERE id=?', [terminId])[0] || {};
    return { fr, klassen, ke, datum: t.durchgefuehrt_datum || t.geplant_datum || null, einsendung: t.typ === 'einsendung' };
  },
  // Werte eines Azubis: Klasse (frei), Fachrichtung, Lehrjahr, Stammdaten-Klasse,
  // Betrieb, zuständiges Amt („93 RP Freiburg“), Stand (0 offen · 1 beanstandet ·
  // 2 in Ordnung · 3 abwesend)
  _uebWert(s, i, ke, ctx, fehltage) {
    const anwesend = !ke || ke.anwesend !== 0;
    const ergebnis = ke && ke.ergebnis ? ke.ergebnis : '';
    let lehrjahr = null;
    try { lehrjahr = App.getLehrjahr(s.id, ctx.datum || undefined); } catch(e) {}
    const amtCode = String(s.zustaendiges_amt || '').trim();
    return {
      i, name: `${s.nachname || ''}, ${s.vorname || ''}`,
      klasse: App.schulklasseNormal(s.schulklasse),
      fachrichtung: ctx.fr[s.fachrichtung_id] || '',
      lehrjahr: lehrjahr || null,
      fachklasse: ctx.klassen[s.klasse_id] || '',
      betrieb: String(s.ausbildungsstaette || '').trim(),
      amt: amtCode ? App.amtLabel(amtCode) : '', eigenesAmt: !!amtCode && amtCode === App.EIGENES_AMT,
      standNr: ergebnis ? (ergebnis === 'in_ordnung' ? 2 : 1) : (anwesend ? 0 : 3),
      // Vorlage des Hefts: Papier · digital vorgelegt · wird digital nachgereicht
      heft: App.heftFormLabel(ke && ke.heft_form, true), heftForm: App.heftForm(ke && ke.heft_form),
      fehltage: fehltage == null ? 0 : fehltage,
    };
  },
  // Gruppen in Anzeige-Reihenfolge: [{ key, label, indizes }] – ohne Gruppierung eine Gruppe
  _uebGruppenAus(werte, o, ctx) {
    const text = (a, b) => String(a).localeCompare(String(b), 'de', { numeric: true, sensitivity: 'base' });
    const schluessel = (w, k) => k === 'stand' ? w.standNr : k === 'lehrjahr' ? (w.lehrjahr || 99) : k === 'fehltage' ? w.fehltage : k === 'nr' ? w.i : k === 'name' ? w.name : (w[k] || '');
    const vergleich = (k) => (a, b) => {
      const x = schluessel(a, k), y = schluessel(b, k);
      if (typeof x === 'number' && typeof y === 'number') return x - y;
      // leere Werte immer ans Ende
      if (!x && y) return 1; if (x && !y) return -1;
      return text(x, y);
    };
    const prim = vergleich(o.sort);
    // Gleichstand: Reihenfolge der Liste (#)
    const sortiert = werte.slice().sort((a, b) => (o.ab ? -1 : 1) * prim(a, b) || a.i - b.i);
    if (!o.gruppe) return [{ key: '', label: '', indizes: sortiert.map(w => w.i) }];
    const gruppen = new Map();
    sortiert.forEach(w => {
      const k = schluessel(w, o.gruppe);
      const leer = o.gruppe === 'lehrjahr' ? !w.lehrjahr : (o.gruppe !== 'stand' && !k);
      const key = leer ? '' : String(k);
      if (!gruppen.has(key)) {
        const eigen = o.gruppe === 'amt' && w.eigenesAmt;
        const label = leer ? this.UEB_OHNE[o.gruppe] : o.gruppe === 'stand' ? (k === 3 && ctx && ctx.einsendung ? 'Heft fehlt' : this.UEB_STAND[k]) : o.gruppe === 'lehrjahr' ? `${k}. Lehrjahr` : eigen ? `${k} (eigenes Amt)` : String(k);
        // Zuständiges Amt: das eigene Amt zuerst, dann die fremden nach Nummer
        gruppen.set(key, { key, label, leer, wert: k, rang: eigen ? 0 : 1, indizes: [] });
      }
      gruppen.get(key).indizes.push(w.i);
    });
    return [...gruppen.values()].sort((a, b) => (a.leer - b.leer) || (a.rang - b.rang) || (typeof a.wert === 'number' && typeof b.wert === 'number' ? a.wert - b.wert : text(a.label, b.label)));
  },
  // Gruppen für eine beliebige Azubi-Liste (Druckliste, Navigation)
  _uebGruppen(liste, terminId) {
    liste = liste || this.currentSchuelerList;
    terminId = terminId || this.currentTerminId;
    const o = this.uebOrdnung();
    const ctx = this._uebKontext(terminId);
    const werte = liste.map((s, i) => {
      let fehl = 0;
      if (o.sort === 'fehltage') { try { fehl = App.fehlzeitenStand(s).gesamt; } catch(e) {} }
      return this._uebWert(s, i, ctx.ke[s.id], ctx, fehl);
    });
    return this._uebGruppenAus(werte, o, ctx);
  },
  // Positionen der Azubis (Index in currentSchuelerList) in Anzeige-Reihenfolge
  _reihenfolge() {
    const n = this.currentSchuelerList.length;
    try {
      const folge = this._uebGruppen().flatMap(g => g.indizes);
      if (folge.length === n) return folge;
    } catch(e) {}
    return Array.from({ length: n }, (_, i) => i);
  },
  _nachbarIndex(delta) {
    const folge = this._reihenfolge();
    const p = folge.indexOf(this.currentIndex);
    const q = p + delta;
    return p >= 0 && q >= 0 && q < folge.length ? folge[q] : -1;
  },

  // ── Klasse an der Berufsschule: direkt in der Zeile eintragen ──
  klasseSetzen(sid, wert, el) {
    const w = App.schulklasseNormal(wert);
    App.setSchulklasse([sid], w);
    const s = this.currentSchuelerList.find(x => x.id === sid);
    if (s) s.schulklasse = w;
    if (el) { el.value = w; const td = el.closest('td'); if (td) td.dataset.sort = w; }
    this._uebKlassenListeErgaenzen(w);
    this._uebKlasseGeaendert = true;
  },
  _uebKlassenListeErgaenzen(w) {
    const dl = document.getElementById('uebKlassenListe');
    if (!dl || !w || !dl.querySelectorAll) return;
    if ([...dl.querySelectorAll('option')].some(o => o.value === w)) return;
    const opt = document.createElement('option'); opt.value = w; dl.appendChild(opt);
  },
  // Enter/↓ = nächste Zeile, ↑ = vorige Zeile (zügiges Durchtragen)
  uebKlasseTaste(ev, el) {
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return;
    // Pfeiltasten gehören bei offener Vorschlagsliste dem Browser – nur ohne Vorschläge springen
    ev.preventDefault();
    // dieselbe Bedienung für das Notizfeld (Vorlage des Hefts)
    const notiz = !!(el.classList && el.classList.contains('ueb-notiz'));
    if (el.value !== el.defaultValue) {
      if (notiz) this.heftNotizSetzen(parseInt(el.dataset.sid), el.value, el); else this.klasseSetzen(parseInt(el.dataset.sid), el.value, el);
      el.defaultValue = el.value;
    }
    const alle = [...document.querySelectorAll(notiz ? '.ueb-notiz' : '.ueb-klasse')];
    const ziel = alle[alle.indexOf(el) + (ev.key === 'ArrowUp' ? -1 : 1)];
    if (ziel) { ziel.focus(); ziel.select && ziel.select(); }
  },
  // Hängt die Reihenfolge an der Klasse, wird neu geordnet, sobald das Eintragen endet
  _uebKlasseBlur() {
    setTimeout(() => {
      const a = document.activeElement;
      if (a && a.classList && a.classList.contains('ueb-klasse')) return;
      if (!this._uebKlasseGeaendert) return;
      this._uebKlasseGeaendert = false;
      const o = this.uebOrdnung();
      if ((o.gruppe === 'klasse' || o.sort === 'klasse') && this._viewMode === 'uebersicht') this.renderUebersicht();
    }, 150);
  },

  // ── Vorlage des Berichtshefts (Papier · digital · wird digital nachgereicht) und Notiz ──
  heftFormSetzen(sid, wert) {
    if (!this.currentTerminId) return;
    const w = App.heftForm(wert);
    const n = App.setHeftForm(this.currentTerminId, [sid], w, this.activePruefer || '');
    if (n && w === 'digital_offen') App.toast('Wird digital nachgereicht – beim Abschließen des Termins entsteht dazu eine Wiedervorlage mit Frist', 'info');
    if (this._viewMode === 'uebersicht') this.renderUebersicht();
  },
  heftNotizSetzen(sid, text, el) {
    if (!this.currentTerminId) return;
    const t = App.heftNotizNormal(text);
    App.setHeftNotiz(this.currentTerminId, sid, t);
    if (el) { el.value = t; el.title = t; el.defaultValue = t; }
  },
  uebHeftAuswahl(wert) {
    const ids = this._uebAuswahlIds();
    if (!ids.length || !wert) return;
    const w = App.heftForm(wert === 'papier' ? '' : wert);
    const n = App.setHeftForm(this.currentTerminId, ids, w, this.activePruefer || '');
    App.toast(`Vorlage „${App.heftFormLabel(w, true)}“ für ${ids.length} Azubi${ids.length === 1 ? '' : 's'} eingetragen${n < ids.length ? ` (${ids.length - n} hatten sie schon)` : ''}`, 'success');
    this.renderUebersicht();
  },
  // Ein Ergebnis heißt: das Heft lag vor – „wird digital nachgereicht“ wird zu „digital“
  _heftEingegangen(ke) {
    if (!ke || ke.heft_form !== 'digital_offen') return false;
    App.run("UPDATE kontrollergebnisse SET heft_form='digital' WHERE id=?", [ke.id]);
    return true;
  },

  // ── Auswahl und Sammelaktionen ──
  _uebAuswahl: new Set(),
  _uebLetzte: null,
  _uebAuswahlIds() {
    const vorhanden = new Set(this.currentSchuelerList.map(s => s.id));
    [...this._uebAuswahl].forEach(id => { if (!vorhanden.has(id)) this._uebAuswahl.delete(id); });
    return this.currentSchuelerList.filter(s => this._uebAuswahl.has(s.id)).map(s => s.id);
  },
  // Einzelne Zeile; Umschalt+Klick wählt den Bereich seit dem letzten Klick (in Anzeige-Reihenfolge)
  uebWaehlen(sid, an, ev) {
    const sicht = new Set(this._uebSichtbareIds());
    const folge = (this._uebFolge || this._reihenfolge()).map(i => this.currentSchuelerList[i].id).filter(id => sicht.has(id));
    if (ev && ev.shiftKey && this._uebLetzte != null && folge.includes(this._uebLetzte)) {
      const a = folge.indexOf(this._uebLetzte), b = folge.indexOf(sid);
      folge.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(id => { if (an) this._uebAuswahl.add(id); else this._uebAuswahl.delete(id); });
    } else if (an) this._uebAuswahl.add(sid); else this._uebAuswahl.delete(sid);
    this._uebLetzte = sid;
    this._uebSammelZeigen();
  },
  uebGruppeWaehlen(key, an) {
    const g = this._uebGruppen().find(x => x.key === key);
    if (!g) return;
    const sicht = new Set(this._uebSichtbareIds());
    g.indizes.forEach(i => { const id = this.currentSchuelerList[i].id; if (!sicht.has(id)) return; if (an) this._uebAuswahl.add(id); else this._uebAuswahl.delete(id); });
    this._uebSammelZeigen();
  },
  // Mit aktiver Suche: nur die angezeigten Zeilen (die übrige Auswahl bleibt)
  uebAlleWaehlen(an) {
    if (this._uebSuchWoerter().length) {
      this._uebSichtbareIds().forEach(id => { if (an) this._uebAuswahl.add(id); else this._uebAuswahl.delete(id); });
    } else this._uebAuswahl = new Set(an ? this.currentSchuelerList.map(s => s.id) : []);
    this._uebSammelZeigen();
  },
  uebAuswahlLeeren() { this._uebAuswahl = new Set(); this._uebLetzte = null; this._uebSammelZeigen(); },
  // Häkchen, Zeilenmarkierung und Leiste ohne Neuzeichnen der Tabelle nachführen
  _uebSammelZeigen() {
    const ids = this._uebAuswahlIds();
    const n = ids.length;
    const sichtSet = this._uebSuchWoerter().length ? new Set(this._uebSichtbareIds()) : null;
    if (document.querySelectorAll) {
      document.querySelectorAll('.ueb-chk').forEach(c => {
        const an = this._uebAuswahl.has(parseInt(c.dataset.sid));
        c.checked = an;
        const tr = c.closest && c.closest('tr'); if (tr && tr.classList) tr.classList.toggle('ueb-gewaehlt', an);
      });
      const gruppen = n || document.querySelector('.ueb-gruppe-chk') ? this._uebGruppen() : [];
      document.querySelectorAll('.ueb-gruppe-chk').forEach(c => {
        const g = gruppen.find(x => x.key === c.dataset.gruppe);
        const gIds = g ? g.indizes.map(i => this.currentSchuelerList[i].id).filter(id => !sichtSet || sichtSet.has(id)) : [];
        c.checked = gIds.length > 0 && gIds.every(id => this._uebAuswahl.has(id));
      });
    }
    const alle = document.getElementById('uebAlle');
    if (alle) {
      const basis = sichtSet ? [...sichtSet] : this.currentSchuelerList.map(s => s.id);
      const nSicht = basis.filter(id => this._uebAuswahl.has(id)).length;
      alle.checked = nSicht > 0 && nSicht === basis.length; alle.indeterminate = nSicht > 0 && nSicht < basis.length;
    }
    const leiste = document.getElementById('uebSammel');
    if (!leiste) return;
    if (!n) { leiste.style.display = 'none'; leiste.innerHTML = ''; return; }
    const feld = document.getElementById('uebKlasseSammel');
    const getippt = feld ? feld.value : '';
    const einsendung = !!App.scalar("SELECT 1 FROM kontrolltermine WHERE id=? AND typ='einsendung'", [this.currentTerminId]);
    leiste.style.display = '';
    leiste.innerHTML = `<span class="sl-text"><strong>${n}</strong> Azubi${n === 1 ? '' : 's'} ausgewählt</span>
      <label class="ueb-sl-klasse">Klasse <input type="text" id="uebKlasseSammel" class="form-control" list="uebKlassenListe" maxlength="${App.SCHULKLASSE_MAX}" placeholder="z. B. G2a" autocomplete="off" value="${esc(getippt)}" onkeydown="if(event.key==='Enter'){event.preventDefault();KontrolleHandler.uebKlasseSetzenAuswahl()}" aria-label="Klasse für die ausgewählten Azubis"></label>
      <button class="btn btn-sm btn-primary" onclick="KontrolleHandler.uebKlasseSetzenAuswahl()" title="Klasse für alle ausgewählten Azubis eintragen (leer = Klasse entfernen)">Klasse setzen</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebAnwesendAuswahl(true)">✓ ${einsendung ? 'Heft da' : 'anwesend'}</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebAnwesendAuswahl(false)">✗ ${einsendung ? 'Heft fehlt' : 'abwesend'}</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebOkAuswahl()" title="Ausgewählte anwesende Azubis ohne Ergebnis auf „In Ordnung“ setzen">✓ In Ordnung</button>
      <select id="uebHeftSammel" class="form-control ueb-sl-heft" onchange="KontrolleHandler.uebHeftAuswahl(this.value)" aria-label="Vorlage des Berichtshefts für die ausgewählten Azubis setzen" title="Vorlage des Berichtshefts für alle ausgewählten Azubis eintragen"><option value="">Heft …</option><option value="papier">Papier</option><option value="digital">digital vorgelegt</option><option value="digital_offen">wird digital nachgereicht</option></select>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebTerminZuweisenDialog()" title="Ausgewählte Azubis einem anderen Termin zuweisen – einem bestehenden oder einem neuen (z. B. Nachholtermin, Einzeltermin)">→ Termin zuweisen</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebBoegenAuswahl()" title="Durchsichtsbögen nur der ausgewählten Azubis als PDF">▤ Bögen (PDF)</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebMailAuswahl()" title="E-Mails an die Betriebe der ausgewählten Azubis – Ergebnis und Durchsichtsbogen nur dieser Azubis, als Outlook-Entwurf oder zum Öffnen">✉︎ E-Mail an Betriebe</button>
      <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebExcelAuswahl()" title="Ergebnisliste nur der ausgewählten Azubis als Excel-Datei">⬇ Excel</button>
      <button class="btn btn-sm btn-secondary sl-x" onclick="KontrolleHandler.uebAuswahlLeeren()">Auswahl aufheben</button>`;
  },
  // Durchsichtsbögen (ein PDF) nur für die ausgewählten Azubis
  uebBoegenAuswahl() {
    const ids = this._uebAuswahlIds();
    if (!ids.length || !this.currentTerminId) return;
    if (ids.length === 1) return PDFExport.generateSingle(this.currentTerminId, ids[0]);
    PlanungHandler.exportTerminPDF(this.currentTerminId, ids);
  },
  // E-Mails an die Betriebe nur für die ausgewählten Azubis – dieselbe
  // Arbeitsliste wie in der Nachbereitung, auf die Auswahl beschränkt
  uebMailAuswahl() {
    const ids = this._uebAuswahlIds();
    if (!ids.length || !this.currentTerminId) return;
    this.betriebMailFuer(ids);
  },
  // Einstieg für Übersicht (Auswahl) und Einzelansicht (ein Azubi)
  betriebMailFuer(ids) {
    const liste = (ids || []).map(Number).filter(Boolean);
    if (!liste.length || !this.currentTerminId || typeof Workflows === 'undefined') return;
    Workflows.emailBetriebIndividuell(this.currentTerminId, { nurIds: liste });
  },
  // Ergebnisliste (Excel) nur für die ausgewählten Azubis – der ganze Termin steht im Menü „Termin“
  uebExcelAuswahl() {
    const ids = this._uebAuswahlIds();
    if (!ids.length || !this.currentTerminId) return;
    BerichteHandler.exportTerminExcel(this.currentTerminId, ids);
  },
  uebKlasseSetzenAuswahl() {
    const ids = this._uebAuswahlIds();
    if (!ids.length) return;
    const feld = document.getElementById('uebKlasseSammel');
    const w = App.schulklasseNormal(feld ? feld.value : '');
    const n = App.setSchulklasse(ids, w);
    this.currentSchuelerList.forEach(s => { if (this._uebAuswahl.has(s.id)) s.schulklasse = w; });
    if (feld) feld.value = '';
    App.toast(w ? `Klasse „${w}“ für ${ids.length} Azubi${ids.length === 1 ? '' : 's'} eingetragen${n < ids.length ? ` (${ids.length - n} hatten sie schon)` : ''}` : `Klasse bei ${n} Azubi${n === 1 ? '' : 's'} entfernt`, 'success');
    this.renderUebersicht();
  },
  uebAnwesendAuswahl(anwesend) {
    const ids = this._uebAuswahlIds();
    if (!ids.length) return;
    ids.forEach(sid => App.run(`UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE kontrolltermin_id=? AND schueler_id=?`,
      [anwesend ? 1 : 0, this.activePruefer || '', this.currentTerminId, sid]));
    App.toast(`${ids.length} Azubi${ids.length === 1 ? '' : 's'} als ${anwesend ? 'anwesend' : 'abwesend'} markiert`, 'success');
    this.renderUebersicht();
  },
  // ── Ausgewählte Azubis einem anderen Termin zuweisen (bestehend oder neu) ──
  // Die Azubis kommen als Einzelzuordnung (kontrolltermin_schueler) in den
  // Zieltermin; in DIESEM Termin bleiben sie mit ihren Ergebnissen stehen.
  // Sprung von der Azubi-Seite in die Durchsicht eines Azubis: fehlt noch der
  // Prüfer, bleibt das Ziel gemerkt und wird nach der Prüferwahl geöffnet
  zielAzubiOeffnen() {
    const z = this._zielAzubi;
    if (!z || this._wartetAufPruefer) return false;
    this._zielAzubi = null;
    if (z.terminId !== this.currentTerminId) return false;
    const i = (this.currentSchuelerList || []).findIndex(x => x.id === z.schuelerId);
    if (i < 0) return false;
    this.currentIndex = i; this._viewMode = 'einzeln';
    this.enterSchüler();
    return true;
  },
  _uebZielTermine() { return this._zielTermine(this.currentTerminId); },
  // Geplante, nicht archivierte Termine als Ziel (ohne den Ausgangstermin) – kommende zuerst
  _zielTermine(quelleId) {
    const heute = todayStr();
    const alle = App.query("SELECT * FROM kontrolltermine WHERE status='geplant' AND COALESCE(archiviert_am,'')='' ORDER BY geplant_datum").filter(t => quelleId == null || t.id !== quelleId);
    return [...alle.filter(t => t.geplant_datum >= heute), ...alle.filter(t => t.geplant_datum < heute).reverse()].slice(0, 80);
  },
  uebTerminZuweisenDialog() {
    const ids = this._uebAuswahlIds();
    if (!ids.length) return App.toast('Bitte zuerst Azubis in der Übersicht anhaken', 'info');
    return this.terminZuweisenDialog({ ids, quelleId: this.currentTerminId, nach: 'uebersicht' });
  },
  // Ist der Azubi nur einzeln (nicht über seine Klasse) am Termin und noch ohne
  // Ergebnis? Dann lässt er sich beim Zuweisen aus dem Ausgangstermin herausnehmen.
  _herausnehmbar(terminId, sid) {
    const s = App.query('SELECT klasse_id FROM schueler WHERE id=?', [sid])[0];
    if (!s) return false;
    let ausKlasse = false;
    try { ausKlasse = !!s.klasse_id && App.getTerminKlassenIds(terminId).includes(s.klasse_id); } catch(e) {}
    if (ausKlasse) return false;
    const ke = App.query('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, sid])[0];
    return !(ke && ke.ergebnis);
  },
  // Azubis einem Termin zuweisen – einem bestehenden geplanten oder einem neuen.
  // o = { ids, quelleId?, nach? }: quelleId = Termin, aus dem heraus zugewiesen
  // wird (Übersicht der Durchsicht, Durchsicht eines Azubis); ohne quelleId
  // kommt der Aufruf aus den Stammdaten. nach = 'uebersicht' | 'einzeln' | 'azubi' | 'liste'
  terminZuweisenDialog(o) {
    const ids = [...new Set(((o && o.ids) || []).map(Number).filter(Boolean))];
    if (!ids.length) return App.toast('Bitte zuerst Azubis auswählen', 'info');
    const quelleId = o && o.quelleId != null ? Number(o.quelleId) : null;
    const t = quelleId != null ? App.query('SELECT * FROM kontrolltermine WHERE id=?', [quelleId])[0] : null;
    if (quelleId != null && !t) return App.toast('Termin nicht gefunden', 'error');
    this._uz = { ids, quelleId, nach: (o && o.nach) || '' };
    const azubis = ids.map(id => App.query('SELECT id, nachname, vorname, jahrgang_id, klasse_id FROM schueler WHERE id=?', [id])[0]).filter(Boolean);
    const einer = azubis.length === 1 ? azubis[0] : null;
    const namen = azubis.slice(0, 8).map(s => esc(s.nachname) + ', ' + esc(s.vorname)).join(' · ') + (azubis.length > 8 ? ` · … und ${azubis.length - 8} weitere` : '');
    const ziele = this._zielTermine(quelleId);
    // Bei einem einzelnen Azubi zeigen, wo er schon dabei ist
    const dabei = new Set();
    if (einer) ziele.forEach(z => { try { if (App.getTerminSchueler(z.id).some(x => x.id === einer.id)) dabei.add(z.id); } catch(e) {} });
    const frei = ziele.filter(z => !dabei.has(z.id));
    const bs = t ? App.getTerminSchule(t.id) : null;
    const ortFrei = t ? String(t.ort || '').trim() : '';
    const ohneErg = t ? ids.filter(sid => { const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [t.id, sid])[0]; return ke && !ke.ergebnis && ke.anwesend !== 0; }).length : 0;
    const heraus = t ? ids.filter(sid => this._herausnehmbar(t.id, sid)).length : 0;
    const art = frei.length ? 'bestehend' : 'neu';
    const datumVor = t ? App.wvFrist('nachholung_abwesend') : todayStr();
    const typVor = t ? (t.typ === 'einsendung' ? 'einsendung' : 'schulkontrolle') : 'einsendung';
    const bemVor = t ? `Folgetermin zu ${formatDate(t.geplant_datum)}${bs ? ' – ' + bs.name : ''}`
      : (azubis.length <= 3 ? 'Einzeltermin ' + azubis.map(s => `${s.nachname}, ${s.vorname}`).join('; ') : `Einzeltermin ${azubis.length} Azubis`);
    App.openModal(einer ? `${einer.nachname}, ${einer.vorname} einem Termin zuweisen` : `${ids.length} Azubis einem Termin zuweisen`, `
      ${einer ? '' : `<p style="font-size:13px;margin-bottom:10px">${namen}</p>`}
      ${t ? `<p style="font-size:12px;color:var(--clr-text-light);margin-bottom:10px">Aus dem Termin: ${esc(App.formatTerminLabel(t))}</p>` : ''}
      <div class="seg" role="group" aria-label="Zieltermin" style="margin-bottom:10px">
        <button type="button" class="seg-btn${art === 'bestehend' ? ' active' : ''}" id="uzArt_bestehend" aria-pressed="${art === 'bestehend'}" onclick="KontrolleHandler._uzArt('bestehend')" ${frei.length ? '' : `disabled title="${ziele.length ? 'Der Azubi ist in allen geplanten Terminen schon dabei' : 'Es gibt keinen anderen geplanten Termin'}"`}>Bestehender Termin</button>
        <button type="button" class="seg-btn${art === 'neu' ? ' active' : ''}" id="uzArt_neu" aria-pressed="${art === 'neu'}" onclick="KontrolleHandler._uzArt('neu')">Neuer Termin</button>
      </div>
      <input type="hidden" id="uzArt" value="${art}">
      <div id="uzBestehend" style="${art === 'bestehend' ? '' : 'display:none'}">
        <div class="form-group"><label for="uzZiel">Geplanter Termin</label>
          <select class="form-control" id="uzZiel">${ziele.map(z => `<option value="${z.id}"${dabei.has(z.id) ? ' disabled' : ''}${frei.length && frei[0].id === z.id ? ' selected' : ''}>${esc(App.formatTerminLabel(z))}${dabei.has(z.id) ? ' – schon dabei' : ''}</option>`).join('')}</select>
          <div style="font-size:12px;color:var(--clr-text-light);margin-top:2px">Zur Wahl stehen die geplanten (noch nicht abgeschlossenen) Termine – kommende zuerst.</div>
        </div>
      </div>
      <div id="uzNeu" style="${art === 'neu' ? '' : 'display:none'}">
        <div class="form-row">
          <div class="form-group"><label for="uzDatum">Datum</label><input type="date" class="form-control" id="uzDatum" value="${esc(datumVor)}"></div>
          <div class="form-group"><label for="uzTyp">Art</label>
            <select class="form-control" id="uzTyp">
              <option value="schulkontrolle"${typVor === 'einsendung' ? '' : ' selected'}>Schultermin</option>
              <option value="einsendung"${typVor === 'einsendung' ? ' selected' : ''}>Einsendung / Einzeltermin</option>
            </select>
          </div>
        </div>
        <div class="form-group"><label for="uzOrt">Ort</label>
          <select class="form-control" id="uzOrt" onchange="document.getElementById('uzOrtFrei').style.display = this.value === 'frei' ? '' : 'none'">
            <option value="">– ohne Ort –</option>
            ${App.query('SELECT id,name FROM berufsschulen ORDER BY name').map(b => `<option value="${b.id}"${!ortFrei && bs && bs.id === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}
            <option value="frei"${ortFrei ? ' selected' : ''}>Anderer Ort (eintragen) …</option>
          </select>
          <input class="form-control" id="uzOrtFrei" value="${esc(ortFrei)}" placeholder="z. B. RP Freiburg, Bertoldstraße 43" aria-label="Anderer Ort des Termins" style="margin-top:6px;${ortFrei ? '' : 'display:none'}">
        </div>
        <div class="form-row">
          <div class="form-group"><label for="uzPruefer">Prüfer</label><input type="text" class="form-control" id="uzPruefer" value="${esc((t && t.pruefer) || this.activePruefer || App.currentUser || '')}"></div>
          <div class="form-group"><label for="uzBem">Bemerkung</label><input type="text" class="form-control" id="uzBem" value="${esc(bemVor)}"></div>
        </div>
      </div>
      ${heraus ? `<label style="display:flex;align-items:flex-start;gap:6px;font-size:13px;cursor:pointer;margin:4px 0 8px">
        <input type="checkbox" id="uzHeraus" style="accent-color:var(--clr-forest);margin-top:2px"> <span>${heraus === 1 && einer ? 'Aus dem bisherigen Termin <strong>herausnehmen</strong> (verschieben)' : `<strong>${heraus}</strong> Azubi${heraus === 1 ? '' : 's'} aus dem bisherigen Termin <strong>herausnehmen</strong> (verschieben)`} – möglich, weil einzeln zugeordnet und noch ohne Ergebnis</span>
      </label>` : ''}
      ${ohneErg ? `<label style="display:flex;align-items:flex-start;gap:6px;font-size:13px;cursor:pointer;margin:4px 0 8px">
        <input type="checkbox" id="uzAbwesend" style="accent-color:var(--clr-forest);margin-top:2px"> <span>${ohneErg === 1 ? 'Den <strong>einen</strong> ausgewählten Azubi' : `Die <strong>${ohneErg}</strong> ausgewählten Azubis`} ohne Ergebnis in diesem Termin als abwesend markieren</span>
      </label>` : ''}
      <p style="font-size:12px;color:var(--clr-text-light);margin:0">${t ? 'Die Azubis kommen zusätzlich in den gewählten Termin. In diesem Termin bleiben sie stehen, ihre Ergebnisse hier ändern sich nicht.' : (einer ? 'Der Azubi kommt als Einzelzuordnung in den gewählten Termin – unabhängig von seiner Klasse.' : 'Die Azubis kommen als Einzelzuordnung in den gewählten Termin – unabhängig von ihrer Klasse.')}</p>
    `, '<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button> <button class="btn btn-primary" onclick="KontrolleHandler.terminZuweisen()">Zuweisen</button>');
  },
  _uzArt(art) {
    const feld = document.getElementById('uzArt'); if (feld) feld.value = art;
    ['bestehend', 'neu'].forEach(a => {
      const teil = document.getElementById(a === 'neu' ? 'uzNeu' : 'uzBestehend'); if (teil) teil.style.display = a === art ? '' : 'none';
      const knopf = document.getElementById('uzArt_' + a); if (knopf) { knopf.classList.toggle('active', a === art); knopf.setAttribute('aria-pressed', String(a === art)); }
    });
  },
  // Azubis als Einzelzuordnung in einen Termin legen → { neu, schon }
  _azubisZuTermin(ids, zielId) {
    const drin = new Set(App.getTerminSchueler(zielId).map(s => s.id));
    let neu = 0, schon = 0;
    ids.forEach(sid => {
      if (drin.has(sid)) { schon++; return; }
      App.run('INSERT OR IGNORE INTO kontrolltermin_schueler (kontrolltermin_id, schueler_id) VALUES (?,?)', [zielId, sid]);
      neu++;
    });
    return { neu, schon };
  },
  // Aus der Übersicht: die angehakten Azubis des geladenen Termins.
  // params (optional, für Tests): { art, zielId, datum, typ, ortId, ortFrei, pruefer, bemerkung, abwesend, heraus }
  uebTerminZuweisen(params) {
    const ids = this._uebAuswahlIds();
    if (!ids.length) return null;
    return this.terminZuweisen(params, { ids, quelleId: this.currentTerminId, nach: 'uebersicht' });
  },
  // Führt die Zuweisung aus dem Dialog aus. kontext (optional, sonst der des Dialogs): { ids, quelleId, nach }
  terminZuweisen(params, kontext) {
    const k = kontext || this._uz;
    if (!k || !(k.ids || []).length) return null;
    const ids = [...new Set(k.ids.map(Number).filter(Boolean))];
    const quelle = k.quelleId != null ? Number(k.quelleId) : null;
    const t = quelle != null ? App.query('SELECT * FROM kontrolltermine WHERE id=?', [quelle])[0] : null;
    if (quelle != null && !t) { App.toast('Termin nicht gefunden', 'error'); return null; }
    const wert = (id) => { const el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    const p = params || (() => {
      const ort = wert('uzOrt');
      return { art: wert('uzArt') || 'bestehend', zielId: parseInt(wert('uzZiel')) || 0, datum: wert('uzDatum'), typ: wert('uzTyp'),
        ortId: ort && ort !== 'frei' ? parseInt(ort) : null, ortFrei: ort === 'frei' ? wert('uzOrtFrei') : '',
        pruefer: wert('uzPruefer'), bemerkung: wert('uzBem'), abwesend: !!document.getElementById('uzAbwesend')?.checked, heraus: !!document.getElementById('uzHeraus')?.checked };
    })();
    let zielId = 0, angelegt = false;
    if (p.art === 'neu') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.datum || '')) { App.toast('Bitte ein Datum für den neuen Termin angeben', 'warning'); return null; }
      const typ = p.typ === 'einsendung' ? 'einsendung' : 'schulkontrolle';
      // Jahrgang: der gemeinsame der Auswahl, sonst der des Ausgangstermins
      const jgs = [...new Set(ids.map(id => (App.query('SELECT jahrgang_id FROM schueler WHERE id=?', [id])[0] || {}).jahrgang_id).filter(Boolean))];
      const jg = jgs.length === 1 ? jgs[0] : ((t && t.jahrgang_id) || null);
      App.run('INSERT INTO kontrolltermine (klasse_id, jahrgang_id, berufsschule_id, ort, geplant_datum, pruefer, bemerkung, typ, status) VALUES (?,?,?,?,?,?,?,?,?)',
        [null, jg, p.ortFrei ? null : (p.ortId || null), p.ortFrei || '', p.datum, p.pruefer || '', p.bemerkung || '', typ, 'geplant']);
      zielId = App.scalar('SELECT id FROM kontrolltermine WHERE rowid=last_insert_rowid()');
      if (!zielId) { App.toast('Termin konnte nicht angelegt werden', 'error'); return null; }
      angelegt = true;
    } else {
      zielId = Number(p.zielId) || 0;
      const z = zielId && App.query('SELECT id, status FROM kontrolltermine WHERE id=?', [zielId])[0];
      if (!z || zielId === quelle) { App.toast('Bitte einen anderen Termin wählen', 'warning'); return null; }
      if (z.status !== 'geplant') { App.toast('Der gewählte Termin ist nicht mehr geplant (abgeschlossen oder abgesagt)', 'warning'); return null; }
    }
    const r = this._azubisZuTermin(ids, zielId);
    let abwesend = 0, heraus = 0;
    if (t) ids.forEach(sid => {
      // Verschieben: nur einzeln zugeordnete Azubis ohne Ergebnis verlassen den Ausgangstermin
      if (p.heraus && this._herausnehmbar(quelle, sid)) { App.deleteKontrollergebnisKaskade(quelle, sid); heraus++; return; }
      if (!p.abwesend) return;
      const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [quelle, sid])[0];
      if (!ke || ke.ergebnis || ke.anwesend === 0) return;
      App.run(`UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE kontrolltermin_id=? AND schueler_id=?`, [0, this.activePruefer || App.currentUser || '', quelle, sid]);
      abwesend++;
    });
    App.invalidateTerminCache();
    if (k.nach === 'uebersicht') this._uebAuswahl.clear();
    const ziel = App.query('SELECT * FROM kontrolltermine WHERE id=?', [zielId])[0];
    const text = `${r.neu} Azubi${r.neu === 1 ? '' : 's'} ${angelegt ? 'dem neuen Termin' : 'dem Termin'} am ${formatDate(ziel.geplant_datum)} zugewiesen${r.schon ? ` · ${r.schon} ${r.schon === 1 ? 'war' : 'waren'} dort schon zugeordnet` : ''}${heraus ? ` · ${heraus} aus dem bisherigen Termin herausgenommen` : ''}${abwesend ? ` · ${abwesend} hier als abwesend markiert` : ''}`;
    if (!params) {
      // Ansicht darunter auffrischen: wurde jemand herausgenommen, die Liste des geladenen Termins neu holen
      try {
        if (k.nach === 'uebersicht' || k.nach === 'einzeln') {
          if (heraus && this.currentTerminId === quelle) { this._viewMode = 'uebersicht'; this.loadTermin(quelle); }
          else if (k.nach === 'uebersicht') this.renderUebersicht();
        } else if (k.nach === 'azubi' && typeof AzubiSeite !== 'undefined' && AzubiSeite.istOffen()) AzubiSeite.render();
      } catch(e) { console.warn('[Termin zuweisen] Auffrischen:', e); }
      const einer = ids.length === 1 ? ids[0] : null;
      App.openModal(angelegt ? 'Neuer Termin angelegt' : (ids.length === 1 ? 'Azubi zugewiesen' : 'Azubis zugewiesen'), `<p style="font-size:13px">${esc(text)}.</p><p style="font-size:13px;color:var(--clr-text-light)">${esc(App.formatTerminLabel(ziel))}</p>`,
        `<button class="btn btn-secondary" onclick="App.closeModal()">Hier bleiben</button> ${typeof TerminSeite !== 'undefined' ? `<button class="btn ${einer ? 'btn-secondary' : 'btn-primary'}" onclick="App.closeModal();TerminSeite.oeffnen(${zielId})">Termin öffnen</button>` : ''}`
        + (einer && typeof AzubiSeite !== 'undefined' ? ` <button class="btn btn-primary" onclick="App.closeModal();AzubiSeite.kontrolleOeffnen(${zielId}, ${einer})" title="Die Durchsicht dieses Azubis im neuen Termin öffnen">▸ Durchsicht öffnen</button>` : ''));
    }
    return { zielId, angelegt, neu: r.neu, schon: r.schon, abwesend, heraus, text };
  },
  async uebOkAuswahl() {
    if (!this._pruefeAbgeschlossen(() => this.uebOkAuswahl())) return;
    const tid = this.currentTerminId;
    let ids = this._uebAuswahlIds().filter(sid => {
      const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, sid])[0];
      return ke && (!ke.ergebnis || ke.ergebnis === '') && ke.anwesend !== 0;
    });
    const gewaehlt = ids.length;
    ids = this._ohneGesperrte(ids);
    if (gewaehlt && !ids.length) return;
    if (!ids.length) return App.toast('In der Auswahl ist kein anwesender Azubi ohne Ergebnis', 'info');
    if (!(await App.confirm(`${ids.length} ausgewählte Azubi${ids.length === 1 ? '' : 's'} ohne Ergebnis als „In Ordnung" markieren?\n\nDabei werden je Azubi die Pflichtteile auf „ja" gesetzt, alle Kalenderwochen bis zur Vorwoche des Kontrolltags als geprüft markiert und offene Wiedervorlagen erledigt. Mängel bitte in der Einzelansicht erfassen.`, { titel: 'Auswahl: In Ordnung', ok: 'Als In Ordnung markieren' }))) return;
    const r = this._markOK(ids);
    App.toast(`${r.count} Azubi${r.count === 1 ? '' : 's'} als „In Ordnung" markiert${r.wv ? ` · ${r.wv} Wiedervorlage(n) erledigt` : ''}`, 'success', 8000, this.RUECKGAENGIG);
    this.renderUebersicht();
  },

  // Stammdaten der geladenen Azubi-Liste aus der Datenbank nachziehen.
  // currentSchuelerList entsteht einmal in loadTermin; ein Kollege, der die
  // Klasse (schulklasse), den Betrieb oder den Namen ändert, schreibt über das
  // Protokoll in die Datenbank, aber nicht in diese Liste. Die Objekte bleiben
  // dieselben (Reihenfolge, Nummern, Positionen der Kollegen hängen daran),
  // nur ihre Felder werden überschrieben. Rückgabe: Zahl geänderter Felder.
  _stammdatenAuffrischen(liste) {
    liste = liste || this.currentSchuelerList;
    if (!liste || !liste.length) return 0;
    const ids = liste.map(s => s && s.id).filter(id => id != null);
    const frisch = {};
    try {
      for (let i = 0; i < ids.length; i += 400) {
        const teil = ids.slice(i, i + 400);
        App.query(`SELECT * FROM schueler WHERE id IN (${teil.map(() => '?').join(',')})`, teil).forEach(r => { frisch[r.id] = r; });
      }
    } catch(e) { return 0; }
    let n = 0;
    liste.forEach(s => {
      const r = s && frisch[s.id];
      if (!r) return;
      Object.keys(r).forEach(k => { if (s[k] !== r[k]) { s[k] = r[k]; n++; } });
    });
    return n;
  },

  renderUebersicht() {
    App._filterbalkenAnpassen('kontrolle', false);
    // Kommt der Aufruf aus der Einzelansicht (Fertig, Übersicht-Knopf)? Dann
    // kehrt die Liste an die Stelle zurück, an der sie verlassen wurde.
    const ausEinzel = !!document.querySelector('#kontrolleContent .ke-leiste');
    // Clean up our position when leaving Einzelansicht
    this.stopLiveSync();
    const terminId = this.currentTerminId;
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    const klassen = App.getTerminKlassen(terminId);
    const klassenStr = klassen.map(k => k.klassenbezeichnung).join(' + ');
    const ortBs = App.getTerminSchule(terminId);
    const schuleName = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
    // Stammdaten (Klasse, Name, Betrieb …) frisch aus der Datenbank – die Liste
    // wurde beim Öffnen des Termins gelesen, Änderungen eines Kollegen kamen
    // sonst nie in der Anzeige an
    this._stammdatenAuffrischen();
    const schueler = this.currentSchuelerList;

    // Fachrichtung-Lookup
    const frLookup = {};
    App.query('SELECT id, bezeichnung, typ FROM fachrichtungen').forEach(f => {
      frLookup[f.id] = (f.typ === 'Fachwerker' ? 'FW: ' : '') + f.bezeichnung;
    });

    // Preload all KE data for this termin
    const alleKE = {};
    App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=?', [terminId]).forEach(ke => { alleKE[ke.schueler_id] = ke; });

    if (!termin) {
      // Ein Kollege hat den Termin gelöscht: nichts neu anlegen (die Zeilen
      // hoben sonst die Löschmarken auf), keinen Fehler in den Abgleich werfen
      const c0 = document.getElementById('kontrolleContent');
      if (c0) c0.innerHTML = '<div class="card" style="border-left:4px solid var(--clr-red)"><strong>Dieser Termin wurde inzwischen gelöscht.</strong><div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Bitte oben einen anderen Termin wählen.</div></div>';
      this.stopLiveSync();
      this.currentTerminId = null;
      return;
    }
    // Count stats
    const linkedKlassenIds = new Set(App.getTerminKlassenIds(terminId));
    let anwCount = 0, doneCount = 0, okCount = 0, mangelCount = 0, paCount = 0, zulCount = 0, autoZulCount = 0, digitalCount = 0, digitalOffenCount = 0;
    // Hersendung (Einsendung): „Anwesend" = Berichtsheft eingegangen; fehlende Hefte → Erinnerung an die Betriebe
    const istEinsendung = termin && termin.typ === 'einsendung';
    const fehlendeHefte = schueler.filter(s => { const ke = alleKE[s.id]; return ke && ke.anwesend === 0 && !ke.ergebnis && !App.istFremdesAmt(s); }).map(s => s.id);
    const ordnung = this.uebOrdnung();
    const uebCtx = this._uebKontext(terminId);
    // Einzeln zugeordnete Wiederholer (Heft nicht mehr nötig) kennzeichnen
    const wiederholerDrin = new Set(App.terminWiederholer(terminId).drin.map(s => s.id));
    const werte = [];
    const gewaehlt = this._uebAuswahl || (this._uebAuswahl = new Set());
    const suchExtra = this._uebSuchExtra = {};
    // Suchfeld: Fokus und Schreibmarke über das Neuzeichnen retten
    const suchAlt = document.getElementById('uebSuche');
    const suchFokus = suchAlt && document.activeElement === suchAlt ? { von: suchAlt.selectionStart, bis: suchAlt.selectionEnd } : null;
    const rows = schueler.map((s, i) => {
      const frName = frLookup[s.fachrichtung_id] || '–';
      const isExtraSchueler = !linkedKlassenIds.has(s.klasse_id);
      let ke = alleKE[s.id];
      if (!ke) {
        // Create KE with carried-forward data from last completed Kontrolle
        const prevKE = App.query(`SELECT ke.*
          FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
          WHERE ke.schueler_id=? AND ke.kontrolltermin_id != ? AND ke.ergebnis != ''
          ORDER BY kt.geplant_datum DESC LIMIT 1`, [s.id, terminId]);
        const prev = prevKE.length ? prevKE[0] : {};
        App.run(`INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,geprueft_kws,fehltage_gesamt,fehltage_pauschal,durchsicht_nr,
          p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,bescheinigungen_anzahl,
          f_1_2_vertragliche_regelungen,f_1_6_ausbildungsbetrieb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [terminId, s.id,
           prev.geprueft_kws || '{}',
           prev.fehltage_gesamt || 0, prev.fehltage_pauschal || 0,
           (prev.durchsicht_nr || 0) + 1,
           prev.p_1_1_ausbildungsplan || '',
           prev.p_1_4_auszubildende || '',
           prev.p_1_5_bescheinigungen || '',
           prev.bescheinigungen_anzahl || 0,
           prev.f_1_2_vertragliche_regelungen || '',
           prev.f_1_6_ausbildungsbetrieb || '']);
        // Wer sein Heft zuletzt digital vorgelegt hat, steht gleich auf „digital“
        // (eigene Anweisung: ältere Programmstände überspringen nur sie)
        if (prev.heft_form === 'digital' || prev.heft_form === 'digital_offen') {
          App.run("UPDATE kontrollergebnisse SET heft_form='digital' WHERE kontrolltermin_id=? AND schueler_id=? AND COALESCE(heft_form,'')=''", [terminId, s.id]);
        }
        ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, s.id])[0];
      }
      const heft = App.heftForm(ke.heft_form);
      if (heft === 'digital') digitalCount++;
      if (heft === 'digital_offen' && !(ke.ergebnis && ke.ergebnis !== '')) digitalOffenCount++;
      const isAnw = ke.anwesend !== 0;
      const isDone = ke.ergebnis && ke.ergebnis !== '';
      const isOK = ke.ergebnis === 'in_ordnung';
      if (isAnw) anwCount++;
      if (isDone) doneCount++;
      if (isOK) okCount++;
      if (isDone && !isOK) mangelCount++;
      if (ke.pruefungsausschuss === 1) paCount++;
      if (ke.zulassung_ap === 1) zulCount++;

      // Berichtsheft-Voraussetzung (§ 43 Abs. 1 Nr. 2 BBiG) – ein Befund für alles
      const befund = this.zulassungsBefund(s, ke);
      const { fz, fehlWarn, reqUBA, pflichtOK, wvOffen } = befund;
      const fehlGesamt = fz.gesamt, arbeitstage = fz.arbeitstage, fehlProzent = fz.prozentBisher;
      const ampel = App.getSchuelerAmpel(s.id);
      const bedingungenOK = befund.ok;
      // Automatisch vorgeschlagen wird nur im LETZTEN Ausbildungsjahr (oder bei
      // vorzeitiger Zulassung nach § 45 Abs. 1) – im 1. Lehrjahr gibt es noch
      // nichts zuzulassen
      const imLetztenAJ = befund.imLetztenAJ;
      const autoZulassung = bedingungenOK && imLetztenAJ;
      // Auto-set nur wenn: nie manuell abgewählt (Session-Merker) und noch 0.
      // App.run statt _runSilent → wird persistiert und via Sync verteilt (sonst flippt
      // der Import es bei jedem Sync zurück und der Toast erscheint endlos).
      if (autoZulassung && ke.zulassung_ap === 0 && ke.pruefungsausschuss === 0 && !ke.zulassung_manuell) {
        App.run('UPDATE kontrollergebnisse SET zulassung_ap=1 WHERE id=? AND zulassung_ap=0 AND pruefungsausschuss=0 AND COALESCE(zulassung_manuell,0)=0', [ke.id]);
        ke.zulassung_ap = 1;
        autoZulCount++;
      }

      const isZulassung = ke.zulassung_ap === 1;
      const isPA = ke.pruefungsausschuss === 1;
      // Conditions NOT met → needs attention (red if not already zugelassen or PA)
      const needsAttention = isDone && !bedingungenOK && !isZulassung && !isPA;
      // Als erfüllt markiert, obwohl Voraussetzungen fehlen = Einzelfallentscheidung
      const trotzAbweichung = isZulassung && !bedingungenOK;
      const befundTitel = befund.ok ? 'Berichtsheft-Voraussetzung erfüllt' : this.zulassungsMeldung(befund);

      const ergebnisLabels = {in_ordnung:'✓ OK',nachholung_naechste_durchsicht:'Nachholung',sachberichte_wetter_email:'E-Mail (Wetter)',berichte_bis_termin_email:'E-Mail (Berichte)',persoenliche_vorlage_rp:'Vorlage RP',post_an_rp:'Post RP'};

      // Zulassung (Pflichtteile, Voraussetzung, Prüfungsausschuss) nur dort
      // voll, wo sie zählt: letztes Lehrjahr, gesetzt, oder auf Wunsch (…)
      const zulZeigen = this._zulAlle || imLetztenAJ || isZulassung || isPA || !!(this._zulZeigen && this._zulZeigen[s.id]);
      const w = this._uebWert(s, i, ke, uebCtx, fehlGesamt);
      werte.push(w);
      suchExtra[s.id] = (frName !== '–' ? frName : '') + (w.lehrjahr ? ` ${w.lehrjahr}. Lj. ${w.lehrjahr}. Lehrjahr` : '');
      const nameLang = `${esc(s.nachname)}, ${esc(s.vorname)}`;
      return `<tr data-sid="${s.id}" data-idx="${i}" class="${gewaehlt.has(s.id) ? 'ueb-gewaehlt' : ''}" style="${isPA ? 'background:var(--clr-red-light) !important;border-left:4px solid var(--clr-red)' : !isAnw ? 'opacity:0.5;background:var(--clr-warm)' : isDone && !isOK ? 'background:var(--clr-red-light)' : isDone && isOK ? 'background:var(--clr-green-light)' : heft === 'digital_offen' ? 'background:var(--clr-blue-light)' : ''}">
        <td class="ueb-nr"><label title="Für Sammelaktionen auswählen (Umschalt+Klick: Bereich)"><input type="checkbox" class="ueb-chk" data-sid="${s.id}" ${gewaehlt.has(s.id) ? 'checked' : ''} onclick="KontrolleHandler.uebWaehlen(${s.id}, this.checked, event)" aria-label="Auswählen: ${nameLang}"> ${i+1}</label></td>
        <td data-sort="${esc(s.nachname)}, ${esc(s.vorname)}">
          <strong class="ueb-sn">${esc(s.nachname)}</strong>, <span class="ueb-sv">${esc(s.vorname)}</span>
          ${isExtraSchueler ? '<span style="font-size:12px;padding:1px 5px;background:var(--clr-blue-light);color:var(--clr-blue);border-radius:8px;margin-left:4px" title="Manuell hinzugefügt (andere Klasse)">Extra</span>' : ''}
          ${s.zustaendiges_amt && s.zustaendiges_amt !== App.EIGENES_AMT ? `<span style="font-size:12px;padding:1px 5px;background:var(--clr-blue-light);border-radius:8px;margin-left:4px;font-weight:600" title="Fremdes zuständiges Amt: ${esc(App.amtLabel(s.zustaendiges_amt))} – Ergebnis nach der Kontrolle über &quot;§ Ämter&quot; weitergeben">§ ${esc(s.zustaendiges_amt)}</span>` : ''}
          ${App.isVerkuerzer(s.ausbildungsbeginn, s.ausbildungsende, s.id) ? '<span style="font-size:12px;padding:1px 5px;background:var(--clr-purple-light);color:var(--clr-purple);border-radius:8px;margin-left:4px" title="Verkürzte Ausbildung">Verk.</span>' : ''}
          ${wiederholerDrin.has(s.id) ? '<span class="wh-marke" title="Wiederholer – war bereits zur Abschlussprüfung zugelassen, Berichtsheft nicht mehr nötig">Whl.</span>' : ''}
          ${isPA ? '<span style="font-size:12px;padding:1px 5px;background:var(--clr-red);color:white;border-radius:8px;margin-left:4px;font-weight:700" title="An Prüfungsausschuss übergeben">PA</span>' : ''}
          <div style="font-size:12px;color:var(--clr-text-light)"><span title="${esc(ampel.label)}" aria-label="${esc(ampel.label)}">${ampel.icon}</span> <span class="ueb-sb">${esc(s.ausbildungsstaette||'')}</span>${frName !== '–' ? ` · ${esc(frName)}` : ''}${w.lehrjahr ? ` · ${w.lehrjahr}. Lj.` : ''} ${typeof AzubiSeite!=='undefined'?`<a href="#" onclick="event.preventDefault();AzubiSeite.oeffnen(${s.id}, 'uebersicht', { zurueck: { terminId: ${terminId}, schuelerId: ${s.id} } })" style="color:var(--clr-forest);text-decoration:none" title="Azubi-Seite (Kontakt, Betrieb, Schule, Ausbildungsstand) – mit Rückweg in diese Durchsicht">${svgIcon('dashboard', 12)}</a>`:''}</div>
        </td>
        <td class="ueb-klasse-zelle" data-sort="${esc(w.klasse)}">
          <input type="text" class="form-control ueb-klasse" list="uebKlassenListe" maxlength="${App.SCHULKLASSE_MAX}" value="${esc(w.klasse)}" data-sid="${s.id}" placeholder="–" autocomplete="off"
            onchange="KontrolleHandler.klasseSetzen(${s.id}, this.value, this)" onkeydown="KontrolleHandler.uebKlasseTaste(event, this)" onblur="KontrolleHandler._uebKlasseBlur()"
            aria-label="Klasse an der Berufsschule: ${nameLang}">
        </td>
        <td style="text-align:center">
          <input type="checkbox" ${isAnw ? 'checked' : ''} onchange="KontrolleHandler.quickToggleAnwesend(${s.id}, this.checked)" style="width:18px;height:18px;accent-color:var(--clr-forest)" aria-label="${istEinsendung ? 'Heft eingegangen' : 'Anwesend'}: ${esc(s.nachname)}, ${esc(s.vorname)}">
        </td>
        <td class="ueb-heft-zelle" data-sort="${esc(w.heft)}">
          <select class="form-control ueb-heft${heft ? ' ueb-heft--' + heft : ''}" data-sid="${s.id}" onchange="KontrolleHandler.heftFormSetzen(${s.id}, this.value)" aria-label="Vorlage des Berichtshefts: ${nameLang}" title="Wie wurde das Berichtsheft vorgelegt? Papier · digital (Gerät am Termin oder PDF per E-Mail) · wird digital nachgereicht (Wiedervorlage beim Abschließen)">${App.HEFT_FORMEN.map(([k, l]) => `<option value="${k}" ${heft === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="text" class="form-control ueb-notiz" maxlength="${App.HEFT_NOTIZ_MAX}" value="${esc(ke.heft_notiz || '')}" data-sid="${s.id}" placeholder="Notiz" autocomplete="off" title="${esc(ke.heft_notiz || 'Kurze interne Notiz – steht nicht auf dem Bogen und geht nicht an den Betrieb')}"
            onchange="KontrolleHandler.heftNotizSetzen(${s.id}, this.value, this)" onkeydown="KontrolleHandler.uebKlasseTaste(event, this)"
            aria-label="Notiz zur Durchsicht: ${nameLang}">
        </td>
        <td data-sort="${ke.ergebnis || ''}">
          ${isDone ? `<span class="badge-status ${isOK ? 'badge-ok' : 'badge-open'}" style="font-size:12px">${ergebnisLabels[ke.ergebnis]||ke.ergebnis}</span>`
            : (isAnw ? `<button class="btn btn-sm" style="padding:2px 8px;font-size:12px;background:var(--clr-green-light);color:var(--clr-forest-dark);border:1px solid var(--clr-green)" onclick="KontrolleHandler.quickMarkOK(${s.id})" title="Berichtsheft in Ordnung – Ergebnis + Pflichtteile setzen (Mängel/Bemerkungen bitte in der Einzelansicht)">✓ i.O.</button>` : '<span style="color:var(--clr-text-light);font-size:12px">– abwesend</span>')}
          ${wvOffen ? '<span style="color:var(--clr-red);font-size:12px;margin-left:4px" title="Offene Wiedervorlage vorhanden">WV!</span>' : ''}
        </td>
        <td data-sort="${fehlGesamt}" style="text-align:center;${fehlWarn ? 'color:var(--clr-red);font-weight:700' : ''}" title="${fehlGesamt} Fehltage (ohne Urlaub und Berufsschule) · bisher: ${fz.arbeitstageBisher} Arbeitstage = ${fz.prozentBisher.toFixed(1)} % · Gesamtdauer: ${arbeitstage} Arbeitstage = ${fz.prozent.toFixed(1)} % · Schwelle ${fz.schwelle} % der zurückgelegten Zeit">${fehlGesamt}<span style="font-size:12px;color:${fehlWarn?'var(--clr-red)':'var(--clr-text-light)'};margin-left:2px">${fehlProzent.toFixed(0)}%</span></td>
        <td class="zul-zelle" data-sort="${(isPA ? 4 : isZulassung ? 3 : needsAttention ? 2 : pflichtOK ? 1 : 0)}">
          ${zulZeigen ? `<span class="zul-pfl" title="Zulassungsrelevante Pflichtteile (§ 43 Abs. 1 Nr. 2 BBiG): 1.1 ${App.pflichtLabel('p_1_1_ausbildungsplan', ke.p_1_1_ausbildungsplan)}${ke.p_1_1_gefuehrt === 'nein' ? ' (nicht geführt)' : ''}${ke.p_1_1_unterschrift === 'nein' ? ' (Unterschrift fehlt)' : ''} · 1.5 ÜBA ${(ke.bescheinigungen_anzahl||0)}/${reqUBA}, Zusammenstellung ${App.pflichtLabel('zusammenstellung', App.zusammenstellung(ke))} · Pflicht ohne Zulassungswirkung: 1.4 ${App.pflichtLabel('p_1_4_auszubildende', ke.p_1_4_auszubildende)}">Pfl. ${pflichtOK ? '<span style="color:var(--clr-green)">✓</span>' : '<span style="color:var(--clr-red)">✗</span>'}</span>
          <label class="zul-chk" title="${esc(befundTitel)}${autoZulassung ? ' (automatisch vorgeschlagen)' : ''}${!befund.ok ? '\n\nTrotzdem setzbar (Einzelfallentscheidung / Prüfungsausschuss) – mit Begründung' : ''}"><input type="checkbox" ${isZulassung ? 'checked' : ''} onchange="KontrolleHandler.toggleZulassung(${s.id},this.checked)" style="accent-color:var(--clr-green)" aria-label="Berichtsheft-Voraussetzung für die Zulassung erfüllt: ${esc(s.nachname)}, ${esc(s.vorname)}"> Zul.</label>
          <label class="zul-chk" title="Dem Prüfungsausschuss zur Entscheidung vorgelegt (§ 46 Abs. 1 Satz 2 BBiG)"><input type="checkbox" ${isPA ? 'checked' : ''} onchange="KontrolleHandler.togglePA(${s.id},this.checked)" style="accent-color:var(--clr-red)" aria-label="Prüfungsausschuss: ${esc(s.nachname)}, ${esc(s.vorname)}"> PA</label>
          ${needsAttention ? `<span title="${esc(this.zulassungsMeldung(befund))}" style="color:var(--clr-red);font-size:13px;font-weight:700;cursor:help">⚠︎</span>` : ''}${isZulassung && !trotzAbweichung ? '<span style="color:var(--clr-green);font-size:14px" title="Berichtsheft-Voraussetzung erfüllt (§ 43 Abs. 1 Nr. 2 BBiG)">✓</span>' : ''}${trotzAbweichung ? `<span style="color:var(--clr-amber);font-size:13px;font-weight:700;cursor:help" title="Zulassung trotz Abweichung (Einzelfallentscheidung, Begründung in der Bemerkung).\n${esc(this.zulassungsMeldung(befund))}">✓!</span>` : ''}`
          : `<button class="bz-mini" onclick="(KontrolleHandler._zulZeigen=KontrolleHandler._zulZeigen||{})[${s.id}]=true;KontrolleHandler.renderUebersicht()" title="Zulassung (Pflichtteile, Voraussetzung, Prüfungsausschuss) für diesen Azubi einblenden – im letzten Lehrjahr steht sie automatisch hier" aria-label="Zulassung einblenden: ${esc(s.nachname)}, ${esc(s.vorname)}">…</button>`}
        </td>
        <td style="white-space:nowrap">
          <button class="btn btn-sm btn-secondary" style="padding:3px 8px" onclick="KontrolleHandler._viewMode='einzeln';KontrolleHandler.currentIndex=${i};KontrolleHandler.enterSchüler()" title="Einzelansicht" aria-label="Einzelansicht öffnen: ${esc(s.nachname)}, ${esc(s.vorname)}">→</button>
          <button class="btn btn-sm" style="padding:3px 6px;color:var(--clr-red);background:none;border:1px solid var(--clr-red-light);font-size:12px" onclick="KontrolleHandler.removeSchueler(${s.id})" title="Azubi aus dieser Durchsicht entfernen" aria-label="Azubi aus dieser Durchsicht entfernen: ${esc(s.nachname)}, ${esc(s.vorname)}">✕</button>
        </td>
      </tr>`;
    });

    // Gruppierung und Sortierung (je Person gemerkt). Die Nummer (#) bleibt die
    // feste Grundreihenfolge – „Mein Bereich #von–bis“ gilt für alle Rechner gleich.
    const gruppen = this._uebGruppenAus(werte, ordnung, uebCtx);
    this._uebFolge = gruppen.flatMap(g => g.indizes);
    const SPALTEN = 9;
    const tableRows = gruppen.map(g => {
      const kopf = ordnung.gruppe ? (() => {
        const ids = g.indizes.map(i => schueler[i].id);
        const bewertet = g.indizes.filter(i => werte[i].standNr === 1 || werte[i].standNr === 2).length;
        const offenG = g.indizes.filter(i => werte[i].standNr === 0).length;
        const alle = ids.length && ids.every(id => gewaehlt.has(id));
        return `<tr class="ueb-gruppe"><td colspan="${SPALTEN}"><label title="Alle Azubis dieser Gruppe auswählen"><input type="checkbox" class="ueb-gruppe-chk" data-gruppe="${esc(g.key)}" ${alle ? 'checked' : ''} onclick="KontrolleHandler.uebGruppeWaehlen(this.dataset.gruppe, this.checked)" aria-label="Gruppe auswählen: ${esc(g.label)}"> <strong>${esc(g.label)}</strong></label> <span class="ueb-gruppe-zahl">${g.indizes.length} Azubi${g.indizes.length === 1 ? '' : 's'} · ${bewertet} bewertet${offenG ? ` · ${offenG} offen` : ''}</span></td></tr>`;
      })() : '';
      return kopf + g.indizes.map(i => rows[i]).join('');
    }).join('');

    // Toast bei automatischer AP-Zulassung
    if (autoZulCount > 0) {
      App.toast(`${autoZulCount} Auszubildende${autoZulCount > 1 ? '' : 'r'}: Berichtsheft-Voraussetzung für die Zulassung erfüllt (§ 43 Abs. 1 Nr. 2 BBiG) – automatisch vorgeschlagen`, 'success');
    }

    // Abwesende zählen nicht als "offen": der Nenner des Fortschritts sind
    // die anwesenden Azubis (plus bereits Bewertete)
    const abwesend = schueler.length - anwCount;
    const nenner = Math.max(anwCount, doneCount);
    const offen = Math.max(0, nenner - doneCount);
    const fremdeCount = schueler.filter(s => s.zustaendiges_amt && s.zustaendiges_amt !== App.EIGENES_AMT).length;
    const istAbgeschlossen = termin.status === 'durchgefuehrt';
    const container = document.getElementById('kontrolleContent');
    const pctDone = nenner ? Math.round(doneCount / nenner * 100) : 0;
    const pctOK = nenner ? Math.round(okCount / nenner * 100) : 0;
    const pctMangel = nenner ? Math.round(mangelCount / nenner * 100) : 0;
    const cockpit = (() => { if (termin.status === 'durchgefuehrt') return ''; const c = App.kontrolltagCockpit(terminId); if (!c.start) return ''; const hm = d => d ? d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '–';
      return `⏱ Start ${hm(c.start)}${c.minutenProAzubi != null ? ` · Ø ${c.minutenProAzubi} Min./Azubi` : ''}${c.prognose ? ` · voraussichtlich fertig ${hm(c.prognose)}` : (c.offen === 0 && c.fertig ? ' · alle bewertet' : '')}`; })();
    const zulAlleZeigbar = schueler.length > 0;
    container.innerHTML = `
      <div class="card" style="margin-top:12px;margin-bottom:12px">
        ${istAbgeschlossen ? `<div style="padding:8px 12px;background:var(--clr-green-light);border-left:4px solid var(--clr-green);border-radius:var(--radius);font-size:12px;margin-bottom:10px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>✓ Termin abgeschlossen am ${formatDate(termin.durchgefuehrt_datum || termin.geplant_datum)}</strong> – die Durchsichtsbögen sind archiviert. Spätere Änderungen wirken nicht mehr auf die archivierten Bögen.
          <button class="btn btn-sm btn-secondary" style="margin-left:auto" onclick="KontrolleHandler.reopenKontrolle()">Wieder öffnen</button>
        </div>` : ''}

        <!-- Fortschritt mit Beschriftung (ersetzt die Zähl-Chips) + Umschalter -->
        <div class="fortschritt">
          <div class="fs-kopf">
            <div class="fs-text"><strong>${doneCount} von ${nenner}</strong> ${istEinsendung ? 'eingegangenen Heften' : 'anwesenden Azubis'} bewertet (${pctDone} %) · <span class="fs-ok">✓ ${okCount} in Ordnung</span> · <span class="${mangelCount ? 'fs-mangel' : ''}">✗ ${mangelCount} beanstandet</span> · <strong>${offen} offen</strong>${digitalOffenCount ? ` <span class="fs-digital">(davon ${digitalOffenCount} ${digitalOffenCount === 1 ? 'wird' : 'werden'} digital nachgereicht)</span>` : ''}${digitalCount ? ` · ${digitalCount} digital vorgelegt` : ''}${abwesend ? ` · ${abwesend} ${istEinsendung ? 'Heft(e) fehlen' : 'abwesend'}` : ''}${zulCount ? ` · ${zulCount} Voraussetzung erfüllt` : ''}${paCount ? ` · <span class="fs-mangel">⚠︎ ${paCount} Prüfungsausschuss</span>` : ''}${cockpit ? `<div class="fs-cockpit" title="Aus den Zeitpunkten der heutigen Ergebnisse berechnet">${cockpit}</div>` : ''}</div>
            <div class="seg" role="group" aria-label="Ansicht der Durchsicht">
              <button class="seg-btn active" onclick="KontrolleHandler._viewMode='uebersicht';KontrolleHandler.renderUebersicht()">Übersicht</button>
              <button class="seg-btn" onclick="KontrolleHandler._viewMode='einzeln';KontrolleHandler.enterSchüler()">Einzelansicht</button>
            </div>
          </div>
          <div class="fs-balken" title="${okCount} in Ordnung · ${mangelCount} beanstandet · ${offen} offen">
            <div style="width:${pctOK}%;background:var(--clr-green)"></div>
            <div style="width:${pctMangel}%;background:var(--clr-red)"></div>
          </div>
        </div>

        <!-- Gruppieren · Sortieren (je Person gemerkt) -->
        <div class="ueb-leiste" role="group" aria-label="Liste durchsuchen und ordnen">
          <span class="ueb-suche">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="text" id="uebSuche" class="form-control" placeholder="Azubi suchen …  ( / )" autocomplete="off" spellcheck="false" value="${esc(this._uebSuchText || '')}"
              aria-label="Azubi in dieser Liste suchen – Name, Betrieb, Klasse oder Fachrichtung. Enter öffnet den markierten Treffer, Pfeiltasten wechseln ihn, Esc leert die Suche"
              title="Filtert die Liste beim Tippen (Name, Betrieb, Klasse, Fachrichtung; mehrere Wörter möglich). Enter öffnet den markierten Treffer · ↓ ↑ wechseln ihn · Esc leert die Suche · Taste / springt ins Feld"
              oninput="KontrolleHandler.uebSuchen(this.value)" onkeydown="KontrolleHandler.uebSuchTaste(event)">
            <button type="button" id="uebSucheLeeren" class="ueb-suche-x" onclick="KontrolleHandler.uebSucheLeeren(true)" aria-label="Suche leeren" title="Suche leeren (Esc)" style="display:none">✕</button>
          </span>
          <span id="uebSucheStand" class="ueb-suche-stand" role="status" aria-live="polite"></span>
          <label>Gruppieren <select id="uebGruppe" class="form-control" onchange="KontrolleHandler.uebGruppeSetzen(this.value)">${this.UEB_GRUPPEN.map(([k, l]) => `<option value="${k}" ${ordnung.gruppe === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Sortieren <select id="uebSort" class="form-control" onchange="KontrolleHandler.uebSortSetzen(this.value)">${this.UEB_SORT.map(([k, l]) => `<option value="${k}" ${ordnung.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.uebSortRichtung()" title="Sortierrichtung umkehren" aria-label="Sortierrichtung umkehren (${ordnung.ab ? 'absteigend' : 'aufsteigend'})">${ordnung.ab ? '↓ absteigend' : '↑ aufsteigend'}</button>
          <span class="ueb-leiste-hinweis">Klasse und Notiz frei eintragen (Enter = nächste Zeile) · Häkchen vorne für Sammelaktionen · „Weiter“ in der Einzelansicht folgt dieser Reihenfolge</span>
        </div>
        <datalist id="uebKlassenListe">${App.schulklassenVorschlaege(schueler).map(k => `<option value="${esc(k)}"></option>`).join('')}</datalist>

        <!-- Tabelle: 9 Spalten -->
        <div style="overflow-x:auto">
          <table class="data-table ueb-tabelle" data-sort-eigen="1" data-kein-export>
            <thead><tr>
              <th class="ueb-nr"><label title="Alle auswählen"><input type="checkbox" id="uebAlle" onclick="KontrolleHandler.uebAlleWaehlen(this.checked)" aria-label="Alle Azubis auswählen"></label> ${this._uebSortKopf('nr', '#', ordnung)}</th>
              <th style="min-width:210px">${this._uebSortKopf('name', 'Azubi', ordnung)}</th>
              <th style="width:104px" title="Klasse an der Berufsschule – frei eintragbar (z. B. G2a), wird beim Azubi gespeichert. Unabhängig von Fachrichtung und Jahrgang: drei GaLaBau-Klassen oder eine gemischte Produktionsgärtner-Klasse lassen sich so abbilden.">${this._uebSortKopf('klasse', 'Klasse', ordnung)}</th>
              <th style="width:50px;text-align:center" title="${istEinsendung ? 'Berichtsheft eingegangen (Hersendung ans RP)' : 'Anwesend bei der Durchsicht'}">${istEinsendung ? 'Heft da' : 'Anw.'}</th>
              <th style="width:204px" title="Vorlage des Berichtshefts (Papier · digital · wird digital nachgereicht) und eine kurze interne Notiz – z. B. „schickt PDF bis Freitag“. Die Notiz steht nicht auf dem Bogen und geht nicht an den Betrieb.">${this._uebSortKopf('heft', 'Heft', ordnung)} · Notiz</th>
              <th>${this._uebSortKopf('stand', 'Ergebnis', ordnung)}</th>
              <th style="width:60px;text-align:center" title="Fehltage gesamt (ohne Urlaub und Berufsschule) und Anteil an der bisherigen Ausbildungszeit">${this._uebSortKopf('fehltage', 'Fehl.', ordnung)}</th>
              <th style="min-width:150px" title="Pflichtteile 1.1 und 1.5 · Berichtsheft-Voraussetzung für die Zulassung zur Abschlussprüfung (§ 43 Abs. 1 Nr. 2 BBiG) · dem Prüfungsausschuss vorgelegt (§ 46 Abs. 1 Satz 2 BBiG). Automatisch im letzten Lehrjahr, sonst über „…“ je Azubi">Zulassung ${zulAlleZeigbar ? `<button class="bz-mini bz-mini-text" onclick="KontrolleHandler._zulAlle=!KontrolleHandler._zulAlle;KontrolleHandler.renderUebersicht()" title="${this._zulAlle ? 'Zulassung nur im letzten Lehrjahr zeigen' : 'Zulassung bei allen Azubis einblenden'}">${this._zulAlle ? 'nur letztes Jahr' : 'alle'}</button>` : ''}</th>
              <th style="width:70px"></th>
            </tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>

        <!-- Sammelaktionen für die Auswahl -->
        <div id="uebSammel" class="sammel-leiste ueb-sammel" style="display:none" role="region" aria-label="Sammelaktionen für ausgewählte Azubis"></div>

        <!-- Einzelansicht starten, Prüferaufteilung -->
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
          <button class="btn btn-sm btn-primary" onclick="KontrolleHandler._viewMode='einzeln';KontrolleHandler.nextOffen(true)">Einzelansicht (nächster offener)</button>
          <span style="display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:2px 8px;background:var(--clr-warm);border-radius:var(--radius)" title="Prüferaufteilung: „Ich nehme #von–bis" – Kollegen überspringen diesen Bereich beim Weiterschalten">
            Mein Bereich: #<input type="number" id="bereichVon" min="1" max="${schueler.length}" value="${this._bereich ? this._bereich.von : ''}" style="width:52px;padding:1px 4px;font-size:12px" class="form-control" aria-label="Mein Bereich von">–<input type="number" id="bereichBis" min="1" max="${schueler.length}" value="${this._bereich ? this._bereich.bis : ''}" style="width:52px;padding:1px 4px;font-size:12px" class="form-control" aria-label="Mein Bereich bis">
            <button class="btn btn-sm btn-secondary" style="padding:1px 6px;font-size:12px" onclick="KontrolleHandler.setzeBereichAusEingabe()">übernehmen</button>
            ${this._bereich ? `<a href="#" onclick="KontrolleHandler.setzeBereich(null);return false" style="font-size:12px;color:var(--clr-text-light)">✕</a>` : ''}
          </span>
          ${(App._otherPositions || []).filter(p => p.terminId === this.currentTerminId && p.bereich).map(p => `<span style="font-size:12px;padding:2px 8px;background:var(--clr-blue-light);border-radius:var(--radius)">${esc(p.pruefer)}: #${p.bereich.von}–${p.bereich.bis}</span>`).join('')}
          <span style="margin-left:auto;font-size:12px;color:var(--clr-text-light)">Anwesenheit, Sammelaktionen, Anschreiben und PDFs: Menü „Termin ▾“ oben</span>
        </div>

        <!-- Abschluss – direkt hier, wo man am Ende des Kontrolltags steht -->
        ${!istAbgeschlossen ? `<div style="display:flex;align-items:center;gap:12px;margin-top:14px;padding:10px 12px;background:${offen === 0 ? 'var(--clr-green-light)' : 'var(--clr-warm)'};border-radius:var(--radius);flex-wrap:wrap">
          <div style="font-size:12px;flex:1;min-width:200px">${offen === 0 ? '<strong>Alle anwesenden Azubis sind bewertet.</strong> Beim Abschließen werden Archiv-Bögen, Wiedervorlagen und die Folgeaktionen (PDF, Schule, Betriebe, fremde Ämter) erzeugt.' : `<strong>${offen} Azubi(s) noch ohne Ergebnis.</strong> Abschließen ist trotzdem möglich – offene Azubis werden im Abschluss-Dialog aufgelistet.`}</div>
          <button class="btn ${offen === 0 ? 'btn-success' : 'btn-primary'}" onclick="KontrolleHandler.abschliessen()">${offen === 0 ? '✓ Termin abschließen' : `Termin abschließen (${offen} offen)`}</button>
        </div>` : ''}
      </div>
    `;
    // Terminzeile (Menü „Termin ▾“ mit den aktuellen Zahlen) nachziehen
    this._terminZeile();
    this._uebSucheAnwenden();
    this._uebSammelZeigen();
    if (ausEinzel) this._uebScrollWiederherstellen(terminId);
    // Suchfeld: Fokus behalten (Neuzeichnen beim Abgleich) bzw. nach einem Sprung
    // aus der Suche wieder hineinsetzen – der nächste Name lässt sich sofort tippen
    const suchNeu = document.getElementById('uebSuche');
    if (suchNeu && (suchFokus || (ausEinzel && (this._uebSuchSprung || this._uebSuchText)))) {
      try { suchNeu.focus({ preventScroll: true }); } catch (e) { try { suchNeu.focus(); } catch (e2) {} }
      try { if (suchFokus) suchNeu.setSelectionRange(suchFokus.von, suchFokus.bis); else suchNeu.select(); } catch (e) {}
    }
    if (ausEinzel) this._uebSuchSprung = false;
  },

  // ── Suchfeld der Übersicht: filtern, markieren, springen ──
  // Der Suchbegriff gilt je Termin (loadTermin leert ihn). Gefiltert wird ohne
  // Neuzeichnen: Zeilen ohne Treffer bekommen .ueb-versteckt, Gruppenköpfe ohne
  // sichtbare Zeile ebenso. Die Nummern (#) und die Reihenfolge bleiben.
  _uebSuchText: '',
  _uebSuchExtra: {},
  _uebSuchPos: 0,
  _uebSuchSprung: false,
  UEB_SUCHE_FELDER: ['nachname', 'vorname', 'ausbildungsstaette', 'schulklasse'],
  _uebSuchWoerter() { return App.suchWoerter(this._uebSuchText || ''); },
  _uebSuchHeu(s) {
    return App.suchText(...this.UEB_SUCHE_FELDER.map(f => s[f]), (this._uebSuchExtra || {})[s.id]);
  },
  // Kennungen der Azubis, die zur Suche passen, in Anzeige-Reihenfolge (ohne Suche: alle)
  _uebSichtbareIds() {
    const w = this._uebSuchWoerter();
    const folge = (this._uebFolge || this._reihenfolge()).map(i => this.currentSchuelerList[i]).filter(Boolean);
    return (w.length ? folge.filter(s => App.suchPasst(this._uebSuchHeu(s), w)) : folge).map(s => s.id);
  },
  // Treffer im Text hervorheben – zeichenweise normalisiert, damit „mueller“
  // auch „Müller“ markiert und „weiss“ auch „Weiß“
  _uebMarkiere(text, woerter) {
    const t = String(text ?? '');
    if (!t || !woerter || !woerter.length) return esc(t);
    const an = new Array(t.length).fill(false);
    [0, 1].forEach(form => {
      let norm = ''; const map = [];
      for (let i = 0; i < t.length; i++) {
        const z = /\s/.test(t[i]) ? ' ' : (form ? App.suchNorm2(t[i]) : App.suchNorm(t[i]));
        for (let k = 0; k < z.length; k++) map.push(i);
        norm += z;
      }
      woerter.forEach(paar => {
        const wort = paar[form];
        if (!wort) return;
        for (let p = norm.indexOf(wort); p >= 0; p = norm.indexOf(wort, p + 1)) {
          for (let k = p; k < p + wort.length; k++) an[map[k]] = true;
        }
      });
    });
    let html = '';
    for (let i = 0; i < t.length;) {
      let j = i; while (j < t.length && an[j] === an[i]) j++;
      html += an[i] ? `<mark class="ueb-mark">${esc(t.slice(i, j))}</mark>` : esc(t.slice(i, j));
      i = j;
    }
    return html;
  },
  uebSuchen(text) {
    this._uebSuchText = String(text ?? '');
    this._uebSuchPos = 0;
    this._uebSucheAnwenden();
    this._uebSammelZeigen();
  },
  uebSucheLeeren(fokus) {
    const feld = document.getElementById('uebSuche');
    if (feld) { feld.value = ''; if (fokus) { try { feld.focus({ preventScroll: true }); } catch (e) {} } }
    this.uebSuchen('');
  },
  _uebSucheAnwenden() {
    const w = this._uebSuchWoerter();
    const aktiv = w.length > 0;
    const sichtbar = new Set(this._uebSichtbareIds());
    const nachId = {};
    this.currentSchuelerList.forEach(s => { nachId[s.id] = s; });
    const tabelle = document.querySelector('#kontrolleContent .ueb-tabelle');
    const zeilen = tabelle ? [...tabelle.querySelectorAll('tbody tr')] : [];
    const treffer = [];
    let gruppe = null, gruppeHat = false;
    const gruppeZu = () => { if (gruppe) gruppe.classList.toggle('ueb-versteckt', aktiv && !gruppeHat); };
    zeilen.forEach(tr => {
      if (tr.classList.contains('ueb-gruppe')) { gruppeZu(); gruppe = tr; gruppeHat = false; return; }
      const sid = parseInt(tr.dataset.sid);
      const s = nachId[sid];
      if (!s) return;
      const da = !aktiv || sichtbar.has(sid);
      tr.classList.toggle('ueb-versteckt', !da);
      tr.classList.remove('ueb-such-ziel');
      if (da) { gruppeHat = true; if (aktiv) treffer.push(tr); }
      // Markierung nur neu setzen, wenn sie sich ändert (Tippen bleibt flüssig)
      const marke = da && aktiv ? (this._uebSuchText || '') : '';
      if ((tr.dataset.marke || '') !== marke) {
        tr.dataset.marke = marke;
        [['.ueb-sn', s.nachname], ['.ueb-sv', s.vorname], ['.ueb-sb', s.ausbildungsstaette || '']].forEach(([sel, wert]) => {
          const el = tr.querySelector(sel);
          if (el) el.innerHTML = marke ? this._uebMarkiere(wert, w) : esc(wert);
        });
      }
    });
    gruppeZu();
    // Ziel für Enter: der markierte Treffer (Pfeiltasten wechseln ihn)
    this._uebSuchPos = Math.max(0, Math.min(this._uebSuchPos || 0, treffer.length - 1));
    if (aktiv && treffer.length) treffer[this._uebSuchPos].classList.add('ueb-such-ziel');
    this._uebSuchTreffer = treffer;
    const stand = document.getElementById('uebSucheStand');
    if (stand) {
      const n = this.currentSchuelerList.length;
      stand.innerHTML = !aktiv ? ''
        : treffer.length ? `<strong>${treffer.length}</strong> von ${n}${treffer.length > 1 ? ' · Enter öffnet den markierten' : ' · Enter öffnet'}`
        : `Kein Treffer in dieser Durchsicht · <a href="#" onclick="event.preventDefault();KontrolleHandler.showAddSchueler()">+ Azubi hinzufügen</a>`;
      stand.classList.toggle('leer', aktiv && !treffer.length);
    }
    const x = document.getElementById('uebSucheLeeren');
    if (x) x.style.display = (this._uebSuchText || '') ? '' : 'none';
    return treffer.length;
  },
  uebSuchTaste(ev) {
    if (!ev) return;
    const treffer = this._uebSuchTreffer || [];
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (this._uebSuchWoerter().length && treffer.length) this.uebSuchOeffnen();
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      if (!treffer.length) return;
      ev.preventDefault();
      this._uebSuchPos = (this._uebSuchPos + (ev.key === 'ArrowDown' ? 1 : treffer.length - 1)) % treffer.length;
      treffer.forEach((tr, i) => tr.classList.toggle('ueb-such-ziel', i === this._uebSuchPos));
      try { treffer[this._uebSuchPos].scrollIntoView({ block: 'nearest' }); } catch (e) {}
    } else if (ev.key === 'Escape') {
      // Erst leeren, beim zweiten Esc das Feld verlassen
      ev.preventDefault(); ev.stopPropagation();
      if (this._uebSuchText) this.uebSucheLeeren(true);
      else { try { ev.target.blur(); } catch (e) {} }
    }
  },
  // Markierten Treffer in der Einzelansicht öffnen; die Suche ist danach leer,
  // und beim Zurückkommen steht die Schreibmarke wieder im Feld
  uebSuchOeffnen() {
    const tr = (this._uebSuchTreffer || [])[this._uebSuchPos || 0];
    const idx = tr ? parseInt(tr.dataset.idx) : NaN;
    if (!(idx >= 0) || !this.currentSchuelerList[idx]) return false;
    this._uebSuchText = '';
    const feld = document.getElementById('uebSuche'); if (feld) feld.value = '';
    this._uebSuchSprung = true;
    this._viewMode = 'einzeln';
    this.currentIndex = idx;
    const sid = this.currentSchuelerList[idx].id;
    this.enterSchüler();
    // Die gemerkte Scrollstelle gehörte zur gefilterten Liste – beim Zurückkommen
    // (ungefiltert) steht stattdessen die Zeile dieses Azubis im Blick
    this._uebScroll = { terminId: this.currentTerminId, sid };
    return true;
  },
  // ── Scrollstand der Übersicht ──
  // Die Einzelansicht öffnet oben; Übersicht und Einzelansicht teilen sich aber
  // denselben Scrollbereich. Beim Öffnen eines Azubis merkt sich die Übersicht
  // deshalb ihre Stelle (je Termin) und kehrt beim Zurückkommen dorthin zurück.
  _uebScroll: null,
  _uebScrollMerken() {
    if (!document.querySelector('#kontrolleContent .ueb-leiste')) return;   // nur aus der Übersicht heraus
    const mc = document.getElementById('mainContent');
    if (mc) this._uebScroll = { terminId: this.currentTerminId, top: mc.scrollTop || 0 };
  },
  _uebScrollWiederherstellen(terminId) {
    const mc = document.getElementById('mainContent');
    if (!mc) return;
    const m = this._uebScroll;
    // Nach einem Sprung aus der Suche: die Zeile dieses Azubis in die Mitte
    if (m && m.terminId === terminId && m.sid != null) {
      const tr = document.querySelector(`#kontrolleContent .ueb-tabelle tr[data-sid="${parseInt(m.sid)}"]`);
      if (tr && !tr.classList.contains('ueb-versteckt')) {
        try {
          const r = tr.getBoundingClientRect(), rm = mc.getBoundingClientRect();
          mc.scrollTop = Math.max(0, mc.scrollTop + (r.top - rm.top) - (mc.clientHeight - r.height) / 2);
        } catch(e) {}
        return;
      }
    }
    const ziel = m && m.terminId === terminId && m.top != null ? m.top : 0;
    try { mc.scrollTop = Math.max(0, Math.min(ziel, mc.scrollHeight - mc.clientHeight)); } catch(e) {}
  },

  // Einen Azubi direkt aus der Übersicht als "In Ordnung" markieren
  RUECKGAENGIG: { label: 'Rückgängig', tun: () => UndoManager.undo() },
  quickMarkOK(schuelerId) {
    if (!this._pruefeAbgeschlossen(() => this.quickMarkOK(schuelerId))) return;
    if (!this._ohneGesperrte([schuelerId]).length) return;
    const r = this._markOK([schuelerId]);
    const s = this.currentSchuelerList.find(x => x.id === schuelerId);
    App.toast(`${s ? s.nachname : 'Azubi'}: In Ordnung${r.wv ? ` · ${r.wv} Wiedervorlage(n) erledigt` : ''}`, 'success', 8000, this.RUECKGAENGIG);
    this.renderUebersicht();
  },
  // Alle anwesenden Azubis ohne Ergebnis auf "In Ordnung"
  async markOffeneOK() {
    if (!this._pruefeAbgeschlossen(() => this.markOffeneOK())) return;
    const tid = this.currentTerminId;
    let ids = this.currentSchuelerList.filter(s => {
      const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
      return ke && (!ke.ergebnis || ke.ergebnis === '') && ke.anwesend !== 0;
    }).map(s => s.id);
    const offen = ids.length;
    ids = this._ohneGesperrte(ids);
    if (offen && !ids.length) return;
    if (!ids.length) return App.toast('Keine offenen anwesenden Azubis', 'info');
    const wvOffen = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id IN (${ids.join(',')}) AND status IN ('offen','ueberfaellig')`) || 0;
    if (!(await App.confirm(`${ids.length} anwesende Azubis ohne Ergebnis als „In Ordnung" markieren?\n\nDabei werden je Azubi die 5 Pflichtteile auf „ja" gesetzt, alle Kalenderwochen bis zur Vorwoche des Kontrolltags als geprüft markiert${wvOffen ? ` und ${wvOffen} offene Wiedervorlage(n) geschlossen (auch aus früheren Terminen)` : ''}.\nMängel oder Bemerkungen bitte vorher in der Einzelansicht erfassen.`, { titel: 'Offene als „In Ordnung“', ok: 'Markieren' }))) return;
    const r = this._markOK(ids);
    App.toast(`${r.count} Azubis als „In Ordnung" markiert${r.wv ? ` · ${r.wv} Wiedervorlage(n) erledigt` : ''}`, 'success', 8000, this.RUECKGAENGIG);
    this.renderUebersicht();
  },
  // Gemeinsame Kernlogik von quickMarkOK / markOffeneOK / bulkMarkOK
  // (1.2 = Zusatzvereinbarung wird NICHT automatisch gesetzt – das ist eine
  // Tatsachenfeststellung, kein „in Ordnung“)
  PFLICHT_AUTO_JA: ['p_1_1_ausbildungsplan','p_1_1_gefuehrt','p_1_1_unterschrift','p_1_4_auszubildende','p_1_5_bescheinigungen','p_1_5_gefuehrt','f_1_6_ausbildungsbetrieb'],
  // Ein Rückgängig-Schritt für alle: Ergebnis, Pflichtteile, geprüfte Wochen
  // und erledigte Wiedervorlagen (bisher gab es aus der Übersicht keinen Rückweg)
  _markOK(ids) {
    const tid = this.currentTerminId;
    const ziele = ids.map(sid => ({ sid, keId: App.scalar('SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, sid]) })).filter(z => z.keId);
    const s = ids.length === 1 ? this.currentSchuelerList.find(x => x.id === ids[0]) : null;
    return App.undoSchritt(s ? `In Ordnung bei ${s.nachname}` : `${ids.length} Azubis „In Ordnung“`, ziele, () => this._markOKKern(ids), () => this._nachUndo());
  },
  _markOKKern(ids) {
    const tid = this.currentTerminId;
    const pflichtFields = ['p_1_1_ausbildungsplan','p_1_4_auszubildende','p_1_5_bescheinigungen','f_1_6_ausbildungsbetrieb'];
    let count = 0, wv = 0;
    ids.forEach(sid => {
      let ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, sid])[0];
      if (!ke) {
        const prevKE = App.query(`SELECT ke.* FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
          WHERE ke.schueler_id=? AND ke.ergebnis != '' ORDER BY kt.geplant_datum DESC LIMIT 1`, [sid]);
        const prev = prevKE.length ? prevKE[0] : {};
        App.run(`INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,geprueft_kws,fehltage_gesamt,fehltage_pauschal,durchsicht_nr,
          p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,bescheinigungen_anzahl,
          f_1_2_vertragliche_regelungen,f_1_6_ausbildungsbetrieb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [tid, sid, prev.geprueft_kws||'{}', prev.fehltage_gesamt||0, prev.fehltage_pauschal||0, (prev.durchsicht_nr||0)+1,
           prev.p_1_1_ausbildungsplan||'', prev.p_1_4_auszubildende||'', prev.p_1_5_bescheinigungen||'',
           prev.bescheinigungen_anzahl||0, prev.f_1_2_vertragliche_regelungen||'', prev.f_1_6_ausbildungsbetrieb||'']);
        ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, sid])[0];
      }
      if (!ke.ergebnis || ke.ergebnis === '') {
        App.run("UPDATE kontrollergebnisse SET ergebnis='in_ordnung', pruefer=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?", [this.activePruefer || '', this.activePruefer || '', ke.id]);
        pflichtFields.forEach(pf => App.run(`UPDATE kontrollergebnisse SET ${pf}='ja' WHERE id=? AND (${pf}='' OR ${pf} IS NULL)`, [ke.id]));
        // „In Ordnung" heißt: alle Wochen bis zur Vorwoche des Kontrolltags
        // wurden gesehen → im Raster als geprüft markieren (vorhandene Codes
        // bleiben unangetastet, nur fehlende Wochen werden ergänzt)
        this._markiereGeprueftBisVorwoche(ke.id, sid);
        this._heftEingegangen(ke);
        // Das Beratungsgespräch mit dem Betrieb (§ 76) hängt nicht am Berichtsheft
        const offene = App.query("SELECT id FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig') AND COALESCE(art,'') != 'beratung_betrieb'", [sid]);
        offene.forEach(w => App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung='Automatisch erledigt – Berichtsheft bei erneuter Durchsicht in Ordnung' WHERE id=?", [todayStr(), w.id]));
        wv += offene.length;
        count++;
      }
    });
    return { count, wv };
  },
  // Alle Kalenderwochen bis zur Vorwoche des Kontrolltags als geprüft
  // markieren – derselbe Kaskaden-Mechanismus wie die O-Taste im Raster
  _markiereGeprueftBisVorwoche(keId, sid) {
    const t = App.query('SELECT geplant_datum, durchgefuehrt_datum FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
    const d = App._parseDate(t?.durchgefuehrt_datum || t?.geplant_datum || todayStr());
    if (!d) return null;
    d.setDate(d.getDate() - 7);
    const ziel = App.ajKwFuerStichtag(sid, d, App._isoKW(d));
    if (ziel) KWNav.trackSessionKW(keId, ziel.aj, ziel.kw, sid);
    return ziel;
  },
  // Erster offener (anwesender, unbewerteter) Azubi ab Position start –
  // Azubis, an denen gerade ein Kollege arbeitet, werden übersprungen; nur
  // wenn alle offenen belegt sind, wird der erste offene zurückgegeben.
  // (Zwei Prüfer landeten sonst beide auf Nr. 1 und sperrten sich gegenseitig.)
  _ersterOffenerIndex(start = -1) {
    // in der Reihenfolge der Übersicht (Gruppierung/Sortierung der Person)
    const folge = this._reihenfolge();
    const n = folge.length;
    const p0 = start >= 0 ? folge.indexOf(start) : -1;
    let ersterOffen = -1, ersterFrei = -1;
    for (let k = 1; k <= n; k++) {
      const i = folge[(p0 + k) % n];
      const s = this.currentSchuelerList[i];
      const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
      const offen = !ke || ((!ke.ergebnis || ke.ergebnis === '') && ke.anwesend !== 0);
      if (!offen) continue;
      if (ersterOffen < 0) ersterOffen = i;
      if (this.isLockedByOther(s.id) || this._imFremdenBereich(i)) continue;
      if (this._bereich && !this._imEigenenBereich(i)) { if (ersterFrei < 0) ersterFrei = i; continue; }
      return i;
    }
    // Nichts Offenes im eigenen Bereich → erster freier außerhalb, sonst erster offener
    return ersterFrei >= 0 ? ersterFrei : ersterOffen;
  },
  // ── Prüferaufteilung: „Ich nehme #von–bis" ──
  _bereich: null,
  _imEigenenBereich(i) { return !this._bereich || (i + 1 >= this._bereich.von && i + 1 <= this._bereich.bis); },
  _imFremdenBereich(i) {
    if (this._bereich && this._imEigenenBereich(i)) return false;
    if ((App._otherPositions || []).some(p => p.terminId === this.currentTerminId && p.bereich && i + 1 >= p.bereich.von && i + 1 <= p.bereich.bis)) return true;
    // Aufteilung aus der DB (auch ohne Positionsdateien, z.B. offline)
    const auft = App.terminAufteilung(this.currentTerminId);
    return Object.entries(auft).some(([name, b]) => name !== this.activePruefer && Array.isArray(b) && i + 1 >= b[0] && i + 1 <= b[1]);
  },
  setzeBereich(bereich) {
    const n = this.currentSchuelerList.length;
    if (bereich) {
      const von = Math.max(1, Math.min(n, parseInt(bereich.von) || 1));
      const bis = Math.max(von, Math.min(n, parseInt(bereich.bis) || n));
      this._bereich = { von, bis };
      App.toast(`Ihr Bereich: #${von}–${bis} – Kollegen überspringen diese Azubis`, 'success');
    } else {
      this._bereich = null;
    }
    const pruefer = this.activePruefer || '';
    // In der DB festhalten – so gilt die Aufteilung auch offline und nach Neustart
    if (pruefer && !App.demoMode) App.terminAufteilungSetzen(this.currentTerminId, pruefer, this._bereich);
    if (pruefer && App.dirHandle && !App.demoMode) {
      const s = this._viewMode === 'einzeln' ? this.currentSchuelerList[this.currentIndex] : null;
      App._writePositionFile(pruefer, this.currentTerminId, s ? s.id : null, s ? s.nachname : '', this._posSeit || Date.now(), this._bereich);
    }
    if (this._viewMode === 'uebersicht') this.renderUebersicht();
  },
  setzeBereichAusEingabe() {
    const von = parseInt(document.getElementById('bereichVon')?.value);
    const bis = parseInt(document.getElementById('bereichBis')?.value);
    if (!von && !bis) return this.setzeBereich(null);
    this.setzeBereich({ von: von || 1, bis: bis || this.currentSchuelerList.length });
  },
  // ── Ergebnis per Tastenkürzel (Shift+1–6, Shift+0 = zurücksetzen) ──
  ERGEBNIS_OPTIONEN: [
    { val: 'in_ordnung', label: 'Berichtsheft war in Ordnung' },
    { val: 'nachholung_naechste_durchsicht', label: 'Fehlende Berichte/Unterschriften bis nächste Durchsicht nachholen' },
    { val: 'sachberichte_wetter_email', label: 'Erfahrungsberichte wegen Wetter per E-Mail senden' },
    { val: 'berichte_bis_termin_email', label: 'Berichte bis Termin per E-Mail senden' },
    { val: 'persoenliche_vorlage_rp', label: 'Persönliche Vorlage im RP Freiburg' },
    { val: 'post_an_rp', label: 'Per Post ans RP Freiburg senden' },
  ],
  // Befund + Nachweisweg (Logik-Audit Paket 4): ⇧0 zurücksetzen · ⇧1 In
  // Ordnung · ⇧2 Mängel (Weg bleibt bzw. „nächste Durchsicht“) · ⇧3–6 Weg
  // (nächste Durchsicht, E-Mail, Post, persönlich) – setzt zugleich „Mängel“.
  // Gespeichert wird weiterhin der alte Ergebniswert (App.ergebnisAus).
  KURZ_WEGE: { 3: 'naechste_durchsicht', 4: 'email', 5: 'post', 6: 'persoenlich' },
  setzeErgebnisKurz(n) {
    if (this._viewMode !== 'einzeln' || !this.currentTerminId) return;
    if (this.currentLock) return; // Kollege bearbeitet diesen Azubi – Tastatur darf die Sperre nicht umgehen
    if (n === 0) { this.setzeBefund(''); App.toast('Ergebnis: zurückgesetzt', 'info'); return; }
    if (n === 1) { this.setzeBefund('ok'); return; }
    if (n === 2) { this.setzeBefund('maengel'); return; }
    const weg = this.KURZ_WEGE[n];
    if (weg) this.setzeWeg(weg);
  },
  _aktuellesErgebnis() {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return '';
    return App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id]) || '';
  },
  setzeBefund(befund) {
    const alt = App.befundAus(this._aktuellesErgebnis());
    const weg = alt.weg || 'naechste_durchsicht';
    const wert = App.ergebnisAus(befund, weg);
    this._leisteAnzeigen(befund, weg);
    this.saveField('ergebnis', wert);
    if (befund) App.toast(`Ergebnis: ${befund === 'ok' ? 'Berichtsheft in Ordnung' : 'Mängel – Nachweis ' + (App.WEGE.find(w => w.val === weg) || App.WEGE[0]).label}`, 'info');
  },
  setzeWeg(weg) {
    const wert = App.ergebnisAus('maengel', weg);
    this._leisteAnzeigen('maengel', weg);
    this.saveField('ergebnis', wert);
    App.toast(`Nachweis ${(App.WEGE.find(w => w.val === weg) || App.WEGE[0]).label}`, 'info');
  },
  // Leiste ohne Neuzeichnen nachführen (Radio, Weg-Auswahl, Sichtbarkeit)
  _leisteAnzeigen(befund, weg) {
    const radio = document.querySelector(`input[name="ergebnis"][data-befund="${befund}"]`);
    if (radio) radio.checked = true;
    const sel = document.getElementById('keWeg');
    if (sel) { sel.value = weg; sel.style.display = befund === 'maengel' ? '' : 'none'; }
    const lbl = document.getElementById('keWegLabel');
    if (lbl) lbl.style.display = befund === 'maengel' ? '' : 'none';
  },
  // ── Zur heutigen Kalenderwoche springen (Taste J) ──
  springeZuAktuellerKW() {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return null;
    const heute = new Date();
    const ziel = App.ajKwFuerStichtag(s.id, heute, App._isoKW(heute));
    if (!ziel) return null;
    const jahrNr = App.jahrNr(s.id, ziel.aj, ziel.kw);
    if (this._ajZustand.get(jahrNr) === false) { this._ajZustand.set(jahrNr, true); this.renderSchueler(); }
    const cell = document.querySelector(`.kw-cell[data-aj="${ziel.aj}"][data-kw="${ziel.kw}"]`);
    if (cell && cell.focus) { try { cell.scrollIntoView({ block: 'center' }); } catch(e) {} cell.focus(); }
    return ziel;
  },
  // ── Frühere Ausbildungsjahre einklappen ──
  _ajZustand: new Map(),
  toggleAJ(aj, auf) {
    this._ajZustand.set(aj, !!auf);
    this.renderSchueler();
  },
  // Abgeschlossene Kontrolle: vor Änderungen einmalig bestätigen lassen.
  // Liefert sofort true, wenn nichts zu fragen ist. Sonst öffnet sich die
  // Rückfrage, die Funktion liefert false, und nach „Trotzdem ändern“ läuft
  // `weiter()` (die abgebrochene Aktion) erneut; bei Abbruch wird die
  // Einzelansicht neu gezeichnet, damit verworfene Eingaben verschwinden.
  _pruefeAbgeschlossen(weiter) {
    const t = App.query('SELECT status, durchgefuehrt_datum FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
    if (!t || t.status !== 'durchgefuehrt') return true;
    if (this._abgeschlossenBestaetigt === this.currentTerminId) return true;
    const tid = this.currentTerminId;
    const text = `Diese Kontrolle ist abgeschlossen (Archiv-Bögen vom ${formatDate(t.durchgefuehrt_datum) || '–'} vorhanden).\nÄnderungen wirken ab jetzt vom archivierten Stand ab. Trotzdem ändern?`;
    if (!App.dialogeImDom()) {
      // Sandkasten ohne DOM: synchron entscheiden (Tests stellen confirm)
      if (typeof confirm === 'function' && !confirm(text)) return false;
      this._abgeschlossenBestaetigt = tid;
      return true;
    }
    if (this._abgeschlossenFrage) return false; // Rückfrage steht schon
    this._abgeschlossenFrage = App.confirm(text, { titel: 'Abgeschlossene Kontrolle', ok: 'Trotzdem ändern' }).then(ok => {
      this._abgeschlossenFrage = null;
      if (this.currentTerminId !== tid) return;
      if (ok) { this._abgeschlossenBestaetigt = tid; if (weiter) weiter(); }
      else if (this._viewMode === 'einzeln') this.renderSchueler();
    });
    return false;
  },
  // Nächsten Azubi ohne Ergebnis (und anwesend) öffnen
  nextOffen(vonUebersicht) {
    const tid = this.currentTerminId;
    const n = this.currentSchuelerList.length;
    if (!n) return;
    const i = this._ersterOffenerIndex(vonUebersicht ? -1 : this.currentIndex);
    if (i >= 0) {
      if (!vonUebersicht) this.saveAndRelease();
      this.currentIndex = i;
      this._viewMode = 'einzeln';
      this.enterSchüler();
      return;
    }
    App.toast('Alle anwesenden Azubis sind bewertet – zurück zur Übersicht', 'success');
    if (!vonUebersicht) this.saveAndRelease();
    this._viewMode = 'uebersicht';
    this.renderUebersicht();
  },

  // Quick toggle anwesend from overview table
  quickToggleAnwesend(schuelerId, checked) {
    let ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId])[0];
    if (!ke) return;
    App.run(`UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`,
      [checked ? 1 : 0, this.activePruefer || '', ke.id]);
    this.renderUebersicht();
  },

  // Quick toggle any checkbox field (zulassung_ap, pruefungsausschuss)
  quickToggleField(schuelerId, field, checked) {
    const allowed = ['zulassung_ap','pruefungsausschuss'];
    if (!allowed.includes(field)) return;
    let ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId])[0];
    if (!ke) return;
    App.run(`UPDATE kontrollergebnisse SET ${field}=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`,
      [checked ? 1 : 0, this.activePruefer || '', ke.id]);
    this.renderUebersicht();
  },

  // Berichtsheft-Voraussetzung „erfüllt“ setzen oder abwählen. Fehlen
  // Voraussetzungen nach § 43 BBiG, bleibt das Setzen möglich (Einzelfall-
  // entscheidung, z. B. durch den Prüfungsausschuss nach § 46 Abs. 1 BBiG) –
  // aber nur nach einer Meldung der fehlenden Punkte und mit Begründung, die
  // als eigene Zeile in die Bemerkung geht. Prüfungsausschuss und Zulassung
  // schließen sich nicht mehr aus: der Ausschuss kann zulassen.
  ZULASSUNG_TROTZ_PREFIX: '[Zulassung trotz Abweichung]',
  async toggleZulassung(schuelerId, checked) {
    let ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId])[0];
    if (!ke) return;
    if (checked) {
      const s = this.currentSchuelerList.find(x => x.id === schuelerId) || App.query('SELECT * FROM schueler WHERE id=?', [schuelerId])[0];
      const befund = s ? this.zulassungsBefund(s, ke) : { ok: true, gruende: [] };
      if (!befund.ok) {
        const ok = await App.confirm(this.zulassungsMeldung(befund) + '\n\nTrotzdem als zugelassen markieren? Das ist eine Einzelfallentscheidung (z. B. des Prüfungsausschusses nach § 46 Abs. 1 BBiG) und braucht eine Begründung.', { titel: 'Zulassungsvoraussetzungen nicht erfüllt', ok: 'Trotzdem zulassen', gefaehrlich: true });
        if (!ok) { this.renderUebersicht(); return; }
        const grund = await App.prompt('Begründung der Zulassung trotz fehlender Voraussetzungen (erscheint in der Bemerkung und im Bogen):', { titel: 'Zulassung trotz Abweichung', platzhalter: 'z.B. Entscheidung des Prüfungsausschusses vom …, Fehlzeiten durch Krankheit ohne Gefährdung des Ausbildungsziels' });
        if (grund === null || !grund.trim()) { App.toast('Ohne Begründung keine Zulassung trotz Abweichung', 'warning'); this.renderUebersicht(); return; }
        const bem = (ke.bemerkung || '').trim();
        const zeile = `${this.ZULASSUNG_TROTZ_PREFIX} ${grund.trim()}`;
        if (!bem.includes(zeile)) App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [bem ? bem + '\n' + zeile : zeile, ke.id]);
      }
    }
    // Manuelles Abwählen DAUERHAFT merken (DB-Spalte, nicht nur im Speicher):
    // sonst setzt die Automatik sie nach einem Reload – oder beim Kollegen,
    // der dieselbe Übersicht öffnet – kommentarlos wieder auf 1.
    App.run('UPDATE kontrollergebnisse SET zulassung_manuell=? WHERE id=?', [checked ? 0 : 1, ke.id]);
    App.run('UPDATE kontrollergebnisse SET zulassung_ap=?, geaendert_am=datetime(\'now\',\'localtime\'), geaendert_von=? WHERE id=?',
      [checked ? 1 : 0, this.activePruefer || '', ke.id]);
    this.renderUebersicht();
  },

  // Prüfungsausschuss: dem Ausschuss zur Entscheidung vorgelegt (§ 46 Abs. 1
  // Satz 2 BBiG). Lässt eine gesetzte Zulassung stehen (der Ausschuss kann
  // trotz Abweichung zulassen – dann stehen beide Marken).
  async togglePA(schuelerId, checked) {
    let ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId])[0];
    if (!ke) return;
    if (checked) {
      // Übergabe an den Prüfungsausschuss braucht eine Begründung (steht in der Bemerkung)
      const grund = await App.prompt('Begründung für die Übergabe an den Prüfungsausschuss (erscheint in der Bemerkung und im Bogen):', { titel: 'Prüfungsausschuss', platzhalter: 'z.B. Berichtsheft trotz zweifacher Aufforderung nicht vorgelegt' });
      if (grund === null) { this.renderUebersicht(); return; }
      if (grund.trim()) {
        const bem = (ke.bemerkung || '').trim();
        const zeile = `[PA] ${grund.trim()}`;
        if (!bem.includes(zeile)) App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [bem ? bem + '\n' + zeile : zeile, ke.id]);
      }
    }
    App.run('UPDATE kontrollergebnisse SET pruefungsausschuss=?, geaendert_am=datetime(\'now\',\'localtime\'), geaendert_von=? WHERE id=?',
      [checked ? 1 : 0, this.activePruefer || '', ke.id]);
    this.renderUebersicht();
  },

  printUebersicht(terminIdOverride) {
    const terminId = terminIdOverride || this.currentTerminId;
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!termin) return;
    const klassen = App.getTerminKlassen(terminId);
    const klassenStr = klassen.map(k => k.klassenbezeichnung).join(' + ');
    const frAj = App.formatTerminFrAj(terminId);
    const isEinsendung = termin.typ === 'einsendung';
    const ortBs = App.getTerminSchule(terminId);
    const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : (isEinsendung ? 'Einsendung' : '–'));
    if (!terminIdOverride) this._stammdatenAuffrischen();
    const schueler = terminIdOverride ? App.getTerminSchueler(terminId) : this.currentSchuelerList;
    const alleKE = {};
    App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=?', [terminId]).forEach(ke => { alleKE[ke.schueler_id] = ke; });

    const eLbl = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung',sachberichte_wetter_email:'E-Mail (Wetter)',berichte_bis_termin_email:'E-Mail (Berichte)',persoenliche_vorlage_rp:'Vorlage RP',post_an_rp:'Post RP'};
    let anw = 0, ok = 0, mg = 0, pa = 0, zul = 0;

    const rows = schueler.map((s, i) => {
      const ke = alleKE[s.id] || {};
      const isAnw = ke.anwesend !== 0;
      const isDone = ke.ergebnis && ke.ergebnis !== '';
      const isPA = ke.pruefungsausschuss === 1;
      const isZul = ke.zulassung_ap === 1;
      if (isAnw) anw++;
      if (ke.ergebnis === 'in_ordnung') ok++;
      if (isDone && ke.ergebnis !== 'in_ordnung') mg++;
      if (isPA) pa++;
      if (isZul) zul++;
      const befund = this.zulassungsBefund(s, ke);
      const fehl = befund.fz.gesamt;
      const fehlPct = befund.fz.prozentBisher;
      const fehlWarn = befund.fehlWarn;
      const pflOK = befund.pflichtOK;
      const trotz = isZul && !befund.ok;
      const bg = isPA ? '#fde0dc' : !isAnw ? '#f5f0eb' : isDone && ke.ergebnis !== 'in_ordnung' ? '#fde8e6' : isDone && ke.ergebnis === 'in_ordnung' ? '#e8f5e9' : '#fff';
      return `<tr style="background:${bg}${isPA ? ';border-left:3px solid #c0392b' : ''}">
        <td style="text-align:center">${i+1}</td>
        <td><strong>${esc(s.nachname)}</strong>, ${esc(s.vorname)}${isPA ? ' <b style="color:#c0392b">PA</b>' : ''}</td>
        <td style="font-size:12px">${esc(App.schulklasseNormal(s.schulklasse))}</td>
        <td style="font-size:12px">${esc(s.ausbildungsstaette || '–')}</td>
        <td style="text-align:center">${isAnw ? '✓' : '–'}</td>
        <td>${isDone ? (eLbl[ke.ergebnis] || ke.ergebnis || '–') : (ke.heft_form === 'digital_offen' ? 'wird digital nachgereicht' : '')}${ke.heft_form === 'digital' ? ' <span style="font-size:12px;color:#555">(digital)</span>' : ''}</td>
        <td style="text-align:center;${fehlWarn ? 'color:red;font-weight:bold' : ''}">${fehl} <span style="font-size:12px">(${fehlPct.toFixed(0)}%)</span></td>
        <td style="text-align:center">${pflOK ? '✓' : '–'}</td>
        <td style="text-align:center;color:${isZul ? (trotz ? '#b7791f' : '#27ae60') : '#999'};font-weight:${isZul ? '700' : '400'}">${isZul ? (trotz ? '✓ trotz Abw.' : '✓') : '–'}</td>
        <td style="text-align:center;color:${isPA ? '#c0392b' : '#999'};font-weight:${isPA ? '700' : '400'}">${isPA ? '⚠︎ PA' : '–'}</td>
        <td style="font-size:12px">${ke.heft_notiz ? `<em>Notiz: ${esc(ke.heft_notiz)}</em>${ke.bemerkung ? '<br>' : ''}` : ''}${esc(ke.bemerkung || '')}</td>
      </tr>`;
    });
    // Dieselbe Gruppierung und Sortierung wie in der Übersicht (je Person gemerkt)
    const ordnung = this.uebOrdnung();
    const gruppen = this._uebGruppen(schueler, terminId);
    const tabelle = gruppen.map(g => (ordnung.gruppe ? `<tr><td colspan="11" style="background:#eee;font-weight:bold;padding:5px 6px">${esc(g.label)} (${g.indizes.length})</td></tr>` : '') + g.indizes.map(i => rows[i]).join('')).join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Übersicht ${isEinsendung ? 'Einsendung' : klassenStr} – ${formatDate(termin.geplant_datum)}</title>
    <style>
      body { font-family: Arial, sans-serif; font-size:12px; margin: 15mm; color: #333; }
      h1 { font-size: 16px; color: #2d5016; margin: 0 0 4px 0; }
      .sub { font-size:12px; color: #666; margin-bottom: 12px; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      th { background: #2d5016; color: white; padding: 5px 6px; font-size:12px; text-align: left; }
      td { padding: 4px 6px; border-bottom: 1px solid #ddd; vertical-align: top; }
      .stats { display: flex; gap: 16px; margin: 8px 0 4px 0; font-size:12px; }
      .stats span { padding: 3px 8px; border-radius: 4px; }
      @media print { body { margin: 10mm; } }
    </style></head><body>
    <h1>Berichtsheftkontrolle – ${esc(schule)}</h1>
    <div class="sub">${esc(frAj)} · ${formatDate(termin.geplant_datum)} KW${getKW(termin.geplant_datum)} · Prüfer: ${esc(termin.pruefer || '')}</div>
    <div class="stats">
      <span style="background:#e8f5e9">✓ ${ok} i.O.</span>
      <span style="background:${mg ? '#fde8e6' : '#f5f5f5'}">✗ ${mg} beanstandet</span>
      <span style="background:#f5f5f5">${anw}/${schueler.length} anwesend</span>
      ${zul ? `<span style="background:#e8f5e9;font-weight:bold">${svgIcon('abschluss', 12)} ${zul} Voraussetzung erfüllt</span>` : ''}
      ${pa ? `<span style="background:#fde8e6;color:#c0392b;font-weight:bold">⚠︎ ${pa} Prüfungsausschuss</span>` : ''}
    </div>
    <table>
      <thead><tr><th>#</th><th>Name</th><th title="Klasse an der Berufsschule">Klasse</th><th>Betrieb</th><th title="Anwesend bei Durchsicht">Anw.</th><th>Ergebnis</th><th title="Fehltage gesamt (ohne Urlaub) und Anteil an der bisherigen Ausbildungszeit">Fehl.</th><th title="Pflichtteile 1.1 und 1.5 vollständig">Pfl.</th><th title="Berichtsheft-Voraussetzung für die Zulassung erfüllt (§ 43 Abs. 1 Nr. 2 BBiG)">Zul.</th><th title="Prüfungsausschuss (§ 46 BBiG)">PA</th><th>Bemerkung</th></tr></thead>
      <tbody>${tabelle}</tbody>
    </table>
    <div style="margin-top:16px;font-size:12px;color:#999;border-top:1px solid #ddd;padding-top:4px">
      Regierungspräsidium Freiburg · Abt. 3 · Ref. 31 · Erstellt: ${new Date().toLocaleDateString('de-DE')}
    </div>
    </body></html>`;

    const w = window.open('', '_blank');
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  },

  quickSetAllAnwesend(anwesend) {
    const count = this.currentSchuelerList.length;
    const label = anwesend ? 'anwesend' : 'abwesend';
    // Keine Rückfrage: ist mit einem Klick rückgängig zu machen
    this.currentSchuelerList.forEach(s => {
      App.run(`UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE kontrolltermin_id=? AND schueler_id=?`,
        [anwesend ? 1 : 0, this.activePruefer || '', this.currentTerminId, s.id]);
    });
    this.renderUebersicht();
    App.toast(`Alle ${count} als ${label} markiert`, 'success');
  },

  // ══════════════════════════════════════
  //  SCHÜLER ZUR KONTROLLE HINZUFÜGEN
  // ══════════════════════════════════════
  showAddSchueler() {
    // Get ALL active students (unfiltered!) NOT already in this kontrolle
    const existingIds = this.currentSchuelerList.map(s => s.id);
    const allSchueler = App.query(`SELECT s.*, k.klassenbezeichnung, bs.name as schule, j.bezeichnung as jahrgang
      FROM schueler s
      LEFT JOIN klassen k ON s.klasse_id=k.id
      LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id
      LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
      WHERE s.aktiv=1 ORDER BY s.nachname, s.vorname`);
    const available = allSchueler.filter(s => !existingIds.includes(s.id));

    // Get ALL klassen + fachrichtungen (unfiltered for manual entry)
    const klassen = App.query(`SELECT k.*, bs.name as schule FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id ORDER BY bs.name, k.klassenbezeichnung`);
    const fachrichtungen = App.query(`SELECT * FROM fachrichtungen ORDER BY bezeichnung`);
    const jahrgaenge = App.query('SELECT * FROM abschlussjahrgaenge ORDER BY jahr DESC');

    App.openModal('Azubi zur Kontrolle hinzufügen', `
      <!-- Tab buttons -->
      <div style="display:flex;gap:4px;margin-bottom:12px;border-bottom:2px solid var(--clr-sand);padding-bottom:8px">
        <button class="btn btn-sm" id="tabExisting" style="background:var(--clr-forest);color:var(--clr-white)" onclick="document.getElementById('panelExisting').style.display='';document.getElementById('panelNew').style.display='none';this.style.background='var(--clr-forest)';this.style.color='white';document.getElementById('tabNew').style.background='var(--clr-warm)';document.getElementById('tabNew').style.color='var(--clr-text)'">
          Vorhandener Azubi
        </button>
        <button class="btn btn-sm" id="tabNew" style="background:var(--clr-warm);color:var(--clr-text)" onclick="document.getElementById('panelNew').style.display='';document.getElementById('panelExisting').style.display='none';this.style.background='var(--clr-forest)';this.style.color='white';document.getElementById('tabExisting').style.background='var(--clr-warm)';document.getElementById('tabExisting').style.color='var(--clr-text)'">
          Neuer Azubi (manuell)
        </button>
      </div>

      <!-- Panel 1: Vorhandener Azubi suchen -->
      <div id="panelExisting">
        <div class="form-group">
          <label>Azubi suchen (Name, Betrieb, Klasse, Jahrgang)</label>
          <input class="form-control" id="addSchuelerSearch" type="text" placeholder="Mind. 2 Buchstaben eingeben…" oninput="KontrolleHandler._liveSearchSchueler(this.value)" autofocus>
        </div>
        <div id="addSchuelerResults" style="max-height:250px;overflow-y:auto;border:1px solid var(--clr-sand);border-radius:var(--radius)">
          <p style="padding:16px;color:var(--clr-text-light);text-align:center;font-size:13px">Suchbegriff eingeben um in <strong>allen ${available.length} verfügbaren Azubis</strong> zu suchen</p>
        </div>
        <p id="addSchuelerCount" style="font-size:12px;color:var(--clr-text-light);margin-top:6px">${available.length} Azubis verfügbar (nicht in dieser Kontrolle)</p>
      </div>

      <!-- Panel 2: Neuer Azubi manuell anlegen -->
      <div id="panelNew" style="display:none">
        <p style="font-size:12px;color:var(--clr-amber);margin-bottom:10px">⚠︎ Der Azubi wird dauerhaft in die Datenbank aufgenommen und kann danach auch bei zukünftigen Kontrollen verwendet werden.</p>
        <div class="form-row">
          <div class="form-group"><label>Nachname *</label><input class="form-control" id="newSchNachname" required></div>
          <div class="form-group"><label>Vorname *</label><input class="form-control" id="newSchVorname" required></div>
        </div>
        <div class="form-group">
          <label>Ausbildungsstätte (Betrieb)</label>
          <input class="form-control" id="newSchBetrieb" placeholder="z.B. Gartenbau Schmidt GmbH">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Fachrichtung</label>
            <select class="form-control" id="newSchFR">
              <option value="">– Optional –</option>
              ${fachrichtungen.map(f => `<option value="${f.id}">${esc(f.bezeichnung)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label>Jahrgang</label>
            <select class="form-control" id="newSchJG">
              ${jahrgaenge.map(j => `<option value="${j.id}" ${j.aktiv ? 'selected' : ''}>${esc(j.bezeichnung)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label>Klasse zuordnen</label>
          <select class="form-control" id="newSchKlasse">
            <option value="">– Keine Klasse –</option>
            ${klassen.map(k => `<option value="${k.id}">${esc(k.schule)} – ${esc(k.klassenbezeichnung)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Ausbildungsbeginn</label><input type="date" class="form-control" id="newSchBeginn"></div>
          <div class="form-group"><label>Ausbildungsende</label><input type="date" class="form-control" id="newSchEnde"></div>
        </div>
        <div class="form-group"><label>iBykus-Ident (optional)</label><input class="form-control" id="newSchIbykus" placeholder="BAV-Nummer"></div>
        <div class="form-row">
          <div class="form-group"><label>☎︎ Telefon</label><input class="form-control" id="newSchTelefon" placeholder="Mobil/Festnetz"></div>
          <div class="form-group"><label>✉︎ E-Mail</label><input class="form-control" id="newSchEmail" placeholder="azubi@email.de"></div>
        </div>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-primary" onclick="KontrolleHandler.doAddNewSchueler()">Neuen Azubi anlegen + hinzufügen</button>`);
  },

  ADD_TREFFER_MAX: 50,
  _liveSearchSchueler(query) {
    const q = query.trim();
    const container = document.getElementById('addSchuelerResults');
    const countEl = document.getElementById('addSchuelerCount');
    if (!container) return;

    if (q.length < 2) {
      const total = App.scalar("SELECT COUNT(*) FROM schueler WHERE aktiv=1") || 0;
      container.innerHTML = `<p style="padding:16px;color:var(--clr-text-light);text-align:center;font-size:13px">Mind. 2 Buchstaben eingeben um in <strong>${total} Azubis</strong> zu suchen</p>`;
      if (countEl) countEl.textContent = '';
      return;
    }

    // Live DB search across ALL active students
    const existingIds = this.currentSchuelerList.map(s => s.id);
    // Tolerant gegen Groß/Klein, Umlaute und ß („weiss“ findet „Weiß“, „ärmel“
    // findet „Ärmel“); Nachname zuerst. Erst filtern, dann kürzen – die frühere
    // Grenze (50 Zeilen nach Namen sortiert) schnitt Namen mit W ab.
    const alleAzubis = App.query(`SELECT s.*, k.klassenbezeichnung, bs.name as schule, j.bezeichnung as jahrgang
      FROM schueler s
      LEFT JOIN klassen k ON s.klasse_id=k.id
      LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id
      LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
      ORDER BY s.nachname, s.vorname`);
    const felder = s => [s.ausbildungsstaette, s.klassenbezeichnung, s.schule, s.jahrgang, s.ibykus_id];
    const results = App.azubiSuche(alleAzubis.filter(s => s.aktiv), q, felder);
    const gesamt = results.filter(s => !existingIds.includes(s.id));
    const available = gesamt.slice(0, this.ADD_TREFFER_MAX);

    if (!available.length) {
      const drin = results.length - gesamt.length;
      const inaktiv = App.azubiSuche(alleAzubis.filter(s => !s.aktiv), q, felder).length;
      container.innerHTML = `<p style="padding:16px;color:var(--clr-text-light);text-align:center">Keine Treffer für "${esc(q)}"${drin ? ` – ${drin} bereits in dieser Durchsicht` : ''}${inaktiv ? ` – ${inaktiv} inaktive${inaktiv === 1 ? 'r' : ''} Azubi mit diesem Namen (in den Stammdaten wieder aktiv setzen)` : ''}</p>`;
    } else {
      container.innerHTML = available.map(s => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 10px;border-bottom:1px solid var(--clr-sand);cursor:pointer;font-size:13px"
             onclick="KontrolleHandler.addExistingSchueler(${s.id})">
          <div>
            <strong>${esc(s.nachname)}, ${esc(s.vorname)}</strong>
            <span style="color:var(--clr-text-light);font-size:12px;margin-left:6px">${esc(s.ausbildungsstaette||'')} · ${esc(s.klassenbezeichnung||'')} · ${esc(s.schule||'')}${s.jahrgang ? ' · '+esc(s.jahrgang) : ''}</span>
          </div>
          <button class="btn btn-sm btn-success" style="padding:2px 10px;font-size:12px;flex-shrink:0" onclick="event.stopPropagation();KontrolleHandler.addExistingSchueler(${s.id})">+</button>
        </div>
      `).join('');
    }
    if (countEl) countEl.textContent = `${gesamt.length} Treffer${gesamt.length > available.length ? ` (${available.length} angezeigt – Suche verfeinern)` : ''}`;
  },

  // Add existing student from another class to this kontrolle
  addExistingSchueler(schuelerId) {
    // Check not already added
    if (this.currentSchuelerList.find(s => s.id === schuelerId)) {
      return App.toast('Azubi ist bereits in dieser Kontrolle', 'warning');
    }
    // Create kontrollergebnis for this student + termin
    const existing = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId]);
    if (!existing.length) {
      // Carry forward from previous completed Kontrolle
      const prevKE = App.query(`SELECT ke.*
        FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
        WHERE ke.schueler_id=? AND ke.ergebnis != '' ORDER BY kt.geplant_datum DESC LIMIT 1`, [schuelerId]);
      const prev = prevKE.length ? prevKE[0] : {};
      App.run(`INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,geprueft_kws,fehltage_gesamt,fehltage_pauschal,durchsicht_nr,
        p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,bescheinigungen_anzahl,
        f_1_2_vertragliche_regelungen,f_1_6_ausbildungsbetrieb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [this.currentTerminId, schuelerId,
         prev.geprueft_kws || '{}',
         prev.fehltage_gesamt || 0, prev.fehltage_pauschal || 0,
         (prev.durchsicht_nr || 0) + 1,
         prev.p_1_1_ausbildungsplan || '',
         prev.p_1_4_auszubildende || '',
         prev.p_1_5_bescheinigungen || '',
         prev.bescheinigungen_anzahl || 0,
         prev.f_1_2_vertragliche_regelungen || '',
         prev.f_1_6_ausbildungsbetrieb || '']);
    }
    // Auch als Einzel-Zuordnung an den Termin binden: Ohne diesen Eintrag
    // fehlte der Azubi in allen Termin-Exporten (PDF, Seriendruck, Gesamtpaket)
    // und die nächste Termin-Bearbeitung löschte sein Ergebnis als "verwaist".
    App.run('INSERT OR IGNORE INTO kontrolltermin_schueler (kontrolltermin_id, schueler_id) VALUES (?,?)', [this.currentTerminId, schuelerId]);
    // Reload student list (now includes the extra student via KE)
    const s = App.query('SELECT * FROM schueler WHERE id=?', [schuelerId])[0];
    // Gleiche Reihenfolge wie bei den Kollegen (Prüferaufteilung „#von–bis“ meint sonst je Rechner andere Personen)
    try { this.currentSchuelerList = App.getTerminSchueler(this.currentTerminId); } catch(e) { this.currentSchuelerList.push(s); }
    if (!this.currentSchuelerList.some(x => x.id === schuelerId)) this.currentSchuelerList.push(s);
    App.closeModal();
    this.renderUebersicht();
    App.toast(`${s.nachname}, ${s.vorname} zur Kontrolle hinzugefügt`, 'success');
  },

  // Remove a student from this kontrolle
  async removeSchueler(schuelerId) {
    const s = this.currentSchuelerList.find(s => s.id === schuelerId);
    if (!s) return;
    const name = `${s.nachname}, ${s.vorname}`;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId])[0];
    const hasDaten = ke && ke.ergebnis && ke.ergebnis !== '';
    const ausKlasse = App.getTerminKlassenIds(this.currentTerminId).includes(s.klasse_id);
    const msg = (hasDaten
      ? `${name} aus dieser Kontrolle entfernen?\n\nAchtung: Für diesen Azubi liegt bereits ein Ergebnis vor (${ke.ergebnis}). Dieses wird gelöscht!`
      : `${name} aus dieser Kontrolle entfernen?`)
      + (ausKlasse ? '\n\nHinweis: Der Azubi gehört zu einer Klasse dieses Termins und erscheint beim nächsten Laden wieder (ohne Ergebnis).' : '');
    if (!(await App.confirm(msg, { titel: 'Azubi entfernen', ok: 'Entfernen', gefaehrlich: true }))) return;
    // Alles, was am Kontrollergebnis hängt, mit entfernen – eine verwaiste offene
    // Wiedervorlage führte beim erneuten Hinzufügen zu einer zweiten
    if (ke) {
      ['DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=?)',
       'DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=?',
       'DELETE FROM kw_maengel WHERE kontrollergebnis_id=?',
       'DELETE FROM durchsicht_snapshots WHERE kontrollergebnis_id=?'].forEach(q => { try { App.run(q, [ke.id]); } catch(e) {} });
    }
    // Delete kontrollergebnis for this termin+student
    App.run('DELETE FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId]);
    // Also remove from kontrolltermin_schueler (if individually linked)
    App.run('DELETE FROM kontrolltermin_schueler WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, schuelerId]);
    // Remove from in-memory list + adjust index
    this.currentSchuelerList = this.currentSchuelerList.filter(s => s.id !== schuelerId);
    if (this.currentIndex >= this.currentSchuelerList.length && this.currentIndex > 0) this.currentIndex--;
    this.renderUebersicht();
    App.toast(`${name} aus Kontrolle entfernt`, 'info');
  },

  // Create new student and add to this kontrolle
  async doAddNewSchueler() {
    const nachname = document.getElementById('newSchNachname')?.value?.trim();
    const vorname = document.getElementById('newSchVorname')?.value?.trim();
    if (!nachname || !vorname) return App.toast('Nachname und Vorname sind Pflichtfelder', 'error');

    const betrieb = document.getElementById('newSchBetrieb')?.value?.trim() || '';
    const frId = parseInt(document.getElementById('newSchFR')?.value) || null;
    const jgId = parseInt(document.getElementById('newSchJG')?.value) || null;
    const klasseId = parseInt(document.getElementById('newSchKlasse')?.value) || null;
    const beginn = document.getElementById('newSchBeginn')?.value || '';
    const ende = document.getElementById('newSchEnde')?.value || '';
    const ibykus = document.getElementById('newSchIbykus')?.value?.trim() || '';
    const telefon = document.getElementById('newSchTelefon')?.value?.trim() || '';
    const email = document.getElementById('newSchEmail')?.value?.trim() || '';

    // Check for duplicates
    const dup = App.query('SELECT id FROM schueler WHERE nachname=? AND vorname=? AND jahrgang_id=?', [nachname, vorname, jgId]);
    if (dup.length) {
      if (!(await App.confirm(`Ein Azubi "${nachname}, ${vorname}" existiert bereits. Trotzdem neu anlegen?`, { titel: 'Azubi anlegen', ok: 'Trotzdem anlegen' }))) return;
    }

    // Insert into schueler table
    App.run(`INSERT INTO schueler (nachname,vorname,ausbildungsstaette,fachrichtung_id,klasse_id,jahrgang_id,ausbildungsbeginn,ausbildungsende,ibykus_id,telefon,email,aktiv) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
      [nachname, vorname, betrieb, frId, klasseId, jgId, beginn, ende, ibykus, telefon, email]);
    const newId = App.scalar('SELECT last_insert_rowid()');

    // Add to this kontrolle
    this.addExistingSchueler(newId);
    App.toast(`${nachname}, ${vorname} neu angelegt und zur Kontrolle hinzugefügt`, 'success');
  },

  // Wie weit ist das Heft lückenlos kontrolliert? Eine Woche zählt als
  // kontrolliert, wenn sie geprüft ist (früher oder in dieser Durchsicht) oder
  // einen Eintrag trägt (Mangel, behoben, Fehltage). Gezählt werden die aktiven
  // Wochen vom Ausbildungsbeginn bis heute.
  // → { bis: Zelle|null, bisText, lueckenlos, geprueft, faellig, luecken }
  geprueftStand(sid, keId) {
    const info = App.rasterInfo(sid);
    if (!info || !info.wochen || !info.wochen.length) return null;
    const kwData = new Map();
    App.query('SELECT ausbildungsjahr aj, kalenderwoche kw, maengel_codes, behobene_codes, fehltage, geprueft FROM kw_status WHERE schueler_id=?', [sid])
      .forEach(r => kwData.set(r.aj + '_' + r.kw, r));
    let sess = {}, tDatum = '';
    if (keId) {
      const k = App.query('SELECT ke.geprueft_kws, kt.geplant_datum FROM kontrollergebnisse ke LEFT JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id WHERE ke.id=?', [keId])[0] || {};
      try { sess = JSON.parse(k.geprueft_kws || '{}'); } catch(e) {}
      tDatum = k.geplant_datum || '';
    }
    const kontrolliert = (z) => {
      const d = kwData.get(z.aj + '_' + z.kw);
      return !!((d && (d.geprueft || d.maengel_codes || d.behobene_codes || d.fehltage)) || (sess[z.aj] || []).includes(z.kw));
    };
    // Bis zum Termin (eine ältere Durchsicht kann nur bis dahin vollständig
    // sein), höchstens bis heute
    const heuteIso = App._heuteIso ? App._heuteIso() : new Date().toISOString().slice(0, 10);
    const bisTermin = !!(tDatum && tDatum < heuteIso);
    const heute = App.rasterZelleAm(sid, bisTermin ? tDatum : new Date());
    const grenze = heute ? heute.pos : Infinity;
    const faelligListe = info.wochen.filter(z => z.aktiv && z.pos <= grenze);
    let bis = null, lueckenlos = 0;
    for (const z of faelligListe) { if (!kontrolliert(z)) break; bis = z; lueckenlos++; }
    const geprueft = faelligListe.filter(kontrolliert).length;
    return { bis, lueckenlos, geprueft, faellig: faelligListe.length, luecken: faelligListe.length - geprueft, bisWann: bisTermin ? 'bis zum Termin' : 'bis heute',
      bisText: bis ? `KW ${App.kwText(sid, bis.aj, bis.kw)} (${App.jahrNr(sid, bis.aj, bis.kw)}. Lj.)` : '' };
  },
  _geprueftChipHtml(sid, keId) {
    const st = this.geprueftStand(sid, keId);
    if (!st || !st.faellig) return '';
    const voll = st.geprueft >= st.faellig;
    const text = !st.bis ? 'noch keine Woche geprüft'
      : voll ? `✓ lückenlos geprüft bis ${st.bisText}`
      : `geprüft bis ${st.bisText}${st.luecken ? ` · ${st.luecken} ${st.luecken === 1 ? 'Woche' : 'Wochen'} ${st.bisWann} ungeprüft` : ''}`;
    const title = `${st.geprueft} von ${st.faellig} Wochen ${st.bisWann} kontrolliert (geprüft oder mit Eintrag)` + (st.bis && !voll ? ` – lückenlos bis ${st.bisText}, danach ${st.luecken} ungeprüfte Woche(n)` : '');
    return `<span id="keGeprueftStand" class="as-geprueft${voll ? ' voll' : ''}" title="${esc(title)}" role="status">${esc(text)}</span>`;
  },
  // nach „geprüft bis hier“ / Tasten ohne Neuzeichnen nachführen
  _geprueftChipAuffrischen() {
    const el = typeof document !== 'undefined' && document.getElementById ? document.getElementById('keGeprueftStand') : null;
    const s = this.currentSchuelerList && this.currentSchuelerList[this.currentIndex];
    if (!el || !s || !this._aktuellesKE) return;
    const neu = this._geprueftChipHtml(s.id, this._aktuellesKE.id);
    if (neu) el.outerHTML = neu;
  },
  renderSchueler() {
    // Null-safe: Undo/Redo-Closures rufen renderSchueler auch außerhalb der Kontrolle-View auf
    if (!document.getElementById('kontrolleContent')) return;
    // Stale KW-Selektion + Popover aufräumen (Re-Render macht Zell-Referenzen detached)
    if (typeof KWNav !== 'undefined') {
      try { KWNav.clearSelection(); KWNav.closePopover(); } catch(e) {}
    }
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    this._stammdatenAuffrischen([s]);
    const total = this.currentSchuelerList.length;
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
    const ergebnisLabels = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung',sachberichte_wetter_email:'Erfahrungsberichte (E-Mail)',berichte_bis_termin_email:'Berichte (E-Mail)',persoenliche_vorlage_rp:'Vorlage RP',post_an_rp:'Post RP'};

    // Load existing result
    let ke = App.query(`SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?`, [this.currentTerminId, s.id])[0];
    if (!ke) {
      // Carry forward all cumulative data from previous completed Kontrolle
      const prevKE = App.query(`SELECT ke.*
        FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
        WHERE ke.schueler_id=? AND ke.kontrolltermin_id != ? AND ke.ergebnis != ''
        ORDER BY kt.geplant_datum DESC LIMIT 1`, [s.id, this.currentTerminId]);
      const prev = prevKE.length ? prevKE[0] : {};
      App.run(`INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,geprueft_kws,fehltage_gesamt,fehltage_pauschal,durchsicht_nr,
        p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,bescheinigungen_anzahl,
        f_1_2_vertragliche_regelungen,f_1_6_ausbildungsbetrieb) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [this.currentTerminId, s.id,
         prev.geprueft_kws || '{}',
         prev.fehltage_gesamt || 0, prev.fehltage_pauschal || 0,
         (prev.durchsicht_nr || 0) + 1,
         prev.p_1_1_ausbildungsplan || '',
         prev.p_1_4_auszubildende || '',
         prev.p_1_5_bescheinigungen || '',
         prev.bescheinigungen_anzahl || 0,
         prev.f_1_2_vertragliche_regelungen || '',
         prev.f_1_6_ausbildungsbetrieb || '']);
      ke = App.query(`SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?`, [this.currentTerminId, s.id])[0];
    }
    // Fehltage gesamt live aus den Wochen (+ Pauschale) – die gespeicherte
    // Spalte kann veraltet sein (kopierter Altstand, Wochen vom Kollegen)
    const fehlGesamt = App.fehltageGesamtNachziehen(ke);
    // Altbestand: Sätze von Unterpunkten („nicht geführt“, „Unterschrift
    // fehlt“) neben dem Satz „… fehlt“ ihres Hauptpunkts → Doppelung heraus
    const bemOhneDoppel = App.bemerkungOhneDoppelungen(ke.bemerkung, ke);
    if (bemOhneDoppel !== (ke.bemerkung || '')) {
      App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [bemOhneDoppel, ke.id]);
      ke.bemerkung = bemOhneDoppel;
    }

    // Load CUMULATIVE KW data for this student (across all Durchsichten)
    const kwData = {};
    App.query(`SELECT * FROM kw_status WHERE schueler_id=?`, [s.id]).forEach(r => {
      kwData[`${r.ausbildungsjahr}_${r.kalenderwoche}`] = {
        codes: r.maengel_codes, behoben: r.behobene_codes,
        fehltage: r.fehltage, geprueft: r.geprueft, bemerkung: r.bemerkung || ''
      };
    });
    // Load which KWs were checked in THIS session
    let sessionKWs = {};
    try { sessionKWs = JSON.parse(ke.geprueft_kws || '{}'); } catch(e) {}
    // Durchsicht-Nummer
    const durchsichtNr = App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=? AND ergebnis != ""', [s.id]) || 0;
    // Previous snapshots
    const prevSnapshots = App.query('SELECT ds.*, ke2.erstellt_am as ke_datum FROM durchsicht_snapshots ds JOIN kontrollergebnisse ke2 ON ds.kontrollergebnis_id=ke2.id WHERE ds.schueler_id=? ORDER BY ds.snapshot_datum DESC', [s.id]);

    const codes = [
      { code: 'A', label: 'Unterschrift Azubi' },
      { code: 'B', label: 'Unterschrift Ausbilder' },
      { code: 'C', label: 'Berufsschul-/ÜBA-Themen' },
      { code: 'D', label: 'Wetter' },
      { code: 'E', label: 'Inhaltlich lückenhaft' },
      { code: 'F', label: 'Komplette Berichte fehlen' },
      { code: 'G', label: 'Datum/KW' },
      { code: 'H', label: 'Fehltage' },
      { code: 'I', label: 'Sonstiges' },
    ];


    const ergebnisOptions = this.ERGEBNIS_OPTIONEN;
    // Für KWNav.updateCellVisual: entscheidet, ob D als Zulassungsmangel zählt
    this._aktuellesKE = ke;

    // Auswahl zu einem Teil: Werte und Beschriftungen aus App.PFLICHT_OPTIONEN
    const pflichtOptHtml = (name, val, titel) => {
      const w = App.pflichtWert(name, val);
      return `
      <select class="form-control pfl-wahl${App.pflichtStufe(name, w) ? ' pfl-wahl--' + App.pflichtStufe(name, w) : ''}" data-field="${name}" aria-label="${esc(titel || name)}" onchange="KontrolleHandler.saveField('${name}',this.value)">
        <option value="" ${!w?'selected':''}>–</option>
        ${App.PFLICHT_OPTIONEN[name].map(([k, l]) => `<option value="${k}" ${w===k?'selected':''}>${l}</option>`).join('')}
      </select>`;
    };
    const pflMarke = (t) => t.art === 'pflicht'
      ? `<span class="pfl-marke pfl-marke--pflicht" title="${t.zul ? 'Pflichtteil – zählt für die Berichtsheft-Voraussetzung der Zulassung (§ 43 Abs. 1 Nr. 2 BBiG)' : 'Pflichtteil – muss im Berichtsheft sein, ist aber keine Voraussetzung für die Zulassung'}">Pflicht${t.zul ? '<span class="pfl-zul" aria-label="zulassungsrelevant">§ 43</span>' : ''}</span>`
      : `<span class="pfl-marke pfl-marke--hinweis" title="Hinweis – informativ, keine Pflicht">Hinweis</span>`;
    const pflTeil = (nr) => App.PFLICHT_TEILE.find(t => t.nr === nr);

    // Unterpunkt eines Pflichtteils (geführt? unterschrieben?). Fehlt der
    // Hauptpunkt, ist der Unterpunkt gesperrt – sein Satz entfiele ohnehin.
    const unterOptHtml = (name, val, jaText, neinText, title) => {
      const haupt = App.HINWEISE_HAUPTPUNKT[name];
      const gesperrt = App.pflichtFehlt(ke[haupt]);
      return `
      <select class="form-control pfl-wahl pfl-wahl--unter${val === 'nein' ? ' pfl-wahl--mangel' : val === 'ja' ? ' pfl-wahl--gut' : ''}" data-field="${name}" data-haupt="${haupt}" ${gesperrt ? 'disabled' : ''} onchange="KontrolleHandler.saveField('${name}',this.value)" title="${title}">
        <option value="" ${!val?'selected':''}>–</option>
        <option value="ja" ${val==='ja'?'selected':''}>${jaText}</option>
        <option value="nein" ${val==='nein'?'selected':''}>${neinText}</option>
      </select>`;
    };
    const gefuehrtOptHtml = (name, val) => unterOptHtml(name, val, 'geführt', 'nicht geführt',
      'Wird der Teil laufend geführt? „Nicht geführt“ fügt automatisch einen Hinweis in die Bemerkung ein. Fehlt der Teil ganz, steht nur der Satz zum fehlenden Teil in der Bemerkung.');
    const unterschriftOptHtml = (name, val) => unterOptHtml(name, val, 'unterschrieben', 'Unterschrift fehlt',
      'Ist der Ausbildungsplan von Betrieb und Azubi unterschrieben? „Unterschrift fehlt“ fügt automatisch einen Hinweis in die Bemerkung ein. Fehlt der Plan ganz, steht nur der Satz zum fehlenden Plan in der Bemerkung.');

    // Raster: Zeilen = Ausbildungsjahre ab dem Ausbildungsbeginn laut Stammdaten
    // (App.rasterInfo); jede Zelle trägt ihre gespeicherte Kennung (aj, kw)
    const rInfo = App.rasterInfo(s.id);
    const fehlJe = App.rasterFehltage(s.id);
    // halb: 1/2 = linke/rechte Hälfte eines Feldes (KW 52 und KW 53 teilen sich eins)
    const kwZelle = (z, jahrNr, ri, ci, spalte, halb) => {
      const aj = z.aj, kw = z.kw;
      const halbCls = halb ? ' kw-halb' : '';
      const key = `${aj}_${kw}`;
      const d = kwData[key];
      const dr = z.sy ? App.kwDateRange(kw, z.sy) : null;
      // Feiertage der Woche (Mo–Fr): im Tooltip und als kleine Marke – an diesen Tagen
      // steht kein Tagesbericht an, und die Woche hat weniger als fünf Arbeitstage
      const ft = z.sy ? App.kwFeiertage(kw, z.sy) : [];
      const ftText = ft.length ? ` · ${ft.length === 1 ? 'Feiertag' : 'Feiertage'}: ${App.feiertageText(ft)} (${5 - ft.length} Arbeitstage)` : '';
      const ftMarke = ft.length ? `<span class="kw-ft" aria-hidden="true">${ft.length > 1 ? ft.length : ''}</span>` : '';
      const drLabel = (dr ? ` · ${dr.label}` : '') + ftText;
      // Wochen außerhalb der Ausbildungszeit grau – außer sie tragen Einträge (zeigen, nie verstecken)
      if (!z.aktiv && !(d && (d.codes || d.behoben || d.fehltage || d.bemerkung))) {
        return `<div class="kw-cell kw-inactive${halbCls}"${spalte ? ` style="grid-column-start:${spalte}"` : ''} data-jahr="${jahrNr}" data-aj="${aj}" data-kw="${kw}" data-row="${ri}" data-col="${ci}" title="KW ${kw}${drLabel} – außerhalb der Ausbildungszeit"><span class="kw-num">${kw}</span></div>`;
      }
      const ajSessionKWs = sessionKWs[aj] || [];
      const hasCodes = d && d.codes;
      const hasBehoben = d && d.behoben;
      const codeStr = hasCodes ? d.codes : '';
      const behobenStr = hasBehoben ? d.behoben : '';
      const fehl = d && d.fehltage ? d.fehltage : 0;
      const hasBem = d && d.bemerkung;
      const isSessionKW = ajSessionKWs.includes(kw);
      const isPastPruef = d && d.geprueft && !isSessionKW;
      // H (Fehltage) allein = kein Mangel → kein rot; I (Sonstiges) =
      // Hinweis (gelb), kein Zulassungsmangel. Wetter (D) zählt für alle.
      const hasRealMaengel = hasCodes && codeStr.split(',').some(c => c.trim() && c.trim() !== 'H');
      const hasZulMangel = hasCodes && App.istZulassungsMangel(codeStr, ke);
      const isHOnly = hasCodes && !hasRealMaengel;
      // States: kw-issue (red) only for Zulassungsmängel, kw-hinweis (amber) for I, kw-behoben (orange), kw-ok (green)
      let cls = '';
      if (hasZulMangel) cls = 'kw-issue';
      else if (hasRealMaengel) cls = 'kw-hinweis';
      else if (hasBehoben) cls = 'kw-behoben';
      // Geprüfte Wochen sind grün – auch die aus dieser Durchsicht (vorher bekamen
      // sie nach dem Neuzeichnen nur den Rahmen „diese Sitzung“, das Grün war weg)
      else if (isPastPruef || isSessionKW || isHOnly) cls = 'kw-ok';
      if (fehl > 0 && !hasRealMaengel) cls += ' kw-fehltage-only';
      if (isSessionKW) cls += ' kw-session';
      const fehlDisplay = fehl > 0 && !(hasCodes && codeStr.includes('H')) ? `<span class="kw-fehltage">${fehl}</span>` : '';
      // Merge H with Fehltage: "A,H" + 3 → display "A H3"
      const displayCodes = (fehl > 0 && codeStr.includes('H')) ? codeStr.replace(/\bH\b/, `H${fehl}`) : codeStr;
      const bemIndicator = hasBem ? `<span style="position:absolute;top:0;right:1px;line-height:1"></span>` : '';
      const title = `KW ${kw}${drLabel}${hasRealMaengel ? (hasZulMangel ? ' · Mängel: ' : ' · Hinweis (keine Zulassungsvoraussetzung): ')+codeStr : ''}${isHOnly ? ' · Fehltage: '+fehl : ''}${hasBehoben ? ' · Behoben: '+behobenStr : ''}${fehl && !isHOnly ? ' · '+fehl+' Fehltag(e)' : ''}${hasBem ? ' · Bemerkung: '+d.bemerkung : ''}${isPastPruef ? ' · früher geprüft' : ''}${isSessionKW ? ' · diese Sitzung' : ''}`;
      // Im halben Feld ohne Leerzeichen („ACE“, „FH2“), damit die Kürzel hineinpassen
      const codesText = (t) => halb ? t.replace(/,/g, '') : t.replace(/,/g, ' ');
      return `<div class="kw-cell ${cls}${halbCls}" tabindex="0" style="position:relative${spalte ? `;grid-column-start:${spalte}` : ''}"
        data-ke="${ke.id}" data-sid="${s.id}" data-jahr="${jahrNr}" data-aj="${aj}" data-kw="${kw}" data-row="${ri}" data-col="${ci}"
        data-codes="${esc(codeStr)}" data-behoben="${esc(behobenStr)}" data-fehltage="${fehl}" data-at="${5 - ft.length}"
        onclick="KWNav.focusCell(this,event)"
        title="${esc(title)}">
        ${bemIndicator}${ftMarke}<span class="kw-num">${kw}</span>${hasCodes ? `<span class="kw-codes">${codesText(displayCodes)}</span>` : ''}${hasBehoben && !hasCodes ? `<span class="kw-codes" style="text-decoration:line-through;opacity:0.5">${codesText(behobenStr)}</span>` : ''}${fehlDisplay}
      </div>`;
    };
    // Zeilen zu 13 Wochen, spaltengleich über alle Lehrjahre (neue Zeile in
    // KW 36, 49, 10, 23); ein früherer Beginn steht als kurze erste Zeile
    // rechtsbündig über KW 36 (versatz = Spalte der ersten Woche)
    const renderKWGrid = (jahr) => App.rasterZeilen(jahr.zellen).map((row, ri) => `
        <div class="kw-grid" data-jahr="${jahr.nr}" data-row="${ri}">
          ${row.zellen.map((z, ci) => kwZelle(z, jahr.nr, ri, row.spalten[ci], ci === 0 && row.versatz ? row.versatz * 2 + 1 : 0, row.halb[ci])).join('')}
        </div>
      `).join('') + `<div style="text-align:right;font-size:12px;color:var(--clr-text-light);padding:2px 4px;">
        Fehltage AJ${jahr.nr}: <strong id="fehlSumAj${jahr.nr}" style="color:var(--clr-text)">${fehlJe[jahr.nr] || 0}</strong>
      </div>`;

    // Schmale, mitlaufende Kürzel-Leiste unter dem Azubi-Kopf (Vorgabe: sichtbar; ✕ merkt sich das Ausblenden je Person, „?“ holt sie zurück)
    const legendHidden = App.uGet('legend_hidden', '0') !== '0';
    const kwLegendHtml = `<div class="kw-legend${legendHidden?' hidden':''}" id="kwLegendBar" role="region" aria-label="Mängelcodes und Tastenkürzel">
      <span class="leg-item"><kbd>A</kbd>Unterschr. Azubi</span>
      <span class="leg-item"><kbd>B</kbd>Unterschr. Ausbilder</span>
      <span class="leg-item"><kbd>C</kbd>BS-/ÜBA-Themen</span>
      <span class="leg-item" title="Wetterbeobachtungen – für alle Auszubildenden Pflicht (Zulassungsmangel)"><kbd>D</kbd>Wetter</span>
      <span class="leg-item"><kbd>E</kbd>Lückenhaft</span>
      <span class="leg-item"><kbd>F</kbd>Berichte fehlen</span>
      <span class="leg-item"><kbd>G</kbd>Datum/KW</span>
      <span class="leg-item" title="Fehltage je Woche (Krankheit, unentschuldigt – ohne Urlaub und Berufsschule)"><kbd>H</kbd>Fehltage (1-5)</span>
      <span class="leg-item" title="Sonstiges mit Bemerkung – Hinweis, keine Zulassungsvoraussetzung"><kbd>I</kbd>Sonstiges</span>
      <span class="leg-sep">│</span>
      <span class="leg-item"><kbd>←→↑↓</kbd>Nav</span>
      <span class="leg-item"><kbd>Entf</kbd>Leeren</span>
      <span class="leg-item"><kbd>Leer</kbd>Modal</span>
      <span class="leg-item"><kbd>O</kbd>OK</span>
      <span class="leg-item"><kbd>J</kbd>heutige KW</span>
      <span class="leg-item"><kbd>⇧1–6</kbd>Ergebnis</span>
      <button class="kw-legend-toggle" onclick="KontrolleHandler.legendeUmschalten(false)" title="Kürzel ausblenden" aria-label="Kürzel ausblenden">✕</button>
    </div>`;

    const c = document.getElementById('kontrolleContent');
    // Get other active prüfer (from position files)
    const anderePruefer = (App._otherPositions || []).filter(p => p.terminId === this.currentTerminId);
    const prueferList = App.query('SELECT name FROM pruefer WHERE aktiv=1');
    const isAnwesend = ke.anwesend !== 0;
    const isLocked = this.currentLock;
    const aktiv = document.activeElement;
    const fokusVorher = aktiv && aktiv.classList && aktiv.classList.contains('kw-cell') && aktiv.dataset.kw ? { aj: aktiv.dataset.aj, kw: aktiv.dataset.kw } : null;

    // Sticky-Kopf: aktueller Azubi immer sichtbar (kein Hochscrollen nötig)
    const klasseStk = s.klasse_id ? (App.query('SELECT k.klassenbezeichnung, bs.name AS schule FROM klassen k LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE k.id=?', [s.klasse_id])[0] || {}) : {};
    const ergStk = ke.ergebnis ? `<span class="badge-status ${ke.ergebnis === 'in_ordnung' ? 'badge-ok' : 'badge-open'}" style="font-size:12px">${esc(ergebnisLabels[ke.ergebnis] || ke.ergebnis)}</span>` : (ke.anwesend === 0 ? '<span class="badge-status badge-overdue" style="font-size:12px">abwesend</span>' : '<span style="font-size:12px;color:var(--clr-text-light)">noch offen</span>');
    const stickyHtml = `<div class="azubi-sticky" id="azubiSticky" title="Aktuell bearbeiteter Azubi">
      <span class="as-nr">#${this.currentIndex + 1}/${total}</span>
      <span class="as-name">${esc(s.nachname)}, ${esc(s.vorname)}</span>
      ${ergStk}
      <span class="as-meta">${[s.ausbildungsstaette, klasseStk.klassenbezeichnung, klasseStk.schule].filter(Boolean).map(esc).join(' · ')}</span>
      ${this._geprueftChipHtml(s.id, ke.id)}
      <span id="keGesichert" class="as-gesichert${App.azubiGesichert(s.id) ? '' : ' offen'}" onclick="App.wartendeAenderungenDialog()" title="${App.azubiGesichert(s.id) ? 'Alle Änderungen an diesem Azubi sind auf dem Netzlaufwerk (Klick: Details)' : 'Änderungen an diesem Azubi werden gerade geschrieben (Klick: Details)'}" role="status"><i class="punkt"></i><span class="sr-only">${App.azubiGesichert(s.id) ? '✓ auf dem Netzlaufwerk' : '⏳ wird geschrieben…'}</span></span>
      <span class="as-nav">
        <button class="btn btn-secondary" onclick="KontrolleHandler.prev()" title="Vorheriger Azubi (Strg+←)" aria-label="Vorheriger Azubi" ${this._nachbarIndex(-1) < 0 ? 'disabled' : ''}>‹</button>
        <button class="btn btn-secondary" onclick="KontrolleHandler.next()" title="Nächster Azubi (Strg+→)" aria-label="Nächster Azubi" ${this._nachbarIndex(1) < 0 ? 'disabled' : ''}>›</button>
        <button class="btn btn-secondary" onclick="KontrolleHandler.nextOffen()" title="Nächster offener Azubi" aria-label="Nächster offener Azubi">offen ›</button>
        <button class="btn btn-secondary" onclick="KontrolleHandler._viewMode='uebersicht';KontrolleHandler.renderUebersicht()" title="Zurück zur Übersicht" aria-label="Zurück zur Übersicht">▤</button>
        <button class="btn btn-secondary" onclick="KontrolleHandler.legendeUmschalten()" title="Mängelcodes und Tastenkürzel ein-/ausblenden" aria-label="Mängelcodes und Tastenkürzel ein- oder ausblenden" aria-controls="kwLegendBar">?</button>
      </span>
    </div>`;
    c.innerHTML = `${stickyHtml}${kwLegendHtml}
    <div class="fade-in" style="margin-top:0">
      ${isLocked ? `<!-- Lock Warning -->
      <div class="card" id="lockWarning" style="margin-bottom:8px;border-left:4px solid var(--clr-red);background:var(--clr-red-light)">
        <div style="display:flex;align-items:center;gap:8px;font-size:13px">
          <span style="font-size:24px">⊘</span>
          <div>
            <strong style="color:var(--clr-red);font-size:14px">${esc(isLocked.pruefer)} bearbeitet diesen Azubi!</strong>
            <div style="font-size:12px;color:var(--clr-text)">Dieser Azubi ist gesperrt bis ${esc(isLocked.pruefer)} auf <em>"Speichern & Freigeben"</em> klickt oder zum nächsten Azubi wechselt.</div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">
              Seit ${formatDateTime(isLocked.seit)} · Bitte einen anderen Azubi bearbeiten.
              <button class="btn btn-sm btn-primary" style="margin-left:12px;font-size:12px;padding:2px 8px" onclick="KontrolleHandler.nextOffen()">→ Nächster freier Azubi</button>
              <button class="btn btn-sm" style="margin-left:6px;font-size:12px;padding:2px 8px;background:var(--clr-amber-light);border:1px solid var(--clr-amber);color:var(--clr-amber)" onclick="KontrolleHandler.overrideLock()">⚠︎ Sperre aufheben (Datenkonflikt möglich!)</button>
            </div>
          </div>
        </div>
      </div>` : `<div id="lockWarning" style="display:none" class="card" style="margin-bottom:8px;border-left:4px solid var(--clr-red);background:var(--clr-red-light)">
        <div style="display:flex;align-items:center;gap:8px;font-size:13px">
          <span style="font-size:24px">⊘</span>
          <div><strong style="color:var(--clr-red)"><span class="lock-pruefer"></span> bearbeitet diesen Azubi!</strong>
            <div style="font-size:12px;color:var(--clr-text-light)"><button class="btn btn-sm" style="font-size:12px;padding:2px 8px" onclick="KontrolleHandler.overrideLock()">⚠︎ Sperre aufheben</button></div>
          </div>
        </div>
      </div>`}
      <!-- Kopf: Azubi, Anwesenheit, Suche, Live-Anzeige (Prüfer steht in der Kopfzeile) -->
      <div class="card" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler._viewMode='uebersicht';KontrolleHandler.renderUebersicht()" title="Zurück zur Übersicht">▤ Übersicht</button>
          <div style="flex:1;min-width:220px">
            <strong style="font-size:18px;font-family:var(--font-display)">${esc(s.nachname)}, ${esc(s.vorname)}</strong>
            <div style="font-size:12px;color:var(--clr-text-light)">
              ${esc(s.ausbildungsstaette)} · Azubi ${this.currentIndex + 1} von ${total}
              ${App.getLehrjahr(s.id) ? ` · <span style="color:var(--clr-forest);font-weight:600" title="Lehrjahr (Klassenstufe)">${App.getLehrjahr(s.id)}. LJ</span>` : ''}
              ${App.isVerkuerzer(s.ausbildungsbeginn, s.ausbildungsende, s.id) ? ' · <span style="color:var(--clr-purple);font-weight:600">Verkürzer</span>' : ''}
              ${!isAnwesend ? ' · <span style="color:var(--clr-red);font-weight:600">NICHT ANWESEND</span>' : ''}
              ${typeof AzubiSeite!=='undefined'?` · <a href="#" onclick="event.preventDefault();AzubiSeite.oeffnen(${s.id}, 'uebersicht', { zurueck: { terminId: ${this.currentTerminId}, schuelerId: ${s.id} } })" style="color:var(--clr-forest);text-decoration:none;font-weight:600" title="Azubi-Seite: Kontakt, Betrieb, Schule, Ausbildungsstand, Kontrollen – mit Rückweg in diese Durchsicht">${svgIcon('dashboard', 12)} Azubi-Seite</a>`:''}
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;font-size:12px;padding:4px 10px;border-radius:14px;background:${isAnwesend?'var(--clr-green-light)':'var(--clr-red-light)'};color:${isAnwesend?'var(--clr-green)':'var(--clr-red)'}" title="${isAnwesend ? 'Anwesend – Berichtsheft wird geprüft' : 'Nicht anwesend – Berichtsheft wird nicht geprüft'}">
            <input type="checkbox" ${isAnwesend ? 'checked' : ''} onchange="KontrolleHandler.toggleAnwesend(this.checked)">
            ${isAnwesend ? '✓ Anwesend' : '✕ Nicht anwesend'}
          </label>
          <div style="position:relative">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" style="opacity:0.5;position:absolute;left:6px;top:7px;pointer-events:none"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input class="form-control" id="kontrolleSearch" placeholder="Azubi suchen…" style="width:180px;padding:4px 8px 4px 24px;font-size:12px" autocomplete="off"
              oninput="KontrolleHandler.searchSchueler(this.value)"
              onfocus="if(this.value)KontrolleHandler.searchSchueler(this.value)"
              onblur="setTimeout(()=>{const dd=document.getElementById('searchDropdown');if(dd)dd.style.display='none'},200)"
              onkeydown="KontrolleHandler._searchKeyDown(event)">
            <div id="searchDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;max-height:240px;overflow-y:auto;background:var(--clr-white);border:1px solid var(--clr-sand);border-radius:0 0 var(--radius) var(--radius);box-shadow:var(--shadow-md);z-index:50;font-size:12px"></div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--clr-sage);margin-top:4px;flex-wrap:wrap">
          ${!App.demoMode ? `<span style="display:flex;align-items:center;gap:4px" title="Live-Abgleich mit den Kollegen (Positionen und Ergebnisse)">
            <span id="syncPulse" style="width:6px;height:6px;border-radius:50%;background:var(--clr-green);opacity:0.3;transition:opacity 0.3s"></span>
            LIVE
          </span>` : '<span style="color:var(--clr-amber)">Demo (kein Sync)</span>'}
          <span id="livePrueferBar" style="display:${anderePruefer.length ? '' : 'none'};font-size:12px;padding:3px 8px;background:var(--clr-red-light);border-radius:10px;color:var(--clr-red)">
            ${anderePruefer.map(a => `⊘ ${esc(a.pruefer)} → #${this.currentSchuelerList.findIndex(sc => sc.id === a.schuelerId)+1} ${esc(a.schuelerName || this.currentSchuelerList.find(sc => sc.id === a.schuelerId)?.nachname || '?')}`).join(' · ')}
          </span>
        </div>
        <!-- Ampel + Wiederholungstäter + Template -->
        ${(() => {
          const ampel = App.getSchuelerAmpel(s.id);
          const wdh = App.getWiederholungstaeter(s.id);
          const prevKE = App.getPreviousKETemplate(s.id, this.currentTerminId);
          let html = '';
          // Ampel bar
          if (ampel.color !== 'gray') {
            const bgCol = ampel.color === 'green' ? 'var(--clr-green-light)' : (ampel.color === 'red' ? 'var(--clr-red-light)' : 'var(--clr-amber-light)');
            const txtCol = ampel.color === 'green' ? '#1a7a42' : (ampel.color === 'red' ? '#a32a1e' : '#9a6100');
            html += `<div style="display:flex;align-items:center;gap:8px;margin-top:6px;padding:5px 10px;background:${bgCol};border-radius:var(--radius);font-size:12px;color:${txtCol}">
              <span style="font-size:16px">${ampel.icon}</span>
              <span><strong>${ampel.label}</strong>${ampel.offeneMaengel ? ` · ${ampel.offeneMaengel} offene KWs` : ''}${ampel.wvOffen ? ' · <span style="color:var(--clr-red)">WV offen!</span>' : ''}</span>
            </div>`;
          }
          // Wiederholungstäter
          if (wdh.isRepeat) {
            html += `<div style="display:flex;align-items:center;gap:8px;margin-top:4px;padding:5px 10px;background:var(--clr-red-light);border-left:3px solid var(--clr-red);border-radius:var(--radius);font-size:12px;color:#8b2020">
              <span style="font-size:14px">⚠︎</span>
              <div><strong>Wiederholte Beanstandung (${wdh.count}×)</strong>
              ${wdh.codes.length ? `<br>Häufige Codes: <strong>${wdh.codes.join(', ')}</strong>` : ''}
              ${wdh.suggestion ? `<br><em>${wdh.suggestion}</em>` : ''}</div>
            </div>`;
          }
          // Template button
          if (prevKE) {
            html += `<div style="margin-top:4px">
              <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.applyTemplate()" title="Pflichtteile aus letzter Kontrolle übernehmen">
                ▤ Pflichtteile aus Vorkontrolle übernehmen
              </button>
            </div>`;
          }
          return html;
        })()}
        <!-- Quick nav with prüfer indicators -->
        <div style="display:flex;gap:4px;margin-top:8px;flex-wrap:wrap;justify-content:center" id="quickNavGrid">
          ${this.currentSchuelerList.map((sc, i) => {
            const done = App.scalar(`SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?`, [this.currentTerminId, sc.id]);
            const anw = App.scalar(`SELECT anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?`, [this.currentTerminId, sc.id]);
            const lockedBy = this.isLockedByOther(sc.id);
            const otherPruefer = anderePruefer.find(a => a.schuelerId === sc.id);
            const ampel = App.getSchuelerAmpel(sc.id);
            const cls = i === this.currentIndex ? 'btn-primary' : (anw === 0 ? '' : (done && done !== '' ? 'btn-success' : 'btn-secondary'));
            let style = anw === 0 ? 'background:var(--clr-red-light);color:var(--clr-red);border:1px solid var(--clr-red)' : '';
            if (lockedBy) style += ';box-shadow:0 0 0 2px var(--clr-red);opacity:0.7';
            else if (otherPruefer) style += ';box-shadow:0 0 0 2px var(--clr-red);opacity:0.7';
            const ampelDot = ampel.color === 'green' ? '' : (ampel.color === 'red' ? '<span style="color:var(--clr-red)">◆</span>' : (ampel.color === 'yellow' ? '<span style="color:var(--clr-amber)">◐</span>' : ''));
            const ungesichert = !App.azubiGesichert(sc.id);
            return `<button class="btn btn-sm ${cls}${ungesichert ? ' qn-ungesichert' : ''}" style="${style}" onclick="KontrolleHandler.goTo(${i})" title="${esc(sc.nachname)}, ${esc(sc.vorname)}${ampelDot ? ' – '+ampel.label : ''}${lockedBy ? ' – ⊘ '+lockedBy : (otherPruefer ? ' – ⊘ '+otherPruefer.pruefer : '')}${anw===0?' – NICHT ANWESEND':''}${ungesichert ? ' – ⏳ noch nicht auf dem Netzlaufwerk' : ''}">${lockedBy ? '⊘' : ampelDot}${i+1}</button>`;
          }).join('')}
        </div>
        <!-- Schnell-Aktion: Ausgewählte als OK -->
        ${(() => {
          const unkontrolliert = this.currentSchuelerList.filter(sc => {
            const r = App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, sc.id]);
            return !r || r === '';
          });
          if (unkontrolliert.length === 0) return '';
          return `<details style="margin-top:8px;font-size:12px">
            <summary style="cursor:pointer;color:var(--clr-forest);font-weight:600;padding:6px 0">
              ✓ Ausgewählte als "In Ordnung" markieren (${unkontrolliert.length} unkontrolliert)
            </summary>
            <div style="padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);margin-top:4px">
              <div style="margin-bottom:6px">
                <label style="cursor:pointer;font-weight:600"><input type="checkbox" id="chkAllOK" onchange="document.querySelectorAll('.chk-ok').forEach(c=>c.checked=this.checked)" style="margin-right:4px">Alle unkontrollierten auswählen</label>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px">
                ${unkontrolliert.map(sc => `<label style="display:flex;align-items:center;gap:3px;padding:3px 8px;background:var(--clr-white);border-radius:4px;border:1px solid var(--clr-sand);cursor:pointer;white-space:nowrap">
                  <input type="checkbox" class="chk-ok" value="${sc.id}">
                  <span>${esc(sc.nachname)}, ${esc(sc.vorname)}</span>
                </label>`).join('')}
              </div>
              <button class="btn btn-sm btn-success" onclick="KontrolleHandler.bulkMarkOK()">✓ Ausgewählte als "In Ordnung"</button>
            </div>
          </details>`;
        })()}
      </div>

      <!-- Content area (disabled when locked by another prüfer) -->
      <div id="lockableContent" style="${isLocked ? 'pointer-events:none;opacity:0.5;user-select:none' : ''}">

      <!-- Frühere Kontrollen + Verlauf -->
      ${(() => {
        // Get ALL past kontrollergebnisse for this student
        const prevKEs = App.query(`SELECT ke.*, kt.geplant_datum, kt.pruefer as termin_pruefer, kt.id as tid
          FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
          WHERE ke.schueler_id=? AND ke.kontrolltermin_id != ? AND ke.ergebnis != ''
          ORDER BY kt.geplant_datum DESC`, [s.id, this.currentTerminId]);
        if (!prevKEs.length && durchsichtNr <= 1) {
          return '<div style="padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);margin-bottom:12px;font-size:12px;color:var(--clr-forest-dark)"><strong>Erste Durchsicht</strong> für diesen Azubi – noch keine Vorgänger-Daten vorhanden.</div>';
        }
        if (!prevKEs.length) return '';
        const lastPrev = prevKEs[0];
        // Count carried-forward KWs
        let carriedKWs = 0;
        try { const g = JSON.parse(ke.geprueft_kws || '{}'); carriedKWs = Object.values(g).reduce((s,arr) => s + (arr?.length||0), 0); } catch(e){}
        // Get matching snapshots
        const snapMap = {};
        prevSnapshots.forEach(snap => {
          if (!snapMap[snap.kontrollergebnis_id]) snapMap[snap.kontrollergebnis_id] = [];
          snapMap[snap.kontrollergebnis_id].push(snap);
        });

        return `<details class="card" style="margin-bottom:12px" ${lastPrev && lastPrev.ergebnis !== 'in_ordnung' ? 'open' : ''}>
        <summary style="cursor:pointer;padding:12px 16px;font-weight:600;font-size:13px;color:var(--clr-forest-dark)">
          ▤ ${prevKEs.length} frühere Kontrolle${prevKEs.length > 1 ? 'n' : ''} vorhanden
          <span style="font-weight:400;color:var(--clr-text-light);font-size:12px;margin-left:8px">
            Letzte: ${formatDate(lastPrev.geplant_datum)} – ${ergebnisLabels[lastPrev.ergebnis] || lastPrev.ergebnis}
            ${carriedKWs ? ` · <span style="color:var(--clr-green)">${carriedKWs} KWs übernommen</span>` : ''}
          </span>
        </summary>
        <div style="padding:8px 16px 16px">
          ${lastPrev.ergebnis !== 'in_ordnung' ? `<div style="padding:6px 10px;background:var(--clr-amber-light);border-left:3px solid var(--clr-amber);border-radius:var(--radius);margin-bottom:8px;font-size:12px">
            <strong>⚠︎ Letzte Kontrolle war nicht OK:</strong> ${ergebnisLabels[lastPrev.ergebnis] || lastPrev.ergebnis}
            ${lastPrev.bemerkung ? `<br><em style="color:var(--clr-text-light)">${esc(lastPrev.bemerkung).substring(0,120)}</em>` : ''}
          </div>` : ''}
          <table class="data-table"><thead><tr><th>#</th><th>Datum</th><th>Prüfer</th><th>Ergebnis</th><th>Fehltage</th><th>Unterlagen</th></tr></thead><tbody>
            ${prevKEs.map((pke, i) => {
              const snaps = snapMap[pke.id] || [];
              return `<tr style="${pke.ergebnis !== 'in_ordnung' ? 'background:var(--clr-red-light)' : ''}">
                <td>${prevKEs.length - i}</td>
                <td>${formatDate(pke.geplant_datum)}</td>
                <td>${esc(pke.termin_pruefer || pke.geaendert_von || '–')}</td>
                <td><span class="badge-status ${pke.ergebnis === 'in_ordnung' ? 'badge-ok' : 'badge-open'}">${ergebnisLabels[pke.ergebnis] || pke.ergebnis}</span></td>
                <td>${pke.fehltage_gesamt || 0}</td>
                <td class="btn-group" style="flex-wrap:wrap">
                  <button class="btn btn-sm btn-secondary" onclick="PDFExport.generateSingle(${pke.tid},${s.id})" title="Durchsichtsbogen als PDF">▤ PDF</button>
                  ${snaps.map(snap => `<button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.viewSnapshot(${snap.id})" title="Archiv vom ${formatDate(snap.snapshot_datum)}">Archiv</button>`).join('')}
                  <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.goToKontrolle(${pke.tid},${s.id})" title="Alte Kontrolle öffnen">→ Öffnen</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody></table>
        </div>
      </details>`;
      })()}

      <!-- Vorlage des Berichtshefts: Papier · digital · wird digital nachgereicht -->
      <div class="card heft-karte" style="margin-bottom:12px;max-width:540px">
        <div class="heft-zeile">
          <label for="keHeftForm" title="Wie wurde das Berichtsheft vorgelegt? Digital = auf einem Gerät am Termin oder als PDF per E-Mail. „Wird digital nachgereicht“ legt beim Abschließen des Termins eine Wiedervorlage an.">Berichtsheft vorgelegt</label>
          <select id="keHeftForm" class="form-control ueb-heft${ke.heft_form ? ' ueb-heft--' + App.heftForm(ke.heft_form) : ''}" data-field="heft_form" onchange="KontrolleHandler.saveField('heft_form', this.value); this.className='form-control ueb-heft' + (this.value ? ' ueb-heft--' + this.value : '')">${App.HEFT_FORMEN.map(([k, l]) => `<option value="${k}" ${App.heftForm(ke.heft_form) === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <input type="text" id="keHeftNotiz" class="form-control" maxlength="${App.HEFT_NOTIZ_MAX}" value="${esc(ke.heft_notiz || '')}" placeholder="Notiz für die Übersicht (intern)" autocomplete="off" onchange="KontrolleHandler.saveField('heft_notiz', this.value)" aria-label="Notiz für die Übersicht – intern, steht nicht auf dem Bogen" title="Kurze interne Notiz, erscheint in der Übersicht des Termins – nicht auf dem Bogen, nicht an den Betrieb">
        </div>
        <div class="heft-pdf">
          <button type="button" class="btn btn-sm btn-secondary" onclick="HeftPdf.waehlen()" title="Per E-Mail eingesandtes Berichtsheft (PDF) automatisch prüfen: Tagesberichte, Wetter, Berufsschul-/ÜBA-Themen und Krankheitstage je Woche. Die Datei lässt sich auch einfach ins Fenster ziehen.">▤ Berichtsheft-PDF prüfen …</button>
          <span class="hp-leise">oder die PDF ins Fenster ziehen</span>
        </div>
      </div>

      <!-- Teil 1 des Berichtshefts: aufsteigend nach Nummern wie im Register -->
      <div class="card pfl-karte" style="margin-bottom:12px;max-width:620px">
        <div class="card-header" style="padding-bottom:6px;display:flex;justify-content:space-between;align-items:center">
          <span title="Reihenfolge wie im Register des Berichtshefts. Pflichtteile müssen im Heft sein; „§ 43“ zählt zusätzlich für die Berichtsheft-Voraussetzung der Zulassung (§ 43 Abs. 1 Nr. 2 BBiG).">Teil 1 – Pflichtteile und Hinweise</span>
          <button class="btn btn-sm btn-success" style="font-size:12px;padding:2px 8px" onclick="KontrolleHandler.setAllPflichtOK()" title="Alle Pflicht- und Hinweisteile auf „vorhanden / geführt“ setzen (1.2 Zusatzvereinbarung bleibt unberührt)">✓ Alle OK</button>
        </div>
        <div class="pfl-legende"><span class="pfl-marke pfl-marke--pflicht">Pflicht</span> muss im Heft sein · <span class="pfl-zul">§ 43</span> zählt für die Zulassung · <span class="pfl-marke pfl-marke--hinweis">Hinweis</span> informativ</div>
        <div class="pfl-liste">
          <span class="pfl-nr">1.1</span>${pflMarke(pflTeil('1.1'))}
          <span class="pfl-titel">Ausbildungsplan</span>
          <div>${pflichtOptHtml('p_1_1_ausbildungsplan', ke.p_1_1_ausbildungsplan, '1.1 Ausbildungsplan')}</div>
          <span></span><span></span>
          <span class="pfl-unter">↳ Inhalte laufend angekreuzt?</span>
          <div>${gefuehrtOptHtml('p_1_1_gefuehrt', ke.p_1_1_gefuehrt)}</div>
          <span></span><span></span>
          <span class="pfl-unter">↳ Unterschriften vorhanden?</span>
          <div>${unterschriftOptHtml('p_1_1_unterschrift', ke.p_1_1_unterschrift)}</div>

          <span class="pfl-nr pfl-nr--hinweis">1.2</span>${pflMarke(pflTeil('1.2'))}
          <span class="pfl-titel pfl-titel--hinweis" title="Vereinbarung zwischen Auszubildender/Auszubildendem und Ausbildungsbetrieb – rein informativ. Wetterbeobachtungen (Code D) sind für alle Auszubildenden Pflicht, unabhängig von der Zusatzvereinbarung.">Zusatzvereinbarung Berichtsheftführung ${App.hatZusatzvereinbarung(ke) ? '<span class="pfl-zusatz">· Erfahrungsberichte/Pflanze der Woche vereinbart</span>' : ''}</span>
          <div>${pflichtOptHtml('f_1_2_vertragliche_regelungen', ke.f_1_2_vertragliche_regelungen, '1.2 Zusatzvereinbarung')}</div>

          <span class="pfl-nr">1.4</span>${pflMarke(pflTeil('1.4'))}
          <span class="pfl-titel">Der/die Auszubildende</span>
          <div>${pflichtOptHtml('p_1_4_auszubildende', ke.p_1_4_auszubildende, '1.4 Der/die Auszubildende')}</div>

          <span class="pfl-nr">1.5</span>${pflMarke(pflTeil('1.5'))}
          <span class="pfl-titel">Bescheinigungen ÜBA <span class="pfl-zusatz">(Anzahl)</span></span>
          <div class="pfl-uba">
            <input type="number" class="form-control" id="keUbaAnzahl" value="${ke.bescheinigungen_anzahl || ''}" placeholder="0" min="0" max="20" aria-label="Anzahl der ÜBA-Bescheinigungen" onchange="KontrolleHandler.saveField('bescheinigungen_anzahl',this.value)">
            <span id="keUbaStand">${this._ubaStandHtml(s, ke.bescheinigungen_anzahl)}</span>
          </div>
          <span></span><span></span>
          <span class="pfl-unter">↳ Zusammenstellung</span>
          <div><select class="form-control pfl-wahl${App.pflichtStufe('zusammenstellung', App.zusammenstellung(ke)) ? ' pfl-wahl--' + App.pflichtStufe('zusammenstellung', App.zusammenstellung(ke)) : ''}" id="keZusammenstellung" aria-label="1.5 Zusammenstellung der Bescheinigungen" title="Zusammenstellung der ÜBA-Bescheinigungen: geführt, nicht geführt oder nicht vorhanden (auch: Blanko-Seite hinten im Heft)" onchange="KontrolleHandler.zusammenstellungSetzen(this.value)">
            <option value="" ${!App.zusammenstellung(ke) ? 'selected' : ''}>–</option>
            ${App.PFLICHT_OPTIONEN.zusammenstellung.map(([k, l]) => `<option value="${k}" ${App.zusammenstellung(ke) === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div>

          <span class="pfl-nr pfl-nr--hinweis">1.6</span>${pflMarke(pflTeil('1.6'))}
          <span class="pfl-titel pfl-titel--hinweis">Ausbildungsbetrieb / Skizze</span>
          <div>${pflichtOptHtml('f_1_6_ausbildungsbetrieb', ke.f_1_6_ausbildungsbetrieb, '1.6 Ausbildungsbetrieb / Skizze')}</div>
        </div>
      </div>

      <!-- KW Grids -->
      ${(() => {
        const ljInfo = App._lehrjahrInfo(s.id);
        const hatDatum = !!rInfo.von;
        const heuteZelle = hatDatum ? App.rasterZelleAm(s.id, new Date()) : null;
        const jetztIdx = heuteZelle ? heuteZelle.jahrIndex : (hatDatum && new Date() < rInfo.von ? 0 : rInfo.jahre.length - 1);
        return rInfo.jahre.map(jahr => {
        const nr = jahr.nr;
        // Progress: count geprüft vs total KWs
        let geprueftCount = 0, maengelCount = 0;
        jahr.zellen.forEach(z => {
          const d = kwData[`${z.aj}_${z.kw}`];
          if (d?.geprueft || (sessionKWs[z.aj] || []).includes(z.kw)) geprueftCount++;
          if (d?.codes && d.codes !== '' && d.codes.split(',').some(c => c.trim() && c.trim() !== 'H')) maengelCount++;
        });
        const aktive = jahr.zellen.filter(z => z.aktiv);
        const activeCount = aktive.length;
        const activePct = activeCount > 0 ? Math.round(geprueftCount / activeCount * 100) : 0;
        const barCol = activePct >= 90 ? 'var(--clr-green)' : activePct >= 50 ? 'var(--clr-amber)' : 'var(--clr-sage)';
        const kwRangeLabel = activeCount && activeCount < jahr.zellen.length ? ` · KW ${aktive[0].kw}–${aktive[aktive.length - 1].kw} (${activeCount} Wo.)` : '';
        // Frühere, vollständig geprüfte Jahre ohne offene Mängel eingeklappt –
        // das Raster begann sonst mit zwei Bildschirmen Vergangenheit
        const frueher = hatDatum && jahr.index < jetztIdx;
        // Künftige Jahre ohne eine geprüfte Woche ebenso eingeklappt: das Raster
        // zeigte sonst vier volle Jahre, davon zwei leer
        const kuenftig = hatDatum && jahr.index > jetztIdx && !geprueftCount && !maengelCount;
        const zu = this._ajZustand.has(nr) ? this._ajZustand.get(nr) === false : ((frueher && !maengelCount && geprueftCount >= activeCount) || kuenftig);
        // Kopf: bei Beginn in KW 36 „Schuljahr 2025/26 · 2. Lehrjahr“, sonst
        // „Ausbildungsjahr 1 · 01.08.2025 – 26.07.2026 · 1. Lehrjahr“
        const lbl = App.rasterJahrLabel(s.id, jahr, ljInfo);
        const vertragsjahr = (jahr.einfach ? (rInfo.erstesAJ !== 1 || rInfo.jahre.length !== 3) : nr !== jahr.index + 1) ? ` · ${jahr.index + 1}. Vertragsjahr` : '';
        const bereichOpt = (gewaehlt) => jahr.zellen.map((z, i) => `<option value="${i}" ${i === gewaehlt ? 'selected' : ''}${!z.aktiv ? ' disabled' : ''}>${!z.aktiv ? '(' : ''}KW ${App.kwText(s.id, z.aj, z.kw)}${!z.aktiv ? ')' : ''}</option>`).join('');
        return `
        <div class="card" style="margin-bottom:12px${zu ? ';padding-bottom:6px' : ''}">
          <div class="card-header aj-kopf" style="flex-wrap:wrap;gap:6px" role="button" tabindex="0" aria-expanded="${zu ? 'false' : 'true'}" onclick="KontrolleHandler.toggleAJ(${nr}, ${zu ? 'true' : 'false'})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();KontrolleHandler.toggleAJ(${nr}, ${zu ? 'true' : 'false'})}" title="${zu ? 'Aufklappen' : 'Einklappen'}">
            <span title="Jede Zeile ist ein Ausbildungsjahr ab dem Ausbildungsbeginn laut Stammdaten – das Raster beginnt mit der Kalenderwoche des Beginns (1.9. = KW 36, 1.8. = KW 31) und endet mit dem Ausbildungsende. Lehrjahr = Klassenstufe der Berufsschule, Vertragsjahr = Zählung im Berichtsheft (Verkürzer steigen im 2. Lehrjahr ein, ihr Heft beginnt mit dem 1. Vertragsjahr)."><span style="display:inline-block;width:12px;color:var(--clr-forest)">${zu ? '▸' : '▾'}</span>${lbl.titel} <span style="font-weight:400;color:var(--clr-sage)">· ${lbl.zusatz}${vertragsjahr}</span>${hatDatum && jahr.index === jetztIdx ? ' <span style="font-size:12px;font-weight:600;color:var(--clr-forest);padding:1px 6px;border-radius:8px;background:var(--clr-leaf-light)">aktuell</span>' : ''}</span>
            <span style="font-size:12px;font-weight:400;color:var(--clr-sage)">
              ${geprueftCount}/${activeCount} geprüft${kwRangeLabel}${maengelCount ? ` · <span style="color:var(--clr-red)">${maengelCount} Mängel</span>` : ''}
            </span>
            <div style="margin-left:auto;display:${zu ? 'none' : 'flex'};align-items:center;gap:4px;font-size:12px" onclick="event.stopPropagation()">
              <span style="color:var(--clr-text-light)">Bereich prüfen:</span>
              <select id="kwRangeFrom_${nr}" class="form-control kw-bereich-select" aria-label="Bereich von Kalenderwoche" style="padding:2px 4px;font-size:12px">
                ${bereichOpt(0)}
              </select>
              <span>–</span>
              <select id="kwRangeTo_${nr}" class="form-control kw-bereich-select" aria-label="Bereich bis Kalenderwoche" style="padding:2px 4px;font-size:12px">
                ${bereichOpt(jahr.zellen.length - 1)}
              </select>
              <button class="btn btn-sm btn-success" style="padding:2px 8px;font-size:12px" onclick="KontrolleHandler.markRangeChecked(${nr})">✓ Als geprüft</button>
              <button class="btn btn-sm" style="padding:2px 8px;font-size:12px;background:var(--clr-red-light);color:var(--clr-red);border:1px solid var(--clr-red)" onclick="KontrolleHandler.unmarkRangeChecked(${nr})">✕ Entfernen</button>
            </div>
          </div>
          <div style="height:4px;background:var(--clr-sand);border-radius:2px;margin:0 0 4px">
            <div style="height:100%;width:${activePct}%;background:${barCol};border-radius:2px;transition:width 0.3s"></div>
          </div>
          ${zu ? `<div style="font-size:12px;color:var(--clr-text-light);padding:2px 8px 0">${kuenftig ? 'Künftiges Ausbildungsjahr – noch keine geprüfte Woche.' : frueher ? `Früheres Ausbildungsjahr – ${geprueftCount}/${activeCount} Wochen geprüft${maengelCount ? '' : ', keine offenen Mängel'}.` : `${geprueftCount}/${activeCount} Wochen geprüft.`} <a href="#" onclick="event.preventDefault();KontrolleHandler.toggleAJ(${nr}, true)" style="color:var(--clr-forest)">Aufklappen</a></div>` : renderKWGrid(jahr)}
        </div>`;
      }).join(''); })()}
      ${(() => {
        // Einträge in Wochen, die laut Stammdaten vor dem Beginn oder nach dem
        // Ende liegen (z.B. nach einer Korrektur des Ausbildungsbeginns): zeigen
        const waisen = App.rasterWaisen(s.id);
        if (!waisen.length) return '';
        const zellen = waisen.map(r => ({ aj: r.ausbildungsjahr, kw: r.kalenderwoche, sy: rInfo.firstSY != null ? rInfo.firstSY + (r.ausbildungsjahr - rInfo.erstesAJ) : null, aktiv: true }));
        return `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-amber)">
          <div class="card-header" style="flex-wrap:wrap;gap:6px">Einträge außerhalb der Ausbildungszeit <span style="font-weight:400;font-size:12px;color:var(--clr-text-light)">– diese Wochen liegen vor dem Ausbildungsbeginn oder nach dem Ende laut Stammdaten. Bitte Beginn und Ende prüfen oder die Einträge leeren.</span></div>
          ${App.rasterZeilen(zellen, true).map((row, ri) => `<div class="kw-grid" data-jahr="x" data-row="${ri}">${row.zellen.map((z, ci) => kwZelle(z, 'x', ri, ci)).join('')}</div>`).join('')}
        </div>`;
      })()}

      <!-- Fehltage (Ergebnis und Bemerkung stehen in der festen Leiste unten) -->
      ${(() => { const fz = App.fehlzeitenStand(s); return `<div class="card" style="margin-bottom:12px">
        <div class="card-header" title="Zeiten ohne aktive Ausbildung: Krankheit und unentschuldigtes Fehlen. Urlaub und Berufsschule sind Ausbildungszeit und zählen nicht.">Fehltage <span style="font-weight:400;font-size:12px;color:var(--clr-text-light)">(Krankheit, unentschuldigt – ohne Urlaub und Berufsschule)</span></div>
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);font-size:13px">
          ${rInfo.jahre.map(j => `<span>AJ${j.nr}: <strong id="fehlSumAj${j.nr}_display">${fehlJe[j.nr] || 0}</strong></span>`).join('')}<span id="fehlSumAussen" title="Fehltage in Wochen außerhalb der Ausbildungszeit laut Stammdaten"${fehlJe.x ? '' : ' style="display:none"'}>außerhalb: <strong id="fehlSumAussenZahl">${fehlJe.x || 0}</strong></span>
          <span style="font-size:12px;color:var(--clr-text-light)">│</span>
          <span style="font-size:15px;font-weight:700;color:var(--clr-forest-dark)">Gesamt: <span id="fehlGesamt">${fehlGesamt}</span> Tage</span>
          <input type="hidden" id="fehlGesamtInput" value="${fehlGesamt}">
          <span style="font-size:12px;color:var(--clr-text-light)">│</span>
          <label style="font-size:12px;color:var(--clr-text-light);display:flex;align-items:center;gap:4px" title="Fehltage, die pauschal (nicht wochengenau) erfasst wurden – z.B. aus der Nacherfassung eines Papierbogens. Werden zur KW-Summe addiert.">pauschal:
            <input type="number" min="0" max="999" class="form-control" style="width:58px;padding:2px 4px;font-size:12px;text-align:center" value="${ke.fehltage_pauschal || 0}" onchange="KontrolleHandler.setFehltagePauschal(${s.id}, ${ke.id}, this.value)">
            <span id="fehlPauschalAnzeige" style="display:none">${ke.fehltage_pauschal || 0}</span>
          </label>
          <span style="font-size:12px;color:var(--clr-text-light)">│</span>
          <label style="font-size:12px;color:var(--clr-text-light);display:flex;align-items:center;gap:4px" title="Anzahl der Erfahrungsberichte – freiwillige Angabe, nur wenn gezählt wird">Erfahrungsberichte:
            <input type="number" min="0" max="999" class="form-control" value="${ke.sachberichte_anzahl || ''}" placeholder="–" onchange="KontrolleHandler.saveField('sachberichte_anzahl',this.value)" style="width:58px;padding:2px 4px;font-size:12px;text-align:center">
          </label>
          <label style="font-size:12px;color:var(--clr-text-light);display:flex;align-items:center;gap:4px" title="Anzahl der Pflanzenberichte (Pflanze der Woche) – freiwillige Angabe, nur wenn gezählt wird">Pflanzenberichte:
            <input type="number" min="0" max="999" class="form-control" id="kePflanzenberichte" value="${ke.pflanzenberichte_anzahl || ''}" placeholder="–" onchange="KontrolleHandler.saveField('pflanzenberichte_anzahl',this.value)" style="width:58px;padding:2px 4px;font-size:12px;text-align:center">
          </label>
          <span style="font-size:12px;color:var(--clr-sage);margin-left:auto">= KW-Einträge + pauschal</span>
        </div>
        <div id="fehlProzentZeile" style="font-size:12px;margin-top:6px;padding:0 10px;color:${fz.warn ? 'var(--clr-red)' : 'var(--clr-text-light)'}" title="Maßstab der Praxis in Baden-Württemberg: geringfügige Fehlzeiten von i.d.R. ${fz.schwelle} % der zurückgelegten Ausbildungszeit stehen der Zulassung nicht entgegen (Einzelfallentscheidung, verschuldet oder unverschuldet ist unerheblich)">
          ${this._fehlProzentHtml(fz)}
        </div>
      </div>`; })()}

      </div><!-- /lock overlay -->

      <!-- Kontrollfortschritt (Abschluss steht in der Übersicht) -->
      ${(() => {
        const done = this.currentSchuelerList.filter(sc => {
          const r = App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, sc.id]);
          return r && r !== '';
        }).length;
        const open = total - done;
        const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
        const isDone = termin?.status === 'durchgefuehrt';
        return `<div class="card" style="margin-top:4px;border-left:4px solid ${isDone ? 'var(--clr-green)' : open === 0 ? 'var(--clr-leaf)' : 'var(--clr-amber)'}">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <div>
              <strong style="font-size:14px">${isDone ? '✓ Kontrolle abgeschlossen' : 'Kontrollfortschritt'}</strong>
              <div style="font-size:12px;color:var(--clr-text-light);margin-top:2px" data-sync-progress>
                ${done} von ${total} Azubis kontrolliert${open > 0 ? ` – <strong>${open} offen</strong>` : ' – <strong style="color:var(--clr-green)">alle fertig!</strong>'}
                ${isDone ? ` · Abgeschlossen am ${formatDate(termin.durchgefuehrt_datum)}` : ''}
              </div>
              <div style="width:200px;height:6px;background:var(--clr-sand);border-radius:3px;margin-top:6px;overflow:hidden">
                <div data-sync-progress-bar style="width:${total?Math.round(done/total*100):0}%;height:100%;background:${done===total?'var(--clr-green)':'var(--clr-leaf)'};border-radius:3px;transition:width 0.3s"></div>
              </div>
            </div>
            <div class="btn-group">
              ${!isDone ? `<button class="btn ${open===0?'btn-success':'btn-primary'}" onclick="KontrolleHandler.abschliessen()">${open === 0 ? '✓ Termin abschließen' : `Termin abschließen (${open} offen)`}</button>` : `<button class="btn btn-secondary" onclick="KontrolleHandler.reopenKontrolle()">Termin wieder öffnen</button>`}
            </div>
          </div>
        </div>`;
      })()}

      <!-- Feste Leiste: Ergebnis, Bemerkung, Wiedervorlage, Navigation – bei jedem Azubi sofort erreichbar -->
      <div class="ke-leiste" id="lockableLeiste" style="${isLocked ? 'pointer-events:none;opacity:0.5' : ''}">
        <div class="ke-griff" id="keGriff" role="separator" aria-orientation="horizontal" tabindex="0" aria-label="Höhe der Ergebnisleiste – ziehen oder Pfeiltasten, Doppelklick setzt zurück" title="Ziehen: Bemerkungsfeld höher oder niedriger · Doppelklick: automatisch"></div>
        <div class="ke-ergebnis">
          <span class="ke-titel">Ergebnis</span>
          ${(() => { const bf = App.befundAus(ke.ergebnis); return `
          <label class="erg-pill erg-offen" title="Noch nicht bewertet (⇧0)"><input type="radio" name="ergebnis" value="" data-befund="" ${!bf.befund ? 'checked' : ''} onchange="KontrolleHandler.setzeBefund('')">offen</label>
          <label class="erg-pill erg-ok" title="Berichtsheft war in Ordnung (⇧1)"><input type="radio" name="ergebnis" value="in_ordnung" data-befund="ok" ${bf.befund === 'ok' ? 'checked' : ''} onchange="KontrolleHandler.setzeBefund('ok')">✓ In Ordnung<kbd>⇧1</kbd></label>
          <label class="erg-pill erg-mangel" title="Mängel festgestellt – Nachweisweg daneben wählen (⇧2, Weg ⇧3–6)"><input type="radio" name="ergebnis" value="maengel" data-befund="maengel" ${bf.befund === 'maengel' ? 'checked' : ''} onchange="KontrolleHandler.setzeBefund('maengel')">✗ Mängel<kbd>⇧2</kbd></label>
          <label id="keWegLabel" class="ke-weg-label" for="keWeg" style="${bf.befund === 'maengel' ? '' : 'display:none'}">Nachweis</label>
          <select id="keWeg" class="form-control ke-weg" aria-label="Nachweisweg" title="Wie kommt der Nachweis? (⇧3 nächste Durchsicht · ⇧4 E-Mail · ⇧5 Post · ⇧6 persönlich)" style="${bf.befund === 'maengel' ? '' : 'display:none'}" onchange="KontrolleHandler.setzeWeg(this.value)">
            ${App.wegeWaehlbar(bf.weg).map((w, wi) => `<option value="${w.val}" ${bf.weg === w.val ? 'selected' : ''}>${esc(w.label)}${w.val === 'naechste_durchsicht' ? ' (⇧3)' : w.val === 'email' ? ' (⇧4)' : w.val === 'post' ? ' (⇧5)' : w.val === 'persoenlich' ? ' (⇧6)' : ''}</option>`).join('')}
          </select>`; })()}
          <span id="wvSection" class="ke-wv" style="${ke.ergebnis && ke.ergebnis !== 'in_ordnung' ? '' : 'display:none'}">
            <label for="wvDatum" id="wvLabel">${this._wvLabel(ke.ergebnis)}</label>
            <input type="date" class="form-control" id="wvDatum" value="${this.wvOhneDatum(ke.ergebnis) ? '' : this.getWVDate(ke.id)}" style="${this.wvOhneDatum(ke.ergebnis) ? 'display:none' : ''}" title="Termin der Wiedervorlage – freiwillig. Leer = ohne Termin: die Wiedervorlage bleibt offen, wird aber nicht überfällig. Bei persönlicher Vorlage im RP der vereinbarte Termin." onchange="KontrolleHandler.saveWV(${ke.id},this.value)">
            <button type="button" class="ke-wv-x" id="wvLeeren" style="${this.wvOhneDatum(ke.ergebnis) || !this.getWVDate(ke.id) ? 'display:none' : ''}" onclick="KontrolleHandler.wvLeeren(${ke.id})" title="Termin entfernen – Wiedervorlage ohne Termin" aria-label="Termin der Wiedervorlage entfernen">✕</button>
            <span id="wvNaechste" class="ke-wv-text" style="${this.wvOhneDatum(ke.ergebnis) ? '' : 'display:none'}" title="Nachholung bei der nächsten Durchsicht – ohne festes Datum">bei der nächsten Durchsicht</span>
          </span>
        </div>
        <div class="ke-zeile2">
          <textarea class="form-control" rows="1" id="keBemerkung" placeholder="Bemerkung zum Berichtsheft…" onchange="KontrolleHandler.saveField('bemerkung',this.value)" oninput="KontrolleHandler.bemerkungWachsen(this)" aria-label="Bemerkung zum Berichtsheft">${esc(ke.bemerkung)}</textarea>
          ${App.getTextbausteine().length ? this._menue('✎', App.getTextbausteine().map((b, i) => ({ label: esc(b), onclick: `KontrolleHandler.textbausteinEinfuegen(${i})` })), 'Textbaustein an die Bemerkung anhängen', 'klein oben') : ''}
          <button class="btn btn-secondary" onclick="KontrolleHandler.prev()" ${this._nachbarIndex(-1) < 0 ? 'disabled' : ''} title="Vorheriger Azubi (Strg+←)">‹ Zurück</button>
          ${(() => { const m = this.weiterModus(); const lbl = m === 'naechster' ? '✓ Fertig, nächster offener' : m === 'bleiben' ? '✓ Fertig (speichern)' : '✓ Fertig → Übersicht'; const t = m === 'naechster' ? 'Berichtsheft fertig: Änderungen werden sofort auf das Netzlaufwerk geschrieben, der Azubi freigegeben und der nächste ohne Ergebnis geöffnet' : 'Berichtsheft fertig: Änderungen werden sofort auf das Netzlaufwerk geschrieben, der Azubi freigegeben' + (m === 'bleiben' ? '' : ' und die Übersicht geöffnet – das nächste Heft wählen Sie dort'); return `<button class="btn btn-success" style="font-weight:600" onclick="KontrolleHandler.fertig()" title="${t}">${lbl}</button>`; })()}
          <button class="btn btn-secondary" onclick="KontrolleHandler.next()" ${this._nachbarIndex(1) < 0 ? 'disabled' : ''} title="Nächster Azubi (Strg+→)">Weiter ›</button>
          ${this._menue('⋯', [
            { label: 'Nach „Fertig“ / Auto-Weiter nach „In Ordnung“:', onclick: '', title: 'Was nach dem Ergebnis passiert – die Berichtshefte liegen am Kontrolltag nicht in Listenreihenfolge vor' },
            ...this.WEITER_MODI.map(([k, l]) => ({ label: `${this.weiterModus() === k ? '◉' : '○'} ${l}`, onclick: `KontrolleHandler.weiterModusSetzen('${k}');KontrolleHandler.renderSchueler()` })),
            { trenner: true },
            { label: '▤ Durchsichtsbogen dieses Azubis (PDF)', onclick: `PDFExport.generateSingle(${this.currentTerminId},${s.id})` },
            { label: '✉︎ E-Mail an den Betrieb (mit Bogen)', onclick: `KontrolleHandler.betriebMailFuer([${s.id}])`, title: 'Ergebnis und Durchsichtsbogen nur dieses Azubis an den Betrieb – als Outlook-Entwurf mit Anhang oder zum Öffnen. Die Nachbereitung des ganzen Termins bleibt davon unberührt.' },
            { label: `▤ Alle Bögen dieses Termins (PDF, ${total})`, onclick: `PlanungHandler.exportTerminPDF(${this.currentTerminId})` },
            { trenner: true },
            { label: 'Freigeben ohne Wechsel', onclick: 'KontrolleHandler.saveAndReleaseExplicit()', title: 'Änderungen sofort auf das Netzlaufwerk schreiben und den Azubi für Kollegen freigeben, ohne weiterzublättern' },
            { label: '⇈ Stand dieses Rechners für alle übernehmen', onclick: `Konsole.ausschreibenDialog(${this.currentTerminId},${s.id})`, title: 'Zeigt ein Kollege für diesen Azubi einen anderen Stand: den Stand DIESES Rechners (Ergebnis, alle Wochen, Mängel, Wiedervorlagen) als neueste Änderung ins Protokoll schreiben – alle übernehmen ihn' },
            { trenner: true },
            { label: '→ Einem anderen Termin zuweisen …', onclick: `KontrolleHandler.terminZuweisenDialog({ ids: [${s.id}], quelleId: ${this.currentTerminId}, nach: 'einzeln' })`, title: 'Diesen Azubi zusätzlich einem anderen geplanten oder einem neuen Termin zuweisen (z. B. Nachholtermin) – einzeln zugeordnete Azubis ohne Ergebnis lassen sich dabei verschieben' },
            { label: '☎ Beratungsgespräch Betrieb vormerken (§ 76)', onclick: `WiedervorlagenHandler.beratungAnlegen(${s.id})`, title: 'Beratungsgespräch mit dem Ausbildungsbetrieb als Wiedervorlage vormerken (§ 76 Abs. 1 BBiG) – die Stufe vor dem Prüfungsausschuss' },
          ], 'Auto-Weiter, PDFs, Freigabe und Beratung', 'oben')}
        </div>
      </div>
    </div>`;
    // Tastaturbedienung sofort möglich: die zuvor fokussierte Zelle wieder
    // fokussieren (ein Neuzeichnen durch den Abgleich darf den Cursor nicht
    // versetzen – der nächste Buchstabe träfe sonst die falsche Woche), sonst
    // die erste ungeprüfte aktive KW. Bei Kollegen-Sperre gar nicht.
    // Ergebnisleiste: Bemerkung auf Textgröße bzw. gemerkte Höhe, Griff verdrahten
    try { this._leisteInit(); } catch(e) {}
    // Abgelegtes Berichtsheft (PDF) wartet auf genau diese Einzelansicht
    try { if (typeof HeftPdf !== 'undefined') HeftPdf.nachRender(); } catch(e) {}
    setTimeout(() => {
      if (this.currentLock) return;
      const c = (fokusVorher && document.querySelector(`.kw-cell[data-aj="${fokusVorher.aj}"][data-kw="${fokusVorher.kw}"]`))
        || document.querySelector('.kw-cell:not(.kw-inactive):not(.kw-ok):not(.kw-session)') || document.querySelector('.kw-cell:not(.kw-inactive)');
      if (c && c.focus) { try { c.focus({ preventScroll: true }); } catch(e) { c.focus(); } }
    }, 40);
  },
  _wvDefaultFuer(ergebnis) {
    const termin = App.query('SELECT geplant_datum FROM kontrolltermine WHERE id=?', [this.currentTerminId])[0];
    const nextTermin = App.query("SELECT geplant_datum FROM kontrolltermine WHERE status='geplant' AND geplant_datum > ? ORDER BY geplant_datum LIMIT 1", [termin?.geplant_datum || '']).map(r => r.geplant_datum)[0] || '';
    // Fristen aus den Einstellungen (App.wvFristen). „Nachholung bei nächster
    // Durchsicht“ hat KEIN Datum: die Frist ist die nächste Kontrolle selbst,
    // ein Datum wäre nur geraten und machte die Wiedervorlage überfällig.
    if (ergebnis === 'nachholung_naechste_durchsicht') return '';
    // Persönliche Vorlage im RP: das Datum ist ein vereinbarter Termin, kein
    // Fristvorschlag – es bleibt leer, bis es von Hand eingetragen wird
    if (App.wvIstTermin(ergebnis)) return '';
    return App.wvFrist(ergebnis in App.WV_FRISTEN_STANDARD ? ergebnis : 'berichte_bis_termin_email');
  },
  // Hat diese Wiedervorlage ein Datum? (Nachholung bei nächster Durchsicht: nein)
  wvOhneDatum(ergebnis) { return ergebnis === 'nachholung_naechste_durchsicht'; },
  // Wiedervorlage-Feld in der Leiste: Datum oder Text „bei der nächsten Durchsicht“
  _wvFeldAnzeigen(ergebnis) {
    const sec = document.getElementById('wvSection'), inp = document.getElementById('wvDatum'), txt = document.getElementById('wvNaechste');
    if (!sec) return;
    sec.style.display = (ergebnis && ergebnis !== 'in_ordnung') ? '' : 'none';
    const ohne = this.wvOhneDatum(ergebnis);
    if (inp) { inp.style.display = ohne ? 'none' : ''; if (ohne) inp.value = ''; }
    if (txt) txt.style.display = ohne ? '' : 'none';
    // Beschriftung: „Termin im RP“ bei persönlicher Vorlage, sonst „Wiedervorlage“
    const lbl = document.getElementById('wvLabel');
    if (lbl) lbl.textContent = this._wvLabel(ergebnis);
    this._wvLeerenAnzeigen();
  },
  _wvLabel(ergebnis) { return App.wvIstTermin(ergebnis) ? 'Termin im RP' : 'Wiedervorlage'; },
  // Knopf „✕“ neben dem Datum: nur sichtbar, wenn ein Datum eingetragen ist
  _wvLeerenAnzeigen() {
    const inp = document.getElementById('wvDatum'), x = document.getElementById('wvLeeren');
    if (x) x.style.display = inp && inp.style.display !== 'none' && inp.value ? '' : 'none';
  },
  // Termin entfernen: die Wiedervorlage bleibt, aber ohne Termin
  wvLeeren(keId) {
    const inp = document.getElementById('wvDatum');
    if (inp) inp.value = '';
    this.saveWV(keId, '');
  },

  getWVDate(keId) {
    const wv = App.query(`SELECT frist_datum FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 1`, [keId]);
    return wv.length ? wv[0].frist_datum : '';
  },

  // Felder, deren Wert einen automatischen Satz in die Bemerkung schreibt
  AUTO_HINWEIS_FELDER: ['p_1_1_ausbildungsplan', 'p_1_1_gefuehrt', 'p_1_1_unterschrift', 'p_1_4_auszubildende', 'p_1_5_bescheinigungen', 'p_1_5_gefuehrt', 'f_1_6_ausbildungsbetrieb'],
  // Zeilen zu Mängel-Codes: { code: zeile | null } für die genannten Codes
  _autoHinweiseCodes(sid, codes) {
    const neu = {};
    codes.forEach(c => { if (App.HINWEISE_CODES[c]) neu[c] = App.autoHinweisCode(sid, c); });
    return neu;
  },
  // Nach jeder Code-Änderung im Raster (Tasten, Modal, Undo): die Zeilen der
  // betroffenen Codes in der Bemerkung des Kontrollergebnisses nachziehen –
  // aufgerufen aus KWNav.persistCodes
  autoHinweiseCodesNachziehen(keId, sid, codes) {
    try {
      const ke = App.query('SELECT id, bemerkung FROM kontrollergebnisse WHERE id=?', [keId])[0];
      if (!ke) return;
      const neu = this._autoHinweiseCodes(sid, codes);
      if (!Object.keys(neu).length) return;
      const text = App.bemerkungMitAutoZeilen(ke.bemerkung, neu);
      if (text === (ke.bemerkung || '')) return;
      App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [text, keId]);
      const ta = document.getElementById('keBemerkung');
      const s = this.currentSchuelerList && this.currentSchuelerList[this.currentIndex];
      if (ta && s && s.id === sid && this.currentTerminId && App.scalar('SELECT kontrolltermin_id FROM kontrollergebnisse WHERE id=?', [keId]) === this.currentTerminId) { ta.value = text; this.bemerkungWachsen(ta); }
    } catch(e) { console.warn('Automatische Hinweise:', e); }
  },

  // Whitelist erlaubter Feldnamen für saveField() – schützt gegen SQL-Injection
  _allowedFields: new Set(['ergebnis','bemerkung','p_1_1_ausbildungsplan','p_1_1_gefuehrt','p_1_1_unterschrift','p_1_4_auszubildende','p_1_5_bescheinigungen','p_1_5_gefuehrt','f_1_2_vertragliche_regelungen','f_1_6_ausbildungsbetrieb','sachberichte_anzahl','pflanzenberichte_anzahl','anwesend','heft_form','heft_notiz','bescheinigungen_anzahl','zulassung_ap','pruefungsausschuss']),

  saveField(field, value) {
    if (!this._allowedFields.has(field)) {
      console.error('saveField: ungültiger Feldname:', field);
      return;
    }
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    // Fortsetzung nach „Trotzdem ändern“ nur, wenn noch derselbe Azubi offen ist –
    // ein „Weiter ›“ zwischen Rückfrage und Antwort schrieb sonst A's Eingabe auf B
    const sidFest = s.id;
    if (!this._pruefeAbgeschlossen(() => {
      const jetzt = this.currentSchuelerList[this.currentIndex];
      if (!jetzt || jetzt.id !== sidFest) { App.toast(`Änderung für ${s.nachname}, ${s.vorname} nicht übernommen – inzwischen ist ein anderer Azubi geöffnet. Bitte dort erneut eingeben.`, 'warning'); return; }
      this.saveField(field, value);
    })) return;
    const ke = App.query(`SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?`, [this.currentTerminId, s.id])[0];
    if (!ke) return;
    if (field === 'heft_form') value = App.heftForm(value);
    // Zählfelder: leer = 0, nie negativ
    if (field === 'bescheinigungen_anzahl' || field === 'sachberichte_anzahl' || field === 'pflanzenberichte_anzahl') value = Math.max(0, parseInt(value, 10) || 0);
    if (field === 'heft_notiz') { value = App.heftNotizNormal(value); const nf = document.getElementById('keHeftNotiz'); if (nf) nf.value = value; }
    // Ein Ergebnis heißt: das Heft lag vor – „wird digital nachgereicht“ wird zu „digital“
    const heftEingang = field === 'ergebnis' && !!value && ke.heft_form === 'digital_offen';
    const keId = ke.id;
    const pruefer = this.activePruefer || '';

    // Push undo entry
    const fieldLabels = {heft_form:'Vorlage des Hefts',heft_notiz:'Notiz',ergebnis:'Ergebnis',bemerkung:'Bemerkung',p_1_1_ausbildungsplan:'Ausbildungsplan',p_1_1_gefuehrt:'Ausbildungsplan geführt',p_1_1_unterschrift:'Ausbildungsplan unterschrieben',p_1_5_gefuehrt:'Zusammenstellung geführt',p_1_4_auszubildende:'Auszubildende',p_1_5_bescheinigungen:'Bescheinigungen',f_1_2_vertragliche_regelungen:'Vertragliches',f_1_6_ausbildungsbetrieb:'Betrieb/Skizze',sachberichte_anzahl:'Erfahrungsberichte',anwesend:'Anwesend'};
    const inOrdnung = field === 'ergebnis' && value === 'in_ordnung';
    const wvOffenVorher = inOrdnung ? App.query("SELECT id FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig') AND COALESCE(art,'') != 'beratung_betrieb'", [s.id]).length : 0;
    // Automatische Hinweise in der Bemerkung: fehlende oder nicht geführte
    // Pflichtteile schreiben/entfernen ihren Satz; ein Mängel-Ergebnis zieht
    // die Zeilen zu allen offenen Mängel-Codes nach (was nachzuholen ist)
    const bemVorher = ke.bemerkung || '';
    let bemNeu = bemVorher;
    // Haupt- und Unterpunkt nie doppelt: fehlt der Hauptpunkt (1.1 / 1.5),
    // steht nur sein Satz – die Sätze „nicht geführt“ / „Unterschrift fehlt“
    // entfallen und kommen zurück, sobald der Hauptpunkt wieder vorhanden ist
    if (this.AUTO_HINWEIS_FELDER.includes(field)) bemNeu = App.bemerkungMitAutoZeilen(bemVorher, App.autoHinweisePflicht({ ...ke, [field]: value }, App.hinweisFamilie(field)));
    else if (field === 'ergebnis' && value && value !== 'in_ordnung') bemNeu = App.bemerkungMitAutoZeilen(bemVorher, this._autoHinweiseCodes(s.id, Object.keys(App.HINWEISE_CODES)));
    const bemGeaendert = bemNeu !== bemVorher;
    const nebenwirkungen = (inOrdnung ? ' + Pflichtteile' : '') + (wvOffenVorher ? ` + ${wvOffenVorher} WV` : '') + (bemGeaendert ? ' + Bemerkung' : '');
    // Alles, was diese Eingabe nach sich zieht, ist EIN Rückgängig-Schritt
    App.undoSchritt(`${fieldLabels[field]||field}${nebenwirkungen} bei ${s.nachname}`, [{ keId, sid: s.id }],
      () => this._saveFieldKern({ field, value, s, ke, keId, pruefer, heftEingang, bemNeu, bemGeaendert }), () => this._nachUndo());
  },
  _saveFieldKern({ field, value, s, ke, keId, pruefer, heftEingang, bemNeu, bemGeaendert }) {
    App.run(`UPDATE kontrollergebnisse SET ${field}=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`, [value, pruefer, keId]);
    if (heftEingang) {
      this._heftEingegangen(ke);
      const hf = document.getElementById('keHeftForm'); if (hf) hf.value = 'digital';
      App.toast('Berichtsheft liegt digital vor – „wird digital nachgereicht“ ist erledigt', 'info');
    }
    // Wer das Ergebnis festgestellt hat, unterschreibt den Bogen
    if (field === 'ergebnis' && value) App.run('UPDATE kontrollergebnisse SET pruefer=? WHERE id=?', [pruefer, keId]);
    if (bemGeaendert) {
      App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [bemNeu, keId]);
      const ta = document.getElementById('keBemerkung');
      if (ta) { ta.value = bemNeu; this.bemerkungWachsen(ta); }
      if (field !== 'ergebnis') {
        App.toast(App.autoHinweisPflicht(field, value) ? 'Hinweis in die Bemerkung übernommen' : 'Hinweis aus der Bemerkung entfernt', 'info');
      } else App.toast('Nachzuholende Mängel in die Bemerkung übernommen', 'info');
    }
    // Auswahl einfärben; fehlt ein Hauptpunkt, sind seine Unterpunkte gesperrt
    if (this.AUTO_HINWEIS_FELDER.includes(field)) {
      const sel = document.querySelector(`[data-field="${field}"]`);
      const fehlt = App.pflichtFehlt(value);
      this._pflWahlFaerben(sel, App.pflichtStufe(field, value));
      // 1.1: fehlt der Plan, sind „geführt“ und „Unterschrift“ gesperrt. Bei 1.5
      // führt die eine Auswahl „Zusammenstellung“ beide Felder – nichts zu sperren.
      document.querySelectorAll(`[data-haupt="${field}"]`).forEach(el => { el.disabled = fehlt; });
      if (field === 'p_1_5_bescheinigungen' || field === 'p_1_5_gefuehrt') this._zusammenstellungAnzeigen({ ...ke, [field]: value });
    }
    if (field === 'bescheinigungen_anzahl') {
      const st = document.getElementById('keUbaStand');
      if (st) st.innerHTML = this._ubaStandHtml(s, value);
    }

    // When "In Ordnung" → auto-set all Pflichtteile to "ja"
    if (field === 'ergebnis' && value === 'in_ordnung') {
      // …und alle Wochen bis zur Vorwoche des Kontrolltags gelten als gesehen
      // (nur fehlende Wochen werden ergänzt, Codes bleiben)
      try { this._markiereGeprueftBisVorwoche(keId, s.id); } catch(e) {}
      this.PFLICHT_AUTO_JA.forEach(pf => {
        App.run(`UPDATE kontrollergebnisse SET ${pf}='ja' WHERE id=? AND (${pf}='' OR ${pf} IS NULL)`, [ke.id]);
        // Update UI dropdown
        const sel = document.querySelector(`[data-field="${pf}"]`);
        if (sel && (!sel.value || sel.value === '')) { sel.value = 'ja'; this._pflWahlFaerben(sel, 'gut'); }
      });
      this._zusammenstellungAnzeigen(App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [keId])[0]);
    }

    // Zusatzvereinbarung (1.2): Beschriftung „Erfahrungsberichte verbindlich / nur
    // Hinweis“ nachführen (Wetter zählt unabhängig davon für alle)
    if (field === 'f_1_2_vertragliche_regelungen') { this._aktuellesKE = { ...ke, [field]: value }; this.renderSchueler(); }
    // Show/hide WV section
    if (field === 'ergebnis') {
      this._wvFeldAnzeigen(value);
      // Wiedervorlage folgt dem Ergebnis: Art nachziehen, fehlende anlegen,
      // eine nach „In Ordnung" automatisch geschlossene wieder öffnen
      if (value && value !== 'in_ordnung') {
        const wvId = this._wvNachErgebnis(keId, s.id, value);
        const inp = document.getElementById('wvDatum');
        if (inp && wvId) inp.value = App.scalar('SELECT frist_datum FROM wiedervorlagen WHERE id=?', [wvId]) || '';
        // ✕ „Termin entfernen“ erst jetzt nachführen – das Datum steht erst seit dieser Zeile im Feld
        this._wvLeerenAnzeigen();
      } else if (!value && ke.ergebnis && ke.ergebnis !== 'in_ordnung') {
        // Ergebnis zurückgesetzt: die dazu automatisch angelegte Wiedervorlage
        // geht mit – außer sie wurde schon verschickt oder trägt Notizen
        App.query(`SELECT w.id FROM wiedervorlagen w WHERE w.kontrollergebnis_id=? AND w.status IN ('offen','ueberfaellig') AND w.art=?
          AND COALESCE(w.versand_datum,'')='' AND COALESCE(w.mahnstufe,0)=0 AND NOT EXISTS (SELECT 1 FROM wiedervorlage_notizen n WHERE n.wiedervorlage_id=w.id)`, [keId, ke.ergebnis])
          .forEach(w => App.run('DELETE FROM wiedervorlagen WHERE id=?', [w.id]));
      }
      // Quick-Nav-Kachel dieses Azubis sofort grün/grau färben
      const btn = document.querySelector(`#quickNavGrid button:nth-child(${this.currentIndex + 1})`);
      if (btn) { btn.classList.toggle('btn-success', !!value); }
      // Nach "In Ordnung" je nach Einstellung: zur Übersicht (Standard), zum
      // nächsten offenen Azubi oder in der Ansicht bleiben
      const weiter = this.weiterModus();
      if (value === 'in_ordnung' && weiter !== 'bleiben') {
        App.toast(weiter === 'naechster' ? '✓ In Ordnung – weiter zum nächsten offenen Azubi' : '✓ In Ordnung – zurück zur Übersicht', 'success');
        const tidAuto = this.currentTerminId;
        setTimeout(() => {
          if (!(App.currentView === 'kontrolle' && this._viewMode === 'einzeln' && this.currentTerminId === tidAuto)) return;
          // Inzwischen weitergeblättert oder das Ergebnis zurückgenommen: nicht wegspringen
          const jetzt = this.currentSchuelerList[this.currentIndex];
          if (!jetzt || jetzt.id !== s.id || App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=?', [keId]) !== 'in_ordnung') return;
          if (weiter === 'naechster') { if (this.currentTerminId === tidAuto) this.nextOffen(); return; }
          this.saveAndRelease();
          this._viewMode = 'uebersicht';
          this.renderUebersicht();
        }, 700);
      }

      // Auto-erledige offene Wiedervorlagen wenn "in Ordnung"
      if (value === 'in_ordnung') {
        const openWVs = App.query("SELECT id, kontrollergebnis_id, art FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig') AND COALESCE(art,'') != 'beratung_betrieb'", [s.id]);
        if (openWVs.length) {
          const today = todayStr();
          openWVs.forEach(wv => {
            App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung='Automatisch erledigt – Berichtsheft bei erneuter Durchsicht in Ordnung' WHERE id=?", [today, wv.id]);
          });
          App.toast(openWVs.length + ' Wiedervorlage' + (openWVs.length > 1 ? 'n' : '') + ' automatisch als erledigt markiert', 'success');
          this._mailNachNachtrag(keId, openWVs);
        }
      }
      this._zulassungNachziehen(keId, s.id); // erst jetzt: „In Ordnung“ hat offene Wiedervorlagen erledigt
    }
  },

  // „Zul.“ (Berichtsheft-Voraussetzung erfüllt) folgt dem Befund auch zurück:
  // automatisch gesetzt bei „In Ordnung“, blieb das Häkchen bisher stehen, wenn
  // danach Mängel eingetragen wurden – und stand so auf dem Bogen. Nur bei einer
  // Änderung am Azubi; eine begründete Einzelfallentscheidung bleibt.
  _zulassungNachziehen(keId, sid) {
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [keId])[0];
    if (!ke || ke.zulassung_ap !== 1 || ke.pruefungsausschuss === 1 || String(ke.bemerkung || '').includes(this.ZULASSUNG_TROTZ_PREFIX)) return false;
    const s = App.query('SELECT * FROM schueler WHERE id=?', [sid])[0];
    if (!s) return false;
    const befund = this.zulassungsBefund(s, ke);
    if (befund.ok) return false;
    App.run('UPDATE kontrollergebnisse SET zulassung_ap=0 WHERE id=?', [keId]);
    App.toast(`Häkchen „Berichtsheft-Voraussetzung erfüllt“ zurückgenommen – ${(befund.gruende || []).join(' · ') || 'Voraussetzung fehlt'}`, 'warning', 7000);
    return true;
  },

  // Nachträgliche Durchsicht: der Termin ist schon abgeschlossen (die E-Mails
  // der Nachbereitung sind draußen), jetzt ist das Heft in Ordnung und die
  // Wiedervorlage dieses Ergebnisses erledigt – die Bestätigung an den Betrieb
  // (mit dem aktuellen Bogen) wird gleich angeboten. Nicht am Kontrolltag
  // selbst: dort geht das Ergebnis mit der Nachbereitung hinaus.
  _mailNachNachtrag(keId, wvs) {
    try {
      const wv = (wvs || []).find(w => w.kontrollergebnis_id === keId && w.art !== 'beratung_betrieb');
      if (!wv || typeof Workflows === 'undefined' || typeof WiedervorlagenHandler === 'undefined') return;
      if (!(App.dialogeImDom && App.dialogeImDom()) || !WiedervorlagenHandler.mailNachErledigen()) return;
      const status = App.scalar('SELECT kt.status FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id WHERE ke.id=?', [keId]);
      if (status !== 'durchgefuehrt') return;
      // nach dem Rücksprung in die Übersicht (700 ms), damit das Fenster stehen bleibt
      setTimeout(() => { try { if (App.scalar('SELECT status FROM wiedervorlagen WHERE id=?', [wv.id]) === 'erledigt') Workflows.emailBetriebWV(wv.id, { auto: true }); } catch(e) {} }, 900);
    } catch(e) {}
  },

  // Set all Pflichtteile to "Ja" with one click
  // Pflichtteile eines Archiv-Bogens als [Nr., Bezeichnung, Text] – aufsteigend
  // nach Nummern, mit den Beschriftungen der Auswahl (auch für alte Werte)
  _pflichtArchiv(pflicht) {
    const p = pflicht || {};
    const zus = App.zusammenstellung({ p_1_5_bescheinigungen: p.p_1_5, p_1_5_gefuehrt: p.g_1_5 });
    const planDa = App.pflichtWert('p_1_1_ausbildungsplan', p.p_1_1) === 'ja';
    return [
      ['1.1', 'Ausbildungsplan', App.pflichtLabel('p_1_1_ausbildungsplan', p.p_1_1) + (planDa && p.g_1_1 ? ' – ' + App.pflichtLabel('p_1_1_gefuehrt', p.g_1_1) : '') + (planDa && p.u_1_1 === 'nein' ? ' – Unterschrift fehlt' : '')],
      ['1.2', 'Zusatzvereinbarung', App.pflichtLabel('f_1_2_vertragliche_regelungen', p.f_1_2)],
      ['1.4', 'Der/die Auszubildende', App.pflichtLabel('p_1_4_auszubildende', p.p_1_4)],
      ['1.5', 'Bescheinigungen ÜBA', `${p.besch_anz || 0} Stk.` + (zus ? ' – Zusammenstellung ' + App.pflichtLabel('zusammenstellung', zus) : '')],
      ['1.6', 'Ausbildungsbetrieb / Skizze', App.pflichtLabel('f_1_6_ausbildungsbetrieb', p.f_1_6)],
    ];
  },
  // Auswahl eines Pflichtteils einfärben: 'gut' | 'mangel' | 'teil' | ''
  _pflWahlFaerben(sel, stufe) {
    if (!sel || !sel.classList) return;
    ['gut', 'mangel', 'teil'].forEach(k => sel.classList.toggle('pfl-wahl--' + k, k === stufe));
  },
  // ÜBA: „n/Soll (Gruppe)“ – Soll je Fachrichtung (App.getRequiredUBA)
  _ubaStandHtml(s, anzahl) {
    const soll = App.getRequiredUBA(s.fachrichtung_id), n = Math.max(0, parseInt(anzahl, 10) || 0);
    const gruppe = App.ubaGruppe(s.fachrichtung_id);
    const stufe = n >= soll ? 'gut' : n > 0 ? 'teil' : '';
    return `<span class="pfl-uba-stand${stufe ? ' pfl-uba-stand--' + stufe : ''}" title="Soll über die ganze Ausbildung: ${soll} Lehrgänge${gruppe ? ' (' + gruppe + ')' : ''} – einstellbar unter Einstellungen → Regeln">${n}/${soll}${gruppe ? ' (' + gruppe + ')' : ''}${n >= soll ? ' ✓' : ''}</span>`;
  },
  // Teil 1.5: die Auswahl „Zusammenstellung“ nachführen
  _zusammenstellungAnzeigen(ke) {
    const sel = document.getElementById('keZusammenstellung');
    if (!sel) return;
    const w = App.zusammenstellung(ke);
    sel.value = w;
    this._pflWahlFaerben(sel, App.pflichtStufe('zusammenstellung', w));
  },
  // Teil 1.5: EINE Auswahl (geführt / nicht geführt / nicht vorhanden) schreibt
  // die beiden Felder p_1_5_bescheinigungen und p_1_5_gefuehrt – als ein
  // Rückgängig-Schritt, mit den automatischen Sätzen wie bei jedem Pflichtteil
  zusammenstellungSetzen(wert) {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    if (!this._pruefeAbgeschlossen(() => this.zusammenstellungSetzen(wert))) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (!ke) return;
    const ziel = App.zusammenstellungFelder(wert);
    // „nicht vorhanden“ lässt den Unterpunkt, wie er ist (sein Satz entfällt ohnehin)
    const felder = wert === 'nicht_vorhanden' ? ['p_1_5_bescheinigungen'] : ['p_1_5_bescheinigungen', 'p_1_5_gefuehrt'];
    const teile = [];
    const echt = UndoManager.push;
    UndoManager.push = (text, undo, redo) => { teile.push({ undo, redo }); };
    try {
      felder.forEach(f => { if ((ke[f] || '') !== ziel[f]) this.saveField(f, ziel[f]); });
    } finally { UndoManager.push = echt; }
    if (teile.length) UndoManager.push(`Zusammenstellung (1.5) bei ${s.nachname}`,
      () => { teile.slice().reverse().forEach(t => t.undo()); },
      () => { teile.forEach(t => t.redo()); });
    this._zusammenstellungAnzeigen(App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [ke.id])[0]);
  },

  setAllPflichtOK() {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (!ke) return;
    const fields = this.PFLICHT_AUTO_JA;
    let count = 0;
    fields.forEach(f => {
      if (ke[f] !== 'ja') {
        App.run(`UPDATE kontrollergebnisse SET ${f}='ja', geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`, [this.activePruefer || '', ke.id]);
        count++;
      }
    });
    // „Alle OK“ heißt auch: die Hinweise „fehlt“ / „nicht geführt“ sind erledigt
    const weg = {}; this.AUTO_HINWEIS_FELDER.forEach(f => { weg[f] = null; });
    const bemOhne = App.bemerkungMitAutoZeilen(ke.bemerkung, weg);
    if (bemOhne !== (ke.bemerkung || '')) App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [bemOhne, ke.id]);
    this.renderSchueler();
    App.toast(count ? `${count} Angaben auf „vorhanden / geführt“ gesetzt` : 'Alle Teile waren bereits vorhanden und geführt', count ? 'success' : 'info');
  },

  // Wiedervorlage zum Ergebnis eines Kontrollergebnisses (genau eine je KE):
  // Art = Ergebnis; fehlt sie, wird sie mit Standardfrist angelegt; wurde sie
  // durch ein zwischenzeitliches „In Ordnung" automatisch erledigt, wird sie
  // wieder geöffnet. Liefert die WV-Id.
  _wvNachErgebnis(keId, sid, ergebnis) {
    const wv = App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 1', [keId])[0];
    if (wv) {
      const wiederOeffnen = wv.status === 'erledigt' && /^Automatisch erledigt/.test(wv.erledigt_bemerkung || '');
      // Datum folgt der Art. Der Termin ist optional – ein bewusst geleertes
      // Datum bleibt leer. Drei Gruppen: „nächste Durchsicht“ (nie ein Datum),
      // Termin (persönliche Vorlage im RP, von Hand) und Frist (Vorschlag aus
      // den Einstellungen). Innerhalb der Gruppe bleibt, was eingetragen ist;
      // beim Wechsel der Gruppe gilt die Vorgabe der neuen Art.
      // Die Nachholung für Abwesende ist erledigt, sobald ein Ergebnis da ist –
      // ihr Datum gilt nicht für den Nachweis danach.
      const gruppe = (a) => a === 'nachholung_abwesend' ? 'nachholung' : this.wvOhneDatum(a) || App.wvNaechsteDurchsicht(a) ? 'naechste' : App.wvIstTermin(a) ? 'termin' : 'frist';
      const frist = this.wvOhneDatum(ergebnis) ? '' : (gruppe(wv.art) === gruppe(ergebnis) ? (wv.frist_datum || '') : this._wvDefaultFuer(ergebnis));
      if (wiederOeffnen) App.run("UPDATE wiedervorlagen SET art=?, frist_datum=?, status='offen', erledigt_datum='', erledigt_bemerkung='' WHERE id=?", [ergebnis, frist, wv.id]);
      else if (wv.art !== ergebnis || (wv.frist_datum || '') !== frist) App.run('UPDATE wiedervorlagen SET art=?, frist_datum=? WHERE id=?', [ergebnis, frist, wv.id]);
      return wv.id;
    }
    App.run("INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum, status) VALUES (?,?,?,?,'offen')",
      [keId, sid, ergebnis, this._wvDefaultFuer(ergebnis)]);
    return App.scalar('SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 1', [keId]);
  },
  // Termin der Wiedervorlage setzen – oder leeren: leer = ohne Termin
  // (die Wiedervorlage bleibt offen, wird aber nie überfällig)
  saveWV(keId, datum) {
    datum = String(datum || '').trim();
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [keId])[0];
    if (!ke || !ke.ergebnis || ke.ergebnis === 'in_ordnung') return;
    // Upsert wiedervorlage
    const existing = App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=?', [keId]);
    if (existing.length) {
      App.run('UPDATE wiedervorlagen SET frist_datum=?, art=? WHERE kontrollergebnis_id=?', [datum, ke.ergebnis, keId]);
      // Ohne Termin (oder mit einem künftigen) ist nichts mehr überfällig
      if (!datum || datum >= todayStr()) App.run("UPDATE wiedervorlagen SET status='offen' WHERE kontrollergebnis_id=? AND status='ueberfaellig'", [keId]);
      this._wvLeerenAnzeigen();
      if (!datum && !this.wvOhneDatum(ke.ergebnis)) App.toast('Wiedervorlage ohne Termin – sie bleibt offen, wird aber nicht überfällig', 'info');
    } else if (!datum) {
      return;
    } else {
      App.run('INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum) VALUES (?,?,?,?)',
        [keId, ke.schueler_id, ke.ergebnis, datum]);
    }
  },

  editKW(keId, aj, kw, cellEl) {
    // Full modal fallback (opened via Space key or click)
    const codes = ['A','B','C','D','E','F','G','H','I'];
    const labels = ['Unterschrift Azubi','Unterschrift Ausbilder','Berufsschul-/ÜBA-Themen','Wetter','Inhaltlich lückenhaft','Komplette Berichte fehlen','Datum/KW','Fehltage','Sonstiges'];

    const s = this.currentSchuelerList[this.currentIndex];
    const sid = cellEl?.dataset?.sid ? parseInt(cellEl.dataset.sid) : (s ? s.id : null);

    // Mehrfachauswahl (Shift+Klick / Shift+Pfeil): das Fenster gilt für alle
    // markierten Wochen – Häkchen/Fehltage/Bemerkung nur vorbelegt, wenn alle
    // Wochen übereinstimmen; Speichern, OK und Leeren wirken auf alle
    const sel = typeof KWNav !== 'undefined' && KWNav._getSelectedOrFocused ? KWNav._getSelectedOrFocused() : [];
    const zellen = sel.length > 1 && cellEl && sel.includes(cellEl) ? sel : [];
    const ziele = zellen.length ? zellen.map(c => ({ keId: parseInt(c.dataset.ke), aj: parseInt(c.dataset.aj), kw: parseInt(c.dataset.kw), sid: parseInt(c.dataset.sid) }))
                                : [{ keId, aj, kw, sid }];
    const mehrere = ziele.length > 1;

    // WICHTIG: kumulative kw_status lesen (nicht kw_maengel der aktuellen Durchsicht!)
    // Sonst erscheinen Mängel aus früheren Durchsichten unangehakt und werden
    // beim Speichern still gelöscht.
    const zeilen = ziele.map(z => z.sid ? App.query(`SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?`, [z.sid, z.aj, z.kw])[0] || null : null);
    const codesJe = zeilen.map(r => (r?.maengel_codes || '').split(',').filter(Boolean));
    const currentCodes = codes.filter(c => codesJe.every(cs => cs.includes(c)));
    const fehlJe = zeilen.map(r => r?.fehltage || 0);
    const currentFehltage = fehlJe.every(f => f === fehlJe[0]) ? fehlJe[0] : 0;
    const bemJe = zeilen.map(r => r?.bemerkung || '');
    const kwBem = bemJe.every(b => b === bemJe[0]) ? bemJe[0] : '';
    const bausteine = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
    const liste = mehrere && KWNav._kwListe ? KWNav._kwListe(ziele) : '';

    App.openModal(mehrere ? `${ziele.length} KWs – ${liste}` : `KW ${kw} – Ausbildungsjahr ${cellEl && cellEl.dataset && cellEl.dataset.sid ? App.jahrNr(parseInt(cellEl.dataset.sid), aj, kw) : aj}`, `
      ${mehrere ? `<div style="margin-bottom:10px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">Gilt für <strong>${ziele.length} markierte Wochen</strong> (${esc(liste)}): Häkchen, Fehltage und Bemerkung werden in jede Woche übernommen${codesJe.some(cs => cs.length !== currentCodes.length) || !fehlJe.every(f => f === fehlJe[0]) || !bemJe.every(b => b === bemJe[0]) ? ' – <span style="color:var(--clr-amber)">die Wochen sind bisher unterschiedlich belegt, gezeigt wird nur, was allen gemeinsam ist</span>' : ''}</div>` : ''}
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <button class="btn btn-success" style="flex:1;font-weight:600" id="kwBtnOK" onclick="KontrolleHandler.saveKWOk(${keId},${aj},${kw})">✓ Keine Beanstandungen <kbd style="font-size:12px;opacity:0.7;margin-left:4px">O</kbd></button>
      </div>
      <p style="font-size:13px;color:var(--clr-text-light);margin-bottom:8px">Mängel-Codes (<kbd>A</kbd>–<kbd>I</kbd> zum Umschalten):</p>
      ${codes.map((c,i) => `
        <div class="check-row">
          <input type="checkbox" id="kwc_${c}" ${currentCodes.includes(c) ? 'checked' : ''}${c === 'I' ? ' onchange="document.getElementById(\'kwBemSection\').style.display=this.checked?\'\':\'\'"' : ''}>
          <label for="kwc_${c}"><kbd>${c}</kbd> ${labels[i]}</label>
        </div>
      `).join('')}
      <div class="form-group" style="margin-top:12px">
        <label>Fehltage in dieser KW (<kbd>1</kbd>–<kbd>5</kbd>, <kbd>0</kbd> löschen)</label>
        <input type="number" class="form-control" id="kwFehltage" value="${currentFehltage}" min="0" max="7" style="width:80px">
      </div>
      <div id="kwBemSection" style="margin-top:12px;${currentCodes.includes('I') || kwBem ? '' : 'display:none'}">
        <div class="form-group">
          <label>Bemerkung zu KW ${kw} (Sonstiges)</label>
          <textarea class="form-control" id="kwBemText" rows="2" style="font-size:12px" placeholder="Freitext…">${esc(kwBem)}</textarea>
        </div>
        ${bausteine.length ? `<div style="display:flex;flex-wrap:wrap;gap:3px">${bausteine.map((b, bi) => `<button class="btn btn-sm btn-secondary" style="font-size:12px;padding:2px 6px" onclick="bausteinInsert('kwBemText',${bi})" title="${esc(b)}">${esc(b.length > 25 ? b.substring(0,23)+'…' : b)}</button>`).join('')}</div>` : ''}
      </div>
      <div style="font-size:12px;color:var(--clr-text-light);margin-top:12px;border-top:1px solid var(--clr-sand);padding-top:8px">
        <kbd>Enter</kbd> Speichern · <kbd>Esc</kbd> Abbrechen · <kbd>O</kbd> Keine Beanstandungen · <kbd>A</kbd>–<kbd>I</kbd> Codes umschalten
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen <kbd style="font-size:12px;opacity:0.6">Esc</kbd></button>
        <button class="btn btn-danger btn-sm" onclick="KontrolleHandler.clearKW(${keId},${aj},${kw})">Leeren</button>
        <button class="btn btn-primary" onclick="KontrolleHandler.saveKW(${keId},${aj},${kw})">Speichern <kbd style="font-size:12px;opacity:0.6">Enter</kbd></button>`);

    // Store context for keyboard handler
    this._kwModalContext = { keId, aj, kw, cellEl, ziele };

    // Auto-focus the OK button for immediate keyboard use
    setTimeout(() => { const btn = document.getElementById('kwBtnOK'); if (btn) btn.focus(); }, 100);
  },

  // Azubi zum Modal: aus der Zelle, sonst aus dem Kontrollergebnis – nie aus
  // currentIndex (der angezeigte Azubi kann inzwischen ein anderer sein)
  _kwModalSid(keId) {
    const ctx = parseInt(this._kwModalContext?.cellEl?.dataset?.sid);
    return ctx || App.scalar('SELECT schueler_id FROM kontrollergebnisse WHERE id=?', [keId]) || null;
  },
  // Wochen, auf die das Fenster wirkt: bei Mehrfachauswahl alle beim Öffnen
  // markierten (aus dem Kontext, nur wenn er zum Aufruf passt), sonst die eine
  _kwModalZiele(keId, aj, kw) {
    const ctx = this._kwModalContext;
    if (ctx && ctx.ziele && ctx.ziele.length > 1 && ctx.keId === keId && ctx.aj === aj && ctx.kw === kw) return ctx.ziele.filter(z => z.sid);
    const sid = this._kwModalSid(keId);
    return sid ? [{ keId, aj, kw, sid }] : [];
  },
  // Alle Wochen des Fensters als ein Rückgängig-Schritt
  _kwModalSchritt(kurz, ziele, fn) {
    return App.undoSchritt(`${ziele.length === 1 ? `KW ${ziele[0].kw}` : `${ziele.length} KWs`} ${kurz}${KWNav._azubiKurz(ziele[0].sid)}`, ziele, fn, () => this._nachUndo());
  },
  _kwModalEnde(aj, kw) {
    const mehrere = (this._kwModalContext?.ziele?.length || 0) > 1;
    App.closeModal();
    this._kwModalContext = null;
    if (mehrere && typeof KWNav !== 'undefined' && KWNav.clearSelection) KWNav.clearSelection();
    this.renderSchueler();
    this._focusNextKW(aj, kw);
  },

  // "Keine Beanstandungen" – derselbe Weg wie die O-Taste: entfernte Codes
  // wandern in die Mängel-Historie, Fehltage werden neu gerechnet, Undo möglich
  saveKWOk(keId, aj, kw) {
    const ziele = this._kwModalZiele(keId, aj, kw);
    if (ziele.length) {
      this._kwModalSchritt('✓ OK', ziele, () => ziele.forEach(z => KWNav.persistCodes(z.keId, z.aj, z.kw, '', 0, z.sid, true)));
    }
    this._kwModalEnde(aj, kw);
  },

  saveKW(keId, aj, kw) {
    const codes = ['A','B','C','D','E','F','G','H','I'];
    let selected = codes.filter(c => document.getElementById('kwc_' + c)?.checked);
    // Fehltage klemmen (0–7) + H↔Fehltage konsistent halten
    let fehltage = Math.min(7, Math.max(0, parseInt(document.getElementById('kwFehltage').value) || 0));
    if (fehltage > 0 && !selected.includes('H')) { selected.push('H'); selected.sort(); }
    if (fehltage === 0) selected = selected.filter(c => c !== 'H');
    const codesStr = selected.join(',');
    const bem = document.getElementById('kwBemText')?.value?.trim() || '';

    const ziele = this._kwModalZiele(keId, aj, kw);
    if (!ziele.length) return this._kwModalEnde(aj, kw);
    this._kwModalSchritt(codesStr ? codesStr.replace(/,/g, ' ') : 'Modal', ziele, () => {
    ziele.forEach(z => {
      KWNav.persistCodes(z.keId, z.aj, z.kw, codesStr, fehltage, z.sid);
      // Save bemerkung
      const existing = App.query('SELECT id FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [z.sid, z.aj, z.kw]);
      if (existing.length) {
        App.run('UPDATE kw_status SET bemerkung=? WHERE id=?', [bem, existing[0].id]);
      } else if (bem) {
        App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,bemerkung,geprueft,erstellt_bei) VALUES (?,?,?,?,1,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET bemerkung=excluded.bemerkung, geprueft=1',
          [z.sid, z.aj, z.kw, bem, z.keId]);
      }
    });
    // Einmal in die Bemerkung des Ergebnisses – bei mehreren Wochen mit dem Bereich als Vorsatz
    if (bem) {
      const ke = App.query('SELECT bemerkung FROM kontrollergebnisse WHERE id=?', [keId])[0];
      if (ke) {
        const prefix = `[${KWNav._kwListe ? KWNav._kwListe(ziele) : `AJ${aj}/KW${kw}`}] `;
        const existingGlobal = ke.bemerkung || '';
        if (!existingGlobal.includes(prefix + bem)) {
          const newBem = existingGlobal ? existingGlobal + '\n' + prefix + bem : prefix + bem;
          App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [newBem, keId]);
        }
      }
    }
    });

    this._kwModalEnde(aj, kw);
  },

  clearKW(keId, aj, kw) {
    const ziele = this._kwModalZiele(keId, aj, kw);
    if (ziele.length) {
      this._kwModalSchritt('geleert', ziele, () => ziele.forEach(z => KWNav.persistCodes(z.keId, z.aj, z.kw, '', 0, z.sid)));
    }
    this._kwModalEnde(aj, kw);
  },

  // ── Focus next KW cell after modal close ──
  _focusNextKW(aj, kw) {
    setTimeout(() => {
      const current = document.querySelector(`.kw-cell[data-aj="${aj}"][data-kw="${kw}"]`);
      // Nächste aktive Zelle in Rasterreihenfolge – über Zeilen- und Jahresgrenzen hinweg
      const alle = Array.from(document.querySelectorAll('.kw-cell[tabindex="0"]'));
      const idx = current ? alle.indexOf(current) : -1;
      if (idx >= 0 && idx < alle.length - 1) { alle[idx + 1].focus(); return; }
      // Fallback: refocus current cell
      if (current) current.focus();
    }, 50);
  },

  // Vor/zurück folgen der Reihenfolge der Übersicht (Gruppierung/Sortierung)
  prev() {
    this.saveAndRelease(); // save + release old lock
    const i = this._nachbarIndex(-1);
    if (i >= 0) { this.currentIndex = i; this.enterSchüler(); }
  },
  next() {
    this.saveAndRelease();
    const i = this._nachbarIndex(1);
    if (i >= 0) { this.currentIndex = i; this.enterSchüler(); }
  },
  goTo(i) {
    if (i === this.currentIndex) return;
    this.saveAndRelease();
    this.currentIndex = i;
    this.enterSchüler();
  },

  // ── Save current student (beim Azubi-Wechsel) ──
  // Die Positionsdatei wird beim nächsten Azubi ÜBERSCHRIEBEN, nicht gelöscht:
  // Löschen + Neuanlegen ließ die Anzeige bei den Kollegen flackern und
  // öffnete ein Fenster, in dem beide denselben Azubi bekamen.
  saveAndRelease() {
    this.microSave();
  },

  // ── Explicit "Speichern & Freigeben" (button handler) ──
  saveAndReleaseExplicit() {
    const s = this.currentSchuelerList?.[this.currentIndex];
    this.releaseLock();
    this.renderSchueler(); // re-render to show unlocked state
    // Abschluss des Berichtshefts: sofort anhängen, Ergebnis zurückmelden
    App.sofortSpeichern('Freigeben').then(ok => {
      App.toast(`${s ? s.nachname + ', ' + s.vorname : 'Azubi'} freigegeben – ${ok ? 'Änderungen sind auf dem Netzlaufwerk' : 'Änderungen werden noch geschrieben'}`, ok ? 'success' : 'info');
      this._gesichertAnzeigen();
    });
  },
  // Kennzeichen „noch nicht auf dem Netzlaufwerk“ in Schnellnavigation und Kopf der Durchsicht
  _gesichertAnzeigen() {
    try {
      const grid = document.getElementById('quickNavGrid');
      if (grid && this.currentSchuelerList) {
        const buttons = grid.querySelectorAll('button');
        this.currentSchuelerList.forEach((sc, i) => {
          const btn = buttons[i];
          if (!btn) return;
          const offen = !App.azubiGesichert(sc.id);
          btn.classList.toggle('qn-ungesichert', offen);
          const t = (btn.title || '').replace(/ – ⏳ noch nicht auf dem Netzlaufwerk$/, '');
          btn.title = offen ? t + ' – ⏳ noch nicht auf dem Netzlaufwerk' : t;
        });
      }
      const el = document.getElementById('keGesichert');
      const s = this.currentSchuelerList && this.currentSchuelerList[this.currentIndex];
      if (el && s) {
        const offen = !App.azubiGesichert(s.id);
        el.innerHTML = '<i class="punkt"></i><span class="sr-only">' + (offen ? '⏳ wird geschrieben…' : '✓ auf dem Netzlaufwerk') + '</span>';
        el.classList.toggle('offen', offen);
        el.title = offen ? 'Änderungen an diesem Azubi liegen im Absturzpuffer und werden gleich an das Protokoll angehängt (Klick: Details)' : 'Alle Änderungen an diesem Azubi sind im Protokoll auf dem Netzlaufwerk';
      }
    } catch(e) {}
  },

  // ── Release lock for current student ──
  releaseLock() {
    const pruefer = this.activePruefer || '';
    if (pruefer) {
      App._deletePositionFile(pruefer);
    }
  },

  // ── Release ALL locks for this prüfer (on tab close) ──
  releaseAllLocks() {
    const pruefer = this.activePruefer || '';
    if (pruefer) {
      App._deletePositionFile(pruefer);
    }
  },

  // ── Micro-Save: schedule save when switching students (non-blocking) ──
  microSave() {
    if (App.dbFileHandle && !App.demoMode) {
      // Azubi-Wechsel = Berichtsheft abgeschlossen: sofort anhängen statt
      // auf die Wartezeit des Auto-Save zu vertrauen (nicht blockierend)
      App.sofortSpeichern('Azubi-Wechsel').then(() => this._gesichertAnzeigen()).catch(() => {});
    }
  },

  // ── Enter a student: track prüfer + save immediately for sync ──
  enterSchüler() {
    App._filterbalkenAnpassen('kontrolle', true);
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    // Außerhalb der Kontrolle (Tastenkürzel, später Auto-Weiter) nichts tun – sonst
    // liefe der Live-Sync mit Positionsdatei in einer fremden Ansicht weiter
    if (!document.getElementById('kontrolleContent')) return;
    const pruefer = this.activePruefer || '';

    // ── Persist position for reload recovery ──
    try {
      App.uSet('last_position', JSON.stringify({
        terminId: this.currentTerminId,
        schuelerId: s.id,
        schuelerIndex: this.currentIndex,
        viewMode: this._viewMode,
        timestamp: Date.now()
      }));
    } catch(e) {}

    // ── Write position file (tiny JSON, no DB lock needed) ──
    if (pruefer && App.dirHandle && !App.demoMode) {
      const posKey = this.currentTerminId + ':' + s.id;
      if (this._lastWrittenPos !== posKey || !this._posSeit) this._posSeit = Date.now();
      this._lastWrittenPos = posKey;
      App._writePositionFile(pruefer, this.currentTerminId, s.id, s.nachname, this._posSeit, this._bereich);
    }

    // Check if another prüfer has this student (from cached positions – updated by doLiveSync)
    const others = App._otherPositions || [];
    const lock = others.find(p => p.terminId === this.currentTerminId && p.schuelerId === s.id);
    this.currentLock = this._lockGiltFuerMich(lock);

    this._uebScrollMerken();
    this.renderSchueler();
    // Ein Azubi öffnet oben: vorher blieb die Seite dort stehen, wo die
    // Übersicht (oder der vorige Azubi) gescrollt war – man landete mitten im
    // Raster und musste erst hochscrollen. Nur hier, nicht in renderSchueler:
    // ein Neuzeichnen während der Arbeit darf die Seite nicht versetzen.
    this._nachOben();
    this.startLiveSync();
  },
  _nachOben() {
    const mc = document.getElementById('mainContent');
    if (mc) { try { mc.scrollTop = 0; } catch(e) {} }
    try { App.kopfZeigen(); } catch(e) {}
  },

  // Update the "andere Prüfer" bar in Einzelansicht header (from cache, no disk read)
  _updateAnderePrueferBar() {
    const bar = document.getElementById('livePrueferBar');
    if (!bar || !this.currentTerminId) return;
    const others = (App._otherPositions || []).filter(p => p.terminId === this.currentTerminId);
    if (others.length) {
      bar.style.display = '';
      bar.innerHTML = others.map(a => {
        const idx = this.currentSchuelerList.findIndex(sc => sc.id === a.schuelerId);
        const name = a.schuelerName || this.currentSchuelerList.find(sc => sc.id === a.schuelerId)?.nachname || '?';
        return `⊘ ${esc(a.pruefer)} → #${idx+1} ${esc(name)}`;
      }).join(' · ');
    } else {
      bar.style.display = 'none';
    }
  },

  // Current lock state (null = not locked, object = locked by someone)
  currentLock: null,
  // Aufgehobene Sperren (termin:schueler) – tauchen beim nächsten Abgleich
  // nicht wieder auf (vorher kam die Sperre nach 8 s zurück)
  _lockOverrides: new Set(),
  _posSeit: 0,
  // Gilt die Sperre eines Kollegen für mich? Vorrang hat, wer FRÜHER auf dem
  // Azubi war. Bei Gleichstand (innerhalb 10 s, z.B. beide öffnen den Termin
  // gleichzeitig) entscheidet der Name – so treffen beide Seiten dieselbe
  // Entscheidung, statt sich gegenseitig zu sperren.
  _lockGiltFuerMich(lock) {
    if (!lock) return null;
    if (this._lockOverrides.has(this.currentTerminId + ':' + lock.schuelerId)) return null;
    const seitAnderer = Date.parse(lock.seit || '') || 0;
    const seitIch = this._posSeit || 0;
    if (seitIch && seitAnderer) {
      const diff = seitAnderer - seitIch;
      if (diff > 10000) return null;
      if (Math.abs(diff) <= 10000 && String(lock.pruefer || '') > String(this.activePruefer || '')) return null;
    }
    return lock;
  },

  // ════════════════════════════════════════
  //  LIVE SYNC – Echtzeit-Prüfer-Positionen
  // ════════════════════════════════════════
  _liveSyncTimer: null,
  _lastOtherPositions: '{}', // JSON string for change detection

  startLiveSync() {
    if (this._liveSyncTimer) return; // already running
    if (App.demoMode || App.offlineModus) return; // no sync in demo / offline
    this._liveSyncTimer = setInterval(() => this.doLiveSync(), App._liveSyncIntervallBerechnen());
    this._liveSyncCycle = 0;
    // Positionen der Kollegen kommen aus dem Rundgang des Abgleichs – beim Öffnen einmal anfordern
    App._rundgangNoetig = 'Kontrolle geöffnet';
  },
  // Takt an Netzqualität/Feldmodus anpassen, ohne die Position freizugeben
  restartLiveSyncTimer() {
    if (!this._liveSyncTimer) return;
    clearInterval(this._liveSyncTimer);
    this._liveSyncTimer = setInterval(() => this.doLiveSync(), App._liveSyncIntervallBerechnen());
  },

  stopLiveSync() {
    if (this._liveSyncTimer) {
      clearInterval(this._liveSyncTimer);
      this._liveSyncTimer = null;
      // Kontrolle wird verlassen: offene Änderungen sofort anhängen
      if (App.dbFileHandle && !App.demoMode && App.sofortSpeichern) App.sofortSpeichern('Kontrolle verlassen').catch(() => {});
    }
    // Position freigeben – mit gewähltem Bereich bleibt die Aufteilung für
    // die Kollegen sichtbar (Datei ohne Azubi, nur Bereich)
    const pruefer = this.activePruefer;
    if (pruefer && !App.demoMode) {
      if (this._bereich && this.currentTerminId) App._writePositionFile(pruefer, this.currentTerminId, null, '', this._posSeit, this._bereich);
      else App._deletePositionFile(pruefer);
    }
  },

  _clearMyPosition() {
    const pruefer = this.activePruefer;
    if (!pruefer || App.demoMode) return;
    App._deletePositionFile(pruefer);
  },

  async doLiveSync() {
    if (!this.currentTerminId) return;
    // Läuft gerade ein Anhängen ans Protokoll, den Zyklus auslassen – die
    // Ordner-Auflistung würde sich sonst dahinter einreihen (spürbarer Lag)
    if (App._appendInProgress || App.offlineModus || App._netzWeg) return;
    const pruefer = this.activePruefer || '';
    this._liveSyncCycle = (this._liveSyncCycle || 0) + 1;

    try {
      // Write position file ONLY if position changed OR heartbeat needed (>2 min since last write)
      if (pruefer && App.dirHandle && !App.demoMode) {
        const s = this.currentSchuelerList[this.currentIndex];
        if (s) {
          const posKey = this.currentTerminId + ':' + s.id;
          const now = Date.now();
          const stale = !this._lastPosWriteTime || (now - this._lastPosWriteTime > (App.feldmodus ? 300000 : 120000)); // Heartbeat 2 min (Feldmodus 5 min)
          if (posKey !== this._lastWrittenPos || stale) {
            this._lastWrittenPos = posKey;
            this._lastPosWriteTime = now;
            App._writePositionFile(pruefer, this.currentTerminId, s.id, s.nachname, this._posSeit, this._bereich);
          }
        }
      }

      // Positionen der Kollegen liest der Abgleich-Rundgang mit (App._readPositionFiles
      // aus derselben Ordnerauflistung) – hier kein eigener Netzzugriff mehr
      const others = (App._otherPositions || []).filter(p => p.terminId === this.currentTerminId);

      const diskResults = {};
      App.query("SELECT schueler_id, ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=?",
        [this.currentTerminId]).forEach(r => { diskResults[r.schueler_id] = r; });

      // Check if positions changed
      const posKey = JSON.stringify(others.map(o => `${o.pruefer}:${o.schuelerId}`).sort());
      const changed = posKey !== this._lastOtherPositions;
      this._lastOtherPositions = posKey;

      // Update quick-nav grid buttons (lightweight, no full re-render)
      this.updateLiveIndicators(others, diskResults);

      // Update the prüfer status bar
      this.updatePrueferBar(others);

      // Check if current student is now locked
      const currentStudent = this.currentSchuelerList[this.currentIndex];
      if (currentStudent) {
        const lockedNow = this._lockGiltFuerMich(others.find(o => o.schuelerId === currentStudent.id));
        if (lockedNow && !this.currentLock) {
          this.currentLock = lockedNow;
          const lockEl = document.getElementById('lockWarning');
          if (lockEl) {
            lockEl.style.display = '';
            const lp = lockEl.querySelector('.lock-pruefer');
            if (lp) lp.textContent = lockedNow.pruefer;
          }
          ['lockableContent', 'lockableLeiste'].forEach(id => { const formArea = document.getElementById(id); if (formArea) { formArea.style.pointerEvents = 'none'; formArea.style.opacity = '0.5'; formArea.style.userSelect = 'none'; } });
        } else if (!lockedNow && this.currentLock) {
          this.currentLock = null;
          const lockEl = document.getElementById('lockWarning');
          if (lockEl) lockEl.style.display = 'none';
          ['lockableContent', 'lockableLeiste'].forEach(id => { const formArea = document.getElementById(id); if (formArea) { formArea.style.pointerEvents = ''; formArea.style.opacity = ''; formArea.style.userSelect = ''; } });
        }
      }

      // Pulse the sync indicator
      const syncDot = document.getElementById('syncPulse');
      if (syncDot) {
        syncDot.style.opacity = '1';
        setTimeout(() => { if (syncDot) syncDot.style.opacity = '0.3'; }, 800);
      }

      this._updateProgressFromSync(diskResults);

    } catch(e) {
      console.warn('LiveSync error:', e);
    }
  },

  // Update the progress bar/counter from synced data
  _updateProgressFromSync(diskResults) {
    const total = this.currentSchuelerList.length;
    if (!total) return;
    const done = this.currentSchuelerList.filter(sc => {
      const r = diskResults[sc.id];
      return r && r.ergebnis && r.ergebnis !== '';
    }).length;
    // Update progress text if it exists in DOM
    const progEl = document.querySelector('[data-sync-progress]');
    if (progEl) {
      const open = total - done;
      progEl.innerHTML = `${done} von ${total} Azubis kontrolliert${open > 0 ? ` – <strong>${open} offen</strong>` : ' – <strong style="color:var(--clr-green)">alle fertig!</strong>'}`;
    }
    const progBar = document.querySelector('[data-sync-progress-bar]');
    if (progBar) progBar.style.width = `${total ? Math.round(done/total*100) : 0}%`;
  },

  // Lightweight status update: just re-read kontrollergebnisse and update quick-nav buttons
  _updateQuickNavStatus() {
    const grid = document.getElementById('quickNavGrid');
    if (!grid || !this.currentTerminId) return;
    const buttons = grid.querySelectorAll('button');
    const results = {};
    App.query("SELECT schueler_id, ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=?",
      [this.currentTerminId]).forEach(r => { results[r.schueler_id] = r; });
    this.currentSchuelerList.forEach((sc, i) => {
      const btn = buttons[i];
      if (!btn || i === this.currentIndex) return;
      const r = results[sc.id];
      if (r && r.ergebnis && r.ergebnis !== '') {
        btn.classList.remove('btn-secondary');
        btn.classList.add('btn-success');
      }
      if (r && r.anwesend === 0) {
        btn.style.opacity = '0.4';
      }
    });
    this._gesichertAnzeigen();
  },

  // Update quick-nav buttons with other prüfer positions + disk results
  updateLiveIndicators(others, diskResults) {
    const grid = document.getElementById('quickNavGrid');
    if (!grid) return;
    const buttons = grid.querySelectorAll('button');

    this.currentSchuelerList.forEach((sc, i) => {
      const btn = buttons[i];
      if (!btn) return;

      const otherHere = others.find(o => o.schuelerId === sc.id);
      const diskResult = diskResults[sc.id];
      const isCurrent = i === this.currentIndex;

      // Reset styles
      btn.style.boxShadow = '';
      btn.style.opacity = '';
      let titleParts = [`${sc.nachname}, ${sc.vorname}`];

      // Apply "other prüfer here" indicator → LOCKED
      if (otherHere) {
        btn.style.boxShadow = '0 0 0 3px var(--clr-red), inset 0 0 0 1px var(--clr-red)';
        btn.style.opacity = '0.7';
        titleParts.push(`⊘ ${otherHere.pruefer}`);
      }

      // Update done-state from disk (if the other prüfer finished this student)
      if (diskResult && diskResult.ergebnis && diskResult.ergebnis !== '' && !isCurrent) {
        if (!btn.classList.contains('btn-success') && !btn.classList.contains('btn-primary')) {
          btn.classList.remove('btn-secondary');
          btn.classList.add('btn-success');
        }
      }

      // Non-anwesend from disk
      if (diskResult && diskResult.anwesend === 0) {
        titleParts.push('NICHT ANWESEND');
      }

      btn.title = titleParts.join(' · ');
      btn.textContent = (otherHere ? '⊘' : '') + (i + 1);
    });
  },

  // Update the prüfer status bar (without re-render)
  updatePrueferBar(others) {
    const bar = document.getElementById('livePrueferBar');
    if (!bar) return;
    if (others.length) {
      const parts = others.map(o => {
        const idx = this.currentSchuelerList.findIndex(sc => sc.id === o.schuelerId);
        const name = o.schuelerName || (idx >= 0 ? this.currentSchuelerList[idx].nachname : '?');
        const ber = o.bereich ? ` (Bereich #${o.bereich.von}–${o.bereich.bis})` : '';
        return o.schuelerId ? `⊘ ${esc(o.pruefer)} → #${idx+1} ${esc(name)}${ber}` : `${esc(o.pruefer)}${ber || ' (Übersicht)'}`;
      });
      bar.innerHTML = parts.join(' <span style="opacity:0.4">·</span> ');
      bar.style.display = '';
    } else {
      bar.style.display = 'none';
    }
  },

  // Check if a specific student is locked by another prüfer (from cached positions)
  isLockedByOther(schuelerId) {
    const others = (App._otherPositions || []).filter(p => p.terminId === this.currentTerminId);
    const lock = others.find(o => o.schuelerId === schuelerId);
    return lock ? lock.pruefer : null;
  },

  // Apply previous kontrollergebnis as template for current student
  applyTemplate() {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    const prevKE = App.getPreviousKETemplate(s.id, this.currentTerminId);
    if (!prevKE) return App.toast('Keine Vorkontrolle gefunden', 'warning');
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (!ke) return;

    // Only overwrite empty fields
    const fields = ['p_1_1_ausbildungsplan','p_1_4_auszubildende','p_1_5_bescheinigungen','f_1_2_vertragliche_regelungen','f_1_6_ausbildungsbetrieb'];
    let count = 0;
    fields.forEach(f => {
      if ((!ke[f] || ke[f] === '') && prevKE[f] && prevKE[f] !== '') {
        App.run(`UPDATE kontrollergebnisse SET ${f}=? WHERE id=?`, [prevKE[f], ke.id]);
        count++;
      }
    });
    if (prevKE.bescheinigungen_anzahl && !ke.bescheinigungen_anzahl) {
      App.run('UPDATE kontrollergebnisse SET bescheinigungen_anzahl=? WHERE id=?', [prevKE.bescheinigungen_anzahl, ke.id]);
    }
    this.renderSchueler();
    App.toast(`${count} Pflichtteile aus Vorkontrolle übernommen`, 'success');
  },

  // Override lock (force edit despite another prüfer working on this student)
  overrideLock() {
    const s = this.currentSchuelerList[this.currentIndex];
    if (s) this._lockOverrides.add(this.currentTerminId + ':' + s.id);
    this.currentLock = null;
    const formArea = document.getElementById('lockableContent');
    if (formArea) { formArea.style.pointerEvents = ''; formArea.style.opacity = ''; formArea.style.userSelect = ''; }
    App.toast('Sperre aufgehoben – Sie können jetzt bearbeiten. Achtung: Datenkonflikt möglich!', 'warning');
    this.renderSchueler();
  },

  // Active Prüfer name (set when starting kontrolle)
  activePruefer: '',

  setActivePruefer(name) {
    const oldPruefer = this.activePruefer;
    this.activePruefer = name;

    // Delete old prüfer's position file
    if (oldPruefer && oldPruefer !== name) {
      App._deletePositionFile(oldPruefer);
    }

    // Write position file with new name
    const s = this.currentSchuelerList[this.currentIndex];
    if (s && this.currentTerminId && name) {
      App._writePositionFile(name, this.currentTerminId, s.id, s.nachname, this._posSeit, this._bereich);
    }
  },

  // ── Azubi-Suche innerhalb Kontrolle ──
  _searchHighlightIdx: -1,

  searchSchueler(query) {
    const dd = document.getElementById('searchDropdown');
    if (!dd) return;

    // Also filter quickNavGrid
    document.querySelectorAll('#quickNavGrid button').forEach(b => b.style.display = '');

    if (!query || query.length < 1) {
      dd.style.display = 'none';
      this._searchHighlightIdx = -1;
      return;
    }
    // tolerant wie jede Namenssuche: Umlaute, ß, Groß/Klein, mehrere Wörter
    const woerter = App.suchWoerter(query), q = query.toLowerCase();
    const results = [];
    this.currentSchuelerList.forEach((sc, i) => {
      const matchName = App.suchPasst(App.suchText(sc.nachname, sc.vorname), woerter);
      const matchBetrieb = App.suchPasst(App.suchText(sc.ausbildungsstaette), woerter);
      const btn = document.querySelectorAll('#quickNavGrid button')[i];
      if (btn) btn.style.display = (matchName || matchBetrieb) ? '' : 'none';
      if (matchName || matchBetrieb) results.push({ idx: i, sc, matchName, matchBetrieb });
    });

    if (!results.length) {
      dd.innerHTML = '<div style="padding:8px 12px;color:var(--clr-text-light)">Kein Treffer</div>';
      dd.style.display = 'block';
      this._searchHighlightIdx = -1;
      return;
    }

    this._searchResults = results;
    this._searchHighlightIdx = 0;

    const highlight = (text, q) => {
      const idx = text.toLowerCase().indexOf(q);
      if (idx < 0) return esc(text);
      return esc(text.substring(0, idx)) + '<strong style="color:var(--clr-forest)">' + esc(text.substring(idx, idx + q.length)) + '</strong>' + esc(text.substring(idx + q.length));
    };

    dd.innerHTML = results.map((r, ri) => {
      const s = r.sc;
      const ke = App.query('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
      const ergebnis = ke?.ergebnis;
      const badge = ergebnis === 'in_ordnung' ? '<span style="color:var(--clr-green)">●</span>' : ergebnis && ergebnis !== '' ? '<span style="color:var(--clr-red)">◆</span>' : '<span style="color:var(--clr-sage-light)">○</span>';
      const isActive = ri === 0;
      return `<div class="search-result" data-ridx="${ri}" data-idx="${r.idx}"
        style="padding:6px 10px;cursor:pointer;display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--clr-sand);${isActive ? 'background:var(--clr-green-light)' : ''}"
        onmouseenter="KontrolleHandler._searchHover(${ri})"
        onclick="KontrolleHandler._searchSelect(${r.idx})">
        <span style="font-size:12px;width:22px;text-align:center;color:var(--clr-text-light)">${r.idx + 1}</span>
        <span>${badge}</span>
        <div style="flex:1;min-width:0">
          <div>${highlight(s.nachname, q)}, ${highlight(s.vorname, q)}</div>
          <div style="font-size:12px;color:var(--clr-text-light);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.ausbildungsstaette || '–')}</div>
        </div>
      </div>`;
    }).join('');
    dd.style.display = 'block';
  },

  _searchHover(ri) {
    this._searchHighlightIdx = ri;
    document.querySelectorAll('#searchDropdown .search-result').forEach((el, i) => {
      el.style.background = i === ri ? 'var(--clr-green-light)' : '';
    });
  },

  _searchSelect(idx) {
    const dd = document.getElementById('searchDropdown');
    if (dd) dd.style.display = 'none';
    document.getElementById('kontrolleSearch').value = '';
    document.querySelectorAll('#quickNavGrid button').forEach(b => b.style.display = '');
    this._searchHighlightIdx = -1;
    this.goTo(idx);
  },

  _searchKeyDown(e) {
    const dd = document.getElementById('searchDropdown');
    if (!dd || dd.style.display === 'none' || !this._searchResults?.length) return;
    const results = this._searchResults;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this._searchHighlightIdx = Math.min(this._searchHighlightIdx + 1, results.length - 1);
      this._searchHover(this._searchHighlightIdx);
      const active = dd.querySelector(`[data-ridx="${this._searchHighlightIdx}"]`);
      if (active) active.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      this._searchHighlightIdx = Math.max(this._searchHighlightIdx - 1, 0);
      this._searchHover(this._searchHighlightIdx);
      const active = dd.querySelector(`[data-ridx="${this._searchHighlightIdx}"]`);
      if (active) active.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && this._searchHighlightIdx >= 0) {
      e.preventDefault();
      this._searchSelect(results[this._searchHighlightIdx].idx);
    } else if (e.key === 'Escape') {
      dd.style.display = 'none';
      this._searchHighlightIdx = -1;
    }
  },

  // ── Anwesenheit togglen ──
  toggleAnwesend(checked) {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (ke) {
      App.run(`UPDATE kontrollergebnisse SET anwesend=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`, [checked ? 1 : 0, this.activePruefer || '', ke.id]);
    }
    this.renderSchueler();
  },

  // Calculate Fehltage sum for one Ausbildungsjahr (from cumulative kw_status)
  // Fehltage eines Ausbildungsjahres = der ZEILE im Raster (ab dem Ausbildungsbeginn)
  calcFehlSum(schuelerId, jahrNr) {
    return App.rasterFehltage(schuelerId)[jahrNr] || 0;
  },

  // ── Ausgewählte als "In Ordnung" markieren ──
  async bulkMarkOK() {
    let ids = [...document.querySelectorAll('.chk-ok:checked')].map(c => parseInt(c.value));
    if (!ids.length) return App.toast('Bitte Azubi auswählen', 'warning');
    ids = this._ohneGesperrte(ids);
    if (!ids.length) return;
    if (!this._pruefeAbgeschlossen(() => this.bulkMarkOK())) return;
    const wvOffen = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id IN (${ids.join(',')}) AND status IN ('offen','ueberfaellig')`) || 0;
    if (!(await App.confirm(`${ids.length} Auszubildende als „In Ordnung" markieren?\n\nDabei werden je Azubi die 5 Pflichtteile auf „ja" gesetzt${wvOffen ? ` und ${wvOffen} offene Wiedervorlage(n) geschlossen (auch aus früheren Terminen)` : ''}.`, { titel: 'Als „In Ordnung“ markieren', ok: 'Markieren' }))) return;
    const r = this._markOK(ids);
    App.toast(`${r.count} Azubis als „In Ordnung" markiert (inkl. Pflichtteile ✓)${r.wv ? ` · ${r.wv} Wiedervorlage(n) erledigt` : ''}`, 'success');
    this.renderSchueler();
  },

  // ── Kontrolle abschließen ──
  // (offline gesperrt: Archiv-Bögen, Wiedervorlagen und Mitteilungen brauchen den gemeinsamen Stand)
  abschliessen() {
    if (App.offlineModus) return App.toast('Offline-Modus: Kontrolle erst nach dem Wiederverbinden abschließen (Archiv-Bögen und Mitteilungen brauchen den gemeinsamen Stand)', 'warning');
    const tid = this.currentTerminId;
    const total = this.currentSchuelerList.length;
    const klassen = App.getTerminKlassen(tid);
    const ortBs = App.getTerminSchule(tid);
    const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '?');
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [tid])[0];
    const eLbl = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung',sachberichte_wetter_email:'Erfahrungsberichte (E-Mail)',berichte_bis_termin_email:'Berichte (E-Mail)',persoenliche_vorlage_rp:'Vorlage RP',post_an_rp:'Post RP'};

    // Collect results + mangelhafte
    const results = {}; let done = 0, open = 0;
    const mangelhafte = [], offene = [], abwesende = [], digitale = [];
    this.currentSchuelerList.forEach((s, idx) => {
      const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
      const e = ke?.ergebnis || '';
      // „Wird digital nachgereicht“ ist eine Verabredung, kein vergessener Bogen
      if (ke && !e && ke.heft_form === 'digital_offen') { digitale.push({ ...s, ke, idx }); return; }
      if (ke && ke.anwesend === 0 && !e) { abwesende.push({ ...s, ke }); return; }
      if (e) { done++; results[e] = (results[e]||0) + 1; }
      else { open++; offene.push({ ...s, idx }); }
      if (e && e !== 'in_ordnung') mangelhafte.push({...s, ke, ergebnis: e});
    });
    const fremde = this.currentSchuelerList.filter(s => s.zustaendiges_amt && s.zustaendiges_amt !== App.EIGENES_AMT);
    const fremdeAemter = [...new Set(fremde.map(s => s.zustaendiges_amt))];

    // Auto-WV date suggestions
    const nextTermin = App.query("SELECT geplant_datum FROM kontrolltermine WHERE status='geplant' AND geplant_datum > ? ORDER BY geplant_datum LIMIT 1", [termin?.geplant_datum || '']).map(r => r.geplant_datum)[0] || '';
    // Fristen aus den Einstellungen (App.wvFristen)
    const plus4w = App.wvFrist('berichte_bis_termin_email');
    const wvDefaults = {
      nachholung_naechste_durchsicht: nextTermin || App.wvFrist('nachholung_naechste_durchsicht'),
      sachberichte_wetter_email: App.wvFrist('sachberichte_wetter_email'),
      berichte_bis_termin_email: App.wvFrist('berichte_bis_termin_email'),
      persoenliche_vorlage_rp: '',   // Termin, kein Fristvorschlag
      post_an_rp: App.wvFrist('post_an_rp')
    };
    // Nachholung: ein schon eingetragenes Datum bzw. ein angelegter Nachholtermin gehen vor
    const nachholFrist = App.nachholung(tid).datum;
    const digitalFrist = App.wvFrist('digital_nachreichen');

    App.openModal('Termin abschließen – Nachbereitung', `
      <!-- Step 1: Zusammenfassung -->
      <div style="font-size:14px;margin-bottom:8px">
        <strong>${done} von ${total - abwesende.length - digitale.length}</strong> vorgelegten Berichtsheften kontrolliert${open > 0 ? ` – <span style="color:var(--clr-red)">${open} offen</span>` : ''}${digitale.length ? ` · ${digitale.length} ${digitale.length === 1 ? 'wird' : 'werden'} digital nachgereicht` : ''}${abwesende.length ? ` · ${abwesende.length} abwesend` : ''} · ${esc(schule)}
      </div>
      ${offene.length ? `<div style="font-size:12px;margin-bottom:10px;padding:8px 10px;background:var(--clr-red-light);border-radius:var(--radius)">
        <strong>Noch ohne Ergebnis</strong> (Klick öffnet die Einzelansicht):
        ${offene.map(o => `<span style="display:inline-block;margin:2px;padding:2px 8px;background:var(--clr-white);border-radius:10px;cursor:pointer;border:1px solid var(--clr-red)" onclick="App.closeModal();KontrolleHandler._viewMode='einzeln';KontrolleHandler.currentIndex=${o.idx};KontrolleHandler.enterSchüler()">${esc(o.nachname)}, ${esc(o.vorname)}</span>`).join('')}
      </div>` : ''}
      ${digitale.length ? `<div id="wizDigital" style="border:1px solid var(--clr-sand);border-radius:var(--radius);padding:12px;margin-bottom:12px">
        <strong style="font-size:13px;color:var(--clr-forest)">Berichtsheft wird digital nachgereicht (${digitale.length})</strong>
        <div style="font-size:12px;margin-top:6px">${digitale.map(a => `<span style="display:inline-block;margin:2px;padding:2px 8px;background:var(--clr-blue-light);border-radius:10px;cursor:pointer" onclick="App.closeModal();KontrolleHandler._viewMode='einzeln';KontrolleHandler.currentIndex=${a.idx};KontrolleHandler.enterSchüler()" title="Einzelansicht öffnen">${esc(a.nachname + ', ' + a.vorname)}${a.ke.heft_notiz ? ` – <em>${esc(a.ke.heft_notiz)}</em>` : ''}</span>`).join('')}</div>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;margin-top:8px">
          <input type="checkbox" id="wizDigitalWV" checked style="accent-color:var(--clr-forest)"> Wiedervorlage „Berichtsheft wird digital nachgereicht" anlegen, Frist
          <input type="date" class="form-control" id="wizDigitalFrist" value="${digitalFrist}" style="width:140px;padding:3px 6px;font-size:12px" aria-label="Frist für die digitale Vorlage">
        </label>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:6px">Die Bitte um die PDF geht mit den E-Mails an Betriebe und Azubis hinaus (Vorlage „Berichtsheft digital nachreichen") – oder später je Wiedervorlage über ✉︎. Kommt das Heft, öffnen Sie die Durchsicht des Azubis und tragen das Ergebnis ein; die Wiedervorlage folgt dem Ergebnis.</div>
      </div>` : ''}
      ${abwesende.length ? `<div style="border:1px solid var(--clr-sand);border-radius:var(--radius);padding:12px;margin-bottom:12px">
        <strong style="font-size:13px;color:var(--clr-forest)">Abwesend am Kontrolltag (${abwesende.length}) → Nachholung</strong>
        <div style="font-size:12px;margin-top:6px">${abwesende.map(a => esc(a.nachname + ', ' + a.vorname) + (App.istFremdesAmt(a) ? ' <span style="color:var(--clr-purple);font-size:12px" title="Fremdes Amt: Nachholung läuft über die Übergabe an das zuständige Amt">§ fremdes Amt</span>' : '')).join(' · ')}</div>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;margin-top:8px">
          <input type="checkbox" id="wizNachholungWV" checked style="accent-color:var(--clr-forest)"> Wiedervorlage „Nachholung" anlegen, Frist
          <input type="date" class="form-control" id="wizNachholungFrist" value="${nachholFrist}" style="width:140px;padding:3px 6px;font-size:12px">
        </label>
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px;margin-top:4px">
          <input type="checkbox" id="wizNachholungMail" checked style="accent-color:var(--clr-forest)"> ✉︎ Nachhol-Aufforderung an die Betriebe öffnen
        </label>
      </div>` : ''}
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
        ${Object.entries(results).map(([k,v]) => `<span style="padding:4px 10px;background:${k==='in_ordnung'?'var(--clr-green-light)':'var(--clr-red-light)'};border-radius:10px;font-size:12px">${eLbl[k]||k}: <strong>${v}</strong></span>`).join('')}
      </div>

      <!-- Step 2: Wiedervorlagen-Fristen -->
      ${mangelhafte.length ? `
      <div style="border:1px solid var(--clr-sand);border-radius:var(--radius);padding:12px;margin-bottom:12px">
        <strong style="font-size:13px;color:var(--clr-forest)">◷ Wiedervorlagen – Termin (vorgeschlagen, freiwillig)</strong>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:2px">Leeres Datum = Wiedervorlage ohne Termin. Bei persönlicher Vorlage im RP den vereinbarten Termin eintragen.</div>
        <div style="max-height:150px;overflow-y:auto;margin-top:8px">
          ${mangelhafte.map(m => {
            const existingWV = App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=?', [m.ke.id]);
            const hasWV = existingWV.length > 0;
            const defaultDate = m.ergebnis in wvDefaults ? wvDefaults[m.ergebnis] : plus4w;
            return `<div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--clr-sand);font-size:12px" data-wv-ke="${m.ke.id}" data-wv-sid="${m.id}" data-wv-art="${m.ergebnis}">
              <input type="checkbox" class="wv-auto" ${!hasWV?'checked':''} style="accent-color:var(--clr-forest)">
              <span style="min-width:120px"><strong>${esc(m.nachname)}</strong>, ${esc(m.vorname)}</span>
              <span class="badge-status badge-open" style="font-size:12px">${eLbl[m.ergebnis]||m.ergebnis}</span>
              <input type="date" class="form-control wv-date" value="${hasWV ? existingWV[0].frist_datum : defaultDate}" style="width:130px;padding:3px 6px;font-size:12px">
              ${hasWV ? '<span style="color:var(--clr-green);font-size:12px">✓ existiert</span>' : ''}
            </div>`;
          }).join('')}
        </div>
      </div>` : ''}

      <!-- Step 3: Nachbereitungs-Optionen -->
      <div style="border:1px solid var(--clr-sand);border-radius:var(--radius);padding:12px;margin-bottom:12px">
        <strong style="font-size:13px;color:var(--clr-forest)">Nachbereitung</strong>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;font-size:13px">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="wizPDF" checked style="accent-color:var(--clr-forest)"> ▤ PDFs für mangelhafte Azubis generieren (${mangelhafte.length})
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="wizEmailSchule" style="accent-color:var(--clr-forest)"> ✉︎ Ergebnis-Zusammenfassung an Schule senden
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="wizBetriebe" ${mangelhafte.length?'checked':''} style="accent-color:var(--clr-forest)"> ▤ Betriebe bei Mängeln anschreiben (Seriendruck)
          </label>
          ${fremde.length ? `<label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="wizAemter" checked style="accent-color:var(--clr-forest)"> § Ergebnisse an ${fremdeAemter.length} fremde(s) Amt/Ämter weitergeben (${fremde.length} Azubis: ${esc(fremdeAemter.map(a => App.amtLabel(a)).join(', '))})
          </label>` : ''}
        </div>
      </div>

      <div class="form-group"><label>Durchführungsdatum</label><input type="date" class="form-control" id="mAbschlDatum" value="${todayStr()}"></div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-success" onclick="KontrolleHandler.doAbschliessen()">✓ Abschließen + Nachbereitung starten</button>`);
  },

  doAbschliessen() {
    App.showLoading('Kontrolle wird abgeschlossen…');
    const tid = this.currentTerminId;
    const datum = document.getElementById('mAbschlDatum').value;
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [tid])[0];
    
    // 1) Create snapshots
    this.currentSchuelerList.forEach(s => {
      const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
      if (!ke) return;
      const kwRows = App.query('SELECT * FROM kw_status WHERE schueler_id=?', [s.id]);
      const pflicht = {
        p_1_1: ke.p_1_1_ausbildungsplan, p_1_4: ke.p_1_4_auszubildende,
        p_1_5: ke.p_1_5_bescheinigungen, besch_anz: ke.bescheinigungen_anzahl,
        g_1_1: ke.p_1_1_gefuehrt || '', g_1_5: ke.p_1_5_gefuehrt || '', u_1_1: ke.p_1_1_unterschrift || '', heft: ke.heft_form || '',
        f_1_2: ke.f_1_2_vertragliche_regelungen, f_1_6: ke.f_1_6_ausbildungsbetrieb
      };
      // Erneutes Abschließen (nach "wieder öffnen") aktualisiert den vorhandenen
      // Archiv-Eintrag statt einen zweiten anzulegen
      const vorhanden = App.query('SELECT id FROM durchsicht_snapshots WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 1', [ke.id])[0];
      if (vorhanden) {
        App.run(`UPDATE durchsicht_snapshots SET snapshot_datum=?, kw_daten_json=?, geprueft_kws_json=?, pflichtteile_json=?, ergebnis=?, bemerkung=?, pruefer=? WHERE id=?`,
          [datum, App.snapshotKompakt(kwRows), ke.geprueft_kws || '{}', JSON.stringify(pflicht), ke.ergebnis || '', ke.bemerkung || '', ke.pruefer || ke.geaendert_von || termin?.pruefer || '', vorhanden.id]);
      } else {
        App.run(`INSERT INTO durchsicht_snapshots (kontrollergebnis_id, schueler_id, snapshot_datum, kw_daten_json, geprueft_kws_json, pflichtteile_json, ergebnis, bemerkung, pruefer) VALUES (?,?,?,?,?,?,?,?,?)`,
          [ke.id, s.id, datum, App.snapshotKompakt(kwRows), ke.geprueft_kws || '{}', JSON.stringify(pflicht), ke.ergebnis || '', ke.bemerkung || '', ke.pruefer || ke.geaendert_von || termin?.pruefer || '']);
      }
    });

    // 1b) Abwesende → Wiedervorlage "Nachholung"
    const nachholIds = [];
    if (document.getElementById('wizNachholungWV')?.checked) {
      const frist = document.getElementById('wizNachholungFrist')?.value || App.wvFrist('nachholung_abwesend');
      this.currentSchuelerList.forEach(s => {
        const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
        if (!ke || ke.anwesend !== 0 || ke.ergebnis || ke.heft_form === 'digital_offen') return;
        // Fremdes Amt: Nachholung läuft über die Übergabe an das zuständige Amt
        if (App.istFremdesAmt(s)) return;
        nachholIds.push(s.id);
        const da = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE kontrollergebnis_id=? AND status IN ('offen','ueberfaellig')", [ke.id]);
        if (!da) App.run("INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum, status) VALUES (?,?,'nachholung_abwesend',?,'offen')", [ke.id, s.id, frist]);
      });
    }

    // 1c) „Wird digital nachgereicht“ → Wiedervorlage mit Frist (folgt später dem Ergebnis)
    let digitalWV = 0;
    if (document.getElementById('wizDigitalWV')?.checked) {
      const frist = document.getElementById('wizDigitalFrist')?.value || App.wvFrist('digital_nachreichen');
      this.currentSchuelerList.forEach(s => {
        const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
        if (!ke || ke.ergebnis || ke.heft_form !== 'digital_offen') return;
        const da = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE kontrollergebnis_id=? AND status IN ('offen','ueberfaellig')", [ke.id]);
        if (!da) { App.run("INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum, status) VALUES (?,?,'digital_nachreichen',?,'offen')", [ke.id, s.id, frist]); digitalWV++; }
      });
    }

    // 2) Auto-create Wiedervorlagen
    document.querySelectorAll('[data-wv-ke]').forEach(row => {
      const cb = row.querySelector('.wv-auto');
      if (!cb?.checked) return;
      const keId = parseInt(row.dataset.wvKe);
      const sid = parseInt(row.dataset.wvSid);
      const art = row.dataset.wvArt;
      // Der Termin ist optional: ein leeres Feld legt die Wiedervorlage ohne Termin an
      const frist = row.querySelector('.wv-date')?.value || '';
      const existing = App.query('SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=?', [keId]);
      if (existing.length) {
        App.run('UPDATE wiedervorlagen SET frist_datum=?, art=? WHERE kontrollergebnis_id=?', [frist, art, keId]);
      } else {
        App.run('INSERT INTO wiedervorlagen (kontrollergebnis_id, schueler_id, art, frist_datum) VALUES (?,?,?,?)', [keId, sid, art, frist]);
      }
    });

    // 3) Set termin status
    App.run("UPDATE kontrolltermine SET status='durchgefuehrt', durchgefuehrt_datum=? WHERE id=?", [datum, tid]);
    // Statuskette: Abschluss-Assistent = Nachbereitung (Archiv, WV, Mitteilungen)
    App.terminSchritt(tid, 'nachbereitet');
    App.closeModal();

    // 4) Post-actions
    const doPDF = document.getElementById('wizPDF')?.checked;
    const doEmail = document.getElementById('wizEmailSchule')?.checked;
    const doBetriebe = document.getElementById('wizBetriebe')?.checked;

    if (doPDF) {
      // Generate PDFs for mangelhafte only
      const mangelIds = [];
      this.currentSchuelerList.forEach(s => {
        const ke = App.query('SELECT ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [tid, s.id])[0];
        if (ke?.ergebnis && ke.ergebnis !== 'in_ordnung') mangelIds.push(s.id);
      });
      if (mangelIds.length) {
        setTimeout(() => PlanungHandler.exportTerminPDF(tid, mangelIds), 300);
      } else {
        App.toast('Keine mangelhaften Bögen – kein PDF erzeugt', 'info');
      }
    }
    const doAemter = document.getElementById('wizAemter')?.checked;
    const doNachholMail = document.getElementById('wizNachholungMail')?.checked && nachholIds.length;
    const anzWV = document.querySelectorAll('.wv-auto:checked').length;
    const nachholFrist = document.getElementById('wizNachholungFrist')?.value;
    this._folgeDialoge([
      doEmail && ['Ergebnisse an die Schule', () => Workflows.emailSchule(tid)],
      doBetriebe && ['Betriebe anschreiben', () => Workflows.seriendruckBetriebe(tid)],
      doAemter && ['Fremde Ämter', () => PlanungHandler.fremdeAemter(tid)],
      doNachholMail && ['Nachhol-Aufforderung', () => Workflows.emailNachholung(tid, nachholIds, nachholFrist)],
    ].filter(Boolean), tid, doPDF ? 1000 : 300);

    App.hideLoading();
    App.toast(`Kontrolle abgeschlossen – Archiv-Bögen erstellt, ${anzWV} Wiedervorlage(n)${nachholIds.length ? `, ${nachholIds.length} Nachholung(en) für Abwesende` : ''}${digitalWV ? `, ${digitalWV} Berichtsheft(e) werden digital nachgereicht` : ''}`, 'success');
    // Zurück in die Übersicht (mit Abschluss-Banner), nicht auf einen beliebigen Azubi
    this._viewMode = 'uebersicht';
    this.renderUebersicht();
  },

  // Nachbereitung Schritt für Schritt: das nächste Fenster öffnet sich erst,
  // wenn das vorige geschlossen ist. Vorher liefen alle auf Zeit – „Betriebe
  // anschreiben“ wurde nach 0,7 s vom nächsten Fenster verdrängt und ging unter.
  async _folgeDialoge(liste, tid, wartezeit) {
    const warte = ms => new Promise(r => setTimeout(r, ms));
    const offen = () => ['modalOverlay', 'dlgOverlay'].some(id => { const el = document.getElementById(id); return el && el.classList.contains('active'); });
    await warte(wartezeit);
    for (let i = 0; i < liste.length; i++) {
      while (offen()) await warte(300);
      // Termin oder Ansicht verlassen: nicht mehr hineinplatzen, sondern sagen, was fehlt
      if (App.currentView !== 'kontrolle' || this.currentTerminId !== tid) {
        App.toast(`Nachbereitung noch offen: ${liste.slice(i).map(x => x[0]).join(' · ')} – auf der Termin-Seite unter „Nachbereitung“`, 'warning', 12000);
        return;
      }
      if (liste.length > 1) App.toast(`Nachbereitung ${i + 1} von ${liste.length}: ${liste[i][0]}`, 'info');
      try { await liste[i][1](); } catch(e) { console.warn('Nachbereitung:', liste[i][0], e); }
      await warte(500);
    }
  },

  async reopenKontrolle() {
    if (!(await App.confirm('Termin wieder öffnen?\n\nDer Status wird auf „geplant" zurückgesetzt und das Durchführungsdatum gelöscht. Die archivierten Durchsichtsbögen bleiben erhalten und werden beim erneuten Abschließen aktualisiert (kein Doppel-Eintrag).', { titel: 'Kontrolle öffnen', ok: 'Wieder öffnen' }))) return;
    App.run("UPDATE kontrolltermine SET status='geplant', durchgefuehrt_datum='' WHERE id=?", [this.currentTerminId]);
    App.toast('Kontrolle wieder geöffnet', 'success');
    this.renderKontrolleView();
  },

  // ── Mark KW range as checked (geprüft) ──
  // jahrNr = Ausbildungsjahr der ZEILE (ab dem Ausbildungsbeginn); die Auswahl
  // nennt die Stellen in dieser Zeile, jede Zelle trägt ihre gespeicherte Kennung
  _bereichZellen(sid, jahrNr) {
    const jahr = App.rasterInfo(sid).jahre.find(j => j.nr === jahrNr);
    const vonEl = document.getElementById(`kwRangeFrom_${jahrNr}`), bisEl = document.getElementById(`kwRangeTo_${jahrNr}`);
    if (!jahr || !vonEl || !bisEl) return null;
    const von = parseInt(vonEl.value), bis = parseInt(bisEl.value);
    if (isNaN(von) || isNaN(bis) || von < 0 || bis >= jahr.zellen.length || von > bis) return null;
    return { jahr, zellen: jahr.zellen.slice(von, bis + 1), vonKW: jahr.zellen[von].kw, bisKW: jahr.zellen[bis].kw };
  },
  markRangeChecked(jahrNr) {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (!ke) return;
    const bereich = this._bereichZellen(s.id, jahrNr);
    if (!bereich) return App.toast('Ungültiger Bereich', 'error');
    let count = 0;
    const setzen = (z, zaehleNurNeue) => {
      const existing = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [s.id, z.aj, z.kw]);
      if (existing.length) {
        if (!existing[0].geprueft || !zaehleNurNeue) count++;
        if (!existing[0].geprueft) App.run('UPDATE kw_status SET geprueft=1 WHERE id=?', [existing[0].id]);
      } else {
        App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,geprueft,erstellt_bei) VALUES (?,?,?,1,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET geprueft=1', [s.id, z.aj, z.kw, ke.id]);
        count++;
      }
      KWNav.trackSessionKW(ke.id, z.aj, z.kw, ke.schueler_id ?? s?.id);
    };

    // 1) Mark the selected range in this Ausbildungsjahr
    bereich.zellen.forEach(z => setzen(z, false));

    // 2) Cascade: mark ALL active KWs in earlier Ausbildungsjahren as geprüft
    const fruehere = App.rasterInfo(s.id).jahre.filter(j => j.index < bereich.jahr.index);
    fruehere.forEach(j => j.zellen.filter(z => z.aktiv).forEach(z => setzen(z, true)));

    const cascadeInfo = fruehere.length ? ` (+ AJ${fruehere.map(j => j.nr).join('+AJ')} komplett)` : '';
    App.toast(`${count} KWs als geprüft markiert: AJ${jahrNr} KW ${bereich.vonKW}–${bereich.bisKW}${cascadeInfo}`, 'success');
    this.renderSchueler();
  },

  // ── Remove geprüft marking from KW range ──
  unmarkRangeChecked(jahrNr) {
    const s = this.currentSchuelerList[this.currentIndex];
    if (!s) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [this.currentTerminId, s.id])[0];
    if (!ke) return;
    const bereich = this._bereichZellen(s.id, jahrNr);
    if (!bereich) return App.toast('Ungültiger Bereich', 'error');

    // Parse session tracking ONCE before loop
    let sessionData = {};
    try { sessionData = JSON.parse(ke.geprueft_kws || '{}'); } catch(e) {}

    let count = 0;
    bereich.zellen.forEach(({ aj, kw }) => {
      const existing = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [s.id, aj, kw]);
      if (existing.length) {
        const row = existing[0];
        if (!row.maengel_codes && !row.behobene_codes && !row.fehltage && !row.bemerkung) {
          App.run('DELETE FROM kw_status WHERE id=?', [row.id]);
        } else {
          App.run('UPDATE kw_status SET geprueft=0 WHERE id=?', [row.id]);
        }
        count++;
      }
      // Remove from session data (in-memory)
      if (sessionData[aj]) {
        sessionData[aj] = sessionData[aj].filter(k => k !== kw);
      }
    });

    // Write session tracking ONCE after loop
    App.run('UPDATE kontrollergebnisse SET geprueft_kws=? WHERE id=?', [JSON.stringify(sessionData), ke.id]);

    App.toast(`${count} KWs (AJ${jahrNr}: KW ${bereich.vonKW}–${bereich.bisKW}) Prüfmarkierung entfernt`, 'success');
    this.renderSchueler();
  },

  // ── View historical snapshot ──
  viewSnapshot(snapId) {
    const snap = App.query('SELECT * FROM durchsicht_snapshots WHERE id=?', [snapId])[0];
    if (!snap) return App.toast('Snapshot nicht gefunden', 'error');
    const s = App.query('SELECT * FROM schueler WHERE id=?', [snap.schueler_id])[0];
    const kwData = App.snapshotZeilen(snap);
    let pflicht = {}; try { pflicht = JSON.parse(snap.pflichtteile_json || '{}'); } catch(e) {}
    let geprueftKWs = {}; try { geprueftKWs = JSON.parse(snap.geprueft_kws_json || '{}'); } catch(e) {}
    const eLbl = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung',sachberichte_wetter_email:'Erfahrungsberichte (E-Mail)',berichte_bis_termin_email:'Berichte (E-Mail)',persoenliche_vorlage_rp:'Vorlage RP',post_an_rp:'Post RP'};

    const maengelRows = kwData.filter(r => r.maengel_codes);
    const body = `
      <div style="font-size:13px;margin-bottom:12px">
        <strong>${esc(s?.nachname || '?')}, ${esc(s?.vorname || '?')}</strong> · ${formatDate(snap.snapshot_datum)} · Prüfer: ${esc(snap.pruefer)}
      </div>
      <div style="padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);margin-bottom:12px">
        <strong>Ergebnis:</strong> ${eLbl[snap.ergebnis] || snap.ergebnis || '–'}
        ${snap.bemerkung ? `<br><strong>Bemerkung:</strong> ${esc(snap.bemerkung)}` : ''}
      </div>
      <div style="padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);margin-bottom:12px">
        <strong>Pflichtteile:</strong>
        ${this._pflichtArchiv(pflicht).map(([nr, lbl, val]) => `${nr} ${esc(lbl)}: ${esc(val)}`).join(' · ')}
      </div>
      ${maengelRows.length ? `<div style="max-height:200px;overflow-y:auto">
        <table class="data-table"><thead><tr><th>AJ</th><th>KW</th><th>Mängel</th><th>Behoben</th><th>Fehltage</th></tr></thead><tbody>
          ${maengelRows.map(r => `<tr>
            <td>${s ? App.jahrNr(s.id, r.ausbildungsjahr, r.kalenderwoche) : r.ausbildungsjahr}</td><td>KW ${r.kalenderwoche}</td>
            <td style="color:var(--clr-red)">${esc(r.maengel_codes)}</td>
            <td style="color:var(--clr-green)">${esc(r.behobene_codes || '')}</td>
            <td>${r.fehltage||0}</td>
          </tr>`).join('')}
        </tbody></table>
      </div>` : '<p style="color:var(--clr-green)">Keine Mängel zum Zeitpunkt dieser Durchsicht.</p>'}
      <div style="margin-top:8px;font-size:12px;color:var(--clr-text-light)">
        Geprüfte KWs: ${this._geprueftJeJahr(s?.id, geprueftKWs).map(([nr, kws]) => `AJ${nr}: ${kws.length ? kws.join(', ') : '–'}`).join(' · ') || '–'}
      </div>`;
    App.openModal(`Durchsicht vom ${formatDate(snap.snapshot_datum)}`, body,
      `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
       <button class="btn btn-primary" onclick="KontrolleHandler.exportSnapshotPDF(${snapId})">▤ Als PDF drucken</button>`);
  },

  // Geprüfte Wochen eines Snapshots ({ rasterKennung: [kw] }) je Ausbildungsjahr
  // der Zeile, in Rasterreihenfolge: [[nr, [kw, …]], …]
  _geprueftJeJahr(sid, geprueftKWs) {
    const je = new Map();
    const karte = sid ? App.rasterInfo(sid) : null;
    const paare = [];
    Object.entries(geprueftKWs || {}).forEach(([aj, kws]) => (kws || []).forEach(kw => {
      const z = karte && App.rasterZelle(karte, aj, kw);
      paare.push({ nr: z ? z.jahr : (sid ? App.jahrNr(sid, aj, kw) : parseInt(aj)), kw, pos: z ? z.pos : parseInt(aj) * 52 + App._kwSI(kw) });
    }));
    paare.sort((a, b) => a.pos - b.pos).forEach(p => { if (!je.has(p.nr)) je.set(p.nr, []); je.get(p.nr).push(p.kw); });
    return [...je.entries()].sort((a, b) => a[0] - b[0]);
  },

  // ── PDF from historical snapshot ──
  exportSnapshotPDF(snapId) {
    const snap = App.query('SELECT * FROM durchsicht_snapshots WHERE id=?', [snapId])[0];
    if (!snap) return App.toast('Snapshot nicht gefunden', 'error');
    const s = App.query('SELECT s.*, bs.name as schule, k.klassenbezeichnung FROM schueler s LEFT JOIN klassen k ON s.klasse_id=k.id LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE s.id=?', [snap.schueler_id])[0];
    if (!s) return;
    const kwRows = App.snapshotZeilen(snap);
    let pflicht = {}; try { pflicht = JSON.parse(snap.pflichtteile_json || '{}'); } catch(e) {}
    let geprueftKWs = {}; try { geprueftKWs = JSON.parse(snap.geprueft_kws_json || '{}'); } catch(e) {}
    const eLbl = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung bis nächste Durchsicht',sachberichte_wetter_email:'Erfahrungsberichte (Wetter) per E-Mail',berichte_bis_termin_email:'Berichte per E-Mail bis Termin',persoenliche_vorlage_rp:'Persönliche Vorlage im RP',post_an_rp:'Per Post ans RP'};

    // Build kwData lookup from snapshot
    const kwDataMap = {};
    kwRows.forEach(r => { kwDataMap[`${r.ausbildungsjahr}_${r.kalenderwoche}`] = r; });

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');

    // Header
    doc.setFont('helvetica','bold'); doc.setFontSize(12);
    doc.text('Berichtsheftdurchsicht (Archiv-Snapshot)', 14, 15);
    doc.setFontSize(9); doc.setFont('helvetica','normal');
    doc.text(`Datum: ${formatDate(snap.snapshot_datum)}`, 14, 22);
    doc.text(`Name: ${s.nachname}, ${s.vorname}`, 90, 22);
    doc.text(`Ausbildungsstätte: ${(s.ausbildungsstaette||'').substring(0,60)}`, 14, 28);
    doc.text(`Schule: ${s.schule||'?'} – ${s.klassenbezeichnung||''}`, 14, 34);
    doc.text(`Prüfer: ${snap.pruefer||''}`, 150, 34);

    // KW Grids
    let y = 42;
    const snapInfo = App.rasterInfo(s.id);
    const snapJahre = snapInfo.jahre;
    for (const jahr of snapJahre) {
      const zeilen = App.rasterZeilen(jahr.zellen);
      doc.setFont('helvetica','bold'); doc.setFontSize(8);
      doc.text(`Ausbildungsjahr ${jahr.nr}`, 14, y);
      // Show geprüfte KWs
      const istGeprueft = z => (geprueftKWs[z.aj] || geprueftKWs[String(z.aj)] || []).includes(z.kw);
      const geprueft = jahr.zellen.filter(istGeprueft).map(z => z.kw);
      if (geprueft.length) {
        doc.setFont('helvetica','normal'); doc.setFontSize(6);
        doc.text(`Geprüft: KW ${geprueft[0]}–${geprueft[geprueft.length-1]}`, 60, y);
      }
      y += 4;
      zeilen.forEach(row => {
        const cwVoll = 13.8;
        row.zellen.forEach((z, ci) => {
          const aj = z.aj, kw = z.kw;
          // KW 52 und 53 teilen sich ein Feld (halb: 1 = links, 2 = rechts)
          const halb = row.halb[ci];
          const cw = halb ? cwVoll / 2 : cwVoll;
          const x = 14 + row.spalten[ci] * cwVoll + (halb === 2 ? cw : 0);
          const d = kwDataMap[`${aj}_${kw}`];
          const hasCodes = d && d.maengel_codes;
          const hasBehoben = d && d.behobene_codes && !hasCodes;
          doc.setDrawColor(180);
          if (hasCodes) { doc.setFillColor(253,240,239); doc.rect(x, y, cw, 6, 'FD'); }
          else if (hasBehoben) { doc.setFillColor(255,245,230); doc.rect(x, y, cw, 6, 'FD'); }
          else if (istGeprueft(z)) { doc.setFillColor(240,250,240); doc.rect(x, y, cw, 6, 'FD'); }
          else { doc.rect(x, y, cw, 6); }
          doc.setFont('helvetica','normal'); doc.setFontSize(7);
          doc.setTextColor(hasCodes?192:100, hasCodes?57:100, hasCodes?43:100);
          doc.text(`${kw}`, x+1, y+3);
          if (hasCodes) {
            doc.setFontSize(5);
            let dispCodes = d.maengel_codes;
            if (d.fehltage && dispCodes.includes('H')) dispCodes = dispCodes.replace(/\bH\b/, `H${d.fehltage}`);
            doc.text(dispCodes.replace(/,/g,' '), x+1, y+5.5);
          }
          if (hasBehoben) { doc.setFontSize(5); doc.setTextColor(180,140,60); doc.text(d.behobene_codes.replace(/,/g,' '), x+1, y+5.5); }
          if (d?.fehltage && !(hasCodes && d.maengel_codes.includes('H'))) { doc.setFontSize(5); doc.setTextColor(200,120,0); doc.text(`${d.fehltage}T`, x+cw-4, y+3); }
        });
        y += 6.5;
      });
      // Fehltage sum
      const imJahr = new Set(jahr.zellen.map(z => z.aj + '_' + z.kw));
      const sum = kwRows.filter(r => { const zl = App.rasterZelle(snapInfo, r.ausbildungsjahr, r.kalenderwoche); return zl && imJahr.has(zl.aj + '_' + zl.kw); }).reduce((s,r) => s + (r.fehltage||0), 0);
      doc.setTextColor(0); doc.setFontSize(7);
      doc.text(`Fehltage AJ${jahr.nr}: ${sum}`, 160, y-1); y += 3;
    }

    // Pflichtteile
    doc.setTextColor(0); doc.setFont('helvetica','bold'); doc.setFontSize(8);
    doc.text('Pflichtteile', 14, y); y += 4;
    doc.setFont('helvetica','normal'); doc.setFontSize(7);
    this._pflichtArchiv(pflicht)
    .forEach(([nr,lbl,val]) => { doc.text(`${nr} ${lbl}: ${val||'–'}`, 14, y); y += 3.5; });

    // Ergebnis
    y += 2;
    const totalFehl = kwRows.reduce((s,r) => s + (r.fehltage||0), 0);
    doc.setFont('helvetica','bold'); doc.setFontSize(9);
    doc.text(`Fehltage gesamt: ${totalFehl}`, 14, y);
    doc.text(`Ergebnis: ${eLbl[snap.ergebnis]||snap.ergebnis||'–'}`, 80, y); y += 5;
    if (snap.bemerkung) { doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.text(`Bemerkung: ${snap.bemerkung}`, 14, y, {maxWidth:180}); y += 6; }

    // Archive stamp
    y += 4;
    doc.setFontSize(7); doc.setTextColor(150);
    doc.text(`Archiv-Snapshot · erstellt: ${snap.erstellt_am}`, 14, y);

    // Signature
    y = Math.max(y+5, 260);
    const snapPrName = snap.pruefer || 'Ausbildungsberater';
    doc.setFont('helvetica','bold'); doc.setFontSize(8); doc.setTextColor(0);
    doc.text(snapPrName, 14, y);
    doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(150);
    doc.text('Referat 31, RP Freiburg', 14, y+4);
    doc.setFont('helvetica','italic'); doc.setFontSize(8); doc.setTextColor(0);
    doc.text(`Gez. ${snapPrName}`, 196, y, { align: 'right' });
    doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(150);
    doc.text('Ausbildungsberatung (Namensvermerk)', 196, y+4, { align: 'right' });

    const dateStr2 = snap.snapshot_datum.replace(/-/g,'');
    const fname = `BH-Archiv_${s.nachname}_${s.vorname}_${s.schule||'Schule'}_${dateStr2}_Pruefer-${snap.pruefer||'unbekannt'}.pdf`.replace(/[\/ \\:,;]/g,'_');
    doc.save(fname);
    App.toast(`Archiv-PDF erstellt: ${fname}`, 'success');
  },

  // Calculate total Fehltage across all AJs and auto-update the DB + UI
  // Pauschale Fehltage (nicht KW-genau) am Kontrollergebnis setzen
  setFehltagePauschal(schuelerId, keId, wert) {
    const v = Math.max(0, Math.min(999, parseInt(wert) || 0));
    App.run(`UPDATE kontrollergebnisse SET fehltage_pauschal=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`, [v, this.activePruefer || '', keId]);
    this.autoUpdateFehltage(schuelerId, keId);
  },

  // Zeile unter den Fehltage-Summen: Anteil an der bisherigen Ausbildungszeit
  // und an der Gesamtdauer, Arbeitstage, Schwelle, Warnung zur Zulassung
  _fehlProzentHtml(fz) {
    return `${fz.warn ? '⚠︎ ' : ''}<strong>${fz.prozentBisher.toFixed(1)} %</strong> der bisherigen Ausbildungszeit (<span title="Montag bis Freitag der zurückgelegten Wochen, ohne ${fz.feiertageBisher} Feiertage (Baden-Württemberg)">${fz.arbeitstageBisher} Arbeitstage, ohne ${fz.feiertageBisher} Feiertage</span>) · ${fz.prozent.toFixed(1)} % der Gesamtdauer (${fz.arbeitstage}) · Schwelle ${fz.schwelle} %${fz.warn ? ' – Zulassung gefährdet, ggf. Verlängerung nach § 8 Abs. 2 BBiG (Antrag durch den Azubi) ansprechen' : ''}`;
  },
  // Prozentzeile ohne Neuaufbau der Seite nachführen (Rückmeldung Dez. 2026:
  // „die Fehltage werden unten erst richtig berechnet, wenn sich die Seite neu
  // aufbaut“ – Summen liefen mit, Anteil und Warnung nicht). Gebündelt: eine
  // Mehrfachauswahl ruft autoUpdateFehltage je Woche, gerechnet wird einmal.
  _fehlProzentAuffrischen(schuelerId) {
    this._fehlProzentFuer = schuelerId;
    if (this._fehlProzentGeplant) return;
    this._fehlProzentGeplant = true;
    setTimeout(() => {
      this._fehlProzentGeplant = false;
      const sid = this._fehlProzentFuer;
      const el = document.getElementById('fehlProzentZeile');
      if (!el) return;
      const s = (this.currentSchuelerList || [])[this.currentIndex];
      if (!s || s.id !== sid) return;
      try {
        const fz = App.fehlzeitenStand(s);
        el.innerHTML = this._fehlProzentHtml(fz);
        if (el.style) el.style.color = fz.warn ? 'var(--clr-red)' : 'var(--clr-text-light)';
      } catch(e) {}
    }, 0);
  },
  autoUpdateFehltage(schuelerId, keId) {
    // Summe ALLER Wochen (auch außerhalb der Zeilen), Anzeige je Ausbildungsjahr
    let total = App.scalar('SELECT COALESCE(SUM(fehltage),0) FROM kw_status WHERE schueler_id=?', [schuelerId]) || 0;
    const je = App.rasterFehltage(schuelerId);
    Object.keys(je).forEach(nr => {
      const gridEl = document.getElementById(`fehlSumAj${nr}`);
      if (gridEl) gridEl.textContent = je[nr];
      const displayEl = document.getElementById(`fehlSumAj${nr}_display`);
      if (displayEl) displayEl.textContent = je[nr];
    });
    // Fehltage in Wochen außerhalb der Ausbildungszeit: erscheinen und verschwinden mit
    const aussen = document.getElementById('fehlSumAussen'), aussenZahl = document.getElementById('fehlSumAussenZahl');
    if (aussenZahl) aussenZahl.textContent = je.x || 0;
    if (aussen && aussen.style) aussen.style.display = je.x ? '' : 'none';
    // Pauschal nacherfasste Fehltage (nicht KW-genau, z.B. vom Papierbogen)
    // kommen obendrauf – sie stehen bewusst in KEINER Kalenderwoche
    const pauschal = App.scalar('SELECT COALESCE(fehltage_pauschal,0) FROM kontrollergebnisse WHERE id=?', [keId]) || 0;
    total += pauschal;
    App.run(`UPDATE kontrollergebnisse SET fehltage_gesamt=?, geaendert_am=datetime('now','localtime'), geaendert_von=? WHERE id=?`, [total, this.activePruefer || '', keId]);
    const totalEl = document.getElementById('fehlGesamt');
    if (totalEl) totalEl.textContent = total;
    const pEl = document.getElementById('fehlPauschalAnzeige');
    if (pEl) pEl.textContent = pauschal;
    this._fehlProzentAuffrischen(schuelerId);
  },
};
