// ══════════════════════════════════════════════════════════════
//  TERMIN-SEITE: ein Ort je Termin statt vier (UI-Vereinfachung Paket 7)
//  Analog zur Azubi-Seite: Kopf mit den Eckdaten, darunter die vier Phasen
//  Vorbereitung → Durchsicht → Nachbereitung → Bögen & Export als Abschnitte.
//  Die Phase, die dran ist, ist aufgeklappt, die anderen zeigen nur ihren
//  Stand. Alle Aktionen sind die bisherigen Dialoge und Exporte – sie werden
//  nur von einer Stelle aus geöffnet. Die Durchsicht selbst (Übersicht und
//  Einzelansicht) bleibt die Ansicht „kontrolle“.
// ══════════════════════════════════════════════════════════════

const TerminSeite = {
  _id: null,
  _springe: '',
  _offen: {},            // je Termin: von Hand auf-/zugeklappte Phasen
  PHASEN: [
    ['vorbereitung', 'Vorbereitung'],
    ['durchsicht', 'Durchsicht'],
    ['nachbereitung', 'Nachbereitung'],
    ['export', 'Bögen & Export'],
  ],
  WOCHENTAGE: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],

  oeffnen(id, phase) {
    this._id = parseInt(id);
    this._springe = phase || '';
    try { App.uSet('termin_id', String(this._id)); } catch(e) {}
    App.navigate('termin');
  },
  istOffen(id) {
    if (App.currentView !== 'termin' || this._id == null) return false;
    if (id != null && Number(id) !== Number(this._id)) return false;
    return !!document.getElementById('tsSeite');
  },
  zurueck() { App.navigate('planung'); },
  springe(phase) {
    const el = document.getElementById('tsPhase_' + phase);
    if (!el) return;
    if ('open' in el) el.open = true;
    if (el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  // Durchsicht dieses Termins öffnen (Übersicht am Kontrolltag)
  durchsichtOeffnen() {
    const id = this._id;
    App.navigate('kontrolle');
    setTimeout(() => KontrolleHandler.startKontrolle(id), 100);
  },
  nachbereitetVermerken() {
    App.terminSchritt(this._id, 'nachbereitet');
    App.toast('Nachbereitung als abgeschlossen vermerkt', 'success');
    this.render();
  },
  async loeschen() {
    const id = this._id;
    await PlanungHandler.deleteTermin(id);
    if (!App.query('SELECT id FROM kontrolltermine WHERE id=?', [id]).length) App.navigate('planung');
  },
  // Auf-/Zuklappen von Hand merken, damit ein Neuzeichnen (nach einer Aktion)
  // die Entscheidung nicht überschreibt
  _toggle(phase, el) {
    if (!this._offen[this._id]) this._offen[this._id] = {};
    this._offen[this._id][phase] = !!el.open;
  },

  // ── Stand des Termins: Zahlen und die Phase, die dran ist ──
  stand(t) {
    const id = t.id;
    const heute = App._heuteIso();
    const abg = t.status === 'durchgefuehrt';
    const schueler = App.getTerminSchueler(id);
    const n = schueler.length;
    const fremde = schueler.filter(s => App.istFremdesAmt(s)).length;
    const ke = App.query("SELECT schueler_id, anwesend, ergebnis, COALESCE(heft_form,'') AS heft_form, COALESCE(heft_notiz,'') AS heft_notiz FROM kontrollergebnisse WHERE kontrolltermin_id=?", [id]);
    const ids = new Set(schueler.map(s => s.id));
    const keDa = ke.filter(k => ids.has(k.schueler_id));
    const bewertet = keDa.filter(k => k.ergebnis).length;
    const ok = keDa.filter(k => k.ergebnis === 'in_ordnung').length;
    // Vorlage des Hefts: digital vorgelegt / wird digital nachgereicht (noch ohne Ergebnis)
    const digital = keDa.filter(k => k.heft_form === 'digital').length;
    const digitalOffen = keDa.filter(k => k.heft_form === 'digital_offen' && !k.ergebnis)
      .map(k => { const s = schueler.find(x => x.id === k.schueler_id) || {}; return { id: k.schueler_id, name: `${s.nachname || ''}, ${s.vorname || ''}`, notiz: k.heft_notiz }; })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const abwesend = keDa.filter(k => k.anwesend === 0 && !k.ergebnis && k.heft_form !== 'digital_offen').length;
    const offen = Math.max(0, n - bewertet - abwesend);
    let betriebe = [], mitMail = 0;
    try { betriebe = Workflows._betriebeDesTermins(id, false).betriebe; mitMail = betriebe.filter(b => b.email).length; } catch(e) {}
    const wv = App.query(`SELECT w.*, s.nachname, s.vorname FROM wiedervorlagen w
      JOIN kontrollergebnisse k ON w.kontrollergebnis_id=k.id JOIN schueler s ON w.schueler_id=s.id
      WHERE k.kontrolltermin_id=? ORDER BY CASE w.status WHEN 'ueberfaellig' THEN 0 WHEN 'offen' THEN 1 ELSE 2 END, w.frist_datum, s.nachname`, [id]);
    const wvOffen = wv.filter(w => w.status === 'offen' || w.status === 'ueberfaellig').length;
    const kette = App.terminKette(t);
    const phase = t.nachbereitet_am ? 'export' : abg ? 'nachbereitung' : (bewertet > 0 || t.geplant_datum <= heute) ? 'durchsicht' : 'vorbereitung';
    let nb = { schritte: [], fertig: 0, ok: false };
    if (abg) { try { nb = App.nachbereitungStand(id); } catch(e) {} }
    return { nb, heute, abg, schueler, n, fremde, bewertet, ok, maengel: bewertet - ok, abwesend, offen, digital, digitalOffen, betriebe, mitMail, wv, wvOffen, kette, phase };
  },

  render() {
    const c = document.getElementById('mainContent');
    if (!c) return;
    if (this._id == null) { try { this._id = parseInt(App.uGet('termin_id', '')) || null; } catch(e) {} }
    const t = this._id != null ? App.query('SELECT * FROM kontrolltermine WHERE id=?', [this._id])[0] : null;
    if (!t) { this._id = null; App.navigate('planung'); return; }
    const st = this.stand(t);
    const klassen = App.getTerminKlassen(t.id);
    const ortBs = App.getTerminSchule(t.id);
    const ortName = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
    const ortOrt = ortBs ? (ortBs.ort || '') : '';
    const wt = this.WOCHENTAGE[new Date(t.geplant_datum + 'T00:00:00').getDay()] || '';
    const frAj = App.formatTerminFrAj ? App.formatTerminFrAj(t.id) : '';
    const meta = [
      t.typ === 'einsendung' ? '✉︎ Einsendung' : 'Schultermin',
      klassen.length ? klassen.map(k => k.klassenbezeichnung).join(' + ') : '',
      frAj,
      `${st.n} Azubi${st.n === 1 ? '' : 's'}${st.fremde ? ` (${st.fremde} fremde Ämter)` : ''}`,
      t.pruefer ? 'Prüfer: ' + t.pruefer : '',
    ].filter(Boolean);
    const phasenIdx = this.PHASEN.findIndex(([k]) => k === st.phase);
    const merk = this._offen[t.id] || {};
    const offenIst = (k, i) => (k in merk) ? merk[k] : i === phasenIdx;
    c.innerHTML = `
      <div class="page-header kompakt">
        <div class="page-header-left"><button class="btn btn-secondary btn-sm" onclick="TerminSeite.zurueck()">‹ Termine</button></div>
      </div>
      <div id="tsSeite" class="ts-seite" data-id="${t.id}">
        <div class="card ts-kopf">
          <div class="ts-titel">
            <h1>${wt} ${formatDate(t.geplant_datum)} <span class="ts-kw">(KW ${getKW(t.geplant_datum)})</span>${ortName ? ` <span class="ts-punkt">·</span> ${esc(ortName)}` : ''}${ortOrt ? ` <span class="ts-ort">${esc(ortOrt)}</span>` : ''}</h1>
            ${statusBadge(t.status)}${t.archiviert_am ? ` <span class="badge-status badge-archiv" title="Archiviert am ${formatDate(t.archiviert_am)}">Archiviert</span>` : ''}
            ${st.kette.label ? `<span class="ts-kette" style="color:${st.kette.farbe}">${esc(st.kette.label)}</span>` : ''}
            <span class="ts-kopf-aktionen">
              ${st.abg ? '' : `<button class="btn btn-sm btn-success" onclick="TerminSeite.durchsichtOeffnen()" title="Übersicht der Durchsicht öffnen">▸ Durchsicht öffnen</button>`}
              <button class="btn btn-sm btn-secondary" onclick="PlanungHandler.editTermin(${t.id})" title="Datum, Ort, Prüfer, Klassen, Azubis, Bemerkung">✎ Bearbeiten</button>
              ${App.menue('⋯', [
                { label: '▸ Durchsicht öffnen', onclick: 'TerminSeite.durchsichtOeffnen()' },
                st.abg ? { label: '↻ Nachholtermin anlegen', onclick: `PlanungHandler.nachholterminAnlegen(${t.id})`, title: 'Für die am Kontrolltag abwesenden Azubis' } : null,
                { label: '⇥ Anderen Termin hierher zusammenführen …', onclick: `Sammel.zusammenfuehrenDialog([${t.id}], ${t.id})`, title: 'Nur für echte Doppelanlagen – dieser Termin bleibt' },
                { trenner: true },
                t.archiviert_am
                  ? { label: '↺ Aus dem Archiv holen', onclick: `PlanungHandler.terminArchivieren(${t.id}, false)` }
                  : { label: '▣ Archivieren', onclick: `PlanungHandler.terminArchivieren(${t.id}, true)`, title: 'Termin ablegen: verschwindet aus den laufenden Listen, bleibt mit allen Ergebnissen erhalten' },
                { label: '✕ Termin löschen', onclick: 'TerminSeite.loeschen()' },
              ].filter(Boolean), 'Weitere Aktionen zu diesem Termin', 'klein')}
            </span>
          </div>
          <div class="ts-meta">${meta.map(esc).join(' <span class="ts-punkt">·</span> ')}</div>
          ${t.bemerkung ? `<div class="ts-bemerkung">${esc(t.bemerkung)}</div>` : ''}
          <ol class="ts-phasen" aria-label="Phasen">
            ${this.PHASEN.map(([k, titel], i) => `<li class="ts-phase-schritt ${i < phasenIdx ? 'erledigt' : i === phasenIdx ? 'aktiv' : ''}"><button type="button" onclick="TerminSeite.springe('${k}')" ${i === phasenIdx ? 'aria-current="step"' : ''}><span class="ts-nr">${i < phasenIdx ? '✓' : i + 1}</span> ${titel}</button></li>`).join('')}
          </ol>
        </div>
        ${this.PHASEN.map(([k, titel], i) => `
          <details class="card ts-phase ${i === phasenIdx ? 'aktiv' : ''}" id="tsPhase_${k}" ${offenIst(k, i) ? 'open' : ''} ontoggle="TerminSeite._toggle('${k}', this)">
            <summary><span class="ts-nr">${i < phasenIdx ? '✓' : i + 1}</span><h2>${titel}</h2><span class="ts-stand">${this._standText(k, t, st)}</span></summary>
            <div class="ts-inhalt">${this['_' + k](t, st, klassen, ortBs)}</div>
          </details>`).join('')}
      </div>`;
    if (this._springe) { const ziel = this._springe; this._springe = ''; setTimeout(() => this.springe(ziel), 60); }
  },

  // Eine Zeile Stand je Phase (auch im zugeklappten Zustand sichtbar)
  _standText(k, t, st) {
    if (k === 'vorbereitung') return st.kette.schritt === 'bestaetigt' || st.kette.schritt === 'angefragt' ? st.kette.label : (st.abg ? 'erledigt' : 'noch nicht angefragt');
    if (k === 'durchsicht') return st.abg ? `abgeschlossen${t.durchgefuehrt_datum ? ' am ' + formatDate(t.durchgefuehrt_datum) : ''} · ${st.bewertet} von ${st.n} bewertet` : (st.bewertet ? `${st.bewertet} von ${st.n} bewertet · ${st.offen} offen` : `${st.n} Azubis · noch nicht begonnen`);
    if (k === 'nachbereitung') return t.nachbereitet_am ? `nachbereitet ${formatDate(t.nachbereitet_am)}` : st.abg ? `${st.nb.fertig} von ${st.nb.schritte.length} Schritten · ${st.wvOffen} offene Wiedervorlage${st.wvOffen === 1 ? '' : 'n'}` : 'nach dem Abschluss der Durchsicht';
    return st.abg ? 'Bögen, Übersicht, Excel, Gesamtpaket' : 'nach der Durchsicht';
  },

  // „2 abwesend · Nachholtermin am 12.01.2027 · persönlich“ – Datum und Form, wie sie in den Schreiben stehen
  _nachholText(id, st) {
    if (!st.abwesend) return 'niemand abwesend';
    const n = App.nachholung(id);
    return `${st.abwesend} abwesend · ${n.termin && !n.abweichend ? 'Nachholtermin ' : 'Nachreichen '}${esc(App.nachholKurz(n))}${n.ort && n.formen.includes('persoenlich') ? ' · ' + esc(n.ort) : ''} <small>(Datum, Form und Ort: „E-Mails an die Betriebe“ → Zeile „Nachholung“)</small>`;
  },
  _zeile(label, wert, aktionen) {
    return `<div class="ts-zeile"><span class="ts-label">${label}</span><span class="ts-wert">${wert}</span><span class="ts-aktion">${aktionen || ''}</span></div>`;
  },

  _vorbereitung(t, st, klassen, ortBs) {
    const id = t.id;
    const k = st.kette;
    const anfrage = k.schritt === 'bestaetigt' ? `✓ ${esc(k.label)}` : k.schritt === 'angefragt' ? esc(k.label) : (ortBs && ortBs.frei ? 'freier Ort – keine Schulanfrage nötig' : 'noch nicht angefragt');
    const anfrageAktionen = st.abg ? '' : [
      `<button class="btn btn-sm ${k.schritt ? 'btn-secondary' : 'btn-primary'}" onclick="Workflows.emailSchule(${id})">✉︎ Termin bei der Schule anfragen</button>`,
      k.schritt === 'angefragt' ? `<button class="btn btn-sm btn-secondary" onclick="PlanungHandler.terminBestaetigen(${id})" title="Zusage der Schule vermerken">✓ Zusage vermerken</button>` : '',
      k.schritt === 'angefragt' || k.schritt === 'bestaetigt' ? `<button class="btn btn-sm btn-secondary" onclick="PlanungHandler.terminAnfrageZuruecksetzen(${id})" title="Anfrage-Vermerk zurücksetzen">↺</button>` : '',
    ].join(' ');
    const betriebe = `${st.betriebe.length} Betrieb${st.betriebe.length === 1 ? '' : 'e'}${st.betriebe.length ? ` · ${st.mitMail} mit E-Mail` : ''}`;
    const teilnehmer = [
      `${st.n} Azubi${st.n === 1 ? '' : 's'}`,
      klassen.length ? klassen.map(kl => `${esc(kl.klassenbezeichnung)} (${esc(kl.schule)})`).join(', ') : (t.typ === 'einsendung' ? 'einzeln zugeordnet' : 'ohne Klasse'),
      st.fremde ? `${st.fremde} aus fremden Ämtern` : '',
    ].filter(Boolean).join(' · ');
    const wh = App.terminWiederholer(id);
    const namen = (l) => l.map(s => esc(`${s.nachname}, ${s.vorname}`)).join(' · ');
    const az = Workflows.azubiBccEmpfaenger(id, false);
    // Schon angekündigt? (Rundmail oder einzeln, von wem auch immer)
    const v = App.versandVon(id);
    const angek = (art) => { const l = [...v.values()].filter(r => r.art === art).sort((a, b) => a.am < b.am ? 1 : -1)[0]; return l ? ` · ✓ ${esc(App.versandText(l))}` : ''; };
    const azubis = `${az.kreis.length} Azubi${az.kreis.length === 1 ? '' : 's'}${az.kreis.length ? ` · ${az.emails.length} mit eigener E-Mail` : ''}`;
    return `
      ${this._zeile('Anfrage an die Schule', anfrage, anfrageAktionen)}
      ${this._zeile('Betriebe ankündigen', betriebe + angek('betrieb_vor'), st.abg ? '' : `<button class="btn btn-sm btn-secondary" onclick="Workflows.seriendruckBetriebe(${id})" title="Ankündigung je Betrieb: E-Mail, Brief oder CSV">▤ Betriebe anschreiben</button>`)}
      ${this._zeile('Azubis ankündigen', azubis + angek('azubi_vor'), st.abg ? '' : `<button class="btn btn-sm btn-secondary" onclick="Workflows.emailAzubisBCC(${id})" title="Eine E-Mail an alle Azubis des Termins – alle Empfänger im BCC">✉︎ Azubis anschreiben (BCC)</button>`)}
      ${this._zeile('Teilnehmer', teilnehmer, `<button class="btn btn-sm btn-secondary" onclick="PlanungHandler.editTermin(${id})">✎ Termin bearbeiten</button>`)}
      ${wh.weg.length ? this._zeile('Wiederholer', `${wh.weg.length} nicht eingeladen – Heft nicht mehr nötig: ${namen(wh.weg)}`, `<button class="btn btn-sm btn-secondary" onclick="Wiederholer.dialog()">Ansehen</button>`) : ''}
      ${wh.drin.length ? this._zeile('Wiederholer im Termin', `${wh.drin.length} einzeln zugeordnet, Heft nicht mehr nötig: ${namen(wh.drin)}`, `<button class="btn btn-sm btn-secondary" onclick="Wiederholer.ausTerminNehmen(${id})">Herausnehmen</button>`) : ''}
      ${this._zeile('Ort und Zeit', `${formatDate(t.geplant_datum)} (KW ${getKW(t.geplant_datum)})${ortBs ? ' · ' + esc(ortBs.name) + (ortBs.ort ? ', ' + esc(ortBs.ort) : '') : ' · <em>ohne Ort</em>'}${t.pruefer ? ' · ' + esc(t.pruefer) : ''}`, '')}`;
  },

  _durchsicht(t, st) {
    const id = t.id;
    const pct = st.n ? Math.round(st.bewertet / st.n * 100) : 0;
    return `
      <div class="fortschritt ts-fortschritt">
        <div class="fs-kopf"><span class="fs-text"><strong>${st.bewertet} von ${st.n}</strong> bewertet · <span class="fs-ok">${st.ok} in Ordnung</span> · <span class="fs-mangel">${st.maengel} beanstandet</span> · ${st.offen} offen${st.digitalOffen.length ? ` (davon ${st.digitalOffen.length} ${st.digitalOffen.length === 1 ? 'wird' : 'werden'} digital nachgereicht)` : ''}${st.digital ? ` · ${st.digital} digital vorgelegt` : ''}${st.abwesend ? ` · ${st.abwesend} abwesend` : ''}</span></div>
        <div class="fs-balken" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Fortschritt der Durchsicht"><div style="width:${pct}%"></div></div>
      </div>
      <div class="ts-knoepfe">
        <button class="btn ${st.abg ? 'btn-secondary' : 'btn-primary'}" onclick="TerminSeite.durchsichtOeffnen()">▸ Durchsicht öffnen</button>
        <button class="btn btn-secondary" onclick="KontrolleHandler.printUebersicht(${id})">⎙ Übersichtstabelle drucken</button>
      </div>
      ${st.abg
        ? `<p class="ts-hinweis">✓ Abgeschlossen${t.durchgefuehrt_datum ? ' am ' + formatDate(t.durchgefuehrt_datum) : ''}. Zum Korrigieren die Durchsicht öffnen und im Menü „Termin ▾“ „Termin wieder öffnen“ wählen.</p>`
        : `<p class="ts-hinweis">Am Kontrolltag: Durchsicht öffnen, Hefte durchsehen, am Ende „Termin abschließen“ – der Abschluss-Assistent legt Archiv-Bögen und Wiedervorlagen an und wechselt zur Nachbereitung.</p>`}`;
  },

  // Ein Schritt der Nachbereitung: abgehakt oder offen, zuletzt wer und wann,
  // was noch fehlt, ein Hauptknopf und ⋯ für „anderweitig erledigt“
  _schrittHtml(id, x, t) {
    const fertig = x.fertig >= x.soll;
    const auf = { schule: `Workflows.emailSchule(${id})`, betriebe: `Workflows.emailBetriebIndividuell(${id})`, aemter: `PlanungHandler.fremdeAemter(${id})` }[x.key];
    const knopf = { schule: '✉︎ E-Mail an die Schule', betriebe: '✉︎ E-Mails an die Betriebe', aemter: '§ Übergabe öffnen' }[x.key];
    const ohneMail = x.offen.filter(o => o.ohneMail).length;
    const namen = x.offen.slice(0, 6).map(o => esc(o.name) + (o.geaendert ? ' <em>(Ergebnis geändert)</em>' : '')).join(' · ') + (x.offen.length > 6 ? ` · und ${x.offen.length - 6} weitere` : '');
    const menue = [
      x.key === 'betriebe' ? { label: `✎ Briefe${ohneMail ? ` (${ohneMail} ohne E-Mail)` : ''}`, onclick: `Workflows.briefeBearbeiten(${id}${ohneMail ? ', { nurOhneEmail: true }' : ''})` } : null,
      !fertig ? { label: '✓ Anderweitig erledigt', onclick: `TerminSeite.schrittVonHand('${x.key}','hand')`, title: 'Zum Beispiel telefonisch oder über einen anderen Weg' } : null,
      !fertig ? { label: '– Nicht nötig', onclick: `TerminSeite.schrittVonHand('${x.key}','entfaellt')` } : null,
      x.letzte ? { label: '↺ Wieder als offen führen', onclick: `TerminSeite.schrittVonHand('${x.key}','')` } : null,
    ].filter(Boolean);
    return `<li class="nb-schritt${fertig ? ' fertig' : ''}">
      <span class="nb-zeichen" aria-hidden="true">${fertig ? '✓' : ''}</span>
      <div class="nb-text"><strong>${esc(x.titel)}</strong> <span class="nb-zahl">${x.soll > 1 || !fertig ? `${x.fertig} von ${x.soll} erledigt` : 'erledigt'}</span>
        ${x.letzte ? `<div class="nb-leise">zuletzt: ${esc(App.versandText(x.letzte))}</div>` : ''}
        ${x.offen.length && !(x.key === 'schule') ? `<div class="nb-leise">offen: ${namen}</div>` : ''}</div>
      <div class="nb-aktion"><button class="btn btn-sm ${fertig || t.nachbereitet_am ? 'btn-secondary' : 'btn-primary'}" onclick="${auf}">${knopf}</button> ${App.menue('⋯', menue, 'Weitere Aktionen: ' + x.titel, 'klein')}</div>
    </li>`;
  },
  schrittVonHand(key, weg) {
    App.nachbereitungVonHand(this._id, key, weg);
    this.render();
  },
  nachbereitungWiederOeffnen() {
    App.run("UPDATE kontrolltermine SET nachbereitet_am='' WHERE id=?", [this._id]);
    this.render();
  },

  _nachbereitung(t, st) {
    const id = t.id;
    if (!st.abg) return `<p class="ts-hinweis">Die Nachbereitung beginnt nach dem Abschluss der Durchsicht: Ergebnisse an die Schule, Mitteilungen an die Betriebe, Weitergabe an fremde Ämter, Wiedervorlagen.</p>`;
    const wvHtml = st.wv.length ? `<table class="data-table ts-tabelle"><thead><tr><th>Azubi</th><th>Art</th><th>Frist</th><th>Status</th><th></th></tr></thead><tbody>
      ${st.wv.slice(0, 60).map(w => `<tr>
        <td>${esc(w.nachname)}, ${esc(w.vorname)}</td>
        <td><small>${esc(typeof wvArtLabel === 'function' ? wvArtLabel(w.art) : w.art)}</small></td>
        <td>${esc(App.wvFristText(w, true))}</td>
        <td><span class="badge-status ${w.status === 'erledigt' ? 'badge-done' : w.status === 'ueberfaellig' ? 'badge-overdue' : 'badge-open'}">${esc(w.status)}</span></td>
        <td>${typeof WiedervorlagenHandler !== 'undefined' && WiedervorlagenHandler.details ? `<button class="btn btn-sm btn-secondary" onclick="WiedervorlagenHandler.details(${w.id})">Details</button>` : ''}</td>
      </tr>`).join('')}
    </tbody></table>${st.wv.length > 60 ? `<p class="ts-hinweis">… ${st.wv.length - 60} weitere unter Wiedervorlagen</p>` : ''}` : '<p class="ts-hinweis">Keine Wiedervorlagen zu diesem Termin.</p>';
    return `
      ${t.nachbereitet_am && !st.nb.ok ? '<p class="ts-hinweis">Dieser Termin gilt als nachbereitet. Offene Schritte heißen hier nur: Es ist kein Versand aufgezeichnet (Termine von früher oder von Hand abgeschlossen).</p>' : ''}
      <ol class="nb-schritte">${st.nb.schritte.map(x => this._schrittHtml(id, x, t)).join('') || '<li class="nb-schritt fertig"><span class="nb-zeichen">✓</span><div class="nb-text">Nichts zu verschicken.</div></li>'}</ol>
      ${st.digitalOffen.length ? this._zeile('Digital nachzureichen', `${st.digitalOffen.length} Berichtsheft${st.digitalOffen.length === 1 ? '' : 'e'}: ${st.digitalOffen.map(a => esc(a.name) + (a.notiz ? ` <small>(${esc(a.notiz)})</small>` : '')).join(' · ')}`,
        `<button class="btn btn-sm btn-secondary" onclick="Workflows.emailNachholung(${id}, [${st.digitalOffen.map(a => a.id).join(',')}], null, 'digital_nachreichen')" title="Betriebe um die PDF bitten (Vorlage „Berichtsheft digital nachreichen“)">✉︎ Betriebe bitten</button> <button class="btn btn-sm btn-secondary" onclick="TerminSeite.durchsichtOeffnen()" title="Kommt das Heft: Durchsicht öffnen und das Ergebnis eintragen">▸ Durchsicht</button>`) : ''}
      ${this._zeile('Nachholung', this._nachholText(id, st), `${(() => { const nt = App.nachholterminZu(id); return nt ? `<button class="btn btn-sm btn-secondary" onclick="TerminSeite.oeffnen(${nt.id})" title="Termin-Seite des Nachholtermins am ${formatDate(nt.datum)}">▦ Nachholtermin öffnen</button> ` : ''; })()}<button class="btn btn-sm btn-secondary" onclick="PlanungHandler.nachholterminAnlegen(${id})" title="Für die am Kontrolltag abwesenden Azubis – die Nachhol-Aufforderungen nennen danach diesen Termin">↻ Nachholtermin anlegen</button>`)}
      ${this._zeile('Stand', t.nachbereitet_am ? `✓ nachbereitet am ${formatDate(t.nachbereitet_am)}` : `${st.nb.fertig} von ${st.nb.schritte.length} Schritten erledigt – der Termin gilt als nachbereitet, sobald alle abgehakt sind`,
        t.nachbereitet_am ? `<button class="btn btn-sm btn-secondary" onclick="TerminSeite.nachbereitungWiederOeffnen()" title="Termin wieder unter „Nachbereitung offen“ führen">↺ Wieder öffnen</button>` : `<button class="btn btn-sm btn-secondary" onclick="TerminSeite.nachbereitetVermerken()" title="Auch ohne die offenen Schritte abschließen">✓ Trotzdem abschließen</button>`)}
      <h3 class="ts-h3">Wiedervorlagen dieses Termins <span class="ts-zahl">${st.wvOffen} offen</span></h3>
      ${wvHtml}`;
  },

  _export(t, st) {
    const id = t.id;
    const mangel = App.query("SELECT schueler_id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND ergebnis NOT IN ('','in_ordnung')", [id]).map(r => r.schueler_id);
    return `
      <div class="ts-knoepfe">
        <button class="btn btn-primary" onclick="PlanungHandler.exportTerminPDF(${id})">▤ Alle Durchsichtsbögen als PDF</button>
        ${mangel.length ? `<button class="btn btn-secondary" onclick="PlanungHandler.exportTerminPDF(${id}, [${mangel.join(',')}])" title="Nur die Bögen mit einem anderen Ergebnis als „In Ordnung“">▤ Nur mit Beanstandung (${mangel.length})</button>` : ''}
        <button class="btn btn-secondary" onclick="KontrolleHandler.printUebersicht(${id})">⎙ Übersichtstabelle drucken</button>
        ${typeof BerichteHandler !== 'undefined' && BerichteHandler.exportTerminExcel ? `<button class="btn btn-secondary" onclick="BerichteHandler.exportTerminExcel(${id})" title="Ergebnisliste aller Azubis dieses Termins">▤ Ergebnisliste (Excel)</button>` : ''}
        ${typeof BerichteHandler !== 'undefined' && BerichteHandler.gesamtpaket ? `<button class="btn btn-secondary" onclick="BerichteHandler.gesamtpaket(${id})" title="PDFs + Seriendruck + E-Mail in einem Schritt">Gesamtpaket</button>` : ''}
        <button class="btn btn-secondary" onclick="Workflows.exportSeriendruckCSV(${id})" title="Datenquelle für den Word-Seriendruck">▤ Seriendruck (CSV)</button>
        <button class="btn btn-secondary" onclick="Workflows.exportSeriendruckWord(${id})">▤ Seriendruck (Word)</button>
      </div>
      <p class="ts-hinweis">${st.abg ? `${st.bewertet} bewertete Azubis.` : 'Bögen lassen sich schon vor dem Abschluss erzeugen (Stand jetzt).'} Weitere Berichte (Klassenübersicht, Statistik) unter Berichte & Export.</p>`;
  },
};
