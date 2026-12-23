// ═══════════════════════════════════════════════════════════════════
//  Schriftverkehr: E-Mails und Briefe an Schulen, Betriebe, fremde Ämter.
//  Alle Texte kommen aus App.VORLAGEN (in den Einstellungen anpassbar);
//  die Platzhalter werden aus einem gemeinsamen Termin-Kontext gefüllt.
// ═══════════════════════════════════════════════════════════════════
const Workflows = {
  // ── Gemeinsamer Kontext eines Termins für alle Vorlagen ──
  _ctxTermin(terminId) {
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!termin) return null;
    const klassen = App.getTerminKlassen(terminId);
    // ORT des Termins (explizit gesetzt, z.B. LFK-Standort) – nicht die
    // Stammschule der ersten Klasse: sonst nannten Betriebs-Anschreiben bei
    // Landesfachklassen-Terminen den falschen Kontrollort.
    const ortBs = App.getTerminSchule(terminId);
    const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
    const schuleOrt = ortBs ? (ortBs.ort || '') : (klassen.length ? (klassen[0].schule_ort || '') : '');
    const schuelerList = App.getTerminSchueler(terminId);
    const prueferList = (termin.pruefer || '').split(',').map(s => s.trim()).filter(Boolean);
    const pruefer = prueferList.join(', ') || 'Ausbildungsberater';
    const datum = formatDate(termin.geplant_datum);
    const wochentag = new Date(termin.geplant_datum + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'long' });
    const anzPruefer = Math.max(prueferList.length, 1);
    const dauerStd = Math.ceil(schuelerList.length * 10 / 60 / anzPruefer);
    // Kampagnen-Termine haben keine Klassen: Fachrichtung und Klassen dann
    // aus den Azubis selbst (sonst stand „– – –" im Betreff)
    let frStr = [...new Set(klassen.map(k => k.fachrichtung).filter(Boolean))].join(', ');
    let klassenStr = klassen.map(k => k.klassenbezeichnung).join(' + ');
    if (!klassen.length && schuelerList.length) {
      const frIds = [...new Set(schuelerList.map(s => s.fachrichtung_id).filter(Boolean))];
      if (frIds.length) frStr = App.query(`SELECT bezeichnung FROM fachrichtungen WHERE id IN (${frIds.map(() => '?').join(',')}) ORDER BY bezeichnung`, frIds).map(r => r.bezeichnung).join(', ');
      const klIds = [...new Set(schuelerList.map(s => s.klasse_id).filter(Boolean))];
      if (klIds.length) klassenStr = App.query(`SELECT klassenbezeichnung FROM klassen WHERE id IN (${klIds.map(() => '?').join(',')}) ORDER BY klassenbezeichnung`, klIds).map(r => r.klassenbezeichnung).join(' + ');
    }
    return {
      termin, klassen, schuleObj: ortBs, schuelerList, prueferList,
      ctx: {
        ...App.absenderCtx(pruefer),
        pruefer, datum, wochentag,
        ...this._ortCtx(ortBs || (schule ? { name: schule } : null), termin),
        schule_ort: schuleOrt ? ' in ' + schuleOrt : '',
        schule_ort_roh: schuleOrt,
        klassen: klassenStr || '–',
        fachrichtung: frStr || 'Gärtner/in',
        ...this._lehrjahrCtx(schuelerList, termin.geplant_datum, klassenStr),
        anzahl: String(schuelerList.length),
        anzahl_pruefer: String(anzPruefer),
        dauer: `${dauerStd} Stunde${dauerStd > 1 ? 'n' : ''}`,
        raumhinweis: anzPruefer > 1 ? `einen Raum mit ${anzPruefer} Arbeitsplätzen für die parallele Durchsicht` : 'einen Raum, in dem wir die Berichtshefte einsehen können',
      },
    };
  },
  // Ort für die Vorlagen (App._ortImText): Berufsschule, freier Ort oder keiner
  _ortCtx(ort, termin) {
    const name = String((ort && ort.name) || '').trim();
    return { schule: name, ort_art: !name ? 'keiner' : ort.frei ? 'frei' : 'schule', einsendung: !!(termin && termin.typ === 'einsendung') };
  },
  // „ an der BS Lahr in Lahr“ · „ (Ort: Büro)“ · '' – für Dialoge und die Checkliste
  _ortText(ctx) {
    return ctx.ort_art === 'keiner' || !ctx.schule ? '' : ctx.ort_art === 'frei' ? ` (Ort: ${ctx.schule})` : ` an der ${ctx.schule}${ctx.schule_ort || ''}`;
  },
  _anrede(ap) { return ap ? `\nsehr geehrte/r ${ap},` : ''; },
  // Namentliche Anrede ist AUS (Dez. 2026, Vorgabe der Sachbearbeitung): der
  // Import hat als Ansprechpartner meist nur den Vornamen hinterlegt – daraus
  // wurde „sehr geehrte/r Daniel,“. Sie gilt für ALLE Schreiben an Betriebe
  // (Arbeitsliste, Wiedervorlage/Bestätigung, Nachholung, Sammel-Erinnerung,
  // Brief) und kommt nur zurück, wenn jemand das Häkchen in der E-Mail-Liste
  // bewusst setzt. Neuer Schlüssel: früher gesetzte Häkchen zählen nicht mehr.
  ANREDE_SCHLUESSEL: 'mail_anrede2',
  anredeAn() { return App.uGet(this.ANREDE_SCHLUESSEL, '0') === '1'; },
  // ap = Name oder Betrieb mit b_ap/b_vorname/b_name; nie ein Vorname allein
  _anredeWennAn(ap) {
    if (!this.anredeAn()) return '';
    return this._anrede(ap && typeof ap === 'object' ? this._ansprechperson(ap) : ap);
  },
  // ── Lehrjahr (Klassenstufe) in Schreiben an Betriebe ──
  // Rückmeldung der Sachbearbeitung: viele Betriebe haben mehrere Azubis in
  // verschiedenen Lehrjahren und wussten nicht, wer an welchem Termin gemeint ist.
  // Lehrjahr zum Termin über App.getLehrjahr (nie aus der Raster-Nummer).
  _ljZahl(a, datum) {
    if (!a) return null;
    if (a.lehrjahr != null) return a.lehrjahr;
    const id = a.id != null ? a.id : a.schueler_id;
    try { return id != null && App.getLehrjahr ? App.getLehrjahr(id, datum) : null; } catch(e) { return null; }
  },
  _ljText(a, datum) { const n = this._ljZahl(a, datum); return n ? `${n}. Lehrjahr` : ''; },
  // „Nachname, Vorname (2. Lehrjahr)“ – kurz „(2. Lj.)“ für Betreffzeilen
  _nameLj(a, datum, kurz) {
    const n = this._ljZahl(a, datum);
    return `${a.nachname}, ${a.vorname}${n ? (kurz ? ` (${n}. Lj.)` : ` (${n}. Lehrjahr)`) : ''}`;
  },
  // Platzhalter rund um das Lehrjahr (leer, wenn keins bekannt – dann
  // verschwindet der Satz bzw. Zusatz ohne Lücke):
  //   {lehrjahr} „2. Lehrjahr“ · {lehrjahr_satz} „Betroffen sind die Auszubildenden
  //   im 2. Lehrjahr (Klasse/n …).“ · {lehrjahr_betreff} „ – 2. Lehrjahr“ ·
  //   {lehrjahr_klammer} „, 2. Lehrjahr“
  _lehrjahrCtx(liste, datum, klassen) {
    const lj = this.lehrjahreText(liste, datum);
    const kl = klassen && klassen !== '–' ? ` (Klasse${/\+/.test(klassen) ? 'n' : ''} ${klassen})` : '';
    return { lehrjahr: lj, lehrjahr_satz: lj ? `Betroffen sind die Auszubildenden im ${lj}${kl}.` : '',
      lehrjahr_betreff: lj ? ' – ' + lj : '', lehrjahr_klammer: lj ? ', ' + lj : '' };
  },
  // Angepasste Rundmail-Vorlagen (aus der Zeit vor dem Lehrjahr) bekommen
  // Betreffzusatz und Satz trotzdem: der Satz steht hinter dem ersten Absatz
  // nach der Anrede
  _lehrjahrNachruesten(typ, r, ctx) {
    const v = App.getVorlage ? App.getVorlage(typ) : null;
    if (!v || !ctx.lehrjahr) return r;
    let { betreff, body } = r;
    if (!/\{lehrjahr/.test(v.betreff)) betreff += ctx.lehrjahr_betreff;
    if (!/\{lehrjahr/.test(v.body)) {
      const teile = body.split(/\n\n/);
      teile.splice(Math.min(2, teile.length), 0, ctx.lehrjahr_satz);
      body = teile.join('\n\n');
    }
    return { betreff, body };
  },
  // „2. Lehrjahr“ · „1. und 2. Lehrjahr“ · „1., 2. und 3. Lehrjahr“ ('' ohne Angabe)
  lehrjahreText(liste, datum) {
    const n = [...new Set((liste || []).map(a => this._ljZahl(a, datum)).filter(x => x))].sort((x, y) => x - y);
    if (!n.length) return '';
    if (n.length === 1) return `${n[0]}. Lehrjahr`;
    return n.slice(0, -1).map(x => x + '.').join(', ') + ` und ${n[n.length - 1]}. Lehrjahr`;
  },
  _eLbl: { in_ordnung: 'In Ordnung', nachholung_naechste_durchsicht: 'Nachholung bei nächster Durchsicht', sachberichte_wetter_email: 'Erfahrungsberichte/Wetter per E-Mail nachreichen', berichte_bis_termin_email: 'Berichte per E-Mail nachreichen', persoenliche_vorlage_rp: 'Persönliche Vorlage im RP', post_an_rp: 'Vorlage per Post im RP' },
  _codeLabels: { A: 'Unterschrift Azubi fehlt', B: 'Unterschrift Ausbilder fehlt', C: 'Berufsschul-/ÜBA-Themen fehlen', D: 'Wetteraufzeichnungen fehlen', E: 'Inhaltlich lückenhaft', F: 'Berichte fehlen komplett', G: 'Datum/KW falsch', H: 'Fehltage', I: 'Sonstiges (Hinweis)' },

  // Gruppen (Fachrichtung + AJ) und Namensliste je Klasse für die Schul-Mails
  _gruppenUndListe(t) {
    // Fachrichtung + Ausbildungsjahr zum Termindatum – aus Klassen UND aus
    // einzeln zugeordneten Azubis (Kampagnen-Termine, LFK-Gäste)
    const list = App.terminGruppen(t.termin.id, t.termin.geplant_datum);
    const gruppen = list.length
      ? list.map(g => `  - ${g.fr} ${g.aj != null ? g.aj + '. AJ' : ''}${g.jgBez ? ` (Abschluss ${g.jgBez})` : ''}${g.count ? ': ' + g.count + ' Auszubildende' : ''}`).join('\n')
      : `  - ${t.schuelerList.length} Auszubildende (Einzelzuordnung)`;
    const gruppenKurz = list.length ? list.map(g => `${g.fr}${g.aj != null ? ' ' + g.aj + '. AJ' : ''}`).join(', ') : t.ctx.klassen;
    // Namensliste, gruppiert nach (tatsächlicher) Klasse
    const byKl = {};
    t.schuelerList.forEach(s => {
      const k = t.klassen.find(x => x.id === s.klasse_id) || App.query('SELECT k.klassenbezeichnung FROM klassen k WHERE k.id=?', [s.klasse_id])[0];
      const key = k ? k.klassenbezeichnung : 'ohne Klasse';
      (byKl[key] = byKl[key] || []).push(`${s.nachname}, ${s.vorname}`);
    });
    const azubiListe = Object.keys(byKl).sort().map(kl => `${kl}:\n  - ${byKl[kl].sort().join('\n  - ')}`).join('\n');
    return { gruppen, gruppenKurz, azubiListe };
  },

  // Ergebnisblock für die Schule (Logik-Audit Paket 6, Datenminimierung):
  // Standard sind Zahlen je Ergebnis; Namen stehen nur bei den Abwesenden
  // (die Nachholung findet an der Schule statt). Mit `mitNamen` wie früher
  // die volle Namensliste je Ergebnisart.
  _ergebnisseFuerSchule(terminId, schuelerList, mitNamen) {
    const results = {};
    const abwesend = [];
    schuelerList.forEach(s => {
      const ke = App.query('SELECT ergebnis, anwesend FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, s.id])[0];
      const e = ke?.ergebnis || (ke && ke.anwesend === 0 ? 'abwesend' : 'nicht kontrolliert');
      if (e === 'abwesend') abwesend.push(`${s.nachname}, ${s.vorname}`);
      (results[e] = results[e] || []).push(`${s.nachname}, ${s.vorname}`);
    });
    const lbl = e => e === 'abwesend' ? 'Am Kontrolltag nicht anwesend (Nachholung)' : (this._eLbl[e] || e);
    if (mitNamen) return Object.entries(results).map(([e, names]) => `\n${lbl(e)} (${names.length}):\n  - ${names.join('\n  - ')}\n`).join('');
    const zeilen = Object.entries(results).map(([e, names]) => `  - ${lbl(e)}: ${names.length}`).join('\n');
    return zeilen + (abwesend.length ? `\n\nNicht anwesend – bitte beim nächsten Schultag auf die Nachholung hinweisen:\n  - ${abwesend.sort().join('\n  - ')}` : '') + '\n';
  },

  // ── A) E-Mail an Schule (Terminanfrage / Ergebnis-Mitteilung) ──
  emailSchule(terminId) {
    const t = this._ctxTermin(terminId);
    if (!t) return App.toast('Termin nicht gefunden', 'error');
    const schule = t.schuleObj;
    if (!schule) {
      return App.toast(t.termin.typ === 'einsendung'
        ? 'Diesem Termin ist keine Schule zugeordnet (Ort im Termin-Dialog wählbar)'
        : 'Keine Schule zugeordnet – Ort im Termin-Dialog wählen', 'warning');
    }
    const isDone = t.termin.status === 'durchgefuehrt';
    const { gruppen, gruppenKurz, azubiListe } = this._gruppenUndListe(t);
    const ctx = { ...t.ctx, gruppen, gruppen_kurz: gruppenKurz, azubi_liste: azubiListe };
    if (isDone) ctx.ergebnisse = this._ergebnisseFuerSchule(terminId, t.schuelerList, App.schuleErgebnisMitNamen());
    const { betreff, body } = this._mailVorlage(isDone ? 'schule_ergebnis' : 'schule_anfrage', ctx);
    const to = (schule.email || '').trim();
    const cc = (schule.email_cc || '').trim();
    const emailType = isDone ? 'Ergebnis-Mitteilung' : 'Terminanfrage';
    window._pendingEmail = { to, subject: betreff, body, cc, terminId, isDone };
    // Statuskette: schon angefragt? (zwei Kollegen fragten sonst doppelt an)
    const kette = App.terminKette(t.termin);
    const anfrageHinweis = !isDone && t.termin.angefragt_am
      ? `<div style="padding:6px 10px;background:var(--clr-amber-light);border-radius:var(--radius);margin-bottom:8px;font-size:12px">⚠︎ Dieser Termin wurde bereits ${esc(kette.label)} – bitte nicht doppelt anfragen (ggf. Erinnerung/Änderung).</div>`
      : '';

    if (!to) {
      App.openModal(`✉︎ ${emailType} an Schule`, `
        <div style="padding:8px 12px;background:var(--clr-amber-light);border-radius:var(--radius);margin-bottom:12px;font-size:13px">
          ⚠︎ Keine E-Mail-Adresse für "${esc(schule.name)}" hinterlegt. Sie können sie hier eintragen – sie wird in den Stammdaten gespeichert.
        </div>
        <div class="form-group"><label>E-Mail-Adresse(n)</label><input class="form-control" id="mSchEmail2" placeholder="email@schule.de"></div>
        <div style="margin-top:8px;padding:8px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;max-height:200px;overflow-y:auto"><pre style="white-space:pre-wrap;font-family:inherit">${esc(body)}</pre></div>
      `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
          <button class="btn btn-secondary" onclick="navigator.clipboard.writeText('An: '+document.getElementById('mSchEmail2').value+'\\nBetreff: '+window._pendingEmail.subject+'\\n\\n'+window._pendingEmail.body);App.toast('In Zwischenablage kopiert','success')">▤ Kopieren</button>
          <button class="btn btn-primary" onclick="Workflows._schulEmailMerkenUndOeffnen(${schule.id})">✉︎ E-Mail öffnen</button>`);
      return;
    }
    App.openModal(`✉︎ ${emailType} an ${esc(schule.name)}`, `
      ${anfrageHinweis}
      <div style="font-size:13px">
        <div><strong>An:</strong> ${esc(to)}</div>
        ${cc ? `<div><strong>CC:</strong> ${esc(cc)}</div>` : ''}
        <div><strong>Betreff:</strong> ${esc(betreff)}</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">${isDone ? 'Ergebnis-Mitteilung nach Kontrolle' : 'Terminanfrage – bitte Datum bestätigen lassen'} · Text anpassbar unter Einstellungen → Vorlagen</div>
        <hr style="margin:8px 0;border-color:var(--clr-sand)">
        <pre style="white-space:pre-wrap;font-family:inherit;font-size:12px;max-height:300px;overflow-y:auto">${esc(body)}</pre>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-secondary" onclick="navigator.clipboard.writeText('An: '+window._pendingEmail.to+'\\nBetreff: '+window._pendingEmail.subject+'\\n\\n'+window._pendingEmail.body);App.toast('In Zwischenablage kopiert','success')">▤ Kopieren</button>
        <button class="btn btn-primary" onclick="Workflows._schulMailOeffnen()">✉︎ In Outlook öffnen</button>`);
  },
  // Schul-Mail öffnen und den Schritt in der Statuskette vermerken
  // (Terminanfrage → angefragt, Ergebnis-Mitteilung → nachbereitet)
  _schulMailOeffnen(adresse) {
    const p = window._pendingEmail || {};
    this.openMailto(adresse || p.to, p.subject, p.body, p.cc);
    if (p.terminId) {
      if (p.isDone) { App.versandMerken(p.terminId, 'schule', '', { weg: 'link' }); App.nachbereitungPruefen(p.terminId); }
      else App.terminSchritt(p.terminId, 'angefragt');
      try { if (App.currentView === 'planung') Views.planung(); else if (App.currentView === 'termin' && typeof TerminSeite !== 'undefined') TerminSeite.render(); } catch(e) {}
    }
    App.closeModal();
  },
  _schulEmailMerkenUndOeffnen(schuleId) {
    const adr = (document.getElementById('mSchEmail2')?.value || '').trim();
    if (!adr) return App.toast('Bitte E-Mail-Adresse eingeben', 'warning');
    // In den Stammdaten merken – sonst beim nächsten Mal wieder Handarbeit
    App.run('UPDATE berufsschulen SET email=? WHERE id=? AND (email IS NULL OR email=\'\')', [adr, schuleId]);
    this._schulMailOeffnen(adr);
  },

  // ── Betriebs-Gruppierung eines Termins ──
  // Betriebe eines Termins mit ihren Azubis. Azubis FREMDER Ämter werden
  // ausgenommen (fremde) – ihre Betriebe schreibt das zuständige Amt an.
  _betriebeDesTermins(terminId, mitErgebnis) {
    const alle = App.getTerminSchueler(terminId);
    const fremde = alle.filter(s => App.istFremdesAmt(s));
    const tDatum = App.scalar('SELECT geplant_datum FROM kontrolltermine WHERE id=?', [terminId]) || undefined;
    const schueler = alle.filter(s => !App.istFremdesAmt(s)).map(s => {
      const b = s.betrieb_id ? App.query('SELECT * FROM betriebe WHERE id=?', [s.betrieb_id])[0] : null;
      const ke = mitErgebnis ? App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, s.id])[0] : null;
      const maengel = mitErgebnis ? App.query('SELECT * FROM kw_status WHERE schueler_id=? AND maengel_codes != "" ORDER BY ausbildungsjahr, kalenderwoche', [s.id]) : [];
      return { ...s, b, ke, maengel, lehrjahr: this._ljZahl(s, tDatum),
        b_name: b?.name || s.ausbildungsstaette || '', b_vorname: b?.vorname || '', b_zusatz: b?.zusatzbezeichnung || '',
        b_firma: b?.zusatzbezeichnung || b?.firma || '', b_ap: b?.ansprechpartner || '',
        b_strasse: b?.strasse || '', b_plz: b?.plz || '', b_ort: b?.ort || '', b_email: b?.email || '', b_tel: b?.telefon || '' };
    });
    const grouped = {};
    schueler.forEach(s => {
      const key = s.betrieb_id || s.ausbildungsstaette || '?';
      if (!grouped[key]) grouped[key] = { key, betrieb: s, betriebId: s.betrieb_id || null, name: s.b_name, email: App.betriebEmailText(s.betrieb_id || null, s.b_email), ap: this._ansprechperson(s), azubis: [] };
      grouped[key].azubis.push(s);
    });
    return { schueler, betriebe: Object.values(grouped), fremde };
  },
  // Ansprechperson eines Betriebs mit vollem Namen. IBYKUS liefert den Inhaber
  // als Nachname (betriebe.name) und Vorname, die Firma als Zusatzbezeichnung;
  // der Import schrieb den Vornamen zusätzlich als ansprechpartner – allein
  // „Daniel“ stand dann über der Firma und in der Anrede.
  _ansprechperson(b) {
    const ap = String((b && b.b_ap) || '').trim(), vn = String((b && b.b_vorname) || '').trim(), nn = String((b && b.b_name) || '').trim();
    const voll = [vn, nn].filter(Boolean).join(' ');
    if (!ap) return vn ? voll : '';
    if (vn && ap === vn) return voll;
    return ap;
  },
  // Anschrift nach DIN 5008: Firma, Person (voller Name), Straße, PLZ Ort –
  // ohne doppelte Zeilen; ohne Firma steht die Person (bzw. der Name) oben
  _betriebAnschrift(b, fallbackName) {
    const firma = String(b.b_firma || '').trim();
    const nn = String(b.b_name || fallbackName || '').trim();
    const person = this._ansprechperson(b);
    const zeilen = [];
    if (firma) { zeilen.push(firma); if (person) zeilen.push(person); }
    else if (person && nn && person.endsWith(nn)) zeilen.push(person);
    else { if (nn) zeilen.push(nn); if (person) zeilen.push(person); }
    zeilen.push(String(b.b_strasse || '').trim(), `${b.b_plz || ''} ${b.b_ort || ''}`.trim());
    const gesehen = new Set();
    return zeilen.filter(z => { const k = z.toLowerCase(); if (!z || gesehen.has(k)) return false; gesehen.add(k); return true; }).slice(0, 6);
  },
  // Passende Vorlage je Betrieb: vor der Kontrolle Ankündigung; danach
  // Mängelmitteilung, Nachhol-Aufforderung (kein Azubi des Betriebs wurde
  // kontrolliert – abwesend) oder Bestätigung ohne Beanstandung. Abwesende
  // galten früher als „ohne Beanstandung".
  _betriebVorlageTyp(g, isDone) {
    if (!isDone) return 'betrieb_ankuendigung';
    const bewertet = (g.azubis || []).filter(a => a.ke?.ergebnis);
    if (bewertet.some(a => a.ke.ergebnis !== 'in_ordnung')) return 'betrieb_maengel';
    // Kein Azubi des Betriebs bewertet: Nachhol-Aufforderung (abwesend) – oder,
    // wenn alle Offenen ihr Heft digital nachreichen, die Bitte um die PDF
    if (!bewertet.length) return this._alleDigitalOffen(g.azubis) ? 'digital_nachreichen' : 'nachholung';
    return 'betrieb_ok';
  },
  _digitalOffen(a) { return !!(a && a.ke && !a.ke.ergebnis && a.ke.heft_form === 'digital_offen'); },
  _alleDigitalOffen(azubis) {
    const offen = (azubis || []).filter(a => !(a.ke && a.ke.ergebnis));
    return offen.length > 0 && offen.every(a => this._digitalOffen(a));
  },
  // Frist in Nachhol-Schreiben: bei „digital nachreichen“ die Frist der offenen
  // Wiedervorlage (aus dem Abschluss), sonst die Standardfrist der Art
  _nachreichFrist(typ, azubis, terminId) {
    if (typ !== 'digital_nachreichen' && typ !== 'azubi_digital_nachreichen') return formatDate(terminId ? App.nachholung(terminId).datum : App.wvFrist('nachholung_abwesend'));
    const ids = (azubis || []).map(a => a.ke && a.ke.id).filter(Boolean);
    const fristen = ids.map(id => App.scalar("SELECT frist_datum FROM wiedervorlagen WHERE kontrollergebnis_id=? AND art='digital_nachreichen' AND status IN ('offen','ueberfaellig') AND frist_datum != '' ORDER BY id DESC LIMIT 1", [id])).filter(Boolean).sort();
    return formatDate(fristen[0] || App.wvFrist('digital_nachreichen'));
  },
  // Platzhalter der Nachhol-Schreiben: {frist} und {nachreich_satz} aus der
  // Nachholung des Termins (Datum, Form, Ort – App.nachholung). wer = 'betrieb' | 'azubi'
  _nachholCtx(terminId, typ, azubis, wer) {
    const o = { frist: this._nachreichFrist(typ, azubis, terminId) };
    if (terminId && typ !== 'digital_nachreichen' && typ !== 'azubi_digital_nachreichen') o.nachreich_satz = App.nachreichSatz(App.nachholung(terminId), wer);
    return o;
  },
  // Vorlage für eine E-MAIL: wie App.renderVorlage, der Schlussblock weicht der
  // E-Mail-Signatur des Prüfers, wenn eine hinterlegt ist (App.mitSignatur).
  // Briefe (_briefInhalt) nehmen weiter App.renderVorlage.
  _mailVorlage(typ, ctx) {
    const r = App.renderVorlage(typ, ctx);
    if (ctx && ctx.ohne_bogen) r.body = String(r.body || '').replace(/\n*Den Durchsichtsbogen der letzten Kontrolle fügen wir als Anlage bei\.(?=\n)/, '').replace(/\n+Anlage: Durchsichtsbogen[^\n]*/, '');
    // ein leerer Satz-Platzhalter ({lehrjahr_satz}) hinterlässt keine Lücke
    return { betreff: r.betreff, body: App.mitSignatur(String(r.body || '').replace(/\n{3,}/g, '\n\n'), ctx && ctx.pruefer) };
  },
  _betriebVorlageLabel: { betrieb_ankuendigung: 'Ankündigung', betrieb_maengel: 'Mängelmitteilung', betrieb_ok: 'ohne Beanstandung', nachholung: 'Nachhol-Aufforderung (abwesend)', digital_nachreichen: 'Berichtsheft digital nachreichen' },
  _azubiVorlageLabel: { azubi_ankuendigung: 'Ankündigung', azubi_maengel: 'Ergebnis mit Nacharbeit', azubi_ok: 'ohne Beanstandung', azubi_nachholung: 'Nachhol-Aufforderung (abwesend)', azubi_digital_nachreichen: 'Berichtsheft digital nachreichen' },
  // ── Vorlage von Hand wählen (E-Mail-Arbeitsliste) ──────────────────────
  // Vorrang: Wahl in der Zeile → Wahl „für alle“ → automatisch nach Ergebnis.
  // Wählbar sind die Vorlagen, die mit den Angaben der Arbeitsliste gefüllt
  // werden können (BETRIEB_VORLAGEN bzw. deren Azubi-Fassungen).
  BETRIEB_VORLAGEN: ['betrieb_ankuendigung', 'betrieb_maengel', 'betrieb_ok', 'nachholung', 'digital_nachreichen'],
  _betriebVorlageFuer(idx) {
    const d = this._individualData; const g = d && d.betriebe[idx]; if (!g) return '';
    const hand = (d.vorlage && d.vorlage[idx]) || d.vorlageAlle || '';
    return this.BETRIEB_VORLAGEN.includes(hand) ? hand : this._betriebVorlageTyp(g, d.isDone);
  },
  _azubiVorlageFuer(idx, ai) {
    const d = this._individualData; const g = d && d.betriebe[idx]; const a = g && g.azubis[ai]; if (!a) return '';
    const hand = d.vorlageAzubi && d.vorlageAzubi[idx + '_' + ai];
    if (hand && this._azubiVorlageLabel[hand]) return hand;
    if (this.BETRIEB_VORLAGEN.includes(d.vorlageAlle)) return this.AZUBI_VORLAGE[d.vorlageAlle];
    return this.AZUBI_VORLAGE[this._betriebVorlageTyp({ azubis: [a] }, d.isDone)];
  },
  // Auswahl einer Zeile: leerer Wert = Standard (für alle gewählt oder automatisch)
  _vorlageWahlHtml(labels, typen, gewaehlt, standard, onchange, aria) {
    return `<select class="mail-vorlage${gewaehlt ? ' von-hand' : ''}" aria-label="${esc(aria)}" title="Vorlage dieser E-Mail – „Standard“ folgt der Wahl für alle bzw. dem Ergebnis" onchange="${onchange}">
      <option value=""${gewaehlt ? '' : ' selected'}>Standard: ${esc(labels[standard] || standard)}</option>
      ${typen.map(t => `<option value="${t}"${gewaehlt === t ? ' selected' : ''}>${esc(labels[t])}</option>`).join('')}
    </select>`;
  },
  // Ein schon erzeugter Entwurf passt nach dem Wechsel nicht mehr zum Text
  _vorlageVeraltet(st) { if (st) st.veraltet = true; },
  betriebVorlageSetzen(idx, typ) {
    const d = this._individualData; if (!d || !d.betriebe[idx]) return;
    const vorher = this._betriebVorlageFuer(idx);
    if (this.BETRIEB_VORLAGEN.includes(typ)) d.vorlage[idx] = typ; else delete d.vorlage[idx];
    if (this._betriebVorlageFuer(idx) !== vorher) this._vorlageVeraltet(d.status[idx]);
    this._betriebMailZeileAuffrischen(idx);
  },
  azubiVorlageSetzen(idx, ai, typ) {
    const d = this._individualData; if (!d || !d.betriebe[idx] || !d.betriebe[idx].azubis[ai]) return;
    const key = idx + '_' + ai, vorher = this._azubiVorlageFuer(idx, ai);
    if (this._azubiVorlageLabel[typ]) d.vorlageAzubi[key] = typ; else delete d.vorlageAzubi[key];
    if (this._azubiVorlageFuer(idx, ai) !== vorher) this._vorlageVeraltet(d.statusAzubi[key]);
    this._betriebMailZeileAuffrischen(idx);
  },
  betriebVorlageAlle(typ) {
    const d = this._individualData; if (!d) return;
    const vorB = d.betriebe.map((g, idx) => this._betriebVorlageFuer(idx));
    const vorA = {}; d.betriebe.forEach((g, idx) => g.azubis.forEach((a, ai) => { vorA[idx + '_' + ai] = this._azubiVorlageFuer(idx, ai); }));
    d.vorlageAlle = this.BETRIEB_VORLAGEN.includes(typ) ? typ : '';
    d.betriebe.forEach((g, idx) => {
      if (this._betriebVorlageFuer(idx) !== vorB[idx]) this._vorlageVeraltet(d.status[idx]);
      g.azubis.forEach((a, ai) => { const k = idx + '_' + ai; if (this._azubiVorlageFuer(idx, ai) !== vorA[k]) this._vorlageVeraltet(d.statusAzubi[k]); });
    });
    this._mailArtenAuffrischen();
    const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = this._betriebMailListeHtml();
    const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
  },
  // Vorlage zu einer Wiedervorlage: überfällig → Erinnerung; Nachholung
  // (am Kontrolltag abwesend) → Nachhol-Aufforderung, sonst Mängelmitteilung
  _wvVorlageTyp(w, ueberfaellig) {
    const art = String(w?.art || '');
    // Beratungsgespräch (§ 76 BBiG): Einladung statt Mahnung – auch überfällig
    if (art === 'beratung_betrieb') return 'beratung_betrieb';
    // Erledigt: Bestätigung mit dem aktuellen Bogen – keine Mahnung mehr
    if (w && w.status === 'erledigt') return 'wv_erledigt';
    if (ueberfaellig) return 'wv_erinnerung';
    if (art === 'digital_nachreichen') return 'digital_nachreichen';
    // „war nicht anwesend“ nur, wenn es wirklich kein Ergebnis gibt: Auch Mängel
    // „bis zur nächsten Durchsicht“ tragen eine Nachholungs-Art – diese Betriebe
    // bekamen die Nachhol-Aufforderung, obwohl das Heft durchgesehen war
    if (art === 'nachholung_abwesend' || art === 'nachholung') return 'nachholung';
    if (art !== 'nachholung_naechste_durchsicht' || !w.kontrollergebnis_id) return 'wv_mahnung';
    return App.scalar('SELECT ergebnis FROM kontrollergebnisse WHERE id=?', [w.kontrollergebnis_id]) ? 'wv_mahnung' : 'nachholung';
  },
  // Versandnachweis an der Wiedervorlage: Datum/Art des Anschreibens,
  // Mahnstufe (1 = Mitteilung, danach je Erinnerung +1) und Notiz
  versandVermerken(wvId, art, typ, zusatz) {
    if (!wvId) return;
    // Bestätigung nach dem Erledigen: nur eine Notiz im Verlauf – Versanddatum
    // und Mahnstufe gehören zu den Aufforderungen davor
    if (typ === 'wv_erledigt') {
      App.run("INSERT INTO wiedervorlage_notizen (wiedervorlage_id, notiz, erstellt_von) VALUES (?,?,?)",
        [wvId, `Bestätigung nach Erledigung per ${art === 'email' ? 'E-Mail' : (art || 'Brief')} an den Betrieb${zusatz ? ', ' + zusatz : ''}`, (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || App.currentUser || '']);
      return;
    }
    const erinnerung = typ === 'wv_erinnerung';
    // Absolut schreiben statt „+1“: eine geloggte Op kann doppelt eingespielt
    // werden (Nachladen, Absturzpuffer) – relativ hieße Mahnstufe +2
    const stufeAlt = App.scalar('SELECT COALESCE(mahnstufe,0) FROM wiedervorlagen WHERE id=?', [wvId]) || 0;
    const stufeNeu = erinnerung ? stufeAlt + 1 : Math.max(stufeAlt, 1);
    App.run(`UPDATE wiedervorlagen SET versand_datum=?, versand_art=?, mahnstufe=${stufeNeu}, geaendert_am=datetime('now','localtime') WHERE id=?`,
      [todayStr(), art || 'email', wvId]);
    const was = erinnerung ? 'Erinnerung' : typ === 'nachholung' ? 'Nachhol-Aufforderung' : typ === 'digital_nachreichen' ? 'Bitte um digitale Vorlage' : typ === 'beratung_betrieb' ? 'Einladung zum Beratungsgespräch (§ 76 BBiG)' : 'Mängelmitteilung';
    App.run("INSERT INTO wiedervorlage_notizen (wiedervorlage_id, notiz, erstellt_von) VALUES (?,?,?)",
      [wvId, `${was} per ${art === 'email' ? 'E-Mail' : (art || 'Brief')} versendet${zusatz ? ', ' + zusatz : ''}`, (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || App.currentUser || '']);
  },
  // Azubi-Block für Anschreiben: je Azubi das Ergebnis, dann WAS nachzuholen
  // ist – je Mängel-Code eine Zeile mit den betroffenen Wochen (derselbe
  // Wortlaut wie die automatische Bemerkung und der Bogen) und die fehlenden
  // Pflichtteile. Vorher stand je Woche eine Zeile mit allen Codes; bei
  // zwölf Wochen sprengte das die mailto-Grenze und war für den Betrieb
  // schwer zu lesen.
  // ── Gliederung der Azubis in der Betriebs-E-Mail (Auswahl vor dem Export) ──
  // 'keine' = alle zusammen, alphabetisch (wie bisher) · 'klasse' · 'fachrichtung'.
  // Gilt für Text- und HTML-Fassung, die Checkliste und die Reihenfolge der Bögen.
  MAIL_GLIEDERUNGEN: [['keine', 'alle zusammen (alphabetisch)'], ['klasse', 'getrennt nach Klasse'], ['fachrichtung', 'getrennt nach Fachrichtung']],
  _gliederungArt(art) {
    return this.MAIL_GLIEDERUNGEN.some(x => x[0] === art) ? art : 'keine';
  },
  // Klasse = Klasse an der Berufsschule (schueler.schulklasse); ist keine
  // eingetragen, die Klasse aus den Stammdaten. Fachrichtung aus den Stammdaten.
  _gliederWert(a, art) {
    const d = this._individualData;
    const cache = d ? (d._gliederCache || (d._gliederCache = {})) : {};
    const k = art + '_' + a.id;
    if (k in cache) return cache[k];
    let w = '';
    if (art === 'klasse') {
      w = App.schulklasseNormal ? App.schulklasseNormal(a.schulklasse) : String(a.schulklasse || '').trim();
      if (!w && a.klasse_id) w = App.scalar('SELECT klassenbezeichnung FROM klassen WHERE id=?', [a.klasse_id]) || '';
    } else if (art === 'fachrichtung') {
      if (a.fachrichtung_id) w = App.scalar('SELECT bezeichnung FROM fachrichtungen WHERE id=?', [a.fachrichtung_id]) || '';
    }
    return (cache[k] = String(w || '').trim());
  },
  // → [{ label, azubis }] in Ausgabe-Reihenfolge. Ohne Gliederung – oder wenn
  // alle Azubis des Betriebs in derselben Klasse/Fachrichtung sind – genau
  // eine Gruppe ohne Überschrift (dann sieht die E-Mail aus wie bisher).
  // Innerhalb der Gruppe bleibt die Reihenfolge der Liste (alphabetisch).
  _gliedern(azubis, art) {
    art = this._gliederungArt(art);
    const alle = [{ label: '', azubis: (azubis || []).slice() }];
    if (art === 'keine') return alle;
    const m = new Map();
    (azubis || []).forEach(a => { const w = this._gliederWert(a, art); if (!m.has(w)) m.set(w, []); m.get(w).push(a); });
    if (m.size < 2) return alle;
    const ohne = art === 'klasse' ? 'Ohne Klasse' : 'Ohne Fachrichtung';
    const praefix = art === 'klasse' ? 'Klasse ' : 'Fachrichtung ';
    return [...m.keys()].sort((x, y) => (!x) - (!y) || x.localeCompare(y, 'de', { numeric: true, sensitivity: 'base' }))
      .map(w => ({ label: !w ? ohne : (new RegExp('^' + praefix.trim(), 'i').test(w) ? w : praefix + w), azubis: m.get(w) }));
  },
  // Azubis des Betriebs in der Reihenfolge der gewählten Gliederung
  _gegliedert(azubis, art) {
    return this._gliedern(azubis, art).reduce((l, g) => l.concat(g.azubis), []);
  },
  _azubiBlock(azubis, mitErgebnis, gliederung) {
    const gruppen = this._gliedern(azubis, gliederung);
    if (gruppen.length > 1) return gruppen.map(g => `${g.label} (${g.azubis.length}):\n` + this._azubiBlock(g.azubis, mitErgebnis)).join('\n\n');
    return azubis.map(a => {
      let line = '  - ' + this._nameLj(a);
      if (mitErgebnis && a.ke?.ergebnis) line += ': ' + (this._eLbl[a.ke.ergebnis] || a.ke.ergebnis);
      else if (mitErgebnis && this._digitalOffen(a)) line += ': Berichtsheft lag nicht vor – wird digital nachgereicht';
      else if (mitErgebnis && a.ke && a.ke.anwesend === 0) line += ': am Kontrolltag nicht anwesend – ' + this._nachholZeile(a.ke);
      if (mitErgebnis) this._nachzuholen(a).forEach(z => { line += '\n    → ' + z; });
      // Eigene Bemerkung des Prüfers (ohne die automatischen Code-Zeilen, die
      // oben schon stehen, und ohne interne Vermerke) – auch bei „In Ordnung“
      if (mitErgebnis) this._bemerkungFuerBetrieb(a.ke).forEach((z, i) => { line += '\n    ' + (i === 0 ? 'Bemerkung: ' : '           ') + z; });
      return line;
    }).join('\n');
  },
  // Zeile für einen abwesenden Azubi: Datum, Form und Ort der Nachholung seines Termins
  _nachholZeile(ke) {
    return ke && ke.kontrolltermin_id ? App.nachholZeile(App.nachholung(ke.kontrolltermin_id)) : 'Berichtsheft bitte nachreichen';
  },
  // Stand eines Azubis nach der Kontrolle – EINE Quelle für die Brief-Übersicht
  // und die Tabellen der HTML-E-Mail: { name, art: ok|maengel|offen, status,
  // detail, ergebnis, frist, fehltage, nachzuholen[], bemerkung[] }
  _azubiStand(a) {
    const ke = a.ke || null;
    const name = `${a.nachname}, ${a.vorname}`;
    const lehrjahr = this._ljText(a);
    const fehltage = (() => { if (!ke) return '0'; try { return String(App.fehltageGesamtKE ? App.fehltageGesamtKE(ke).gesamt : (ke.fehltage_gesamt || 0)); } catch(e) { return String(ke.fehltage_gesamt || 0); } })();
    if (!ke) return { name, lehrjahr, art: 'offen', status: 'Offen', detail: 'nicht bewertet', ergebnis: 'nicht bewertet', frist: '–', fehltage, nachzuholen: [], bemerkung: [] };
    // Nur eine OFFENE Wiedervorlage hat noch eine Frist; ist sie erledigt, steht
    // „erledigt“ da (vorher blieb das alte Datum unter „Nachweis bis“ stehen)
    const wvLetzte = App.query("SELECT art, frist_datum, status, erledigt_datum FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 1", [ke.id])[0];
    const wvErledigt = !!(wvLetzte && wvLetzte.status === 'erledigt');
    const wv = wvErledigt ? null : wvLetzte;
    const erledigtText = wvErledigt ? 'erledigt' + (wvLetzte.erledigt_datum ? ' ' + formatDate(wvLetzte.erledigt_datum) : '') : '';
    const digital = this._digitalOffen(a), abwesend = !ke.ergebnis && ke.anwesend === 0;
    const ergebnis = ke.ergebnis ? (this._eLbl[ke.ergebnis] || ke.ergebnis) : digital ? 'wird digital nachgereicht' : (abwesend ? 'nicht anwesend – Berichtsheft nachreichen' : 'nicht bewertet');
    let frist = '–';
    // Abwesend: das Datum der Nachholung des Termins (auch wenn die Wiedervorlage noch die alte Frist trägt)
    if (wvErledigt && ke.ergebnis !== 'in_ordnung') frist = erledigtText;
    else if (abwesend && !digital && ke.kontrolltermin_id) frist = this._nachreichFrist('nachholung', [a], ke.kontrolltermin_id);
    else if (wv && wv.frist_datum) frist = formatDate(wv.frist_datum);
    // ohne Datum: „nächste Durchsicht“ bzw. „ohne Termin“ (der Termin ist freiwillig)
    else if (ke.ergebnis && ke.ergebnis !== 'in_ordnung') frist = wv ? App.wvFristText(wv) : 'nächste Durchsicht';
    else if (digital) frist = this._nachreichFrist('digital_nachreichen', [a]);
    else if (abwesend) frist = formatDate(App.wvFrist('nachholung_abwesend'));
    const art = ke.ergebnis === 'in_ordnung' ? 'ok' : ke.ergebnis ? 'maengel' : 'offen';
    const nachzuholen = this._nachzuholen(a);
    if (digital) nachzuholen.unshift('Berichtsheft digital (als PDF) zur Durchsicht senden.');
    else if (abwesend && !wvErledigt) nachzuholen.unshift(this._nachholZeile(ke) + ' – am Kontrolltag nicht anwesend.');
    return { name, lehrjahr, art, status: art === 'ok' ? 'In Ordnung' : art === 'maengel' ? 'Mängel' : 'Offen',
      detail: art === 'ok' ? '' : ergebnis, ergebnis, frist, fehltage, nachzuholen, bemerkung: this._bemerkungFuerBetrieb(ke) };
  },
  // ── HTML-Fassung der E-Mails (Outlook zeigt sie, die Textfassung bleibt) ──
  // Nur Inline-Stile und Tabellen (Outlook nutzt die Word-Engine: kein CSS-Grid,
  // kein border-radius); Zeilenumbrüche in Zellen mit mso-data-placement, damit
  // eine in Excel eingefügte Tabelle je Zelle EINE Zelle bleibt.
  MAIL_FARBEN: { text: '#2A2623', leise: '#56524E', linie: '#E4E1DE', zebra: '#F7F6F5', kopf: '#2A2623', gelb: '#FFFC00',
    ok: '#3F6B0A', okHell: '#EFF5E4', maengel: '#C6332E', maengelHell: '#FBEDEC', offen: '#A94E00', offenHell: '#FBF1E5' },
  MAIL_MARKE: '\u0001TABELLE\u0001',
  _h(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); },
  _zellUmbruch(zeilen) { return zeilen.map(z => this._h(z)).join('<br style="mso-data-placement:same-cell">'); },
  _mailTabelle(kopf, zeilen) {
    const F = this.MAIL_FARBEN;
    const th = kopf.map(k => `<th align="left" bgcolor="${F.kopf}" style="background-color:${F.kopf};color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;text-align:left;padding:7px 10px;border:1px solid ${F.kopf}${k.breite ? ';width:' + k.breite : ''}">${this._h(k.titel)}</th>`).join('');
    const tr = zeilen.map((z, i) => {
      const bg = i % 2 ? F.zebra : '#ffffff';
      return '<tr>' + z.map(c => `<td valign="top" bgcolor="${bg}" style="background-color:${bg};font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;color:${F.text};vertical-align:top;padding:7px 10px;border:1px solid ${F.linie}${c.nowrap ? ';white-space:nowrap' : ''}">${c.html}</td>`).join('') + '</tr>';
    }).join('');
    return `<table role="table" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;margin:4px 0 14px 0;mso-table-lspace:0;mso-table-rspace:0"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
  },
  _mailUeberschrift(text) {
    const F = this.MAIL_FARBEN;
    return `<p style="margin:20px 0 6px 0;padding:0 0 4px 0;border-bottom:2px solid ${F.gelb};font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:${F.text}">${this._h(text)}</p>`;
  },
  _statusZelle(st) {
    const F = this.MAIL_FARBEN;
    const farbe = F[st.art], hell = F[st.art + 'Hell'];
    const marke = `<span style="display:inline-block;background-color:${hell};color:${farbe};font-weight:bold;padding:1px 6px;border:1px solid ${farbe}">${st.art === 'ok' ? '&#10003; ' : ''}${this._h(st.status)}</span>`;
    return marke + (st.detail ? '<br style="mso-data-placement:same-cell"><span style="color:' + F.leise + '">' + this._h(st.detail) + '</span>' : '');
  },
  // Tabellen für den Betrieb: Übersicht je Azubi und – zum Herauskopieren in
  // eine eigene Liste – je offenem Punkt eine Zeile „Wer · Was · bis · erledigt am“
  // Zwischenüberschrift einer Klasse/Fachrichtung über ihrer Tabelle
  _mailGruppenkopf(label, anzahl) {
    const F = this.MAIL_FARBEN;
    return `<p style="margin:12px 0 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;color:${F.text}">${this._h(label)} <span style="font-weight:normal;color:${F.leise}">· ${anzahl} ${anzahl === 1 ? 'Auszubildende/r' : 'Auszubildende'}</span></p>`;
  },
  _betriebTabellenHtml(azubis, isDone, gliederung) {
    const F = this.MAIL_FARBEN;
    // Gliederung nach Klasse/Fachrichtung: je Gruppe eine eigene Tabelle mit
    // Zwischenüberschrift; ohne (oder bei nur einer Gruppe) eine Tabelle wie bisher
    const gruppen = this._gliedern(azubis, gliederung);
    const gk = (g, n) => gruppen.length > 1 ? this._mailGruppenkopf(g.label, n) : '';
    if (!isDone) {
      let nr = 0;
      return gruppen.map(g => gk(g, g.azubis.length) + this._mailTabelle([{ titel: 'Nr.', breite: '40px' }, { titel: 'Auszubildende/r' }, { titel: 'Lehrjahr' }],
        g.azubis.map(a => [{ html: String(++nr) }, { html: '<strong>' + this._h(a.nachname + ', ' + a.vorname) + '</strong>' }, { html: this._h(this._ljText(a) || '–'), nowrap: true }]))).join('');
    }
    const standVon = new Map(azubis.map(a => [a, this._azubiStand(a)]));
    const staende = azubis.map(a => standVon.get(a));
    const gs = gruppen.map(g => ({ g, staende: g.azubis.map(a => standVon.get(a)) }));
    const mitBem = staende.some(s => s.bemerkung.length);
    const kopf = [{ titel: 'Auszubildende/r' }, { titel: 'Lehrjahr' }, { titel: 'Ergebnis' }, { titel: 'Nachweis bis' }, { titel: 'Fehltage' }].concat(mitBem ? [{ titel: 'Bemerkung' }] : []);
    const n = { ok: 0, maengel: 0, offen: 0 }; staende.forEach(s => n[s.art]++);
    const zahl = [n.ok ? `${n.ok} in Ordnung` : '', n.maengel ? `${n.maengel} mit Mängeln` : '', n.offen ? `${n.offen} offen` : ''].filter(Boolean).join(' · ');
    let html = this._mailUeberschrift('Ergebnis je Auszubildender/Auszubildendem')
      + `<p style="margin:0 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:${F.leise}">${staende.length} Auszubildende · ${this._h(zahl)}</p>`
      + gs.map(x => gk(x.g, x.staende.length) + this._mailTabelle(kopf, x.staende.map(s => [
        { html: '<strong>' + this._h(s.name) + '</strong>' },
        { html: this._h(s.lehrjahr || '–'), nowrap: true },
        { html: this._statusZelle(s) },
        { html: this._h(s.art === 'ok' ? '–' : s.frist), nowrap: true },
        { html: this._h(s.fehltage) },
      ].concat(mitBem ? [{ html: this._zellUmbruch(s.bemerkung) }] : [])))).join('');
    // Je Azubi EINE Zeile, die Punkte untereinander in derselben Zelle
    // (Rückmeldung: vorher stand der Name je Mangel-Art mehrfach da)
    const mit = staende.filter(s => s.nachzuholen.length);
    const punkte = mit.reduce((n, s) => n + s.nachzuholen.length, 0);
    if (mit.length) html += this._mailUeberschrift('Was ist noch zu erledigen?')
      + `<p style="margin:0 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:${F.leise}">${mit.length} ${mit.length === 1 ? 'Auszubildende/r' : 'Auszubildende'} · ${punkte} ${punkte === 1 ? 'Punkt' : 'Punkte'}. Die Tabelle lässt sich markieren, kopieren und in Excel einfügen (eine Zeile je Auszubildender/Auszubildendem).</p>`
      + gs.map(x => ({ g: x.g, mit: x.staende.filter(s => s.nachzuholen.length) })).filter(x => x.mit.length)
        .map(x => gk(x.g, x.mit.length) + this._mailTabelle([{ titel: 'Auszubildende/r' }, { titel: 'Lehrjahr' }, { titel: 'Was ist nachzuholen?' }, { titel: 'bis' }, { titel: 'Erledigt am', breite: '90px' }],
          x.mit.map(s => [{ html: '<strong>' + this._h(s.name) + '</strong>' }, { html: this._h(s.lehrjahr || '–'), nowrap: true }, { html: this._zellUmbruch(s.nachzuholen.map(z => '– ' + z)) }, { html: this._h(s.frist), nowrap: true }, { html: '&nbsp;' }]))).join('');
    return html;
  },
  // Text der Vorlage → HTML: Absätze, Zeilenumbrüche; die Marke wird durch die
  // Tabellen ersetzt, Anlagen kommen als Liste ans Ende
  _mailHtml(betreff, text, tabellen, anlagen) {
    const F = this.MAIL_FARBEN, M = this.MAIL_MARKE;
    const absatz = (t) => { t = t.replace(/^\n+|\s+$/g, ''); return t ? `<p style="margin:0 0 12px 0">${this._h(t).replace(/\n/g, '<br>')}</p>` : ''; };
    const block = (t) => String(t || '').split(/\n{2,}/).map(p => {
      if (!p.includes(M)) return absatz(p);
      return p.split(M).map((t, i) => (i ? tabellen : '') + absatz(t)).join('');
    }).join('');
    // Signatur des Prüfers: im Text steht ihre Textfassung – hier kommt die
    // gestaltete (Verweise, fett, Linien, Logo als eingebettetes Bild)
    const sig = App.signaturIn ? App.signaturIn(text) : null;
    const t0 = String(text || '').replace(/\r\n/g, '\n');
    const teile = sig ? block(t0.slice(0, sig.von)) + App.signaturHtml(sig.roh, { logo: 'cid' }) + block(t0.slice(sig.bis)) : block(text);
    const anl = (anlagen || []).length ? this._mailUeberschrift(`Anlagen (${anlagen.length})`)
      + `<p style="margin:0 0 12px 0;font-size:13px">${anlagen.map(n => '&#128206; ' + this._h(n)).join('<br>')}</p>` : '';
    return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${this._h(betreff)}</title></head>`
      + `<body style="margin:0;padding:0;background-color:#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:12px 16px">`
      + `<div lang="de" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:${F.text};max-width:760px">${teile}${anl}</div>`
      + `</td></tr></table></body></html>`;
  },
  // Anlagen-Zeilen für die Textfassung des Entwurfs
  _anlagenText(namen) {
    return namen && namen.length ? '\n\nAnlagen (' + namen.length + '):\n' + namen.map(n => '  - ' + n).join('\n') + '\n' : '';
  },
  // Zeilen der Ergebnis-Bemerkung, die der Betrieb sehen soll: eigener Text
  // und Sonstiges-Einträge („[AJ2/KW40] …“); automatische Code-/Pflichtteil-
  // Sätze stehen bereits im Mängel-Block, „[Zulassung trotz Abweichung]“ ist intern
  _bemerkungFuerBetrieb(ke) {
    const intern = typeof KontrolleHandler !== 'undefined' && KontrolleHandler.ZULASSUNG_TROTZ_PREFIX ? KontrolleHandler.ZULASSUNG_TROTZ_PREFIX : '[Zulassung trotz Abweichung]';
    return String(ke?.bemerkung || '').split('\n').map(z => z.trim()).filter(z => z && !z.startsWith(intern) && !(App._autoZeileKey && App._autoZeileKey(z)));
  },
  // Schlusssatz der Bestätigung „ohne Beanstandung“ ({hinweis}): gibt es zu
  // einem Azubi eine Bemerkung, soll der Betrieb sie beachten – vorher stand
  // immer „es besteht kein weiterer Handlungsbedarf“, auch mit Bemerkungen
  _betriebHinweis(azubis) {
    const mit = (azubis || []).some(a => this._bemerkungFuerBetrieb(a.ke).length);
    // Auch ohne Mängel kann etwas offen sein: ein Azubi war abwesend oder reicht
    // digital nach, ein Hinweis-Teil (1.4, 1.6) fehlt – steht jeweils in der Liste
    const offen = (azubis || []).some(a => this._nachholAzubi(a) || this._nachzuholen(a).length);
    if (offen) return `bitte beachten Sie die noch offenen Punkte${mit ? ' und Bemerkungen' : ''} zu den einzelnen Auszubildenden.`;
    return mit ? 'bitte beachten Sie die Bemerkungen zu den einzelnen Auszubildenden.' : 'es besteht kein weiterer Handlungsbedarf.';
  },
  // Bestätigung „ohne Beanstandung“ an einen Betrieb, dessen anderer Azubi noch
  // nachholen muss: Einleitung und Betreff dürfen dann nicht für alle gelten
  _okGemischt(typ, r, azubis) {
    if (typ !== 'betrieb_ok' || !(azubis || []).some(a => this._nachholAzubi(a))) return r;
    return { betreff: String(r.betreff || '').replace('ohne Beanstandung', 'Ergebnis und Nachholung'),
      body: String(r.body || '').replace('Die Berichtshefte folgender Auszubildender waren ohne Beanstandung:', 'Das Ergebnis je Auszubildender/Auszubildendem:') };
  },
  // Zeilen „was ist nachzuholen“ für einen Azubi: Mängel-Codes (A–G und
  // Sonstiges; Wetter ist für alle Pflicht; Fehltage sind kein Mangel) und
  // fehlende Pflichtteile aus dem Kontrollergebnis
  _nachzuholen(a) {
    const zeilen = [];
    const rows = a.maengel || [];
    if (rows.length && typeof App.hinweisCodeZeile === 'function') {
      (App.HINWEISE_REIHENFOLGE || []).filter(k => App.HINWEISE_CODES && App.HINWEISE_CODES[k]).forEach(c => {
        const z = App.hinweisCodeZeile(rows, c);
        if (z) zeilen.push(z);
      });
      const sonst = App.hinweisCodeZeile(rows, 'I', 'Sonstige Beanstandungen, siehe Bemerkung');
      if (sonst) zeilen.push(sonst);
    }
    // Pflichtteile: fehlt ein Hauptpunkt (1.1 / 1.5), steht nur sein Satz –
    // „nicht geführt“ / „Unterschrift fehlt“ kämen sonst doppelt dazu
    if (a.ke && App.autoHinweisePflicht) {
      // ausformulierte Fassung für Schreiben (die Bemerkung trägt die kurze)
      const pfl = App.autoHinweisePflicht(a.ke, null, 'mail');
      App.HINWEIS_PFLICHT_FELDER.forEach(f => { if (pfl[f]) zeilen.push(pfl[f]); });
    }
    return zeilen;
  },

  // ── B) Seriendruck-Hub: Betriebe anschreiben ──
  seriendruckBetriebe(terminId) {
    const t = this._ctxTermin(terminId);
    if (!t) return App.toast('Termin nicht gefunden', 'error');
    const { schueler, betriebe, fremde } = this._betriebeDesTermins(terminId, false);
    App.openModal('▤ Betriebe anschreiben – Seriendruck', `
      <p style="font-size:13px;margin-bottom:12px">
        <strong>${betriebe.length} Betriebe</strong> mit insgesamt ${schueler.length} Azubis für den Termin am <strong>${t.ctx.datum}</strong>
        ${esc(this._ortText(t.ctx).trim())}${t.klassen.length ? ', Klasse(n) ' + esc(t.ctx.klassen) : ''}.
        ${fremde.length ? `<br><span style="font-size:12px;color:var(--clr-purple)">§ ${fremde.length} Azubi(s) fremder Ämter sind ausgenommen – Weitergabe über „§ Ämter" am Termin.</span>` : ''}
      </p>
      <div style="max-height:200px;overflow-y:auto;margin-bottom:12px">
        <table class="data-table"><thead><tr><th>Betrieb</th><th>Ort</th><th>E-Mail</th><th>Azubis</th></tr></thead><tbody>
          ${betriebe.map(g => `<tr>
            <td><strong>${esc(g.name)}</strong></td>
            <td>${esc(g.betrieb.b_ort || '')}</td>
            <td>${g.email ? esc(g.email) : '<span style="color:var(--clr-red)">– (Brief)</span>'}</td>
            <td>${g.azubis.map(a => esc(a.nachname)).join(', ')}</td>
          </tr>`).join('')}
        </tbody></table>
      </div>
      <p style="font-size:12px;color:var(--clr-text-light)">E-Mail für Betriebe mit Adresse, Brief (PDF/Word) für alle – Texte anpassbar unter Einstellungen → Vorlagen.</p>
      <p style="font-size:12px;margin-top:6px">Auch die Azubis selbst ankündigen? <a href="#" onclick="Workflows.emailAzubisBCC(${terminId});return false" style="color:var(--clr-forest);font-weight:600;text-decoration:underline">✉︎ Azubis anschreiben (BCC)</a></p>
    `, '<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>' +
        '<button class="btn btn-success" onclick="Workflows.emailBetriebIndividuell(' + terminId + ')" title="Individuelle E-Mails an jeden Betrieb mit Azubi-Details">✉︎ Individuelle E-Mails</button>' +
        '<button class="btn btn-secondary" onclick="Workflows.emailBetriebeBCC(' + terminId + ')" title="E-Mail mit allen Betrieben im BCC">✉︎ BCC</button>' +
        '<button class="btn btn-primary" onclick="Workflows.exportSeriendruckCSV(' + terminId + ')">CSV</button>' +
        (App.scalar("SELECT wert FROM einstellungen WHERE schluessel='word_template'") ? '<button class="btn btn-primary" onclick="Workflows.exportSeriendruckWord(' + terminId + ')">✎ Word</button>' : '') +
        '<button class="btn btn-primary" onclick="Workflows.briefeBearbeiten(' + terminId + ')" title="Alle Briefe in der Vorschau bearbeiten und als PDF, Word oder E-Mail-Entwurf ausgeben">✎ Briefe</button>');
  },

  // ── Serien-E-Mail mit allen Empfängern im BCC (Betriebe oder Azubis) ──
  // Ein Dialog für beide: Empfängerliste, Betreff und Text zum Anpassen,
  // Ausgabe als E-Mail-Link, als Outlook-Entwurf (.eml – ohne Längengrenze)
  // oder über die Zwischenablage. o = { schluessel, titel, wer, emails,
  // kopfHtml, betreff, body, hinweis, extra, datei }
  _bccDialog(o) {
    // Schon Getipptes behalten, wenn derselbe Dialog neu gezeichnet wird (Häkchen „fremde Ämter“)
    const offen = this._bcc && this._bcc.schluessel === o.schluessel ? { b: document.getElementById('bccSubject'), t: document.getElementById('bccBody') } : {};
    const betreff = offen.b && offen.b.value != null && offen.b.isConnected ? offen.b.value : o.betreff;
    const body = offen.t && offen.t.value != null && offen.t.isConnected ? offen.t.value : o.body;
    const rpEmail = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_email'") || '';
    App.closeModal();
    App.openModal(o.titel, `
      <div style="margin-bottom:8px;font-size:12px">${o.kopfHtml || ''}</div>
      <div style="max-height:80px;overflow-y:auto;margin-bottom:8px;font-size:12px;padding:6px;background:var(--clr-warm);border-radius:var(--radius)">
        ${o.emails.length ? o.emails.map(e => `<span style="display:inline-block;padding:1px 6px;margin:1px;background:var(--clr-white);border-radius:4px">${esc(e)}</span>`).join('') : '<span style="color:var(--clr-text-light)">Keine E-Mail-Adressen hinterlegt.</span>'}
      </div>
      <div class="form-group"><label for="bccSubject">Betreff</label><input class="form-control" id="bccSubject" value="${esc(betreff)}"></div>
      <div class="form-group"><label for="bccBody">Text (kann vor dem Senden im E-Mail-Programm bearbeitet werden)</label>
        <textarea class="form-control" id="bccBody" rows="10" style="font-size:12px;font-family:monospace">${esc(body)}</textarea>
      </div>
      <div style="font-size:12px;color:var(--clr-text-light);margin-top:8px">
        Alle Empfänger stehen im <strong>BCC</strong> – ${esc(o.hinweis)}
        ${rpEmail ? `Absender/An: ${esc(rpEmail)}.` : '<span style="color:var(--clr-amber)">Tipp: Unter Einstellungen → Kontaktdaten eine RP-E-Mail hinterlegen, dann steht sie im An-Feld.</span>'}
        Bei vielen Empfängern ist der <strong>Outlook-Entwurf</strong> der sichere Weg: der E-Mail-Link fasst nur eine begrenzte Länge.
      </div>
    `, `<div class="mail-fuss"><button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        ${App.menue('Andere Wege', [
          o.emails.length ? { label: '✉︎ Über den E-Mail-Link öffnen', onclick: 'Workflows._openBCCMail()', title: 'Fasst nur eine begrenzte Zahl von Empfängern' } : null,
          o.emails.length ? { label: '▤ Adressen kopieren', onclick: 'Workflows._kopiereBccAdressen()' } : null,
          { label: '▤ Text kopieren', onclick: 'Workflows._kopiereBccText()' },
        ].filter(Boolean), 'E-Mail-Link oder Zwischenablage', 'oben')}
        ${o.extra || ''}
        <button class="btn btn-primary" onclick="Workflows._bccEntwurf()" ${o.emails.length ? '' : 'disabled'} title="Als Outlook-Entwurf (.eml) speichern: per Doppelklick öffnen, prüfen, senden – alle Empfänger stehen im Bcc">⬇ Outlook-Entwurf</button></div>`);
    this._bcc = { schluessel: o.schluessel, wer: o.wer, emails: o.emails, datei: o.datei || ['Serien-E-Mail', o.wer], rpEmail };
    this._bccEmails = o.emails;
  },
  _bccFelder() {
    return { subject: (document.getElementById('bccSubject') || {}).value || '', body: (document.getElementById('bccBody') || {}).value || '' };
  },
  _kopiereBccText() { App.kopieren(this._bccFelder().body, 'Text kopiert'); },
  _kopiereBccAdressen() {
    const n = (this._bccEmails || []).length;
    App.kopieren((this._bccEmails || []).join('; '), `${n} Adresse${n === 1 ? '' : 'n'} kopiert (durch ; getrennt) – ins Feld „Bcc“ einfügen`);
  },
  // Rundmail vor der Durchsicht: am Termin vermerken (Schlüssel „azubis:12“ / „betriebe:12“)
  _bccMerken(weg) {
    const [wer, tid] = String((this._bcc && this._bcc.schluessel) || '').split(':');
    if (!parseInt(tid)) return;
    App.versandMerken(parseInt(tid), wer === 'azubis' ? 'azubi_vor' : 'betrieb_vor', '*', { weg: 'bcc', typ: weg });
    if (App.currentView === 'termin' && typeof TerminSeite !== 'undefined') TerminSeite.render();
  },
  _openBCCMail() {
    const { subject, body } = this._bccFelder();
    const bcc = (this._bccEmails || []).join(',');
    const rpEmail = (this._bcc && this._bcc.rpEmail) || App.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_email'") || '';
    this.openMailto(rpEmail, subject, body, '', bcc);
    App.closeModal();
    this._bccMerken('link');
  },
  // Outlook-Entwurf (.eml, X-Unsent) mit allen Empfängern im Bcc
  bccEml() {
    const { subject, body } = this._bccFelder();
    const st = this._bcc || { emails: this._bccEmails || [], rpEmail: '' };
    return App.emlErzeugen({ to: st.rpEmail || '', bcc: st.emails, subject, body });
  },
  _bccEntwurf() {
    const st = this._bcc || {};
    if (!(st.emails || []).length) return App.toast('Keine E-Mail-Adressen in dieser Liste', 'warning');
    App.downloadBlob(this.bccEml(), App.safeFilename([...(st.datei || ['Serien-E-Mail']), todayStr()], 'eml'), 'message/rfc822');
    App.toast(`Entwurf mit ${st.emails.length} ${st.wer || 'Empfängern'} im Bcc gespeichert – per Doppelklick in Outlook öffnen, prüfen, senden`, 'success', 9000);
    App.closeModal();
    this._bccMerken('entwurf');
  },

  // ── BCC Serien-E-Mail an alle Betriebe ──
  emailBetriebeBCC(terminId) {
    const t = this._ctxTermin(terminId);
    if (!t) return;
    const { betriebe } = this._betriebeDesTermins(terminId, false);
    // Je Betrieb alle Empfänger-Adressen (Büro, Ausbilder …), jede nur einmal
    const emails = App.emailListe(betriebe.flatMap(g => App.emailListe(g.email)));
    const ohne = betriebe.filter(g => !g.email);
    const { betreff, body } = this._lehrjahrNachruesten('betrieb_bcc', this._mailVorlage('betrieb_bcc', this._antwortCtx(t.ctx)), t.ctx);
    this._bccDialog({
      schluessel: 'betriebe:' + terminId, wer: 'Betrieben', emails, betreff, body,
      titel: `✉︎ Serien-E-Mail an ${emails.length} Betriebe (BCC)`,
      kopfHtml: `<strong>${emails.length}</strong> Betriebe mit E-Mail${ohne.length ? ` · <span style="color:var(--clr-red)">${ohne.length} ohne E-Mail (Brief nötig): ${esc(ohne.map(g => g.name).join(', '))}</span>` : ''}`,
      hinweis: 'die Betriebe sehen sich gegenseitig nicht.',
      extra: ohne.length ? `<button class="btn btn-sm btn-secondary" onclick="Workflows.briefeBearbeiten(${terminId}, { nurOhneEmail: true })" title="Briefe nur für Betriebe ohne E-Mail – in der Vorschau bearbeiten">✎ Briefe für ${ohne.length} ohne E-Mail</button>` : '',
      datei: ['Ankuendigung', 'Betriebe', t.ctx.schule, t.termin ? t.termin.geplant_datum : ''],
    });
  },

  // ── BCC Serien-E-Mail an alle Azubis des Termins ──
  // Empfänger: Azubis mit eigener E-Mail-Adresse. Azubis fremder Ämter sind wie
  // bei den Betrieben zunächst ausgenommen und lassen sich per Häkchen dazunehmen.
  azubiBccEmpfaenger(terminId, mitFremden) {
    const alle = App.getTerminSchueler(terminId);
    const fremde = alle.filter(s => App.istFremdesAmt(s));
    const kreis = mitFremden ? alle : alle.filter(s => !App.istFremdesAmt(s));
    const emails = [], gesehen = new Set();
    kreis.forEach(s => { const e = this._azubiMailAdresse(s); if (e && !gesehen.has(e.toLowerCase())) { gesehen.add(e.toLowerCase()); emails.push(e); } });
    return { kreis, fremde, emails, ohne: kreis.filter(s => !this._azubiMailAdresse(s)) };
  },
  emailAzubisBCC(terminId, mitFremden) {
    const t = this._ctxTermin(terminId);
    if (!t) return App.toast('Termin nicht gefunden', 'error');
    mitFremden = !!mitFremden;
    const e = this.azubiBccEmpfaenger(terminId, mitFremden);
    const { betreff, body } = this._lehrjahrNachruesten('azubi_bcc', this._mailVorlage('azubi_bcc', this._antwortCtx(t.ctx)), t.ctx);
    const namen = e.ohne.map(s => `${s.nachname}, ${s.vorname}`);
    this._bccDialog({
      schluessel: 'azubis:' + terminId, wer: 'Azubis', emails: e.emails, betreff, body,
      titel: `✉︎ Serien-E-Mail an ${e.emails.length} Azubi${e.emails.length === 1 ? '' : 's'} (BCC)`,
      kopfHtml: `<strong>${e.emails.length}</strong> von ${e.kreis.length} Azubis mit eigener E-Mail-Adresse`
        + (e.ohne.length ? ` · <span style="color:var(--clr-red)">${e.ohne.length} ohne E-Mail (über den Betrieb oder die Schule erreichen): ${esc(namen.slice(0, 12).join(' · '))}${namen.length > 12 ? ` · und ${namen.length - 12} weitere` : ''}</span>` : '')
        + (e.fremde.length ? `<div style="margin-top:6px"><label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="bccFremde" ${mitFremden ? 'checked' : ''} onchange="Workflows.emailAzubisBCC(${terminId}, this.checked)"> auch die ${e.fremde.length} Azubi${e.fremde.length === 1 ? '' : 's'} fremder Ämter anschreiben</label></div>` : ''),
      hinweis: 'die Azubis sehen sich gegenseitig nicht.',
      datei: ['Ankuendigung', 'Azubis', t.ctx.schule, t.termin ? t.termin.geplant_datum : ''],
    });
  },

  // ── Individuelle E-Mails pro Betrieb (Ankündigung / Mängel / ohne Beanstandung) ──
  // EIN Dialog als Arbeitsliste: je Betrieb Vorlage, Azubis, Empfänger und ein
  // Status („geöffnet 10:32“, „Text in der Zwischenablage“); „Nächste öffnen“
  // arbeitet die Liste von oben ab, ohne den Dialog zu verlassen. Vorher lief
  // eine Kette von Zwischendialogen („E-Mail 2 von 10“), und der Hinweis
  // „Text zu lang – in Outlook mit Strg+V einfügen“ ging als flüchtiger Toast
  // hinter dem nächsten Dialog unter.
  // opts.nurIds: nur diese Azubis (Auswahl in der Durchsicht) – die Liste zeigt
  // dann ihre Betriebe mit genau diesen Azubis, immer mit den Vorlagen NACH der
  // Durchsicht (Ergebnis und Bogen), auch wenn der Termin noch nicht abgeschlossen ist
  emailBetriebIndividuell(terminId, opts) {
    const t = this._ctxTermin(terminId);
    if (!t) return;
    let { betriebe } = this._betriebeDesTermins(terminId, true);
    const abgeschlossen = t.termin.status === 'durchgefuehrt';
    const auswahl = this._betriebAuswahl(terminId, betriebe, opts && opts.nurIds, abgeschlossen);
    if (auswahl) {
      if (!auswahl.betriebe.length) return App.toast(auswahl.grund, 'warning', 8000);
      betriebe = auswahl.betriebe;
    }
    const isDone = abgeschlossen || !!auswahl;
    App.closeModal();
    // Stand und Vorlagenwahl gelten je Termin UND Auswahl (die Zeilennummern hängen an der Liste)
    const key = auswahl ? auswahl.key : '';
    const gleich = this._individualData && this._individualData.terminId === terminId && (this._individualData.auswahlKey || '') === key;
    // Von Hand gewählte Vorlagen und der Stand bleiben beim erneuten Öffnen
    // desselben Termins – zugeordnet über Betrieb und Azubi, nicht über die
    // Zeilennummer (die verschiebt sich, sobald ein Betrieb dazukommt). Nach dem
    // Abschluss beginnt die Liste neu: „geöffnet“ galt der Ankündigung.
    const altV = gleich && this._individualData.isDone === isDone ? this._individualData : null;
    const neuB = {}, neuA = {};
    if (altV) betriebe.forEach((g, i) => {
      const j = altV.betriebe.findIndex(x => String(x.key) === String(g.key)); if (j < 0) return;
      neuB[j] = i;
      g.azubis.forEach((a, ai) => { const aj = altV.betriebe[j].azubis.findIndex(x => x.id === a.id); if (aj >= 0) neuA[j + '_' + aj] = i + '_' + ai; });
    });
    const mit = (obj, map) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => k in map).map(([k, v]) => [map[k], v]));
    this._individualData = { terminId, betriebe, t, isDone, status: mit(altV && altV.status, neuB), statusAzubi: mit(altV && altV.statusAzubi, neuA), opts: this._betriebMailOptsLaden(),
      vorlageAlle: (altV && altV.vorlageAlle) || '', vorlage: mit(altV && altV.vorlage, neuB), vorlageAzubi: mit(altV && altV.vorlageAzubi, neuA),
      arten: (altV && altV.arten) || { maengel: true, ok: true, nachholung: true },
      auswahl: auswahl ? { ids: auswahl.ids, anzahl: auswahl.ids.length } : null, auswahlKey: key };
    this._versandstandLaden();
    const withEmail = betriebe.filter(g => g.email).length;
    App.openModal('✉︎ E-Mails an ' + betriebe.length + (betriebe.length === 1 ? ' Betrieb' : ' Betriebe') + (auswahl ? ` – Auswahl: ${auswahl.ids.length} Azubi${auswahl.ids.length === 1 ? '' : 's'}` : ''), `
      ${auswahl ? `<div class="mail-auswahl-hinweis" id="mailAuswahlHinweis">Nur die <strong>${auswahl.ids.length}</strong> ausgewählten Azubi${auswahl.ids.length === 1 ? '' : 's'}: Text, Tabellen und Bögen nennen niemanden sonst – auch nicht die übrigen Azubis desselben Betriebs.${auswahl.hinweise.length ? ' ' + auswahl.hinweise.map(h => esc(h)).join(' ') : ''}${abgeschlossen ? '' : ' Der Termin ist noch nicht abgeschlossen; er gilt dadurch nicht als nachbereitet.'}</div>` : ''}
      <div style="margin-bottom:8px;font-size:13px"><strong>${withEmail}</strong> ${betriebe.length === 1 ? 'Betrieb' : 'Betriebe'} mit E-Mail${betriebe.length - withEmail ? ` · <span style="color:var(--clr-red)">${betriebe.length - withEmail} ohne E-Mail → Brief</span>` : ''}</div>
      ${this._betriebMailOptionenHtml()}
      <div id="betriebMailListe" style="max-height:min(460px,44vh);overflow-y:auto">${this._betriebMailListeHtml()}</div>
      <details class="mail-hinweise"><summary>So funktioniert die Liste</summary><div>Je Betrieb wird automatisch die passende Vorlage gewählt: Terminankündigung, Mängelmitteilung, Nachhol-Aufforderung (Azubi abwesend) oder Bestätigung „ohne Beanstandung“ – bei Bedarf lässt sie sich oben für alle oder in der Zeile je Betrieb und je Azubi von Hand wählen. „Öffnen“ startet Outlook mit Empfänger, Betreff und Text; ist der Text zu lang für den Link, liegt er in der Zwischenablage und wird in Outlook mit Strg+V eingefügt – die Zeile sagt es. <strong>„Alle als Outlook-Entwürfe (ZIP)“</strong> erzeugt stattdessen je Betrieb eine .eml-Datei${isDone ? ' mit den Durchsichtsbögen als Anhang' : ''}: entpacken, doppelklicken, in Outlook senden – ohne Längengrenze.${isDone ? ' Beides wird als Versand an den Wiedervorlagen der Azubis vermerkt.' : ''} <strong>Datenschutz:</strong> Niemand steht in Kopie – der Betrieb und jeder Azubi mit E-Mail-Adresse bekommen je einen <strong>eigenen Entwurf</strong> (Azubi: nur das eigene Ergebnis, der eigene Bogen und der Hinweis, dass der Betrieb ebenfalls informiert wurde).</div></details>`,
      `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
       <span id="betriebMailFuss" class="mail-fuss">${this._betriebMailFussHtml()}</span>`);
  },
  // Auswahl der Durchsicht auf die Betriebe des Termins abbilden: je Betrieb
  // nur die gewählten Azubis. Ausgelassen werden Azubis fremder Ämter (Übergabe
  // an das zuständige Amt) und – solange der Termin läuft – Azubis ohne Ergebnis,
  // die weder abwesend sind noch ihr Heft digital nachreichen (es gibt noch
  // nichts mitzuteilen). Liefert null ohne Auswahl.
  // Auswahl aus der Durchsicht: was nichts zu wählen lässt, bleibt weg – die
  // Häkchen „E-Mails für“ bei nur einem Betrieb, die Zeile „Nachholung“, wenn
  // kein gewählter Azubi abwesend ist oder sein Heft nachreicht
  _auswahlSchlank(was) {
    const d = this._individualData;
    if (!d || !d.auswahl) return false;
    if (was === 'arten') return d.betriebe.length < 2;
    return !d.betriebe.some(g => g.azubis.some(a => this._nachholAzubi(a)));
  },
  // ── Versandstand der Arbeitsliste: in der Datenbank (termin_versand), also für
  //    alle Kollegen und nach dem Neuladen sichtbar ──
  _versandArt(basis) { const d = this._individualData; return basis + (d && d.isDone ? '' : '_vor'); },
  _versandstandLaden() {
    const d = this._individualData; if (!d) return;
    const v = App.versandVon(d.terminId);
    const st = (r, alt) => ({ zeit: App.versandText(r), weg: r.weg, entwurf: r.weg === 'entwurf', gespeichert: true, veraltet: !!(alt && alt.veraltet), zwischenablage: !!(alt && alt.zwischenablage) });
    d.ergebnisGeaendert = {};
    d.betriebe.forEach((g, idx) => {
      const s = App.versandStandAzubis(g.azubis, v, this._versandArt('betrieb'));
      if (s.fertig) d.status[idx] = st(s.letzte, d.status[idx]);
      else { delete d.status[idx]; if (s.geaendert) d.ergebnisGeaendert[idx] = App.versandText(s.letzte); }
      g.azubis.forEach((a, ai) => {
        const r = v.get(this._versandArt('azubi') + '|' + a.id), k = idx + '_' + ai;
        if (r && (!d.isDone || r.stand === App.ergebnisStand(a.ke))) d.statusAzubi[k] = st(r, d.statusAzubi[k]); else delete d.statusAzubi[k];
      });
    });
  },
  _versandBetrieb(idx, weg, extra) {
    const d = this._individualData, g = d.betriebe[idx];
    App.versandMerken(d.terminId, this._versandArt('betrieb'), g.azubis.map(a => a.id), { weg, typ: weg === 'hand' ? '' : this._betriebVorlageFuer(idx), stand: App.versandStaende(g.azubis) });
    d.status[idx] = { zeit: App.versandText({ weg, am: App._zeitText(new Date(App._serverJetzt())), wer: App.currentUser || '' }), weg, entwurf: weg === 'entwurf', gespeichert: true, ...(extra || {}) };
    if (d.ergebnisGeaendert) delete d.ergebnisGeaendert[idx];
  },
  _versandAzubi(idx, ai, weg, extra) {
    const d = this._individualData, a = d.betriebe[idx].azubis[ai];
    App.versandMerken(d.terminId, this._versandArt('azubi'), a.id, { weg, typ: this._azubiVorlageFuer(idx, ai), stand: App.ergebnisStand(a.ke) });
    d.statusAzubi[idx + '_' + ai] = { zeit: App.versandText({ weg, am: App._zeitText(new Date(App._serverJetzt())), wer: App.currentUser || '' }), weg, entwurf: weg === 'entwurf', gespeichert: true, ...(extra || {}) };
  },
  // Zeile von Hand abhaken (z.B. am Telefon erledigt) oder wieder öffnen
  versandVonHand(idx, an) {
    const d = this._individualData; if (!d) return;
    const g = d.betriebe[idx];
    if (an) this._versandBetrieb(idx, 'hand');
    else {
      App.versandMerken(d.terminId, this._versandArt('betrieb'), g.azubis.map(a => a.id), { zurueck: true });
      if (d.isDone) App.run("UPDATE kontrolltermine SET nachbereitet_am='' WHERE id=?", [d.terminId]);
      delete d.status[idx];
    }
    this._nachbereitungMelden(d.terminId);
    this._betriebMailZeileAuffrischen(idx);
  },
  _betriebAuswahl(terminId, betriebe, nurIds, abgeschlossen) {
    if (!Array.isArray(nurIds) || !nurIds.length) return null;
    const wahl = new Set(nurIds.map(Number).filter(Boolean));
    let ohneErgebnis = 0;
    const liste = [];
    betriebe.forEach(g => {
      const azubis = g.azubis.filter(a => {
        if (!wahl.has(Number(a.id))) return false;
        const offen = !(a.ke && a.ke.ergebnis) && !(a.ke && a.ke.anwesend === 0) && !this._digitalOffen(a);
        if (offen && !abgeschlossen) { ohneErgebnis++; return false; }
        return true;
      });
      if (azubis.length) liste.push({ ...g, azubis });
    });
    const ids = liste.flatMap(g => g.azubis.map(a => Number(a.id)));
    const imTermin = new Set(betriebe.flatMap(g => g.azubis.map(a => Number(a.id))));
    const fremd = [...wahl].filter(id => !imTermin.has(id)).length;
    const hinweise = [];
    if (ohneErgebnis) hinweise.push(`${ohneErgebnis} ohne Ergebnis ${ohneErgebnis === 1 ? 'ist' : 'sind'} nicht dabei.`);
    if (fremd) hinweise.push(`${fremd} ${fremd === 1 ? 'gehört' : 'gehören'} zu einem anderen Amt (Übergabe an das zuständige Amt).`);
    const grund = !ids.length ? (ohneErgebnis && !fremd ? 'Für die Auswahl gibt es noch kein Ergebnis – erst bewerten, dann die E-Mail erzeugen'
      : fremd && !ohneErgebnis ? 'Die Auswahl gehört zu einem anderen Amt – die Ergebnisse gehen über die Übergabe an das zuständige Amt'
      : 'Für die Auswahl gibt es nichts mitzuteilen (kein Ergebnis bzw. anderes Amt)') : '';
    return { betriebe: liste, ids, hinweise, grund, key: [...ids].sort((a, b) => a - b).join(',') };
  },
  // alle = true: ohne die Auswahl der Arten (für den Vermerk „Termin nachbereitet“)
  _betriebMailOffen(alle) {
    const d = this._individualData; if (!d) return [];
    return d.betriebe.map((g, idx) => ({ g, idx })).filter(x => x.g.email && !d.status[x.idx] && (alle || this._betriebMailInAuswahl(x.idx)));
  },
  // ── Welche Art von E-Mails? (nach der Durchsicht) ──
  // Häkchen Alle · Mängel · In Ordnung · Nachholung über der Liste: Liste,
  // „Nächste öffnen“ und die ZIP-Entwürfe nehmen nur die gewählten Arten.
  // Die Art einer E-Mail folgt ihrer Vorlage; eine E-Mail an einen Betrieb
  // zählt zusätzlich zur Nachholung, wenn einer seiner Azubis am Kontrolltag
  // abwesend war (seine Zeile nennt dort Datum und Form der Nachholung).
  MAIL_ARTEN: [['maengel', 'Mängel'], ['ok', 'In Ordnung'], ['nachholung', 'Nachholung']],
  _artVonVorlage(typ) {
    if (typ === 'betrieb_maengel' || typ === 'azubi_maengel') return 'maengel';
    if (typ === 'betrieb_ok' || typ === 'azubi_ok') return 'ok';
    if (/nachholung$|digital_nachreichen$/.test(typ || '')) return 'nachholung';
    return '';   // Ankündigung: gehört zu keiner Art und bleibt immer in der Liste
  },
  _nachholAzubi(a) { return !!(a && a.ke && !a.ke.ergebnis && (a.ke.anwesend === 0 || a.ke.heft_form === 'digital_offen')); },
  _betriebMailArten(idx) {
    const d = this._individualData; const g = d && d.betriebe[idx]; if (!g) return [];
    const arten = new Set([this._artVonVorlage(this._betriebVorlageFuer(idx))].filter(Boolean));
    if (d.isDone && arten.size && g.azubis.some(a => this._nachholAzubi(a))) arten.add('nachholung');
    return [...arten];
  },
  _artenGewaehlt(arten) {
    const d = this._individualData;
    if (!d || !d.isDone || !arten.length) return true;
    return arten.some(a => d.arten[a] !== false);
  },
  _betriebMailInAuswahl(idx) { return this._artenGewaehlt(this._betriebMailArten(idx)); },
  _azubiMailInAuswahl(idx, ai) { return this._artenGewaehlt([this._artVonVorlage(this._azubiVorlageFuer(idx, ai))].filter(Boolean)); },
  _mailArtenAlle() { const d = this._individualData; return !d || this.MAIL_ARTEN.every(([k]) => d.arten[k] !== false); },
  _mailArtenText() { const d = this._individualData; return d ? this.MAIL_ARTEN.filter(([k]) => d.arten[k] !== false).map(x => x[1]).join(', ') : ''; },
  _mailArtenHtml() {
    const d = this._individualData; if (!d || !d.isDone) return '';
    const zahl = {}; this.MAIL_ARTEN.forEach(([k]) => { zahl[k] = 0; });
    d.betriebe.forEach((g, idx) => this._betriebMailArten(idx).forEach(k => { zahl[k]++; }));
    const tipp = { maengel: 'Mängelmitteilungen: Betriebe mit mindestens einem beanstandeten Berichtsheft – und die eigenen E-Mails der Azubis mit Nacharbeit',
      ok: 'Bestätigungen „ohne Beanstandung“: Betriebe, bei denen alle bewerteten Hefte in Ordnung sind – und die eigenen E-Mails der Azubis ohne Beanstandung',
      nachholung: 'Nachholung: Betriebe mit einem am Kontrolltag abwesenden Azubi (auch wenn ihre E-Mail zugleich Ergebnisse anderer Azubis nennt) oder einem digital nachzureichenden Heft – und die eigenen E-Mails dieser Azubis' };
    const keine = !this.MAIL_ARTEN.some(([k]) => d.arten[k] !== false);
    return `<div class="mail-arten" role="group" aria-label="Art der E-Mails auswählen">
      <strong>E-Mails für</strong>
      <label title="Alle Arten an- oder abwählen"><input type="checkbox" id="mailArtAlle" ${this._mailArtenAlle() ? 'checked' : ''} onchange="Workflows.mailArt('alle', this.checked)"> Alle</label>
      ${this.MAIL_ARTEN.map(([k, l]) => `<label title="${esc(tipp[k])}"><input type="checkbox" class="mail-art" value="${k}" ${d.arten[k] !== false ? 'checked' : ''} onchange="Workflows.mailArt('${k}', this.checked)"> ${esc(l)} <span class="mail-arten-zahl">${zahl[k]}</span></label>`).join('')}
      <span class="mail-arten-stand">${keine ? '<span class="mail-arten-leer">Keine Art gewählt – die Liste ist leer</span>' : this._mailArtenAlle() ? 'Liste und ZIP nehmen alle E-Mails' : 'Liste und ZIP nehmen nur die gewählten Arten'}</span>
    </div>`;
  },
  mailArt(key, an) {
    const d = this._individualData; if (!d) return;
    if (key === 'alle') this.MAIL_ARTEN.forEach(([k]) => { d.arten[k] = !!an; });
    else if (this.MAIL_ARTEN.some(([k]) => k === key)) d.arten[key] = !!an;
    this._mailArtenAuffrischen(key === 'alle' ? '#mailArtAlle' : `.mail-art[value="${key}"]`);
    const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = this._betriebMailListeHtml();
    const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
  },
  // Zahlen und Häkchen der Arten nachführen (auch nach einem Wechsel der Vorlage)
  _mailArtenAuffrischen(fokus) {
    const box = document.getElementById('mailArten'); if (!box || this._auswahlSchlank('arten')) return;
    box.innerHTML = this._mailArtenHtml();
    if (fokus) { try { const el = box.querySelector(fokus); if (el) el.focus({ preventScroll: true }); } catch(e) {} }
  },
  // ── Optionen vor dem Erzeugen (je Person gemerkt): Ansprechpartner
  //    namentlich ansprechen (Standard aus – „Damen und Herren“ reicht),
  //    Signatur (Standard: die angemeldete Person; jeder andere Prüfer; der
  //    Prüfer des Termins; keine – dann fügt Outlook die eigene an), Bögen
  //    als Anhang ──
  MAIL_SIGNATUR_STANDARD: 'ich',
  _betriebMailOptsLaden() {
    return {
      anrede: this.anredeAn(),
      signatur: App.uGet('mail_signatur', '') || this.MAIL_SIGNATUR_STANDARD,
      boegen: App.uGet('mail_boegen', '1') !== '0',
      checkliste: App.uGet('mail_checkliste', '1') !== '0',
      azubis: App.uGet('mail_azubis', '1') !== '0',
      gliederung: this._gliederungArt(App.uGet('mail_gliederung', 'keine')),
    };
  },
  betriebMailOption(key, wert) {
    const d = this._individualData; if (!d) return;
    if (key === 'anrede') { d.opts.anrede = !!wert; App.uSet(this.ANREDE_SCHLUESSEL, wert ? '1' : '0'); }
    else if (key === 'signatur') { d.opts.signatur = String(wert || this.MAIL_SIGNATUR_STANDARD); App.uSet('mail_signatur', d.opts.signatur); }
    else if (key === 'boegen') { d.opts.boegen = !!wert; App.uSet('mail_boegen', wert ? '1' : '0'); }
    else if (key === 'checkliste') { d.opts.checkliste = !!wert; App.uSet('mail_checkliste', wert ? '1' : '0'); }
    else if (key === 'azubis') { d.opts.azubis = !!wert; App.uSet('mail_azubis', wert ? '1' : '0'); }
    else if (key === 'gliederung') { d.opts.gliederung = this._gliederungArt(wert); App.uSet('mail_gliederung', d.opts.gliederung); }
    // Vorschau, Längen-Hinweis und Fußzeile folgen den Optionen
    const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = this._betriebMailListeHtml();
    const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
  },
  // Auswahl für die Signatur: ich · andere aktive Prüfer · Prüfer des Termins · keine
  _signaturWahl() {
    const d = this._individualData; if (!d) return [];
    const ich = App.currentUser || '';
    const wahl = [];
    // „· eigene Signatur“: für diese Person ist unter Stammdaten → Prüfer eine E-Mail-Signatur hinterlegt
    const eigen = (n) => App.signaturVon && App.signaturVon(n) ? ' · eigene Signatur' : '';
    if (ich) wahl.push({ wert: 'ich', label: `${ich} (angemeldet)${eigen(ich)}` });
    App.query('SELECT name FROM pruefer WHERE aktiv=1 ORDER BY name').map(r => r.name).filter(n => n && n !== ich)
      .forEach(n => wahl.push({ wert: 'p:' + n, label: n + eigen(n) }));
    if (d.t.ctx.pruefer && d.t.ctx.pruefer !== ich && !wahl.some(w => w.wert === 'p:' + d.t.ctx.pruefer)) wahl.push({ wert: 'termin', label: `Prüfer des Termins (${d.t.ctx.pruefer})` });
    wahl.push({ wert: 'keine', label: 'Keine Signatur – eigene in Outlook anfügen' });
    return wahl;
  },
  // Name hinter der gewählten Signatur ('' = keine)
  _signaturName(opts) {
    const d = this._individualData; if (!d) return '';
    const s = opts.signatur || this.MAIL_SIGNATUR_STANDARD;
    if (s === 'keine') return '';
    if (s === 'termin') return d.t.ctx.pruefer || '';
    if (s.startsWith('p:')) return s.slice(2);
    return App.currentUser || d.t.ctx.pruefer || '';
  },
  _betriebMailOptionenHtml() {
    const d = this._individualData; if (!d) return '';
    const o = d.opts;
    const wahl = this._signaturWahl();
    const aktuell = wahl.some(w => w.wert === o.signatur) ? o.signatur : (wahl[0] ? wahl[0].wert : 'keine');
    return `<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:center;padding:8px 10px;margin-bottom:8px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer" title="Aus (Vorgabe): „Sehr geehrte Damen und Herren“. An: zusätzlich „sehr geehrte/r ‹Ansprechpartner›,“ – in allen Schreiben an Betriebe, auch zur Wiedervorlage. Vorsicht: Der Import hat als Ansprechpartner oft nur den Vornamen hinterlegt; vor dem Einschalten die Betriebe in den Stammdaten prüfen."><input type="checkbox" id="betriebMailAnrede" ${o.anrede ? 'checked' : ''} onchange="Workflows.betriebMailOption('anrede', this.checked)"> Ansprechpartner namentlich ansprechen</label>
      <label style="display:flex;align-items:center;gap:5px" title="Automatisch: je Betrieb und Azubi die Vorlage nach dem Ergebnis. Oder eine Vorlage für alle E-Mails dieses Termins festlegen – in der Zeile lässt sie sich je Betrieb und je Azubi noch einmal ändern.">Vorlage
        <select class="form-control" id="betriebMailVorlageAlle" style="width:auto;font-size:12px;padding:2px 6px" onchange="Workflows.betriebVorlageAlle(this.value)">
          <option value=""${d.vorlageAlle ? '' : ' selected'}>automatisch nach Ergebnis</option>
          ${this.BETRIEB_VORLAGEN.map(t => `<option value="${t}"${d.vorlageAlle === t ? ' selected' : ''}>für alle: ${esc(this._betriebVorlageLabel[t])}</option>`).join('')}
        </select>
      </label>
      <label style="display:flex;align-items:center;gap:5px" title="Wie die Azubis eines Betriebs in seiner E-Mail stehen: alle zusammen in einer Liste (alphabetisch) oder getrennt nach Klasse bzw. Fachrichtung – je Gruppe eine eigene Tabelle mit Überschrift. Gilt auch für die Checkliste und die Reihenfolge der angehängten Bögen. Getrennt wird nur bei Betrieben mit Azubis aus mehreren Klassen bzw. Fachrichtungen.">Azubis
        <select class="form-control" id="betriebMailGliederung" style="width:auto;font-size:12px;padding:2px 6px" aria-label="Azubis in der E-Mail an den Betrieb gliedern" onchange="Workflows.betriebMailOption('gliederung', this.value)">${this.MAIL_GLIEDERUNGEN.map(([k, l]) => `<option value="${k}"${this._gliederungArt(o.gliederung) === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
      </label>
      <label style="display:flex;align-items:center;gap:5px" title="Wer unterschreibt: die angemeldete Person (Standard), ein anderer Prüfer oder niemand. Ist für die Person unter Stammdaten → Prüfer eine E-Mail-Signatur hinterlegt, steht sie unter der E-Mail; sonst Grußformel, Name und Adresse aus der Vorlage. „Keine“: dann hängt Outlook beim Senden die eigene Signatur an">Signatur
        <select class="form-control" style="width:auto;font-size:12px;padding:2px 6px" onchange="Workflows.betriebMailOption('signatur', this.value)">${wahl.map(w => `<option value="${esc(w.wert)}" ${w.wert === aktuell ? 'selected' : ''}>${esc(w.label)}</option>`).join('')}</select>
      </label>
      ${d.isDone ? `<label style="display:flex;align-items:center;gap:5px;cursor:pointer" title="Durchsichtsbögen der bewerteten Azubis als PDF an die Entwürfe hängen (⬇ Entwurf und ZIP; Dateiname mit „OK“ bzw. „Maengel“)"><input type="checkbox" ${o.boegen ? 'checked' : ''} onchange="Workflows.betriebMailOption('boegen', this.checked)"> Durchsichtsbögen (PDF) anhängen</label>
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer" title="Checkliste als PDF zum Ankreuzen an den Entwurf des Betriebs hängen: je Azubi die offenen Punkte, dazu die regelmäßigen Prüfpunkte. Nur zur Unterstützung – muss nicht zurückgesendet werden."><input type="checkbox" ${o.checkliste !== false ? 'checked' : ''} onchange="Workflows.betriebMailOption('checkliste', this.checked)"> Checkliste zum Abhaken (PDF)</label>` : ''}
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer" title="Jeder Azubi mit hinterlegter E-Mail-Adresse bekommt einen eigenen Entwurf – nur mit dem eigenen Ergebnis${d.isDone ? ' und dem eigenen Bogen' : ''}. Der Betrieb erhält seine E-Mail ohne Kopie an die Azubis."><input type="checkbox" ${o.azubis !== false ? 'checked' : ''} onchange="Workflows.betriebMailOption('azubis', this.checked)"> Eigene E-Mail je Azubi</label>
    </div>${d.isDone ? `<div id="mailArten">${this._auswahlSchlank('arten') ? '' : this._mailArtenHtml()}</div><div id="nachholOption">${this._auswahlSchlank('nachholung') ? '' : this._nachholOptionHtml(d.terminId)}</div>` : ''}`;
  },
  // ── Nachholung für Abwesende: Datum, Form und Ort für die Nachhol-Schreiben ──
  // Eine Zeile unter den Optionen (E-Mail-Arbeitsliste und Dialog „Nachhol-
  // Aufforderung“). Gespeichert am Termin (App.nachholungSetzen) – gilt für alle
  // Kollegen, für E-Mail an Betrieb und Azubi und für den Brief. Ein angelegter
  // Nachholtermin gibt Datum und Ort vor, bis hier etwas anderes eingetragen wird.
  // Abwesende des eigenen Amts (Azubis fremder Ämter laufen über die Übergabe an ihr Amt
  // und stehen nicht in der E-Mail-Liste)
  _nachholOffen(terminId) {
    return App.query(`SELECT s.zustaendiges_amt FROM kontrollergebnisse ke JOIN schueler s ON s.id=ke.schueler_id
      WHERE ke.kontrolltermin_id=? AND ke.anwesend=0 AND COALESCE(ke.ergebnis,'')='' AND COALESCE(ke.heft_form,'')!='digital_offen'`, [terminId]).filter(s => !App.istFremdesAmt(s)).length;
  },
  _nachholOptionHtml(terminId) {
    const n = App.nachholung(terminId);
    const offen = this._nachholOffen(terminId);
    const istTermin = App.nachholIstTermin(n);
    const quelle = n.quelle === 'termin' ? `aus dem angelegten Nachholtermin (${esc(formatDate(n.termin.datum))})`
      : n.quelle === 'eingabe' ? (n.abweichend ? `<span style="color:var(--clr-amber);font-weight:600">weicht vom angelegten Nachholtermin am ${esc(formatDate(n.termin.datum))} ab</span> · <a href="#" onclick="event.preventDefault();Workflows.nachholOption('datum', '')">Termin übernehmen</a>` : 'von Hand eingetragen')
      : `Vorschlag: Standardfrist (${App.wvFristTage('nachholung_abwesend')} Tage)`;
    const terminLink = n.termin
      ? ` · <a href="#" onclick="event.preventDefault();App.closeModal();TerminSeite.oeffnen(${n.termin.id})" title="Termin-Seite des Nachholtermins">Nachholtermin öffnen</a>`
      : (offen ? ` · <a href="#" onclick="event.preventDefault();Workflows.nachholterminAusOption()" title="Legt für die am Kontrolltag abwesenden Azubis einen Termin an diesem Datum an (wie Nachbereitung → „Nachholtermin anlegen“)">↻ als Nachholtermin anlegen</a>` : '');
    return `<div class="nachhol-option" role="group" aria-label="Nachholung für abwesende Azubis">
      <strong>Nachholung</strong>
      <label title="Datum, das in den Nachhol-Aufforderungen steht: mit „persönlich“ allein der Nachholtermin („am …“), sonst die Frist („bis spätestens …“). Die offenen Wiedervorlagen der Abwesenden folgen dem Datum.">${istTermin ? 'Termin am' : 'Frist bis'}
        <input type="date" class="form-control" id="nachholDatum" value="${esc(n.datum)}" aria-label="${istTermin ? 'Nachholtermin am' : 'Nachreichen bis'}" onchange="Workflows.nachholOption('datum', this.value)"></label>
      <span class="nachhol-formen" role="group" aria-label="Form der Nachreichung">Form
        ${App.NACHHOL_FORMEN.map(([k, l]) => `<label title="${k === 'email' ? 'Als PDF per E-Mail an das Postfach der Ausbildungsberatung' : k === 'post' ? 'Per Post an die Adresse der Ausbildungsberatung' : 'Persönlich vorlegen – allein gewählt gilt das Datum als Nachholtermin'}"><input type="checkbox" class="nachhol-form" value="${k}" ${n.formen.includes(k) ? 'checked' : ''} onchange="Workflows.nachholOption('form')"> ${esc(l)}</label>`).join('')}
      </span>
      <label title="Wo und wann das Heft persönlich vorgelegt wird, z. B. „10 Uhr, Edith-Stein-Schule, Raum 12“. Steht in Klammern bei „persönlich“ bzw. hinter dem Termin. Leer lassen, wenn nichts dazu gesagt werden soll. Ist „persönlich“ nicht angehakt, hakt eine Eingabe es an.">Ort / Uhrzeit
        <input type="text" class="form-control${n.formen.includes('persoenlich') ? '' : ' nachhol-ort-ruht'}" id="nachholOrt" maxlength="${App.NACHHOL_ORT_MAX}" value="${esc(n.ort)}" placeholder="${n.formen.includes('persoenlich') ? 'freiwillig' : 'für die persönliche Vorlage'}" aria-label="Ort und Uhrzeit der persönlichen Vorlage" onchange="Workflows.nachholOption('ort', this.value)"></label>
      ${!n.formen.includes('persoenlich') && n.ort ? '<span class="nachhol-ort-hinweis">steht nur mit „persönlich“ im Text</span>' : ''}
      <span class="nachhol-stand">${offen ? `${offen} Azubi${offen === 1 ? '' : 's'} abwesend` : 'niemand abwesend'} · ${quelle}${terminLink}</span>
      <div class="nachhol-satz" id="nachholSatz" title="So steht es in der E-Mail an den Betrieb (Vorlage „Nachhol-Aufforderung“)">„${esc(App.nachreichSatz(n, 'betrieb'))}“</div>
    </div>`;
  },
  // feld: 'datum' ('' = wieder automatisch) · 'form' (liest die Häkchen) · 'ort'
  nachholOption(feld, wert) {
    const d = this._individualData;
    const terminId = (d && d.terminId) || (this._nachholung && this._nachholung.terminId);
    if (!terminId) return;
    if (feld === 'datum') {
      if (wert && !/^\d{4}-\d{2}-\d{2}$/.test(wert)) return App.toast('Bitte ein gültiges Datum eintragen', 'warning');
      App.nachholungSetzen(terminId, { datum: wert || '' });
    } else if (feld === 'form') {
      const formen = [...document.querySelectorAll('#nachholOption .nachhol-form')].filter(c => c.checked).map(c => c.value);
      if (!formen.length) App.toast('Mindestens eine Form der Nachreichung – es gilt wieder die Vorgabe', 'info');
      App.nachholungSetzen(terminId, { formen });
    } else if (feld === 'ort') {
      // Ort und Uhrzeit gehören zur persönlichen Vorlage: wer etwas einträgt,
      // meint sie – der Haken „persönlich“ kommt dazu (vorher war das Feld ohne
      // den Haken gesperrt, ohne dass man sah, warum)
      const formen = App.nachholung(terminId).formen;
      const dazu = String(wert || '').trim() && !formen.includes('persoenlich');
      App.nachholungSetzen(terminId, dazu ? { ort: wert, formen: [...formen, 'persoenlich'] } : { ort: wert || '' });
      if (dazu) App.toast('„Persönlich“ ist jetzt mit angehakt – Ort und Uhrzeit gehören zur persönlichen Vorlage', 'info');
    }
    const angeglichen = App.nachholWvAngleichen(terminId);
    if (angeglichen) App.toast(`${angeglichen} Wiedervorlage${angeglichen === 1 ? '' : 'n'} der Abwesenden auf ${formatDate(App.nachholung(terminId).datum)} gestellt`, 'info');
    this._nachholAuffrischen(terminId);
  },
  _nachholAuffrischen(terminId) {
    // Das Neuzeichnen entfernt das Feld, das gerade den Fokus hat – der Browser
    // meldet dabei noch einmal „geändert“; dieser zweite Aufruf zeichnet nicht erneut
    if (this._nachholZeichnet) return;
    this._nachholZeichnet = true;
    try {
      const box = document.getElementById('nachholOption');
      if (box) {
        const akt = document.activeElement;
        const fokus = akt && box.contains && box.contains(akt) ? (akt.id ? '#' + akt.id : (akt.value ? `.nachhol-form[value="${akt.value}"]` : '')) : '';
        box.innerHTML = this._nachholOptionHtml(terminId);
        if (fokus) { try { const neu = box.querySelector(fokus); if (neu && !neu.disabled) neu.focus({ preventScroll: true }); } catch(e) {} }
      }
    } finally { this._nachholZeichnet = false; }
    const d = this._individualData;
    if (d && d.terminId === terminId) {
      // schon erzeugte Nachhol-Entwürfe tragen noch den alten Text
      const nach = (t) => t === 'nachholung' || t === 'azubi_nachholung';
      d.betriebe.forEach((g, idx) => {
        if (nach(this._betriebVorlageFuer(idx))) this._vorlageVeraltet(d.status[idx]);
        g.azubis.forEach((a, ai) => { if (nach(this._azubiVorlageFuer(idx, ai))) this._vorlageVeraltet(d.statusAzubi[idx + '_' + ai]); });
      });
      const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = this._betriebMailListeHtml();
      const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
    }
    try { if (typeof TerminSeite !== 'undefined' && App.currentView === 'termin') TerminSeite.render(); } catch(e) {}
  },
  nachholterminAusOption() {
    const d = this._individualData;
    const terminId = (d && d.terminId) || (this._nachholung && this._nachholung.terminId);
    if (!terminId || typeof PlanungHandler === 'undefined') return;
    const datum = App.nachholung(terminId).datum;
    const r = PlanungHandler._nachholterminAnlegen(terminId, datum);
    if (!r.ok) return App.toast(r.grund, 'warning');
    App.toast(`Nachholtermin am ${formatDate(datum)} mit ${r.anzahl} Azubi(s) angelegt`, 'success');
    this._nachholAuffrischen(terminId);
  },
  _betriebMailFussHtml() {
    const d = this._individualData; if (!d) return '';
    const mit = d.betriebe.filter((g, idx) => g.email && this._betriebMailInAuswahl(idx)).length;
    const offen = this._betriebMailOffen();
    const anAzubis = this._azubiMailEmpfaenger().length;
    if (!mit && !anAzubis) return this._mailArtenAlle() ? '' : '<span class="mail-fuss-fertig">Keine E-Mail in der gewählten Art</span>';
    // Hauptweg: ZIP mit Outlook-Entwürfen (keine Längengrenze, Bögen als
    // Anhang); „Nächste öffnen“ (mailto) bleibt als zweiter Weg
    const u = this._zipUmfang(), n = u.betriebe.length + u.azubis.length;
    const wen = [u.betriebe.length ? `${u.betriebe.length} Betrieb${u.betriebe.length === 1 ? '' : 'e'}` : '', u.azubis.length ? `${u.azubis.length} Azubi${u.azubis.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + ');
    const fertig = !offen.length && mit && !u.teil;
    const zipKnopf = typeof PizZip !== 'undefined' && n
      ? `<button class="btn ${fertig ? 'btn-secondary' : 'btn-primary'}" onclick="Workflows.betriebMailsAlsZip()" title="Je Empfänger eine .eml-Datei mit Betreff, Text${d.isDone ? ' und Durchsichtsbögen' : ''} – entpacken, doppelklicken, in Outlook senden">⬇ ${u.teil ? 'Noch offene' : fertig ? 'Noch einmal alle' : 'Alle'} als Outlook-Entwürfe (ZIP): ${wen}</button>`
      : '';
    const wege = [
      offen.length ? { label: `✉︎ Nächste einzeln öffnen (${esc(offen[0].g.name)})`, onclick: 'Workflows._naechsteBetriebMail()', title: 'Über den E-Mail-Link: nur Text, ohne Bögen' } : null,
      u.teil ? { label: '⬇ Alle noch einmal als ZIP', onclick: 'Workflows.betriebMailsAlsZip(true)', title: 'Auch die schon erzeugten – etwa nach einer Änderung an Signatur oder Vorlage' } : null,
    ].filter(Boolean);
    const menue = wege.length ? App.menue('⋯', wege, 'Weitere Wege für die ganze Liste', 'klein oben') : '';
    const text = mit && !offen.length ? `<span class="mail-fuss-fertig">✓ Alle ${mit} E-Mails an Betriebe erledigt${this._mailArtenAlle() ? '' : ` (${esc(this._mailArtenText())})`}</span>` : '';
    return zipKnopf + menue + text;
  },
  // Alle E-Mails eines Termins als .eml-Entwürfe in einer ZIP-Datei: je Betrieb
  // Empfänger, Betreff, Text und (nach der Kontrolle) die Durchsichtsbögen der
  // genannten Azubis als PDF – und je Azubi mit E-Mail-Adresse ein EIGENER
  // Entwurf (nur das eigene Ergebnis, nur der eigene Bogen), niemand in Kopie. Outlook (klassisch) öffnet .eml mit „X-Unsent: 1“
  // als neuen Entwurf mit „Senden“ – ohne mailto-Grenze, ohne Zwischenablage.
  // Ohne „alle“ nur die noch offenen (auch die nach einem Vorlagenwechsel
  // überholten); ist nichts mehr offen, noch einmal alle.
  _zipUmfang(alle) {
    const d = this._individualData;
    const betriebe = d.betriebe.map((g, idx) => ({ g, idx })).filter(x => x.g.email && this._betriebMailInAuswahl(x.idx));
    const azubis = this._azubiMailEmpfaenger();
    const offen = (s) => !s || s.veraltet;
    const oB = betriebe.filter(x => offen(d.status[x.idx])), oA = azubis.filter(x => offen(d.statusAzubi[x.idx + '_' + x.ai]));
    const teil = !alle && (oB.length || oA.length) && (oB.length < betriebe.length || oA.length < azubis.length);
    return { betriebe: teil ? oB : betriebe, azubis: teil ? oA : azubis, teil: !!teil };
  },
  betriebMailsAlsZip(alle) {
    const d = this._individualData; if (!d) return;
    if (typeof PizZip === 'undefined') return App.toast('ZIP-Bibliothek nicht geladen', 'error');
    const umfang = this._zipUmfang(alle);
    const mit = umfang.betriebe, azubiMails = umfang.azubis;
    const drin = new Set(mit.map(x => x.idx));
    const auswahl = this._mailArtenAlle() ? '' : this._mailArtenText();
    if (!mit.length && !azubiMails.length) return App.toast(!d.isDone || this._mailArtenAlle() ? 'Kein Betrieb und kein Azubi mit E-Mail-Adresse' : auswahl ? `Keine E-Mail in der Auswahl (${auswahl})` : 'Keine Art von E-Mails gewählt', 'warning');
    const zip = new PizZip();
    let pdfs = 0, listen = 0, anBetriebe = 0, anAzubis = 0;
    const fehlend = [];
    const bogen = this._bogenQuelle();
    d.betriebe.forEach((g, idx) => {
      const nr = String(idx + 1).padStart(2, '0');
      // 1) Der Betrieb: alle seine Azubis, alle ihre Bögen – OHNE Kopie an die Azubis
      if (drin.has(idx)) {
        const e = this._betriebEntwurf(idx, bogen);
        if (e) {
          zip.file(this._zipName(zip, [nr, 'Betrieb', g.name], 'eml'), e.eml);
          pdfs += e.boegen; listen += e.anhaenge.length - e.boegen; anBetriebe++;
          e.fehlend.forEach(n => fehlend.push(n));
          const erstesMal = !d.status[idx];
          this._versandBetrieb(idx, 'entwurf');
          if (erstesMal) this._betriebVersandVermerken(e.m, 'Entwurf (.eml) erzeugt');
        }
      }
      // 2) Je Azubi mit E-Mail-Adresse ein eigener Entwurf: nur das eigene
      //    Ergebnis, nur der eigene Bogen (kein Azubi sieht die Rückläufer der anderen)
      azubiMails.filter(x => x.idx === idx).forEach(({ ai, a }) => {
        const b = bogen(a);
        const m = this._azubiMailInhalt(idx, ai, b ? [App.emlAnhangName(b.name)] : []); if (!m) return;
        zip.file(this._zipName(zip, [nr, 'Azubi', a.nachname, a.vorname], 'eml'), App.emlErzeugen({ to: m.to, subject: m.betreff, body: m.body, html: m.html, anhaenge: b ? [b] : [] }));
        if (b) pdfs++;
        anAzubis++;
        this._versandAzubi(idx, ai, 'entwurf');
      });
    });
    zip.file('LIESMICH.txt', [
      'E-Mail-Entwürfe der Berichtsheftkontrolle',
      '',
      `Termin: ${d.t.ctx.datum}${d.t.ctx.schule ? ' – ' + d.t.ctx.schule : ''}`,
      ...(auswahl ? [`Auswahl: nur ${auswahl} – die übrigen E-Mails dieses Termins sind in dieser Datei nicht enthalten.`] : []),
      ...(umfang.teil ? ['Nur die noch offenen E-Mails – was schon erzeugt oder verschickt war, fehlt hier.'] : []),
      `${anBetriebe} Entwürfe an Betriebe, ${anAzubis} Entwürfe an Auszubildende, ${pdfs} Durchsichtsbögen als Anhang${listen ? `, ${listen} Checklisten zum Abhaken (nur zur Unterstützung, keine Rücksendung)` : ''}`,
      '',
      'Dateinamen: „NN_Betrieb_…“ geht an den Betrieb (alle seine Auszubildenden), „NN_Azubi_…“ an eine einzelne',
      'Auszubildende oder einen einzelnen Auszubildenden (nur das eigene Ergebnis, nur der eigene Bogen).',
      'Niemand steht in Kopie – bitte keine Empfänger zusammenlegen.',
      '',
      'So geht es weiter:',
      '1. Diese ZIP-Datei entpacken (Rechtsklick → „Alle extrahieren“).',
      '2. Jede .eml-Datei doppelklicken: Outlook öffnet sie als neuen Entwurf mit Empfänger, Betreff, Text und Anhängen.',
      '3. Prüfen, bei Bedarf ergänzen, „Senden“.',
      '',
      'Öffnet Outlook die Datei nur zum Lesen (ohne „Senden“), in der Berichtsheftkontrolle den Weg „Öffnen“ je Betrieb nutzen.',
      `Erzeugt am ${new Date().toLocaleString('de-DE')} von ${App.currentUser || ''}`,
    ].join('\r\n'));
    const bytes = zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
    App.downloadBlob(bytes, App.safeFilename(['E-Mails_Betriebe', d.auswahl ? 'Auswahl' : '', d.t.ctx.schule, d.t.termin.geplant_datum].filter(Boolean), 'zip'), 'application/zip');
    this._nachbereitungMelden(d.terminId);
    const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = this._betriebMailListeHtml();
    const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
    App.toast(`ZIP erzeugt${auswahl ? ` (nur ${auswahl})` : ''}: ${anBetriebe} Entwürfe an Betriebe${anAzubis ? `, ${anAzubis} eigene Entwürfe an Azubis` : ''}${pdfs ? `, ${pdfs} Durchsichtsbögen` : ''} – entpacken, .eml doppelklicken, in Outlook senden`, 'success', 10000);
    if (fehlend.length) App.toast(`Bogen nicht erzeugt für: ${fehlend.join(', ')} – diese Bögen einzeln über „Bögen (PDF)“ erzeugen und von Hand anhängen.`, 'warning', 15000);
  },
  // Freier Dateiname in der ZIP: zwei Azubis mit gleichem Namen überschrieben sich sonst
  _zipName(zip, teile, ext) {
    let name = App.safeFilename(teile, ext);
    for (let i = 2; zip.file(name); i++) name = App.safeFilename([...teile, String(i)], ext);
    return name;
  },
  // Durchsichtsbogen je Azubi als Anhang ({ name, bytes }) – null ohne Ergebnis
  // (abwesend, digital offen: es gibt noch nichts zu zeigen) oder wenn die
  // Option „Bögen anhängen“ aus ist; ein Fehler beim Erzeugen wird gemeldet,
  // nicht verschluckt (Feldfall: Bögen fehlten in der Betriebs-E-Mail)
  _bogenQuelle() {
    const d = this._individualData;
    const mitBogen = !!(d && d.isDone && d.opts.boegen !== false && typeof PDFExport !== 'undefined' && PDFExport.bogenBytes);
    const f = (a) => {
      if (!mitBogen || !a.ke || !a.ke.ergebnis) return null;
      try { return PDFExport.bogenBytes(d.terminId, a.id) || null; } catch(e) { console.warn('Bogen für Anhang:', e); return null; }
    };
    f.erwartet = (a) => mitBogen && !!(a.ke && a.ke.ergebnis);
    return f;
  },
  // Entwurf (.eml) an EINEN Betrieb: Text- und HTML-Fassung, alle Bögen seiner
  // bewerteten Azubis, Anlagenliste in beiden Fassungen
  _betriebEntwurf(idx, bogen) {
    const d = this._individualData; const g = d && d.betriebe[idx];
    if (!g || !g.email) return null;
    bogen = bogen || this._bogenQuelle();
    const anhaenge = [], fehlend = [];
    // Bögen in der Reihenfolge der gewählten Gliederung (Klasse/Fachrichtung)
    this._gegliedert(g.azubis, d.opts.gliederung).forEach(a => {
      const b = bogen(a);
      if (b) anhaenge.push(b);
      else if (bogen.erwartet && bogen.erwartet(a)) fehlend.push(a.vorname + ' ' + a.nachname);
    });
    // Checkliste zum Abhaken (nur nach der Kontrolle, Option „Checkliste anhängen“)
    if (d.isDone && d.opts.checkliste !== false) {
      try { const c = this.checklisteBytes(idx); if (c) anhaenge.push(c); } catch(e) { console.warn('Checkliste:', e); fehlend.push('Checkliste'); }
    }
    const m = this._betriebMailInhalt(idx, anhaenge.map(b => App.emlAnhangName(b.name)));
    if (!m) return null;
    const boegen = anhaenge.filter(b => !/^Checkliste_/.test(b.name)).length;
    return { m, anhaenge, boegen, fehlend, eml: App.emlErzeugen({ to: g.email, subject: m.betreff, body: m.body, html: m.html, anhaenge }) };
  },
  // ── Checkliste für den Betrieb (PDF mit Formularfeldern) ──
  // Je Azubi die offenen Punkte mit Kästchen und Feld „erledigt am“, dazu die
  // regelmäßigen Prüfpunkte als Raster (Zeile = Prüfpunkt, Spalte = Azubi).
  // Nur zur Unterstützung – keine Rücksendung, nichts kommt zurück ins Tool.
  CHECKLISTE_PRUEFPUNKTE: [
    'Für jeden Arbeitstag ein Tagesbericht, Tätigkeiten vollständig',
    'Berufsschul- und ÜBA-Themen eingetragen',
    'Wetterbeobachtungen eingetragen',
    'Datum und Kalenderwoche richtig',
    'Jede Woche von der/dem Auszubildenden unterschrieben',
    'Jede Woche von der Ausbilderin / dem Ausbilder unterschrieben (§ 14 Abs. 2 BBiG)',
    'Fehlzeiten (Krankheit, Urlaub, Berufsschule) eingetragen',
    'Teil 1.1: Ausbildungsplan vorhanden, geführt und unterschrieben',
    'Teil 1.5: Bescheinigungen der überbetrieblichen Ausbildung und Zusammenstellung vorhanden',
  ],
  CHECKLISTE_HINWEIS: 'Nur zu Ihrer Unterstützung: Mit dieser Checkliste behalten Sie die Nacharbeit im Blick. Die Kästchen lassen sich am Bildschirm (PDF-Programm) oder ausgedruckt ankreuzen. Die Checkliste muss nicht zurückgesendet werden – maßgeblich sind die E-Mail und die Durchsichtsbögen.',
  checklisteBytes(idx) {
    const d = this._individualData; const g = d && d.betriebe[idx];
    if (!g || !window.jspdf) return null;
    const J = window.jspdf;
    const doc = new J.jsPDF('p', 'mm', 'a4');
    const INK = [42, 38, 35], GELB = [255, 252, 0], WARM = [242, 240, 239], LINIE = [201, 197, 193], LEISE = [86, 82, 78];
    const GRUEN = [63, 107, 10];
    const LM = 15, RM = 195, B = RM - LM, UNTEN = 280;
    const t = d.t, datum = t.ctx.datum, ortText = this._ortText(t.ctx);
    // Reihenfolge und Zwischenüberschriften wie in der E-Mail (Option „Azubis“)
    const gruppen = this._gliedern(g.azubis, d.opts && d.opts.gliederung);
    const gegliedert = gruppen.length > 1;
    const staende = [];
    gruppen.forEach(gr => gr.azubis.forEach((a, i) => staende.push({ a, s: this._azubiStand(a), gruppe: gegliedert && i === 0 ? `${gr.label} · ${gr.azubis.length} ${gr.azubis.length === 1 ? 'Auszubildende/r' : 'Auszubildende'}` : '' })));
    // bedarf = Platz, der unter der Überschrift noch frei sein muss – sonst
    // stünde sie allein am Seitenende
    const gruppenkopf = (text, bedarf) => {
      platz(bedarf || 26);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...INK);
      doc.text(doc.splitTextToSize(text, B)[0], LM, y + 1);
      doc.setDrawColor(...INK); doc.setLineWidth(0.4); doc.line(LM, y + 2.6, RM, y + 2.6);
      y += 7;
    };
    let nFeld = 0;
    const kaestchen = (x, y, name) => {
      const cb = new J.AcroFormCheckBox();
      cb.fieldName = name || ('k' + (++nFeld)); cb.x = x; cb.y = y; cb.width = 4.5; cb.height = 4.5;
      cb.appearanceState = 'Off'; cb.value = 'Off'; cb.borderColor = INK;
      doc.addField(cb);
      doc.setDrawColor(...INK); doc.setLineWidth(0.3); doc.rect(x, y, 4.5, 4.5);
    };
    const feld = (x, y, w, name) => {
      const tf = new J.AcroFormTextField();
      tf.fieldName = name || ('t' + (++nFeld)); tf.x = x; tf.y = y; tf.width = w; tf.height = 5.5; tf.fontSize = 9;
      doc.addField(tf);
      doc.setDrawColor(...LINIE); doc.setLineWidth(0.3); doc.line(x, y + 5.5, x + w, y + 5.5);
    };
    let logo = null;
    try { logo = typeof PDFExport !== 'undefined' && PDFExport._logoDataUrl ? PDFExport._logoDataUrl() : null; } catch(e) {}
    const kopf = (erste) => {
      let y = 12;
      if (logo) { try { doc.addImage(logo, 'PNG', LM, y, 42, 12); } catch(e) {} }
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...LEISE);
      doc.text(['Regierungspräsidium Freiburg', 'Ausbildungsberatung Grüne Berufe'], RM, y + 4, { align: 'right' });
      y += 15;
      doc.setFillColor(...GELB); doc.rect(LM, y, B, 1.2, 'F');
      y += 7;
      if (!erste) { doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK); doc.text('Checkliste Berichtsheft – ' + g.name + ' (Fortsetzung)', LM, y); return y + 6; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...INK);
      doc.text('Checkliste Berichtsheft', LM, y + 2);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      y += 8;
      doc.text(doc.splitTextToSize(`${g.name} · Durchsicht am ${datum}${ortText}`, B), LM, y);
      y += 6;
      // Hinweis: nur Unterstützung, keine Rücksendung
      const zeilen = doc.splitTextToSize(this.CHECKLISTE_HINWEIS, B - 10);
      const h = zeilen.length * 4.2 + 5;
      doc.setFillColor(...WARM); doc.rect(LM, y, B, h, 'F');
      doc.setFillColor(...INK); doc.rect(LM, y, 1.5, h, 'F');
      doc.setFontSize(9); doc.setTextColor(...INK);
      doc.text(zeilen, LM + 5, y + 4.8);
      return y + h + 8;
    };
    let y = kopf(true);
    const platz = (h) => { if (y + h > UNTEN) { doc.addPage(); y = kopf(false); return true; } return false; };
    const ueberschrift = (text) => {
      platz(16);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK);
      doc.text(text, LM, y); y += 1.8;
      doc.setFillColor(...GELB); doc.rect(LM, y, B, 0.8, 'F'); y += 6;
    };
    // 1) Nacharbeit je Azubi
    ueberschrift('1. Nacharbeit aus der Durchsicht');
    const TX = LM + 8, TW = RM - 38 - TX;
    staende.forEach(({ a, s, gruppe }, ai) => {
      if (gruppe) gruppenkopf(gruppe);
      const kopfAzubi = (fortsetzung) => {
        platz(16);
        doc.setFillColor(...INK); doc.rect(LM, y, B, 7, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(255, 255, 255);
        doc.text(s.name + (s.lehrjahr ? ' · ' + s.lehrjahr : '') + (fortsetzung ? ' (Fortsetzung)' : ''), LM + 2.5, y + 4.8);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
        const rechts = s.art === 'ok' ? 'In Ordnung' : s.art === 'maengel' ? `Mängel · Nachweis bis ${s.frist}` : `Offen · bis ${s.frist}`;
        doc.text(rechts, RM - 2.5, y + 4.8, { align: 'right' });
        y += 10;
      };
      kopfAzubi(false);
      if (!s.nachzuholen.length) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRUEN);
        doc.text('Keine Nacharbeit aus dieser Durchsicht.', TX, y + 1); y += 8;
        return;
      }
      // Spaltenzeile unter dem Namensbalken
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...LEISE);
      doc.text('Was ist nachzuholen? (ankreuzen, wenn erledigt)', TX, y + 0.5); doc.text('erledigt am', RM - 28, y + 0.5);
      y += 5.5;
      s.nachzuholen.forEach((z, pi) => {
        doc.setFontSize(9.5);
        const zl = doc.splitTextToSize(z, TW);
        const h = Math.max(7, zl.length * 4.3 + 3);
        if (platz(h)) kopfAzubi(true);
        kaestchen(LM + 1.5, y - 1, `azubi${ai + 1}_punkt${pi + 1}`);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK);
        doc.text(zl, TX, y + 2.4);
        feld(RM - 28, y - 1.5, 28, `azubi${ai + 1}_punkt${pi + 1}_erledigt`);
        y += h;
        doc.setDrawColor(...WARM); doc.setLineWidth(0.2); doc.line(LM, y - 2, RM, y - 2);
      });
      y += 4;
    });
    // 2) Regelmäßige Prüfpunkte: Zeile = Prüfpunkt, Spalte = Azubi (je Block bis 5)
    y += 2;
    ueberschrift('2. Regelmäßig prüfen – bei jeder Durchsicht im Betrieb');
    const N = 5, LBW = 82;
    // je Klasse/Fachrichtung eigene Blöcke (ohne Gliederung: eine Gruppe)
    const bloecke = [];
    let basis = 0;
    gruppen.forEach(gr => {
      for (let i = 0; i < gr.azubis.length; i += N) bloecke.push({ start: basis + i, bis: basis + Math.min(i + N, gr.azubis.length), kopf: gegliedert && i === 0 ? gr.label : '' });
      basis += gr.azubis.length;
    });
    for (const block of bloecke) {
      const start = block.start;
      const teil = staende.slice(start, block.bis);
      if (block.kopf) gruppenkopf(block.kopf, 7 + 14 + 9 * 4);
      const SW = (B - LBW) / teil.length;
      const hKopf = 14, hZeile = 9;
      platz(hKopf + hZeile * 2);
      const kopfRaster = () => {
        doc.setFillColor(...WARM); doc.rect(LM, y, B, hKopf, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...INK);
        doc.text('Prüfpunkt', LM + 2, y + 6.8);
        teil.forEach(({ a }, i) => {
          const x = LM + LBW + i * SW;
          const lj = this._ljZahl(a);
          const name = doc.splitTextToSize(a.nachname + ', ' + a.vorname, SW - 2).slice(0, 2).concat(lj ? [lj + '. Lj.'] : []);
          doc.text(name, x + SW / 2, y + 4.3, { align: 'center' });
        });
        y += hKopf;
      };
      kopfRaster();
      this.CHECKLISTE_PRUEFPUNKTE.forEach((pp, pi) => {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
        const zl = doc.splitTextToSize(pp, LBW - 4);
        const h = Math.max(hZeile, zl.length * 3.8 + 3.5);
        if (platz(h)) kopfRaster();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...INK);
        doc.text(zl, LM + 2, y + 4.6);
        teil.forEach((x, i) => kaestchen(LM + LBW + i * SW + SW / 2 - 2.25, y + h / 2 - 2.25, `pruefen_${start + i + 1}_${pi + 1}`));
        doc.setDrawColor(...LINIE); doc.setLineWidth(0.2); doc.line(LM, y + h, RM, y + h);
        y += h;
      });
      y += 6;
    }
    // Fußzeile je Seite
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      doc.setFillColor(...GELB); doc.rect(LM, 287, B, 0.6, 'F');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...LEISE);
      doc.text('Nur zur Unterstützung – keine Rücksendung erforderlich · erstellt am ' + new Date().toLocaleDateString('de-DE'), LM, 291);
      doc.text(`Seite ${i} von ${n}`, RM, 291, { align: 'right' });
    }
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    return { name: `Checkliste_Nacharbeit_${g.name}_${String(t.termin.geplant_datum || '').replace(/-/g, '')}.pdf`, bytes };
  },
  // Ein einzelner Entwurf mit Bögen – für einen Betrieb, ohne alle zu packen
  betriebEntwurfLaden(idx) {
    const d = this._individualData; if (!d) return;
    const e = this._betriebEntwurf(idx);
    if (!e) return App.toast('Keine E-Mail-Adresse', 'warning');
    App.downloadBlob(e.eml, App.safeFilename(['Betrieb', e.m.g.name, d.t.termin.geplant_datum], 'eml'), 'message/rfc822');
    const erstesMal = !d.status[idx];
    this._versandBetrieb(idx, 'entwurf');
    if (erstesMal) this._betriebVersandVermerken(e.m, 'Entwurf (.eml) erzeugt');
    this._nachbereitungMelden(d.terminId);
    this._betriebMailZeileAuffrischen(idx);
    const liste = e.anhaenge.length > e.boegen;
    App.toast(`Entwurf für ${e.m.g.name}${e.boegen ? ` mit ${e.boegen} ${e.boegen === 1 ? 'Bogen' : 'Bögen'}` : ''}${liste ? `${e.boegen ? ' und' : ' mit'} Checkliste` : ''} gespeichert – Datei doppelklicken, in Outlook senden`, 'success', 8000);
    if (e.fehlend.length) App.toast(`Bogen nicht erzeugt für: ${e.fehlend.join(', ')}`, 'warning', 12000);
  },
  // Entwurf der eigenen E-Mail eines Azubis mit dem eigenen Bogen
  azubiEntwurfLaden(idx, ai) {
    const d = this._individualData; if (!d) return;
    const a = d.betriebe[idx].azubis[ai], b = this._bogenQuelle()(a);
    const m = this._azubiMailInhalt(idx, ai, b ? [App.emlAnhangName(b.name)] : []); if (!m) return;
    App.downloadBlob(App.emlErzeugen({ to: m.to, subject: m.betreff, body: m.body, html: m.html, anhaenge: b ? [b] : [] }),
      App.safeFilename(['Azubi', a.nachname, a.vorname, d.t.termin.geplant_datum], 'eml'), 'message/rfc822');
    this._versandAzubi(idx, ai, 'entwurf');
    this._betriebMailZeileAuffrischen(idx);
    App.toast(`Entwurf für ${a.vorname} ${a.nachname}${b ? ' mit Bogen' : ''} gespeichert – Datei doppelklicken, in Outlook senden`, 'success', 8000);
  },
  // Nach jedem Versand: sind alle Schritte erledigt, gilt der Termin als nachbereitet
  _nachbereitungMelden(terminId) {
    try { if (App.nachbereitungPruefen(terminId)) App.toast('Alle Schritte erledigt – der Termin ist nachbereitet', 'success', 6000); } catch(e) {}
    try { if (typeof TerminSeite !== 'undefined' && TerminSeite.istOffen(terminId)) TerminSeite.render(); } catch(e) {}
  },
  // ── Eigene E-Mail je Azubi (Datenschutz) ──
  // Bisher standen alle Azubis eines Betriebs in Kopie der Betriebs-Mail und
  // sahen so Ergebnisse, Mängel und Bögen der anderen. Jetzt bekommt jeder
  // Azubi mit hinterlegter Adresse einen eigenen Entwurf.
  _azubiMailAdresse(a) {
    const e = String((a && a.email) || '').trim();
    return e.includes('@') ? e : '';
  },
  // Azubis des Termins mit eigener E-Mail: [{ idx, ai, a, to }] – nicht, wenn
  // die Option aus ist oder die Adresse die des Betriebs ist (der bekommt sie schon)
  _azubiMailEmpfaenger() {
    const d = this._individualData; if (!d || (d.opts && d.opts.azubis === false)) return [];
    const out = [];
    d.betriebe.forEach((g, idx) => g.azubis.forEach((a, ai) => {
      const to = this._azubiMailAdresse(a);
      if (!to || App.emailListe(g.email).some(x => x.toLowerCase() === to.toLowerCase())) return;
      if (!this._azubiMailInAuswahl(idx, ai)) return;
      out.push({ idx, ai, a, to });
    }));
    return out;
  },
  AZUBI_VORLAGE: { betrieb_ankuendigung: 'azubi_ankuendigung', betrieb_maengel: 'azubi_maengel', betrieb_ok: 'azubi_ok', nachholung: 'azubi_nachholung', digital_nachreichen: 'azubi_digital_nachreichen' },
  // Satz „der Betrieb ist ebenfalls informiert“ – ohne die Angaben anderer Azubis
  _azubiBetriebHinweis(g, isDone) {
    const name = String((g && g.name) || '').trim();
    const wer = `Ihr Ausbildungsbetrieb${name ? ` (${name})` : ''}`;
    return isDone ? `${wer} hat ebenfalls eine Mitteilung über das Ergebnis erhalten.` : `${wer} wurde ebenfalls über den Termin informiert.`;
  },
  // Mail-Inhalt für EINEN Azubi: nur seine eigenen Angaben
  _azubiMailInhalt(idx, ai, anlagen) {
    const d = this._individualData; if (!d) return null;
    const g = d.betriebe[idx]; const a = g && g.azubis[ai]; if (!a) return null;
    const to = this._azubiMailAdresse(a); if (!to) return null;
    const typ = this._azubiVorlageFuer(idx, ai);   // von Hand gewählt, sonst nach dem eigenen Ergebnis
    const o = d.opts || this._betriebMailOptsLaden();
    const name = this._signaturName(o);
    const nz = d.isDone ? this._nachzuholen(a) : [];
    const bem = d.isDone ? this._bemerkungFuerBetrieb(a.ke) : [];
    // anlagen = [] heißt: dieser Weg hat keinen Anhang (E-Mail-Link) – dann auch keinen versprechen
    const hatBogen = d.isDone && o.boegen !== false && a.ke && a.ke.ergebnis && (!anlagen || anlagen.length > 0);
    const ctx = this._antwortCtx({ ...d.t.ctx,
      ...(name ? { ...App.absenderCtx(name), pruefer: name } : { pruefer: '', pruefer_email: '', rp_adresse: '' }),
      azubi_anrede: `Guten Tag ${[a.vorname, a.nachname].filter(Boolean).join(' ')},`,
      ergebnis: (a.ke && a.ke.ergebnis && (this._eLbl[a.ke.ergebnis] || a.ke.ergebnis)) || '',
      nachzuholen_block: nz.length ? this.MAIL_MARKE : '',
      // „ohne Beanstandung“ hat keinen Platz für offene Hinweise (1.4, 1.6) – sie stehen vor der Bemerkung
      bemerkung_block: (typ === 'azubi_ok' && nz.length ? this.MAIL_MARKE + '\n\n' : '') + (bem.length ? bem.map((z, i) => (i === 0 ? 'Bemerkung: ' : '           ') + z).join('\n') : ''),
      bogen_hinweis: hatBogen ? 'Den Durchsichtsbogen zu Ihrem Berichtsheft finden Sie im Anhang.' : '',
      betrieb_hinweis: this._azubiBetriebHinweis(g, d.isDone),
      ...this._nachholCtx(d.terminId, typ, [a], 'azubi') });
    let { betreff, body: roh } = this._mailVorlage(typ, ctx);
    // Leere Bausteine (keine Bemerkung, kein Bogen) hinterlassen keine Lücken
    roh = roh.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    if (!name) roh = roh.replace(/\s*Mit freundlichen Grüßen\s*$/i, '').replace(/\s+$/, '') + '\n';
    const body = roh.split(this.MAIL_MARKE).join('Bitte holen Sie Folgendes nach:\n' + nz.map(z => '  → ' + z).join('\n')) + this._anlagenText(anlagen);
    const frist = d.isDone ? this._azubiStand(a).frist : '';
    const tab = nz.length ? this._mailUeberschrift('Bitte holen Sie Folgendes nach')
      + this._mailTabelle([{ titel: 'Was ist nachzuholen?' }, { titel: 'bis' }, { titel: 'Erledigt am', breite: '90px' }], nz.map(z => [{ html: this._h(z) }, { html: this._h(frist), nowrap: true }, { html: '&nbsp;' }])) : '';
    const html = this._mailHtml(betreff, roh, tab, anlagen);
    return { g, a, typ, betreff, body, html, to };
  },
  // Einzeln über den E-Mail-Link (ohne Anhang – der Bogen hängt nur am ZIP-Entwurf)
  _openAzubiEmail(idx, ai) {
    const d = this._individualData; if (!d) return;
    const m = this._azubiMailInhalt(idx, ai, []);
    if (!m) return App.toast('Keine E-Mail-Adresse', 'warning');
    const r = this.openMailto(m.to, m.betreff, m.body, '', '', { still: true }) || {};
    this._versandAzubi(idx, ai, 'link', { zwischenablage: !!r.zwischenablage });
    this._betriebMailZeileAuffrischen(idx);
    if (!r.geoeffnet) App.toast('E-Mail konnte nicht geöffnet werden – Text in der Zwischenablage', 'warning');
    else if (r.zwischenablage) App.toast('Text zu lang für den Link – er liegt in der Zwischenablage (Strg+V in Outlook)', 'info', 8000);
  },
  _azubiMailVorschau(idx, ai) {
    const pre = document.getElementById('betriebMailVorschau_' + idx); if (!pre) return;
    const kennung = 'azubi_' + ai;
    if (pre.style.display !== 'none' && pre.dataset && pre.dataset.zeigt === kennung) { pre.style.display = 'none'; return; }
    const m = this._azubiMailInhalt(idx, ai); if (!m) return;
    pre.style.whiteSpace = 'pre-wrap';
    pre.textContent = `An: ${m.to}\nBetreff: ${m.betreff}\n\n${m.body}`;
    if (pre.dataset) pre.dataset.zeigt = kennung;
    pre.style.display = '';
  },
  // Versandnachweis an den offenen Wiedervorlagen der Azubis eines Betriebs
  // (Mängelmitteilung / Nachhol-Aufforderung nach der Kontrolle)
  _betriebVersandVermerken(m, zusatz) {
    const d = this._individualData; if (!d || !d.isDone) return;
    if (!['betrieb_maengel', 'betrieb_ok', 'nachholung', 'digital_nachreichen'].includes(m.typ)) return;
    m.g.azubis.forEach(a => {
      if (!a.ke) return;
      // Je Azubi, was für IHN in der E-Mail stand: auch in einer Mängelmitteilung
      // oder Bestätigung steht für einen Abwesenden die Bitte um Nachholung
      const nachhol = this._digitalOffen(a) ? 'digital_nachreichen' : this._nachholAzubi(a) ? 'nachholung' : '';
      if (m.typ === 'betrieb_ok' && !nachhol) return;
      const typ = nachhol || (m.typ === 'nachholung' || m.typ === 'digital_nachreichen' ? m.typ : 'wv_mahnung');
      App.query("SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=? AND status IN ('offen','ueberfaellig')", [a.ke.id])
        .forEach(w => this.versandVermerken(w.id, 'email', typ, zusatz));
    });
  },
  _betriebMailListeHtml() {
    const d = this._individualData; if (!d) return '';
    const zeilen = d.betriebe.map((g, idx) => this._betriebMailZeile(g, idx)).join('');
    const weg = d.betriebe.filter((g, idx) => !this._betriebMailInAuswahl(idx)).length;
    return zeilen + (weg ? `<div class="mail-arten-rest">${weg} Betrieb${weg === 1 ? '' : 'e'} mit einer anderen Art von E-Mail ${weg === 1 ? 'ist' : 'sind'} ausgeblendet – oben unter „E-Mails für“ wieder einblenden.</div>` : '');
  },
  _betriebMailZeile(g, idx) {
    const d = this._individualData;
    const terminId = d.terminId, isDone = d.isDone;
    const st = d.status[idx];
    const eigene = new Set(this._azubiMailEmpfaenger().filter(x => x.idx === idx).map(x => x.ai));
    // Art nicht gewählt: die Zeile entfällt – außer ein Azubi dieses Betriebs
    // bekommt eine eigene E-Mail der gewählten Art (dann nur diese)
    const drin = this._betriebMailInAuswahl(idx);
    if (!drin && !eigene.size) return `<div id="betriebMail_${idx}" hidden></div>`;
    const details = g.azubis.filter((a, ai) => drin || eigene.has(ai)).map(a => {
      let x = '<strong>' + esc(a.nachname) + ', ' + esc(a.vorname) + '</strong>';
      if (a.ke?.ergebnis) x += ' → ' + esc(this._eLbl[a.ke.ergebnis] || a.ke.ergebnis);
      else if (a.ke && a.ke.anwesend === 0) x += ' → <span style="color:var(--clr-amber)">abwesend</span>';
      if (isDone) {
        const nz = this._nachzuholen(a);
        if (nz.length) x += '<div style="color:var(--clr-red);font-size:12px;padding-left:10px">' + nz.map(z => '→ ' + esc(z)).join('<br>') + '</div>';
      }
      // Eigene E-Mail an den Azubi (nur seine Angaben) – statt Kopie der Betriebs-Mail
      const ai = g.azubis.indexOf(a);
      if (eigene.has(ai)) {
        const sa = d.statusAzubi[idx + '_' + ai];
        x += `<div style="font-size:12px;padding-left:10px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <span title="Eigener Entwurf nur mit den Angaben dieses Azubis${isDone ? ' und dem eigenen Bogen (ZIP)' : ''}">✉︎ eigene E-Mail an ${esc(this._azubiMailAdresse(a))}</span>
          ${this._vorlageWahlHtml(this._azubiVorlageLabel, Object.keys(this._azubiVorlageLabel), (d.vorlageAzubi && d.vorlageAzubi[idx + '_' + ai]) || '', this.BETRIEB_VORLAGEN.includes(d.vorlageAlle) ? this.AZUBI_VORLAGE[d.vorlageAlle] : this.AZUBI_VORLAGE[this._betriebVorlageTyp({ azubis: [a] }, isDone)], `Workflows.azubiVorlageSetzen(${idx},${ai},this.value)`, `Vorlage der E-Mail an ${a.vorname} ${a.nachname}`)}
          ${sa ? `<span style="color:var(--clr-green);font-weight:600">✓ ${esc(sa.zeit)}</span>${sa.veraltet ? ' <span style="color:var(--clr-amber)">Vorlage seither geändert</span>' : ''}` : ''}
          <button class="btn btn-sm btn-secondary" style="padding:1px 7px;font-size:12px" onclick="Workflows.azubiEntwurfLaden(${idx},${ai})" title="Outlook-Entwurf (.eml) nur für diesen Azubi${isDone ? ', mit dem eigenen Bogen' : ''}" aria-label="Entwurf für ${esc(a.vorname)} ${esc(a.nachname)}">⬇ Entwurf</button>
          ${App.menue('⋯', [
            { label: 'Vorschau', onclick: `Workflows._azubiMailVorschau(${idx},${ai})` },
            { label: 'Über den E-Mail-Link öffnen', onclick: `Workflows._openAzubiEmail(${idx},${ai})`, title: 'Nur Text, ohne Bogen' },
          ], `Weitere Wege: E-Mail an ${a.vorname} ${a.nachname}`, 'klein')}
        </div>`;
      }
      return x;
    }).join('<br>');
    if (!drin) return `<div id="betriebMail_${idx}" class="mail-zeile-teil" style="padding:8px 10px;margin-bottom:6px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">
      <div style="margin-bottom:4px"><strong>${esc(g.name)}</strong> <span style="color:var(--clr-text-light)">· E-Mail an den Betrieb (${esc(this._betriebVorlageLabel[this._betriebVorlageFuer(idx)] || '')}) nicht in der Auswahl – nur die eigene E-Mail an:</span></div>
      <div style="padding-left:4px">${details}</div></div>`;
    const art = g.email
      ? this._vorlageWahlHtml(this._betriebVorlageLabel, this.BETRIEB_VORLAGEN, (d.vorlage && d.vorlage[idx]) || '', this.BETRIEB_VORLAGEN.includes(d.vorlageAlle) ? d.vorlageAlle : this._betriebVorlageTyp(g, isDone), `Workflows.betriebVorlageSetzen(${idx},this.value)`, `Vorlage der E-Mail an ${g.name}`)
      : `<span style="font-size:12px;color:var(--clr-text-light)">${esc(this._betriebVorlageLabel[this._betriebVorlageTyp(g, isDone)])}</span>`;
    const passt = g.email ? this._betriebMailPasst(idx) : true;
    const vonHand = st ? { label: '↺ Wieder als offen führen', onclick: `Workflows.versandVonHand(${idx}, false)` } : { label: '✓ Als erledigt vermerken', onclick: `Workflows.versandVonHand(${idx}, true)`, title: 'Ohne E-Mail, z.B. weil der Betrieb schon anders informiert ist' };
    const brief = { label: '✎ Als Brief', onclick: `Workflows.briefeBearbeiten(${terminId}, { nurKey: Workflows._individualData.betriebe[${idx}].key, nurIds: Workflows._individualData.auswahl ? Workflows._individualData.auswahl.ids : null })`, title: 'Brief nur für diesen Betrieb – in der Vorschau bearbeiten' };
    let status = '';
    if (st && st.veraltet) status = `<span style="color:var(--clr-green);font-weight:600">✓ ${esc(st.zeit)}</span> · <span style="color:var(--clr-amber)">Vorlage seither geändert – ${st.entwurf ? 'Entwürfe neu erzeugen' : 'erneut öffnen'}</span>`;
    else if (st && st.entwurf) status = `<span style="color:var(--clr-green);font-weight:600">✓ ${esc(st.zeit)}</span> · in Outlook öffnen und senden`;
    else if (st) status = `<span style="color:var(--clr-green);font-weight:600">✓ ${esc(st.zeit)}</span>${st.zwischenablage ? ' · <span style="color:var(--clr-amber)">Text liegt in der Zwischenablage – in Outlook mit Strg+V einfügen</span>' : ''}`;
    else if (d.ergebnisGeaendert && d.ergebnisGeaendert[idx]) status = `<span style="color:var(--clr-amber);font-weight:600">Ergebnis seither geändert – noch einmal senden</span> (zuletzt ${esc(d.ergebnisGeaendert[idx])})`;
    return `<div id="betriebMail_${idx}" style="padding:8px 10px;margin-bottom:6px;background:${st ? 'var(--clr-green-light)' : g.email ? 'var(--clr-warm)' : 'var(--clr-red-light)'};border-radius:var(--radius);font-size:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;flex-wrap:wrap">
        <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong>${esc(g.name)}</strong> ${art}</span>
        <span style="display:flex;gap:4px;flex-wrap:wrap">
          ${g.email
            ? `<button class="btn btn-sm ${st ? 'btn-secondary' : ''}" style="padding:2px 8px;font-size:12px${st ? '' : ';background:var(--clr-forest);color:var(--clr-white);border:none'}" onclick="Workflows.betriebEntwurfLaden(${idx})" title="Outlook-Entwurf (.eml) nur für diesen Betrieb: Tabellen${isDone ? ' und alle Durchsichtsbögen als Anhang' : ''} – Datei doppelklicken, senden">⬇ Entwurf</button>
              <button class="btn btn-sm btn-secondary" style="padding:2px 8px;font-size:12px" onclick="Workflows._betriebMailVorschau(${idx})" title="Text anzeigen">Vorschau</button>
              ${App.menue('⋯', [
                { label: `✉︎ Über den E-Mail-Link ${st ? 'erneut öffnen' : 'öffnen'}`, onclick: `Workflows._openIndividualEmail(${terminId},${idx})`, title: passt ? 'Nur der Text, ohne Tabellen und ohne Bögen' : 'Nur der Text, ohne Bögen; er ist zu lang für den Link und wird kopiert (in Outlook Strg+V)' },
                { label: '▤ Text kopieren', onclick: `Workflows._betriebMailKopieren(${idx})`, title: 'Empfänger, Betreff und Text in die Zwischenablage' },
                brief, { trenner: true }, vonHand,
              ], `Weitere Wege: ${g.name}`, 'klein')}`
            : `<button class="btn btn-sm btn-secondary" style="padding:2px 8px;font-size:12px" onclick="Workflows.briefeBearbeiten(${terminId}, { nurKey: Workflows._individualData.betriebe[${idx}].key, nurIds: Workflows._individualData.auswahl ? Workflows._individualData.auswahl.ids : null })" title="Brief nur für diesen Betrieb – in der Vorschau bearbeiten">✎ Brief</button>
               ${g.betriebId ? `<button class="btn btn-sm btn-secondary" style="padding:2px 8px;font-size:12px" onclick="Workflows._betriebEmailNachtragen(${g.betriebId}, ${terminId})" title="E-Mail-Adresse in den Stammdaten nachtragen">✎ E-Mail nachtragen</button>` : ''}
               ${App.menue('⋯', [vonHand], `Weitere Aktionen: ${g.name}`, 'klein')}`}
        </span>
      </div>
      <div style="font-size:12px">${g.email ? '✉︎ ' + esc(g.email) : '<span style="color:var(--clr-red)">Keine E-Mail hinterlegt</span>'}${g.ap ? ' · ' + esc(g.ap) : ''}${status ? ' · ' + status : ''}</div>
      <div style="margin-top:4px">${details}</div>
      <div id="betriebMailVorschau_${idx}" style="display:none;margin-top:6px;padding:8px;background:var(--clr-white);border:1px solid var(--clr-sand);border-radius:var(--radius);font-size:12px;white-space:pre-wrap;max-height:420px;overflow:auto"></div>
    </div>`;
  },
  // Mail-Inhalt eines Betriebs (Vorlage nach Lage, Kontext des Termins)
  // anlagen: Dateinamen der Anhänge (nur der Entwurf als .eml kennt sie)
  _betriebMailInhalt(idx, anlagen) {
    const d = this._individualData; if (!d) return null;
    const g = d.betriebe[idx]; if (!g) return null;
    // Nach der Kontrolle: Mängelmitteilung, Nachhol-Aufforderung (abwesend)
    // oder Bestätigung ohne Beanstandung – früher bekam ein Betrieb ohne
    // Beanstandung eine Terminankündigung im Futur für einen vergangenen Termin.
    const typ = this._betriebVorlageFuer(idx);   // von Hand gewählt, sonst nach Lage
    const o = d.opts || this._betriebMailOptsLaden();
    const name = this._signaturName(o);
    const ctx = this._antwortCtx({ ...d.t.ctx,
      ...(name ? { ...App.absenderCtx(name), pruefer: name } : { pruefer: '', pruefer_email: '', rp_adresse: '' }),
      anrede: o.anrede ? this._anrede(g.ap) : '',
      azubi_block: this.MAIL_MARKE,
      hinweis: this._betriebHinweis(d.isDone ? g.azubis : []),
      azubi_namen: g.azubis.map(a => this._nameLj(a, null, true)).join(' / '),
      ...this._nachholCtx(d.terminId, typ, g.azubis, 'betrieb') });
    let { betreff, body: roh } = this._okGemischt(typ, this._mailVorlage(typ, ctx), d.isDone ? g.azubis : []);
    // Ohne Signatur auch die Grußformel weg – Outlook hängt die eigene an
    if (!name) roh = roh.replace(/\s*Mit freundlichen Grüßen\s*$/i, '').replace(/\s+$/, '') + '\n';
    // Textfassung wie bisher (Block je Azubi), HTML-Fassung mit Tabellen –
    // ein Betrieb mit vielen Azubis kopiert sie sich als Liste heraus
    const body = roh.split(this.MAIL_MARKE).join(this._azubiBlock(g.azubis, d.isDone, o.gliederung) + ((anlagen || []).some(n => /^Checkliste_/.test(n)) ? '\n\nZum Abhaken liegt eine Checkliste als PDF bei. Sie dient nur Ihrer Unterstützung und muss nicht zurückgesendet werden.' : '')) + this._anlagenText(anlagen);
    const mitListe = (anlagen || []).some(n => /^Checkliste_/.test(n));
    const listeSatz = 'Zum Abhaken liegt eine Checkliste als PDF bei (am Bildschirm oder ausgedruckt ankreuzbar). Sie dient nur Ihrer Unterstützung und muss nicht zurückgesendet werden.';
    const tab = this._betriebTabellenHtml(g.azubis, d.isDone, o.gliederung) + (mitListe ? `<p style="margin:0 0 12px 0;font-size:13px;color:${this.MAIL_FARBEN.leise}">${this._h(listeSatz)}</p>` : '');
    const html = this._mailHtml(betreff, roh, tab, anlagen);
    // Ohne Kopie an die Azubis: sie bekommen je eine eigene E-Mail (_azubiMailInhalt)
    return { g, typ, betreff, body, html };
  },
  _betriebMailPasst(idx) {
    const m = this._betriebMailInhalt(idx);
    return !m || this.mailtoPasst(m.g.email, m.betreff, m.body);
  },
  _betriebMailKopieren(idx) {
    const m = this._betriebMailInhalt(idx); if (!m) return;
    const text = `An: ${m.g.email}\nBetreff: ${m.betreff}\n\n${m.body}`;
    Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => App.toast('Empfänger, Betreff und Text kopiert', 'success')).catch(() => App.toast('Kopieren nicht möglich', 'error'));
  },
  _betriebMailVorschau(idx) {
    const pre = document.getElementById('betriebMailVorschau_' + idx); if (!pre) return;
    // zweiter Klick schließt – außer es steht gerade die Vorschau einer Azubi-Mail darin
    if (pre.style.display !== 'none' && !(pre.dataset && String(pre.dataset.zeigt || '').startsWith('azubi_'))) { pre.style.display = 'none'; return; }
    const m = this._betriebMailInhalt(idx); if (!m) return;
    // So sieht der Entwurf in Outlook aus (HTML-Fassung mit Tabellen); der
    // E-Mail-Link („Öffnen“) kann nur die Textfassung übergeben
    const inhalt = App.signaturVorschau((m.html.match(/<body[^>]*>([\s\S]*)<\/body>/) || [null, ''])[1]);
    const d = this._individualData, g = m.g;
    const bogen = this._bogenQuelle();
    const n = g.azubis.filter(a => bogen.erwartet(a)).length;
    pre.style.whiteSpace = 'normal';
    pre.innerHTML = `<div style="margin-bottom:6px"><strong>Betreff:</strong> ${esc(m.betreff)}</div>${inhalt}`
      + (d.isDone ? `<div style="margin-top:6px;color:var(--clr-text-light)">${n ? `Anlagen im Entwurf (⬇ Entwurf / ZIP): ${n} ${n === 1 ? 'Durchsichtsbogen' : 'Durchsichtsbögen'} (PDF, Dateiname mit „OK“ bzw. „Maengel“)` : 'Keine Durchsichtsbögen als Anlage'}${d.opts.checkliste !== false ? ' und eine Checkliste zum Abhaken (PDF, keine Rücksendung)' : ''} – der E-Mail-Link „Öffnen“ übergibt nur den Text ohne Anhang.</div>` : '');
    if (pre.dataset) pre.dataset.zeigt = 'betrieb';
    pre.style.display = '';
  },
  _betriebMailZeileAuffrischen(idx) {
    const d = this._individualData; if (!d) return;
    const el = document.getElementById('betriebMail_' + idx);
    if (el && el.outerHTML !== undefined) el.outerHTML = this._betriebMailZeile(d.betriebe[idx], idx);
    this._mailArtenAuffrischen();
    const fuss = document.getElementById('betriebMailFuss');
    if (fuss) fuss.innerHTML = this._betriebMailFussHtml();
  },
  async _betriebEmailNachtragen(betriebId, terminId) {
    const adr = await App.prompt('E-Mail-Adresse des Betriebs (wird in den Stammdaten gespeichert):', { titel: 'E-Mail-Adresse nachtragen', ok: 'Speichern', platzhalter: 'name@betrieb.de' });
    if (!adr) return;
    App.run('UPDATE betriebe SET email=? WHERE id=?', [adr.trim(), betriebId]);
    App.toast('E-Mail-Adresse gespeichert', 'success');
    const d = this._individualData;
    this.emailBetriebIndividuell(terminId, d && d.auswahl ? { nurIds: d.auswahl.ids } : null);
  },
  _openIndividualEmail(terminId, betriebIdx) {
    const d = this._individualData;
    if (!d) return;
    const m = this._betriebMailInhalt(betriebIdx);
    if (!m || !m.g.email) return App.toast('Keine E-Mail-Adresse', 'warning');
    const erstesMal = !d.status[betriebIdx];
    const r = this.openMailto(m.g.email, m.betreff, m.body, '', '', { still: true }) || {};
    this._versandBetrieb(betriebIdx, 'link', { zwischenablage: !!r.zwischenablage });
    // Versandnachweis an den Wiedervorlagen der Azubis dieses Betriebs (nur
    // beim ersten Öffnen – ein zweites Öffnen ist kein zweites Anschreiben)
    if (erstesMal) this._betriebVersandVermerken(m, '');
    // Alle Schritte erledigt → Termin nachbereitet
    this._nachbereitungMelden(terminId);
    this._betriebMailZeileAuffrischen(betriebIdx);
    if (!r.geoeffnet) App.toast('E-Mail konnte nicht geöffnet werden – Text in der Zwischenablage', 'warning');
  },
  // Nächste noch nicht geöffnete E-Mail der Liste – je Klick eine (Popup-
  // Blocker lassen nur eine automatisch geöffnete Mail zu, deshalb kein Timer)
  _naechsteBetriebMail() {
    const d = this._individualData; if (!d) return;
    const offen = this._betriebMailOffen();
    if (!offen.length) return;
    const { idx } = offen[0];
    this._openIndividualEmail(d.terminId, idx);
    try {
      const naechste = this._betriebMailOffen()[0];
      const el = naechste && document.getElementById('betriebMail_' + naechste.idx);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    } catch(e) {}
  },
  // Kompatibilität: früherer Einstieg „Alle nacheinander“ → erste öffnen
  _openAllIndividualEmails() { this._naechsteBetriebMail(); },

  exportSeriendruckCSV(terminId) {
    const t = this._ctxTermin(terminId);
    if (!t) return;
    const { betriebe } = this._betriebeDesTermins(terminId, false);
    let csv = 'Betriebsname;Firma;Ansprechpartner;Straße;PLZ;Ort;E-Mail;Anzahl_Azubis;Azubi_Namen;Schule;Klasse;Kontrolldatum\n';
    betriebe.forEach(g => {
      const b = g.betrieb;
      csv += [g.name, b.b_firma || '', b.b_ap || '', b.b_strasse || '', b.b_plz || '', b.b_ort || '', b.b_email || '',
        g.azubis.length, g.azubis.map(a => `${a.nachname}, ${a.vorname}`).join(' / '), t.ctx.schule, t.ctx.klassen, t.termin.geplant_datum]
        .map(v => `"${String(v).replace(/"/g, '""')}"`).join(';') + '\n';
    });
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = App.safeFilename(['Seriendruck_Betriebe', t.ctx.schule, t.termin.geplant_datum], 'csv');
    a.click();
    App.closeModal();
    App.toast(`CSV mit ${betriebe.length} Betrieben exportiert`, 'success');
  },

  // ── B2) Word-Serienbriefe aus Vorlage ──
  exportSeriendruckWord(terminId) {
    const templateB64 = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='word_template'");
    if (!templateB64) return App.toast('Keine Word-Vorlage hinterlegt – bitte in Einstellungen hochladen', 'error');
    App.showLoading('Erstelle Word-Serienbriefe…');
    try {
      const t = this._ctxTermin(terminId);
      const { betriebe } = this._betriebeDesTermins(terminId, true);
      const binaryString = atob(templateB64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
      let ok = 0;
      betriebe.forEach(g => {
        const b = g.betrieb;
        let maengelListe = '', ergebnisDetails = '';
        g.azubis.forEach(a => {
          ergebnisDetails += `${a.nachname}, ${a.vorname}: ${a.ke?.ergebnis ? (this._eLbl[a.ke.ergebnis] || a.ke.ergebnis) : 'nicht kontrolliert'}\n`;
          if (a.maengel.length) {
            maengelListe += `${a.nachname}, ${a.vorname}:\n`;
            a.maengel.forEach(m => { maengelListe += `  AJ ${App.jahrNr(m.schueler_id || a.id, m.ausbildungsjahr, m.kalenderwoche)}, KW ${App.kwText(m.schueler_id || a.id, m.ausbildungsjahr, m.kalenderwoche)}: ${m.maengel_codes.split(',').map(c => this._codeLabels[c] || c).join(', ')}\n`; });
          }
        });
        const wvFrist = App.query(`SELECT w.frist_datum FROM wiedervorlagen w WHERE w.schueler_id IN (${g.azubis.map(a => a.id).join(',')}) AND w.status IN ('offen','ueberfaellig') AND w.frist_datum != '' ORDER BY w.frist_datum LIMIT 1`);
        try {
          const zip = new PizZip(bytes.buffer);
          const DocxTemplater = window.docxtemplater || window.Docxtemplater;
          const doc = new DocxTemplater(zip, { paragraphLoop: true, linebreaks: true, delimiters: { start: '{', end: '}' } });
          doc.render({
            betrieb_name: g.name, betrieb_vorname: b.b_vorname || '', betrieb_zusatzbezeichnung: b.b_zusatz || '',
            betrieb_firma: b.b_zusatz || g.name, betrieb_ansprechpartner: b.b_ap || b.b_vorname || '',
            betrieb_strasse: b.b_strasse || '', betrieb_plz: b.b_plz || '', betrieb_ort: b.b_ort || '',
            azubi_namen: g.azubis.map(a => this._nameLj(a)).join('\n'), azubi_anzahl: String(g.azubis.length),
            kontrolldatum: t.ctx.datum, schule: t.ctx.schule + t.ctx.schule_ort, klassen: t.ctx.klassen, fachrichtung: t.ctx.fachrichtung,
            pruefer: t.ctx.pruefer, rp_adresse: t.ctx.rp_adresse, datum_heute: t.ctx.datum_heute,
            maengel_liste: maengelListe || '(keine Mängel)', ergebnis_details: ergebnisDetails || '(keine Ergebnisse)',
            betrieb_email: b.b_email || '', frist_datum: wvFrist.length ? formatDate(wvFrist[0].frist_datum) : '–',
          });
          const out = doc.getZip().generate({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
          saveAs(out, App.safeFilename(['Anschreiben', g.name, t.termin.geplant_datum], 'docx'));
          ok++;
        } catch(e) { console.error('Word-Template Fehler:', e); }
      });
      App.hideLoading(); App.closeModal();
      App.toast(ok === betriebe.length ? `${ok} Word-Serienbriefe erstellt` : `${ok} von ${betriebe.length} Briefen erstellt – Vorlage/Platzhalter prüfen`, ok === betriebe.length ? 'success' : 'warning');
    } catch(e) {
      App.hideLoading(); console.error('Seriendruck Word:', e); App.toast('Fehler beim Seriendruck', 'error');
    }
  },

  // ── B3) PDF-Anschreiben (ein Brief je Betrieb, eine Datei) ──
  // nurOhneEmail: nur Betriebe ohne E-Mail-Adresse; nurKey: genau ein Betrieb
  // ── PDF-Briefe an die Betriebe im Briefbogen des Regierungspräsidiums ──
  // Vorlage ist das Rücksendeschreiben der Ausbildungsberatung: Logo, Rück-
  // sendeangabe, Anschrift im Fenster, Infoblock rechts (Abteilung, Name,
  // Telefon, E-Mail, Geschäftszeichen, Datum, Kontrolltermin), Betreff, Text
  // der Vorlage, nach der Kontrolle eine Übersicht je Azubi (Ergebnis,
  // Wiedervorlage, Fehltage), Grußformel mit Platz für die Unterschrift,
  // Anlagen, Fußzeile mit Datenschutzhinweis und Dienstgebäude, Falzmarken,
  // „Seite x von y“ je Brief. Alle Texte des Briefbogens kommen aus
  // App.briefEinstellung (Einstellungen → Kontakt), Telefon/E-Mail aus den
  // Prüfer-Stammdaten.
  BRIEF: { L: 25, R: 185, X2: 125, FUSS_Y: 264, ZEILE: 4.6 },
  // Briefe im Brief-Editor öffnen (Vorschau, jedes Feld änderbar, PDF/Word/E-Mail)
  briefeBearbeiten(terminId, opts) {
    if (typeof BriefEditor === 'undefined') return this.exportSeriendruckPDF(terminId, opts && opts.nurOhneEmail, opts && opts.nurKey);
    BriefEditor.oeffnen(terminId, opts || {});
  },
  // Brief-Dateien (PDF) ohne Editor – für Anhänge, Gesamtpaket und Smoke-Test.
  // opts.modelle: bereits (im Editor) bearbeitete Briefe statt neu erzeugter
  exportSeriendruckPDF(terminId, nurOhneEmail, nurKey, opts) {
    let modelle = (opts && opts.modelle) || this.briefModelle(terminId, { nurOhneEmail, nurKey });
    // Im Brief-Editor bearbeitete Briefe gehen bearbeitet mit (z. B. Gesamtpaket)
    if (!(opts && opts.modelle) && typeof BriefEditor !== 'undefined' && BriefEditor.entwurf) modelle = modelle.map(m => BriefEditor.entwurf(terminId, m));
    if (!modelle || !modelle.length) { if (opts && opts.bytes) return null; return App.toast('Keine passenden Betriebe', 'warning'); }
    const bytes = this.briefPdfBytes(modelle);
    if (opts && opts.bytes) return bytes;
    const t = this._ctxTermin(terminId);
    App.downloadBlob(bytes, App.safeFilename(['Anschreiben_Betriebe', t ? t.ctx.schule : '', t ? t.termin.geplant_datum : ''], 'pdf'), 'application/pdf');
    App.toast(`PDF mit ${modelle.length} Anschreiben erstellt`, 'success');
  },
  // Alle Briefe eines Termins als Modelle (eins je Betrieb)
  briefModelle(terminId, opts) {
    const o = opts || {};
    const t = this._ctxTermin(terminId);
    if (!t) return [];
    // nurIds: Auswahl aus der Durchsicht – nur diese Azubis, Ergebnis-Vorlagen
    // auch vor dem Abschluss; der Entwurf bekommt einen eigenen Schlüssel, damit
    // er den Brief für den ganzen Betrieb nicht überschreibt
    const wahl = Array.isArray(o.nurIds) && o.nurIds.length ? new Set(o.nurIds.map(Number)) : null;
    const isDone = t.termin.status === 'durchgefuehrt' || !!wahl;
    let { betriebe } = this._betriebeDesTermins(terminId, isDone);
    if (o.nurOhneEmail) betriebe = betriebe.filter(g => !g.email);
    if (o.nurKey) betriebe = betriebe.filter(g => String(g.key) === String(o.nurKey));
    if (wahl) betriebe = betriebe.map(g => ({ ...g, azubis: g.azubis.filter(a => wahl.has(Number(a.id))) })).filter(g => g.azubis.length);
    return betriebe.map(g => {
      const m = this._briefModell(g, t, isDone);
      if (wahl) { m.betriebKey = m.key; m.nurIds = g.azubis.map(a => Number(a.id)); m.key = m.key + '#' + m.nurIds.join('-'); }
      return m;
    });
  },
  // Ein Dokument mit allen Briefen (je Brief eigene Seitenzählung)
  briefPdfBytes(modelle) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');
    modelle.forEach((m, idx) => { if (idx > 0) doc.addPage(); this._briefZeichnen(doc, m); });
    return new Uint8Array(doc.output('arraybuffer'));
  },
  // Antwortadresse für Betriebe und Azubis: das Funktionspostfach, nicht die
  // E-Mail der Sachbearbeitung (Einstellung brief_antwort). Ohne Signatur
  // (pruefer_email leer) bleibt es leer.
  _antwortCtx(ctx) {
    const antwort = App.antwortEmail();
    if (!antwort) return ctx;
    return { ...ctx, antwort_email: antwort, ...(ctx && ctx.pruefer_email === '' ? {} : { pruefer_email: antwort }) };
  },
  // Betreff und Text eines Briefs aus der Vorlage (ohne Absenderblock am Ende –
  // der steht im Briefkopf), Übersichtszeilen je Azubi nach der Kontrolle
  _briefInhalt(g, t, isDone) {
    // Vor der Kontrolle: Brief-Ankündigung; danach dieselbe Vorlage wie die
    // E-Mail (Mängel / Nachholung / ohne Beanstandung) – ein Brief nach der
    // Kontrolle kündigte sonst einen vergangenen Termin an
    const typ = isDone ? this._betriebVorlageTyp(g, true) : 'brief_betrieb';
    const { betreff, body } = this._okGemischt(typ, App.renderVorlage(typ, this._antwortCtx({ ...t.ctx, anrede: this._anredeWennAn(g.ap),
      azubi_liste: '  - ' + g.azubis.map(a => this._nameLj(a)).join('\n  - '),
      azubi_block: this._azubiBlock(g.azubis, isDone),
      hinweis: this._betriebHinweis(isDone ? g.azubis : []),
      azubi_namen: g.azubis.map(a => this._nameLj(a, null, true)).join(' / '),
      ...this._nachholCtx(t.termin && t.termin.id, typ, g.azubis, 'betrieb'),
      rp_adresse: '', rp_name: '' })), isDone ? g.azubis : []);
    // Helvetica in jsPDF kennt keine Pfeile/Häkchen – die Zeilen der Vorlage
    // (→ aus dem Mängel-Block) sonst als „!'“ gedruckt
    const pdfText = (s) => String(s || '').replace(/→/g, '–').replace(/✓|✔/g, 'OK').replace(/⚠/g, '!');
    const zeilen = pdfText(body).replace(/\s+$/, '').split('\n');
    const uebersicht = isDone ? g.azubis.filter(a => a.ke).map(a => {
      const st = this._azubiStand(a);   // dieselben Werte wie die Tabelle der E-Mail
      return [st.name, st.ergebnis, st.frist, st.fehltage];
    }) : [];
    return { typ, betreff: pdfText(betreff), zeilen, uebersicht };
  },
  // ── Brief als Modell: jedes automatisch erzeugte Element ist ein Feld, das
  //    der Brief-Editor (BriefEditor) ändern kann. PDF, Word und E-Mail
  //    entstehen aus demselben Modell – was im Editor steht, steht im Brief. ──
  BRIEF_TABELLE_KOPF: ['Auszubildende/r', 'Ergebnis der Durchsicht', 'Wiedervorlage bis', 'Fehltage'],
  _briefModell(g, t, isDone) {
    const b = g.betrieb || {};
    const absender = App.absenderCtx(t.ctx.pruefer);
    const inhalt = this._briefInhalt(g, t, isDone);
    const anschrift = this._betriebAnschrift(b, g.name);
    const iGruss = inhalt.zeilen.findIndex(z => /^\s*Mit freundlichen Gr/i.test(z));
    const textZeilen = iGruss >= 0 ? inhalt.zeilen.slice(0, iGruss) : inhalt.zeilen;
    const nameZeilen = iGruss >= 0 ? inhalt.zeilen.slice(iGruss + 1).map(z => z.trim()).filter(Boolean) : [];
    while (textZeilen.length && !textZeilen[textZeilen.length - 1].trim()) textZeilen.pop();
    const gz = App.briefEinstellung('geschaeftszeichen');
    // Infoblock: Gruppen werden mit etwas Abstand gesetzt
    const info = [
      { label: 'Name:', wert: t.ctx.pruefer, gruppe: 1 },
      { label: 'Telefon:', wert: absender.pruefer_telefon, gruppe: 1 },
      // Rückfragen der Betriebe und Azubis an das Funktionspostfach
      { label: 'E-Mail:', wert: App.antwortEmail() || absender.pruefer_email, gruppe: 1 },
      { label: 'Geschäftszeichen:', wert: gz, gruppe: 2, zusatz: gz ? '(bei Antwort bitte angeben)' : '' },
      { label: 'Datum:', wert: absender.datum_heute, gruppe: 3 },
      { label: isDone ? 'Kontrolle am:' : 'Kontrolltermin:', wert: t.ctx.datum, gruppe: 4 },
      { label: t.ctx.ort_art === 'frei' ? 'Ort:' : 'Berufsschule:', wert: t.ctx.schule, gruppe: 4 },
    ].filter(z => z.wert);
    // Der Brief geht nur an den Betrieb – keine Kopie an die Azubis (Datenschutz)
    return {
      v: 1, terminId: t.termin.id, key: String(g.key), typ: inhalt.typ, isDone,
      betriebName: b.b_firma || g.name || '', email: g.email || '', cc: '',
      azubiIds: g.azubis.filter(a => a.ke && a.ke.ergebnis).map(a => a.id),
      keIds: g.azubis.filter(a => a.ke).map(a => a.ke.id),
      ruecksende: App.briefEinstellung('ruecksende'),
      anschrift: anschrift.join('\n'),
      abteilung: App.briefEinstellung('abteilung'),
      info,
      betreff: inhalt.betreff,
      text: textZeilen.join('\n'),
      tabelle: inhalt.uebersicht.length ? { kopf: this.BRIEF_TABELLE_KOPF.slice(), zeilen: inhalt.uebersicht.map(z => z.slice()) } : null,
      gruss: iGruss >= 0 ? inhalt.zeilen[iGruss].trim() : '',
      unterschrift: nameZeilen.join('\n'),
      // nur, wenn es Bögen gibt – ein Betrieb mit lauter Abwesenden bekommt keine
      anlagen: isDone && g.azubis.some(a => a.ke && a.ke.ergebnis) ? App.briefEinstellung('anlagen').split('\n').map(z => z.trim()).filter(Boolean).join('\n') : '',
      kopfFolge: `Regierungspräsidium Freiburg · ${App.briefEinstellung('abteilung').split(' – ')[0]} · ${inhalt.betreff}`,
      datenschutz: App.briefEinstellung('datenschutz'),
      fusszeile: App.briefEinstellung('fusszeile'),
    };
  },
  _briefLogo() {
    try { return (typeof PDFExport !== 'undefined' && PDFExport._logoDataUrl) ? PDFExport._logoDataUrl() : null; } catch(e) { return null; }
  },
  // Helvetica in jsPDF: Zeichen ohne Glyphe ersetzen (auch in Editor-Eingaben)
  _pdfText(s) { return String(s || '').replace(/→/g, '–').replace(/✓|✔/g, 'OK').replace(/⚠/g, '!'); },
  // Ein Brief (ggf. mehrere Seiten) aus dem Modell; Kopf, Fuß und
  // Seitenzahlen werden nach dem Text für alle Seiten dieses Briefs gezeichnet
  _briefZeichnen(doc, m) {
    const B = this.BRIEF, L = B.L, R = B.R, W = R - L, X2 = B.X2;
    const grau = [108, 101, 96], tinte = [30, 30, 30];
    const T = (s) => this._pdfText(s);
    const zeilenVon = (s) => String(s || '').split('\n');
    const ersteSeite = doc.internal.getNumberOfPages();

    // Logo (wie Oberfläche und Durchsichtsbogen), sonst Schriftzug
    const logo = this._briefLogo();
    if (logo) { try { doc.addImage(logo.data, logo.format || 'PNG', L, 12, 52, 52 / (logo.ratio || 4.14), undefined, 'FAST'); } catch(e) {} }
    else { doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...tinte); doc.text('Regierungspräsidium Freiburg', L, 20); }

    // Rücksendeangabe über dem Anschriftfeld
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...grau);
    if (m.ruecksende) doc.text(T(m.ruecksende).split('\n')[0], L, 37);

    // Anschrift (Fensterfeld)
    doc.setFontSize(11); doc.setTextColor(...tinte);
    let ya = 52;
    zeilenVon(m.anschrift).filter(z => z.trim()).slice(0, 7).forEach(z => { doc.splitTextToSize(T(z), 85).forEach(zz => { doc.text(zz, L, ya); ya += 5; }); });

    // Infoblock rechts
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...tinte);
    const abt = doc.splitTextToSize(T(m.abteilung), 60);
    abt.slice(0, 3).forEach((z, i) => doc.text(z, X2, 40 + i * 3.8));
    let yi = Math.max(52, 40 + Math.min(abt.length, 3) * 3.8 + 5);
    let gruppe = null;
    (m.info || []).forEach(z => {
      if (!String(z.wert || '').trim() && !String(z.label || '').trim()) return;
      if (gruppe !== null && z.gruppe !== gruppe) yi += 2;
      gruppe = z.gruppe;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...grau); doc.text(T(z.label), X2, yi);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...tinte);
      // Lange Werte (E-Mail, Schulname) erst verkleinern, dann umbrechen –
      // sonst bricht eine Adresse mitten im Wort
      const wert = T(z.wert);
      let fs = 9;
      doc.setFontSize(fs);
      while (fs > 7 && doc.getTextWidth(String(wert)) > 38) { fs -= 0.5; doc.setFontSize(fs); }
      const teile = doc.splitTextToSize(String(wert), 38);
      teile.forEach((zz, i) => doc.text(zz, X2 + 24, yi + i * 4));
      yi += 4.5 + (teile.length - 1) * 4;
      if (z.zusatz) { doc.setFontSize(7.5); doc.text(T(z.zusatz), X2 + 24, yi - 0.5); yi += 4; }
    });

    // Betreff
    let y = Math.max(98, ya + 8, yi + 6);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...tinte);
    doc.splitTextToSize(T(m.betreff), W).forEach(z => { doc.text(z, L, y); y += 5.2; });
    y += 5;

    // Text – Einrückung der Vorlage bleibt erhalten
    const neueSeite = () => { doc.addPage(); return 32; };
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...tinte);
    zeilenVon(T(m.text)).forEach(z => {
      if (!z.trim()) { y += 2.4; return; }
      const einzug = (z.match(/^\s*/) || [''])[0].length;
      const x = L + Math.min(einzug, 8) * 1.1;
      doc.splitTextToSize(z.trim(), W - (x - L)).forEach(zz => {
        if (y > B.FUSS_Y) y = neueSeite();
        doc.text(zz, x, y); y += B.ZEILE;
      });
    });

    // Übersicht je Azubi (nach der Kontrolle): Ergebnis, Wiedervorlage, Fehltage
    const tab = m.tabelle && m.tabelle.zeilen && m.tabelle.zeilen.length ? m.tabelle : null;
    if (tab && typeof doc.autoTable === 'function') {
      y += 1;
      if (y > B.FUSS_Y - 24) y = neueSeite();
      doc.autoTable({
        startY: y,
        margin: { left: L, right: 210 - R, top: 32, bottom: 297 - B.FUSS_Y + 4 },
        head: [tab.kopf.map(T)],
        body: tab.zeilen.map(z => z.map(T)),
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.4, textColor: tinte, lineColor: [200, 196, 192], lineWidth: 0.2, overflow: 'linebreak' },
        headStyles: { fillColor: [242, 240, 239], textColor: tinte, fontStyle: 'bold' },
        columnStyles: { 0: { cellWidth: 46 }, 2: { cellWidth: 34 }, 3: { cellWidth: 18, halign: 'right' } },
      });
      y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...tinte);
    }

    // Grußformel, Platz für die Unterschrift, Name, Anlagen – zusammenhalten
    const nameZeilen = zeilenVon(m.unterschrift).map(z => z.trim()).filter(Boolean);
    const anlagen = zeilenVon(m.anlagen).map(z => z.trim()).filter(Boolean);
    const gruss = String(m.gruss || '').trim();
    const blockH = (gruss ? 6 + 12 + nameZeilen.length * B.ZEILE : nameZeilen.length * B.ZEILE) + (anlagen.length ? 7 + anlagen.length * B.ZEILE : 0);
    if (y + blockH > B.FUSS_Y) y = neueSeite();
    if (gruss) {
      y += 2;
      doc.text(T(gruss), L, y);
      y += 12;                                  // Raum für die handschriftliche Unterschrift
    }
    nameZeilen.forEach(z => { doc.text(T(z), L, y); y += B.ZEILE; });
    if (anlagen.length) {
      y += 3;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.text('Anlagen', L, y); y += 4.4;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      anlagen.forEach(z => { doc.text(T(z), L, y); y += B.ZEILE; });
    }

    // Kopf der Folgeseiten, Fußzeile und „Seite x von y“ für alle Seiten dieses Briefs
    const letzteSeite = doc.internal.getNumberOfPages();
    const gesamt = letzteSeite - ersteSeite + 1;
    for (let p = ersteSeite; p <= letzteSeite; p++) {
      doc.setPage(p);
      if (p > ersteSeite) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...grau);
        doc.text(T(m.kopfFolge).substring(0, 120), L, 18);
        doc.text(T(m.betriebName).substring(0, 60), R, 18, { align: 'right' });
        doc.setDrawColor(200, 196, 192); doc.setLineWidth(0.2); doc.line(L, 20.5, R, 20.5);
      } else {
        // Falz- und Lochmarken (DIN 5008)
        doc.setDrawColor(140); doc.setLineWidth(0.2);
        doc.line(5, 105, 10, 105); doc.line(5, 210, 10, 210); doc.line(5, 148.5, 12, 148.5);
      }
      this._briefFuss(doc, p - ersteSeite + 1, gesamt, m);
    }
    doc.setPage(letzteSeite);
    doc.setTextColor(0); doc.setLineWidth(0.2); doc.setDrawColor(0);
  },
  // Fußzeile: Datenschutzhinweis, Seitenzahl, Dienstgebäude in drei Spalten
  _briefFuss(doc, seite, gesamt, m) {
    const B = this.BRIEF, L = B.L, R = B.R, grau = [108, 101, 96];
    const datenschutz = m ? m.datenschutz : App.briefEinstellung('datenschutz');
    const fusszeile = m ? m.fusszeile : App.briefEinstellung('fusszeile');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...grau);
    const ds = doc.splitTextToSize(this._pdfText(datenschutz), R - L).slice(0, 3);
    ds.forEach((z, i) => doc.text(z, L, 268 + i * 3.2));
    doc.setFontSize(7.5); doc.text(`Seite ${seite} von ${gesamt}`, R, 279.5, { align: 'right' });
    doc.setDrawColor(200, 196, 192); doc.setLineWidth(0.2); doc.line(L, 281.5, R, 281.5);
    const teile = this._pdfText(fusszeile).split('|').map(z => z.trim()).filter(Boolean);
    const spalten = [L, L + 62, L + 118];
    doc.setFontSize(6.5);
    teile.forEach((z, i) => {
      const sp = Math.floor(i / 2), zeile = i % 2;
      if (sp > 2) return;
      doc.text(z.substring(0, 60), spalten[sp], 285.5 + zeile * 3.2);
    });
    doc.setTextColor(0);
  },

  // ── C) E-Mail an Betrieb bei Wiedervorlage (Mängelmitteilung / Erinnerung) ──
  emailBetriebWV(wvId, opts) {
    const w = App.query(`SELECT w.*, s.nachname, s.vorname, s.ausbildungsstaette, s.betrieb_id,
      b.name as b_name, b.vorname as b_vorname, b.email as b_email, b.ansprechpartner as b_ap,
      ke.geaendert_von as ke_pruefer, ke.pruefer as ke_pruefer2, kt.pruefer as kt_pruefer, kt.geplant_datum as kt_datum, kt.id as kt_id, kt.typ as kt_typ
      FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id
      LEFT JOIN betriebe b ON s.betrieb_id=b.id
      LEFT JOIN kontrollergebnisse ke ON w.kontrollergebnis_id=ke.id
      LEFT JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
      WHERE w.id=?`, [wvId])[0];
    if (!w) return App.toast('Wiedervorlage nicht gefunden', 'error');
    // Prüfer DER DURCHSICHT – nicht "irgendein aktiver Prüfer"
    const prueferName = w.ke_pruefer2 || w.ke_pruefer || (w.kt_pruefer || '').split(',')[0].trim() || KontrolleHandler?.activePruefer || App.query('SELECT name FROM pruefer WHERE aktiv=1 LIMIT 1')[0]?.name || 'Ausbildungsberater';
    const maengel = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND maengel_codes != "" ORDER BY ausbildungsjahr, kalenderwoche', [w.schueler_id]);
    // Derselbe Wortlaut wie in den übrigen Schreiben (Wochen je Mangel, fehlende
    // Pflichtteile, eigene Bemerkung). Vorher stand „(keine offenen Mängel)“ in
    // der Mahnung, wenn nur ein Pflichtteil fehlte oder das Heft gar nicht vorlag.
    const maengelText = this._wvMaengelText(w, maengel);
    const heute = todayStr();
    const ueberfaellig = w.status === 'ueberfaellig' || (w.status === 'offen' && w.frist_datum && w.frist_datum < heute);
    const fristNeu = App.wvFrist('erinnerung');
    const azubi = `${w.vorname} ${w.nachname}`;
    const ktSchule = w.kt_id ? App.getTerminSchule(w.kt_id) : null;
    // Anlass eines Beratungsgesprächs (§ 76) steht als Notiz „Anlass: …“ an der Wiedervorlage
    const anlass = App.query("SELECT notiz FROM wiedervorlage_notizen WHERE wiedervorlage_id=? AND notiz LIKE 'Anlass:%' ORDER BY id DESC LIMIT 1", [wvId]).map(r => r.notiz.replace(/^Anlass:\s*/, ''))[0] || (maengel.length ? maengelText : '  wiederholte Beanstandungen der Berichtsheftführung');
    const ctx = this._antwortCtx({ ...App.absenderCtx(prueferName), anrede: this._anredeWennAn({ b_ap: w.b_ap, b_vorname: w.b_vorname, b_name: w.b_name }), azubi, maengel: maengelText,
      frist: App.wvFristSatz(w), frist_alt: App.wvFristSatz(w), frist_neu: formatDate(fristNeu),
      azubi_block: '  - ' + this._nameLj({ ...w, id: w.schueler_id }), azubi_namen: this._nameLj({ ...w, id: w.schueler_id }, null, true),
      betrieb: w.b_name || w.ausbildungsstaette || '', anlass,
      datum: formatDate(w.kt_datum || ''), ...this._ortCtx(ktSchule, { typ: w.kt_typ }) });
    // Nachholungs-WV (am Kontrolltag abwesend) bekommt die Nachhol-Aufforderung,
    // keinen Mängel-Text; Beratungsgespräch (§ 76) die Einladung
    const typ = this._wvVorlageTyp(w, ueberfaellig);
    if (typ === 'nachholung' && w.kt_id) Object.assign(ctx, this._nachholCtx(w.kt_id, typ, [], 'betrieb')); // Datum, Form und Ort der Nachholung
    // Bogen im Anhang des Entwurfs: die jüngste bewertete Durchsicht (aktueller
    // Stand) – bei Mängelmitteilung, Erinnerung und der Bestätigung nach dem Erledigen
    const bogenKe = this.WV_MIT_BOGEN.includes(typ) ? this._wvBogenKe(w) : null;
    const bogen = bogenKe && bogenKe.ergebnis ? { terminId: bogenKe.kontrolltermin_id, schuelerId: w.schueler_id } : null;
    const erledigt = typ === 'wv_erledigt';
    if (erledigt) Object.assign(ctx, this._wvErledigtCtx(w, bogenKe, !!bogen));
    ctx.ohne_bogen = !bogen; // ohne bewertete Durchsicht verspricht das Schreiben keine Anlage
    const { betreff, body } = this._mailVorlage(typ, ctx);
    const to = App.betriebEmailText(w.betrieb_id || null, w.b_email || '');
    const istBeratung = typ === 'beratung_betrieb';
    window._pendingEmail = { to, subject: betreff, body, wvId, typ, fristNeu: ueberfaellig && !istBeratung && !erledigt ? fristNeu : null };
    const auto = !!(opts && opts.auto);
    const whStand = erledigt || istBeratung ? null : App.heftStandVon(App.query('SELECT * FROM schueler WHERE id=?', [w.schueler_id])[0]);
    App.openModal(`✉︎ ${erledigt ? 'Bestätigung' : istBeratung ? 'Einladung zum Beratungsgespräch (§ 76 BBiG)' : ueberfaellig ? 'Erinnerung' : typ === 'nachholung' ? 'Nachhol-Aufforderung' : typ === 'digital_nachreichen' ? 'Berichtsheft digital nachreichen' : 'Mängelmitteilung'} an Betrieb (Wiedervorlage${erledigt ? ' erledigt' : ''})`, `
      <div style="font-size:13px">
        ${erledigt ? `<div class="wv-erledigt-hinweis">✓ Wiedervorlage erledigt${w.erledigt_datum ? ' am ' + formatDate(w.erledigt_datum) : ''} – der Betrieb bekommt die Bestätigung${bogen ? ' mit dem aktuellen Durchsichtsbogen' : ''}; von der Wiedervorlage steht nichts mehr darin.</div>` : ''}
        ${whStand && whStand.frei ? `<div class="wh-hinweis" style="margin-bottom:8px"><span><strong>Wiederholer:</strong> ${esc(whStand.grund)}. Das Berichtsheft ist nicht mehr nötig.</span>
          <button class="btn btn-sm btn-primary" onclick="Wiederholer.bereinigen([], [${wvId}]);App.closeModal();App.toast('Wiedervorlage erledigt', 'success');App.renderCurrentView()">Als erledigt vermerken</button></div>` : ''}
        <div><strong>An:</strong> ${to ? esc(to) : '<span style="color:var(--clr-red)">Keine E-Mail hinterlegt!</span>'}</div>
        <div><strong>Betrieb:</strong> ${esc(w.b_name || w.ausbildungsstaette)} · <strong>Azubi:</strong> ${esc(w.nachname)}, ${esc(w.vorname)}</div>
        ${w.versand_datum ? `<div style="font-size:12px;color:var(--clr-text-light)">Bisher: ${w.mahnstufe || 1}× angeschrieben, zuletzt ${formatDate(w.versand_datum)} (${esc(w.versand_art || '')})</div>` : ''}
        ${ueberfaellig && !istBeratung && !erledigt ? `<div style="margin-top:6px;padding:6px 10px;background:var(--clr-amber-light);border-radius:var(--radius)">Frist ${formatDate(w.frist_datum)} ist überschritten → Erinnerung mit neuer Frist:
          <input type="date" class="form-control" id="wvFristNeu" value="${fristNeu}" style="display:inline-block;width:150px;padding:2px 6px;margin-left:6px" onchange="Workflows._wvFristNeuGeaendert(this.value)"> (wird in der Wiedervorlage gespeichert)</div>` : ''}
        <div style="margin-top:4px"><strong>Betreff:</strong> <span id="wvMailBetreff">${esc(betreff)}</span></div>
        <hr style="margin:8px 0;border-color:var(--clr-sand)">
        <pre id="wvMailBody" style="white-space:pre-wrap;font-family:inherit;font-size:12px;max-height:220px;overflow-y:auto">${esc(body)}</pre>
      </div>
      <div id="wvMailAnlage" style="margin-top:8px;padding:8px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">
        ${bogen ? `<strong>Anlage:</strong> Der Outlook-Entwurf enthält den aktuellen Durchsichtsbogen als PDF. Bei „In Outlook öffnen“ hängen Sie ihn von Hand an:
        <button class="btn btn-sm btn-secondary" style="margin-left:8px" onclick="Workflows.generateWVPDF(${wvId})">▤ PDF jetzt erstellen</button>`
        : this.WV_MIT_BOGEN.includes(typ) ? '<strong>Anlage:</strong> keine – für diesen Azubi gibt es noch keine bewertete Durchsicht.' : '<strong>Anlage:</strong> keine.'}
      </div>
      ${auto ? `<label class="wv-mail-auto"><input type="checkbox" id="wvMailNichtMehr" onchange="App.uSet('wv_mail_nach', this.checked ? '0' : '1')"> Dieses Fenster nach dem Erledigen einer Wiedervorlage nicht mehr von selbst öffnen</label>` : ''}
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">${erledigt ? 'Schließen' : 'Abbrechen'}</button>
        <button class="btn btn-secondary" onclick="navigator.clipboard.writeText('An: '+(window._pendingEmail?.to||'')+'\\nBetreff: '+(window._pendingEmail?.subject||'')+'\\n\\n'+(window._pendingEmail?.body||''));App.toast('In Zwischenablage kopiert','success')">▤ Kopieren</button>
        ${!to && w.betrieb_id ? `<button class="btn btn-secondary" onclick="Workflows._betriebEmailNachtragenWV(${w.betrieb_id}, ${wvId})">✎ E-Mail nachtragen</button>` : ''}
        <button class="btn btn-secondary" onclick="Workflows._wvMailOeffnen()" title="Öffnet eine neue E-Mail mit Empfänger, Betreff und Text – ohne Anhang">✉︎ In Outlook öffnen</button>
        <button class="btn btn-primary" id="wvEntwurfBtn" onclick="Workflows._wvEntwurfLaden()" title="Outlook-Entwurf (.eml)${bogen ? ' mit dem aktuellen Durchsichtsbogen als Anhang' : ''} – Datei doppelklicken, senden">⬇ Outlook-Entwurf${bogen ? ' mit Bogen' : ''}</button>`);
    this._wvMailCtx = { typ, ctx, wvId, bogen, betrieb: w.b_name || w.ausbildungsstaette || '', azubi: w.nachname };
  },
  // Offene Punkte zu einer Wiedervorlage als Zeilen für Mahnung und Erinnerung
  _wvMaengelText(w, maengel) {
    const eigen = w.kontrollergebnis_id ? App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [w.kontrollergebnis_id])[0] : null;
    const ke = this._wvBogenKe(w) || eigen;
    const s = App.query('SELECT * FROM schueler WHERE id=?', [w.schueler_id])[0] || { id: w.schueler_id };
    const zeilen = this._nachzuholen({ ...s, ke, maengel });
    if (w.art === 'digital_nachreichen') zeilen.unshift('Das Berichtsheft ist noch nicht digital eingegangen.');
    else if (eigen && !eigen.ergebnis) zeilen.unshift(`Das Berichtsheft wurde noch nicht vorgelegt${eigen.anwesend === 0 ? ' (am Kontrolltag nicht anwesend)' : ''}.`);
    const bem = this._bemerkungFuerBetrieb(ke);
    if (!zeilen.length && !bem.length) zeilen.push(`Nachweis zur Durchsicht${w.kt_datum ? ' vom ' + formatDate(w.kt_datum) : ''}${eigen && this._eLbl[eigen.ergebnis] ? ': ' + this._eLbl[eigen.ergebnis] : ''}`);
    return zeilen.map(z => '  - ' + z).concat(bem.map((z, i) => (i ? '    ' : '  Bemerkung: ') + z)).join('\n');
  },
  // Vorlagen zur Wiedervorlage, deren Entwurf den Durchsichtsbogen mitnimmt
  WV_MIT_BOGEN: ['wv_mahnung', 'wv_erinnerung', 'wv_erledigt'],
  // Kontrollergebnis, dessen Bogen zu einer Wiedervorlage gehört: die jüngste
  // BEWERTETE Durchsicht des Azubis (sie zeigt den aktuellen Stand), sonst die
  // Durchsicht der Wiedervorlage selbst
  _wvBogenKe(w) {
    const sel = 'SELECT ke.*, kt.geplant_datum AS kt_datum FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id';
    return App.query(`${sel} WHERE ke.schueler_id=? AND COALESCE(ke.ergebnis,'')!='' ORDER BY kt.geplant_datum DESC, ke.id DESC LIMIT 1`, [w.schueler_id])[0]
      || (w.kontrollergebnis_id ? App.query(`${sel} WHERE ke.id=?`, [w.kontrollergebnis_id])[0] : null) || null;
  },
  // Platzhalter der Bestätigung nach erledigter Wiedervorlage: was geprüft wurde
  // und wie es steht – ohne Frist, ohne das Wort Wiedervorlage
  _wvErledigtCtx(w, ke, mitBogen) {
    const s = App.query('SELECT * FROM schueler WHERE id=?', [w.schueler_id])[0] || { id: w.schueler_id, nachname: w.nachname, vorname: w.vorname };
    const maengel = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND maengel_codes != "" ORDER BY ausbildungsjahr, kalenderwoche', [w.schueler_id]);
    const nz = this._nachzuholen({ ...s, ke, maengel });
    const bem = this._bemerkungFuerBetrieb(ke);
    const lj = this._ljText(s, (ke && ke.kt_datum) || undefined);
    const name = `${s.vorname} ${s.nachname}${lj ? ' (' + lj + ')' : ''}`;
    const am = w.erledigt_datum ? ' am ' + formatDate(w.erledigt_datum) : '';
    const nachgereicht = String(w.art || '').startsWith('nachholung') || w.art === 'digital_nachreichen';
    const ok = !!(ke && ke.ergebnis === 'in_ordnung');
    let satz, stand;
    if (ok) { satz = `das ${nachgereicht ? 'nachgereichte ' : ''}Berichtsheft von ${name} wurde${am} durchgesehen: Es ist ohne Beanstandung.`; stand = 'ohne Beanstandung'; }
    else if (!nz.length) { satz = `die Nachweise zum Berichtsheft von ${name} sind eingegangen und wurden${am} geprüft. Die beanstandeten Punkte sind erledigt.`; stand = 'Nachweis erbracht'; }
    else { satz = `das Berichtsheft von ${name} wurde${am} erneut geprüft; die Nachreichung ist damit abgeschlossen.`; stand = 'Nachreichung abgeschlossen'; }
    const offen = [];
    if (nz.length) offen.push('Bitte achten Sie bis zur nächsten Durchsicht noch auf Folgendes:\n' + nz.map(z => '  → ' + z).join('\n'));
    if (bem.length) offen.push(bem.map((z, i) => (i ? '           ' : 'Bemerkung: ') + z).join('\n'));
    return { ergebnis_satz: satz, offen_block: offen.join('\n\n'), betreff_stand: stand,
      anlage_satz: mitBogen ? 'Den aktuellen Durchsichtsbogen fügen wir als Anlage bei.' : '' };
  },
  // Versand zu einer Wiedervorlage buchen (beide Wege: mailto und Entwurf)
  _wvVersandBuchen(p, zusatz) {
    if (p.fristNeu && p.wvId) {
      App.run("UPDATE wiedervorlagen SET frist_datum=?, status='offen', geaendert_am=datetime('now','localtime') WHERE id=?", [p.fristNeu, p.wvId]);
    }
    // Versandnachweis (Datum, Art, Mahnstufe) + Notiz
    if (p.wvId) this.versandVermerken(p.wvId, 'email', p.typ, [p.fristNeu ? 'neue Frist ' + formatDate(p.fristNeu) : '', zusatz || ''].filter(Boolean).join(', '));
    // … und am Termin: der Betrieb kennt damit das aktuelle Ergebnis dieses Azubis
    const ke = p.wvId && p.typ !== 'beratung_betrieb' ? App.query('SELECT ke.* FROM kontrollergebnisse ke JOIN wiedervorlagen w ON w.kontrollergebnis_id=ke.id WHERE w.id=?', [p.wvId])[0] : null;
    if (ke && App.ergebnisStand(ke) !== 'offen') {
      App.versandMerken(ke.kontrolltermin_id, 'betrieb', ke.schueler_id, { weg: zusatz ? 'entwurf' : 'link', typ: p.typ || '', stand: App.ergebnisStand(ke) });
      this._nachbereitungMelden(ke.kontrolltermin_id);
    }
  },
  // Outlook-Entwurf (.eml) zur Wiedervorlage – mit dem aktuellen Durchsichtsbogen
  // als Anhang, wo die Vorlage einen vorsieht. Liefert { eml, anhaenge, name }.
  _wvEntwurf() {
    const p = window._pendingEmail || {}, m = this._wvMailCtx || {};
    if (!p.to) return null;
    const anhaenge = []; let fehlt = false;
    if (m.bogen) {
      try { const b = PDFExport.bogenBytes(m.bogen.terminId, m.bogen.schuelerId); if (b) anhaenge.push(b); else fehlt = true; }
      catch(e) { console.warn('Bogen für Anhang:', e); fehlt = true; }
    }
    const namen = anhaenge.map(b => App.emlAnhangName(b.name));
    // Die Zeile „Anlage: Durchsichtsbogen …“ der Vorlage weicht der Anlagenliste mit Dateinamen
    const text = String(p.body || '').replace(/\n+Anlage: Durchsichtsbogen[^\n]*/, '');
    const eml = App.emlErzeugen({ to: p.to, subject: p.subject, body: text + this._anlagenText(namen), html: this._mailHtml(p.subject, text, '', namen), anhaenge });
    return { eml, anhaenge, fehlt, name: App.safeFilename(['Betrieb', m.betrieb, m.azubi, todayStr()], 'eml') };
  },
  _wvEntwurfLaden() {
    const p = window._pendingEmail || {};
    if (!p.to) return App.toast('Keine E-Mail-Adresse – bitte nachtragen oder Text kopieren', 'warning');
    const e = this._wvEntwurf();
    if (!e) return;
    App.downloadBlob(e.eml, e.name, 'message/rfc822');
    this._wvVersandBuchen(p, 'Entwurf (.eml) erzeugt');
    App.closeModal();
    App.toast(`Entwurf${e.anhaenge.length ? ' mit Durchsichtsbogen' : ''} gespeichert – Datei doppelklicken, in Outlook senden`, 'success', 8000);
    if (e.fehlt) App.toast('Der Durchsichtsbogen ließ sich nicht erzeugen – bitte über „▤ Durchsichtsbogen (PDF)“ von Hand anhängen', 'warning', 12000);
    if (p.fristNeu) { try { Views.wiedervorlagen(); } catch(err) {} }
  },
  _wvFristNeuGeaendert(datum) {
    const m = this._wvMailCtx; if (!m || !datum) return;
    m.ctx.frist_neu = formatDate(datum);
    const { betreff, body } = this._mailVorlage(m.typ, m.ctx);
    window._pendingEmail.subject = betreff; window._pendingEmail.body = body; window._pendingEmail.fristNeu = datum;
    const b = document.getElementById('wvMailBody'); if (b) b.textContent = body;
    const s = document.getElementById('wvMailBetreff'); if (s) s.textContent = betreff;
  },
  _wvMailOeffnen() {
    const p = window._pendingEmail || {};
    if (!p.to) return App.toast('Keine E-Mail-Adresse – bitte nachtragen oder Text kopieren', 'warning');
    this._wvVersandBuchen(p);
    this.openMailto(p.to, p.subject, p.body);
    App.closeModal();
    if (p.fristNeu) { App.toast('Neue Frist gespeichert', 'success'); try { Views.wiedervorlagen(); } catch(e) {} }
  },
  async _betriebEmailNachtragenWV(betriebId, wvId) {
    const adr = await App.prompt('E-Mail-Adresse des Betriebs (wird in den Stammdaten gespeichert):', { titel: 'E-Mail-Adresse nachtragen', ok: 'Speichern', platzhalter: 'name@betrieb.de' });
    if (!adr) return;
    App.run('UPDATE betriebe SET email=? WHERE id=?', [adr.trim(), betriebId]);
    this.emailBetriebWV(wvId);
  },
  generateWVPDF(wvId) {
    const w = App.query('SELECT * FROM wiedervorlagen WHERE id=?', [wvId])[0];
    if (!w) return;
    // derselbe Bogen wie im Entwurf: die jüngste bewertete Durchsicht
    const ke = this._wvBogenKe(w);
    if (ke) PDFExport.generateSingle(ke.kontrolltermin_id, w.schueler_id);
    else App.toast('Kein Kontrollergebnis für PDF gefunden', 'warning');
  },

  // ── D) Nachhol-Aufforderung an Betriebe (am Kontrolltag abwesende Azubis) ──
  // typ 'digital_nachreichen': dieselbe Liste für Azubis, deren Heft digital nachgereicht wird
  emailNachholung(terminId, schuelerIds, frist, typ) {
    const t = this._ctxTermin(terminId);
    if (!t) return;
    const digital = typ === 'digital_nachreichen';
    const ids = new Set(schuelerIds || []);
    const { betriebe } = this._betriebeDesTermins(terminId, true);
    const betroffen = betriebe.map(g => ({ ...g, azubis: g.azubis.filter(a => ids.has(a.id)) })).filter(g => g.azubis.length);
    if (!betroffen.length) return App.toast(digital ? 'Keine Azubis, die ihr Berichtsheft digital nachreichen' : 'Keine abwesenden Azubis', 'info');
    // Frist aus dem Abschluss-Dialog: gilt als Datum der Nachholung, solange dort
    // noch nichts eingetragen und kein Nachholtermin angelegt ist
    if (!digital && frist && App.nachholung(terminId).quelle === 'standard' && frist !== App.nachholung(terminId).datum) App.nachholungSetzen(terminId, { datum: frist });
    const fristTxt = digital ? formatDate(frist || App.wvFrist('digital_nachreichen')) : formatDate(App.nachholung(terminId).datum);
    this._individualData = null;
    let listHtml = '';
    betroffen.forEach((g, idx) => {
      listHtml += `<div style="padding:8px 10px;margin-bottom:6px;background:${g.email ? 'var(--clr-warm)' : 'var(--clr-red-light)'};border-radius:var(--radius);font-size:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div><strong>${esc(g.name)}</strong> · ${g.azubis.map(a => esc(a.nachname + ', ' + a.vorname)).join(' / ')}<div style="font-size:12px">${g.email ? '✉︎ ' + esc(g.email) : '<span style="color:var(--clr-red)">Keine E-Mail – Brief drucken</span>'}</div></div>
        ${g.email ? `<button class="btn btn-sm" style="background:var(--clr-forest);color:var(--clr-white);border:none;font-size:12px" onclick="Workflows._nachholungMail(${idx})">✉︎ Senden</button>` : `<button class="btn btn-sm btn-secondary" style="font-size:12px" onclick="Workflows.briefeBearbeiten(${terminId}, { nurKey: Workflows._nachholung.betroffen[${idx}].key })">✎ Brief</button>`}
      </div>`;
    });
    this._nachholung = { t, terminId, betroffen, fristTxt, typ: digital ? 'digital_nachreichen' : 'nachholung' };
    App.openModal(`${digital ? 'Berichtsheft digital nachreichen' : 'Nachhol-Aufforderung'} – ${betroffen.length} Betrieb(e)`, `
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">${digital
        ? `Berichtshefte, die am ${t.ctx.datum} nicht vorlagen und digital nachgereicht werden: Die Betriebe werden gebeten, das Heft bis <strong>${esc(fristTxt)}</strong> als PDF an ${esc(App.antwortEmail() || 'das Postfach der Ausbildungsberatung')} zu senden (Vorlage „Berichtsheft digital nachreichen"). Eigene E-Mails an die Azubis: Termin → Nachbereitung → E-Mails an Betriebe.`
        : `Abwesende Azubis vom ${t.ctx.datum}: Die Betriebe werden gebeten, das Berichtsheft nachzureichen (Vorlage „Nachhol-Aufforderung"). Datum, Form und Ort stehen in der Zeile „Nachholung“ – sie gelten auch für die E-Mails der Nachbereitung.`}</div>
      ${digital ? '' : `<div id="nachholOption" style="margin-bottom:8px">${this._nachholOptionHtml(terminId)}</div>`}
      ${listHtml}`, `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>`);
  },
  _nachholungMail(idx) {
    const n = this._nachholung; if (!n) return;
    const g = n.betroffen[idx];
    const digital = n.typ === 'digital_nachreichen';
    const ctx = this._antwortCtx({ ...n.t.ctx, anrede: this._anredeWennAn(g.ap), azubi_block: this._azubiBlock(g.azubis, false),
      azubi_namen: g.azubis.map(a => this._nameLj(a, null, true)).join(' / '),
      ...(digital ? { frist: n.fristTxt } : this._nachholCtx(n.terminId, 'nachholung', g.azubis, 'betrieb')) });
    const { betreff, body } = this._mailVorlage(n.typ || 'nachholung', ctx);
    this.openMailto(g.email, betreff, body);
    App.versandMerken(n.terminId, 'betrieb', g.azubis.map(a => a.id), { weg: 'link', typ: n.typ, stand: App.versandStaende(g.azubis) });
    this._nachbereitungMelden(n.terminId);
  },

  // ── D2) Sammel-Erinnerung je Betrieb: alle offenen/überfälligen WV eines Betriebs in EINER Mail ──
  // ids (optional): nur diese Wiedervorlagen (Auswahl in der Liste)
  _sammelGruppen(nurUeberfaellig, ids) {
    const wahl = Array.isArray(ids) && ids.length ? new Set(ids.map(Number)) : null;
    const heute = todayStr();
    const rows = App.query(`SELECT w.*, s.nachname, s.vorname, s.betrieb_id, s.ausbildungsstaette, s.zustaendiges_amt,
        b.name AS b_name, b.vorname AS b_vorname, b.email AS b_email, b.ansprechpartner AS b_ap
      FROM wiedervorlagen w JOIN schueler s ON s.id=w.schueler_id LEFT JOIN betriebe b ON b.id=s.betrieb_id
      WHERE w.status IN ('offen','ueberfaellig') ORDER BY b.name, s.nachname`);
    const gruppen = {};
    // Wiederholer müssen kein Heft mehr nachreichen: keine Erinnerung, außer
    // die Wiedervorlage wurde ausdrücklich angehakt
    const sids = [...new Set(rows.map(w => w.schueler_id))];
    const heft = wahl || !sids.length ? null : App.heftStand(App.query(`SELECT * FROM schueler WHERE id IN (${sids.join(',')})`));
    rows.forEach(w => {
      if (wahl && !wahl.has(Number(w.id))) return;
      if (App.istFremdesAmt(w)) return;
      if (heft && w.art !== 'beratung_betrieb' && heft.get(w.schueler_id)?.frei) return;
      const ueberfaellig = w.status === 'ueberfaellig' || (w.frist_datum && w.frist_datum < heute);
      if (nurUeberfaellig && !ueberfaellig) return;
      const key = w.betrieb_id || ('n:' + (w.ausbildungsstaette || '?'));
      if (!gruppen[key]) gruppen[key] = { key, betriebId: w.betrieb_id || null, name: w.b_name || w.ausbildungsstaette || '?', email: App.betriebEmailText(w.betrieb_id || null, w.b_email || ''), ap: this._ansprechperson({ b_ap: w.b_ap, b_vorname: w.b_vorname, b_name: w.b_name }), wvs: [] };
      gruppen[key].wvs.push({ ...w, ueberfaellig });
    });
    return Object.values(gruppen).filter(g => g.wvs.length);
  },
  sammelErinnerung(nurUeberfaellig, ids) {
    this._sammelIds = Array.isArray(ids) && ids.length ? ids.map(Number) : null;
    const gruppen = this._sammelGruppen(!!nurUeberfaellig, this._sammelIds);
    if (!gruppen.length) return App.toast(this._sammelIds ? 'In der Auswahl ist keine offene Wiedervorlage (eigenes Amt)' : 'Keine offenen Wiedervorlagen (eigenes Amt)', 'info');
    this._sammel = gruppen;
    App.openModal(`✉︎ Sammel-Erinnerung je Betrieb (${gruppen.length})${this._sammelIds ? ' – Auswahl' : ''}`, `
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">Je Betrieb EINE E-Mail mit allen offenen Nachweisen (Vorlage „Sammel-Erinnerung"). Jeder Versand wird an den Wiedervorlagen vermerkt (Datum, Mahnstufe).
        <label style="margin-left:8px;cursor:pointer"><input type="checkbox" ${nurUeberfaellig ? 'checked' : ''} onchange="App.closeModal();Workflows.sammelErinnerung(this.checked, Workflows._sammelIds)"> nur überfällige</label></div>
      ${gruppen.map((g, i) => `<div style="padding:8px 10px;margin-bottom:6px;background:${g.email ? 'var(--clr-warm)' : 'var(--clr-red-light)'};border-radius:var(--radius);font-size:12px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><strong>${esc(g.name)}</strong> <span style="color:var(--clr-text-light)">${g.wvs.length} WV${g.wvs.some(w => w.ueberfaellig) ? ' · <span style="color:var(--clr-red)">überfällig</span>' : ''}</span>
          <span style="margin-left:auto">${g.email ? `<button class="btn btn-sm" style="background:var(--clr-forest);color:var(--clr-white);border:none;font-size:12px" onclick="Workflows._sammelMail(${i})">✉︎ Senden</button>` : '<span style="color:var(--clr-red)">Keine E-Mail hinterlegt</span>'}</span></div>
        <div style="margin-top:4px">${g.wvs.map(w => `${esc(w.nachname)}, ${esc(w.vorname)} – ${esc(wvArtLabel(w.art))}, ${esc(App.wvFristAngabe(w))}${w.mahnstufe ? ` (${w.mahnstufe}× angeschrieben)` : ''}`).join('<br>')}</div>
      </div>`).join('')}`, '<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>');
  },
  _sammelBlock(g) {
    return g.wvs.map(w => `  - ${w.nachname}, ${w.vorname}: ${wvArtLabel(w.art)}, ${App.wvFristAngabe(w)}${w.ueberfaellig ? ' (überschritten)' : ''}`).join('\n');
  },
  _sammelMail(i) {
    const g = (this._sammel || [])[i];
    if (!g) return;
    const pruefer = (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || App.currentUser || 'Ausbildungsberater';
    const ctx = this._antwortCtx({ ...App.absenderCtx(pruefer), anrede: this._anredeWennAn(g.ap), azubi_block: this._sammelBlock(g),
      azubi_namen: g.wvs.map(w => w.nachname + ', ' + w.vorname).filter((v, k, a) => a.indexOf(v) === k).join(' / ') });
    const { betreff, body } = this._mailVorlage('wv_sammel', ctx);
    this.openMailto(g.email, betreff, body);
    g.wvs.forEach(w => this.versandVermerken(w.id, 'email', w.mahnstufe ? 'wv_erinnerung' : 'wv_mahnung', 'Sammel-Erinnerung'));
    App.toast(`Sammel-Erinnerung an ${g.name} geöffnet – ${g.wvs.length} Wiedervorlage(n) vermerkt`, 'success');
    try { if (App.currentView === 'wiedervorlagen') Views.wiedervorlagen(); } catch(e) {}
  },

  // ── E) Übergabeschreiben an ein fremdes Amt ──
  emailAmtUebergabe(terminId, amt) {
    const t = this._ctxTermin(terminId);
    if (!t) return;
    const liste = t.schuelerList.filter(s => s.zustaendiges_amt === amt);
    if (!liste.length) return App.toast('Keine Azubis dieses Amts im Termin', 'warning');
    const to = (App.aemterEmails()[amt] || '').trim();
    const ctx = { ...t.ctx, amt, amt_name: App.AEMTER[amt] || amt, anzahl: String(liste.length),
      azubi_liste: '  - ' + liste.map(s => `${s.nachname}, ${s.vorname}`).join('\n  - '),
      anlagen: `Durchsichtsbögen (${liste.length}), Übergabeliste (Excel)` };
    const { betreff, body } = this._mailVorlage('amt_uebergabe', ctx);
    window._pendingEmail = { to, subject: betreff, body, amtTermin: terminId };
    App.openModal(`✉︎ Übergabeschreiben an ${esc(App.amtLabel(amt))}`, `
      <div style="font-size:13px">
        <div><strong>An:</strong> ${to ? esc(to) : '<span style="color:var(--clr-red)">Keine E-Mail für dieses Amt hinterlegt</span>'}
          ${!to ? `<input class="form-control" id="mAmtEmail" placeholder="E-Mail des zuständigen Beraters" style="display:inline-block;width:280px;padding:3px 6px;margin-left:6px"> <span style="font-size:12px;color:var(--clr-text-light)">(wird für dieses Amt gespeichert)</span>` : ''}
        </div>
        <div><strong>Betreff:</strong> ${esc(betreff)}</div>
        <hr style="margin:8px 0;border-color:var(--clr-sand)">
        <pre style="white-space:pre-wrap;font-family:inherit;font-size:12px;max-height:260px;overflow-y:auto">${esc(body)}</pre>
      </div>
      <div style="margin-top:8px;padding:8px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">
        <strong>Anlagen erzeugen:</strong>
        <button class="btn btn-sm btn-secondary" style="margin-left:6px" onclick="PlanungHandler.exportAmtPDF(${terminId},'${esc(amt)}')">▤ Bögen (PDF)</button>
        <button class="btn btn-sm btn-secondary" onclick="PlanungHandler.exportAmtExcel(${terminId},'${esc(amt)}')">Liste (Excel)</button>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-secondary" onclick="navigator.clipboard.writeText('An: '+(window._pendingEmail.to||'')+'\\nBetreff: '+window._pendingEmail.subject+'\\n\\n'+window._pendingEmail.body);App.toast('In Zwischenablage kopiert','success')">▤ Kopieren</button>
        <button class="btn btn-primary" onclick="Workflows._amtMailOeffnen('${esc(amt)}')">✉︎ In Outlook öffnen</button>`);
  },
  _amtMailOeffnen(amt) {
    let to = window._pendingEmail.to;
    const inp = document.getElementById('mAmtEmail');
    if (!to && inp && inp.value.trim()) {
      to = inp.value.trim();
      const map = App.aemterEmails(); map[amt] = to;
      App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('aemter_email',?)", [JSON.stringify(map)]);
    }
    if (!to) return App.toast('Bitte E-Mail-Adresse eingeben oder Text kopieren', 'warning');
    this.openMailto(to, window._pendingEmail.subject, window._pendingEmail.body);
    const tid = window._pendingEmail.amtTermin;
    if (tid) { App.versandMerken(tid, 'amt', amt, { weg: 'link' }); this._nachbereitungMelden(tid); }
    App.closeModal();
  },

  // ── Helper: mailto öffnen – ohne stilles Abschneiden ──
  // Lange Texte (Windows-mailto-Grenze ~2000 Zeichen): Text in die
  // Zwischenablage, Mail nur mit Betreff öffnen, deutlicher Hinweis.
  MAILTO_MAX: 1900,
  _mailtoUrl(to, subject, body, cc, bcc) {
    const params = [];
    // Mehrere Empfänger: Outlook trennt im mailto-Link mit Semikolon
    const adr = v => String(v || '').split(/[;,]/).map(x => x.trim()).filter(Boolean).join(';');
    to = adr(to); cc = adr(cc);
    if (cc) params.push('cc=' + encodeURIComponent(cc));
    if (bcc) params.push('bcc=' + encodeURIComponent(bcc));
    const base = `mailto:${to || ''}?subject=${encodeURIComponent(subject || '')}`;
    const rest = params.length ? '&' + params.join('&') : '';
    return { base, rest, full: base + '&body=' + encodeURIComponent(body || '') + rest };
  },
  // Passt die Mail komplett in den Link? (sonst landet der Text in der Zwischenablage)
  mailtoPasst(to, subject, body, cc, bcc) {
    return this._mailtoUrl(to, subject, body, cc, bcc).full.length <= this.MAILTO_MAX;
  },
  // opts.still: keine Toasts – der Aufrufer zeigt den Stand selbst (Betriebsliste).
  // Rückgabe { geoeffnet, zwischenablage }.
  openMailto(to, subject, body, cc, bcc, opts) {
    const still = !!(opts && opts.still);
    const { base, rest, full } = this._mailtoUrl(to, subject, body, cc, bcc);
    let url = full, hinweis = '', zwischenablage = false;
    if (full.length > this.MAILTO_MAX) {
      url = base + rest;
      zwischenablage = true;
      try { navigator.clipboard.writeText(body || ''); } catch(e) {}
      hinweis = 'Der Text ist zu lang für den E-Mail-Link – er wurde in die Zwischenablage kopiert: bitte in der geöffneten E-Mail mit Strg+V einfügen.';
      if (url.length > this.MAILTO_MAX && bcc) {
        url = base;
        try { navigator.clipboard.writeText(`BCC: ${bcc}\n\n${body || ''}`); } catch(e) {}
        hinweis = 'Empfängerliste und Text wurden in die Zwischenablage kopiert (zu lang für den Link) – bitte in der E-Mail einfügen.';
      }
    }
    // Nicht window.open(url, '_self'): Chrome meldet bei file:-Seiten dafür
    // „Unsafe attempt to load URL" – location.href öffnet das Mailprogramm
    // ohne diese Warnung
    let w = null;
    try { location.href = url; w = window; } catch(e) { w = null; }
    if (hinweis && !still) App.toast(hinweis, 'warning');
    if (!w) {
      Promise.resolve().then(() => navigator.clipboard.writeText(`An: ${to}${cc ? '\nCC: ' + cc : ''}${bcc ? '\nBCC: ' + bcc : ''}\nBetreff: ${subject}\n\n${body}`)).then(() => {
        if (!still) App.toast('E-Mail konnte nicht geöffnet werden – Text in Zwischenablage kopiert', 'warning');
      }).catch(() => { if (!still) App.toast('E-Mail-Client konnte nicht geöffnet werden. Bitte manuell senden.', 'error'); });
    }
    return { geoeffnet: !!w, zwischenablage };
  }
};
