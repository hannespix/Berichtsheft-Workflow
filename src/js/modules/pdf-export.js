const PDFExport = {
  // Fehltage gesamt für den Bogen: jüngste Durchsicht → live aus Wochen + Pauschale;
  // ältere Durchsicht → gespeicherter Stand, leer/0 → ebenfalls live
  fehltageGesamtFuer(ke, schuelerId) {
    if (!ke) return 0;
    const gespeichert = parseInt(ke.fehltage_gesamt) || 0;
    let juengste = true;
    try { const f = App.getFehltageGesamt(schuelerId); juengste = !f.keId || f.keId === ke.id; } catch(e) {}
    if (!juengste && gespeichert > 0) return gespeichert;
    try { return App.fehltageGesamtKE(ke).gesamt; } catch(e) { return gespeichert; }
  },
  // Hinweis unter den Fehltagen im Ergebnisblock (für den Betrieb, der den Bogen erhält)
  FEHLTAGE_HINWEIS: 'Weichen die angegebenen Fehltage von den Fehltagen in Ihrer betrieblichen Dokumentation ab, wenden Sie sich bitte an die Ausbildungsberatung.',

  generateBatch(transform, termin, terminId, schuelerList, opts) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');
    const eLbl = {in_ordnung:'In Ordnung',nachholung_naechste_durchsicht:'Nachholung bis nächste Durchsicht',sachberichte_wetter_email:'Erfahrungsberichte (Wetter) per E-Mail',berichte_bis_termin_email:'Berichte per E-Mail bis Termin',persoenliche_vorlage_rp:'Persönliche Vorlage im RP',post_an_rp:'Per Post ans RP'};
    const codeLabels = {A:'Unterschrift Azubi',B:'Unterschrift Ausbilder',C:'Berufsschul-/ÜBA-Themen',D:'Wetter',E:'Inhaltlich lückenhaft',F:'Berichte fehlen komplett',G:'Datum/KW falsch',H:'Fehltage',I:'Sonstiges'};
    const LM = 10; // left margin
    const RM = 200; // right margin (210 - 10)
    const PW = RM - LM; // page width usable = 190
    const CW = PW / 13; // cell width = ~14.6mm
    // Zellhöhe: bei vier oder mehr Rastern (März-Beginner, Verlängerer) flacher,
    // damit Raster, Pflichtteile und Ergebnis möglichst auf eine Seite passen
    const CH_STD = 10;

    // Farben nach Landes-CI (wie die Oberfläche): Warm-Schwarz als Primär-
    // farbe, BaWü-Gelb als Akzent, warme Grautöne für Flächen und Linien.
    // Grün, Rot und Orange bleiben reine Statusfarben.
    const COL_INK = [42, 38, 35];         // --clr-forest (BaWü Warm-Schwarz)
    const COL_GELB = [255, 252, 0];       // --clr-gelb
    const COL_GREEN = [63, 107, 10];      // --clr-green (Status OK)
    const COL_GREEN_LIGHT = [239, 245, 228];
    const COL_RED = [192, 57, 43];
    const COL_RED_LIGHT = [253, 240, 239];
    const COL_AMBER = [169, 78, 0];       // --clr-amber (Hinweis / Fehltage)
    const COL_AMBER_LIGHT = [255, 245, 230];
    const COL_GRAY = [108, 101, 96];      // --clr-sage
    const COL_BORDER = [228, 225, 222];   // --clr-sand
    const COL_WARM = [242, 240, 239];     // --clr-warm
    const COL_INACTIVE = [235, 233, 231];
    const logo = this._logoDataUrl();

    // Schule/Klasse JE AZUBI (tatsächlicher Standort inkl. Landesfachklasse) –
    // nicht pauschal die Termin-Schule: der Bogen eines LFK-Gasts oder
    // Fremd-Amt-Azubis würde sonst mit falscher Schul-/Klassenangabe
    // weitergegeben.
    const schuelerInfo = {};
    schuelerList.forEach(s => {
      try {
        const kl = App.query('SELECT k.klassenbezeichnung, bs.name as schule FROM klassen k LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE k.id=?', [s.klasse_id])[0] || {};
        const ak = App.getAktuelleSchule({ ...s, schule: kl.schule || '' });
        schuelerInfo[s.id] = {
          schule: (ak && ak.schule) || kl.schule || termin.schule || '',
          klasse: kl.klassenbezeichnung || termin.klassenbezeichnung || '',
          lfk: !!(ak && ak.isLandesfachklasse),
        };
      } catch(e) { schuelerInfo[s.id] = { schule: termin.schule || '', klasse: termin.klassenbezeichnung || '', lfk: false }; }
    });

    schuelerList.forEach((s, idx) => {
      if (idx > 0) doc.addPage();
      const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, s.id])[0];
      const kwData = {};
      if (ke) App.query('SELECT * FROM kw_status WHERE schueler_id=?', [s.id]).forEach(r => {
        kwData[`${r.ausbildungsjahr}_${r.kalenderwoche}`] = {codes:r.maengel_codes,behoben:r.behobene_codes,fehltage:r.fehltage,geprueft:r.geprueft};
      });

      let y = 10;

      // ══════════════════════════════════════
      // 1) KOPF im Landes-CI: Logo links, Titel und Datum, Gelb-Akzent
      // ══════════════════════════════════════
      let logoH = 0;
      if (logo) {
        try { doc.addImage(logo.data, logo.format || 'PNG', LM, y, 36, 36 / logo.ratio, undefined, 'FAST'); logoH = 36 / logo.ratio; } catch(e) { logoH = 0; }
      }
      doc.setTextColor(...COL_INK);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
      doc.text('Berichtsheftdurchsicht', RM, y + 6, { align: 'right' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...COL_GRAY);
      // Vorlage des Hefts: digital vorgelegt (Gerät am Termin oder PDF per E-Mail) steht im Kopf
      doc.text(`Kontrolle am ${formatDate(termin.geplant_datum)}${ke && ke.heft_form === 'digital' ? ' · Berichtsheft digital vorgelegt' : ''}`, RM, y + 11, { align: 'right' });
      y += Math.max(logoH, 12) + 3;
      doc.setFillColor(...COL_GELB);
      doc.rect(LM, y, PW, 1.6, 'F');
      y += 4;

      // ══════════════════════════════════════
      // 2) INFO GRID (2 rows, structured)
      // ══════════════════════════════════════
      doc.setFillColor(...COL_WARM);
      doc.rect(LM, y, PW, 16, 'F');
      doc.setDrawColor(...COL_BORDER);
      doc.rect(LM, y, PW, 16);
      // Dividers
      doc.line(LM, y + 8, RM, y + 8);
      doc.line(LM + PW * 0.55, y, LM + PW * 0.55, y + 16);

      doc.setTextColor(0); doc.setFontSize(7);
      // Row 1
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...COL_GRAY);
      doc.text('NAME', LM + 3, y + 3);
      doc.text('SCHULE / KLASSE', LM + PW * 0.55 + 3, y + 3);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...COL_INK);
      // Lange Namen erst kleiner, dann gekürzt – sie liefen sonst in die Nachbarspalte
      const passend = (text, x, yy, breite, groesse) => {
        let t = App.pdfZeichen ? App.pdfZeichen(String(text || '')) : String(text || ''), g = groesse;
        doc.setFontSize(g);
        while (g > 6 && doc.getTextWidth(t) > breite) doc.setFontSize(g -= 0.5);
        if (doc.getTextWidth(t) > breite) { while (t.length > 1 && doc.getTextWidth(t + '…') > breite) t = t.slice(0, -1); t += '…'; }
        doc.text(t, x, yy); doc.setFontSize(groesse);
      };
      const spL = PW * 0.55 - 6, spR = PW * 0.45 - 6;
      passend(`${s.nachname}, ${s.vorname}`, LM + 3, y + 7, spL, 10);
      doc.setFontSize(8);
      const si = schuelerInfo[s.id] || { schule: termin.schule || '', klasse: termin.klassenbezeichnung || '', lfk: false };
      passend([`${si.schule || ''}${si.lfk ? ' (LFK)' : ''}`.trim(), si.klasse].filter(Boolean).join(' – '), LM + PW * 0.55 + 3, y + 7, spR, 8);
      // Row 2
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...COL_GRAY);
      doc.text('AUSBILDUNGSSTÄTTE', LM + 3, y + 11);
      doc.text('PRÜFER', LM + PW * 0.55 + 3, y + 11);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...COL_INK);
      const betrieb = s.betrieb_id ? App.query('SELECT * FROM betriebe WHERE id=?', [s.betrieb_id])[0] : null;
      const betriebName = betrieb ? ((betrieb.zusatzbezeichnung ? betrieb.zusatzbezeichnung + ' ' : '') + betrieb.name + (betrieb.ort ? ', ' + betrieb.ort : '')) : (s.ausbildungsstaette || '');
      passend(betriebName, LM + 3, y + 15, spL, 8);
      passend(termin.pruefer || '–', LM + PW * 0.55 + 3, y + 15, spR, 8);
      y += 19;

      // ══════════════════════════════════════
      // 3) KW-RASTER je Ausbildungsjahr – nur der AKTUELLE Stand jeder Woche
      //    (behobene Codes erscheinen nicht mehr: eine Zelle zeigte sonst
      //    „H1“ und „(H)“ übereinander), inaktive Wochen grau, viele Codes
      //    kompakt, Kopf mit Schuljahr und Lehrjahr
      // ══════════════════════════════════════
      // Zeilen = Ausbildungsjahre ab dem Ausbildungsbeginn laut Stammdaten
      // (App.rasterInfo); jede Zelle trägt ihre gespeicherte Kennung (aj, kw).
      // Einträge außerhalb der Ausbildungszeit stehen in einem eigenen Block.
      const rInfo = App.rasterInfo(s.id);
      const rJahre = rInfo.jahre.slice();
      try {
        const waisen = App.rasterWaisen(s.id);
        if (waisen.length) rJahre.push({ nr: 'x', index: rJahre.length, waisen: true, zellen: waisen.map(r => ({ aj: r.ausbildungsjahr, kw: r.kalenderwoche, aktiv: true })) });
      } catch(e) {}
      const schuelerAJs = rJahre.filter(j => !j.waisen);
      // Mehr als zwölf Rasterzeilen (früher Beginn: eine kurze Zeile mehr; vier
      // Lehrjahre): niedrigere Zellen, damit der Bogen auf eine Seite passt
      const rasterZeilenGesamt = schuelerAJs.reduce((n, j) => n + App.rasterZeilen(j.zellen).length, 0);
      const CH = schuelerAJs.length >= 4 || rasterZeilenGesamt > 12 ? 8.5 : CH_STD;
      let ljInfo = null, fehlJe = {};
      try { ljInfo = App._lehrjahrInfo ? App._lehrjahrInfo(s.id) : null; } catch(e) {}
      try { fehlJe = App.rasterFehltage(s.id); } catch(e) {}
      for (const jahr of rJahre) {
        // Page break if not enough room for AJ header + 4 KW rows (~50mm)
        if (y > 240) {
          doc.addPage();
          y = 10;
          // Mini header on continuation page
          doc.setFillColor(...COL_INK);
          doc.rect(LM, y, PW, 6, 'F');
          doc.setTextColor(255,255,255);
          doc.setFont('helvetica','bold'); doc.setFontSize(8);
          doc.text(`${s.nachname}, ${s.vorname} – Fortsetzung`, LM+3, y+4);
          y += 8;
        }
        const fehlSum = fehlJe[jahr.nr] || 0;
        let kopf = { titel: 'Außerhalb der Ausbildungszeit', zusatz: 'Einträge vor dem Beginn oder nach dem Ende laut Stammdaten' };
        if (!jahr.waisen) { try { kopf = App.rasterJahrLabel(s.id, jahr, ljInfo); } catch(e) { kopf = { titel: `Ausbildungsjahr ${jahr.nr}`, zusatz: '' }; } }
        const zeilen = App.rasterZeilen(jahr.zellen, !!jahr.waisen);

        // Rasterkopf: warme Fläche mit gelbem Marker, wie die Jahresköpfe am Bildschirm
        doc.setFillColor(...COL_WARM);
        doc.rect(LM, y, PW, 5.5, 'F');
        doc.setFillColor(...COL_GELB);
        doc.rect(LM, y, 2, 5.5, 'F');
        doc.setTextColor(...COL_INK);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
        // Kopf: „Ausbildungsjahr n“ + bei Beginn in KW 36 „Schuljahr 2025/26 · 2. Lehrjahr“,
        // sonst der Zeitraum der Zeile „01.08.2025 – 26.07.2026 · 1. Lehrjahr“
        const kopfTitel = jahr.waisen ? kopf.titel : `Ausbildungsjahr ${jahr.nr}`;
        doc.text(kopfTitel, LM + 4, y + 3.8);
        const titelBreite = doc.getTextWidth(kopfTitel);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...COL_GRAY);
        const kopfZusatz = jahr.waisen ? kopf.zusatz : (jahr.einfach ? [kopf.schuljahr ? `Schuljahr ${kopf.schuljahr}` : '', kopf.lehrjahr] : [kopf.zeitraum, kopf.lehrjahr]).filter(Boolean).join(' · ');
        if (kopfZusatz) doc.text(kopfZusatz, LM + 4 + titelBreite + 3, y + 3.8);
        doc.text(`Fehltage: ${fehlSum}`, RM - 3, y + 3.8, { align: 'right' });
        y += 6.5;

        // KW cells
        zeilen.forEach(row => {
          row.zellen.forEach((z, ci) => {
            const aj = z.aj, kw = z.kw;
            // KW 52 und 53 teilen sich ein Feld (halb: 1 = links, 2 = rechts) –
            // die Spalten bleiben über alle Jahre gleich
            const halb = row.halb[ci];
            const CWz = halb ? CW / 2 : CW;
            const x = LM + row.spalten[ci] * CW + (halb === 2 ? CWz : 0);
            const d = kwData[`${aj}_${kw}`];
            const codes = (d && d.codes ? d.codes : '').split(',').map(c => c.trim()).filter(Boolean);
            const fehl = d?.fehltage || 0;
            // Wochen außerhalb der Ausbildungszeit grau – außer sie tragen Einträge (Stand zeigen, nie verstecken)
            const istInaktiv = !z.aktiv && !codes.length && !fehl;
            const real = codes.filter(c => c !== 'H');       // Mängel/Hinweise außer Fehltage
            const zulMangel = real.length && App.istZulassungsMangel(real.join(','), ke);
            // Anzeige: Codes in Rasterreihenfolge, H mit Fehltagezahl, Fehltage ohne H als „H3“
            let anzeige = codes.slice();
            if (fehl > 0 && !anzeige.includes('H')) anzeige.push('H');
            anzeige = anzeige.map(c => c === 'H' && fehl > 0 ? `H${fehl}` : c);

            // Zellhintergrund: inaktiv grau · Zulassungsmangel rot (auch Wetter D) · Hinweis (I) orange · geprüft grün
            if (istInaktiv) { doc.setFillColor(...COL_INACTIVE); doc.rect(x, y, CWz, CH, 'F'); }
            else if (zulMangel) { doc.setFillColor(...COL_RED_LIGHT); doc.rect(x, y, CWz, CH, 'F'); }
            else if (real.length) { doc.setFillColor(...COL_AMBER_LIGHT); doc.rect(x, y, CWz, CH, 'F'); }
            else if (d && (d.geprueft || codes.length || fehl > 0)) { doc.setFillColor(...COL_GREEN_LIGHT); doc.rect(x, y, CWz, CH, 'F'); }
            doc.setDrawColor(...COL_BORDER);
            doc.rect(x, y, CWz, CH);

            // KW-Nummer oben links
            doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
            if (istInaktiv) doc.setTextColor(170, 166, 162);
            else if (zulMangel) doc.setTextColor(...COL_RED);
            else doc.setTextColor(100, 100, 100);
            doc.text(`${kw}`, x + 1.2, y + 3.5);
            if (istInaktiv) return;

            // Codes mittig: bis drei mit Leerzeichen, mehr kompakt und kleiner,
            // damit „ABCEFG“ in der Zelle bleibt statt in die Nachbarn zu laufen
            if (anzeige.length) {
              const n = anzeige.length;
              const text = n <= 3 && !(halb && n >= 3) ? anzeige.join(' ') : anzeige.join('');
              let fs = n <= 3 ? 8 : n <= 5 ? 7 : 6;
              doc.setFont('helvetica', 'bold'); doc.setFontSize(fs);
              while (fs > 4.5 && doc.getTextWidth(text) > CWz - 1.5) { fs -= 0.5; doc.setFontSize(fs); }
              doc.setTextColor(...(zulMangel ? COL_RED : COL_AMBER));
              doc.text(text, x + CWz / 2, y + CH - 2, { align: 'center' });
            }
          });
          y += CH + 0.3;
        });
        y += 1.5; // gap between AJs
      }

      // ══════════════════════════════════════
      // 4) LEGENDE
      // ══════════════════════════════════════
      doc.setFillColor(...COL_WARM);
      doc.setDrawColor(...COL_BORDER);
      doc.rect(LM, y, PW, 10, 'FD');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
      doc.setTextColor(...COL_INK);
      doc.text('LEGENDE:', LM + 2, y + 4);

      doc.setTextColor(50, 50, 50);
      const legendItems = Object.entries(codeLabels);
      // Row 1: A-E
      let lx = LM + 20;
      legendItems.slice(0, 5).forEach(([code, label]) => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.text(code, lx, y + 4);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.text(`=${label}`, lx + 3, y + 4);
        lx += 34;
      });
      // Row 2: F-I (Abstand nach Textbreite) + Farblegende rechts daneben
      lx = LM + 20;
      legendItems.slice(5).forEach(([code, label]) => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.text(code, lx, y + 8.5);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.text(`=${label}`, lx + 3, y + 8.5);
        lx += 3 + doc.getTextWidth(`=${label}`) + 4;
      });
      // Farblegende: Mangel · Hinweis · geprüft · außerhalb der Ausbildungszeit
      lx = Math.max(lx + 4, LM + 118);
      const swatch = (farbe, label, breite) => {
        doc.setFillColor(...farbe); doc.rect(lx, y + 6.5, 4, 3, 'F');
        doc.setDrawColor(...COL_BORDER); doc.rect(lx, y + 6.5, 4, 3);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(50, 50, 50);
        doc.text(label, lx + 5, y + 8.5);
        lx += breite;
      };
      swatch(COL_RED_LIGHT, 'Mangel', 16); swatch(COL_AMBER_LIGHT, 'Hinweis', 17); swatch(COL_GREEN_LIGHT, 'geprüft', 16); swatch(COL_INACTIVE, 'inaktiv', 0);

      y += 12;

      // ══════════════════════════════════════
      // 5) PFLICHTTEILE + FREIWILLIGE TEILE (page break if needed)
      // ══════════════════════════════════════
      if (y > 250) {
        doc.addPage(); y = 10;
        doc.setFillColor(...COL_INK); doc.rect(LM, y, PW, 6, 'F');
        doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(8);
        doc.text(`${s.nachname}, ${s.vorname} – Ergebnis`, LM+3, y+4);
        y += 8;
      }
      // Farbe nach Stufe: gut grün, Mangel rot, teilweise (Unterschrift/Skizze fehlt) orange
      const stufeFarbe = (st) => st === 'gut' ? COL_GREEN : st === 'mangel' ? COL_RED : st === 'teil' ? COL_AMBER : [160,160,160];
      const kurz = (t) => String(t).replace(/^nicht vorhanden$/, 'n. vorh.').replace(/^alles nicht vorhanden$/, 'alles n. vorh.').replace(/^Skizze nicht vorhanden$/, 'Skizze n. vorh.');
      const zeichneTeile = (teile, yy, grau) => {
        let px = LM + 18;
        teile.forEach(t => {
          doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
          doc.setTextColor(...(grau ? [100, 100, 100] : [60, 60, 60]));
          doc.text(t.nr, px, yy);
          doc.setFont('helvetica', 'normal'); doc.setFontSize(6);
          doc.text(t.label, px + 5, yy);
          let zx = px + 5;
          t.werte.forEach((w, wi) => {
            const text = (wi ? '· ' : '') + w.text;
            doc.setFont('helvetica', wi && w.stufe !== 'mangel' ? 'normal' : 'bold'); doc.setFontSize(wi ? 6 : 7);
            doc.setTextColor(...stufeFarbe(w.stufe));
            doc.text(text, zx, yy + (grau ? 2.5 : 3.5));
            zx += doc.getTextWidth(text) + 1.2;
          });
          px += 58;
        });
      };
      const wert = (feld, v) => ({ text: kurz(App.pflichtLabel(feld, v)), stufe: App.pflichtStufe(feld, v) });

      // Box background
      doc.setFillColor(250, 250, 250);
      doc.setDrawColor(...COL_BORDER);
      doc.rect(LM, y, PW, 15, 'FD');

      // PFLICHT: 1.1 Ausbildungsplan und 1.5 ÜBA (zulassungsrelevant, § 43 Abs. 1
      // Nr. 2 BBiG) sowie 1.4 „Der/die Auszubildende“ (Pflicht ohne Zulassungswirkung)
      doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
      doc.setTextColor(...COL_INK);
      doc.text('PFLICHT:', LM + 2, y + 4);
      const planDa = App.pflichtWert('p_1_1_ausbildungsplan', ke?.p_1_1_ausbildungsplan) === 'ja';
      const reqUBA = App.getRequiredUBA(s.fachrichtung_id), uba = ke?.bescheinigungen_anzahl || 0;
      const zus = App.zusammenstellung(ke);
      zeichneTeile([
        { nr: '1.1', label: 'Ausbildungsplan', werte: [wert('p_1_1_ausbildungsplan', ke?.p_1_1_ausbildungsplan),
          // Unterpunkte nur, wenn der Plan da ist – sonst sagt „nicht vorhanden“ schon alles
          ...(planDa && (ke?.p_1_1_gefuehrt === 'ja' || ke?.p_1_1_gefuehrt === 'nein') ? [wert('p_1_1_gefuehrt', ke.p_1_1_gefuehrt)] : []),
          ...(planDa && (ke?.p_1_1_unterschrift === 'ja' || ke?.p_1_1_unterschrift === 'nein') ? [wert('p_1_1_unterschrift', ke.p_1_1_unterschrift)] : [])] },
        { nr: '1.4', label: 'Der/die Auszubildende', werte: [wert('p_1_4_auszubildende', ke?.p_1_4_auszubildende)] },
        { nr: '1.5', label: 'Beschein. überbetr. Ausb.', werte: [{ text: `${uba}/${reqUBA}`, stufe: uba >= reqUBA ? 'gut' : uba > 0 ? 'teil' : '' },
          ...(zus ? [{ text: 'Zusammenst. ' + kurz(App.pflichtLabel('zusammenstellung', zus)), stufe: App.pflichtStufe('zusammenstellung', zus) }] : [])] },
      ], y + 4, false);

      // HINWEIS: 1.2 Zusatzvereinbarung (informativ), 1.6 Ausbildungsbetrieb / Skizze
      doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
      doc.setTextColor(...COL_GRAY);
      doc.text('HINWEIS:', LM + 2, y + 11.5);
      zeichneTeile([
        { nr: '1.2', label: 'Zusatzvereinbarung', werte: [wert('f_1_2_vertragliche_regelungen', ke?.f_1_2_vertragliche_regelungen)] },
        { nr: '1.6', label: 'Ausbildungsbetrieb / Skizze', werte: [wert('f_1_6_ausbildungsbetrieb', ke?.f_1_6_ausbildungsbetrieb)] },
      ], y + 11.5, true);

      y += 16;

      // ══════════════════════════════════════
      // 6) ERGEBNIS + BEMERKUNG BOX (dynamic height, proper overflow)
      // ══════════════════════════════════════
      // Page break if less than 50mm remaining
      if (y > 240) {
        doc.addPage(); y = 10;
        doc.setFillColor(...COL_INK); doc.rect(LM, y, PW, 6, 'F');
        doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(8);
        doc.text(`${s.nachname}, ${s.vorname} – Ergebnis`, LM+3, y+4);
        y += 8;
      }
      const halfW = PW * 0.5 - 6; // usable width per half minus padding
      const ergebnisText = eLbl[ke?.ergebnis] || 'Nicht kontrolliert';

      // Pre-calculate LEFT side content height
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      const ergebnisSplit = doc.splitTextToSize(ergebnisText, halfW);
      let leftH = 6 + (ergebnisSplit.length * 3.8) + 2; // header gap + text + gap
      // Fehltage line + Hinweis (zwei Zeilen, 6 pt)
      leftH += 5;
      doc.setFont('helvetica', 'italic'); doc.setFontSize(6);
      const fzHinweis = doc.splitTextToSize(PDFExport.FEHLTAGE_HINWEIS, halfW);
      leftH += fzHinweis.length * 2.6 + 1.5;
      // Zulassung / Prüfungsausschuss (eine Zeile, 4 mm Vorschub + Luft nach unten) –
      // fehlte in der Höhe: die Zeile hing auf der unteren Kastenlinie
      const zulZeile = !!(ke && (ke.zulassung_ap === 1 || ke.pruefungsausschuss === 1));
      if (zulZeile) leftH += 4 + 3;
      // WV section
      // Nur eine OFFENE Wiedervorlage gehört auf den Bogen. Vorher stand die
      // erste Wiedervorlage des Ergebnisses dort, gleich in welchem Stand –
      // „Wiedervorlage bis …“ blieb nach dem Erledigen stehen (Feldfall: Heft
      // nachträglich durchgesehen, Wiedervorlage erledigt, Bogen an den Betrieb).
      const wvAlle = ke ? App.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC', [ke.id]) : [];
      const wv = wvAlle.filter(w => w.status !== 'erledigt').slice(0, 1);
      const wvArt = wv.length ? wv[0].art : '';
      // Erledigt, das Ergebnis lautet aber weiter auf Mängel (Nachweis ohne neues
      // Ergebnis): eine grüne Zeile, damit der Bogen nicht wie offen aussieht
      const wvErledigt = PDFExport.erledigtZeile(ke, wvAlle);
      if (wvErledigt) leftH += 5;
      if (wv.length) {
        leftH += 5; // WV date line
        leftH += 4; // Art label
        if (wvArt === 'persoenliche_vorlage_rp' || wvArt === 'post_an_rp') {
          const addr = App.scalar("SELECT wert FROM einstellungen WHERE schluessel=?", [wvArt === 'persoenliche_vorlage_rp' ? 'rp_adresse_persoenlich' : 'rp_adresse_post']) || 'RP Freiburg, Ref. 31';
          leftH += 4 + addr.replace(/,\s*/g, '\n').split('\n').length * 3;
        } else {
          leftH += 7; // email line
        }
      }

      // Pre-calculate RIGHT side content height (Bemerkung)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      const bemLines = ke?.bemerkung ? doc.splitTextToSize(ke.bemerkung, halfW) : [];
      let rightH = 6 + Math.max(bemLines.length * 3.2, 4) + 2;

      // Box height: fit content, minimum 22mm
      const boxH = Math.max(leftH, rightH, 22);

      // Another page break if box won't fit
      if (y + boxH > 268) {
        doc.addPage(); y = 10;
        doc.setFillColor(...COL_INK); doc.rect(LM, y, PW, 6, 'F');
        doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(8);
        doc.text(`${s.nachname}, ${s.vorname} – Ergebnis`, LM+3, y+4);
        y += 8;
      }

      // Draw complete box (with bottom line!)
      doc.setDrawColor(...COL_INK);
      doc.setLineWidth(0.5);
      doc.rect(LM, y, PW, boxH); // complete box
      doc.setLineWidth(0.2);
      doc.setDrawColor(...COL_BORDER);
      // Center divider
      doc.line(LM + PW * 0.5, y, LM + PW * 0.5, y + boxH);

      // ── Left half: Ergebnis ──
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
      doc.setTextColor(...COL_INK);
      doc.text('ERGEBNIS', LM + 3, y + 4);

      doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      const ergebnisCol = ke?.ergebnis === 'in_ordnung' ? COL_GREEN : (ke?.ergebnis ? COL_RED : COL_GRAY);
      doc.setTextColor(...ergebnisCol);
      doc.text(ergebnisSplit, LM + 3, y + 9);

      // Fehltage
      let curY = y + 9 + ergebnisSplit.length * 3.8 + 2;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.setTextColor(80, 80, 80);
      // Fehltage mit Anteil an der bisherigen Ausbildungszeit (ohne Urlaub/Berufsschule) –
      // Prozent aus der GEDRUCKTEN Zahl, damit nie „7 (0,0 %)“ nebeneinander steht.
      // Die Zahl selbst: für die jüngste Durchsicht des Azubis live aus den Wochen
      // + Pauschale (App.fehltageGesamtKE) – die gespeicherte Spalte veraltete
      // (Bogen „Fehltage gesamt: 0“ bei 8/23/54 Fehltagen in den Jahren); ältere
      // Bögen behalten ihren damals gespeicherten Stand, solange er nicht leer ist.
      const fzGesamt = PDFExport.fehltageGesamtFuer(ke, s.id);
      let fzText = `Fehltage gesamt: ${fzGesamt}`;
      try {
        const fz = App.fehlzeitenStand(s);
        const pct = fz.arbeitstageBisher > 0 ? fzGesamt / fz.arbeitstageBisher * 100 : 0;
        fzText += ` (${pct.toFixed(1).replace('.', ',')} % der bisherigen Ausbildungszeit${pct >= fz.schwelle ? ' – über ' + fz.schwelle + ' %' : ''})`;
      } catch(e) {}
      doc.text(fzText, LM + 3, curY);
      // Hinweis für den Betrieb: Abweichungen zur eigenen Dokumentation melden
      doc.setFont('helvetica', 'italic'); doc.setFontSize(6);
      doc.setTextColor(...COL_GRAY);
      fzHinweis.forEach(z => { curY += 2.6; doc.text(z, LM + 3, curY); });
      curY += 1.5;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(80, 80, 80);
      // Zulassung trotz Abweichung / Prüfungsausschuss
      if (zulZeile) {
        curY += 4;
        const trotz = ke.zulassung_ap === 1 && String(ke.bemerkung || '').includes(KontrolleHandler.ZULASSUNG_TROTZ_PREFIX);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
        doc.setTextColor(...(ke.pruefungsausschuss === 1 && ke.zulassung_ap !== 1 ? COL_RED : [60, 100, 60]));
        doc.text([ke.zulassung_ap === 1 ? (trotz ? 'Zulassung trotz Abweichung (Einzelfall, s. Bemerkung)' : 'Berichtsheft-Voraussetzung erfüllt (§ 43 Abs. 1 Nr. 2 BBiG)') : '', ke.pruefungsausschuss === 1 ? 'Prüfungsausschuss (§ 46 BBiG)' : ''].filter(Boolean).join(' · '), LM + 3, curY);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(80, 80, 80);
      }

      // Wiedervorlage erledigt (Ergebnis weiter mit Mängeln)
      if (wvErledigt) {
        curY += 5;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
        doc.setTextColor(...COL_GREEN);
        doc.text(wvErledigt, LM + 3, curY);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(80, 80, 80);
      }
      // Wiedervorlage (nur offen)
      if (wv.length) {
        curY += 5;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
        doc.setTextColor(...COL_RED);
        // Der Termin ist freiwillig: mit Datum „bis …“ (persönliche Vorlage: „Termin im RP am …“),
        // ohne Datum „bei der nächsten Durchsicht“ bzw. „ohne Termin“ / „Termin nach Absprache“
        const wvKopf = (() => {
          const w0 = { art: wvArt, frist_datum: wv[0].frist_datum }, f = App.wvFristArt(w0), termin = App.wvIstTermin(wvArt);
          if (f === 'datum') return termin ? `Termin im RP am ${formatDate(w0.frist_datum)}` : `Wiedervorlage bis ${formatDate(w0.frist_datum)}`;
          if (f === 'naechste') return 'Wiedervorlage bei der nächsten Durchsicht';
          return termin ? 'Vorlage im RP – Termin nach Absprache' : 'Wiedervorlage (ohne Termin)';
        })();
        doc.text(wvKopf, LM + 3, curY);
        curY += 3.5;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5);
        doc.setTextColor(120, 50, 40);
        doc.text(wvArtLabel(wvArt), LM + 3, curY);
        curY += 4;
        // Context-specific address/email (clipped to box)
        const maxWvY = y + boxH - 2;
        if (curY < maxWvY) {
          if (wvArt === 'persoenliche_vorlage_rp' || wvArt === 'post_an_rp') {
            const addr = App.scalar("SELECT wert FROM einstellungen WHERE schluessel=?",
              [wvArt === 'persoenliche_vorlage_rp' ? 'rp_adresse_persoenlich' : 'rp_adresse_post']) || 'RP Freiburg, Ref. 31';
            doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
            doc.setTextColor(60, 60, 60);
            doc.text(wvArt === 'persoenliche_vorlage_rp' ? 'Persönlich abgeben bei:' : 'Per Post senden an:', LM + 3, curY);
            curY += 3;
            doc.setFont('helvetica', 'normal');
            addr.replace(/,\s*/g, '\n').split('\n').forEach(line => {
              if (curY < maxWvY) { doc.text(line.trim(), LM + 3, curY); curY += 3; }
            });
          } else if (wvArt === 'sachberichte_wetter_email' || wvArt === 'berichte_bis_termin_email') {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
            doc.setTextColor(60, 60, 60);
            doc.text('Per E-Mail senden an:', LM + 3, curY);
            curY += 3;
            doc.setFont('helvetica', 'normal');
            doc.text(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='email_freisprechung'") || 'Freisprechung.GB@rpf.bwl.de', LM + 3, curY);
          }
        }
      }

      // ── Right half: Bemerkung ──
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
      doc.setTextColor(...COL_INK);
      doc.text('BEMERKUNG', LM + PW * 0.5 + 3, y + 4);
      if (bemLines.length) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
        doc.setTextColor(40, 40, 40);
        const maxBemLines = Math.floor((boxH - 8) / 3.2);
        const visibleLines = bemLines.slice(0, maxBemLines);
        doc.text(visibleLines, LM + PW * 0.5 + 3, y + 9);
        if (bemLines.length > maxBemLines) {
          doc.setFontSize(6); doc.setTextColor(160,160,160);
          doc.text(`[+${bemLines.length - maxBemLines} Zeilen]`, LM + PW * 0.5 + 3, y + boxH - 2);
        }
      } else {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(7);
        doc.setTextColor(160, 160, 160);
        doc.text('Keine Bemerkung', LM + PW * 0.5 + 3, y + 9);
      }
      y += boxH + 4;

      // ══════════════════════════════════════
      // 7) DIGITALE SIGNATUR
      // ══════════════════════════════════════
      y = Math.max(y, 270);
      // Prüfer des Ergebnisses, sonst Termin-Prüfer; der letzte Schreiber nur als Notnagel
      const prName = (ke?.pruefer || termin.pruefer || ke?.geaendert_von || 'Ausbildungsberater').trim();
      // Namensvermerk einmal (rechts), keine Signatur im Rechtssinn (§ 126a BGB) –
      // deshalb „gez.“; links das Amt
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      doc.setTextColor(...COL_GRAY);
      doc.text('Regierungspräsidium Freiburg · Referat 31 · Ausbildungsberatung Gärtner', LM, y + 4);
      doc.setFont('helvetica', 'italic'); doc.setFontSize(8);
      doc.setTextColor(...COL_INK);
      doc.text(`gez. ${prName}`, RM, y, { align: 'right' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      doc.setTextColor(...COL_GRAY);
      doc.text('Ausbildungsberatung (Namensvermerk)', RM, y + 4, { align: 'right' });

      // Fußzeile mit Gelb-Akzent
      doc.setFillColor(...COL_GELB);
      doc.rect(LM, 289.2, PW, 1.2, 'F');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(5.5);
      doc.setTextColor(...COL_GRAY);
      doc.text('Regierungspräsidium Freiburg · Abteilung 3 · Berichtsheftkontrolle Gärtner', LM, 293);
      doc.text(`Erstellt: ${new Date().toLocaleDateString('de-DE')}`, RM, 293, { align: 'right' });
      doc.setLineWidth(0.2);
    });

    const dateStr = termin.geplant_datum.replace(/-/g,'');
    // Ein Azubi: Ergebnis gleich hinter dem Präfix („OK“ / „Maengel“), damit es
    // in jeder Anhangsliste sichtbar bleibt, auch wenn das Programm den Namen kürzt
    const status = schuelerList.length === 1 ? this.bogenStatusFuer(App.query('SELECT id, ergebnis FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, schuelerList[0].id])[0]) : '';
    const fname = schuelerList.length === 1
      ? `BH-Durchsicht_${status ? status + '_' : ''}${schuelerList[0].nachname}_${schuelerList[0].vorname}_${termin.schule}_${termin.klassenbezeichnung}_${dateStr}.pdf`
      : `BH-Durchsicht_${termin.schule}_${termin.klassenbezeichnung}_${schuelerList.length}Schueler_${dateStr}.pdf`;
    const dateiname = fname.replace(/[\/ \\\\:,;+]/g,'_');
    // Als Bytes zurückgeben (E-Mail-Entwürfe mit Anhang) statt herunterzuladen
    if (opts && opts.bytes) return { name: dateiname, bytes: new Uint8Array(doc.output('arraybuffer')) };
    doc.save(dateiname);
    App.toast(`PDF erstellt: ${schuelerList.length} Durchsichtsbög${schuelerList.length===1?'en':'en'}`, 'success');
  },

  _terminFuerBogen(terminId) {
    const termin = App.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!termin) return null;
    const klassen = App.getTerminKlassen(terminId);
    termin.klassenbezeichnung = klassen.map(k => k.klassenbezeichnung).join(' + ') || '–';
    const ortBs = App.getTerminSchule ? App.getTerminSchule(terminId) : null;
    termin.schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : 'Einsendung');
    return termin;
  },
  // Zeile für den Bogen, wenn die Wiedervorlage erledigt ist, das Ergebnis aber
  // weiter auf Mängel lautet – bei „In Ordnung“ und bei offener Wiedervorlage keine
  erledigtZeile(ke, wvAlle) {
    if (!ke || !ke.ergebnis || ke.ergebnis === 'in_ordnung') return '';
    const liste = wvAlle || [];
    if (!liste.length || liste.some(w => w.status !== 'erledigt')) return '';
    const w = liste[0];
    const auto = /^Automatisch erledigt/.test(w.erledigt_bemerkung || '');
    return `Erledigt${w.erledigt_datum ? ' am ' + formatDate(w.erledigt_datum) : ''} – ${auto ? 'bei erneuter Durchsicht in Ordnung' : 'Nachweis erbracht'}`;
  },
  // Single export for one Schüler
  generateSingle(terminId, schuelerId) {
    const termin = this._terminFuerBogen(terminId);
    if (!termin) return App.toast('Termin nicht gefunden', 'error');
    const s = App.query('SELECT * FROM schueler WHERE id=?', [schuelerId])[0];
    if (!s) return App.toast('Daten nicht gefunden', 'error');
    this.generateBatch(d=>d, termin, terminId, [s]);
  },
  // Ergebnis im Dateinamen: „OK“ (in Ordnung), „Maengel“ (jedes andere Ergebnis), '' (noch keins)
  // Status im Dateinamen mit Blick auf die Wiedervorlage: Mängel, deren
  // Wiedervorlage erledigt ist, heißen „Erledigt“ – der Betrieb bekommt den
  // korrigierten Bogen nicht unter dem Namen „Maengel“
  bogenStatusFuer(ke) {
    const status = this.bogenStatus(ke);
    if (status !== 'Maengel' || !ke || !ke.id) return status;
    try { return this.erledigtZeile(ke, App.query('SELECT status, erledigt_datum, erledigt_bemerkung FROM wiedervorlagen WHERE kontrollergebnis_id=? ORDER BY id DESC', [ke.id])) ? 'Erledigt' : status; } catch(e) { return status; }
  },
  bogenStatus(ke) {
    const e = ke && ke.ergebnis;
    return !e ? '' : e === 'in_ordnung' ? 'OK' : 'Maengel';
  },
  // Durchsichtsbogen eines Azubis als { name, bytes } – Anhang für E-Mail-Entwürfe
  bogenBytes(terminId, schuelerId) {
    const termin = this._terminFuerBogen(terminId);
    const s = termin && App.query('SELECT * FROM schueler WHERE id=?', [schuelerId])[0];
    if (!termin || !s) return null;
    return this.generateBatch(d=>d, termin, terminId, [s], { bytes: true });
  },

  // RPF-Logo aus der Kopfzeile der Oberfläche (in der gebauten Datei ein
  // data:-Bild); im Entwicklungsmodus über eine Zeichenfläche, ohne DOM null
  _logoDataUrl() {
    try {
      if (this._logoCache !== undefined) return this._logoCache;
      const img = typeof document !== 'undefined' && document.querySelector ? document.querySelector('img.topbar-logo--pos') : null;
      if (!img || !img.src) { this._logoCache = null; return null; }
      const ratio = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : 663 / 160;
      // Höchstens 900 px breit und als JPEG auf weißem Grund: jsPDF legt PNG-
      // Bilder unkomprimiert ab (~0,5 MB je PDF), JPEG bleibt bei ~30 KB.
      // Gedruckt wird das Logo mit 36–52 mm, dafür reichen 900 px.
      const bw = Math.min(img.naturalWidth || 663, 900), bh = Math.round(bw / ratio);
      const c = document.createElement('canvas'); c.width = bw; c.height = bh;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, bw, bh);
      ctx.drawImage(img, 0, 0, bw, bh);
      this._logoCache = { data: c.toDataURL('image/jpeg', 0.92), ratio, format: 'JPEG' };
      return this._logoCache;
    } catch(e) { this._logoCache = null; return null; }
  },

  // Einheitliche Fußzeile für alle erzeugten PDFs (Anschreiben, Listen)
  footer(doc, seite, gesamt) {
    try {
      doc.setFillColor(255, 252, 0); doc.rect(25, 282.5, 160, 1, 'F');
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(108, 101, 96);
      doc.text('Regierungspräsidium Freiburg · Berichtsheftkontrolle Gärtner', 25, 287);
      doc.text(`Erstellt: ${new Date().toLocaleDateString('de-DE')}${gesamt ? ` · Seite ${seite} von ${gesamt}` : ''}`, 185, 287, { align: 'right' });
      doc.setTextColor(0); doc.setLineWidth(0.2);
    } catch(e) {}
  }
};
