// ╔══════════════════════════════════════════════════════════════╗
// ║  HeftPdf – digitales Berichtsheft (PDF) automatisch prüfen    ║
// ╠══════════════════════════════════════════════════════════════╣
// ║  Liest ein per E-Mail eingesandtes Berichtsheft (Export des   ║
// ║  AuGaLa-Online-Berichtshefts, fester Vordruck) im Browser,    ║
// ║  erkennt je Woche Tagesberichte, Wetter, Berufsschule,        ║
// ║  Urlaub, Krankheit und schlägt daraus die Codes des           ║
// ║  KW-Rasters vor. Übernommen wird erst nach der Vorschau –     ║
// ║  über denselben Schreibweg wie die Eingabe von Hand           ║
// ║  (KWNav.persistCodes). Die PDF wird nicht gespeichert.        ║
// ║                                                              ║
// ║  Aufbau: lesen() → auswerten() → pruefen() sind ohne          ║
// ║  Oberfläche und ohne Datenbank (Tests: heft-pdf-test.mjs).    ║
// ╚══════════════════════════════════════════════════════════════╝
const HeftPdf = {
  TAGE: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],
  TAGE_KURZ: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
  // Codes, die die Auswertung selbst setzt und wieder nimmt. A, B (Unterschriften)
  // und I (Sonstiges) bleiben, wie sie von Hand eingetragen wurden.
  AUTO_CODES: ['C', 'D', 'E', 'F', 'G'],
  CODE_TEXT: { C: 'Berufsschul-/ÜBA-Themen fehlen', D: 'Wetter fehlt', E: 'Tagesberichte lückenhaft', F: 'Tagesberichte fehlen komplett', G: 'Datum / KW falsch' },
  ART_TEXT: { betrieb: 'Betrieb', schule: 'Berufsschule', ueberb: 'überbetrieblich', urlaub: 'Urlaub / frei', krank: 'krank', feiertag: 'Feiertag', leer: 'kein Eintrag' },
  MAX_BYTES: 80 * 1024 * 1024,
  SEITE_B: 595.276,          // Breite des Vordrucks (A4 hoch) – Maße unten beziehen sich darauf

  // ════════════════════════════════════════════════════════════
  //  Datum
  // ════════════════════════════════════════════════════════════
  _d(jahr, monat, tag) { return new Date(jahr, monat - 1, tag, 12, 0, 0, 0); },
  _iso(d) { return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : ''; },
  _ausIso(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? this._d(+m[1], +m[2], +m[3]) : null;
  },
  _de(d) { return d ? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}` : ''; },
  _plus(d, tage) { const n = new Date(d.getTime()); n.setDate(n.getDate() + tage); return n; },
  // „23.11.2026“, „3.1.26“ → Datum (null, wenn es den Tag nicht gibt)
  _datumAus(text) {
    const m = /(\d{1,2})\s*\.\s*(\d{1,2})\s*\.\s*(\d{4}|\d{2})(?!\d)/.exec(String(text || ''));
    if (!m) return null;
    let j = +m[3]; if (j < 100) j += 2000;
    const d = this._d(j, +m[2], +m[1]);
    return (d.getFullYear() === j && d.getMonth() === +m[2] - 1 && d.getDate() === +m[1] && j >= 1990 && j <= 2100) ? d : null;
  },
  _montag(d) { return this._plus(d, -((d.getDay() + 6) % 7)); },
  // ISO-Kalenderwoche (Woche mit dem ersten Donnerstag des Jahres = KW 1)
  _isoKW(d) {
    const do_ = this._plus(this._montag(d), 3);
    const jahr = do_.getFullYear();
    const ersterDo = this._plus(this._montag(this._d(jahr, 1, 4)), 3);
    return { jahr, kw: 1 + Math.round((do_.getTime() - ersterDo.getTime()) / (7 * 86400000)) };
  },
  _montagVonKW(jahr, kw) { return this._plus(this._montag(this._d(jahr, 1, 4)), (kw - 1) * 7); },
  // Feiertage: der gemeinsame Baustein BwFeiertage im Kern (gesetzliche Feiertage
  // Baden-Württemberg + zusätzliche arbeitsfreie Tage aus den Einstellungen)
  feiertage(jahr) { return BwFeiertage.feiertage(jahr); },
  feiertagAm(d) { if (typeof App !== 'undefined' && App._feiertageBereit) { try { App._feiertageBereit(); } catch (e) {} } return BwFeiertage.am(d); },

  // ════════════════════════════════════════════════════════════
  //  1. PDF lesen (pdf.js, erst bei Bedarf geladen)
  // ════════════════════════════════════════════════════════════
  // In der gebauten Datei liegen beide Skripte als Text in der Seite
  // (<script type="text/plain">) und kosten beim Start nichts; im
  // Entwicklungsstand kommen sie aus libs/.
  async _pdfjs() {
    if (this._lib) return this._lib;
    if (this._libLaedt) return this._libLaedt;
    this._libLaedt = (async () => {
      const quelle = id => { const el = document.getElementById(id); return el && el.textContent && el.textContent.length > 1000 ? el.textContent : null; };
      const skript = attrs => new Promise((ok, fehler) => {
        const s = document.createElement('script');
        if (attrs.text) s.textContent = attrs.text; else { s.src = attrs.src; s.onload = ok; s.onerror = () => fehler(new Error('Der PDF-Leser (' + attrs.src + ') fehlt.')); }
        document.head.appendChild(s);
        if (attrs.text) ok();
      });
      if (typeof pdfjsLib === 'undefined') {
        const kern = quelle('bhkPdfKern');
        await skript(kern ? { text: kern } : { src: 'libs/pdf.min.js' });
      }
      if (typeof pdfjsLib === 'undefined') throw new Error('Der PDF-Leser konnte nicht gestartet werden.');
      const worker = quelle('bhkPdfWorker');
      // Der Worker liest die PDF neben der Oberfläche; startet er nicht
      // (Richtlinie, file://), liest pdf.js im Hauptprogramm – langsamer, aber gleich
      pdfjsLib.GlobalWorkerOptions.workerSrc = worker ? URL.createObjectURL(new Blob([worker], { type: 'text/javascript' })) : 'libs/pdf.worker.min.js';
      this._lib = pdfjsLib;
      return pdfjsLib;
    })();
    try { return await this._libLaedt; } finally { this._libLaedt = null; }
  },
  // Ein Textelement von pdf.js → { s, x, y, g, br, dreh }: x/y = Grundlinie von
  // oben links in Punkt, g = Schriftgröße, dreh = nicht waagrecht
  _element(it, vt) {
    const m = it.transform, a = vt[0] * m[0] + vt[2] * m[1], b = vt[1] * m[0] + vt[3] * m[1];
    const x = vt[0] * m[4] + vt[2] * m[5] + vt[4], y = vt[1] * m[4] + vt[3] * m[5] + vt[5];
    const g = Math.hypot(a, b);
    return { s: it.str, x, y, g, br: it.width || 0, dreh: Math.abs(b) > 0.05 * (g || 1) || a < 0 };
  },
  // bytes (Uint8Array) → { seiten: [{ nr, b, h, items }], datum (Änderungsdatum der PDF) }
  async lesen(bytes, fortschritt) {
    const lib = await this._pdfjs();
    const auftrag = lib.getDocument({ data: bytes, disableFontFace: true, useSystemFonts: false, isEvalSupported: false, verbosity: 0 });
    const doc = await auftrag.promise;
    try {
      let datum = null;
      try {
        const meta = await doc.getMetadata();
        const roh = (meta && meta.info && (meta.info.ModDate || meta.info.CreationDate)) || '';
        const m = /(\d{4})(\d{2})(\d{2})/.exec(roh);
        if (m) datum = this._iso(this._d(+m[1], +m[2], +m[3]));
      } catch (e) {}
      const seiten = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const items = [];
        for (const it of tc.items) { if (it.str && it.str.trim()) items.push(this._element(it, vp.transform)); }
        seiten.push({ nr: n, b: vp.width, h: vp.height, items });
        try { page.cleanup(); } catch (e) {}
        if (fortschritt && (n % 10 === 0 || n === doc.numPages)) fortschritt(n, doc.numPages);
      }
      return { seiten, datum };
    } finally {
      try { await auftrag.destroy(); } catch (e) {}
    }
  },

  // ════════════════════════════════════════════════════════════
  //  2. Auswerten: Seiten → Heft (ohne Wertung)
  // ════════════════════════════════════════════════════════════
  _seitenText(seite) { return seite.items.filter(i => !i.dreh).map(i => i.s).join(' ').replace(/\s+/g, ' '); },
  _wochentag(s) {
    const t = String(s || '').replace(/[\s\/]/g, '').toLowerCase();
    if (/^sonnt/.test(t)) return 6;
    return ['montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'].findIndex(n => t.startsWith(n));
  },
  // Aufeinanderfolgende Elemente derselben Zeile zusammenziehen
  _zeilen(items) {
    const out = [];
    items.forEach(it => {
      const l = out[out.length - 1];
      if (l && Math.abs(l.y - it.y) < 0.3 && it.x >= l.bis - 0.6 * (it.g || 10)) {
        const luecke = it.x - l.bis;
        l.s += (luecke > 0.18 * (it.g || 10) ? ' ' : '') + it.s; l.bis = it.x + it.br;
      } else out.push({ s: it.s, x: it.x, y: it.y, g: it.g, bis: it.x + it.br });
    });
    return out;
  },
  // Zeilenabstand der Tagesberichte im Verhältnis zur Schriftgröße: der häufigste
  // Abstand zweier aufeinanderfolgender Zeilen (im Vordruck 13,54 pt bei 10 pt)
  _zeilenSchritt(seiten) {
    const zahl = {};
    seiten.forEach(seite => {
      const f = seite.b / this.SEITE_B;
      let vor = null;
      seite.items.forEach(i => {
        if (i.dreh || i.g < 5 || i.g >= 20 || i.x < 88 * f) return;
        if (vor && Math.abs(i.x - vor.x) < 4 && Math.abs(i.g - vor.g) < 0.3) {
          const v = (i.y - vor.y) / i.g;
          if (v > 0.9 && v < 1.9) { const k = v.toFixed(2); zahl[k] = (zahl[k] || 0) + 1; }
        }
        vor = i;
      });
    });
    const beste = Object.entries(zahl).sort((a, b) => b[1] - a[1])[0];
    return beste && beste[1] >= 3 ? +beste[0] : 1.354;
  },
  // Eine Seite „Tagesberichte für die … Kalenderwoche“ lesen
  _tagesberichtSeite(seite, schritt) {
    const f = seite.b / this.SEITE_B, wg = seite.items.filter(i => !i.dreh && i.g < 20);
    const kopf = wg.find(i => /Tagesberichte\s+f/i.test(i.s)) || wg.find(i => /Kalenderwoche/i.test(i.s));
    if (!kopf) return null;
    const out = { seite: seite.nr, kw: null, von: null, bis: null, vonText: '', bisText: '', tage: [], wochenende: '' };
    // ── Kopfzeile: KW und Zeitraum ──
    const zeile = wg.filter(i => Math.abs(i.y - kopf.y) < 5 * f).sort((a, b) => a.x - b.x);
    const daten = [];
    zeile.forEach(i => {
      const d = this._datumAus(i.s);
      if (d) { daten.push({ d, s: i.s.trim(), x: i.x }); return; }
      const m = /^\s*(\d{1,2})\s*\.?\s*$/.exec(i.s);
      if (m && out.kw === null && +m[1] >= 1 && +m[1] <= 53) out.kw = +m[1];
    });
    if (daten[0]) { out.von = daten[0].d; out.vonText = daten[0].s; }
    if (daten[1]) { out.bis = daten[1].d; out.bisText = daten[1].s; }
    // ── Tagesfelder: gedrehte Beschriftungen geben die Lage der sechs Felder ──
    const mitten = [];
    seite.items.filter(i => i.dreh && i.g < 20).forEach(i => {
      const n = this._wochentag(i.s);
      if (n >= 0 && n <= 5 && mitten[n] === undefined) mitten[n] = i.y - i.br / 2;
    });
    let hoehe = 80 * f, oben0 = kopf.y + 187.8 * f;
    const da = mitten.map((m, i) => [i, m]).filter(x => x[1] !== undefined);
    if (da.length >= 2) {
      hoehe = (da[da.length - 1][1] - da[0][1]) / (da[da.length - 1][0] - da[0][0]);
      oben0 = da[0][1] - da[0][0] * hoehe - hoehe / 2;
    }
    const obenVon = n => oben0 + n * hoehe;
    // ── Wetter: Zeilenbeschriftungen links, vier Spalten ──
    const reihen = [];
    wg.filter(i => i.x < 112 * f && i.y > kopf.y + 20 * f && i.y < obenVon(0) - 8 * f).forEach(i => {
      const n = this._wochentag(i.s);
      if (n >= 0 && reihen[n] === undefined) reihen[n] = i.y;
    });
    const rda = reihen.map((y, i) => [i, y]).filter(x => x[1] !== undefined);
    let rAb = kopf.y + 49.8 * f, rSchritt = 15.67 * f;
    if (rda.length >= 2) { rSchritt = (rda[rda.length - 1][1] - rda[0][1]) / (rda[rda.length - 1][0] - rda[0][0]); rAb = rda[0][1] - rda[0][0] * rSchritt; }
    const wetter = [];
    for (let n = 0; n < 7; n++) wetter.push({ ns: '', hoch: '', tief: '', text: '' });
    wg.filter(i => i.x >= 114 * f && i.y > rAb - rSchritt * 0.6 && i.y < rAb + 6.5 * rSchritt && i.y < obenVon(0) - 20 * f)
      .sort((a, b) => (a.y - b.y) || (a.x - b.x)).forEach(i => {
        const n = Math.round((i.y - rAb) / rSchritt);
        if (n < 0 || n > 6 || Math.abs(i.y - (rAb + n * rSchritt)) > rSchritt * 0.48) return;
        const sp = i.x < 198 * f ? 'ns' : i.x < 278 * f ? 'hoch' : i.x < 357 * f ? 'tief' : 'text';
        wetter[n][sp] = (wetter[n][sp] ? wetter[n][sp] + ' ' : '') + i.s.trim();
      });
    // ── Tagesberichte: Zeilen in der Reihenfolge der PDF; ein Feld schreibt seine
    //    Zeilen im festen Abstand untereinander. Überlaufende Zeilen eines Tages
    //    (im Druck abgeschnitten) liegen im Feld des nächsten Tages – sie gehören
    //    zum Tag, in dem ihr Lauf beginnt. ──
    const unten = obenVon(6) + 2 * f;
    const zeilen = this._zeilen(seite.items.filter(i => !i.dreh && i.g >= 5 && i.g < 20 && i.x >= 88 * f && i.y > obenVon(0) + 3 * f && i.y < unten));
    const texte = [[], [], [], [], [], []];
    let lauf = -1, vor = null;
    zeilen.forEach(z => {
      const folge = vor && Math.abs(z.x - vor.x) < 4 && Math.abs((z.y - vor.y) - (schritt || 1.354) * vor.g) < 0.035 * vor.g;
      if (!folge) lauf = Math.max(0, Math.min(5, Math.floor((z.y - 0.45 * z.g - oben0) / hoehe)));
      texte[lauf].push(z.s.trim());
      vor = z;
    });
    for (let n = 0; n < 5; n++) out.tage.push({ text: texte[n].join('\n').trim(), wetter: wetter[n] });
    out.wochenende = texte[5].join('\n').trim();
    out.wetterWochenende = [wetter[5], wetter[6]];
    // Leere Vordruckseite (weder Kopf noch Inhalt ausgefüllt)
    out.leer = out.kw === null && !out.von && !out.bis && !out.wochenende && out.tage.every(t => !t.text && this.wetterStand(t.wetter) === 'fehlt');
    return out;
  },
  // Deckblatt und Seite 1.4: Name, Geburtsdatum, Ausbildungszeit
  _person(seiten) {
    const p = { nachname: '', vorname: '', geboren: null, von: null, bis: null };
    const s14 = seiten.find(s => /Der\s*\/\s*die\s+Auszubildende/i.test(this._seitenText(s)) && /Vorname/i.test(this._seitenText(s)));
    if (s14) {
      const wg = s14.items.filter(i => !i.dreh && i.g < 20);
      const feld = marke => {
        const m = wg.find(i => marke.test(i.s.trim()));
        if (!m) return '';
        const naechste = wg.filter(i => i !== m && Math.abs(i.y - m.y) < 3 && i.x > m.x && Math.abs(i.g - m.g) < 0.4).sort((a, b) => a.x - b.x)[0];
        return wg.filter(i => i !== m && Math.abs(i.y - m.y) < 3 && i.x > m.x + 8 && i.g <= m.g - 0.5 && (!naechste || i.x < naechste.x)).sort((a, b) => a.x - b.x).map(i => i.s.trim()).join(' ');
      };
      p.nachname = feld(/^Name:?$/i); p.vorname = feld(/^Vorname/i);
      p.geboren = this._datumAus(feld(/^geboren am/i));
      const zeit = wg.find(i => /Zeit der aktuellen Ausbildung/i.test(i.s));
      if (zeit) {
        const d = wg.filter(i => Math.abs(i.y - zeit.y) < 3).sort((a, b) => a.x - b.x).map(i => this._datumAus(i.s)).filter(Boolean);
        p.von = d[0] || null; p.bis = d[1] || null;
      }
    }
    if (!p.nachname && seiten[0]) {
      const kopf = seiten[0].items.filter(i => !i.dreh && i.g < 16 && i.y < 150 && /,/.test(i.s) && !/\d/.test(i.s)).sort((a, b) => a.y - b.y)[0];
      if (kopf) { const t = kopf.s.split(','); p.nachname = t[0].trim(); p.vorname = (t[1] || '').trim(); }
    }
    // Wasserzeichen (schräg, groß) als letzte Quelle
    if (!p.nachname) {
      const wz = (seiten.find(s => s.items.some(i => i.dreh && i.g > 30)) || { items: [] }).items.filter(i => i.dreh && i.g > 30).sort((a, b) => a.y - b.y);
      if (wz.length >= 2) { p.vorname = wz[0].s.trim(); p.nachname = wz[wz.length - 1].s.trim(); }
    }
    return p;
  },
  // dok (aus lesen) → Heft
  auswerten(dok) {
    const seiten = (dok && dok.seiten) || [];
    const heft = { format: '', seiten: seiten.length, datum: (dok && dok.datum) || null, person: null, wochen: [], pflanzen: 0, erfahrung: 0, leereSeiten: 0, ohneText: 0 };
    const pflanzen = new Set(), berichte = [];
    let erfahrung = 0;
    seiten.forEach(seite => {
      if (!seite.items.length) { heft.ohneText++; return; }
      const text = this._seitenText(seite);
      // Der Export legt den Tagesbericht-Vordruck auch unter andere Seiten
      // (Pflanze der Woche, Erfahrungsberichte) – die zählen nicht als Woche
      if (/Inhaltsverzeichnis/i.test(text) && /Botanischer\s+Name/i.test(text)) {
        seite.items.filter(i => !i.dreh).forEach(i => { const m = /^\s*(\d{1,2})\s*\/\s*(\d{4})\s*$/.exec(i.s); if (m) pflanzen.add(+m[2] * 100 + +m[1]); });
      } else if (/Inhaltsverzeichnis/i.test(text) && /Erfahrungsberichte/i.test(text)) {
        const f = seite.b / this.SEITE_B;
        erfahrung += new Set(seite.items.filter(i => !i.dreh && i.g <= 10.6 && i.g >= 8 && i.x > 72 * f && i.x < 100 * f && i.y > 105 * f && i.y < 700 * f && /[a-zäöü]{3}/i.test(i.s)).map(i => Math.round(i.y))).size;
      } else if (/Pflanze der Woche|Erfahrungsberichte und Projekte/i.test(text)) {
        return;
      } else if (/Tagesberichte\s+f.{1,3}r\s+die/i.test(text) && /Kalenderwoche/i.test(text)) {
        berichte.push(seite);
      }
    });
    const schritt = this._zeilenSchritt(berichte);
    berichte.forEach(seite => {
      const w = this._tagesberichtSeite(seite, schritt);
      if (!w) return;
      if (w.leer) heft.leereSeiten++; else heft.wochen.push(w);
    });
    heft.pflanzen = pflanzen.size; heft.erfahrung = erfahrung;
    if (heft.wochen.length) heft.format = 'augala';
    heft.person = this._person(seiten);
    return heft;
  },

  // ════════════════════════════════════════════════════════════
  //  3. Prüfen: Heft + Rahmen → Befund je Woche
  // ════════════════════════════════════════════════════════════
  _norm(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim(); },
  // Wortende hinter einem Statuswort („Krank“, „Urlaub:“ – nicht „Krankenkasse“, „Freitag“)
  RX_KRANK: /^(ich )?((war|bin|heute|leider|ganztags|den ganzen tag) )*(krank|krankheit|krankgeschrieben|krankgemeldet|krankmeldung|krankenstand|krankheitsbedingt|arbeitsunfahig|au)(?= |$|[:,.;!(\/\-])/,
  RX_URLAUB: /^(ich )?((hatte|habe|war|bin|heute|im|in|ganztags) )*(urlaub|urlaubstag|resturlaub|sonderurlaub|betriebsurlaub|betriebsferien|betriebsruhe|ferien|frei|freier tag|freizeitausgleich|zeitausgleich|uberstunden ?(abbau|ausgleich|frei|abgebaut)|uberstundenabbau|gleittag|bruckentag|ausgleichstag|kurzarbeit|saison-?kurzarbeit|winterpause|schlechtwetter)(?= |$|[:,.;!(\/\-])/,
  RX_FEIERTAG: /^(gesetzlicher )?(feiertag|tag der arbeit|tag der deutschen einheit|karfreitag|ostermontag|ostern|pfingstmontag|pfingsten|christi himmelfahrt|himmelfahrt|fronleichnam|allerheiligen|neujahr|heilige? drei konige|dreikonig|[12]\. ?weihnacht\w*|weihnacht\w*|heiligabend|silvester)(?= |$|[:,.;!(\/\-])/,
  RX_SCHULE: /(^| )(berufss?chul\w*|blockunterricht|schulblock|schultag)|^(heute )?(schule|bs|unterricht)( |$|[:,.(\-])/,
  RX_UEBERB: /(deula|uberbetrieblich|augala|(^| )uba( |$)|lehrgang)/,
  // Art eines Tages aus seinem Eintrag
  tagArt(text) {
    const t = this._norm(text);
    if (!t) return 'leer';
    const zeilen = String(text).split('\n').map(z => this._norm(z)).filter(Boolean);
    const kurz = t.length <= 40;
    const zeile = rx => zeilen.some(z => z.length <= 30 && rx.test(z));
    if (this.RX_KRANK.test(t) || zeile(this.RX_KRANK) || (kurz && /(^| )(krank|krankgeschrieben|krankgemeldet|krankheit)( |$|[:,.(\-])/.test(t) && !/krankenhaus|krankenkasse|krankheiten/.test(t))) return 'krank';
    if (this.RX_FEIERTAG.test(t) && t.length <= 60) return 'feiertag';
    if (this.RX_URLAUB.test(t) || zeile(this.RX_URLAUB) || (kurz && /(^| )urlaub( |$|[:,.(\-])/.test(t))) return 'urlaub';
    if (this.RX_SCHULE.test(t)) return 'schule';
    if (this.RX_UEBERB.test(t)) return 'ueberb';
    return 'betrieb';
  },
  // Nennt ein Berufsschultag außer „Berufsschule“ auch Themen?
  schulThema(text) {
    const rest = this._norm(text)
      .replace(/berufss?chul\w*|blockunterricht|schulblock|schultag|unterricht|schule/g, ' ')
      .replace(/(^| )(bs|heute|war|ich|in|der|die|den|im|am|tag|block|woche|ganztags|ganzen|von|bis|uhr|std|stunden?)(?= |$)/g, ' ')
      .replace(/[^a-z]+/g, '');
    return rest.length >= 4;
  },
  // Nennt ein Tag der überbetrieblichen Ausbildung außer „ÜBA“ / „Lehrgang“
  // auch, worum es ging? (Ort oder Träger allein – „DEULA Kirchheim“ – gilt
  // vorsichtshalber als Angabe; gemeldet wird nur der nackte Eintrag.)
  uebaThema(text) {
    const rest = this._norm(text)
      .replace(/uberbetrieblich\w*|ausbildung\w*|lehrgang\w*|deula|augala|kurs(woche|tag)?(?= |$)/g, ' ')
      .replace(/(^| )(uba|ula|ual|heute|war|ich|in|der|die|den|im|am|bei|beim|tag|block|woche|ganztags|ganzen|von|bis|uhr|std|stunden?|teil)(?= |$)/g, ' ')
      .replace(/[^a-z]+/g, '');
    return rest.length >= 4;
  },
  wetterStand(w) {
    const n = ['ns', 'hoch', 'tief', 'text'].filter(k => String((w && w[k]) || '').trim()).length;
    return n === 0 ? 'fehlt' : n === 4 ? 'ok' : 'teil';
  },
  // Woche aus dem Kopf einer Seite: Montag, Jahr/KW und was am Kopf nicht stimmt
  _wocheOrtung(w) {
    const fehler = [];
    let montag = null;
    if (w.von) {
      montag = this._montag(w.von);
      if (this._iso(montag) !== this._iso(w.von)) fehler.push(`Beginn ${this._de(w.von)} ist kein Montag`);
    } else if (w.bis) {
      montag = this._montag(w.bis);
      fehler.push('Datum „vom“ fehlt');
    }
    if (!w.von && !w.bis) fehler.push('Datum fehlt');
    else if (w.von && !w.bis) fehler.push('Datum „bis“ fehlt');
    else if (w.von && w.bis) {
      const tage = Math.round((w.bis.getTime() - w.von.getTime()) / 86400000);
      if (tage < 4 || tage > 6) fehler.push(`Zeitraum ${this._de(w.von)} – ${this._de(w.bis)} ist keine Woche`);
    }
    if (w.kw === null) fehler.push('Kalenderwoche fehlt');
    else if (montag && this._isoKW(montag).kw !== w.kw) fehler.push(`KW ${w.kw} passt nicht zum Datum (richtig: KW ${this._isoKW(montag).kw})`);
    return { montag, fehler };
  },
  // heft (aus auswerten), rahmen { beginn, ende, ab, stichtag (ISO), wetterSchule, wetterStreng }
  // → { wochen: [...], ohneDatum: [...], zahlen, ab, stichtag }
  pruefen(heft, rahmen) {
    const r = rahmen || {};
    const beginn = this._ausIso(r.beginn), ende = this._ausIso(r.ende);
    const stichtag = this._ausIso(r.stichtag) || this._d(2999, 1, 1);
    const karte = new Map(), ohneDatum = [];
    // ── Seiten den Wochen zuordnen; fehlt das Datum, hilft die Nachbarseite ──
    const geortet = heft.wochen.map(w => ({ w, o: this._wocheOrtung(w) }));
    geortet.forEach((g, i) => {
      if (g.o.montag || g.w.kw === null) return;
      for (const schritt of [-1, 1]) {
        const n = geortet[i + schritt];
        if (!n || !n.o.montag || n.w.kw === null) continue;
        // Die Hefte laufen fortlaufend (auf- oder absteigend): Abstand in Wochen aus den KW-Nummern
        let diff = g.w.kw - n.w.kw;
        if (diff > 26) diff -= 52; if (diff < -26) diff += 52;
        const m = this._plus(n.o.montag, diff * 7);
        if (this._isoKW(m).kw === g.w.kw) { g.o.montag = m; break; }
      }
    });
    geortet.forEach(g => {
      if (!g.o.montag) { ohneDatum.push({ seite: g.w.seite, kw: g.w.kw, fehler: g.o.fehler }); return; }
      const key = this._iso(g.o.montag);
      const da = karte.get(key);
      if (!da) { karte.set(key, { montag: g.o.montag, seiten: [g.w.seite], w: g.w, kopfFehler: g.o.fehler.slice(), doppelt: false }); return; }
      // Zwei Seiten für dieselbe Woche: Inhalte zusammenlegen
      da.doppelt = true; da.seiten.push(g.w.seite);
      da.w = Object.assign({}, da.w, { tage: da.w.tage.map((t, n) => {
        const u = g.w.tage[n], wt = {};
        ['ns', 'hoch', 'tief', 'text'].forEach(k => { wt[k] = t.wetter[k] || u.wetter[k]; });
        return { text: [t.text, u.text].filter(Boolean).join('\n'), wetter: wt };
      }), wochenende: [da.w.wochenende, g.w.wochenende].filter(Boolean).join('\n') });
    });
    const montage = [...karte.values()].map(k => k.montag).sort((a, b) => a - b);
    const erste = montage[0] || null;
    let ab = this._ausIso(r.ab) ? this._montag(this._ausIso(r.ab)) : erste;
    // Bis zu welcher Woche wird gewertet: die letzte, deren Freitag vor dem Stichtag liegt
    const letzterFreitagVor = d => { let m = this._montag(d); while (this._plus(m, 4) >= d) m = this._plus(m, -7); return m; };
    const letzteFaellige = letzterFreitagVor(stichtag);
    // ── Fehlende Wochen im Prüfzeitraum ergänzen ──
    if (ab) {
      for (let m = new Date(ab.getTime()); m <= letzteFaellige; m = this._plus(m, 7)) {
        const key = this._iso(m);
        if (!karte.has(key)) karte.set(key, { montag: new Date(m.getTime()), seiten: [], w: null, kopfFehler: [], doppelt: false });
      }
    }
    const wochen = [];
    [...karte.values()].sort((a, b) => a.montag - b.montag).forEach(k => {
      const iso = this._isoKW(k.montag);
      const W = { montag: this._iso(k.montag), jahr: iso.jahr, kw: iso.kw, von: this._de(k.montag), bis: this._de(this._plus(k.montag, 6)), seiten: k.seiten, imHeft: !!k.w, doppelt: k.doppelt,
        tage: [], codes: [], gruende: {}, fehltage: 0, faellig: 0, fehlend: 0, status: '', wochenende: (k.w && k.w.wochenende) || '' };
      const laufend = this._plus(k.montag, 4) >= stichtag;
      const vorAb = ab && k.montag < ab;
      const fehltUeba = [];
      const fehltBericht = [], fehltWetter = [], teilWetter = [], fehltThema = [];
      for (let n = 0; n < 5; n++) {
        const d = this._plus(k.montag, n), quelle = k.w ? k.w.tage[n] : { text: '', wetter: {} };
        const text = quelle.text || '';
        let art = this.tagArt(text);
        const feiertag = this.feiertagAm(d);
        const ausserhalb = (beginn && d < beginn) || (ende && d > ende);
        if (art === 'leer' && feiertag) art = 'feiertag';
        const T = { datum: this._iso(d), art, feiertag, ausserhalb: !!ausserhalb, text, bericht: !!text.trim(), wetter: this.wetterStand(quelle.wetter), wetterRoh: quelle.wetter || {}, mangel: [] };
        const faellig = !ausserhalb && !laufend && !vorAb;
        T.faellig = faellig;
        // „Krank“ an einem Feiertag ist kein Fehltag (kein Arbeitstag)
        if (art === 'krank' && !feiertag) W.fehltage++;
        if (faellig && art !== 'feiertag') {
          W.faellig++;
          if (!T.bericht) { W.fehlend++; fehltBericht.push(n); T.mangel.push('bericht'); }
        }
        if (faellig && T.bericht) {
          const braucht = art === 'betrieb' || ((art === 'schule' || art === 'ueberb') && r.wetterSchule);
          if (braucht && T.wetter === 'fehlt') { fehltWetter.push(n); T.mangel.push('wetter'); }
          else if (braucht && T.wetter === 'teil') { teilWetter.push(n); T.mangel.push(r.wetterStreng ? 'wetter' : 'wetterteil'); }
          if (art === 'schule' && !this.schulThema(text)) { fehltThema.push(n); T.mangel.push('thema'); }
          // Code C gilt auch für die überbetriebliche Ausbildung (Dez. 2026)
          if (art === 'ueberb' && !this.uebaThema(text)) { fehltUeba.push(n); T.mangel.push('thema'); }
        }
        W.tage.push(T);
      }
      const liste = a => a.map(n => this.TAGE_KURZ[n]).join(', ');
      if (vorAb) W.status = 'vorher';
      else if (laufend) W.status = 'laufend';
      else if (!W.faellig && !k.w) W.status = 'ausserhalb';
      else {
        if (W.faellig && W.fehlend === W.faellig) { W.codes.push('F'); W.gruende.F = k.w ? `kein Tagesbericht (${liste(fehltBericht)})` : 'Woche fehlt im Heft'; }
        else if (W.fehlend) { W.codes.push('E'); W.gruende.E = `Tagesbericht fehlt: ${liste(fehltBericht)}`; }
        const wetterTage = r.wetterStreng ? [...fehltWetter, ...teilWetter].sort() : fehltWetter;
        if (wetterTage.length) { W.codes.push('D'); W.gruende.D = `Wetter fehlt: ${liste(wetterTage)}` + (r.wetterStreng && teilWetter.length ? ` (unvollständig: ${liste(teilWetter)})` : ''); }
        if (fehltThema.length || fehltUeba.length) {
          W.codes.push('C');
          W.gruende.C = [fehltThema.length ? `Berufsschule ohne Themen: ${liste(fehltThema)}` : '', fehltUeba.length ? `ÜBA ohne Themen: ${liste(fehltUeba)}` : ''].filter(Boolean).join(' · ');
        }
        if (k.kopfFehler.length) { W.codes.push('G'); W.gruende.G = k.kopfFehler.join('; '); }
        W.codes.sort();
        if (!r.wetterStreng && teilWetter.length) W.hinweis = `Wetter unvollständig: ${liste(teilWetter)}`;
        W.status = W.codes.length || W.fehltage ? 'befund' : 'ok';
        if (!k.w) W.status = 'fehlt';
      }
      wochen.push(W);
    });
    const gewertet = wochen.filter(w => ['ok', 'befund', 'fehlt'].includes(w.status));
    const zahlen = {
      imHeft: heft.wochen.length, gewertet: gewertet.length, ok: gewertet.filter(w => w.status === 'ok').length,
      befund: gewertet.filter(w => w.status === 'befund' && w.codes.length).length, fehlt: gewertet.filter(w => w.status === 'fehlt').length,
      laufend: wochen.filter(w => w.status === 'laufend').length,
      fehltage: gewertet.reduce((s, w) => s + w.fehltage, 0),
      tageOhneBericht: gewertet.reduce((s, w) => s + w.fehlend, 0),
      tageOhneWetter: gewertet.reduce((s, w) => s + w.tage.filter(t => t.mangel.includes('wetter')).length, 0),
      je: {},
    };
    this.AUTO_CODES.forEach(c => { zahlen.je[c] = gewertet.filter(w => w.codes.includes(c)).length; });
    return { wochen, ohneDatum, zahlen, ab: ab ? this._iso(ab) : '', erste: erste ? this._iso(erste) : '', letzte: montage.length ? this._iso(montage[montage.length - 1]) : '', stichtag: this._iso(stichtag) };
  },
  // ════════════════════════════════════════════════════════════
  //  4. Oberfläche: Datei annehmen → Azubi zuordnen → Vorschau → übernehmen
  // ════════════════════════════════════════════════════════════
  // Eine PDF lässt sich überall im Tool ablegen. Ohne diesen Handler ersetzt
  // der Browser beim Ablegen einer Datei die ganze Seite durch die Datei.
  init() {
    if (this._bereit || typeof window === 'undefined' || !window.addEventListener) return;
    this._bereit = true;
    const mitDatei = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
    let aus = null;
    const marke = an => {
      clearTimeout(aus);
      if (an) { document.body.classList.add('hp-ziehen'); aus = setTimeout(() => document.body.classList.remove('hp-ziehen'), 250); }
      else document.body.classList.remove('hp-ziehen');
    };
    window.addEventListener('dragover', e => {
      if (!mitDatei(e) || e.defaultPrevented) return;      // eigene Ablageflächen (Import) haben Vorrang
      e.preventDefault();
      if (this._appOffen()) { e.dataTransfer.dropEffect = 'copy'; marke(true); } else e.dataTransfer.dropEffect = 'none';
    });
    window.addEventListener('drop', e => {
      if (!mitDatei(e) || e.defaultPrevented) return;
      e.preventDefault(); marke(false);
      if (!this._appOffen()) return;
      const dateien = Array.from(e.dataTransfer.files || []);
      const pdfs = dateien.filter(f => this._istPdf(f));
      if (!pdfs.length) { App.toast('Hier lassen sich Berichtshefte als PDF ablegen – diese Datei ist keine PDF.', 'info', 6000); return; }
      if (pdfs.length > 1) App.toast('Bitte eine PDF nach der anderen ablegen – geprüft wird die erste.', 'info', 6000);
      this.datei(pdfs[0]);
    });
  },
  _appOffen() { return typeof App !== 'undefined' && !!App.db; },
  _istPdf(f) { return !!f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '')); },
  // Datei-Auswahl über einen Knopf (Einzelansicht der Durchsicht)
  waehlen() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/pdf,.pdf';
    inp.onchange = () => { if (inp.files && inp.files[0]) this.datei(inp.files[0]); };
    inp.click();
  },
  async datei(file) {
    if (!this._istPdf(file)) return App.toast('Bitte eine PDF-Datei wählen.', 'info');
    if (this._laeuft) return App.toast('Es wird gerade noch ein Berichtsheft gelesen – bitte kurz warten.', 'info');
    if (file.size > this.MAX_BYTES) return App.toast(`Die PDF ist mit ${Math.round(file.size / 1048576)} MB zu groß (höchstens ${Math.round(this.MAX_BYTES / 1048576)} MB).`, 'error', 8000);
    this._laeuft = true;
    App.showLoading('Berichtsheft wird gelesen …');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dok = await this.lesen(bytes, (n, alle) => { try { App.ladeText(`Berichtsheft wird gelesen … Seite ${n} von ${alle}`); } catch (e) {} });
      const heft = this.auswerten(dok);
      heft.datei = file.name || '';
      App.hideLoading();
      if (!heft.format) return this._nichtErkannt(heft, dok);
      this._zuordnen(heft);
    } catch (e) {
      App.hideLoading();
      console.error('HeftPdf:', e);
      const kennwort = e && (e.name === 'PasswordException' || /password/i.test(e.message || ''));
      App.toast(kennwort ? 'Die PDF ist mit einem Kennwort geschützt und lässt sich nicht lesen. Bitte ohne Kennwort neu anfordern.'
        : 'Die PDF konnte nicht gelesen werden (' + ((e && e.message) || e) + '). Bitte die Datei prüfen oder das Heft von Hand durchsehen.', 'error', 12000);
    } finally { this._laeuft = false; }
  },
  _nichtErkannt(heft, dok) {
    const mitText = dok.seiten.filter(s => s.items.length > 3).length;
    const text = mitText < Math.max(1, dok.seiten.length * 0.2)
      ? `Die PDF enthält keinen lesbaren Text (${dok.seiten.length} Seiten, vermutlich eingescannt oder fotografiert). Ein solches Heft lässt sich nur von Hand durchsehen.`
      : `Der Aufbau dieser PDF wurde nicht erkannt (${dok.seiten.length} Seiten, keine Seite „Tagesberichte für die … Kalenderwoche“). Erkannt wird bisher der Export des AuGaLa-Berichtshefts; für andere Programme bitte eine Beispieldatei an die Entwicklung geben.`;
    App.openModal('Berichtsheft nicht erkannt', `<p style="line-height:1.5">${esc(text)}</p>`, '<button class="btn btn-primary" onclick="App.closeModal()">Schließen</button>');
  },
  // Azubis mit dem Namen aus dem Heft (aktive zuerst)
  _treffer(person) {
    const n = App.suchNorm(person && person.nachname), v = App.suchNorm(person && person.vorname);
    if (!n) return [];
    const erster = t => t.split(/[ -]/)[0];
    return App.query('SELECT id, nachname, vorname, aktiv, ausbildungsstaette, ausbildungsbeginn FROM schueler')
      .filter(s => App.suchNorm(s.nachname) === n && (!v || erster(App.suchNorm(s.vorname)) === erster(v)))
      .sort((a, b) => (b.aktiv || 0) - (a.aktiv || 0));
  },
  _durchsicht() {
    const K = typeof KontrolleHandler !== 'undefined' ? KontrolleHandler : null;
    if (!K || !document.getElementById('kontrolleContent') || !K.currentTerminId || K._wartetAufPruefer) return null;
    const liste = K.currentSchuelerList || [];
    return { K, liste, offen: K._viewMode === 'einzeln' ? (liste[K.currentIndex] || null) : null };
  },
  _zuordnen(heft) {
    const treffer = this._treffer(heft.person), d = this._durchsicht();
    // 1. Der geöffnete Azubi ist der aus dem Heft
    if (d && d.offen && treffer.some(t => t.id === d.offen.id)) return this.vorschau(heft, d.K.currentTerminId, d.offen.id);
    // 2. Der Azubi aus dem Heft steht in der geladenen Durchsicht
    const hier = d ? treffer.filter(t => d.liste.some(s => s.id === t.id)) : [];
    if (hier.length === 1) return this._oeffnen(heft, d.K.currentTerminId, hier[0].id);
    // 3. sonst nachfragen: welcher Azubi, welcher Termin
    this._zielDialog(heft, treffer, d && d.offen);
  },
  // Geplante Termine, in denen der Azubi steht (einzeln, über die Klasse oder schon mit Bogen)
  _termineFuer(sid) {
    const s = App.query('SELECT klasse_id FROM schueler WHERE id=?', [sid])[0] || {};
    return App.query(`SELECT kt.* FROM kontrolltermine kt WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND (
        EXISTS (SELECT 1 FROM kontrolltermin_schueler k WHERE k.kontrolltermin_id=kt.id AND k.schueler_id=?)
        OR EXISTS (SELECT 1 FROM kontrollergebnisse ke WHERE ke.kontrolltermin_id=kt.id AND ke.schueler_id=?)
        OR EXISTS (SELECT 1 FROM kontrolltermin_klassen kk WHERE kk.kontrolltermin_id=kt.id AND kk.klasse_id=?))
      ORDER BY kt.geplant_datum DESC LIMIT 12`, [sid, sid, s.klasse_id || -1]);
  },
  _personText(heft) {
    const p = heft.person || {};
    const name = [p.nachname, p.vorname].filter(Boolean).join(', ');
    return name ? name + (p.geboren ? `, geboren ${this._de(p.geboren)}` : '') + (p.von ? ` · Ausbildung ${this._de(p.von)}${p.bis ? ' – ' + this._de(p.bis) : ''}` : '') : 'kein Name im Heft gefunden';
  },
  _zielDialog(heft, treffer, offen) {
    const p = heft.person || {};
    this._z = { heft, sid: treffer.length ? treffer[0].id : (offen ? offen.id : null), offen: offen || null, treffer, suche: [p.nachname, p.vorname].filter(Boolean).join(' ') };
    App.openModal('Berichtsheft zuordnen', '<div id="hpZiel"></div>',
      '<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button><button class="btn btn-primary" id="hpZielOk" onclick="HeftPdf._zielOk()">Durchsicht öffnen und prüfen</button>');
    const mc = document.getElementById('modalContent'); if (mc && mc.classList) mc.classList.remove('hp-dialog');
    this._zielZeigen();
  },
  _zielKandidaten() {
    const z = this._z, q = (z.suche || '').trim();
    let liste = z.treffer.slice();
    if (q) {
      const alle = App.query('SELECT id, nachname, vorname, aktiv, ausbildungsstaette, ausbildungsbeginn FROM schueler WHERE aktiv=1');
      App.azubiSuche(alle, q, x => [x.ausbildungsstaette]).slice(0, 8).forEach(s => { if (!liste.some(x => x.id === s.id)) liste.push(s); });
    }
    if (z.offen && !liste.some(x => x.id === z.offen.id)) {
      const o = App.query('SELECT id, nachname, vorname, aktiv, ausbildungsstaette, ausbildungsbeginn FROM schueler WHERE id=?', [z.offen.id])[0];
      if (o) liste.push(Object.assign(o, { geoeffnet: true }));
    }
    return liste.slice(0, 10);
  },
  _zielZeigen() {
    const z = this._z, el = document.getElementById('hpZiel');
    if (!z || !el) return;
    const liste = this._zielKandidaten();
    if (z.sid && !liste.some(s => s.id === z.sid)) z.sid = null;
    const d = this._durchsicht();
    const termine = z.sid ? this._termineFuer(z.sid) : [];
    const hier = d && z.sid && d.liste.some(s => s.id === z.sid) ? d.K.currentTerminId : null;
    if (z.termin === undefined || z.terminFuer !== z.sid) { z.termin = hier ? String(hier) : (termine[0] ? String(termine[0].id) : 'neu'); z.terminFuer = z.sid; }
    el.innerHTML = `
      <p style="margin:0 0 10px;line-height:1.5">Im Heft steht: <strong>${esc(this._personText(z.heft))}</strong><br>
        <span class="hp-leise">${z.heft.wochen.length} Wochen mit Tagesberichten${z.heft.datei ? ' · ' + esc(z.heft.datei) : ''}</span></p>
      ${z.treffer.length ? '' : '<p class="hp-warn">Zu diesem Namen gibt es keinen Azubi in der Datenbank. Bitte den Azubi wählen, zu dem das Heft gehört.</p>'}
      <label for="hpZielSuche" class="hp-label">Azubi</label>
      <input type="search" id="hpZielSuche" class="form-control" value="${esc(z.suche)}" placeholder="Name suchen …" autocomplete="off" oninput="HeftPdf._zielSuche(this.value)">
      <div class="hp-wahl" role="radiogroup" aria-label="Azubi wählen">${liste.length ? liste.map(s => `
        <label class="hp-wahl-zeile${s.id === z.sid ? ' an' : ''}"><input type="radio" name="hpZielAzubi" value="${s.id}" ${s.id === z.sid ? 'checked' : ''} onchange="HeftPdf._zielAzubi(${s.id})">
          <span><strong>${esc(s.nachname)}, ${esc(s.vorname)}</strong>${s.aktiv ? '' : ' <span class="hp-leise">(inaktiv)</span>'}${s.geoeffnet ? ' <span class="hp-leise">(gerade geöffnet – anderer Name als im Heft)</span>' : ''}
          <br><span class="hp-leise">${esc(s.ausbildungsstaette || '–')}${s.ausbildungsbeginn ? ' · Beginn ' + esc(formatDate(s.ausbildungsbeginn)) : ''}</span></span></label>`).join('') : '<p class="hp-leise" style="margin:8px 0">Kein Azubi gefunden.</p>'}</div>
      <label for="hpZielTermin" class="hp-label" style="margin-top:12px">Termin der Durchsicht</label>
      <select id="hpZielTermin" class="form-control" onchange="HeftPdf._z.termin=this.value" ${z.sid ? '' : 'disabled'}>
        ${termine.map(t => `<option value="${t.id}" ${String(t.id) === z.termin ? 'selected' : ''}>${esc(App.formatTerminLabel(t))}${t.id === hier ? ' (geöffnet)' : ''}</option>`).join('')}
        <option value="neu" ${z.termin === 'neu' ? 'selected' : ''}>Neuer Einzeltermin heute (Einsendung)</option>
      </select>`;
    const ok = document.getElementById('hpZielOk'); if (ok) ok.disabled = !z.sid;
  },
  _zielSuche(q) {
    this._z.suche = q;
    clearTimeout(this._zielT);
    this._zielT = setTimeout(() => {
      this._zielZeigen();
      const f = document.getElementById('hpZielSuche');
      if (f) { f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} }
    }, 180);
  },
  _zielAzubi(sid) { this._z.sid = sid; this._zielZeigen(); },
  _zielOk() {
    const z = this._z;
    if (!z || !z.sid) return;
    let terminId = z.termin === 'neu' ? null : Number(z.termin);
    App.closeModal();
    if (!terminId) {
      terminId = StammdatenTab.einzelterminAnlegen([z.sid]);
      if (!terminId) return App.toast('Der Einzeltermin konnte nicht angelegt werden.', 'error');
      App.toast('Einzeltermin für heute angelegt', 'success');
    }
    this._z = null;
    this._oeffnen(z.heft, terminId, z.sid);
  },
  // Durchsicht beim Azubi öffnen (falls nötig) und dort die Vorschau zeigen
  _oeffnen(heft, terminId, sid) {
    const d = this._durchsicht();
    if (d && d.K.currentTerminId === terminId && d.offen && d.offen.id === sid) return this.vorschau(heft, terminId, sid);
    this._wartet = { heft, terminId: Number(terminId), sid: Number(sid), seit: Date.now() };
    AzubiSeite.kontrolleOeffnen(terminId, sid);
  },
  // Aus KontrolleHandler.renderSchueler: steht die Einzelansicht des gesuchten Azubis, folgt die Vorschau
  nachRender() {
    const w = this._wartet;
    if (!w) return;
    if (Date.now() - w.seit > 5 * 60000) { this._wartet = null; return; }
    const K = KontrolleHandler, s = (K.currentSchuelerList || [])[K.currentIndex];
    if (K.currentTerminId !== w.terminId || !s || s.id !== w.sid || K._viewMode !== 'einzeln') return;
    this._wartet = null;
    setTimeout(() => this.vorschau(w.heft, w.terminId, w.sid), 60);
  },

  // ── Vorschau ──
  vorschau(heft, terminId, sid) {
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, sid])[0];
    const s = App.query('SELECT * FROM schueler WHERE id=?', [sid])[0];
    if (!ke || !s) return App.toast('Für diesen Azubi gibt es in dieser Durchsicht noch keinen Bogen – bitte die Durchsicht öffnen und die PDF erneut ablegen.', 'error', 9000);
    const z = App._ausbildungsZeitraum(sid), heute = todayStr();
    this._v = {
      heft, terminId, sid, keId: ke.id, s, hand: {}, alle: false,
      rahmen: { beginn: this._iso(z.d1), ende: this._iso(z.d2), ab: '', stichtag: heft.datum && heft.datum <= heute ? heft.datum : heute,
        wetterSchule: App.uGet('heftpdf_wetter_schule', '0') === '1', wetterStreng: App.uGet('heftpdf_wetter_streng', '0') === '1' },
      zaehlen: true, okSetzen: App.uGet('heftpdf_ok_setzen', '0') === '1',
    };
    const p = heft.person || {};
    this._v.namePasst = !p.nachname || this._treffer(p).some(t => t.id === sid);
    this._rechnen();
    App.openModal(`Berichtsheft prüfen – ${esc(s.nachname)}, ${esc(s.vorname)}`, '<div id="hpInhalt"></div>',
      '<span id="hpFussText" class="hp-leise" style="margin-right:auto"></span><button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button><button class="btn btn-primary" id="hpOk" onclick="HeftPdf.uebernehmen()">Übernehmen</button>');
    const mc = document.getElementById('modalContent'); if (mc && mc.classList) { mc.classList.add('hp-dialog'); mc.classList.add('kt-dialog'); }
    this._zeigen();
  },
  // Befund rechnen und je Woche Rasterzelle und bisherigen Stand dazuholen
  _rechnen() {
    const v = this._v;
    v.befund = this.pruefen(v.heft, v.rahmen);
    v.zeilen = v.befund.wochen.filter(W => ['ok', 'befund', 'fehlt'].includes(W.status)).map(W => {
      const zelle = App.rasterZelleAm(v.sid, this._plus(this._ausIso(W.montag), 3));
      const vorher = zelle ? KWNav.kwZustand(v.sid, zelle.aj, zelle.kw) : null;
      const hand = v.hand[W.montag];
      return { W, zelle, vorher, codes: hand ? hand.codes.slice() : W.codes.slice(),
        fehltage: hand ? hand.fehltage : (W.fehltage || (vorher ? vorher.fehltage : 0)) };
    });
  },
  // Codes der Woche nach der Übernahme: von Hand gesetzte (A, B, I) bleiben
  _neuCodes(z) {
    const bleibt = ((z.vorher && z.vorher.codes) || '').split(',').filter(c => c && c !== 'H' && !this.AUTO_CODES.includes(c));
    return [...new Set([...bleibt, ...z.codes, ...(z.fehltage > 0 ? ['H'] : [])])].sort();
  },
  _geaendert(z) {
    if (!z.zelle || !z.vorher) return false;
    return !z.vorher.geprueft || this._neuCodes(z).join(',') !== (z.vorher.codes || '') || (z.fehltage || 0) !== (z.vorher.fehltage || 0);
  },
  _tagHtml(t, n) {
    const kz = { betrieb: '✓', schule: 'S', ueberb: 'Ü', urlaub: 'U', krank: 'K', feiertag: 'F', leer: '–' }[t.art];
    const maengel = { bericht: 'Tagesbericht fehlt', wetter: 'Wetter fehlt', wetterteil: 'Wetter unvollständig', thema: t.art === 'ueberb' ? 'ÜBA ohne Themen' : 'Berufsschule ohne Themen' };
    const d = this._ausIso(t.datum);
    const wt = t.wetterRoh || {};
    const titel = [`${this.TAGE[n]} ${this._de(d)}`, t.ausserhalb ? 'außerhalb der Ausbildungszeit' : this.ART_TEXT[t.art] + (t.feiertag ? ` (${t.feiertag})` : ''),
      ...t.mangel.map(m => maengel[m]), t.bericht ? '„' + t.text.replace(/\s+/g, ' ').slice(0, 160) + (t.text.length > 160 ? ' …' : '') + '“' : '',
      t.wetter !== 'fehlt' ? 'Wetter: ' + [wt.ns, wt.hoch, wt.tief, wt.text].map(x => x || '–').join(' · ') : ''].filter(Boolean).join('\n');
    const hart = t.mangel.some(m => m !== 'wetterteil');
    const klasse = t.ausserhalb ? 'aus' : hart ? 'mangel' : t.mangel.length ? 'teil' : t.art;
    return `<span class="hp-tag hp-tag--${klasse}" title="${esc(titel)}"><span class="hp-tag-n">${this.TAGE_KURZ[n]}</span>${t.ausserhalb ? '·' : kz}${t.mangel.includes('wetter') ? '<sup>W</sup>' : ''}</span>`;
  },
  _zeigen() {
    const v = this._v, el = document.getElementById('hpInhalt');
    if (!v || !el) return;
    const b = v.befund, za = b.zahlen, heft = v.heft, p = heft.person || {};
    const liste = el.querySelector('.hp-tabelle-rahmen'), scroll = liste ? liste.scrollTop : 0;
    const namePasst = v.namePasst;
    const beginnHeft = p.von ? this._iso(p.von) : '';
    const mitBefund = v.zeilen.filter(z => z.codes.length || z.fehltage > 0 || z.W.hinweis || (z.vorher && z.vorher.codes));
    const zeigen = v.alle ? v.zeilen : mitBefund;
    const aendern = v.zeilen.filter(z => this._geaendert(z)).length;
    const ohneZelle = v.zeilen.filter(z => !z.zelle).length;
    const laufend = b.wochen.filter(w => w.status === 'laufend');
    const erste = b.erste ? this._ausIso(b.erste) : null;
    const beginn = this._ausIso(v.rahmen.beginn);
    const luecke = erste && beginn && this._montag(beginn) < erste && (!v.rahmen.ab || this._ausIso(v.rahmen.ab) > this._montag(beginn));
    const neuAuto = v.zeilen.reduce((n, z) => n + (z.codes.length ? 1 : 0), 0);
    const neuFehl = v.zeilen.reduce((n, z) => n + (z.fehltage || 0), 0);
    const keinBefund = !v.zeilen.some(z => this._neuCodes(z).filter(c => c !== 'H').length);
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [v.keId])[0] || {};
    const chip = (n, text, art) => `<span class="hp-chip${art ? ' hp-chip--' + art : ''}"><strong>${n}</strong> ${text}</span>`;
    const zeile = z => {
      const W = z.W, neu = this._neuCodes(z);
      const gruende = [...this.AUTO_CODES.filter(c => W.gruende[c]).map(c => W.gruende[c]), W.fehltage ? `krank: ${W.tage.map((t, n) => t.art === 'krank' ? this.TAGE_KURZ[n] : '').filter(Boolean).join(', ')}` : '', W.hinweis || '', W.doppelt ? 'Woche steht zweimal im Heft' : ''].filter(Boolean);
      const bisher = z.vorher && (z.vorher.codes || z.vorher.fehltage) ? `bisher: ${z.vorher.codes ? z.vorher.codes.replace(/,/g, ' ') : '–'}${z.vorher.fehltage ? ' · ' + z.vorher.fehltage + ' Fehltag(e)' : ''}` : '';
      const kw = `KW ${W.kw}/${W.jahr}`;
      return `<tr class="${!z.zelle ? 'hp-ohne' : this._geaendert(z) ? '' : 'hp-gleich'}">
        <td class="hp-kw"><strong>${W.kw}</strong>/${String(W.jahr).slice(-2)}<br><span class="hp-leise">${W.von.slice(0, 6)}–${W.bis.slice(0, 6)}</span></td>
        <td class="hp-tage">${W.imHeft ? W.tage.map((t, n) => this._tagHtml(t, n)).join('') : '<span class="hp-fehlt">Woche fehlt im Heft</span>'}</td>
        <td class="hp-codes">${z.zelle ? this.AUTO_CODES.map(c => `<button type="button" class="hp-code${z.codes.includes(c) ? ' an' : ''}" aria-pressed="${z.codes.includes(c)}" title="${esc(this.CODE_TEXT[c])}" aria-label="${esc(kw + ': ' + this.CODE_TEXT[c])}" onclick="HeftPdf._code('${W.montag}','${c}')">${c}</button>`).join('')
          + `<label class="hp-fehl" title="Fehltage (Krankheit, unentschuldigt) in dieser Woche">H<input type="number" min="0" max="5" value="${z.fehltage || 0}" aria-label="${esc(kw + ': Fehltage')}" onchange="HeftPdf._fehltage('${W.montag}', this.value)"></label>` : '<span class="hp-leise">nicht im Raster dieses Azubis</span>'}</td>
        <td class="hp-grund">${gruende.length ? esc(gruende.join(' · ')) : '<span class="hp-ok">in Ordnung</span>'}${neu.some(c => !this.AUTO_CODES.includes(c) && c !== 'H') ? ` <span class="hp-leise">· bleibt: ${esc(neu.filter(c => !this.AUTO_CODES.includes(c) && c !== 'H').join(' '))}</span>` : ''}${bisher ? `<br><span class="hp-leise">${esc(bisher)}</span>` : ''}</td>
      </tr>`;
    };
    el.innerHTML = `
      <div class="hp-kopf">
        <div><strong>${esc(this._personText(heft))}</strong><br>
          <span class="hp-leise">AuGaLa-Berichtsheft · ${heft.seiten} Seiten · ${heft.wochen.length} Wochen (KW ${b.erste ? this._isoKW(this._ausIso(b.erste)).kw + '/' + this._ausIso(b.erste).getFullYear() : '?'} bis KW ${b.letzte ? this._isoKW(this._ausIso(b.letzte)).kw + '/' + this._isoKW(this._ausIso(b.letzte)).jahr : '?'})${heft.datum ? ' · Stand der PDF ' + this._de(this._ausIso(heft.datum)) : ''}</span></div>
      </div>
      ${namePasst ? '' : `<p class="hp-warn">Achtung: Im Heft steht „${esc([p.nachname, p.vorname].filter(Boolean).join(', '))}“, geöffnet ist ${esc(v.s.nachname)}, ${esc(v.s.vorname)}. Bitte prüfen, ob die PDF zu diesem Azubi gehört.</p>`}
      ${v.zeilen.length && !v.zeilen.some(z => z.zelle) ? `<p class="hp-warn">Für ${esc(v.s.nachname)}, ${esc(v.s.vorname)} lässt sich keine der Wochen ins KW-Raster einordnen${v.rahmen.beginn ? '' : ' – in den Stammdaten fehlt der Ausbildungsbeginn'}. Bitte Ausbildungsbeginn und -ende in den Stammdaten prüfen und die PDF danach erneut ablegen.</p>` : ''}
      ${beginnHeft && v.rahmen.beginn && beginnHeft !== v.rahmen.beginn ? `<p class="hp-hinweis">Ausbildungsbeginn im Heft ${this._de(p.von)}, in den Stammdaten ${this._de(beginn)}.</p>` : ''}
      ${b.ohneDatum.length ? `<p class="hp-warn">${b.ohneDatum.length} Seite(n) mit Tagesberichten ohne lesbares Datum (Seite ${b.ohneDatum.map(o => o.seite).join(', ')}) – nicht gewertet, bitte von Hand ansehen.</p>` : ''}
      ${luecke ? `<p class="hp-hinweis">Das Heft beginnt mit KW ${this._isoKW(erste).kw}/${this._isoKW(erste).jahr}, die Ausbildung am ${this._de(beginn)}. Gewertet wird ab der ersten Woche im Heft; die Wochen davor gelten – wie bei der Eingabe von Hand – als schon durchgesehen („geprüft bis“). <a href="#" onclick="HeftPdf._rahmen('ab','${this._iso(this._montag(beginn))}');return false">Ab Ausbildungsbeginn werten</a> (die Wochen davor gelten dann als fehlend).</p>` : ''}
      <div class="hp-rahmen">
        <label>Werten ab <input type="date" class="form-control" value="${esc(v.rahmen.ab || b.ab)}" onchange="HeftPdf._rahmen('ab', this.value)" aria-label="Werten ab"></label>
        <label title="Wochen, deren Freitag vor diesem Tag liegt, werden gewertet. Vorgabe: der Tag, an dem die PDF erzeugt wurde.">Stichtag <input type="date" class="form-control" value="${esc(v.rahmen.stichtag)}" onchange="HeftPdf._rahmen('stichtag', this.value)" aria-label="Stichtag"></label>
        <label class="hp-haken"><input type="checkbox" ${v.rahmen.wetterSchule ? 'checked' : ''} onchange="HeftPdf._rahmen('wetterSchule', this.checked)"> Wetter auch an Berufsschul- und Lehrgangstagen verlangen</label>
        <label class="hp-haken"><input type="checkbox" ${v.rahmen.wetterStreng ? 'checked' : ''} onchange="HeftPdf._rahmen('wetterStreng', this.checked)"> unvollständiges Wetter als fehlend werten</label>
      </div>
      <div class="hp-chips">
        ${chip(v.zeilen.length, 'Wochen gewertet')}${chip(v.zeilen.filter(z => !z.codes.length).length, 'in Ordnung', 'ok')}${chip(neuAuto, 'mit Befund', neuAuto ? 'mangel' : '')}
        ${za.fehlt ? chip(za.fehlt, 'fehlen im Heft', 'mangel') : ''}${chip(neuFehl, 'Fehltage', neuFehl ? 'teil' : '')}
        ${laufend.length ? `<span class="hp-leise">laufende Woche (KW ${laufend.map(w => w.kw).join(', ')}) nicht gewertet</span>` : ''}
      </div>
      <div class="hp-leiste">
        <span>${v.alle ? `Alle ${v.zeilen.length} Wochen` : mitBefund.length ? `${mitBefund.length} Woche(n) mit Befund oder früheren Einträgen` : 'Keine Woche mit Befund'}</span>
        ${v.zeilen.length > mitBefund.length || v.alle ? `<button type="button" class="btn btn-sm btn-secondary" onclick="HeftPdf._alle(${!v.alle})">${v.alle ? 'Nur Wochen mit Befund zeigen' : `Alle ${v.zeilen.length} Wochen zeigen`}</button>` : ''}
        <span class="hp-leise hp-legende">✓ Betrieb · S Schule · Ü überbetrieblich · U Urlaub/frei · K krank · F Feiertag · – kein Eintrag · <sup>W</sup> Wetter fehlt</span>
      </div>
      <div class="hp-tabelle-rahmen">${zeigen.length ? `<table class="data-table hp-tabelle" data-kein-export>
        <thead><tr><th>KW</th><th>Mo – Fr</th><th>Befund</th><th>Grund</th></tr></thead>
        <tbody>${zeigen.map(zeile).join('')}</tbody></table>` : '<p class="hp-ok" style="margin:14px 4px">Alle gewerteten Wochen sind vollständig: Tagesberichte und Wetter vorhanden, keine Krankheitstage.</p>'}</div>
      <div class="hp-zusatz">
        ${heft.pflanzen || heft.erfahrung ? `<label class="hp-haken"><input type="checkbox" ${v.zaehlen ? 'checked' : ''} onchange="HeftPdf._v.zaehlen=this.checked"> Zählfelder übernehmen: <strong>${heft.pflanzen}</strong> Pflanzen der Woche, <strong>${heft.erfahrung}</strong> Erfahrungsberichte <span class="hp-leise">(bisher ${ke.pflanzenberichte_anzahl || 0} / ${ke.sachberichte_anzahl || 0})</span></label>` : ''}
        ${keinBefund && !ke.ergebnis ? `<label class="hp-haken"><input type="checkbox" ${v.okSetzen ? 'checked' : ''} onchange="HeftPdf._okSetzen(this.checked)"> Ergebnis „In Ordnung“ gleich mit setzen <span class="hp-leise">(Teil 1 des Hefts prüft die Auswertung nicht)</span></label>` : ''}
        <span class="hp-leise">Unterschriften werden bei digitalen Heften nicht geprüft. Von Hand gesetzte Codes (A, B, I) bleiben stehen. Die PDF wird nicht gespeichert.</span>
      </div>`;
    const neu = el.querySelector('.hp-tabelle-rahmen'); if (neu) neu.scrollTop = scroll;
    const fuss = document.getElementById('hpFussText');
    if (fuss) fuss.textContent = `${aendern} von ${v.zeilen.length} Wochen werden geändert${ohneZelle ? ` · ${ohneZelle} außerhalb des Rasters` : ''}`;
    const ok = document.getElementById('hpOk'); if (ok) ok.disabled = !v.zeilen.some(z => z.zelle);
  },
  _alle(an) { this._v.alle = !!an; this._zeigen(); },
  _okSetzen(an) { this._v.okSetzen = !!an; App.uSet('heftpdf_ok_setzen', an ? '1' : '0'); },
  _rahmen(feld, wert) {
    const v = this._v;
    if (feld === 'wetterSchule' || feld === 'wetterStreng') { v.rahmen[feld] = !!wert; App.uSet(feld === 'wetterSchule' ? 'heftpdf_wetter_schule' : 'heftpdf_wetter_streng', wert ? '1' : '0'); }
    else if (feld === 'stichtag') { if (!this._ausIso(wert)) return this._zeigen(); v.rahmen.stichtag = wert; }
    else if (feld === 'ab') v.rahmen.ab = this._ausIso(wert) ? wert : '';
    this._rechnen(); this._zeigen();
  },
  _zeileVon(montag) { return this._v.zeilen.find(z => z.W.montag === montag); },
  _code(montag, c) {
    const z = this._zeileVon(montag);
    if (!z || !this.AUTO_CODES.includes(c)) return;
    let codes = z.codes.includes(c) ? z.codes.filter(x => x !== c) : [...z.codes, c];
    // „lückenhaft“ und „fehlen komplett“ schließen sich aus
    if (c === 'E' && codes.includes('E')) codes = codes.filter(x => x !== 'F');
    if (c === 'F' && codes.includes('F')) codes = codes.filter(x => x !== 'E');
    z.codes = codes.sort();
    this._v.hand[montag] = { codes: z.codes.slice(), fehltage: z.fehltage || 0 };
    this._zeigen();
  },
  _fehltage(montag, wert) {
    const z = this._zeileVon(montag);
    if (!z) return;
    z.fehltage = Math.max(0, Math.min(5, parseInt(wert, 10) || 0));
    this._v.hand[montag] = { codes: z.codes.slice(), fehltage: z.fehltage };
    this._zeigen();
  },
  // Kurzer Vermerk an der Woche (Zelle im Raster): was die Auswertung gefunden hat
  _vermerk(z) {
    const W = z.W;
    const t = this.AUTO_CODES.filter(c => z.codes.includes(c) && W.gruende[c]).map(c => W.gruende[c]);
    return t.length ? ('PDF: ' + t.join('; ')).slice(0, 200) : '';
  },
  // ── Übernehmen: derselbe Schreibweg wie die Tasten im Raster ──
  uebernehmen() {
    const v = this._v, K = KontrolleHandler;
    if (!v) return;
    const s = (K.currentSchuelerList || [])[K.currentIndex];
    if (K.currentTerminId !== v.terminId || !s || s.id !== v.sid) return App.toast('Die Durchsicht dieses Azubis ist nicht mehr geöffnet – bitte die PDF dort erneut ablegen.', 'warning', 8000);
    const gesperrt = K.isLockedByOther ? K.isLockedByOther(v.sid) : null;
    if (gesperrt) return App.toast(`${v.s.nachname}, ${v.s.vorname} wird gerade von ${gesperrt} bearbeitet – bitte später übernehmen.`, 'warning', 8000);
    if (!K._pruefeAbgeschlossen(() => this.uebernehmen())) return;
    const ke = App.query('SELECT * FROM kontrollergebnisse WHERE id=?', [v.keId])[0];
    if (!ke) return App.toast('Der Bogen dieser Durchsicht ist nicht mehr vorhanden.', 'error');
    const je = new Map();
    v.zeilen.filter(z => z.zelle).sort((a, b) => a.zelle.pos - b.zelle.pos).forEach(z => {
      const key = z.zelle.aj + '_' + z.zelle.kw, da = je.get(key);
      const codes = this._neuCodes(z), vermerk = this._vermerk(z);
      // Zwei Seiten treffen dasselbe Feld (doppelte Woche im Heft): zusammenlegen.
      // Die KW 53 hat seit Dez. 2026 ein eigenes Feld und fällt nicht mehr auf die KW 52.
      if (da) { da.codes = [...new Set([...da.codes, ...codes])].sort(); da.fehltage = Math.min(7, da.fehltage + (z.fehltage || 0)); da.vermerk = [da.vermerk, vermerk].filter(Boolean).join(' | ').slice(0, 200); }
      else je.set(key, { aj: z.zelle.aj, kw: z.zelle.kw, codes, fehltage: z.fehltage || 0, vermerk });
    });
    const ziele = [...je.values()].map(x => ({ keId: v.keId, aj: x.aj, kw: x.kw, sid: v.sid }));
    const vorher = ziele.map(z => KWNav.kwZustand(z.sid, z.aj, z.kw));
    [...je.values()].forEach(x => {
      if (x.fehltage > 0 && !x.codes.includes('H')) { x.codes.push('H'); x.codes.sort(); }
      KWNav.persistCodes(v.keId, x.aj, x.kw, x.codes.join(','), x.fehltage, v.sid, true);
      // Vermerk an der Woche nur setzen oder räumen, wenn dort nichts von Hand steht
      const alt = App.query('SELECT bemerkung FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [v.sid, x.aj, x.kw])[0];
      const bem = alt ? (alt.bemerkung || '') : '';
      if (alt && (!bem || /^PDF: /.test(bem)) && bem !== x.vermerk) App.run('UPDATE kw_status SET bemerkung=? WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [x.vermerk, v.sid, x.aj, x.kw]);
    });
    const nachher = ziele.map(z => KWNav.kwZustand(z.sid, z.aj, z.kw));
    if (ziele.length) K._kwModalUndo('aus PDF geprüft', ziele, vorher, nachher);
    // Das Heft lag digital vor; Zählfelder und interne Notiz
    if (App.heftForm(ke.heft_form) !== 'digital') App.setHeftForm(v.terminId, [v.sid], 'digital', K.activePruefer || '');
    if (!ke.heft_notiz) App.setHeftNotiz(v.terminId, v.sid, `PDF${v.heft.datum ? ' vom ' + this._de(this._ausIso(v.heft.datum)) : ''} automatisch geprüft`);
    if (v.zaehlen && (v.heft.pflanzen || v.heft.erfahrung) && ((ke.pflanzenberichte_anzahl || 0) !== v.heft.pflanzen || (ke.sachberichte_anzahl || 0) !== v.heft.erfahrung)) {
      App.run('UPDATE kontrollergebnisse SET pflanzenberichte_anzahl=?, sachberichte_anzahl=? WHERE kontrolltermin_id=? AND schueler_id=?', [v.heft.pflanzen, v.heft.erfahrung, v.terminId, v.sid]);
    }
    const mitBefund = [...je.values()].filter(x => x.codes.some(c => c !== 'H')).length;
    const fehl = [...je.values()].reduce((n, x) => n + x.fehltage, 0);
    const okSetzen = v.okSetzen && !mitBefund && !ke.ergebnis;
    this._v = null;
    App.closeModal();
    K.renderSchueler();
    if (okSetzen) { try { K.saveField('ergebnis', 'in_ordnung'); K.renderSchueler(); } catch (e) { console.error(e); } }
    App.toast(`${ziele.length} Wochen aus der PDF übernommen: ${ziele.length - mitBefund} in Ordnung, ${mitBefund} mit Befund${fehl ? ', ' + fehl + ' Fehltag(e)' : ''}.${okSetzen ? ' Ergebnis: In Ordnung.' : ' Bitte noch das Ergebnis wählen.'}`, mitBefund ? 'warning' : 'success', 9000);
  },
};
