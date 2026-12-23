// ╔══════════════════════════════════════════════════════════════╗
// ║  BERICHTSHEFTKONTROLLE – Main Application                   ║
// ╚══════════════════════════════════════════════════════════════╝

// ── Ringspeicher für Konsolenmeldungen und abgefangene Fehler ──
//  Muss VOR allem anderen laufen: Ohne Mitschnitt ist die Spur weg, sobald
//  jemand das Fenster schließt. Reine Speicherhaltung, kein Netzzugriff.
const BhkLog = {
  MAX: 400,
  MAX_FEHLER: 40,
  zeilen: [],
  fehler: [],
  _kurz(x) {
    if (x instanceof Error) return x.message + (x.stack ? '\n' + String(x.stack).split('\n').slice(0, 4).join('\n') : '');
    if (typeof x === 'string') return x;
    try { return JSON.stringify(x); } catch(e) { return String(x); }
  },
  notiere(stufe, args) {
    try {
      const text = Array.from(args).map(a => this._kurz(a)).join(' ').slice(0, 1200);
      this.zeilen.push({ t: Date.now(), s: stufe, text });
      if (this.zeilen.length > this.MAX) this.zeilen.splice(0, this.zeilen.length - this.MAX);
    } catch(e) {}
  },
  fehlerNotieren(art, nachricht, stack, quelle) {
    try {
      this.fehler.push({ t: Date.now(), art, nachricht: String(nachricht || '').slice(0, 600), stack: String(stack || '').split('\n').slice(0, 8).join('\n'), quelle: String(quelle || '') });
      if (this.fehler.length > this.MAX_FEHLER) this.fehler.splice(0, this.fehler.length - this.MAX_FEHLER);
    } catch(e) {}
  },
  installieren() {
    if (this._installiert || typeof console === 'undefined') return;
    this._installiert = true;
    ['log', 'warn', 'error'].forEach(stufe => {
      const original = console[stufe] ? console[stufe].bind(console) : function() {};
      this['_orig_' + stufe] = original;
      console[stufe] = (...args) => { BhkLog.notiere(stufe, args); original(...args); };
    });
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('error', (e) => {
        BhkLog.fehlerNotieren('Programmfehler', e && (e.message || e.type), e && e.error && e.error.stack, e && e.filename ? `${e.filename}:${e.lineno}` : '');
      });
      window.addEventListener('unhandledrejection', (e) => {
        const r = e && e.reason;
        BhkLog.fehlerNotieren('Unbehandelte Zusage', r && (r.message || r), r && r.stack, '');
      });
    }
  },
};
BhkLog.installieren();

// ── Ereignisspur für Netz- und Dateivorgänge ──
//  Jeder Zugriff aufs Netzlaufwerk (Anhängen, Abgleich, Sicherung,
//  Kompaktierung, Sperre, Positionsdateien, Probe) hinterlässt hier Dauer,
//  Ergebnis und Fehlerart. Übersprungene Takte werden mit Grund notiert, aber
//  je Grund höchstens einmal je Minute (ein verdecktes Fenster füllte sonst
//  den Speicher). Reine Speicherhaltung, kein Netzzugriff.
//  Ausgabe: bhk.spur() / bhk.status() in der Konsole (konsole.js) und im
//  Zustandsbild einer Fehlermeldung (App.diagnoseText).
const BhkSpur = {
  MAX: 500,
  LANGSAM_MS: 3000,
  eintraege: [],       // { t, kat, was, ok, ms, art, info, grund, n }
  stat: {},            // kat → { n, fehler, langsam, gesamtMs, maxMs, letzteMs, letzteZeit, letzterFehler, letzteArt }
  _uebersprungen: {},  // kat|grund → { t, n }
  ART_TEXT: {
    safebrowsing: 'Browser hat den Schreibvorgang abgelehnt (Safe Browsing / Richtlinie)',
    zustand: 'Zugriffspunkt veraltet (Windows-Dateicache)',
    timeout: 'Zeitlimit überschritten',
    'nicht-gefunden': 'Datei oder Ordner nicht gefunden',
    verweigert: 'Zugriff verweigert',
    'nicht-lesbar': 'Datei wurde während des Lesens verändert',
    gesperrt: 'Datei durch ein anderes Programm gesperrt',
    voll: 'Kein Speicherplatz',
    abgebrochen: 'Vorgang abgebrochen',
    netz: 'Netzfehler',
    haenger: 'Oberfläche stand still (Hauptfaden blockiert)',
    offen: 'Änderungen noch nicht auf dem Netzlaufwerk',
  },
  // ── Wächter gegen Hängen ──
  //  Ein Sekundentakt misst, wie spät er dran ist. Steht der Hauptfaden länger
  //  als HAENGER_MS (blockierendes Skript), wird das mit der letzten
  //  Bedienaktion notiert und in localStorage aufgehoben – so ist es auch nach
  //  einem Abschuss des Tabs im nächsten Zustandsbild sichtbar. Verdeckte
  //  Fenster zählen nicht (Chrome drosselt dort die Timer auf einmal je Minute).
  HAENGER_MS: 4000,
  HAENGER_MAX: 10,
  _letzteAktion: '',
  _aktionMerken(e) {
    try {
      const t = e && e.target && e.target.closest ? e.target.closest('button, a, select, input, textarea, [onclick]') : null;
      if (!t) return;
      const on = t.getAttribute && t.getAttribute('onclick');
      let s = t.tagName.toLowerCase() + (t.id ? '#' + t.id : '');
      if (on) s += ' ' + on.replace(/\s+/g, ' ').slice(0, 70);
      else if (t.tagName === 'BUTTON') s += ' „' + String(t.textContent || '').trim().slice(0, 30) + '“';
      if (e.type === 'keydown') s = 'Taste ' + (e.key || '?') + ' in ' + s;
      this._letzteAktion = s + ' um ' + new Date().toLocaleTimeString('de-DE');
    } catch(err) {}
  },
  haengerListe() { try { return JSON.parse(localStorage.getItem('bhk_haenger') || '[]'); } catch(e) { return []; } },
  haenger(ms) {
    const e = this.notiere('haenger', 'Oberfläche stand still', { ok: false, ms, art: 'haenger', fehler: `${(ms / 1000).toFixed(1)} s`, info: this._letzteAktion ? 'letzte Aktion: ' + this._letzteAktion : '' });
    try {
      const l = this.haengerListe();
      l.push({ t: Date.now(), ms: Math.round(ms), aktion: this._letzteAktion || '' });
      localStorage.setItem('bhk_haenger', JSON.stringify(l.slice(-this.HAENGER_MAX)));
    } catch(err) {}
    if (typeof console !== 'undefined') console.warn(`[Spur:haenger] Oberfläche stand ${(ms / 1000).toFixed(1)} s still${this._letzteAktion ? ' – letzte Aktion: ' + this._letzteAktion : ''}`);
    return e;
  },
  _waechterZuletzt: 0,
  _sichtbarSeit: 0,
  _waechterStarten() {
    if (this._waechter || typeof setInterval === 'undefined') return;
    this._waechterZuletzt = Date.now();
    this._sichtbarSeit = Date.now();
    this._waechter = setInterval(() => {
      const jetzt = Date.now();
      const drift = jetzt - this._waechterZuletzt - 1000;
      this._waechterZuletzt = jetzt;
      const verdeckt = typeof document !== 'undefined' && document.hidden;
      if (!verdeckt && jetzt - this._sichtbarSeit > 2000 && drift >= this.HAENGER_MS) this.haenger(drift);
    }, 1000);
  },
  get debug() { try { return localStorage.getItem('bhk_debug') === '1'; } catch(e) { return false; } },
  setDebug(an) { try { if (an) localStorage.setItem('bhk_debug', '1'); else localStorage.removeItem('bhk_debug'); } catch(e) {} return !!an; },
  // Fehler einordnen – eine Handvoll Klassen, die in der Praxis zählen
  fehlerArt(e) {
    if (!e) return '';
    const n = e.name || '', m = String(e.message || e || '');
    if (/safe browsing/i.test(m)) return 'safebrowsing';
    if (n === 'InvalidStateError' || /state had changed|state cached in an interface/i.test(m)) return 'zustand';
    if (/timeout/i.test(m)) return 'timeout';
    if (n === 'NotFoundError') return 'nicht-gefunden';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'verweigert';
    if (n === 'NotReadableError') return 'nicht-lesbar';
    if (n === 'NoModificationAllowedError') return 'gesperrt';
    if (n === 'QuotaExceededError') return 'voll';
    if (n === 'AbortError') return 'abgebrochen';
    if (n === 'TypeError' && /network|fetch|Failed to/i.test(m)) return 'netz';
    return n || 'fehler';
  },
  artText(art) { return this.ART_TEXT[art] || art || ''; },
  _stat(kat) { return this.stat[kat] || (this.stat[kat] = { n: 0, fehler: 0, langsam: 0, gesamtMs: 0, maxMs: 0, letzteMs: 0, letzteZeit: 0, letzterFehler: '', letzteArt: '' }); },
  // felder: { ok, ms, fehler (Error|string), info, nurStat }
  notiere(kat, was, felder) {
    try {
      const f = felder || {};
      const ok = f.ok !== false;
      const ms = typeof f.ms === 'number' ? Math.round(f.ms) : undefined;
      const art = ok ? '' : (f.art || this.fehlerArt(f.fehler));
      const e = { t: Date.now(), kat, was, ok, ms, art, info: f.info == null ? '' : String(f.info).slice(0, 200) };
      if (!ok) e.fehler = String(f.fehler && f.fehler.message || f.fehler || '').slice(0, 300);
      if (f.grund) e.grund = f.grund;
      if (f.n) e.n = f.n;
      const s = this._stat(kat);
      s.n++; s.letzteZeit = e.t;
      if (ms != null) { s.gesamtMs += ms; s.letzteMs = ms; if (ms > s.maxMs) s.maxMs = ms; }
      if (!ok) { s.fehler++; s.letzterFehler = e.fehler; s.letzteArt = art; }
      const langsam = ms != null && ms >= this.LANGSAM_MS;
      if (langsam) s.langsam++;
      // Unauffällige Erfolge nur zählen, nicht aufheben (Abgleich alle 3 s)
      if (f.nurStat && ok && !langsam) return e;
      this.eintraege.push(e);
      if (this.eintraege.length > this.MAX) this.eintraege.splice(0, this.eintraege.length - this.MAX);
      if (langsam && ok && typeof console !== 'undefined') console.warn(`[Spur:${kat}] ${was} dauerte ${(ms / 1000).toFixed(1)} s${e.info ? ' (' + e.info + ')' : ''}`);
      if (this.debug && typeof console !== 'undefined') console.log(`[Spur:${kat}] ${was}${ms != null ? ' ' + ms + ' ms' : ''}${ok ? '' : ' FEHLER ' + art + ': ' + e.fehler}${e.info ? ' – ' + e.info : ''}`);
      return e;
    } catch(err) { return null; }
  },
  // Einen Vorgang messen; wirft den Fehler weiter, notiert ihn aber vorher
  // felder: Objekt oder Funktion(ergebnis) → Objekt (nur bei Erfolg aufgerufen)
  async messen(kat, was, fn, felder) {
    const t0 = Date.now();
    const fest = typeof felder === 'function' ? {} : (felder || {});
    let r;
    try { r = await fn(); }
    catch(e) { this.notiere(kat, was, Object.assign({ ok: false, ms: Date.now() - t0, fehler: e }, fest)); throw e; }
    this.notiere(kat, was, Object.assign({ ok: true, ms: Date.now() - t0 }, fest, typeof felder === 'function' ? (felder(r) || {}) : {}));
    return r;
  },
  // Übersprungener Takt: je Grund höchstens ein Eintrag je Minute, mit Zähler
  uebersprungen(kat, grund) {
    try {
      const key = kat + '|' + grund;
      const u = this._uebersprungen[key] || (this._uebersprungen[key] = { t: 0, n: 0 });
      u.n++;
      if (Date.now() - u.t < 60000) return null;
      const n = u.n; u.t = Date.now(); u.n = 0;
      return this.notiere(kat, 'übersprungen', { ok: true, grund, n, info: `${grund}${n > 1 ? ' (' + n + '×)' : ''}` });
    } catch(e) { return null; }
  },
  liste(kat, n) {
    const l = kat ? this.eintraege.filter(e => e.kat === kat) : this.eintraege;
    return n ? l.slice(-n) : l.slice();
  },
  // Eine Zeile je Bereich – für console.table und das Zustandsbild
  zusammenfassung() {
    return Object.entries(this.stat).map(([kat, s]) => ({
      bereich: kat, vorgaenge: s.n, fehler: s.fehler, langsam: s.langsam,
      mittelMs: s.n ? Math.round(s.gesamtMs / s.n) : 0, maxMs: s.maxMs, letzteMs: s.letzteMs,
      zuletzt: s.letzteZeit ? new Date(s.letzteZeit).toLocaleTimeString('de-DE') : '',
      letzterFehler: s.letzteArt ? `${s.letzteArt}: ${s.letzterFehler}`.slice(0, 120) : '',
    }));
  },
  zeile(e) {
    return `[${new Date(e.t).toLocaleTimeString('de-DE')}] ${e.kat} · ${e.was}${e.ms != null ? ' · ' + e.ms + ' ms' : ''}${e.ok ? '' : ' · FEHLER ' + e.art + ': ' + (e.fehler || '')}${e.info ? ' · ' + e.info : ''}`;
  },
  text(n) {
    const teile = [];
    const z = this.zusammenfassung();
    if (z.length) {
      teile.push('Netz- und Dateivorgänge je Bereich:');
      z.forEach(r => teile.push(`  ${r.bereich}: ${r.vorgaenge} Vorgänge, ${r.fehler} Fehler, ${r.langsam} langsam, Ø ${r.mittelMs} ms, max ${r.maxMs} ms${r.letzterFehler ? ', letzter Fehler ' + r.letzterFehler : ''}`));
    }
    const l = this.liste(null, n || 60);
    if (l.length) {
      teile.push('', `Ereignisspur (letzte ${l.length} von ${this.eintraege.length}):`);
      l.forEach(e => teile.push('  ' + this.zeile(e)));
    }
    return teile.join('\n');
  },
  installieren() {
    if (this._installiert || typeof document === 'undefined' || !document.addEventListener) return;
    this._installiert = true;
    // Sichtbarkeit protokollieren: Ein verdecktes Fenster (Chrome zählt unter
    // Windows auch ein vollständig überdecktes Fenster als „hidden") setzt den
    // Abgleich-Takt aus – ohne diese Spur sieht das im Protokoll wie ein
    // Netzfehler aus.
    try {
      document.addEventListener('visibilitychange', () => {
        this.notiere('fenster', document.hidden ? 'Fenster verdeckt oder Tab im Hintergrund' : 'Fenster wieder sichtbar', { ok: true });
        // Wächter neu aufsetzen: gedrosselte Timer im Hintergrund sind kein Hänger
        this._sichtbarSeit = Date.now(); this._waechterZuletzt = Date.now();
      });
      document.addEventListener('click', (e) => this._aktionMerken(e), true);
      document.addEventListener('keydown', (e) => { if (e && (e.key === 'Enter' || (e.key && e.key.length > 1 && e.key !== 'Shift'))) this._aktionMerken(e); }, true);
    } catch(e) {}
    this._waechterStarten();
  },
};
BhkSpur.installieren();

// ── BwFeiertage:anfang ──
// Gesetzliche Feiertage in Baden-Württemberg, aus dem Osterdatum gerechnet –
// ohne Datenbank und ohne Oberfläche (heft-pdf-test lädt genau diesen Block).
// Dazu „zusätzliche arbeitsfreie Tage“ aus den Einstellungen (zusatzSetzen):
// eine Zeile je Tag, „TT.MM. Name“ gilt jedes Jahr, „TT.MM.JJJJ Name“ einmal.
const BwFeiertage = {
  _cache: {}, _zusatz: [],
  _d(jahr, monat, tag) { return new Date(jahr, monat - 1, tag, 12, 0, 0, 0); },
  _iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; },
  _plus(d, tage) { const n = new Date(d.getTime()); n.setDate(n.getDate() + tage); return n; },
  // Text, ISO-Datum oder Date → Date (12 Uhr Ortszeit) oder null
  _datum(x) {
    if (x instanceof Date) return isNaN(x) ? null : this._d(x.getFullYear(), x.getMonth() + 1, x.getDate());
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(x || ''));
    return m ? this._d(+m[1], +m[2], +m[3]) : null;
  },
  ostern(jahr) {
    const a = jahr % 19, b = Math.floor(jahr / 100), c = jahr % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return this._d(jahr, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
  },
  // Nur die gesetzlichen Feiertage eines Jahres: ISO-Datum → Name
  gesetzlich(jahr) {
    const o = this.ostern(jahr), out = {};
    [[1, 1, 'Neujahr'], [1, 6, 'Heilige Drei Könige'], [5, 1, 'Tag der Arbeit'], [10, 3, 'Tag der Deutschen Einheit'], [11, 1, 'Allerheiligen'], [12, 25, '1. Weihnachtstag'], [12, 26, '2. Weihnachtstag']]
      .forEach(([m, t, n]) => { out[this._iso(this._d(jahr, m, t))] = n; });
    [[-2, 'Karfreitag'], [1, 'Ostermontag'], [39, 'Christi Himmelfahrt'], [50, 'Pfingstmontag'], [60, 'Fronleichnam']].forEach(([n, name]) => { out[this._iso(this._plus(o, n))] = name; });
    return out;
  },
  // Zeilen der Einstellung lesen → [{ tag, monat, jahr|null, name }]; unlesbare Zeilen in .fehler
  zusatzLesen(text) {
    const liste = [], fehler = [];
    String(text || '').split(/\r?\n/).map(z => z.trim()).filter(Boolean).forEach(z => {
      const m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})?\s*[:;,\-–]?\s*(.*)$/.exec(z) || null;
      const iso = /^(\d{4})-(\d{2})-(\d{2})\s*[:;,\-–]?\s*(.*)$/.exec(z);
      const e = iso ? { tag: +iso[3], monat: +iso[2], jahr: +iso[1], name: iso[4] } : m ? { tag: +m[1], monat: +m[2], jahr: m[3] ? +m[3] : null, name: m[4] } : null;
      const probe = e ? this._d(e.jahr || 2024, e.monat, e.tag) : null;
      if (!e || probe.getMonth() !== e.monat - 1 || probe.getDate() !== e.tag) { fehler.push(z); return; }
      e.name = (e.name || '').trim() || 'arbeitsfrei';
      liste.push(e);
    });
    liste.fehler = fehler;
    return liste;
  },
  zusatzSetzen(text) { this._zusatz = this.zusatzLesen(text); this._cache = {}; return this._zusatz; },
  // Alle arbeitsfreien Tage eines Jahres: ISO-Datum → Name (gesetzliche gewinnen)
  feiertage(jahr) {
    if (this._cache[jahr]) return this._cache[jahr];
    const out = {};
    this._zusatz.forEach(e => { if (!e.jahr || e.jahr === jahr) out[this._iso(this._d(jahr, e.monat, e.tag))] = e.name; });
    Object.assign(out, this.gesetzlich(jahr));
    return (this._cache[jahr] = out);
  },
  am(datum) { const d = this._datum(datum); return d ? (this.feiertage(d.getFullYear())[this._iso(d)] || '') : ''; },
  // Feiertage Montag bis Freitag der Woche, die mit `montag` beginnt: [{ datum, name, tag (0 = Mo) }]
  inWoche(montag) {
    const m = this._datum(montag), out = [];
    if (!m) return out;
    for (let t = 0; t < 5; t++) { const d = this._plus(m, t), name = this.am(d); if (name) out.push({ datum: this._iso(d), name, tag: t }); }
    return out;
  },
  // Alle Tage eines Jahres als Liste, nach Datum: [{ datum, name, wochentag (0 = So), gesetzlich }]
  liste(jahr) {
    const g = this.gesetzlich(jahr);
    return Object.entries(this.feiertage(jahr)).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([datum, name]) => ({ datum, name, wochentag: this._datum(datum).getDay(), gesetzlich: !!g[datum] }));
  },
};
// ── BwFeiertage:ende ──

const App = {
  // Versionsangabe für Handbuch/PDF-Fußzeilen – EINE Stelle statt fester Texte
  VERSION: '2.1',
  // Programmstand: build.sh setzt hier den Zeitpunkt des Builds ein. Zwei
  // Rechner mit verschiedenen Ständen der HTML-Datei sehen sich sonst nie an –
  // die Kennung steht im Zustandsbild und unter Wartung → Verbindung.
  BUILD: 'dev',
  db: null,
  dbFileHandle: null,
  dbLastModified: null,
  _sqlJsFactory: null, // Cached sql.js factory (avoids re-loading WASM)
  async _getSqlJs() {
    if (!this._sqlJsFactory) {
      this._sqlJsFactory = await initSqlJs({
        locateFile: file => `libs/${file}`,
        ...(window.__SQL_WASM_BINARY ? { wasmBinary: window.__SQL_WASM_BINARY } : {})
      });
    }
    return this._sqlJsFactory;
  },
  currentView: 'dashboard',
  filterJahrgang: [], // Empty = all, otherwise array of jahrgang IDs
  filterAmt: [],     // Empty = all, otherwise array of amt codes (strings like '93')
  filterBavStatus: 'aktiv', // 'aktiv' = not Ende (default), 'alle' = all, 'ende' = only Ende
  filterZp: [], // Empty = all, otherwise array of ZP codes (e.g. ['H2026','F2027'])
  extraFilters: [], // Dynamic extra filters: [{field:'verkuerzer', value:'ja'}, ...]
  currentUser: '', // Active Sachbearbeiter name

  // ── Dynamic extra filter definitions (categorized) ──
  extraFilterDefs: {
    // Kategorie: Ausbildung
    verkuerzer:       { cat: 'Ausbildung', label: 'Verkürzer', type: 'toggle', options: [{v:'ja',l:'Nur Verkürzer'},{v:'nein',l:'Keine Verkürzer'}], sqlS: (v) => v === 'ja' ? "CAST(julianday(s.ausbildungsende)-julianday(s.ausbildungsbeginn) AS INTEGER) < 1000" : "(CAST(julianday(s.ausbildungsende)-julianday(s.ausbildungsbeginn) AS INTEGER) >= 1000 OR s.ausbildungsende IS NULL OR s.ausbildungsende = '')" },
    landesfachklasse: { cat: 'Ausbildung', label: 'Landesfachklasse', type: 'toggle', options: [{v:'ja',l:'Nur LFK'},{v:'nein',l:'Keine LFK'}], sqlS: (v) => v === 'ja' ? "s.landesfachklasse != ''" : "(s.landesfachklasse = '' OR s.landesfachklasse IS NULL)" },
    geschlecht:       { cat: 'Ausbildung', label: 'Geschlecht', type: 'select', optionsSql: "SELECT DISTINCT geschlecht FROM schueler WHERE geschlecht != '' AND geschlecht IS NOT NULL ORDER BY geschlecht", optionKey: 'geschlecht', sqlS: (v) => `s.geschlecht = '${v.replace(/'/g,"''")}'` },
    schulabschluss:   { cat: 'Ausbildung', label: 'Schulabschluss', type: 'select', optionsSql: "SELECT DISTINCT schulabschluss FROM schueler WHERE schulabschluss != '' AND schulabschluss IS NOT NULL ORDER BY schulabschluss", optionKey: 'schulabschluss', sqlS: (v) => `s.schulabschluss = '${v.replace(/'/g,"''")}'` },
    lehrjahr:         { cat: 'Ausbildung', label: 'Lehrjahr', type: 'select', options: [{v:'1',l:'1. Lehrjahr'},{v:'2',l:'2. Lehrjahr'},{v:'3',l:'3. Lehrjahr'},{v:'4',l:'4. Lehrjahr (Verlängerer)'}], sqlS: (v) => App._lehrjahrIdsSql(parseInt(v)||0) },
    ausb_beginn_ab:   { cat: 'Ausbildung', label: 'Ausb.beginn ab', type: 'date', sqlS: (v) => `s.ausbildungsbeginn >= '${v.replace(/'/g,"''")}'` },
    ausb_beginn_bis:  { cat: 'Ausbildung', label: 'Ausb.beginn bis', type: 'date', sqlS: (v) => `s.ausbildungsbeginn <= '${v.replace(/'/g,"''")}'` },
    ausb_ende_ab:     { cat: 'Ausbildung', label: 'Ausb.ende ab', type: 'date', sqlS: (v) => `s.ausbildungsende >= '${v.replace(/'/g,"''")}'` },
    ausb_ende_bis:    { cat: 'Ausbildung', label: 'Ausb.ende bis', type: 'date', sqlS: (v) => `s.ausbildungsende <= '${v.replace(/'/g,"''")}'` },
    // Kategorie: Prüfungen
    ap_zugelassen:    { cat: 'Prüfungen', label: 'AP-Zulassung', type: 'toggle', options: [{v:'ja',l:'Zugelassen'},{v:'nein',l:'Nicht zugelassen'}], sqlS: (v) => v === 'ja' ? "s.ap_zugelassen = 1" : "s.ap_zugelassen = 0" },
    ap_bestanden:     { cat: 'Prüfungen', label: 'AP bestanden', type: 'toggle', options: [{v:'ja',l:'Bestanden'},{v:'nein',l:'Nicht bestanden'}], sqlS: (v) => v === 'ja' ? "s.ap_bestanden = 1" : "s.ap_bestanden = 0" },
    pruefungserfolg:  { cat: 'Prüfungen', label: 'Prüfungserfolg', type: 'select', optionsSql: "SELECT DISTINCT pruefungserfolg FROM schueler WHERE pruefungserfolg != '' AND pruefungserfolg IS NOT NULL ORDER BY pruefungserfolg", optionKey: 'pruefungserfolg', sqlS: (v) => `s.pruefungserfolg = '${v.replace(/'/g,"''")}'` },
    zwischenpruefung: { cat: 'Prüfungen', label: 'Zwischenprüfung', type: 'select', optionsSql: "SELECT DISTINCT zwischenpruefung FROM schueler WHERE zwischenpruefung != '' AND zwischenpruefung IS NOT NULL ORDER BY zwischenpruefung", optionKey: 'zwischenpruefung', optionLabel: (r) => App.zpLabel ? App.zpLabel(r.zwischenpruefung) : r.zwischenpruefung, sqlS: (v) => `s.zwischenpruefung = '${v.replace(/'/g,"''")}'` },
    heft_pflicht:     { cat: 'Prüfungen', label: 'Wiederholer / Heftpflicht', type: 'toggle', options: [{v:'frei',l:'Kein Heft mehr nötig'},{v:'vermutet',l:'Vermutlich Wiederholer'},{v:'pflicht',l:'Legt Heft vor'}], sqlS: (v) => App._heftIdsSql(v) },
    // Kategorie: Standort
    berufsschule:     { cat: 'Standort', label: 'Berufsschule', type: 'select', optionsSql: "SELECT DISTINCT bs.id, bs.name FROM berufsschulen bs JOIN klassen k ON k.berufsschule_id=bs.id JOIN schueler s ON s.klasse_id=k.id WHERE s.aktiv=1 ORDER BY bs.name", optionKey: 'name', optionValue: 'id', sqlS: (v) => `s.klasse_id IN (SELECT id FROM klassen WHERE berufsschule_id = ${parseInt(v)||0})` },
    klasse:           { cat: 'Standort', label: 'Klasse', type: 'select', optionsSql: "SELECT k.id, k.klassenbezeichnung || ' (' || bs.name || ')' as label FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id ORDER BY bs.name, k.klassenbezeichnung", optionKey: 'label', optionValue: 'id', sqlS: (v) => `s.klasse_id = ${parseInt(v)||0}` },
    plz_bereich:      { cat: 'Standort', label: 'PLZ-Bereich', type: 'text', placeholder: 'z.B. 79, 78...', sqlS: (v) => { const safe = v.replace(/[^0-9]/g, ''); return safe ? `s.betrieb_id IN (SELECT id FROM betriebe WHERE plz LIKE '${safe}%')` : '1=1'; } },
    betrieb_ort:      { cat: 'Standort', label: 'Betrieb Ort', type: 'select', optionsSql: "SELECT DISTINCT ort FROM betriebe WHERE ort != '' ORDER BY ort", optionKey: 'ort', sqlS: (v) => { const safe = v.replace(/\\/g,'').replace(/'/g,"''"); return `s.betrieb_id IN (SELECT id FROM betriebe WHERE ort = '${safe}')`; } },
    betrieb:          { cat: 'Standort', label: 'Betrieb', type: 'select', optionsSql: "SELECT DISTINCT id, name FROM betriebe WHERE name != '' ORDER BY name", optionKey: 'name', optionValue: 'id', sqlS: (v) => `s.betrieb_id = ${parseInt(v)||0}` },
    // Kategorie: Status & Kontrolle
    offene_maengel:   { cat: 'Kontrolle', label: 'Offene Mängel', type: 'toggle', options: [{v:'ja',l:'Mit Mängeln'},{v:'nein',l:'Ohne Mängel'}], sqlS: (v) => v === 'ja' ? "s.id IN (SELECT schueler_id FROM kw_status WHERE maengel_codes != '' AND maengel_codes != 'H')" : "s.id NOT IN (SELECT schueler_id FROM kw_status WHERE maengel_codes != '' AND maengel_codes != 'H')" },
    offene_wv:        { cat: 'Kontrolle', label: 'Offene Wiedervorlage', type: 'toggle', options: [{v:'ja',l:'Mit offener WV'},{v:'nein',l:'Ohne offene WV'}], sqlS: (v) => v === 'ja' ? "s.id IN (SELECT schueler_id FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig'))" : "s.id NOT IN (SELECT schueler_id FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig'))" },
    bav_status:       { cat: 'Kontrolle', label: 'BAV-Status', type: 'select', optionsSql: "SELECT DISTINCT bav_status FROM schueler WHERE bav_status != '' AND bav_status IS NOT NULL ORDER BY bav_status", optionKey: 'bav_status', sqlS: (v) => { const safe = v.replace(/\\/g,'').replace(/'/g,"''"); return `s.bav_status = '${safe}'`; } },
    status_inaktiv:   { cat: 'Kontrolle', label: 'Inaktive Azubi', type: 'toggle', options: [{v:'ja',l:'Nur inaktive'},{v:'alle',l:'Aktive + Inaktive'}], sqlS: (v) => v === 'ja' ? "s.aktiv = 0" : "1=1", overrideAktiv: true },
    inaktiv_grund:    { cat: 'Kontrolle', label: 'Inaktiv-Grund', type: 'select', optionsSql: "SELECT DISTINCT inaktiv_grund FROM schueler WHERE inaktiv_grund != '' AND inaktiv_grund IS NOT NULL ORDER BY inaktiv_grund", optionKey: 'inaktiv_grund', sqlS: (v) => { const safe = v.replace(/\\/g,'').replace(/'/g,"''"); return `s.inaktiv_grund = '${safe}'`; } },
    // Kategorie: Datenqualität
    ohne_betrieb:     { cat: 'Datenqualität', label: 'Ohne Betrieb', type: 'toggle', options: [{v:'ja',l:'Ohne Betrieb'}], sqlS: () => "(s.betrieb_id IS NULL OR s.betrieb_id = 0)" },
    ohne_klasse:      { cat: 'Datenqualität', label: 'Ohne Klasse', type: 'toggle', options: [{v:'ja',l:'Ohne Klasse'}], sqlS: () => "(s.klasse_id IS NULL OR s.klasse_id = 0)" },
    ohne_email:       { cat: 'Datenqualität', label: 'Ohne E-Mail', type: 'toggle', options: [{v:'ja',l:'Ohne E-Mail'}], sqlS: () => "(s.email IS NULL OR s.email = '') AND s.betrieb_id NOT IN (SELECT id FROM betriebe WHERE email != '') AND s.betrieb_id NOT IN (SELECT betrieb_id FROM ausbilder WHERE COALESCE(empfaenger,0)=1 AND COALESCE(email,'') != '' AND betrieb_id IS NOT NULL)" },
  },

  // ── Extra Filter UI Methods ──
  toggleExtraFilterDropdown() {
    const dd = document.getElementById('extraFilterDropdown');
    if (!dd) return;
    if (dd.style.display !== 'none') { dd.style.display = 'none'; return; }
    // Close other dropdowns
    document.querySelectorAll('.fp-dropdown').forEach(d => { if (d.id !== 'extraFilterDropdown') d.style.display = 'none'; });
    // Build categorized dropdown
    const usedFields = this.extraFilters.map(f => f.field);
    const available = Object.entries(this.extraFilterDefs).filter(([k]) => !usedFields.includes(k));
    if (!available.length) { App.toast('Alle Filter bereits hinzugefügt', 'info'); return; }
    const byCat = {};
    available.forEach(([k, def]) => { if (!byCat[def.cat]) byCat[def.cat] = []; byCat[def.cat].push([k, def]); });
    const catOrder = ['Ausbildung', 'Prüfungen', 'Standort', 'Kontrolle', 'Datenqualität'];
    dd.innerHTML = catOrder.filter(c => byCat[c]).map(cat => `
      <div class="fp-dd-titel">${esc(cat)}</div>
      ${byCat[cat].map(([k, def]) => `<div class="fp-dd-opt" role="menuitem" tabindex="0" onclick="App._addExtraFilter('${k}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}"><span class="fp-dd-mark">+</span>${esc(def.label)}</div>`).join('')}
    `).join('');
    dd.style.display = '';
    this._clampDropdown(dd);
    // Close on outside click
    setTimeout(() => {
      const close = (e) => { if (!dd.contains(e.target) && e.target.id !== 'extraFilterBtn') { dd.style.display = 'none'; document.removeEventListener('click', close); } };
      document.addEventListener('click', close);
    }, 10);
  },

  _addExtraFilter(field) {
    const def = this.extraFilterDefs[field];
    if (!def) return;
    // For toggles with single option, auto-set value
    const autoVal = (def.type === 'toggle' && def.options.length === 1) ? def.options[0].v : '';
    this.extraFilters.push({ field, value: autoVal });
    document.getElementById('extraFilterDropdown').style.display = 'none';
    this._renderExtraFilterChips();
    if (autoVal) { this._updateFilterCount(); this.renderCurrentView(); }
  },

  _removeExtraFilter(idx) {
    this.extraFilters.splice(idx, 1);
    this._renderExtraFilterChips();
    this._updateFilterCount();
    this.renderCurrentView();
  },

  _onExtraFilterChange(idx, value) {
    this.extraFilters[idx].value = value;
    this._updateFilterCount();
    this.renderCurrentView();
  },

  // ── Mehrfachauswahl für Zusatzfilter vom Typ "select" ──
  // f.value ist dort ein ARRAY gewählter Werte ([] = alle / inaktiv). Damit
  // lassen sich z.B. mehrere Zwischenprüfungstermine gleichzeitig wählen;
  // die Werte werden in _extraFilterSql mit ODER verknüpft.
  _efAktiv(f) { return Array.isArray(f.value) ? f.value.length > 0 : !!f.value; },
  _efLabel(idx) {
    const f = this.extraFilters[idx];
    if (!f || !Array.isArray(f.value) || !f.value.length) return 'Alle';
    if (f.value.length === 1) {
      const l = String((f.labels && f.labels[0]) || f.value[0]);
      return l.length > 20 ? l.slice(0, 19) + '…' : l;
    }
    return f.value.length + ' gewählt';
  },
  _efToggle(idx) {
    const dd = document.getElementById('efDd_' + idx);
    if (!dd) return;
    document.querySelectorAll('[id^="efDd_"]').forEach(d => { if (d !== dd) d.style.display = 'none'; });
    const oeffnen = dd.style.display === 'none';
    dd.style.display = oeffnen ? '' : 'none';
    if (oeffnen) {
      this._clampDropdown(dd);
      setTimeout(() => {
        const closer = (e) => {
          if (!dd.contains(e.target) && e.target.id !== 'efBtn_' + idx) {
            dd.style.display = 'none';
            document.removeEventListener('click', closer);
          }
        };
        document.addEventListener('click', closer);
      }, 10);
    }
  },
  _efAll(idx, checked) {
    document.querySelectorAll('.chk-ef-' + idx).forEach(c => { c.checked = checked; });
    this._efChange(idx);
  },
  _efChange(idx) {
    const f = this.extraFilters[idx];
    if (!f) return;
    const checked = [...document.querySelectorAll('.chk-ef-' + idx)].filter(c => c.checked);
    f.value = checked.map(c => c.value);
    f.labels = checked.map(c => c.dataset.l || c.value);
    const btn = document.getElementById('efBtn_' + idx);
    if (btn) btn.textContent = this._efLabel(idx) + ' ▾';
    this._updateFilterCount();
    this.renderCurrentView();
  },

  _clearAllExtraFilters() {
    this.extraFilters = [];
    this._renderExtraFilterChips();
    this._updateFilterCount();
    this.renderCurrentView();
  },

  _renderExtraFilterChips() {
    const box = document.getElementById('extraFilterChips');
    if (!box) return;
    if (!this.extraFilters.length) { box.innerHTML = ''; return; }
    box.innerHTML = this.extraFilters.map((f, idx) => {
      const def = this.extraFilterDefs[f.field];
      if (!def) return '';
      let input = '';
      if (def.type === 'text') {
        input = `<input class="form-control" style="width:100px;font-size:12px;padding:1px 6px;border:1px solid var(--tb-border);background:var(--tb-bg);color:var(--tb-fg);border-radius:4px" placeholder="${esc(def.placeholder||'')}" value="${esc(f.value)}" oninput="App._onExtraFilterChange(${idx},this.value)">`;
      } else if (def.type === 'date') {
        input = `<input type="date" class="form-control" style="width:130px;font-size:12px;padding:1px 4px;border:1px solid var(--tb-border);background:var(--tb-bg);color:var(--tb-fg);border-radius:4px" value="${esc(f.value)}" onchange="App._onExtraFilterChange(${idx},this.value)">`;
      } else if (def.type === 'toggle') {
        const opts = def.options;
        if (opts.length === 1) {
          input = `<span style="font-size:12px">${esc(opts[0].l)}</span>`;
        } else {
          input = `<select style="font-size:12px;padding:1px 4px;border:1px solid var(--tb-border);background:var(--tb-bg);color:var(--tb-fg);border-radius:4px" onchange="App._onExtraFilterChange(${idx},this.value)">
            <option value="">–</option>${opts.map(o => `<option value="${esc(o.v)}" ${f.value===o.v?'selected':''}>${esc(o.l)}</option>`).join('')}</select>`;
        }
      } else if (def.type === 'select') {
        let opts = [];
        if (def.optionsSql) {
          try { const rows = App.query(def.optionsSql); opts = rows.map(r => ({ v: def.optionValue ? String(r[def.optionValue]) : r[def.optionKey], l: def.optionLabel ? def.optionLabel(r) : r[def.optionKey] })); } catch(e) {}
        } else if (def.options) { opts = def.options; }
        // Alt-Zustand (Einzelwert als String) in die Mehrfachauswahl übernehmen
        if (!Array.isArray(f.value)) f.value = f.value ? [String(f.value)] : [];
        const sel = f.value.map(String);
        input = `<span style="position:relative;display:inline-block">
          <button type="button" id="efBtn_${idx}" style="font-size:12px;padding:1px 8px;border:1px solid var(--tb-border);background:var(--tb-bg);color:var(--tb-fg);border-radius:4px;cursor:pointer;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" onclick="App._efToggle(${idx});event.stopPropagation()">${esc(this._efLabel(idx))} ▾</button>
          <div id="efDd_${idx}" class="fp-dropdown" style="display:none;max-height:260px">
            <div class="fp-dd-kopf"><span class="fp-dd-sub">Mehrfachauswahl</span><span class="fp-dd-links"><a href="#" onclick="App._efAll(${idx},true);return false">alle</a><span>·</span><a href="#" onclick="App._efAll(${idx},false);return false">keine</a></span></div>
            ${opts.map(o => `<label class="fp-dd-opt">
              <input type="checkbox" class="chk-ef-${idx}" value="${esc(String(o.v))}" data-l="${esc(String(o.l))}" ${sel.includes(String(o.v)) ? 'checked' : ''} onchange="App._efChange(${idx})"> ${esc(String(o.l))}
            </label>`).join('')}
          </div>
        </span>`;
      }
      return `<span class="fp-btn active" style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;font-weight:400">
        <strong>${esc(def.label)}:</strong> ${input}
        <span style="cursor:pointer;color:var(--clr-red);font-weight:bold;padding:0 2px" onclick="App._removeExtraFilter(${idx})" title="Filter entfernen">✕</span>
      </span>`;
    }).join(' ');
  },

  // Generate SQL for extra filters (schueler-level, used by gf())
  _extraFilterSql() {
    let w = '';
    let overrideAktiv = false;
    this.extraFilters.forEach(f => {
      if (!this._efAktiv(f)) return;
      const def = this.extraFilterDefs[f.field];
      if (!def || !def.sqlS) return;
      if (Array.isArray(f.value)) {
        // Mehrfachauswahl: gewählte Werte mit ODER verknüpfen
        w += ` AND (${f.value.map(v => `(${def.sqlS(v)})`).join(' OR ')})`;
      } else {
        w += ` AND (${def.sqlS(f.value)})`;
      }
      if (def.overrideAktiv) overrideAktiv = true;
    });
    return { sql: w, overrideAktiv };
  },

  // ── Per-User localStorage ──
  uKey(key) { return this.currentUser ? `bhk_${this.currentUser.replace(/\s+/g,'_')}_${key}` : `bhk_${key}`; },
  uGet(key, fallback) { try { return localStorage.getItem(this.uKey(key)) ?? fallback ?? null; } catch(e) { return fallback ?? null; } },
  uSet(key, val) { try { localStorage.setItem(this.uKey(key), val); } catch(e) {} },
  uRemove(key) { try { localStorage.removeItem(this.uKey(key)); } catch(e) {} },
  // Browser-weite Einstellungen (NICHT pro Prüfer), z.B. die Freischaltung der
  // Statistikansicht. Immer über diese Helfer zugreifen: auf gesperrten
  // Verwaltungs-PCs wirft localStorage einen SecurityError, der eine ganze
  // Ansicht mitreißen kann, wenn er mitten im Aufbau der Seite auftritt.
  lsGet(key, fallback) { try { return localStorage.getItem(key) ?? fallback ?? null; } catch(e) { return fallback ?? null; } },
  lsSet(key, val) { try { localStorage.setItem(key, val); } catch(e) {} },
  lsRemove(key) { try { localStorage.removeItem(key); } catch(e) {} },

  _populateUserSelect() {
    const sel = document.getElementById('topbarUserSelect');
    if (!sel || !this.db) return;
    const pruefer = this.query('SELECT name FROM pruefer WHERE aktiv=1 ORDER BY name');
    const u = this.currentUser;
    sel.innerHTML = '<option value="">Prüfer wählen</option>' + pruefer.map(p =>
      `<option value="${esc(p.name)}" ${p.name === u ? 'selected' : ''}>${esc(p.name)}</option>`
    ).join('');
    sel.classList.toggle('has-user', !!u);
  },

  // Statistiken & Jahresbericht (Einstellungen → Darstellung) – Leseschalter,
  // erzeugt keine Daten
  statsEnabled() { try { return this.scalar("SELECT wert FROM einstellungen WHERE schluessel='azubi_dashboard_enabled'") === '1'; } catch(e) { return false; } },
  // ── Anmeldung: Wer arbeitet an diesem Rechner? ──
  //  Vor der Arbeit wählt man sich aus der Prüferliste. Die Wahl bleibt im
  //  Browser dieses Rechners (localStorage) und ist beim nächsten Start
  //  vorausgewählt – ein Klick auf „Weiter“ genügt. Filter, Einstellungen und
  //  letzte Ansicht hängen an dieser Person (App.uGet/uSet).
  anmeldung() {
    const pruefer = this.query('SELECT name FROM pruefer WHERE aktiv=1 ORDER BY name');
    const aktuell = this.currentUser || '';
    const knopf = (name) => `<button class="btn ${name === aktuell ? 'btn-primary' : 'btn-secondary'}" style="width:100%;margin-bottom:6px;text-align:left;padding:10px 14px;font-size:14px" data-name="${esc(name)}" onclick="App.anmelden(this.dataset.name)">${esc(name)}${name === aktuell ? ' <span style="font-size:12px;opacity:0.85">(zuletzt an diesem Rechner)</span>' : ''}</button>`;
    this.openModal('Wer arbeitet an diesem Rechner?', `
      <p style="font-size:13px;color:var(--clr-text-light);margin-bottom:10px">Bitte auswählen. Die Wahl wird in diesem Browser gemerkt; Filter, Einstellungen und die letzte Ansicht gehören zur gewählten Person. Ein Wechsel ist jederzeit oben rechts möglich.</p>
      ${pruefer.length ? pruefer.map(p => knopf(p.name)).join('') : '<p style="font-size:12px;color:var(--clr-text-light)">Noch keine Prüfer angelegt – bitte einen Namen eingeben.</p>'}
      <div style="display:flex;gap:6px;margin-top:8px"><input class="form-control" id="anmeldungNeu" placeholder="Neuer Name (Nachname, Vorname)" onkeydown="if(event.key==='Enter'){event.preventDefault();App.anmeldenNeu()}"><button class="btn btn-secondary" onclick="App.anmeldenNeu()">Anlegen</button></div>`,
      aktuell ? `<button class="btn btn-primary" data-name="${esc(aktuell)}" onclick="App.anmelden(this.dataset.name)">Weiter als ${esc(aktuell)}</button>` : '');
    this._anmeldungOffen = true;
  },
  anmelden(name) {
    name = String(name || '').trim();
    if (!name) return this.toast('Bitte einen Namen wählen', 'warning');
    this.switchUser(name);
    this._anmeldungOffen = false;
    this.closeModal();
    this.toast(`Angemeldet als ${name}`, 'success');
  },
  anmeldenNeu() {
    const el = document.getElementById('anmeldungNeu');
    const name = ((el && el.value) || '').trim();
    if (!name) return this.toast('Bitte einen Namen eingeben', 'warning');
    this.run("INSERT INTO pruefer (name,aktiv) VALUES (?,1) ON CONFLICT(name) DO UPDATE SET aktiv=1", [name]);
    this.anmelden(name);
  },
  switchUser(name) {
    this.currentUser = name;
    try { localStorage.setItem('bhk_current_user', name); } catch(e) {}
    this._restoreUserSettings();
    this._populateUserSelect();
    // Sync Kontrolle-Prüfer
    if (typeof KontrolleHandler !== 'undefined') {
      KontrolleHandler.activePruefer = name;
      if (KontrolleHandler.currentTerminId) {
        KontrolleHandler.setActivePruefer(name);
        if (this.currentView === 'kontrolle') {
          if (KontrolleHandler._wartetAufPruefer) { KontrolleHandler.loadTermin(KontrolleHandler.currentTerminId); try { KontrolleHandler.zielAzubiOeffnen(); } catch(e) {} }
          else KontrolleHandler.renderSchueler();
        }
      }
    }
    this.toast(name ? `${name}` : 'Kein Benutzer', 'info');
  },

  _restoreUserSettings() {
    this._applySidebarVisibility();
    this._restoreSidebarState();
    this._restoreFilterPanel();
    const w = this.uGet('sidebar_w');
    if (w) { const sb = document.getElementById('sidebarNav'); if (sb) sb.style.width = w + 'px'; }
    const dark = this.uGet('dark');
    if (dark !== null) document.body.classList.toggle('dark-mode', dark === '1');
    document.body.classList.toggle('grosse-schrift', this.lsGet('bhk_grosse_schrift') === '1');
  },
  // Große Schrift (je Rechner, nicht je Person – wer sie braucht, braucht sie immer)
  get grosseSchrift() { return this.lsGet('bhk_grosse_schrift') === '1'; },
  setGrosseSchrift(an) {
    this.lsSet('bhk_grosse_schrift', an ? '1' : '0');
    document.body.classList.toggle('grosse-schrift', !!an);
  },

  cycleBavFilter() { this.toggleBavDropdown(); }, // legacy compat
  // Dropdown im Viewport halten: linksbündig am Button; läuft es rechts aus
  // dem Bildschirm → rechtsbündig; läuft es links raus (z.B. durch die frühere
  // pauschale right:0-Mobilregel) → wieder linksbündig
  _clampDropdown(dd) {
    try {
      dd.style.left = '0'; dd.style.right = 'auto';
      const r = dd.getBoundingClientRect();
      if (r.right > window.innerWidth - 8) { dd.style.left = 'auto'; dd.style.right = '0'; }
      const r2 = dd.getBoundingClientRect();
      if (r2.left < 8) { dd.style.left = '0'; dd.style.right = 'auto'; }
    } catch(e) {}
  },
  toggleBavDropdown() {
    const dd = document.getElementById('bavFilterDropdown');
    if (!dd) return;
    const isOpen = dd.style.display !== 'none';
    this._closeAllFilterDropdowns();
    if (!isOpen) { dd.style.display = 'block'; this._clampDropdown(dd); }
  },
  setBavFilter(val) {
    this.filterBavStatus = val;
    const btn = document.getElementById('bavFilterBtn');
    const labels = {aktiv:'▤ Aktive BAV ▾', alle:'▤ Alle BAV ▾', ende:'▤ Beendete BAV ▾'};
    if (btn) {
      btn.textContent = labels[val];
      btn.classList.toggle('active', val !== 'aktiv');
    }
    ['aktiv','alle','ende'].forEach(k => {
      const el = document.getElementById('bavOpt_' + k);
      if (!el) return;
      el.textContent = k === val ? '✓' : '';
      const zeile = el.closest('.fp-dd-opt');
      if (zeile) zeile.setAttribute('aria-checked', k === val ? 'true' : 'false');
    });
    document.getElementById('bavFilterDropdown').style.display = 'none';
    this._updateFilterCount();
    this.renderCurrentView();
  },

  // Zuständiges Amt → Name lookup
  AEMTER: {
    '01':'Böblingen','02':'Esslingen','03':'Göppingen','04':'Heidenheim','05':'Heilbronn',
    '06':'Hohenlohekreis','07':'Ludwigsburg','08':'Main-Tauber','09':'Ostalbkreis','10':'Rems-Murr',
    '11':'Schwäb. Hall','12':'Calw','13':'Enzkreis','14':'Freudenstadt','15':'Karlsruhe',
    '16':'Neckar-Odenwald','17':'Rastatt','18':'Rhein-Neckar','19':'Brsg-Hochschw.','20':'Emmendingen',
    '21':'Konstanz','22':'Lörrach','23':'Ortenaukreis','24':'Rottweil','25':'Schwarzw-Baar',
    '26':'Tuttlingen','27':'Waldshut','28':'Alb-Donau','29':'Biberach','30':'Bodenseekreis',
    '31':'Ravensburg','32':'Reutlingen','33':'Sigmaringen','34':'Tübingen','35':'Zollernalbkreis',
    '90':'RP Tübingen','91':'RP Stuttgart','92':'RP Karlsruhe','93':'RP Freiburg'
  },
  amtLabel(code) { return code ? `${code} ${this.AEMTER[code]||'?'}` : '–'; },
  // Prefix → Label (einheitlich für AP und ZP)
  _prefixLabel(code) {
    if (!code) return '';
    const map = { S: 'Sommer', W: 'Winter', F: 'Frühjahr', H: 'Herbst' };
    const p = code[0];
    return map[p] || '';
  },
  zpLabel(code) {
    if (!code) return '–';
    const lbl = this._prefixLabel(code);
    return lbl ? code + ' (' + lbl + ' ' + code.substring(1) + ')' : code;
  },
  jgLabel(bez) {
    if (!bez) return '–';
    const lbl = this._prefixLabel(bez);
    return lbl ? bez + ' (' + lbl + ' ' + bez.substring(1) + ')' : bez;
  },

  setJgFilter(val) {
    // Called from dropdown checkboxes
    this._updateJgButton();
    const dd = document.getElementById('jgFilterDropdown');
    // Don't close on checkbox click
    this.renderCurrentView();
  },

  _closeAllFilterDropdowns() {
    ['jgFilterDropdown','bgFilterDropdown','amtFilterDropdown','bavFilterDropdown'].forEach(id => {
      const dd = document.getElementById(id);
      if (dd) dd.style.display = 'none';
    });
  },

  toggleJgDropdown() {
    const dd = document.getElementById('jgFilterDropdown');
    if (!dd) return;
    const wasOpen = dd.style.display !== 'none';
    this._closeAllFilterDropdowns();
    if (!wasOpen) {
      this.refreshJgDropdown();
      dd.style.display = '';
      this._clampDropdown(dd);
      setTimeout(() => {
        const closer = (e) => {
          if (!dd.contains(e.target) && e.target.id !== 'jgFilterBtn') {
            dd.style.display = 'none';
            document.removeEventListener('click', closer);
          }
        };
        document.addEventListener('click', closer);
      }, 10);
    }
  },

  // AP und ZP sind KOMBINIERBAR: beide Dimensionen können gleichzeitig
  // eingeschränkt sein. Sind beide aktiv, wirkt die Auswahl als VEREINIGUNG
  // (Azubi gehört zu einem der gewählten AP-Jahrgänge ODER einer der
  // gewählten ZP-Kohorten) – siehe gf(). Eine komplett angehakte Sektion
  // bedeutet weiterhin "keine Einschränkung in dieser Dimension".
  _applyJgZp() {
    // Nur aus den Checkboxen ableiten, wenn das Dropdown gerendert ist –
    // sonst bleibt ein programmatisch gesetzter Filter (z.B. "Filtern"-Knopf
    // in den Stammdaten) unangetastet.
    const allJgCount = document.querySelectorAll('.chk-jg').length;
    if (allJgCount > 0) {
      const checkedJg = [...document.querySelectorAll('.chk-jg:checked')].map(c => parseInt(c.value));
      this.filterJahrgang = checkedJg.length === allJgCount ? [] : (checkedJg.length === 0 ? [-1] : checkedJg);
    }
    const allZpCount = document.querySelectorAll('.chk-zp').length;
    if (allZpCount > 0) {
      const checkedZp = [...document.querySelectorAll('.chk-zp:checked')].map(c => c.value);
      this.filterZp = checkedZp.length === allZpCount ? [] : (checkedZp.length === 0 ? ['---'] : checkedZp);
    }
    this._updateJgUnionHint();
    this._updateJgButton();
    this._updateFilterCount();
    this.renderCurrentView();
  },
  // Hinweiszeile im Dropdown aktualisieren, ohne die Checkboxen neu zu bauen
  _updateJgUnionHint() {
    const el = document.getElementById('jgUnionHint');
    if (!el) return;
    const beide = this.filterJahrgang.length > 0 && this.filterJahrgang[0] !== -1
      && this.filterZp.length > 0 && this.filterZp[0] !== '---';
    el.style.display = beide ? '' : 'none';
  },
  // Ganze Sektion (AP oder ZP) auf einmal an-/abwählen
  _jgSectionAll(cls, checked) {
    document.querySelectorAll('.' + cls).forEach(c => { c.checked = checked; });
    this._applyJgZp();
  },

  // Legacy compat
  _applyJgExclusive() { this._applyJgZp(); },
  _applyJgFilter() { this._applyJgZp(); },
  _updateZpFromJgDropdown() { this._applyJgZp(); },
  // Filter programmatisch auf genau einen AP-Jahrgang setzen (z.B. aus den
  // Stammdaten) – unabhängig vom aktuellen Checkbox-Zustand des Dropdowns
  setJgFilterDirect(id) {
    this.filterJahrgang = [id];
    this.filterZp = [];
    this.refreshJgDropdown();
    this._updateJgButton();
    this._updateFilterCount();
  },

  _toggleJgAll() {
    const isAll = this.filterJahrgang.length === 0 && this.filterZp.length === 0;
    if (isAll) {
      // All selected → select none
      this.filterJahrgang = [-1];
      this.filterZp = ['---'];
    } else {
      // Some or none → select all
      this.filterJahrgang = [];
      this.filterZp = [];
    }
    this._updateJgButton();
    this.refreshJgDropdown();
    this._updateFilterCount();
    this.renderCurrentView();
  },

  _updateJgButton() {
    const btn = document.getElementById('jgFilterBtn');
    if (!btn) return;
    const jg = this.filterJahrgang;
    const zp = this.filterZp;
    const jgActive = jg.length > 0;
    const zpActive = zp.length > 0;
    if (!jgActive && !zpActive) {
      btn.textContent = 'Alle Jahrgänge ▾';
      btn.classList.remove('active');
    } else {
      const parts = [];
      if (jgActive && jg[0] !== -1) {
        if (jg.length === 1) {
          parts.push(this.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [jg[0]]) || '?');
        } else { parts.push(jg.length + ' AP'); }
      } else if (jg[0] === -1) { parts.push('Keine AP'); }
      if (zpActive && zp[0] !== '---') {
        parts.push(zp.length === 1 ? zp[0] : zp.length + ' ZP');
      } else if (zp[0] === '---') { parts.push('Keine ZP'); }
      btn.textContent = '' + parts.join(' + ') + ' ▾';
      btn.classList.add('active');
    }
  },

  // ── Berufsgruppen Filter (hierarchical: Gruppe → Fachrichtungen) ──
  filterFachrichtungen: [], // Empty = all, otherwise array of fachrichtung IDs

  toggleBgDropdown() {
    const dd = document.getElementById('bgFilterDropdown');
    if (!dd) return;
    const wasOpen = dd.style.display !== 'none';
    this._closeAllFilterDropdowns();
    if (!wasOpen) {
      this.refreshBgDropdown();
      dd.style.display = '';
      this._clampDropdown(dd);
      setTimeout(() => {
        const closer = (e) => {
          if (!dd.contains(e.target) && e.target.id !== 'bgFilterBtn') {
            dd.style.display = 'none';
            document.removeEventListener('click', closer);
          }
        };
        document.addEventListener('click', closer);
      }, 10);
    }
  },

  refreshBgDropdown() {
    const dd = document.getElementById('bgFilterDropdown');
    if (!dd || !this.db) return;
    const allFR = this.query('SELECT * FROM fachrichtungen ORDER BY typ, code');
    // Map Fachwerker → parent group
    const gruppeOf = (typ) => typ === 'Fachwerker' ? 'Gärtner' : typ;
    const groups = {}; // gruppe → [{typ, frs: [...]}]
    allFR.forEach(fr => {
      const grp = gruppeOf(fr.typ);
      if (!groups[grp]) groups[grp] = {};
      if (!groups[grp][fr.typ]) groups[grp][fr.typ] = [];
      groups[grp][fr.typ].push(fr);
    });
    const active = this.filterFachrichtungen;
    const isAll = active.length === 0;

    dd.innerHTML = `
      <div class="fp-dd-kopf"><label><input type="checkbox" ${isAll ? 'checked' : ''} onchange="App._toggleBgAll()"> Alle / Keine</label></div>
      ${Object.entries(groups).map(([grp, subGroups]) => {
        const allFrs = Object.values(subGroups).flat();
        const groupIds = allFrs.map(f => f.id);
        const allChecked = isAll || groupIds.every(id => active.includes(id));
        const someChecked = !allChecked && groupIds.some(id => active.includes(id));
        const expanded = this._bgExpanded && this._bgExpanded[grp];
        const subTyps = Object.keys(subGroups).sort((a,b) => a === grp ? -1 : b === grp ? 1 : a.localeCompare(b));
        const hasSubGroups = subTyps.length > 1;
        return `<div class="fp-dd-gruppe">
          <div class="fp-dd-opt hervor">
            <input type="checkbox" class="chk-bg-group" data-typ="${esc(grp)}" data-ids="${groupIds.join(',')}" ${allChecked ? 'checked' : ''} ${someChecked ? 'style="accent-color:var(--clr-amber)"' : ''} onchange="App._toggleBgGroup(this)" aria-label="${esc(grp)}">
            <span style="flex:1" onclick="App._toggleBgExpand('${esc(grp)}');event.stopPropagation()">${esc(grp)}</span>
            <span class="fp-dd-rechts">${allFrs.length}</span>
            <span class="fp-dd-pfeil" role="button" tabindex="0" aria-expanded="${expanded ? 'true' : 'false'}" aria-label="Fachrichtungen ${esc(grp)} ${expanded ? 'einklappen' : 'ausklappen'}" onclick="App._toggleBgExpand('${esc(grp)}');event.stopPropagation()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}">${expanded ? '▾' : '▸'}</span>
          </div>
          <div class="fp-dd-unter" style="display:${expanded ? 'block' : 'none'}">
            ${subTyps.map(typ => {
              const frs = subGroups[typ];
              const subLabel = hasSubGroups ? (typ === grp ? grp : typ) : null;
              return (subLabel ? `<div class="fp-dd-titel">${esc(subLabel)}</div>` : '') +
              frs.map(fr => `<label class="fp-dd-opt eingerueckt">
                <input type="checkbox" class="chk-bg-fr" value="${fr.id}" data-typ="${esc(grp)}" ${isAll || active.includes(fr.id) ? 'checked' : ''} onchange="App._onBgFrChange('${esc(grp)}')">
                <span>${esc(fr.bezeichnung)}</span>
                <span class="fp-dd-rechts">${esc(fr.code)}</span>
              </label>`).join('');
            }).join('')}
          </div>
        </div>`;
      }).join('')}
    `;
  },

  _bgExpanded: {},

  _toggleBgExpand(typ) {
    this._bgExpanded[typ] = !this._bgExpanded[typ];
    this.refreshBgDropdown();
  },

  _toggleBgGroup(cb) {
    const ids = cb.dataset.ids.split(',').map(Number);
    const checked = cb.checked;
    // Get all currently checked FR IDs
    const allFRchecked = [...document.querySelectorAll('.chk-bg-fr:checked')].map(c => parseInt(c.value));
    let newSet;
    if (checked) {
      newSet = [...new Set([...allFRchecked, ...ids])];
    } else {
      newSet = allFRchecked.filter(id => !ids.includes(id));
    }
    const allCount = document.querySelectorAll('.chk-bg-fr').length;
    this.filterFachrichtungen = newSet.length === allCount ? [] : (newSet.length === 0 ? [-1] : newSet);
    this.refreshBgDropdown();
    this._updateBgButton();
    this.renderCurrentView();
  },

  _onBgFrChange(typ) {
    // Gather all checked FR IDs
    const allChecked = [...document.querySelectorAll('.chk-bg-fr:checked')].map(c => parseInt(c.value));
    const allCount = document.querySelectorAll('.chk-bg-fr').length;
    this.filterFachrichtungen = allChecked.length === allCount ? [] : (allChecked.length === 0 ? [-1] : allChecked);
    // Update group checkbox
    const grpCb = document.querySelector(`.chk-bg-group[data-typ="${typ}"]`);
    if (grpCb) {
      const grpIds = grpCb.dataset.ids.split(',').map(Number);
      const grpChecked = grpIds.filter(id => allChecked.includes(id));
      grpCb.checked = grpChecked.length === grpIds.length;
      grpCb.indeterminate = grpChecked.length > 0 && grpChecked.length < grpIds.length;
    }
    this._updateBgButton();
    this.renderCurrentView();
  },

  _applyBgFilter() {
    this._updateBgButton();
    this.refreshBgDropdown();
    this._updateFilterCount();
    this.renderCurrentView();
  },

  _toggleBgAll() {
    if (this.filterFachrichtungen.length === 0) {
      // All selected → select none
      this.filterFachrichtungen = [-1]; // impossible ID = nothing matches
    } else {
      // Some/none selected → select all
      this.filterFachrichtungen = [];
    }
    this._applyBgFilter();
  },

  _updateBgButton() {
    const btn = document.getElementById('bgFilterBtn');
    if (!btn) return;
    const f = this.filterFachrichtungen;
    if (f.length === 0) {
      btn.textContent = 'Alle Berufe ▾';
      btn.classList.remove('active');
    } else if (f.length === 1 && f[0] === -1) {
      btn.textContent = 'Keine Berufe ▾';
      btn.classList.add('active');
    } else {
      const allFR = this.db ? this.query('SELECT * FROM fachrichtungen') : [];
      const gruppeOf = (typ) => typ === 'Fachwerker' ? 'Gärtner' : typ;
      const groups = {};
      allFR.forEach(fr => { const g = gruppeOf(fr.typ); if (!groups[g]) groups[g] = []; groups[g].push(fr.id); });
      let label = null;
      for (const [grp, ids] of Object.entries(groups)) {
        if (ids.length === f.length && ids.every(id => f.includes(id))) { label = grp; break; }
      }
      if (!label && f.length <= 3) {
        const names = allFR.filter(fr => f.includes(fr.id)).map(fr => (fr.typ === 'Fachwerker' ? 'FW: ' : '') + fr.bezeichnung);
        label = names.join(', ');
        if (label.length > 22) label = f.length + ' Berufe';
      }
      btn.textContent = '' + (label || f.length + ' Berufe') + ' ▾';
      btn.classList.add('active');
    }
  },

  // ── Zuständiges Amt filter ──
  toggleAmtDropdown() {
    const dd = document.getElementById('amtFilterDropdown');
    const wasOpen = dd.style.display !== 'none';
    this._closeAllFilterDropdowns();
    if (!wasOpen) {
      // Get unique amt codes from schueler
      const codes = this.query("SELECT DISTINCT zustaendiges_amt FROM schueler WHERE zustaendiges_amt != '' ORDER BY zustaendiges_amt").map(r => r.zustaendiges_amt);
      const active = this.filterAmt;
      const isAll = active.length === 0;

      dd.innerHTML = `
        <div class="fp-dd-kopf"><label><input type="checkbox" ${isAll ? 'checked' : ''} onchange="App._toggleAmtAll(this.checked)"> Alle / Keine</label></div>
        <div class="fp-dd-titel">Zuständiges Amt</div>
        ${codes.map(c => `<label class="fp-dd-opt">
          <input type="checkbox" class="chk-amt" value="${c}" ${isAll || active.includes(c) ? 'checked' : ''} onchange="App._updateAmtFilter()">
          <strong>${c}</strong> <span class="fp-dd-sub">${esc(this.AEMTER[c]||'?')}</span>
        </label>`).join('')}
      `;
      dd.style.display = 'block';
      this._clampDropdown(dd);
      setTimeout(() => {
        document.addEventListener('click', function handler(e) {
          if (!dd.contains(e.target) && e.target.id !== 'amtFilterBtn') {
            dd.style.display = 'none'; document.removeEventListener('click', handler);
          }
        });
      }, 10);
    }
  },
  _toggleAmtAll(checked) {
    document.querySelectorAll('.chk-amt').forEach(c => c.checked = checked);
    this._updateAmtFilter();
  },
  _updateAmtFilter() {
    const all = [...document.querySelectorAll('.chk-amt')];
    const checked = all.filter(c => c.checked).map(c => c.value);
    const allCount = all.length;
    this.filterAmt = checked.length === allCount ? [] : (checked.length === 0 ? ['-1'] : checked);
    this._updateAmtButton();
    this._updateFilterCount();
    this.renderCurrentView();
  },
  _applyAmtFilter() { this._updateAmtButton(); this._updateFilterCount(); this.renderCurrentView(); },
  _updateAmtButton() {
    const btn = document.getElementById('amtFilterBtn');
    if (!btn) return;
    const f = this.filterAmt;
    if (f.length === 0) {
      btn.textContent = '§ Alle Ämter ▾';
      btn.classList.remove('active');
    } else if (f.length === 1 && f[0] === '-1') {
      btn.textContent = '§ Kein Amt ▾';
      btn.classList.add('active');
    } else if (f.length === 1) {
      btn.textContent = '§ ' + this.amtLabel(f[0]) + ' ▾';
      btn.classList.add('active');
    } else {
      btn.textContent = '§ ' + f.length + ' Ämter ▾';
      btn.classList.add('active');
    }
  },

  // ── Zwischenprüfung filter ──
  toggleZpDropdown() {
    const dd = document.getElementById('zpFilterDropdown');
    const wasOpen = dd.style.display !== 'none';
    this._closeAllFilterDropdowns();
    if (!wasOpen) {
      const codes = this.query("SELECT DISTINCT zwischenpruefung FROM schueler WHERE aktiv=1 AND zwischenpruefung != '' ORDER BY zwischenpruefung").map(r => r.zwischenpruefung);
      const active = this.filterZp;
      const isAll = active.length === 0;
      const zpLabel = (c) => App.zpLabel(c);
      dd.innerHTML = `
        <div style="padding:4px 12px;border-bottom:1px solid var(--clr-sand)">
          <label style="font-size:12px;display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600">
            <input type="checkbox" ${isAll ? 'checked' : ''} onchange="App._toggleZpAll(this.checked)"> Alle / Keine
          </label>
        </div>
        ${codes.map(c => `<div style="padding:3px 12px">
          <label style="font-size:12px;display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" class="chk-zp" value="${esc(c)}" ${isAll || active.includes(c) ? 'checked' : ''} onchange="App._updateZpFilter()">
            ${zpLabel(c)}
          </label>
        </div>`).join('')}
      `;
      dd.style.display = 'block';
      setTimeout(() => {
        document.addEventListener('click', function handler(e) {
          if (!dd.contains(e.target) && e.target.id !== 'zpFilterBtn') {
            dd.style.display = 'none'; document.removeEventListener('click', handler);
          }
        });
      }, 10);
    }
  },
  _toggleZpAll(checked) {
    document.querySelectorAll('.chk-zp').forEach(c => c.checked = checked);
    this._updateZpFilter();
  },
  _updateZpFilter() {
    const all = [...document.querySelectorAll('.chk-zp')];
    const checked = all.filter(c => c.checked).map(c => c.value);
    const allCount = all.length;
    this.filterZp = checked.length === allCount ? [] : (checked.length === 0 ? ['---'] : checked);
    this._updateZpButton();
    this._updateFilterCount();
    this.renderCurrentView();
  },
  _applyZpFilter() { this._updateJgButton(); this._updateFilterCount(); this.renderCurrentView(); },
  _updateZpButton() { this._updateJgButton(); }, // ZP is now part of JG dropdown

  // SQL clause for Berufsgruppen filter – supports various entity types
  // bgWhere('s.fachrichtung_id')  → direct FR filter on schueler
  // bgWhere('k.fachrichtung_id')  → direct FR filter on klassen
  // bgWhere('bs.id','schule')     → schools having matching klassen
  // bgWhere('b.id','betrieb')     → betriebe having matching schueler
  // bgWhere('kt.id','termin')     → termine having matching klassen
  // Sanitize filter arrays to prevent SQL injection
  _safeIntList(arr) { return arr.map(v => parseInt(v)).filter(v => !isNaN(v) && isFinite(v)); },
  _safeStrList(arr) { return arr.map(s => String(s).replace(/[^a-zA-Z0-9äöüÄÖÜß\-_.\/]/g, '')).filter(s => s.length > 0 && s.length < 50); },
  _sqlInStr(arr) { return arr.map(s => "'" + s.replace(/'/g, "''") + "'").join(','); },

  bgWhere(col, entity) {
    if (!this.filterFachrichtungen.length) return { where: '', params: [] };
    const ids = this._safeIntList(this.filterFachrichtungen).join(',');
    if (!ids) return { where: '', params: [] };
    if (entity === 'schule') {
      return { where: ` AND ${col} IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 WHERE k2.fachrichtung_id IN (${ids}))`, params: [] };
    }
    if (entity === 'betrieb') {
      return { where: ` AND ${col} IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.fachrichtung_id IN (${ids}) AND s2.betrieb_id IS NOT NULL)`, params: [] };
    }
    if (entity === 'termin') {
      return { where: ` AND ${col} IN (SELECT DISTINCT tkk.kontrolltermin_id FROM kontrolltermin_klassen tkk JOIN klassen k2 ON tkk.klasse_id=k2.id WHERE k2.fachrichtung_id IN (${ids}))`, params: [] };
    }
    return { where: ` AND ${col} IN (${ids})`, params: [] };
  },

  // Combined global filter (JG + BG) for any entity type
  // Usage: App.gf('schueler')  → WHERE clause for s.jahrgang_id + s.fachrichtung_id
  //        App.gf('klassen')   → WHERE clause for k.jahrgang_id + k.fachrichtung_id
  //        App.gf('schulen')   → subqueries via klassen
  //        App.gf('betriebe')  → subqueries via schueler
  //        App.gf('termine')   → subqueries via kontrolltermin_klassen
  gf(entity) {
    let w = '';
    // Sanitize all filter values to prevent SQL injection
    const jg = this._safeIntList(this.filterJahrgang);
    const bg = this._safeIntList(this.filterFachrichtungen);
    const amt = this._safeStrList(this.filterAmt);
    const zp = this._safeStrList(this.filterZp);
    const jgIn = jg.join(',');
    const bgIn = bg.join(',');
    const amtIn = this._sqlInStr(amt);
    const zpIn = this._sqlInStr(zp);
    // Extra dynamic filters (schueler-level SQL)
    const ef = this._extraFilterSql();
    const extraSql = ef.sql; // Always schueler-level WHERE clauses (using alias s/s2)

    // AP- und ZP-Filter: sind BEIDE aktiv, gilt die Vereinigung (ODER) –
    // der Nutzer stellt sich Kohorten zusammen (z.B. ZP 2026 + AP Sommer 2027).
    // Ist nur einer aktiv, wirkt er allein wie bisher.
    const jgZp = (jgClause, zpClause) => {
      if (jgClause && zpClause) return ` AND (${jgClause} OR ${zpClause})`;
      if (jgClause) return ` AND ${jgClause}`;
      if (zpClause) return ` AND ${zpClause}`;
      return '';
    };

    if (entity === 'schueler' || entity === 's') {
      w += jgZp(jg.length ? `s.jahrgang_id IN (${jgIn})` : '',
                zp.length ? `s.zwischenpruefung IN (${zpIn})` : '');
      if (bg.length) w += ` AND s.fachrichtung_id IN (${bgIn})`;
      if (amt.length) w += ` AND s.zustaendiges_amt IN (${amtIn})`;
      // BAV-Status „Aktive BAV“ ist die Vorgabe (kein sichtbarer Filter) und
      // blendet beendete Verträge aus. Wer über „Inaktive Azubi“ ausdrücklich
      // inaktive (= meist beendete) Azubis sehen will, darf davon nicht still
      // ausgebremst werden – die Vorgabe setzt dann aus, ein ausdrücklich
      // gewählter Stand („Beendete BAV“) bleibt.
      if (this.filterBavStatus === 'aktiv') { if (!ef.overrideAktiv) w += ` AND (s.bav_status = '' OR s.bav_status NOT LIKE '%Ende%')`; }
      else if (this.filterBavStatus === 'ende') w += ` AND s.bav_status LIKE '%Ende%'`;
      // Extra filters apply directly (already use alias 's')
      if (extraSql) w += extraSql;
    } else if (entity === 'klassen' || entity === 'k') {
      w += jgZp(jg.length ? `k.jahrgang_id IN (${jgIn})` : '',
                zp.length ? `k.id IN (SELECT DISTINCT s2.klasse_id FROM schueler s2 WHERE s2.zwischenpruefung IN (${zpIn}) AND s2.klasse_id IS NOT NULL)` : '');
      if (bg.length) w += ` AND k.fachrichtung_id IN (${bgIn})`;
      if (amt.length) w += ` AND k.id IN (SELECT DISTINCT s2.klasse_id FROM schueler s2 WHERE s2.zustaendiges_amt IN (${amtIn}) AND s2.klasse_id IS NOT NULL)`;
      // Extra filters cascade via subquery
      if (extraSql) w += ` AND k.id IN (SELECT DISTINCT s2.klasse_id FROM schueler s2 WHERE s2.klasse_id IS NOT NULL${extraSql.replace(/\bs\./g,'s2.')})`;
    } else if (entity === 'schulen' || entity === 'bs') {
      w += jgZp(jg.length ? `bs.id IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 WHERE k2.jahrgang_id IN (${jgIn}))` : '',
                zp.length ? `bs.id IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 JOIN schueler s2 ON s2.klasse_id=k2.id WHERE s2.zwischenpruefung IN (${zpIn}))` : '');
      if (bg.length) w += ` AND bs.id IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 WHERE k2.fachrichtung_id IN (${bgIn}))`;
      if (amt.length) w += ` AND bs.id IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 JOIN schueler s2 ON s2.klasse_id=k2.id WHERE s2.zustaendiges_amt IN (${amtIn}))`;
      if (extraSql) w += ` AND bs.id IN (SELECT DISTINCT k2.berufsschule_id FROM klassen k2 JOIN schueler s2 ON s2.klasse_id=k2.id WHERE 1=1${extraSql.replace(/\bs\./g,'s2.')})`;
    } else if (entity === 'betriebe' || entity === 'b') {
      w += jgZp(jg.length ? `b.id IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.jahrgang_id IN (${jgIn}) AND s2.betrieb_id IS NOT NULL)` : '',
                zp.length ? `b.id IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.zwischenpruefung IN (${zpIn}) AND s2.betrieb_id IS NOT NULL)` : '');
      if (bg.length) w += ` AND b.id IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.fachrichtung_id IN (${bgIn}) AND s2.betrieb_id IS NOT NULL)`;
      if (amt.length) w += ` AND b.id IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.zustaendiges_amt IN (${amtIn}) AND s2.betrieb_id IS NOT NULL)`;
      if (extraSql) w += ` AND b.id IN (SELECT DISTINCT s2.betrieb_id FROM schueler s2 WHERE s2.betrieb_id IS NOT NULL${extraSql.replace(/\bs\./g,'s2.')})`;
    } else if (entity === 'termine' || entity === 'kt') {
      // Ein Termin bleibt sichtbar, wenn IRGENDEINE verknüpfte Klasse ODER
      // IRGENDEIN einzeln verknüpfter Azubi zum Filter passt. Vorher liefen
      // alle Klauseln nur über kontrolltermin_klassen – reine Einsendungs-
      // Termine (nur Einzelschüler, keine Klasse) verschwanden bei JEDEM
      // aktiven Filter komplett aus Planung und Kontrolle.
      const ueberSchueler = (bed) => `kt.id IN (SELECT DISTINCT kts.kontrolltermin_id FROM kontrolltermin_schueler kts JOIN schueler s2 ON kts.schueler_id=s2.id WHERE ${bed})`;
      const ueberKlassenSchueler = (bed) => `kt.id IN (SELECT DISTINCT tkk.kontrolltermin_id FROM kontrolltermin_klassen tkk JOIN klassen k2 ON tkk.klasse_id=k2.id JOIN schueler s2 ON s2.klasse_id=k2.id WHERE ${bed})`;
      w += jgZp(jg.length ? `(kt.jahrgang_id IN (${jgIn}) OR kt.id IN (SELECT DISTINCT tkk.kontrolltermin_id FROM kontrolltermin_klassen tkk JOIN klassen k2 ON tkk.klasse_id=k2.id WHERE k2.jahrgang_id IN (${jgIn})) OR ${ueberSchueler(`s2.jahrgang_id IN (${jgIn})`)})` : '',
                zp.length ? `(${ueberKlassenSchueler(`s2.zwischenpruefung IN (${zpIn})`)} OR ${ueberSchueler(`s2.zwischenpruefung IN (${zpIn})`)})` : '');
      if (bg.length) w += ` AND (kt.id IN (SELECT DISTINCT tkk.kontrolltermin_id FROM kontrolltermin_klassen tkk JOIN klassen k2 ON tkk.klasse_id=k2.id WHERE k2.fachrichtung_id IN (${bgIn})) OR ${ueberSchueler(`s2.fachrichtung_id IN (${bgIn})`)})`;
      if (amt.length) w += ` AND (${ueberKlassenSchueler(`s2.zustaendiges_amt IN (${amtIn})`)} OR ${ueberSchueler(`s2.zustaendiges_amt IN (${amtIn})`)})`;
      if (extraSql) w += ` AND (${ueberKlassenSchueler(`1=1${extraSql.replace(/\bs\./g,'s2.')}`)} OR ${ueberSchueler(`1=1${extraSql.replace(/\bs\./g,'s2.')}`)})`;
    }
    return w;
  },

  // Filter indicator badge for views
  // Früher stand auf jeder Seite eine zweite Zeile „Aktive Filter: …“ – der
  // Filterbalken unter der Kopfzeile ist jetzt die einzige Darstellung
  // (immer sichtbar, aktive Chips schwarz, „Filter zurücksetzen“ rechts).
  filterBadgeHtml() { return ''; },
  filterZuruecksetzen() {
    this.filterFachrichtungen = []; this.filterJahrgang = []; this.filterAmt = []; this.filterZp = []; this.filterBavStatus = 'aktiv'; this.extraFilters = [];
    this._renderExtraFilterChips();
    const bb = document.getElementById('bavFilterBtn'); if (bb) { bb.textContent = '▤ Aktive BAV ▾'; bb.classList.remove('active'); }
    this.refreshJgDropdown(); this._updateJgButton(); this._applyBgFilter(); this._applyAmtFilter();
  },

  // Font scale (persisted in localStorage, not DB)
  // Der Filterbalken ist immer sichtbar – die Umschalter bleiben als Leerfunktionen für alte Aufrufer
  toggleFilterPanel() {},
  _restoreFilterPanel() {},
  _updateFilterCount() {
    let cnt = 0;
    if (this.filterJahrgang.length || this.filterZp.length) cnt++;
    if (this.filterFachrichtungen.length) cnt++;
    if (this.filterAmt.length) cnt++;
    if (this.filterBavStatus !== 'aktiv') cnt++;
    cnt += this.extraFilters.filter(f => this._efAktiv(f)).length;
    const el = document.getElementById('filterActiveCount');
    if (el) el.textContent = cnt > 0 ? `(${cnt})` : '';
    const reset = document.getElementById('filterReset');
    if (reset) reset.style.display = cnt > 0 ? '' : 'none';
    this._filterKompaktAktualisieren();
  },

  // ── Dashboard Drill-Down (click chart → filter Azubi list) ──
  drillDown(where, label) {
    StammdatenTab._azubiFilter = { drillDown: { where, label } };
    StammdatenTab._azubiSearch = '';
    StammdatenTab._azubiPage = 0;
    this.navigate('stammdaten');
    setTimeout(() => {
      StammdatenTab.show('azubis', document.querySelector('.tab-btn'));
    }, 50);
    this.toast('' + label, 'info');
  },

  // Returns SQL clause + params for filtering by jahrgang
  // usage: const {where, params} = App.jgWhere('s.jahrgang_id');
  jgWhere(col) {
    let w = '';
    if (col.includes('s.')) w = this.gf('schueler');
    else if (col.includes('kt.')) w = this.gf('termine');
    else if (col.includes('k.')) w = this.gf('klassen');
    else if (this.filterJahrgang.length) w = ` AND ${col} IN (${this.filterJahrgang.join(',')})`;
    return { where: w, params: [] };
  },

  refreshJgDropdown() {
    const dd = document.getElementById('jgFilterDropdown');
    if (!dd || !this.db) return;
    const jgs = this.query('SELECT * FROM abschlussjahrgaenge ORDER BY jahr DESC, typ');
    const zpCodes = this.query("SELECT DISTINCT zwischenpruefung FROM schueler WHERE aktiv=1 AND zwischenpruefung != '' ORDER BY zwischenpruefung").map(r => r.zwischenpruefung);
    const activeJg = this.filterJahrgang;
    const activeZp = this.filterZp;
    const isAllJg = activeJg.length === 0;
    const isAllZp = activeZp.length === 0;
    const isAll = isAllJg && isAllZp;

    // Sort ZP: group by year desc, within year alphabetically by prefix
    const zpSorted = [...zpCodes].sort((a, b) => {
      const ya = parseInt(a.substring(1)), yb = parseInt(b.substring(1));
      if (ya !== yb) return yb - ya;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });

    // AP und ZP sind kombinierbar; bei Auswahl in beiden Sektionen gilt die
    // VEREINIGUNG (AP-Jahrgang ODER ZP-Kohorte) – so lassen sich z.B.
    // ZP 2026 + ZP 2027 + AP Sommer 2027 + AP Winter 2028 gemeinsam anzeigen.
    const beideAktiv = !isAllJg && activeJg[0] !== -1 && !isAllZp && activeZp[0] !== '---';
    const sektionLinks = (cls) => `<span class="fp-dd-links">
      <a href="#" onclick="App._jgSectionAll('${cls}',true);return false">alle</a>
      <span>·</span>
      <a href="#" onclick="App._jgSectionAll('${cls}',false);return false">keine</a>
    </span>`;

    let html = `<div class="fp-dd-kopf"><label><input type="checkbox" ${isAll ? 'checked' : ''} onchange="App._toggleJgAll()"> Alle / Keine</label></div>
    <div id="jgUnionHint" class="fp-dd-hinweis" style="display:${beideAktiv ? '' : 'none'}">AP + ZP kombiniert: zeigt Azubis aus <strong>allen</strong> gewählten Kohorten</div>`;

    // ── AP Section ──
    html += `<div class="fp-dd-titel">Abschlussprüfung (AP)${sektionLinks('chk-jg')}</div>`;
    jgs.forEach(j => {
      const label = this._prefixLabel(j.bezeichnung) || j.typ;
      const chk = isAllJg || activeJg.includes(j.id);
      html += `<label class="fp-dd-opt eingerueckt">
        <input type="checkbox" class="chk-jg" value="${j.id}" ${chk?'checked':''} onchange="App._applyJgZp()">
        <strong>${esc(j.bezeichnung)}</strong> <span class="fp-dd-sub">${label} ${j.jahr}</span>
      </label>`;
    });

    // ── ZP Section ──
    if (zpSorted.length) {
      html += `<div class="fp-dd-titel">Zwischenprüfung (ZP)${sektionLinks('chk-zp')}</div>`;
      zpSorted.forEach(code => {
        const sem = this._prefixLabel(code) || code[0];
        const yr = code.substring(1);
        const chk = isAllZp || activeZp.includes(code);
        html += `<label class="fp-dd-opt eingerueckt">
          <input type="checkbox" class="chk-zp" value="${esc(code)}" ${chk?'checked':''} onchange="App._applyJgZp()" style="accent-color:var(--clr-amber)">
          <strong>${esc(code)}</strong> <span class="fp-dd-sub">${sem} ${yr}</span>
        </label>`;
      });
    }

    dd.innerHTML = html;
    this._updateJgButton();
  },
  pollInterval: null,
  unsavedChanges: false,

  // ── Database Schema ──
  SCHEMA: `
    CREATE TABLE IF NOT EXISTS abschlussjahrgaenge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bezeichnung TEXT NOT NULL UNIQUE,
      typ TEXT NOT NULL DEFAULT '',
      jahr INTEGER NOT NULL,
      pruefungstermin TEXT DEFAULT '',
      aktiv INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS berufsschulen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ort TEXT DEFAULT '',
      ansprechpartner TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      email TEXT DEFAULT '',
      email_cc TEXT DEFAULT '',
      ansprechpartner_json TEXT DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS blockplan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      berufsschule_id INTEGER REFERENCES berufsschulen(id),
      schuljahr TEXT DEFAULT '2025/2026',
      lehrjahr INTEGER DEFAULT 1,
      kalenderwoche INTEGER NOT NULL,
      UNIQUE(berufsschule_id, schuljahr, lehrjahr, kalenderwoche)
    );
    CREATE TABLE IF NOT EXISTS fachrichtungen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL DEFAULT '',
      bezeichnung TEXT NOT NULL,
      typ TEXT DEFAULT 'Gärtner',
      UNIQUE(code)
    );
    CREATE TABLE IF NOT EXISTS klassen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      berufsschule_id INTEGER REFERENCES berufsschulen(id),
      jahrgang_id INTEGER REFERENCES abschlussjahrgaenge(id),
      lehrjahr INTEGER DEFAULT NULL,
      fachrichtung_id INTEGER REFERENCES fachrichtungen(id),
      klassenbezeichnung TEXT DEFAULT '',
      UNIQUE(berufsschule_id, jahrgang_id, fachrichtung_id)
    );
    CREATE TABLE IF NOT EXISTS kontrolltermin_klassen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE,
      klasse_id INTEGER REFERENCES klassen(id),
      UNIQUE(kontrolltermin_id, klasse_id)
    );
    CREATE TABLE IF NOT EXISTS kontrolltermin_schueler (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE,
      schueler_id INTEGER REFERENCES schueler(id),
      UNIQUE(kontrolltermin_id, schueler_id)
    );
    CREATE TABLE IF NOT EXISTS betriebe (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      betriebsnummer TEXT DEFAULT '',
      name TEXT NOT NULL,
      vorname TEXT DEFAULT '',
      zusatzbezeichnung TEXT DEFAULT '',
      firma TEXT DEFAULT '',
      ansprechpartner TEXT DEFAULT '',
      strasse TEXT DEFAULT '',
      plz TEXT DEFAULT '',
      ort TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      fax TEXT DEFAULT '',
      email TEXT DEFAULT '',
      UNIQUE(betriebsnummer)
    );
    CREATE TABLE IF NOT EXISTS schueler (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ibykus_id TEXT DEFAULT '',
      nachname TEXT NOT NULL,
      vorname TEXT NOT NULL,
      ausbildungsstaette TEXT DEFAULT '',
      fachrichtung_id INTEGER REFERENCES fachrichtungen(id),
      ausbildungsbeginn TEXT DEFAULT '',
      ausbildungsende TEXT DEFAULT '',
      betrieb_id INTEGER REFERENCES betriebe(id),
      klasse_id INTEGER REFERENCES klassen(id),
      jahrgang_id INTEGER REFERENCES abschlussjahrgaenge(id),
      aktiv INTEGER DEFAULT 1,
      status TEXT DEFAULT 'aktiv',
      ap_zugelassen INTEGER DEFAULT 0,
      ap_bestanden INTEGER DEFAULT 0,
      inaktiv_grund TEXT DEFAULT '',
      inaktiv_datum TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      email TEXT DEFAULT '',
      zustaendiges_amt TEXT DEFAULT '',
      geschlecht TEXT DEFAULT '',
      schulabschluss TEXT DEFAULT '',
      pruefungserfolg TEXT DEFAULT '',
      pruefungserfolg_wdh1 TEXT DEFAULT '',
      pruefungserfolg_wdh2 TEXT DEFAULT '',
      bav_status TEXT DEFAULT '',
      zwischenpruefung TEXT DEFAULT '',
      landesfachklasse TEXT DEFAULT '',
      regulaer_dauer_monate INTEGER DEFAULT 36,
      verkuerzung_monate INTEGER DEFAULT 0,
      vorzeitige_zulassung INTEGER DEFAULT 0,
      schulklasse TEXT DEFAULT '',
      heft_pflicht TEXT DEFAULT '',
      vollzeit_wochenstunden REAL DEFAULT 39,
      beruf_id TEXT DEFAULT '',
      geburtsdatum TEXT DEFAULT '',
      zp_termin TEXT DEFAULT '',
      ap_termin TEXT DEFAULT '',
      brutto_lohn REAL DEFAULT 0,
      import_datum TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS pruefer (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      email TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      signatur TEXT DEFAULT '',
      aktiv INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS kontrolltermine (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      betrieb_id INTEGER REFERENCES betriebe(id),
      klasse_id INTEGER DEFAULT NULL REFERENCES klassen(id),
      jahrgang_id INTEGER REFERENCES abschlussjahrgaenge(id),
      berufsschule_id INTEGER DEFAULT NULL REFERENCES berufsschulen(id),
      geplant_datum TEXT NOT NULL,
      durchgefuehrt_datum TEXT DEFAULT '',
      pruefer TEXT DEFAULT '',
      status TEXT DEFAULT 'geplant' CHECK (status IN ('geplant','durchgefuehrt','abgesagt')),
      typ TEXT DEFAULT 'schulkontrolle' CHECK (typ IN ('schulkontrolle','einsendung')),
      bemerkung TEXT DEFAULT '',
      angefragt_am TEXT DEFAULT '',
      angefragt_von TEXT DEFAULT '',
      bestaetigt_am TEXT DEFAULT '',
      nachbereitet_am TEXT DEFAULT '',
      aufteilung TEXT DEFAULT '',
      ort TEXT DEFAULT '',
      archiviert_am TEXT DEFAULT '',
      nachholung TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS termin_versand (
      kontrolltermin_id INTEGER NOT NULL,
      art TEXT NOT NULL,
      ziel TEXT NOT NULL DEFAULT '',
      typ TEXT DEFAULT '',
      weg TEXT DEFAULT '',
      stand TEXT DEFAULT '',
      am TEXT DEFAULT '',
      wer TEXT DEFAULT '',
      PRIMARY KEY (kontrolltermin_id, art, ziel)
    );
    CREATE TABLE IF NOT EXISTS kontrollergebnisse (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER REFERENCES kontrolltermine(id),
      schueler_id INTEGER REFERENCES schueler(id),
      durchsicht_nr INTEGER DEFAULT 1,
      geprueft_kws TEXT DEFAULT '{}',
      ergebnis TEXT DEFAULT '' CHECK (ergebnis IN ('','in_ordnung','nachholung_naechste_durchsicht','sachberichte_wetter_email','berichte_bis_termin_email','persoenliche_vorlage_rp','post_an_rp')),
      p_1_1_ausbildungsplan TEXT DEFAULT '' CHECK (p_1_1_ausbildungsplan IN ('','ja','nein','nicht_vorhanden')),
      p_1_1_gefuehrt TEXT DEFAULT '',
      p_1_1_unterschrift TEXT DEFAULT '',
      p_1_4_auszubildende TEXT DEFAULT '' CHECK (p_1_4_auszubildende IN ('','ja','nein','unterschrift','nicht_vorhanden')),
      p_1_5_bescheinigungen TEXT DEFAULT '' CHECK (p_1_5_bescheinigungen IN ('','ja','nein','nicht_vorhanden')),
      bescheinigungen_anzahl INTEGER DEFAULT 0,
      p_1_5_gefuehrt TEXT DEFAULT '',
      f_1_2_vertragliche_regelungen TEXT DEFAULT '' CHECK (f_1_2_vertragliche_regelungen IN ('','ja','nein','nicht_vorhanden')),
      f_1_6_ausbildungsbetrieb TEXT DEFAULT '' CHECK (f_1_6_ausbildungsbetrieb IN ('','ja','nein','skizze','nicht_vorhanden')),
      fehltage_gesamt INTEGER DEFAULT 0,
      fehltage_pauschal INTEGER DEFAULT 0,
      sachberichte_anzahl INTEGER DEFAULT 0,
      pflanzenberichte_anzahl INTEGER DEFAULT 0,
      zulassung_ap INTEGER DEFAULT 0,
      zulassung_manuell INTEGER DEFAULT 0,
      pruefer TEXT DEFAULT '',
      pruefungsausschuss INTEGER DEFAULT 0,
      anwesend INTEGER DEFAULT 1,
      bemerkung TEXT DEFAULT '',
      heft_form TEXT DEFAULT '',
      heft_notiz TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime')),
      geaendert_am TEXT DEFAULT (datetime('now','localtime')),
      geaendert_von TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS aktive_sitzung (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER,
      schueler_id INTEGER,
      pruefer TEXT DEFAULT '',
      seit TEXT DEFAULT (datetime('now','localtime')),
      UNIQUE(kontrolltermin_id, pruefer)
    );
    CREATE TABLE IF NOT EXISTS kw_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER NOT NULL REFERENCES schueler(id),
      ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
      kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
      maengel_codes TEXT DEFAULT '',
      behobene_codes TEXT DEFAULT '',
      fehltage INTEGER DEFAULT 0,
      geprueft INTEGER DEFAULT 0,
      bemerkung TEXT DEFAULT '',
      erstellt_bei INTEGER DEFAULT NULL,
      behoben_bei INTEGER DEFAULT NULL,
      UNIQUE(schueler_id, ausbildungsjahr, kalenderwoche)
    );
    CREATE TABLE IF NOT EXISTS durchsicht_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrollergebnis_id INTEGER NOT NULL REFERENCES kontrollergebnisse(id),
      schueler_id INTEGER NOT NULL REFERENCES schueler(id),
      snapshot_datum TEXT NOT NULL,
      kw_daten_json TEXT DEFAULT '{}',
      geprueft_kws_json TEXT DEFAULT '{}',
      pflichtteile_json TEXT DEFAULT '{}',
      ergebnis TEXT DEFAULT '',
      bemerkung TEXT DEFAULT '',
      pruefer TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS kw_maengel (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrollergebnis_id INTEGER REFERENCES kontrollergebnisse(id),
      ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
      kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
      maengel_codes TEXT DEFAULT '',
      fehltage INTEGER DEFAULT 0,
      UNIQUE(kontrollergebnis_id, ausbildungsjahr, kalenderwoche)
    );
    CREATE TABLE IF NOT EXISTS import_historie (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
      typ TEXT DEFAULT 'azubis',
      datei TEXT DEFAULT '',
      bearbeiter TEXT DEFAULT '',
      zeilen INTEGER DEFAULT 0,
      neu INTEGER DEFAULT 0,
      aktualisiert INTEGER DEFAULT 0,
      uebersprungen INTEGER DEFAULT 0,
      fehler INTEGER DEFAULT 0,
      datums_fehler INTEGER DEFAULT 0,
      datumsformat TEXT DEFAULT '',
      details_json TEXT DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS schueler_bemerkungen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER REFERENCES schueler(id),
      text TEXT DEFAULT '',
      erstellt_von TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS schueler_dateien (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER REFERENCES schueler(id),
      dateiname TEXT NOT NULL,
      original_name TEXT NOT NULL,
      beschreibung TEXT DEFAULT '',
      dateityp TEXT DEFAULT '',
      groesse INTEGER DEFAULT 0,
      erstellt_von TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS ausbilder (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      betrieb_id INTEGER REFERENCES betriebe(id),
      nachname TEXT DEFAULT '',
      vorname TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      email TEXT DEFAULT '',
      mobil TEXT DEFAULT '',
      funktion TEXT DEFAULT '',
      empfaenger INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS bhk_applied_ops (
      op_uid TEXT PRIMARY KEY,
      ts TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS bhk_tombstones (
      tabelle TEXT NOT NULL,
      key TEXT NOT NULL,
      geloescht_am TEXT DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (tabelle, key)
    );
    CREATE TABLE IF NOT EXISTS bhk_stamps (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bhk_papierkorb (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      art TEXT NOT NULL,
      ref_id INTEGER,
      label TEXT DEFAULT '',
      daten TEXT NOT NULL,
      geloescht_von TEXT DEFAULT '',
      geloescht_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS stammdaten_aliase (art TEXT NOT NULL, norm TEXT NOT NULL, alias TEXT NOT NULL, ziel_id INTEGER NOT NULL, erstellt_am TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY (art, norm));
    CREATE TABLE IF NOT EXISTS wiedervorlagen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrollergebnis_id INTEGER REFERENCES kontrollergebnisse(id),
      schueler_id INTEGER REFERENCES schueler(id),
      art TEXT DEFAULT '',
      frist_datum TEXT NOT NULL,
      erinnerung_datum TEXT DEFAULT '',
      status TEXT DEFAULT 'offen' CHECK (status IN ('offen','erledigt','ueberfaellig')),
      erledigt_datum TEXT DEFAULT '',
      erledigt_bemerkung TEXT DEFAULT '',
      versand_datum TEXT DEFAULT '',
      versand_art TEXT DEFAULT '',
      mahnstufe INTEGER DEFAULT 0,
      erledigt_behoben TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime')),
      geaendert_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS wiedervorlage_notizen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wiedervorlage_id INTEGER REFERENCES wiedervorlagen(id),
      notiz TEXT NOT NULL,
      erstellt_von TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS einstellungen (
      schluessel TEXT PRIMARY KEY,
      wert TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS ausbildungsphasen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER NOT NULL REFERENCES schueler(id),
      von TEXT NOT NULL,
      bis TEXT,
      typ TEXT NOT NULL CHECK (typ IN ('ausbildung','unterbrechung')),
      betrieb TEXT,
      teilzeit_prozent INTEGER DEFAULT 100,
      grund TEXT,
      pauschal_fehltage_e INTEGER DEFAULT 0,
      pauschal_fehltage_u INTEGER DEFAULT 0,
      anmerkung TEXT
    );
    CREATE TABLE IF NOT EXISTS aenderungslog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER,
      schueler_name TEXT DEFAULT '',
      feld TEXT NOT NULL,
      alter_wert TEXT DEFAULT '',
      neuer_wert TEXT DEFAULT '',
      aktion TEXT DEFAULT 'geaendert',
      bearbeiter TEXT DEFAULT '',
      zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
      ibykus_relevant INTEGER DEFAULT 1,
      exportiert INTEGER DEFAULT 0
    );
    -- ── Indizes ──
    -- Ohne diese liest jede Abfrage „WHERE schueler_id=?" die ganze Tabelle.
    -- Bei 300.000 Wochenzeilen kostete allein die Jahrgangsübersicht 10 Sekunden.
    CREATE INDEX IF NOT EXISTS idx_kw_status_schueler ON kw_status(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_kw_maengel_ke ON kw_maengel(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_ke_schueler ON kontrollergebnisse(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ke_termin ON kontrollergebnisse(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_ds_schueler ON durchsicht_snapshots(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ds_ke ON durchsicht_snapshots(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_wv_schueler ON wiedervorlagen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_wv_ke ON wiedervorlagen(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_wvn_wv ON wiedervorlage_notizen(wiedervorlage_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_jahrgang ON schueler(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_klasse ON schueler(klasse_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_betrieb ON schueler(betrieb_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_fr ON schueler(fachrichtung_id);
    CREATE INDEX IF NOT EXISTS idx_klassen_schule ON klassen(berufsschule_id);
    CREATE INDEX IF NOT EXISTS idx_klassen_jahrgang ON klassen(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_kt_jahrgang ON kontrolltermine(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_kt_schule ON kontrolltermine(berufsschule_id);
    CREATE INDEX IF NOT EXISTS idx_kts_termin ON kontrolltermin_schueler(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_kts_schueler ON kontrolltermin_schueler(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ktk_termin ON kontrolltermin_klassen(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_phasen_schueler ON ausbildungsphasen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_bem_schueler ON schueler_bemerkungen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_dateien_schueler ON schueler_dateien(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ausbilder_betrieb ON ausbilder(betrieb_id);
    CREATE INDEX IF NOT EXISTS idx_log_schueler ON aenderungslog(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_blockplan_schule ON blockplan(berufsschule_id);
  `,

  INDIZES: `
    -- ── Indizes ──
    -- Ohne diese liest jede Abfrage „WHERE schueler_id=?" die ganze Tabelle.
    -- Bei 300.000 Wochenzeilen kostete allein die Jahrgangsübersicht 10 Sekunden.
    CREATE INDEX IF NOT EXISTS idx_kw_status_schueler ON kw_status(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_kw_maengel_ke ON kw_maengel(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_ke_schueler ON kontrollergebnisse(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ke_termin ON kontrollergebnisse(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_ds_schueler ON durchsicht_snapshots(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ds_ke ON durchsicht_snapshots(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_wv_schueler ON wiedervorlagen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_wv_ke ON wiedervorlagen(kontrollergebnis_id);
    CREATE INDEX IF NOT EXISTS idx_wvn_wv ON wiedervorlage_notizen(wiedervorlage_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_jahrgang ON schueler(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_klasse ON schueler(klasse_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_betrieb ON schueler(betrieb_id);
    CREATE INDEX IF NOT EXISTS idx_schueler_fr ON schueler(fachrichtung_id);
    CREATE INDEX IF NOT EXISTS idx_klassen_schule ON klassen(berufsschule_id);
    CREATE INDEX IF NOT EXISTS idx_klassen_jahrgang ON klassen(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_kt_jahrgang ON kontrolltermine(jahrgang_id);
    CREATE INDEX IF NOT EXISTS idx_kt_schule ON kontrolltermine(berufsschule_id);
    CREATE INDEX IF NOT EXISTS idx_kts_termin ON kontrolltermin_schueler(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_kts_schueler ON kontrolltermin_schueler(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ktk_termin ON kontrolltermin_klassen(kontrolltermin_id);
    CREATE INDEX IF NOT EXISTS idx_phasen_schueler ON ausbildungsphasen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_bem_schueler ON schueler_bemerkungen(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_dateien_schueler ON schueler_dateien(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_ausbilder_betrieb ON ausbilder(betrieb_id);
    CREATE INDEX IF NOT EXISTS idx_log_schueler ON aenderungslog(schueler_id);
    CREATE INDEX IF NOT EXISTS idx_blockplan_schule ON blockplan(berufsschule_id);
  `,

  SEED_DATA: `
    INSERT OR IGNORE INTO fachrichtungen (code, bezeichnung, typ) VALUES
      -- Gärtner
      ('030','Gärtner (allgemein)','Gärtner'),
      ('031','Zierpflanzenbau','Gärtner'),('032','Gemüsebau','Gärtner'),
      ('033','Baumschule','Gärtner'),('034','Obstbau','Gärtner'),
      ('035','Staudengärtnerei','Gärtner'),('036','GaLaBau','Gärtner'),
      ('037','Friedhofsgärtnerei','Gärtner'),
      -- Gartenbaufachwerker
      ('170','Gartenbaufachwerker (allg.)','Fachwerker'),
      ('171','Zierpflanzenbau','Fachwerker'),('172','Gemüsebau','Fachwerker'),
      ('173','Baumschule','Fachwerker'),('174','Obstbau','Fachwerker'),
      ('175','Staudengärtnerei','Fachwerker'),('176','GaLaBau','Fachwerker'),
      ('177','Friedhofsgärtnerei','Fachwerker'),
      -- Landwirtschaft
      ('010','Landwirt','Landwirt'),
      ('015','Landwirtschaftsfachwerker/in','Landwirt'),
      -- Hauswirtschaft
      ('020','Hauswirtschafter','Hauswirtschaft'),
      ('021','Hauswirtschafter LW','Hauswirtschaft'),
      ('160','Hauswirtschaftshelfer','Hauswirtschaft'),
      ('161','Fachpraktiker/in Hauswirtschaft','Hauswirtschaft'),
      -- Winzer
      ('040','Winzer','Winzer'),
      -- Tierwirt
      ('050','Tierwirt (allgemein)','Tierwirt'),
      ('051','Tierwirt: Rinderhaltung','Tierwirt'),
      ('052','Tierwirt: Schweinehaltung','Tierwirt'),
      ('054','Tierwirt: Geflügelhaltung','Tierwirt'),
      ('055','Tierwirt: Schäferei','Tierwirt'),
      ('056','Tierwirt: Imkerei','Tierwirt'),
      -- Pferdewirt
      ('060','Pferdewirt (allgemein)','Pferdewirt'),
      ('061','Pferdewirt: Pferdezucht und -haltung','Pferdewirt'),
      ('062','Pferdewirt: Reiten','Pferdewirt'),
      ('063','Pferdewirt: Rennreiten','Pferdewirt'),
      ('064','Pferdewirt: Trabrennfahren','Pferdewirt'),
      ('065','Pferdewirt: Pferdehaltung und Service','Pferdewirt'),
      ('066','Pferdewirt: Pferdezucht','Pferdewirt'),
      ('067','Pferdewirt: Klassische Reitausbildung','Pferdewirt'),
      ('068','Pferdewirt: Pferderennen','Pferdewirt'),
      ('069','Pferdewirt: Spezialreitweisen','Pferdewirt'),
      -- Fischwirt
      ('070','Fischwirt (allgemein)','Fischwirt'),
      ('071','Fischwirt: Fischhaltung und Fischzucht','Fischwirt'),
      ('072','Fischwirt: Seen- und Flussfischerei','Fischwirt'),
      ('073','Fischwirt: Kleine Hochsee-/Küstenfischerei','Fischwirt'),
      ('074','Fischwirt: Aquakultur und Binnenfischerei','Fischwirt'),
      ('075','Fischwirt: Küstenfischerei/Hochseefischerei','Fischwirt'),
      -- Agrar / Forst
      ('080','Fachkraft Agrarservice','Agrar/Forst'),
      ('081','Pflanzentechnologe/in','Agrar/Forst'),
      ('091','Revierjäger/in','Agrar/Forst'),
      ('092','Forstwirt/in','Agrar/Forst'),
      -- Milchwirtschaft
      ('110','Molkereifachmann','Milchwirtschaft'),
      ('111','Milchtechnologe/in','Milchwirtschaft'),
      ('121','Milchwirtschaftl. Laborant/in','Milchwirtschaft');
    INSERT OR IGNORE INTO pruefer (name, email) VALUES ('Hannes Pix','hannes.pix@rpf.bwl.de'),('Christoph Zilz','christoph.zilz@rpf.bwl.de'),('Eva Dronia','eva.dronia@rpf.bwl.de');
    INSERT OR IGNORE INTO einstellungen (schluessel, wert) VALUES
      ('email_freisprechung','Freisprechung.GB@rpf.bwl.de'),
      ('rp_adresse_persoenlich','Regierungspräsidium Freiburg, Abteilung 3 / Referat 31 / Herr Pix, Zimmer 411 (4. OG), Bertoldstraße 43, 79098 Freiburg'),
      ('rp_adresse_post','Regierungspräsidium Freiburg, Abteilung 3 / Referat 31 / Herr Pix, Bissierstraße 7, 79114 Freiburg');
  `,

  // ── Initialize (auto-load DB from same folder) ──
  async init() {
    // Erwarteten Arbeitsordner (Ordner der Programmdatei) auf dem Startbildschirm nennen
    this._erwarteterOrdnerHinweis();
    // Lokaler Stand vorhanden? Dann „Offline weiterarbeiten" auf dem Startbildschirm anbieten
    this._offlineStartAnbieten();
    // Step 1: Try to auto-load .sqlite via fetch (only works via http/https server, not file://)
    if (location.protocol !== 'file:') {
      const dbNames = ['berichtsheftkontrolle.sqlite', 'datenbank.sqlite', 'bhk.sqlite', 'kontrolle.sqlite'];
      for (const name of dbNames) {
        try {
          const resp = await fetch(`./${name}`);
          if (resp.ok) {
            const buf = await resp.arrayBuffer();
            if (buf.byteLength > 0) {
              const SQL = await App._getSqlJs();
              this.db = new SQL.Database(new Uint8Array(buf));
              this.autoLoadedDbName = name;
              document.getElementById('dbFileName').textContent = `${name} (nur-lesen bis Ordner freigegeben)`;
              document.getElementById('autoSaveIndicator').textContent = 'Auto-Save: Ordner-Freigabe nötig';
              this.showApp();
              this.toast(`"${name}" automatisch geladen. Für Auto-Save bitte einmalig Ordner freigeben.`, 'success');
              this.tryRestoreWriteAccess();
              return;
            }
          }
        } catch(e) { /* fetch failed, try next name */ }
      }
    }

    // Step 2: Try auto-reconnect from stored directory handle (IndexedDB)
    if ('showDirectoryPicker' in window) {
      const stored = await this.restoreDirHandle();
      if (stored) {
        try {
          // First try queryPermission (no user gesture needed – checks if permission is still active)
          let perm = await stored.queryPermission({ mode: 'readwrite' });
          if (perm === 'granted') {
            this.dirHandle = stored;
            await this.ensureAppDirs();
            // Gemeinsame Datenbank des Ordners (Marker) vor der Browser-Erinnerung
            if (await this.dbImOrdnerOeffnen('Start')) return;
          } else {
            // Berechtigung nicht mehr aktiv: der EINE Hauptknopf wird zu
            // „Weiter mit ‹Ordner›“ (Chrome fragt einmal nach), ein anderer
            // Ordner ist ein Nebenweg unter „Weitere Möglichkeiten“
            this._startKnopf({ ordner: stored.name || '' });
          }
        } catch(e) { console.log('Auto-reconnect:', e.message); }
      }
    }
    // Step 3: Show connect screen (fallback)
  },

  // Try to silently get write access using stored handle
  // Try to silently get write access using stored handle
  async reconnectStored() {
    try {
      const stored = await this.restoreDirHandle();
      if (!stored) return App.toast('Kein gespeicherter Ordner gefunden', 'error');
      const perm = await stored.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        this.dirHandle = stored;
        await this.ensureAppDirs();
        if (!(await this.dbImOrdnerOeffnen('Wiederverbinden'))) App.toast('Keine Datenbank gefunden', 'warning');
      }
    } catch(e) { console.warn('Verbindung:', e); App.toast('Verbindung fehlgeschlagen', 'error'); }
  },

  async tryRestoreWriteAccess() {
    try {
      const stored = await this.restoreDirHandle();
      if (!stored) return;
      const perm = await stored.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        this.dirHandle = stored;
        await this.enableWriteAccess();
      }
    } catch(e) { /* silent fail – user will grant manually */ }
  },

  // Enable write access after folder is granted
  async enableWriteAccess() {
    if (!this.dirHandle) return;
    try {
      // Find the DB file handle
      const name = this.autoLoadedDbName || 'berichtsheftkontrolle.sqlite';
      // Get/create _bhk dirs (und Datenbanken/ – die Datei kann dort liegen)
      await this.ensureAppDirs();
      this.dbFileHandle = await this._dbDateiHandle(name);
      const file = await this.dbFileHandle.getFile();
      this.dbLastModified = file.lastModified; this._lastFileSize = file.size;
      // Store handle for next time
      await this.storeDirHandle(this.dirHandle);
      // Update UI
      document.getElementById('dbFileName').textContent = name;
      document.getElementById('autoSaveIndicator').textContent = 'Auto-Save aktiv';
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
      document.getElementById('btnGrantAccess').style.display = 'none';
      this.toast('Ordner freigegeben – Auto-Save aktiviert!', 'success');
    } catch(e) {
      console.warn('enableWriteAccess failed:', e);
    }
  },

  // Grant write access (called from UI button or on first save)
  async grantFolderAccess() {
    try {
      const startIn = await this.restoreDirHandle() || 'desktop';
      this.dirHandle = await window.showDirectoryPicker({ mode: 'readwrite', startIn });
      await this.storeDirHandle(this.dirHandle);
      await this.enableWriteAccess();
      // If we have unsaved changes, save now
      if (this.unsavedChanges) this.scheduleAutoSave();
    } catch(e) {
      if (e.name !== 'AbortError') { console.warn('Fehler:', e); this.toast('Ein Fehler ist aufgetreten', 'error'); }
    }
  },

  // ── Switch DB / Disconnect ──
  switchDB() {
    App.openModal('Datenbank wechseln', `
      <p style="font-size:13px;margin-bottom:16px">Was möchten Sie tun?</p>
      <div style="display:flex;flex-direction:column;gap:10px">
        <button class="btn btn-primary" style="padding:12px;font-size:14px;text-align:left;display:flex;align-items:center;gap:10px" onclick="App.closeModal();App.switchToNewFolder()">
          <span style="font-size:22px"></span>
          <div><strong>Anderen Arbeitsordner wählen</strong><div style="font-size:12px;font-weight:normal;color:var(--clr-sage);margin-top:2px">Ordner mit Datenbanken auswählen</div></div>
        </button>
        <button class="btn btn-secondary" style="padding:12px;font-size:14px;text-align:left;display:flex;align-items:center;gap:10px" onclick="App.closeModal();App.promptNewDb()">
          <span style="font-size:22px"></span>
          <div><strong>Neue Datenbank erstellen</strong><div style="font-size:12px;font-weight:normal;color:var(--clr-sage);margin-top:2px">Leere DB im aktuellen Ordner anlegen</div></div>
        </button>
        <button class="btn btn-secondary" style="padding:12px;font-size:14px;text-align:left;display:flex;align-items:center;gap:10px" onclick="App.closeModal();App.disconnectDB()">
          <span style="font-size:22px"></span>
          <div><strong>Verbindung trennen</strong><div style="font-size:12px;font-weight:normal;color:var(--clr-sage);margin-top:2px">Zurück zum Startbildschirm</div></div>
        </button>
        ${!this.demoMode ? '' : `<button class="btn btn-secondary" style="padding:12px;font-size:14px;text-align:left;display:flex;align-items:center;gap:10px" onclick="App.closeModal();App.disconnectDB().then(()=>App.start())">
          <span style="font-size:22px"></span>
          <div><strong>Echte Datenbank verbinden</strong><div style="font-size:12px;font-weight:normal;color:var(--clr-sage);margin-top:2px">Demo beenden und Ordner wählen</div></div>
        </button>`}
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>`);
  },

  async switchToNewFolder() {
    if (this.unsavedChanges && this.dbFileHandle) {
      try { await this.doAutoSave(); } catch(e) { console.warn('Auto-Save vor Wechsel fehlgeschlagen:', e); }
    }
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'bhk_arbeitsordner' });
      this._cleanupDB();
      this.dirHandle = dirHandle;
      await this.storeDirHandle(dirHandle);
      await this.ensureAppDirs();
      await this.dbImOrdnerOeffnen('Ordnerwechsel', { neuBeiLeer: true });
    } catch(e) {
      if (e.name !== 'AbortError') { console.warn('Fehler:', e); this.toast('Ein Fehler ist aufgetreten', 'error'); }
    }
  },

  async disconnectDB() {
    // Ungespeichertes ZUERST wegschreiben – und darauf warten (ohne await
    // räumte _cleanupDB die Verbindung weg, bevor der Save fertig war)
    if (this.unsavedChanges && this.dbFileHandle) {
      try { await this.doAutoSave(); } catch(e) { console.warn('Auto-Save vor Trennung fehlgeschlagen:', e); }
    }
    this._cleanupDB();
    // Show connect screen
    document.getElementById('appMain').style.display = 'none';
    document.getElementById('connectScreen').style.display = '';
    this._startMeldung('Verbindung getrennt.', 'ok');
    this._startKnopf({ ordner: '' });
  },
  // ── Startbildschirm: ein Hauptknopf, eine Meldung ──
  // ordner = gemerkter Arbeitsordner, dessen Berechtigung Chrome erneut
  // bestätigen lässt („Weiter mit …“); ohne Ordner „Arbeitsordner öffnen“.
  _startKnopf({ ordner = '' } = {}) {
    try {
      const btn = document.getElementById('btnConnectMain'), txt = document.getElementById('btnConnectMainText');
      const anderer = document.getElementById('btnConnectAnderer');
      if (!btn || !txt) return;
      if (ordner) {
        txt.innerHTML = `Weiter mit „${esc(ordner)}“<small>Chrome fragt einmal nach der Berechtigung</small>`;
        btn.setAttribute('onclick', 'App.reconnectStored()');
        if (anderer) anderer.style.display = '';
      } else {
        txt.textContent = 'Arbeitsordner öffnen';
        btn.setAttribute('onclick', 'App.start()');
        if (anderer) anderer.style.display = 'none';
      }
      this._erwarteterOrdnerHinweis();
    } catch(e) {}
  },
  // Kurze Meldung über dem Hauptknopf (art: ok | warn); leer = ausblenden
  _startMeldung(html, art) {
    try {
      const el = document.getElementById('connectInfo'); if (!el) return;
      el.innerHTML = html ? `<div class="connect-status ${art || 'ok'}">${html}</div>` : '';
    } catch(e) {}
  },

  _cleanupDB() {
    // Stop timers
    if (this.pollInterval) { clearInterval(this.pollInterval); this.pollInterval = null; }
    if (this.autoSaveTimer) { clearTimeout(this.autoSaveTimer); this.autoSaveTimer = null; }
    try { if (this._syncChannel) { this._syncChannel.close(); this._syncChannel = null; } } catch(e) {}
    try { KontrolleHandler.stopLiveSync(); } catch(e) {}
    // Close DB
    if (this.db) { try { this.db.close(); } catch(e) {} }
    // Reset state
    this.db = null;
    this.dbFileHandle = null;
    this.dirHandle = null;
    this.backupsDirHandle = null;
    this.bhkDirHandle = null;
    this.dbDirHandle = null;
    this.autoLoadedDbName = null;
    this.unsavedChanges = false;
    this.demoMode = false;
    this._lastFileSize = 0;
    this._tkCache = {};
    // Globale Filter VOLLSTÄNDIG zurücksetzen – Amt/ZP blieben sonst von der
    // vorigen Datenbank stehen und blendeten in der neuen alles aus
    this.filterJahrgang = [];
    this.filterZp = [];
    this.filterFachrichtungen = [];
    this.filterAmt = [];
    this.filterBavStatus = 'aktiv';
    this.extraFilters = [];
    // Sync-v3-Zustand vollständig zurücksetzen: Sonst bliebe _v3Ready=true mit
    // dem Op-Puffer und den Offsets der ALTEN Datenbank stehen – nach einem
    // DB-Wechsel würden fremde Ops in die falsche Datenbank repliziert.
    this._v3Ready = false;
    this._restoreFertigFuer = null;
    this._startFertig = null;
    this._dirtyOps = [];
    this._opsInFlight = null;
    this._logOffsets = {};
    this._ownLogUids = null;
    this._appliedForeignUids = null;
    this._colStamps = null; this._rowStamps = null; this._betroffeneAzubis = null; this._bulkPending = false;
    this._appendHaengt = null; this._appendHaengtSeit = 0; this._snapWechsel = false;
    this._snapGen = 0;
    this._logGen = 0;
    this._myLogSize = 0;
    this._maxSeenTs = 0;
    // Reset UI
    document.getElementById('dbFileName').textContent = '–';
    document.getElementById('dbLastSaved').textContent = '–';
    document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Getrennt';
    document.getElementById('autoSaveIndicator').textContent = '';
    document.getElementById('btnSwitchDB').style.display = 'none';
    document.getElementById('btnGrantAccess').style.display = 'none';
  },

  // ── Store/restore directory handle in IndexedDB ──
  async storeDirHandle(handle) {
    try {
      const dbReq = indexedDB.open('BHKontrolle', 1);
      dbReq.onupgradeneeded = () => dbReq.result.createObjectStore('handles');
      const idb = await new Promise((res, rej) => { dbReq.onsuccess = () => res(dbReq.result); dbReq.onerror = rej; });
      const tx = idb.transaction('handles', 'readwrite');
      tx.objectStore('handles').put(handle, 'dirHandle');
      await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
      idb.close();
    } catch(e) { console.warn('Could not store handle:', e); }
  },

  storeLastDb(dbName, subDir) {
    try {
      localStorage.setItem('bhk_lastDb', JSON.stringify({
        dbName: dbName, dbPath: subDir || '',
        folderName: this.dirHandle?.name || '',
        lastOpened: new Date().toISOString()
      }));
    } catch(e) {}
  },

  restoreLastDb() {
    try { const r = localStorage.getItem('bhk_lastDb'); return r ? JSON.parse(r) : null; } catch(e) { return null; }
  },

  // ── Gemeinsame Datenbank je Ordner (Leitdatenbank) ──
  // Jeder Browser merkte sich bisher nur SEINE zuletzt geöffnete Datei. Lagen
  // unter Datenbanken/ zwei .sqlite-Dateien, öffneten zwei Kollegen im selben
  // Ordner verschiedene Datenbanken – keiner sah den anderen (Feldfall: 8 vs.
  // 16 Protokolle beim Start). Jetzt steht im Ordner selbst, welche Datei die
  // gemeinsame ist: _bhk/datenbank.json { name, subDir, gesetztVon, am }.
  // Beim Öffnen des Ordners gewinnt dieser Marker vor der Browser-Erinnerung;
  // fehlt er, setzt ihn der erste Rechner (eine Datei: automatisch, mehrere:
  // nach der Auswahl). Wer eine andere Datei öffnet, wird gefragt und beim
  // Arbeiten deutlich gewarnt.
  LEIT_DATEI: 'datenbank.json',
  _leitDb: null,
  async leitDbLesen() {
    try {
      const dir = this.bhkDirHandle; if (!dir) return null;
      const h = await dir.getFileHandle(this.LEIT_DATEI, { create: false });
      const j = JSON.parse(await (await h.getFile()).text());
      return j && typeof j.name === 'string' && j.name ? { name: j.name, subDir: j.subDir || '', gesetztVon: j.gesetztVon || '', am: j.am || '' } : null;
    } catch(e) { return null; }
  },
  async leitDbSetzen(name, subDir, quelle) {
    const rec = { name, subDir: subDir || '', gesetztVon: this.currentUser || this._getClientId(), am: new Date().toISOString(), quelle: quelle || '' };
    try {
      const dir = this.bhkDirHandle; if (!dir) return false;
      const h = await dir.getFileHandle(this.LEIT_DATEI, { create: true });
      const w = await h.createWritable(); await w.write(JSON.stringify(rec)); await w.close();
      this._leitDb = rec;
      try { BhkSpur.notiere('netz', 'Gemeinsame Datenbank festgelegt', { ok: true, info: `${name} (${quelle || ''})` }); } catch(e) {}
      return true;
    } catch(e) { console.warn('[DB] Gemeinsame Datenbank konnte nicht festgelegt werden:', e && e.message); return false; }
  },
  // Ist die geöffnete Datei die gemeinsame? (null = kein Marker)
  istLeitDb() { return this._leitDb ? (this.autoLoadedDbName || '') === this._leitDb.name : null; },
  // Datenbank im verbundenen Ordner öffnen – EIN Weg für Start, Wiederverbinden,
  // Ordnerwechsel und Auto-Reconnect. Liefert true, wenn eine Datenbank geladen
  // wurde (oder die Auswahl angezeigt wird).
  async dbImOrdnerOeffnen(quelle, { neuBeiLeer = false } = {}) {
    // Unterordner der Arbeitsumgebung gewählt (Datenbanken, _bhk, backups)?
    // Abweisen, nichts merken, zurück zum Startbildschirm – sonst entsteht
    // dort ein verirrtes Datenbanken/Datenbanken samt eigenem _bhk
    if (this._ordnerUnzulaessig) {
      const n = this._ordnerUnzulaessig;
      this.toast(`„${n}“ ist ein Unterordner der Arbeitsumgebung, kein Arbeitsordner. Bitte den Hauptordner wählen – den Ordner, der „Datenbanken“ enthält.`, 'error', 20000);
      try { BhkSpur.notiere('netz', 'Unterordner als Arbeitsordner abgewiesen', { ok: false, fehler: 'Ordnerwahl', info: n }); } catch(e) {}
      try { await this.storeDirHandle(null); } catch(e) {}
      this.dirHandle = null; this.bhkDirHandle = null; this.dbDirHandle = null; this._ordnerUnzulaessig = '';
      try { this._startMeldung(`„${esc(n)}“ ist ein Unterordner. Bitte den <strong>Hauptordner</strong> wählen – den Ordner, in dem diese Datei liegt.`, 'warn'); } catch(e) {}
      this._startKnopf({ ordner: '' });
      return false;
    }
    // Liegt in dem gewählten Ordner die HTML-Datei, aus der das Programm
    // gerade läuft? Sonst ist es fast sicher der falsche Ordner (Kopie,
    // Unterordner, Nachbarordner). Ganz automatisch geht die Ordnerwahl im
    // Browser nicht (file:// darf den eigenen Ordner nicht öffnen), aber
    // prüfen können wir sie – die Datei-Kennung ist der Fingerabdruck.
    if (!(await this._ordnerPasstZurHtml(this.dirHandle))) {
      const erw = this._erwarteterOrdner();
      const gewaehlt = this.dirHandle.name || '?';
      const ok = await this.confirm(`Der gewählte Ordner „${gewaehlt}“ enthält NICHT die Programmdatei „${erw.datei}“. Erwartet wird der Ordner, in dem diese Datei liegt: „${erw.ordner}“ (${erw.pfad}).\n\nEin anderer Ordner ist eine eigene Welt mit eigener Datenbank und eigenen Protokollen – Kollegen sehen davon nichts.\n\nTrotzdem diesen Ordner verwenden?`, { titel: 'Falscher Arbeitsordner?', ok: 'Trotzdem verwenden', abbrechen: 'Ordner erneut wählen', gefaehrlich: true });
      if (!ok) {
        try { BhkSpur.notiere('netz', 'Ordner ohne Programmdatei abgewiesen', { ok: false, fehler: 'Ordnerwahl', info: `${gewaehlt} statt ${erw.ordner}` }); } catch(e) {}
        try { await this.storeDirHandle(null); } catch(e) {}
        this.dirHandle = null; this.bhkDirHandle = null; this.dbDirHandle = null;
        try { this._startMeldung(`„${esc(gewaehlt)}“ ist nicht der richtige Ordner. Bitte <strong>„${esc(erw.ordner)}“</strong> wählen – dort liegt diese Datei.`, 'warn'); } catch(e) {}
        this._startKnopf({ ordner: '' });
        return false;
      }
      try { BhkSpur.notiere('netz', 'Ordner ohne Programmdatei trotzdem verwendet', { ok: true, info: `${gewaehlt} statt ${erw.ordner}` }); } catch(e) {}
    }
    let leit = await this.leitDbLesen();
    this._leitDb = leit;
    const last = this.restoreLastDb();
    if (leit) {
      try {
        const dir = leit.subDir === 'Datenbanken' && this.dbDirHandle ? this.dbDirHandle : this.dirHandle;
        const fh = await dir.getFileHandle(leit.name, { create: false });
        await this.loadDatabaseFromHandle(fh, leit.subDir);
        if (last && last.dbName && last.dbName !== leit.name) this.toast(`Gemeinsame Datenbank „${leit.name}“ geöffnet – nicht „${last.dbName}“, die dieser Browser zuletzt hatte. Alle Kollegen arbeiten jetzt in derselben Datei.`, 'info', 12000);
        return true;
      } catch(e) {
        console.warn('[DB] Gemeinsame Datenbank nicht gefunden:', leit.name, e && e.message);
        this.toast(`Die gemeinsame Datenbank „${leit.name}“ liegt nicht mehr im Ordner – bitte auswählen`, 'warning', 10000);
        leit = null; this._leitDb = null; // ungültiger Marker zählt wie keiner
      }
    }
    const dbFiles = await this.scanForDatabases();
    if (dbFiles.length === 1) {
      await this.loadDatabaseFromHandle(dbFiles[0].handle, dbFiles[0].subDir);
      if (!leit) await this.leitDbSetzen(dbFiles[0].name, dbFiles[0].subDir, quelle + ' (einzige Datei)');
      return true;
    }
    if (dbFiles.length === 0) { if (neuBeiLeer) this.promptNewDb(); return false; }
    // Mehrere Dateien und kein (gültiger) Marker: EINMAL auswählen – die Wahl
    // wird zur gemeinsamen Datenbank für alle. Die Browser-Erinnerung reicht
    // hier absichtlich nicht mehr, sie hat den Feldfall verursacht.
    this.showDbSelection(dbFiles);
    return true;
  },
  // Klick in der Auswahl: gemeinsame Datenbank öffnen, sonst nachfragen
  async dbAuswahlOeffnen(i) {
    const f = this._dbChoices && this._dbChoices[i]; if (!f) return;
    const leit = this._leitDb;
    if (leit && f.name !== leit.name) {
      const ok = await this.confirm(`„${f.name}“ ist NICHT die gemeinsame Datenbank dieses Ordners – das ist „${leit.name}“, mit der alle Kollegen arbeiten. Änderungen in „${f.name}“ sieht sonst niemand.\n\nTrotzdem öffnen?`, { titel: 'Andere Datenbank', ok: 'Trotzdem öffnen', abbrechen: 'Abbrechen', gefaehrlich: true });
      if (!ok) return;
    }
    this.closeModal();
    await this.loadDatabaseFromHandle(f.handle, f.subDir);
    if (!leit) { await this.leitDbSetzen(f.name, f.subDir, 'Auswahl'); this.toast(`„${f.name}“ ist jetzt die gemeinsame Datenbank dieses Ordners – alle Kollegen öffnen sie ab sofort automatisch.`, 'success', 10000); }
  },
  // Diese (geöffnete) Datenbank zur gemeinsamen machen
  async dieseAlsLeitDb() {
    if (!this.autoLoadedDbName || !this.dbFileHandle) return this.toast('Keine Datenbankdatei verbunden', 'warning');
    const alt = this._leitDb;
    const ok = await this.confirm(`„${this.autoLoadedDbName}“ als gemeinsame Datenbank dieses Ordners festlegen?${alt && alt.name !== this.autoLoadedDbName ? ` Bisher war es „${alt.name}“ – Kollegen, die dort noch arbeiten, wechseln beim nächsten Start hierher.` : ''}`, { titel: 'Gemeinsame Datenbank', ok: 'Festlegen' });
    if (!ok) return;
    if (await this.leitDbSetzen(this.autoLoadedDbName, this._dbSubDir || '', 'Wartung')) { this.toast('Gemeinsame Datenbank festgelegt', 'success'); try { this.renderCurrentView(); } catch(e) {} }
    else this.toast('Konnte nicht festgelegt werden (Schreibfehler im Ordner)', 'error');
  },
  // Zur gemeinsamen Datenbank wechseln (Neustart, der Marker gewinnt)
  async zurLeitDb() {
    if (!this._leitDb) return;
    try { await this.sofortSpeichern('Wechsel zur gemeinsamen Datenbank'); } catch(e) {}
    this.storeLastDb(this._leitDb.name, this._leitDb.subDir);
    location.reload();
  },
  // Nach dem Laden: Abweichung von der gemeinsamen Datenbank deutlich machen
  _leitPruefen() {
    if (this.istLeitDb() !== false) return;
    const el = typeof document !== 'undefined' && document.getElementById('dbFileName');
    if (el && !/nicht die gemeinsame/.test(el.textContent)) el.textContent += ' ⚠ nicht die gemeinsame Datenbank';
    this.toast(`Achtung: Geöffnet ist „${this.autoLoadedDbName}“, die gemeinsame Datenbank dieses Ordners ist aber „${this._leitDb.name}“. Kollegen sehen Änderungen hier nicht. Wechsel unter Wartung → Verbindung.`, 'warning', 15000);
    try { BhkSpur.notiere('netz', 'Nicht die gemeinsame Datenbank', { ok: false, fehler: 'andere Datenbank', info: `${this.autoLoadedDbName} statt ${this._leitDb.name}` }); } catch(e) {}
  },

  // Ordnernamen, die nie der Arbeitsordner sein dürfen: Unterordner der
  // Arbeitsumgebung. Wählt jemand versehentlich „Datenbanken“ selbst, legte
  // die App dort ein leeres Datenbanken/Datenbanken und ein eigenes _bhk an –
  // derselbe Datenbestand, aber getrennte Protokolle (Feldfall).
  UNTERORDNER_NAMEN: ['Datenbanken', '_bhk', 'backups'],
  _ordnerUnzulaessig: '',
  // Wo liegt die Programmdatei? (nur bei file://; sonst unbekannt)
  // pfad = lesbarer Ordnerpfad, ordner = letzter Ordnername, datei = HTML-Name
  _erwarteterOrdner() {
    try {
      if (typeof location === 'undefined' || location.protocol !== 'file:') return { datei: '', ordner: '', pfad: '' };
      let p = decodeURIComponent(location.pathname || '');
      p = p.replace(/^\/([A-Za-z]:)/, '$1');           // /P:/… → P:/…
      const teile = p.split('/').filter(Boolean);
      const datei = teile.pop() || '';
      const ordner = teile[teile.length - 1] || '';
      const pfad = (p.match(/^[A-Za-z]:/) ? teile.join('\\') : '/' + teile.join('/'));
      return { datei, ordner, pfad };
    } catch(e) { return { datei: '', ordner: '', pfad: '' }; }
  },
  // Enthält der Ordner die Programmdatei? Ohne file:// (Server, Tests): ja.
  async _ordnerPasstZurHtml(dir) {
    const erw = this._erwarteterOrdner();
    if (!erw.datei || !dir || !dir.getFileHandle) return true;
    try { await dir.getFileHandle(erw.datei, { create: false }); return true; } catch(e) { return false; }
  },
  // Startbildschirm: erwarteten Ordner anzeigen
  _erwarteterOrdnerHinweis() {
    try {
      const el = document.getElementById('connectOrdnerHinweis'); if (!el) return;
      const erw = this._erwarteterOrdner();
      if (!erw.ordner) { el.style.display = 'none'; return; }
      el.style.display = '';
      // Eine Zeile, kein Pfad: Der Name reicht zum Wiedererkennen im
      // Ordnerdialog (Chrome öffnet ihn beim zuletzt gewählten Ort); der
      // volle Pfad steht als Tooltip und unter Wartung → Verbindung.
      el.innerHTML = `Der Arbeitsordner ist <strong title="${esc(erw.pfad)}">„${esc(erw.ordner)}“</strong> – der Ordner, in dem diese Datei liegt.`;
    } catch(e) {}
  },
  _ordnerZulaessig(handle) {
    const n = (handle && handle.name) || '';
    return !this.UNTERORDNER_NAMEN.some(u => u.toLowerCase() === n.toLowerCase());
  },
  async ensureAppDirs() {
    if (!this.dirHandle) return;
    if (!this._ordnerZulaessig(this.dirHandle)) {
      // NICHTS anlegen – sonst entsteht genau der verirrte Unterordner
      this._ordnerUnzulaessig = this.dirHandle.name || '';
      this.bhkDirHandle = null; this.backupsDirHandle = null; this.dbDirHandle = null;
      console.warn('[DB] Unzulässiger Arbeitsordner gewählt:', this._ordnerUnzulaessig);
      return;
    }
    this._ordnerUnzulaessig = '';
    try { this.bhkDirHandle = await this.dirHandle.getDirectoryHandle('_bhk', { create: true });
      this.backupsDirHandle = await this.bhkDirHandle.getDirectoryHandle('backups', { create: true });
      this._bhkFehlt = '';
    } catch(e) {
      // Nicht still zurückfallen: ohne _bhk schreibt dieser Rechner seine
      // Protokolle in den Hauptordner, die Kollegen lesen dort nicht – beide
      // Seiten sehen einander nicht und melden „keine Änderungen“.
      this._bhkFehlt = (e && e.message) || String(e);
      console.warn('_bhk/ dir failed:', e);
      try { BhkSpur.notiere('netz', 'Ordner _bhk nicht zugänglich', { ok: false, fehler: this._bhkFehlt, art: BhkSpur.fehlerArt ? BhkSpur.fehlerArt(e) : '' }); } catch(_) {}
      this.toast(`Achtung: Der Unterordner „_bhk“ konnte nicht geöffnet oder angelegt werden (${this._bhkFehlt}). Änderungen werden dann NICHT mit den Kollegen geteilt. Bitte Ordnerrechte prüfen und neu verbinden.`, 'error', 20000);
    }
    // Datenbanken/ NICHT auf Vorrat anlegen (nur öffnen, wenn vorhanden) –
    // angelegt wird der Ordner erst, wenn dort wirklich eine Datenbank entsteht
    try { this.dbDirHandle = await this.dirHandle.getDirectoryHandle('Datenbanken', { create: false });
    } catch(e) { this.dbDirHandle = null; }
  },
  // Datenbanken/ bei Bedarf anlegen (neue Datenbank)
  async _datenbankenOrdnerAnlegen() {
    if (this.dbDirHandle) return this.dbDirHandle;
    if (!this.dirHandle || !this._ordnerZulaessig(this.dirHandle)) return null;
    try { this.dbDirHandle = await this.dirHandle.getDirectoryHandle('Datenbanken', { create: true }); } catch(e) { this.dbDirHandle = null; }
    return this.dbDirHandle;
  },

  async scanForDatabases() {
    const found = [];
    if (this.dbDirHandle) {
      try { for await (const entry of this.dbDirHandle.values()) {
        if (entry.kind === 'file' && (entry.name.endsWith('.sqlite') || entry.name.endsWith('.db')))
          found.push({ handle: entry, name: entry.name, subDir: 'Datenbanken' });
      }} catch(e) {}
    }
    try { for await (const entry of this.dirHandle.values()) {
      if (entry.kind === 'file' && (entry.name.endsWith('.sqlite') || entry.name.endsWith('.db')))
        if (!found.some(f => f.name === entry.name))
          found.push({ handle: entry, name: entry.name, subDir: '' });
    }} catch(e) {}
    return found;
  },

  async restoreDirHandle() {
    try {
      const dbReq = indexedDB.open('BHKontrolle', 1);
      dbReq.onupgradeneeded = () => dbReq.result.createObjectStore('handles');
      const idb = await new Promise((res, rej) => { dbReq.onsuccess = () => res(dbReq.result); dbReq.onerror = rej; });
      const tx = idb.transaction('handles', 'readonly');
      const handle = await new Promise((res, rej) => {
        const req = tx.objectStore('handles').get('dirHandle');
        req.onsuccess = () => res(req.result);
        req.onerror = rej;
      });
      idb.close();
      return handle || null;
    } catch(e) { return null; }
  },

  // ── Demo Mode ──
  async startDemo() {
    try {
      const SQL = await App._getSqlJs();
      this.db = new SQL.Database();
      this.db.run(this.SCHEMA);
      this.db.run(this.SEED_DATA);
      this._generateDemoData();
      this.demoMode = true;
      document.getElementById('dbFileName').textContent = 'Demo-Modus (In-Memory)';
      document.getElementById('dbLastSaved').textContent = '';
      document.getElementById('autoSaveIndicator').textContent = 'Demo – kein Speichern';
      this.showApp();
      this.toast('Demo-Modus gestartet – Daten werden nicht gespeichert', 'warning');
    } catch(e) {
      console.warn('Demo-Fehler:', e); this.toast('Demo konnte nicht geladen werden', 'error');
      console.error(e);
    }
  },

  _generateDemoData() {
    const db = this.db;
    const r = (arr) => arr[Math.floor(Math.random()*arr.length)];
    const ri = (min,max) => Math.floor(Math.random()*(max-min+1))+min;

    // ── Jahrgänge ──
    db.run("INSERT INTO abschlussjahrgaenge (bezeichnung,typ,jahr,pruefungstermin,aktiv) VALUES ('S2026','Sommer',2026,'2026-06-10',0)");
    db.run("INSERT INTO abschlussjahrgaenge (bezeichnung,typ,jahr,pruefungstermin,aktiv) VALUES ('S2027','Sommer',2027,'2027-06-15',1)");
    db.run("INSERT INTO abschlussjahrgaenge (bezeichnung,typ,jahr,pruefungstermin) VALUES ('W2027','Winter',2027,'2027-01-20')");
    db.run("INSERT INTO abschlussjahrgaenge (bezeichnung,typ,jahr,pruefungstermin) VALUES ('S2028','Sommer',2028,'2028-06-15')");

    // ── Berufsschulen ──
    const schulen = [
      ['Edith-Stein-Schule','Freiburg','Fr. Schneider','schneider@ess-freiburg.de'],
      ['Albert-Schweitzer-Schule','Villingen-Schwenningen','Fr. Klein','klein@ass-vs.de'],
      ['CJD Offenburg','Offenburg','Hr. Weber','weber@cjd-offenburg.de'],
      ['Berufsschule Radolfzell','Radolfzell','Hr. Meier','meier@bs-radolfzell.de'],
      ['Justus-von-Liebig-Schule','Waldshut','Fr. Huber','huber@jvl-wt.de'],
    ];
    schulen.forEach(s => db.run("INSERT INTO berufsschulen (name,ort,ansprechpartner,email) VALUES (?,?,?,?)", s));

    // ── Betriebe (30 Stück, realistisch) ──
    const betriebe = [
      ['Gartenbau Schmidt GmbH','Freiburg','Hr. Schmidt','schmidt@gartenbau-schmidt.de','0761-12345'],
      ['Landschaftspflege Huber','Emmendingen','Hr. Huber','huber@lp-huber.de','07641-98765'],
      ['Grünplan AG','Freiburg','Fr. Grün','info@gruenplan.de','0761-55544'],
      ['Naturstein & Garten OHG','Breisach','Hr. Stein','stein@naturgarten.de','07667-1234'],
      ['Parkpflege Freiburg GmbH','Freiburg','Fr. Park','park@parkpflege-fr.de','0761-77788'],
      ['Gärtnerei Sonnenschein','Offenburg','Hr. Sonne','info@gaertnerei-sonnenschein.de','0781-4455'],
      ['Rosenhof Müller','Lahr','Hr. Müller','mueller@rosenhof.de','07821-6677'],
      ['Blumen Breisgau','March','Fr. Blume','blume@blumen-breisgau.de','07665-1122'],
      ['Baumschule Schwarzwald','Kirchzarten','Hr. Baum','baum@baumschule-sw.de','07661-3344'],
      ['Friedhofsgärtnerei Weber','Villingen','Hr. Weber','weber@fg-villingen.de','07721-5566'],
      ['Garten & Landschaft Süd','Lörrach','Hr. Süd','sued@gala-loerrach.de','07621-7788'],
      ['Staudengärtnerei Wolf','Waldkirch','Fr. Wolf','wolf@staudengaertnerei.de','07681-9900'],
      ['Gemüsebau Münstertal','Münstertal','Hr. Gemüse','info@gemuese-muenstertal.de','07636-1122'],
      ['Obstbau Kaiserstuhl','Ihringen','Hr. Obst','obst@kaiserstuhl.de','07668-3344'],
      ['GaLaBau Fischer','Titisee-Neustadt','Hr. Fischer','fischer@galabau-tn.de','07651-5566'],
      ['Grünwerk Ortenau','Kehl','Fr. Grünwerk','info@gruenwerk-kehl.de','07851-7788'],
      ['Pflanzenhof Dreisam','Buchenbach','Hr. Dreisam','dreisam@pflanzenhof.de','07661-9900'],
      ['Gartencenter Markgräflerland','Müllheim','Fr. Mark','mark@gc-muellheim.de','07631-1234'],
      ['Landschaftsbau Kinzigtal','Haslach','Hr. Kinzig','kinzig@lb-haslach.de','07832-5678'],
      ['Floristik Breisgau','Freiburg','Fr. Flora','flora@floristik-breisgau.de','0761-8899'],
      ['Garten Erlebnis GmbH','Waldshut-Tiengen','Hr. Erlebnis','info@garten-erlebnis.de','07751-2233'],
      ['Hegau Gartenbau','Singen','Fr. Hegau','hegau@hegau-gartenbau.de','07731-4455'],
      ['Bodensee Grün','Überlingen','Hr. Bodensee','info@bodensee-gruen.de','07551-6677'],
      ['Wiesental Gärten','Schopfheim','Hr. Wiese','wiese@wiesental-gaerten.de','07622-8899'],
      ['Schwarzwald Garten','St. Georgen','Fr. Schwarz','schwarz@sw-garten.de','07724-1100'],
    ];
    betriebe.forEach((b, i) => db.run("INSERT INTO betriebe (betriebsnummer,name,ort,ansprechpartner,email,telefon) VALUES (?,?,?,?,?,?)", ['DEMO-'+String(i+1).padStart(3,'0'), ...b]));

    // ── FR distribution: ~72% GaLaBau, 8% FW (GaLa+Zierpfl+Friedh), 20% sonstige Gärtner ──
    // ── FR IDs: 1=Gärtner(allg) 2=Zierpfl 3=Gemüse 4=Baumsch 5=Obstbau 6=Stauden 7=GaLaBau 8=Friedhof
    //            9=FW(allg) 10=FW Zierpfl ... 15=FW GaLaBau 16=FW Friedhof
    // ~72% GaLaBau, ~9% FW gesamt, ~19% sonstige Gärtner ──
    const frDist = [[7,72],[2,8],[4,4],[8,3],[3,2],[5,1],[6,1],[15,5],[10,2],[16,2]]; // [frId, percent]
    const amtDist = [['93',55],['23',15],['19',8],['92',5],['15',5],['01',4],['09',3],['16',3],['24',2]]; // realistic
    const nachnamen = ['Müller','Schmidt','Schneider','Fischer','Weber','Meyer','Wagner','Becker','Schulz','Hoffmann','Schäfer','Koch','Bauer','Richter','Klein','Wolf','Schröder','Neumann','Schwarz','Zimmermann','Braun','Krüger','Hofmann','Hartmann','Lange','Schmitt','Werner','Schmitz','Krause','Meier','Lehmann','Schmid','Schulze','Maier','Köhler','Herrmann','König','Walter','Peters','Möller','Keller','Jung','Hahn','Vogel','Friedrich','Günther','Frank','Berger','Winkler','Roth','Beck','Lorenz','Baumann','Franke','Albrecht','Schuster','Simon','Ludwig','Böhm','Winter','Kraus','Martin','Schubert','Jäger','Groß','Sommer','Haas','Graf','Heinrich','Brandt','Seidel','Kuhn','Pohl','Horn','Thomas','Busch','Engel','Vogt','Ott','Stein','Hansen','Ziegler','Dietrich','Bruns','Moser','Beyer','Böhme','Otto','Pfeiffer','Karl','Fuchs','Wendt','Scholz','Frey'];
    const vornamenM = ['Tim','Max','Lukas','Felix','Jonas','David','Jan','Paul','Leon','Nico','Kevin','Marcel','Tom','Philip','Alexander','Florian','Tobias','Julian','Stefan','Christian','Michael','Daniel','Andreas','Markus','Sebastian','Benjamin','Dennis','Dominik','Marco','Patrick','Oliver','Fabian','Martin','Simon','Luca','Noah','Elias','Finn','Moritz','Niklas','Robin','Erik'];
    const vornamenW = ['Anna','Lena','Sophie','Emma','Mia','Julia','Laura','Lisa','Sarah','Lea','Marie','Hannah','Johanna','Katharina','Christina','Jennifer','Sandra','Nicole','Melanie','Stefanie','Sabrina','Vanessa','Jessica','Nadine','Franziska','Lara','Nele','Amelie','Jana','Alina','Nina','Isabel','Pia','Carolin','Elena','Miriam'];

    function pickWeighted(dist) {
      const total = dist.reduce((s,[,w]) => s+w, 0);
      let roll = Math.random() * total;
      for (const [val,w] of dist) { roll -= w; if (roll <= 0) return val; }
      return dist[0][0];
    }

    // JG sizes: S2026=170(abgeschl.), S2027=185(aktiv Sommer), W2027=95(Winter), S2028=155(nächster Sommer)
    const jgConfig = [{id:3,count:170,startY:2023},{id:1,count:185,startY:2024},{id:2,count:95,startY:2024},{id:4,count:155,startY:2025}];

    // Create klassen (per school × FR × JG)
    const klassenMap = {}; // key: bsId_frId_jgId → klasseId
    let klasseId = 0;
    for (const jg of jgConfig) {
      for (let bsIdx = 1; bsIdx <= schulen.length; bsIdx++) {
        for (const [frId] of frDist.slice(0,6)) { // Top 6 FRs get klassen
          klasseId++;
          const frName = this.scalar('SELECT bezeichnung FROM fachrichtungen WHERE id=?', [frId]) || 'FR'+frId;
          const jgName = this.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [jg.id]) || 'JG'+jg.id;
          const kurz = frName.length > 8 ? frName.substring(0,8)+'.' : frName;
          db.run("INSERT INTO klassen (berufsschule_id,jahrgang_id,fachrichtung_id,klassenbezeichnung) VALUES (?,?,?,?)",
            [bsIdx, jg.id, frId, kurz + ' ' + jgName]);
          klassenMap[bsIdx+'_'+frId+'_'+jg.id] = klasseId;
        }
      }
    }

    // ── Generate students ──
    let sid = 0;
    const allStudents = [];
    for (const jg of jgConfig) {
      for (let i = 0; i < jg.count; i++) {
        sid++;
        const geschl = Math.random() < 0.68 ? 'm' : 'w';
        const vn = geschl === 'm' ? r(vornamenM) : r(vornamenW);
        const nn = r(nachnamen);
        const frId = pickWeighted(frDist);
        const amt = pickWeighted(amtDist);
        const betriebIdx = ri(1, betriebe.length);
        const bsIdx = ri(1, schulen.length);
        const key = bsIdx+'_'+frId+'_'+jg.id;
        const klId = klassenMap[key] || Object.values(klassenMap)[ri(0,Object.values(klassenMap).length-1)];
        const startM = ri(8,10); // Aug-Oct
        const avBeg = jg.startY + '-' + String(startM).padStart(2,'0') + '-01';
        const dur = Math.random() < 0.08 ? 2 : 3; // 8% Verkürzer
        const endY = jg.startY + dur;
        const avEnd = endY + '-08-31';
        // Zwischenprüfung: ~1.5 Jahre nach Beginn → Herbst oder Frühjahr
        const zpY = jg.startY + 1 + (startM <= 9 ? 0 : 1);
        const zpSemester = Math.random() < 0.5 ? 'H' : 'F';
        const zp = zpSemester + (zpSemester === 'H' ? zpY : zpY + 1);
        // Schulabschluss (1-5, gewichtet: 40% HS, 35% RS, 15% ohne, 8% Abi, 2% Ausland)
        const sa = pickWeighted([['2',40],['3',35],['1',15],['4',8],['5',2]]);
        // Prüfungserfolg (nur für abgeschlossene JG S2026)
        const pe = jg.id === 3 ? (Math.random() < 0.85 ? 'bestanden' : 'nicht_bestanden') : '';
        const peW1 = pe === 'nicht_bestanden' && Math.random() < 0.6 ? 'bestanden' : '';
        // BAV-Status
        const bavSt = jg.id === 3 ? (Math.random() < 0.9 ? 'ENDE' : 'BESTAET') : 'BESTAET';
        // IBYKUS-ID
        const ibykId = 'DEMO-' + String(sid).padStart(5,'0');
        db.run("INSERT INTO schueler (nachname,vorname,ausbildungsstaette,fachrichtung_id,klasse_id,jahrgang_id,betrieb_id,geschlecht,zustaendiges_amt,ausbildungsbeginn,ausbildungsende,aktiv,zwischenpruefung,schulabschluss,pruefungserfolg,pruefungserfolg_wdh1,bav_status,ibykus_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?)",
          [nn, vn, betriebe[betriebIdx-1][0], frId, klId, jg.id, betriebIdx, geschl, amt, avBeg, avEnd, zp, sa, pe, peW1, bavSt, ibykId]);
        allStudents.push({id:sid, jgId:jg.id});
      }
    }

    // ── Kontrolltermine: past (durchgeführt) + future (geplant) ──
    const pruefer = ['Hannes Pix','Christoph Zilz','Eva Dronia'];
    let tid = 0;

    // Past termine (Oct 2025 – Feb 2026)
    const pastDates = ['2025-10-15','2025-11-12','2025-11-26','2025-12-10','2026-01-14','2026-01-28','2026-02-11','2026-02-25'];
    pastDates.forEach(datum => {
      tid++;
      const bsIdx = ri(1, schulen.length);
      const prf = r(pruefer) + (Math.random() < 0.4 ? ', ' + r(pruefer) : '');
      db.run("INSERT INTO kontrolltermine (klasse_id,jahrgang_id,geplant_datum,pruefer,status) VALUES (?,?,?,?,'durchgefuehrt')",
        [ri(1,klasseId), ri(1,4), datum, prf]);
      // Link 1-2 klassen
      db.run("INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (?,?)", [tid, ri(1,klasseId)]);
      if (Math.random() < 0.3) db.run("INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (?,?)", [tid, ri(1,klasseId)]);
    });

    // Future termine (Apr 2026 – Jul 2026)
    const futureDates = ['2026-04-08','2026-04-22','2026-05-06','2026-05-20','2026-06-03','2026-06-17','2026-07-01'];
    futureDates.forEach(datum => {
      tid++;
      const bsIdx = ri(1, schulen.length);
      const prf = r(pruefer);
      db.run("INSERT INTO kontrolltermine (klasse_id,jahrgang_id,geplant_datum,pruefer,status) VALUES (?,?,?,?,'geplant')",
        [ri(1,klasseId), ri(1,4), datum, prf]);
      db.run("INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (?,?)", [tid, ri(1,klasseId)]);
      if (Math.random() < 0.5) db.run("INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (?,?)", [tid, ri(1,klasseId)]);
    });

    // ── Kontrollergebnisse for past termine ──
    const ergebnisse = ['in_ordnung','in_ordnung','in_ordnung','in_ordnung','nachholung_naechste_durchsicht','sachberichte_wetter_email','berichte_bis_termin_email','persoenliche_vorlage_rp'];
    const maengelSets = ['A,D','B,E','F','D','C,D','A,F','E,G','B','F,H','A,E,F','D,C','G,H'];
    let keId = 0;
    for (let t = 1; t <= pastDates.length; t++) {
      const studentsForTermin = allStudents.filter(() => Math.random() < 0.06).slice(0,ri(15,35));
      studentsForTermin.forEach(s => {
        keId++;
        const erg = r(ergebnisse);
        const ft = ri(0,12);
        db.run("INSERT INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis,p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,fehltage_gesamt) VALUES (?,?,?,'ja','ja',?,?)",
          [t, s.id, erg, Math.random()<0.85?'ja':'nein', ft]);
        // kw_status for beanstandungen
        if (erg !== 'in_ordnung') {
          const codes = r(maengelSets);
          const kw = ri(35,52);
          db.run("INSERT OR IGNORE INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,geprueft,erstellt_bei) VALUES (?,?,?,?,1,?)",
            [s.id, ri(1,2), kw, codes, keId]);
          db.run("INSERT OR IGNORE INTO kw_maengel (kontrollergebnis_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage) VALUES (?,?,?,?,?)",
            [keId, ri(1,2), kw, codes, ri(0,3)]);
        }
      });
    }

    // ── Wiedervorlagen from beanstandungen ──
    const wvArten = ['nachholung_naechste_durchsicht','sachberichte_wetter_email','berichte_bis_termin_email','persoenliche_vorlage_rp'];
    const beanst = this.query("SELECT ke.id, ke.schueler_id, ke.ergebnis FROM kontrollergebnisse ke WHERE ke.ergebnis != 'in_ordnung' AND ke.ergebnis != ''");
    let wvId = 0;
    beanst.forEach(ke => {
      if (Math.random() < 0.7) { // 70% der Beanstandungen bekommen WV
        wvId++;
        const daysOut = ri(14,90);
        const frist = new Date(Date.now() + daysOut * 86400000 * (Math.random() < 0.4 ? -1 : 1));
        const fristStr = dateStr(frist);
        // Realistische Statusverteilung: 35% erledigt, 65% offen (auto→überfällig bei View)
        const isErledigt = Math.random() < 0.35;
        const status = isErledigt ? 'erledigt' : 'offen';
        const erledigtDatum = isErledigt ? dateStr(new Date(frist.getTime() - ri(1,30)*86400000)) : null;
        db.run("INSERT INTO wiedervorlagen (kontrollergebnis_id,schueler_id,art,frist_datum,status,erledigt_datum) VALUES (?,?,?,?,?,?)",
          [ke.id, ke.schueler_id, ke.ergebnis, fristStr, status, erledigtDatum]);
        if (Math.random() < 0.3) {
          db.run("INSERT INTO wiedervorlage_notizen (wiedervorlage_id,notiz,erstellt_von) VALUES (?,?,?)",
            [wvId, r(['Telefonisch erinnert','E-Mail an Betrieb gesendet','Azubi hat Nachreichung zugesagt','Rückmeldung ausstehend','2. Mahnung versendet','Betrieb bestätigt Nachbesserung','Termin zur Nachkontrolle vereinbart']), r(pruefer)]);
        }
      }
    });
  },

  // ══════════════════════════════════════════
  //  FOLDER-BASED DATABASE (Auto-Save + History)
  // ══════════════════════════════════════════
  dirHandle: null,       // Directory handle (user-selected folder)
  dbFileHandle: null,    // Current .sqlite file handle
  backupsDirHandle: null,// _bhk/backups/ sub-directory handle
  bhkDirHandle: null,    // _bhk/ internal app data directory
  dbDirHandle: null,     // Datenbanken/ subdirectory handle
  dbLastModified: null,
  _lastFileSize: 0,
  autoSaveTimer: null,
  autoSaveDelay: 1500,   // 1.5 seconds debounce (minimum)
  saveCount: 0,
  lastBackupTime: 0,
  backupIntervalMs: 5 * 60 * 1000, // Backup every 5 minutes max
  _lastSaveDurationMs: 0,
  _networkQuality: 'good', // 'good' | 'slow' | 'very-slow'
  _pollIntervalMs: 3000,
  // ── Feldmodus (mobil / VPN) und Lag-Budget ──
  // Grundsatz: keine Bedienaktion wartet je auf das Netzlaufwerk. Abgleich und
  // Speichern laufen im Hintergrund und werden gedrosselt, sobald sie langsam
  // werden. Der Feldmodus erzwingt die gedrosselten Werte von Hand.
  LOG_ROTATE_BYTES: 64 * 1024, // eigenes Protokoll ab 64 KB auf neue Generation drehen (Chrome kopiert beim Anhängen die ganze Datei – kleine Dateien, kleine Kopien)
  _lastPollMs: 0,
  // ── Netzabriss (Netzlaufwerk plötzlich nicht erreichbar, z.B. VPN weg) ──
  // Erkennen, alles Netz-Schreibende pausieren, nur noch alle 30 s eine
  // leichte Probe; Änderungen bleiben im lokalen Puffer. Vorher liefen
  // Abgleich, Positionsdateien, Backups und Anhängen im 3-Sekunden-Takt gegen
  // die tote Freigabe und füllten die Konsole.
  _netzWeg: false,
  _netzWegSeit: 0,
  _verbFehler: 0,
  _istVerbindungsFehler(e) {
    if (!e) return false;
    const n = e.name || '', m = String(e.message || '');
    if (n === 'NotFoundError' || n === 'NotAllowedError' || n === 'NetworkError') return true;
    if (n === 'AbortError' && /safe browsing/i.test(m)) return true;
    if (n === 'TypeError' && /network|fetch|Failed to/i.test(m)) return true;
    return false;
  },
  // Rückgabe: true, wenn es ein Verbindungsfehler war (Aufrufer verzichtet dann auf Sofort-Retries)
  _verbindungsProblem(e, quelle) {
    if (!this._istVerbindungsFehler(e)) return false;
    if (e.name === 'AbortError' && /safe browsing/i.test(String(e.message || ''))) {
      // Chrome prüft jede geschriebene Datei bei Safe Browsing; ohne Internet
      // (VPN ohne Ausleitung) bricht die Prüfung ab – nicht unser Fehler,
      // aber Backups/Anhängen scheitern. 30 Min keine Backups, einmal erklären.
      this._safeBrowsingBis = Date.now() + 30 * 60 * 1000;
      if (!this._safeBrowsingHinweis) { this._safeBrowsingHinweis = true; this.toast('Chrome hat einen Schreibvorgang abgebrochen (Safe-Browsing-Prüfung ohne Internet). Hilfe → Mehrbenutzer-Betrieb beschreibt die IT-Einstellung.', 'warning'); }
    }
    if (e.name === 'NotFoundError' || e.name === 'NotAllowedError') {
      // Eine fehlende OPTIONALE Datei (snapmeta vor der ersten Kompaktierung,
      // Positionsdatei) ist normal – ob das Laufwerk weg ist, entscheidet die
      // Datenbankdatei selbst: asynchron prüfen, nicht sofort zählen
      this._netzPruefenAsync(quelle);
      return false;
    }
    this._verbFehlerZaehlen(quelle, e);
    return true;
  },
  // Die Datenbankdatei kann im Hauptordner ODER in Datenbanken/ liegen. Erst
  // den bekannten Zugriffspunkt selbst prüfen, dann in beiden Ordnern suchen.
  // Vorher suchte die Netzprobe nur im Hauptordner: Eine neue Datenbank in
  // Datenbanken/ galt damit als „nicht erreichbar“ – Speichern pausiert,
  // Import blockiert, obwohl das Laufwerk da war.
  async _dbDateiHandle(name) {
    name = name || (this.dbFileHandle && this.dbFileHandle.name) || this.autoLoadedDbName;
    if (!name) throw new Error('keine Datenbankdatei bekannt');
    if (this.dbFileHandle && this.dbFileHandle.name === name) {
      try { await this.dbFileHandle.getFile(); return this.dbFileHandle; } catch(e) { /* Zugriffspunkt veraltet → frisch suchen */ }
    }
    let letzter = null;
    for (const d of this._dbOrdnerKandidaten()) {
      try { const h = await d.getFileHandle(name, { create: false }); await h.getFile(); return h; } catch(e) { letzter = e; }
    }
    throw letzter || new Error('Datenbankdatei nicht gefunden');
  },
  // In welchem Ordner liegt die geöffnete Datenbank? Nur dort wird sie
  // (wieder-)gesucht: _dbSubDir aus dem Laden, sonst der Marker der
  // gemeinsamen Datenbank, sonst – wie früher, aber Datenbanken/ zuerst –
  // beide. Nie eine gleichnamige Kopie aus dem anderen Ordner nehmen.
  _dbOrdnerKandidaten() {
    const sub = this._dbSubDir != null ? this._dbSubDir : (this._leitDb && this._leitDb.name === this.autoLoadedDbName ? this._leitDb.subDir : null);
    if (sub === 'Datenbanken') return this.dbDirHandle ? [this.dbDirHandle] : [];
    if (sub === '') return this.dirHandle ? [this.dirHandle] : [];
    return [this.dbDirHandle, this.dirHandle].filter(Boolean);
  },
  // Gleichnamige Datei im jeweils anderen Ordner (Hauptordner ↔ Datenbanken/)?
  // Die Auswahl zeigt nur eine davon – die andere ist fast immer eine
  // vergessene alte Kopie, die nach einem Zugriffsfehler fälschlich geöffnet
  // werden konnte. Einmal je Sitzung deutlich sagen.
  // ── Arbeitsordner: Kennung, Wechsel, Unterordner mit weiterer Datenbank ──
  // Der Marker der gemeinsamen Datenbank gilt nur INNERHALB eines Ordners.
  // Wählt ein Rechner beim Start einen anderen Ordner (Unterordner mit einer
  // Kopie, alter Stand daneben), hat er seine eigene Welt: eigenes _bhk,
  // eigene Protokolle – und niemand merkt es. Deshalb: (1) jeder Ordner trägt
  // eine Kennung in _bhk/ordner.json, der Browser merkt sich die zuletzt
  // benutzte und warnt beim Wechsel; (2) beim Start wird eine Ebene tief nach
  // Unterordnern gesucht, die selbst eine Datenbank tragen; (3) der Ordnername
  // steht in der Kopfzeile neben der Datenbank.
  ORDNER_DATEI: 'ordner.json',
  _ordnerKennung: null,
  _unterordnerMitDb: [],
  async _ordnerKennungLesen() {
    try { const h = await this.bhkDirHandle.getFileHandle(this.ORDNER_DATEI, { create: false }); const j = JSON.parse(await (await h.getFile()).text()); return j && j.id ? j : null; } catch(e) { return null; }
  },
  async _ordnerKennungPruefen() {
    if (!this.bhkDirHandle || !this.dirHandle) return null;
    let k = await this._ordnerKennungLesen();
    if (!k) {
      k = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: this.dirHandle.name || '', angelegt: new Date().toISOString(), von: this.currentUser || this._getClientId() };
      try { const h = await this.bhkDirHandle.getFileHandle(this.ORDNER_DATEI, { create: true }); const w = await h.createWritable(); await w.write(JSON.stringify(k)); await w.close(); } catch(e) {}
    }
    this._ordnerKennung = k;
    let zuletzt = null;
    try { zuletzt = JSON.parse(localStorage.getItem('bhk_ordner') || 'null'); } catch(e) {}
    if (zuletzt && zuletzt.id && zuletzt.id !== k.id) {
      const text = `Achtung: Dieser Rechner hat einen ANDEREN Arbeitsordner geöffnet als zuletzt – jetzt „${this.dirHandle.name || '?'}“, zuletzt „${zuletzt.name || '?'}“. Jeder Ordner hat seine eigene Datenbank und eigene Protokolle: Kollegen im anderen Ordner sehen nichts von dieser Arbeit. Wenn das nicht beabsichtigt ist: Verbindung trennen und den gemeinsamen Ordner wählen.`;
      console.warn('[DB] ' + text);
      try { BhkSpur.notiere('netz', 'Anderer Arbeitsordner als zuletzt', { ok: false, fehler: 'Ordnerwechsel', info: `${zuletzt.name} → ${this.dirHandle.name}` }); } catch(e) {}
      this.toast(text, 'warning', 20000);
      this._ordnerGewechselt = { von: zuletzt.name || '', nach: this.dirHandle.name || '' };
    }
    try { localStorage.setItem('bhk_ordner', JSON.stringify({ id: k.id, name: this.dirHandle.name || '', am: new Date().toISOString() })); } catch(e) {}
    return k;
  },
  // ── Programmstand der Rechner: Warnung bei veralteter Programmdatei ──
  // Zwei Rechner mit verschiedenen Ständen der HTML-Datei rechnen verschieden
  // oder übergehen neue Angaben still. Jeder Rechner legt deshalb seinen Stand
  // in _bhk/programm_<rechner>.json ab { build, wer, am }; liegt dort ein neuerer
  // als der eigene, erscheint ein Hinweis mit „Neu laden“. Geprüft kurz nach dem
  // Start und danach im Rundgang höchstens alle PROGRAMM_PRUEF_MS.
  PROGRAMM_PRUEF_MS: 15 * 60000,
  PROGRAMM_AKTIV_TAGE: 7,
  _programmDatei() { return 'programm_' + this._getClientId() + '.json'; },
  async programmStandPruefen(quelle) {
    const dir = this._syncDirV3();
    if (!dir || this.demoMode || this.offlineModus || this._netzWeg || !/^\d{4}-/.test(this.BUILD) || this._programmLaeuft) return null;
    this._programmLaeuft = true;
    this._programmGeprueft = Date.now();
    const t0 = Date.now();
    try {
      const jetzt = this._serverJetzt(), grenze = jetzt - this.PROGRAMM_AKTIV_TAGE * 86400000;
      const eigen = this._programmDatei(), prefix = this._oplogPrefix();
      const staende = [], logs = new Map();
      let meine = null;
      for await (const [name, h] of dir.entries()) {
        if (name.startsWith('programm_') && name.endsWith('.json')) {
          try {
            const s = JSON.parse(await (await h.getFile()).text());
            if (name === eigen) meine = s; else staende.push({ ...s, rechner: name.slice(9, -5) });
          } catch(e) {}
        } else if (name.startsWith(prefix) && name.endsWith('.jsonl')) {
          const m = name.slice(prefix.length).match(/^([a-z0-9]+)_g\d+\.jsonl$/);
          if (m && m[1] !== this._getClientId()) logs.set(m[1], [...(logs.get(m[1]) || []), h]);
        }
      }
      // Eigenen Stand ablegen: bei neuem Build, neuem Namen oder einmal am Tag
      const wer = this.currentUser || (meine && meine.wer) || '';
      // (eine zweite Registerkarte hat eine Wegwerf-Kennung und legt nichts ab)
      if (this._tabIsPrimary !== false && (!meine || meine.build !== this.BUILD || meine.wer !== wer || !(Date.parse(meine.am) > jetzt - 86400000))) {
        const h = await dir.getFileHandle(eigen, { create: true });
        const w = await h.createWritable();
        await w.write(JSON.stringify({ build: this.BUILD, wer, am: new Date(jetzt).toISOString() })); await w.close();
      }
      const aktiv = staende.filter(s => s.build && Date.parse(s.am) > grenze);
      const neuer = aktiv.filter(s => s.build > this.BUILD).sort((a, b) => a.build < b.build ? 1 : -1)[0] || null;
      const aelter = aktiv.filter(s => s.build < this.BUILD).map(s => ({ wer: s.wer || 'Rechner ' + s.rechner.slice(-4), build: s.build }));
      // Rechner, die gerade schreiben, aber keinen Stand ablegen: Programm von vor dieser Funktion
      // (Kennung + Anhang = zweite Registerkarte eines bekannten Rechners)
      const bekannt = [...staende.map(s => s.rechner), this._getClientId()];
      for (const [rechner, handles] of logs) {
        if (bekannt.some(b => rechner.startsWith(b))) continue;
        for (const h of handles) { try { if ((await h.getFile()).lastModified > jetzt - 2 * 86400000) { aelter.push({ wer: 'Rechner ' + rechner.slice(-4), build: '' }); break; } } catch(e) {} }
      }
      this._programmStand = { build: this.BUILD, neuer, aelter, geprueft: jetzt };
      try { BhkSpur.notiere('netz', 'Programmstände verglichen', { ok: true, ms: Date.now() - t0, info: `${aktiv.length} Kollegen, ${aelter.length} älter${neuer ? ', hier veraltet' : ''} (${quelle || ''})`, nurStat: !neuer }); } catch(e) {}
      if (neuer) this._programmBanner(neuer);
      else {
        try { const b = document.getElementById('programmBanner'); if (b && b.remove) b.remove(); } catch(e) {}
        if (aelter.length && !this._programmAelterGemeldet) {
          this._programmAelterGemeldet = true;
          this.toast(`Ältere Programmdatei in Gebrauch: ${aelter.map(a => a.wer).join(', ')}. Bitte dort die Seite neu laden – sonst rechnen die Rechner verschieden.`, 'warning', 15000);
        }
      }
      return this._programmStand;
    } catch(e) {
      try { BhkSpur.notiere('netz', 'Programmstände verglichen', { ok: false, ms: Date.now() - t0, fehler: e }); } catch(e2) {}
      return null;
    } finally { this._programmLaeuft = false; }
  },
  buildText(build) {
    const m = String(build || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) UTC$/);
    if (!m) return build || 'unbekannt';
    return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },
  // Text des Hinweises: hat Neuladen nichts geändert, ist hier eine alte Kopie offen
  _programmText(neuer, schonGeladen) {
    const kopf = `Diese Programmdatei ist veraltet (Stand ${this.buildText(this.BUILD)}). ${neuer.wer || 'Ein Kollege'} arbeitet schon mit dem Stand ${this.buildText(neuer.build)}.`;
    return schonGeladen
      ? `${kopf} Neuladen hat nichts geändert – hier ist vermutlich eine alte Kopie geöffnet. Bitte das Programm aus dem gemeinsamen Arbeitsordner starten.`
      : `${kopf} Bitte die Seite neu laden.`;
  },
  _programmBanner(neuer) {
    if (this._programmSpaeter && Date.now() < this._programmSpaeter) return;
    try {
      let schon = false;
      try { schon = sessionStorage.getItem('bhk_neugeladen') === this.BUILD; } catch(e) {}
      let b = document.getElementById('programmBanner');
      if (!b) { b = document.createElement('div'); b.id = 'programmBanner'; b.className = 'programm-banner'; b.setAttribute('role', 'alert'); document.body.appendChild(b); }
      b.textContent = '';
      const t = document.createElement('span'); t.textContent = this._programmText(neuer, schon); b.appendChild(t);
      const knopf = (text, tun) => { const k = document.createElement('button'); k.type = 'button'; k.className = 'btn btn-sm btn-secondary'; k.textContent = text; k.onclick = tun; b.appendChild(k); };
      if (!schon) knopf('Neu laden', () => this.programmNeuLaden());
      knopf('Später', () => { this._programmSpaeter = Date.now() + 60 * 60000; b.remove(); });
    } catch(e) {}
  },
  // Erst alles wegschreiben, dann neu laden. Bleibt etwas offen, liegt es im
  // Absturzpuffer und kommt nach dem Start zurück.
  async programmNeuLaden() {
    try { sessionStorage.setItem('bhk_neugeladen', this.BUILD); } catch(e) {}
    try { await Promise.race([this.sofortSpeichern('Programm neu laden'), new Promise(r => setTimeout(r, 15000))]); } catch(e) {}
    location.reload();
  },
  // Eine Ebene tief: Unterordner, die selbst eine Datenbank tragen (Datenbanken/,
  // _bhk/ oder eine .sqlite-Datei) – klassische Falle: „Kopie vom Juni“ neben
  // dem echten Bestand, ein Kollege wählt beim Start den falschen Ordner
  UNTERORDNER_MAX: 40,
  async _unterordnerPruefen() {
    this._unterordnerMitDb = [];
    const dir = this.dirHandle; if (!dir || !dir.entries) return [];
    const funde = [];
    let n = 0;
    try {
      for await (const [name, h] of dir.entries()) {
        if (h.kind !== 'directory' || name === '_bhk' || name === 'Datenbanken' || name === 'backups' || name.startsWith('.')) continue;
        if (++n > this.UNTERORDNER_MAX) break;
        try {
          let sqlite = 0, datenbanken = false, bhk = false, unterMax = 0;
          for await (const [n2, h2] of h.entries()) {
            if (++unterMax > 300) break;
            if (h2.kind === 'directory') { if (n2 === 'Datenbanken') datenbanken = true; else if (n2 === '_bhk') bhk = true; }
            else if (/\.(sqlite|db)$/i.test(n2)) sqlite++;
          }
          if (sqlite || datenbanken || bhk) funde.push({ ordner: name, sqlite, datenbanken, bhk });
        } catch(e) {}
      }
    } catch(e) {}
    // Spuren einer Fehlwahl: jemand hat „Datenbanken“ selbst als Arbeitsordner
    // gewählt – dann liegen dort Datenbanken/Datenbanken oder Datenbanken/_bhk
    try {
      if (this.dbDirHandle && this.dbDirHandle.entries) {
        let m = 0;
        for await (const [n2, h2] of this.dbDirHandle.entries()) {
          if (++m > 300) break;
          if (h2.kind === 'directory' && (n2 === 'Datenbanken' || n2 === '_bhk')) funde.push({ ordner: 'Datenbanken/' + n2, verirrt: true, sqlite: 0, datenbanken: n2 === 'Datenbanken', bhk: n2 === '_bhk' });
        }
      }
    } catch(e) {}
    this._unterordnerMitDb = funde;
    if (funde.length) {
      const verirrt = funde.filter(f => f.verirrt), echt = funde.filter(f => !f.verirrt);
      const text = (echt.length ? `Achtung: ${echt.length === 1 ? 'Der Unterordner' : 'Die Unterordner'} ${echt.map(f => `„${f.ordner}“`).join(', ')} ${echt.length === 1 ? 'enthält' : 'enthalten'} eine eigene Datenbank. Wählt ein Kollege beim Start diesen Ordner, arbeitet er getrennt von allen anderen. Bitte alte Kopien wegräumen (außerhalb des Arbeitsordners) – es darf nur EINEN Arbeitsordner geben. ` : '')
        + (verirrt.length ? `Verirrte Unterordner ${verirrt.map(f => `„${f.ordner}“`).join(', ')}: Spur davon, dass jemand „Datenbanken“ selbst als Arbeitsordner gewählt hat (die App weist das jetzt ab). Bitte prüfen und löschen – dort liegende Protokolle gehören zu einem getrennten Stand.` : '');
      console.warn('[DB] ' + text);
      try { BhkSpur.notiere('netz', 'Unterordner mit eigener Datenbank', { ok: false, fehler: 'Unterordner', info: funde.map(f => f.ordner).join(', ') }); } catch(e) {}
      if (!this._unterordnerGewarnt) { this._unterordnerGewarnt = true; this.toast(text, 'warning', 20000); }
    }
    return funde;
  },
  // Ordnername sichtbar neben der Datenbank (Kopfzeile)
  _ordnerAnzeigen() {
    const el = typeof document !== 'undefined' && document.getElementById('dbFileName');
    if (!el || !this.dirHandle) return;
    const ordner = this.dirHandle.name || '';
    if (ordner && !el.textContent.startsWith(ordner + ' › ')) el.textContent = `${ordner} › ${el.textContent}`;
    el.title = `Arbeitsordner „${ordner}“ · Datenbank „${this.autoLoadedDbName || ''}“ – alle Kollegen müssen denselben Ordner und dieselbe Datei öffnen`;
  },
  _doppelkopie: null,
  async _doppelkopiePruefen() {
    try {
      this._doppelkopie = null;
      const name = this.autoLoadedDbName; if (!name || !this.dirHandle || !this.dbDirHandle || this.dirHandle === this.dbDirHandle) return null;
      const anderer = this._dbSubDir === 'Datenbanken' ? this.dirHandle : this.dbDirHandle;
      const wo = this._dbSubDir === 'Datenbanken' ? 'Hauptordner' : 'Datenbanken/';
      let f = null;
      try { f = await (await anderer.getFileHandle(name, { create: false })).getFile(); } catch(e) { return null; }
      this._doppelkopie = { ordner: wo, groesse: f.size, geaendert: f.lastModified };
      const text = `Achtung: Die Datei „${name}“ liegt auch im ${wo} (${Math.round(f.size / 1024)} KB, Stand ${new Date(f.lastModified).toLocaleString('de-DE')}). Geöffnet ist die aus ${this._dbSubDir === 'Datenbanken' ? 'Datenbanken/' : 'dem Hauptordner'}. Die zweite Kopie bitte entfernen oder umbenennen – sie führt zu verschiedenen Ständen auf verschiedenen Rechnern.`;
      console.warn('[DB] ' + text);
      try { BhkSpur.notiere('netz', 'Gleichnamige Datenbankkopie', { ok: false, fehler: 'Doppelkopie', info: `${wo}: ${f.size} B` }); } catch(e) {}
      if (!this._doppelkopieGewarnt) { this._doppelkopieGewarnt = true; this.toast(text, 'warning', 20000); }
      return this._doppelkopie;
    } catch(e) { return null; }
  },
  _netzPruefenAsync(quelle) {
    if (this._netzPruefungLaeuft) return this._netzPruefungLaeuft;
    this._netzPruefungLaeuft = (async () => {
      try {
        if (!this.dirHandle || this.offlineModus) return;
        await this._dbDateiHandle();
      } catch(err) {
        if (this._istVerbindungsFehler(err)) this._verbFehlerZaehlen(quelle, err);
      } finally { this._netzPruefungLaeuft = null; }
    })();
    return this._netzPruefungLaeuft;
  },
  _verbFehlerZaehlen(quelle, e) {
    this._verbFehler++;
    this._lastSaveDurationMs = Math.max(this._lastSaveDurationMs || 0, 30000);
    try { this._updateNetworkQuality(); } catch(_) {}
    BhkSpur.notiere('netz', 'Verbindungsfehler gezählt', { ok: false, fehler: e, info: `${quelle}, ${this._verbFehler}. in Folge${this._verbFehler >= 2 && !this._netzWeg ? ' → Netzabriss angenommen' : ''}` });
    if (this._verbFehler >= 2 && !this._netzWeg) {
      this._netzWeg = true; this._netzWegSeit = Date.now();
      console.warn(`[Netz] Netzlaufwerk nicht erreichbar (${quelle}: ${e.name || ''} ${String(e.message || '').slice(0, 80)}) – Abgleich und Speichern pausiert, Probe alle 30 s`);
      try { this._netzWegBanner(); } catch(_) {}
      try { this._updateNetworkUI(); } catch(_) {}
      try { this._persistDirtyOps(); } catch(_) {}
      // Poll-Timer auf Probe-Takt umstellen
      try { if (this.pollInterval) { clearTimeout(this.pollInterval); this.pollInterval = null; if (this._schedulePoll) this._schedulePoll(); } } catch(_) {}
    }
    return true;
  },
  _netzWegBanner() {
    let banner = document.getElementById('offlineBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offlineBanner';
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9000;padding:8px 16px;text-align:center;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap';
      document.body.prepend(banner);
    }
    const n = this._dirtyOps.length + (this._opsInFlight || []).length;
    const seit = this._netzWegSeit ? new Date(this._netzWegSeit).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
    banner.style.background = '#fde8e8'; banner.style.color = '#991b1b'; banner.style.transform = 'translateY(0)';
    banner.innerHTML = `<span style="color:var(--clr-red)">◆</span> Netzlaufwerk nicht erreichbar${seit ? ' seit ' + seit : ''} – <span id="offlineOpsZahl">${n}</span> Änderung(en) werden lokal gehalten, Probe alle 30 s
      <button class="btn btn-sm" style="background:#e8a820;color:#fff;border:none;margin-left:8px;padding:3px 12px;font-size:12px" onclick="App._netzProbe(true)">↻ Erneut verbinden</button>
      <button class="btn btn-sm btn-secondary" style="padding:3px 12px;font-size:12px" onclick="App.offlineModusEinschalten()" title="Bewusst ohne Netz weiterarbeiten; Zusammenführung beim Wiederverbinden">⇅ Offline weiterarbeiten</button>`;
  },
  // Leichte Probe: nur die Datenbankdatei anfassen. Erfolg → alles wieder an.
  async _netzProbe(manuell) {
    if (!this.dirHandle) return false;
    const t0 = Date.now();
    try {
      const h = await this._dbDateiHandle();
      this.dbFileHandle = h;
      BhkSpur.notiere('netz', 'Leseprobe Datenbankdatei', { ok: true, ms: Date.now() - t0, info: this._netzWeg ? 'wieder erreichbar' : (manuell ? 'von Hand' : ''), nurStat: !this._netzWeg && !manuell });
      if (this._netzWeg) console.log('[Netz] Netzlaufwerk wieder erreichbar');
      this._netzWeg = false; this._verbFehler = 0; this._saveRetryCount = 0; this._saveCooldownUntil = null; this._reconnectAttempts = 0;
      this._lastSaveDurationMs = 0;
      try { this._hideOfflineBanner(); } catch(_) {}
      try { await this.ensureAppDirs(); } catch(_) {}
      try { this._updateNetworkQuality(); } catch(_) {}
      const el = document.getElementById('dbStatusIndicator');
      if (el) el.innerHTML = '<span class="dot dot-green"></span>Verbunden';
      if (manuell) this.toast('Verbindung wiederhergestellt', 'success');
      if (this._dirtyOps.length) this.scheduleAutoSave();
      try { if (this.pollInterval) { clearTimeout(this.pollInterval); this.pollInterval = null; if (this._schedulePoll) this._schedulePoll(); } } catch(_) {}
      return true;
    } catch(e) {
      BhkSpur.notiere('netz', 'Leseprobe Datenbankdatei', { ok: false, ms: Date.now() - t0, fehler: e });
      if (manuell) this.toast('Netzlaufwerk weiterhin nicht erreichbar (' + (e.name || 'Fehler') + ')', 'warning');
      return false;
    }
  },

  // In die Zwischenablage legen. navigator.clipboard gibt es auf file://
  // nicht überall und scheitert dort still – deshalb immer mit Rückfallweg
  // über ein unsichtbares Textfeld.
  async kopieren(text, meldung) {
    text = String(text == null ? '' : text);
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; }
    } catch(e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.focus(); ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch(e) { ok = false; }
    }
    this.toast(ok ? (meldung || 'In die Zwischenablage kopiert') : 'Kopieren nicht möglich – bitte den Text von Hand markieren', ok ? 'success' : 'warning');
    return ok;
  },

  // ═══════════════════════════════════════════
  //  DIAGNOSE UND SCHWÄRZUNG (für „Problem melden")
  //  Alles, was zur Fehlersuche taugt, ohne personenbezogene Angaben.
  //  Die Schwärzung gleicht Wörter gegen die Namen der eigenen Datenbank ab –
  //  damit verschwinden Azubi-, Betriebs- und Ausbildernamen auch dann, wenn
  //  sie mitten in einer Konsolenmeldung stehen.
  // ═══════════════════════════════════════════
  _namenSet: null,
  _namenSetStand: 0,
  _namenSammeln() {
    if (this._namenSet && Date.now() - this._namenSetStand < 300000) return this._namenSet;
    const set = new Set();
    const add = (w) => {
      String(w || '').split(/[^A-Za-zÄÖÜäöüß0-9-]+/).forEach(t => { if (t && t.length >= 3) set.add(t.toLowerCase()); });
    };
    try {
      this.query('SELECT nachname, vorname, ibykus_id FROM schueler').forEach(r => { add(r.nachname); add(r.vorname); if (r.ibykus_id) set.add(String(r.ibykus_id).toLowerCase()); });
      this.query('SELECT name, vorname FROM betriebe').forEach(r => { add(r.name); add(r.vorname); });
      this.query('SELECT nachname, vorname FROM ausbilder').forEach(r => { add(r.nachname); add(r.vorname); });
    } catch(e) { /* ohne Datenbank bleibt die Menge leer */ }
    // Allerweltswörter zurücknehmen, sonst wird der Text unlesbar
    ['der', 'die', 'das', 'und', 'von', 'für', 'gmbh', 'garten', 'gärtnerei', 'gaertnerei', 'baumschule', 'hof', 'schule', 'stadt', 'neu', 'alt', 'test'].forEach(w => set.delete(w));
    this._namenSet = set;
    this._namenSetStand = Date.now();
    return set;
  },
  // Text für den Versand entschärfen: Zeichenketten aus SQL, E-Mails, Namen
  schwaerzen(text) {
    let t = String(text == null ? '' : text);
    t = t.replace(/'(?:[^'\\]|\\.){1,200}'/g, "'…'");                 // Zeichenketten in SQL
    t = t.replace(/"(nachname|vorname|name|von|anName|schueler_name|email)"\s*:\s*"[^"]*"/gi, '"$1":"…"');
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…@…');                 // E-Mail-Adressen
    const set = this._namenSammeln();
    if (set.size) {
      t = t.replace(/[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß0-9-]{2,}/g, (w) => (set.has(w.toLowerCase()) ? '…' : w));
    }
    return t;
  },
  // Zustandsbild für eine Fehlermeldung (enthält KEINE personenbezogenen Daten)
  diagnose() {
    const z = (sql) => { try { return this.scalar(sql) || 0; } catch(e) { return 0; } };
    const d = {
      programm: { version: this.VERSION, build: this.BUILD, zeitpunkt: new Date().toISOString(), uhrVersatzS: Math.round((this._uhrVersatzMs || 0) / 1000), datenbank: this.autoLoadedDbName || '', andereDatenbankenImOrdner: (this._fremdeDatenbanken || []).map(e => `${e.slug} (${e.dateien} Protokolle, zuletzt ${new Date(e.juengste).toISOString()})`) },
      browser: { kennung: (typeof navigator !== 'undefined' && navigator.userAgent) || '', sprache: (typeof navigator !== 'undefined' && navigator.language) || '' },
      sitzung: {
        ansicht: this.currentView || '', rolle: this.uGet ? (this.uGet('rolle') || 'berater') : '',
        zweitRegisterkarte: this._tabIsPrimary === false,
        datenbank: this.autoLoadedDbName || '', rechner: this._getClientId ? this._getClientId().slice(-4) : '',
        fensterVerdeckt: !!(typeof document !== 'undefined' && document.hidden),
      },
      verbindung: {
        netzqualitaet: this._networkQuality || '', verbindung: this.verbindungsStufe, feldmodus: !!this.feldmodus, offline: !!this.offlineModus, netzWeg: !!this._netzWeg,
        rundgangTaktMs: this.rundgangIntervallMs(), letzterRundgangVor: this._letzterRundgang ? Math.round((Date.now() - this._letzterRundgang) / 1000) + ' s' : '', zeiger: this._zeigerGesehen ? this._zeigerGesehen.slice(0, 40) : '',
        letzterAbgleichMs: Math.round(this._lastPollMs || 0), letztesSpeichernMs: Math.round(this._lastSaveDurationMs || 0), letztesAnhaengenMs: Math.round(this._lastAppendMs || 0),
        abgleichTaktMs: this._pollIntervalMs || 0, netzLangsam: !!this._netzLangsam, anhaengenHaengt: !!this._appendHaengt, schreibenBlockiertBis: this._safeBrowsingBis && Date.now() < this._safeBrowsingBis ? new Date(this._safeBrowsingBis).toLocaleTimeString('de-DE') : '',
        zugriffVeraltet: !!this._neuladenNoetig,
      },
      synchronisation: {
        kompaktierungGrund: this._compactGrund || '', sperre: this._lockInfo ? `${this._lockInfo.von} (seit ${this._lockInfo.alterS} s)` : '',
        importOffen: !!this._bulkPending, offenePufferOps: (this._dirtyOps || []).length,
        snapshotGeneration: this._snapGen || 0,
      },
      datenbank: {
        dateiBytes: this._lastFileSize || 0,
        azubisAktiv: z('SELECT COUNT(*) FROM schueler WHERE aktiv=1'), azubisInaktiv: z('SELECT COUNT(*) FROM schueler WHERE aktiv=0'),
        termine: z('SELECT COUNT(*) FROM kontrolltermine'), ergebnisse: z('SELECT COUNT(*) FROM kontrollergebnisse'),
        wochenzeilen: z('SELECT COUNT(*) FROM kw_status'), wiedervorlagenOffen: z("SELECT COUNT(*) FROM wiedervorlagen WHERE status!='erledigt'"),
      },
    };
    return d;
  },
  diagnoseText(opts = {}) {
    const d = this.diagnose();
    const zeile = (k, v) => `  ${k}: ${v}`;
    const teile = [];
    Object.entries(d).forEach(([gruppe, werte]) => {
      teile.push(gruppe + ':');
      Object.entries(werte).forEach(([k, v]) => teile.push(zeile(k, v === '' ? '–' : v)));
    });
    if (opts.fehler !== false && typeof BhkLog !== 'undefined' && BhkLog.fehler.length) {
      teile.push('', `abgefangene Fehler (${BhkLog.fehler.length}):`);
      BhkLog.fehler.slice(-10).forEach(f => teile.push(`  [${new Date(f.t).toLocaleTimeString('de-DE')}] ${f.art}: ${this.schwaerzen(f.nachricht)}${f.quelle ? ' (' + f.quelle + ')' : ''}${f.stack ? '\n' + this.schwaerzen(f.stack).split('\n').map(x => '      ' + x.trim()).join('\n') : ''}`));
    }
    if (opts.spur !== false && typeof BhkSpur !== 'undefined') {
      const h = BhkSpur.haengerListe ? BhkSpur.haengerListe() : [];
      if (h.length) {
        teile.push('', `Hänger (Oberfläche stand still, letzte ${Math.min(5, h.length)}, auch frühere Sitzungen):`);
        h.slice(-5).forEach(x => teile.push(`  [${new Date(x.t).toLocaleString('de-DE')}] ${(x.ms / 1000).toFixed(1)} s${x.aktion ? ' – letzte Aktion: ' + this.schwaerzen(x.aktion) : ''}`));
      }
      if (BhkSpur.eintraege.length) teile.push('', this.schwaerzen(BhkSpur.text(opts.spurZeilen || 60)));
    }
    if (opts.protokoll !== false && typeof BhkLog !== 'undefined' && BhkLog.zeilen.length) {
      const n = opts.zeilen || 150;
      teile.push('', `Konsolenprotokoll (letzte ${Math.min(n, BhkLog.zeilen.length)} von ${BhkLog.zeilen.length}):`);
      BhkLog.zeilen.slice(-n).forEach(z2 => teile.push(`  [${new Date(z2.t).toLocaleTimeString('de-DE')}] ${z2.s.toUpperCase()} ${this.schwaerzen(z2.text)}`));
    }
    return teile.join('\n');
  },

  // ── Offline-Betrieb (Kontrollort ohne Netz) ──
  offlineModus: false,
  _offlineSeit: 0,      // Beginn der Offline-Phase (für die Konfliktanzeige beim Zusammenführen)
  _konflikte: [],       // Feld-Konflikte beim Zusammenführen: [{table, key, cols, meinTs, fremdTs, fremdC, gewinner}]
  // ── Verbindungsstufe (je Rechner, localStorage bhk_verbindung) ──
  //  auto     – Büro-LAN, Takt aus der gemessenen Netzqualität
  //  langsam  – VPN/Homeoffice (früher „Feldmodus“): Abgleich 30 s, Anhängen gebündelt 10 s, keine Kompaktierung
  //  getaktet – Mobilfunk/SIM: Abgleich und Anhängen 60 s, keine Sicherung, keine Kompaktierung, Positionsdatei höchstens je Minute
  VERBINDUNG_STUFEN: ['auto', 'langsam', 'getaktet'],
  get verbindungsStufe() {
    const v = this.lsGet('bhk_verbindung');
    if (v && this.VERBINDUNG_STUFEN.includes(v)) return v;
    return this.lsGet('bhk_feldmodus') === '1' ? 'langsam' : 'auto';   // alte Einstellung weiterverwenden
  },
  get feldmodus() { return this.verbindungsStufe !== 'auto'; },
  get getaktet() { return this.verbindungsStufe === 'getaktet'; },
  verbindungsText(stufe) { return { auto: 'Automatisch', langsam: 'Langsame Leitung', getaktet: 'Getaktete Verbindung' }[stufe || this.verbindungsStufe] || stufe; },
  setVerbindung(stufe) {
    if (!this.VERBINDUNG_STUFEN.includes(stufe)) stufe = 'auto';
    this.lsSet('bhk_verbindung', stufe);
    this.lsSet('bhk_feldmodus', stufe === 'auto' ? '0' : '1');
    this._updateNetworkUI();
    try { if (this.pollInterval) { clearTimeout(this.pollInterval); this.pollInterval = null; if (this._schedulePoll && this.dirHandle) this._schedulePoll(); } } catch(e) {}
    try { if (typeof KontrolleHandler !== 'undefined') KontrolleHandler.restartLiveSyncTimer(); } catch(e) {}
    this.toast(stufe === 'getaktet' ? 'Getaktete Verbindung: Abgleich und Speichern alle 60 s, keine Sicherung und keine Kompaktierung von diesem Rechner'
      : stufe === 'langsam' ? 'Langsame Leitung: Abgleich alle 30 s, Speichern gebündelt (10 s), keine Kompaktierung von diesem Rechner'
      : 'Automatisch: Takt aus der gemessenen Netzqualität', 'info');
  },
  setFeldmodus(an) { this.setVerbindung(an ? 'langsam' : 'auto'); },
  // Abgleich-Takt (Zeiger lesen): 3 s nur bei schneller Leitung; sonst 10 s / 30 s; langsam 30 s, getaktet 60 s
  _pollIntervallBerechnen() {
    if (this.getaktet) return 60000;
    if (this.feldmodus) return 30000;
    const q = this._networkQuality;
    return q === 'good' ? 3000 : q === 'slow' ? 10000 : 30000;
  },
  // Live-Anzeige in der Kontrolle (nur noch lokal, Positionen kommen aus dem Rundgang): 8 s / 20 s / 30 s
  _liveSyncIntervallBerechnen() {
    if (this.getaktet) return 60000;
    if (this.feldmodus) return 30000;
    return this._networkQuality === 'good' ? 8000 : this._networkQuality === 'slow' ? 20000 : 30000;
  },
  // Vollständiger Rundgang (Auflistung, Stände, snapmeta, Positionen) auch ohne
  // Zeiger-Änderung – Sicherheitsnetz gegen einen verpassten oder gescheiterten Tipp
  rundgangIntervallMs() {
    if (this.feldmodus) return 300000;
    const q = this._networkQuality;
    return q === 'good' ? 60000 : q === 'slow' ? 120000 : 300000;
  },
  // Mindestabstand zwischen zwei Anhänge-Vorgängen (Chrome kopiert je Anhängen die Datei)
  appendMindestabstandMs() {
    if (this.getaktet) return 60000;
    if (this.feldmodus) return 10000;
    const q = this._networkQuality;
    return q === 'good' ? this.autoSaveDelay : q === 'slow' ? 10000 : 30000;
  },
  // Mindestabstand zwischen zwei Positionsdatei-Schreibvorgängen
  posMindestabstandMs() { return this.getaktet ? 60000 : this.feldmodus ? 10000 : 0; },
  _idbHandle: null,

  async start() {
    try {
      const startIn = await this.restoreDirHandle() || 'desktop';
      // id: Chrome merkt sich je Kennung den zuletzt gewählten Ort des Dialogs
      this.dirHandle = await window.showDirectoryPicker({ mode: 'readwrite', startIn, id: 'bhk_arbeitsordner' });
      await this.storeDirHandle(this.dirHandle);
      await this.ensureAppDirs();
      await this.dbImOrdnerOeffnen('Start', { neuBeiLeer: true });
    } catch (e) {
      if (e.name !== 'AbortError') { console.warn('Fehler:', e); this.toast('Ein Fehler ist aufgetreten', 'error'); }
    }
  },

  showDbSelection(dbFiles) {
    const leit = this._leitDb;
    // Gemeinsame Datenbank zuerst
    dbFiles = [...dbFiles].sort((a, b) => (leit && b.name === leit.name) - (leit && a.name === leit.name));
    this._dbChoices = dbFiles;
    const body = `
      <p style="font-size:13px;color:var(--clr-text-light);margin-bottom:12px">
        ${dbFiles.length} Datenbank${dbFiles.length>1?'en':''} gefunden in <strong>${esc(this.dirHandle?.name||'Ordner')}</strong>
      </p>
      ${leit ? `<p style="font-size:13px;margin-bottom:10px">Gemeinsame Datenbank dieses Ordners: <strong>${esc(leit.name)}</strong> – mit ihr arbeiten alle Kollegen.</p>`
             : `<p style="font-size:13px;margin-bottom:10px;padding:8px 10px;border-left:4px solid var(--clr-amber);background:var(--clr-amber-light, #fff7ed)">Für diesen Ordner ist noch keine gemeinsame Datenbank festgelegt. <strong>Die Datei, die Sie jetzt wählen, wird für alle Kollegen die gemeinsame</strong> – sie öffnen sie ab dann automatisch.</p>`}
      ${dbFiles.map((f, i) => `
        <button class="btn ${leit && f.name === leit.name ? 'btn-primary' : 'btn-secondary'}" style="width:100%;margin-bottom:8px;text-align:left;padding:10px 14px" onclick="App.dbAuswahlOeffnen(${i})">
          <div style="display:flex;align-items:center;gap:10px;width:100%">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
            <div><strong>${esc(f.name)}</strong>${leit && f.name === leit.name ? ' <span style="font-size:12px;font-weight:600">★ gemeinsame Datenbank</span>' : leit ? ' <span style="font-size:12px;color:var(--clr-amber)">nicht die gemeinsame</span>' : ''}<div style="font-size:12px;opacity:.8">${f.subDir?f.subDir+'/':'Hauptordner'}</div></div>
          </div>
        </button>
      `).join('')}
      <hr style="margin:12px 0;border-color:var(--clr-sand)">
      <button class="btn btn-primary" style="width:100%" onclick="App.promptNewDb();App.closeModal()">
        + Neue Datenbank erstellen
      </button>
    `;
    this.openModal('Datenbank auswählen', body);
  },

  async promptNewDb() {
    if (!this.dirHandle) {
      try {
        const startIn = await this.restoreDirHandle() || 'desktop';
        this.dirHandle = await window.showDirectoryPicker({ mode: 'readwrite', startIn });
        await this.storeDirHandle(this.dirHandle);
        await this.ensureAppDirs();
      } catch(e) { if (e.name !== 'AbortError') this.toast('Abgebrochen', 'warning'); return; }
    }
    const name = prompt('Name der neuen Datenbank:', 'berichtsheftkontrolle');
    if (!name) return;
    const safeName = name.replace(/[^a-zA-Z0-9_\-\s\u00e4\u00f6\u00fc\u00c4\u00d6\u00dc\u00df]/g, '').trim();
    if (!safeName) return this.toast('Kein gültiger Name', 'error');
    await this.createNewDb(safeName + '.sqlite');
  },

  async createNewDb(fileName) {
    fileName = fileName || 'berichtsheftkontrolle.sqlite';
    try {
      const SQL = await App._getSqlJs();
      this.db = new SQL.Database();
      this.db.run(this.SCHEMA);
      this.db.run(this.SEED_DATA);
      const year = new Date().getFullYear();
      this.db.run(`INSERT OR IGNORE INTO abschlussjahrgaenge (bezeichnung, typ, jahr, aktiv) VALUES (?, 'Sommer', ?, 1)`, [`S${year+2}`, year+2]);
      this.db.run(`INSERT OR IGNORE INTO abschlussjahrgaenge (bezeichnung, typ, jahr) VALUES (?, 'Sommer', ?)`, [`S${year+3}`, year+3]);
      await this.ensureAppDirs();
      if (this._ordnerUnzulaessig) { this.toast(`„${this._ordnerUnzulaessig}“ ist ein Unterordner der Arbeitsumgebung – bitte den Hauptordner wählen (den Ordner, der „Datenbanken“ enthält)`, 'error', 15000); return; }
      await this._datenbankenOrdnerAnlegen();
      const targetDir = this.dbDirHandle || this.dirHandle;
      const subDir = this.dbDirHandle ? 'Datenbanken' : '';
      this.dbFileHandle = await targetDir.getFileHandle(fileName, { create: true });
      await this.writeDatabaseToFile(true);
      this.storeLastDb(fileName, subDir);
      this.autoLoadedDbName = fileName;
      this._dbSubDir = subDir;
      document.getElementById('dbFileName').textContent = fileName;
      this.showApp();
      this.toast('Neue Datenbank erstellt im Ordner', 'success');
      // Erste Datenbank im Ordner wird die gemeinsame
      try { if (!this._leitDb) this._leitDb = await this.leitDbLesen(); if (!this._leitDb) await this.leitDbSetzen(fileName, subDir, 'neu angelegt'); else this._leitPruefen(); } catch(e) {}
    } catch (e) {
      console.warn('DB-Erstellung:', e); this.toast('Fehler beim Erstellen der Datenbank', 'error');
    }
  },

  async loadDatabaseFromHandle(fileHandle, subDir) {
    try {
      this.dbFileHandle = fileHandle;
      const file = await fileHandle.getFile();
      this.dbLastModified = file.lastModified;
      this._lastFileSize = file.size;
      const buf = await file.arrayBuffer();
      const SQL = await App._getSqlJs();
      this.db = new SQL.Database(new Uint8Array(buf));

      // ── Integrity check ──
      try {
        const check = this.scalar("PRAGMA integrity_check");
        if (check !== 'ok') {
          this.toast(`⚠︎ Datenbank-Integritätsprüfung: ${check}. Backup wird empfohlen!`, 'warning');
          console.warn('DB integrity check failed:', check);
        }
      } catch(e) { console.warn('Integrity check error:', e); }

      document.getElementById('dbFileName').textContent = file.name;
      this.autoLoadedDbName = file.name;
      this._dbSubDir = subDir || '';
      // Ensure _bhk/ dirs + use for backups
      await this.ensureAppDirs();
      // Remember which DB we opened
      this.storeLastDb(file.name, subDir || '');
      this.showApp();
      this.toast(`Datenbank "${file.name}" geladen – Auto-Save aktiv`, 'success');
      // Ist das die gemeinsame Datenbank des Ordners? (Marker ggf. nachlesen)
      try { if (!this._leitDb) this._leitDb = await this.leitDbLesen(); this._leitPruefen(); } catch(e) {}
      // Gleichnamige Kopie im anderen Ordner? (führte über einen Zugriffsfehler zum stillen Dateiwechsel)
      try { await this._doppelkopiePruefen(); } catch(e) {}
      // Anderer Arbeitsordner als zuletzt? Weitere Datenbank in einem Unterordner?
      try { await this._ordnerKennungPruefen(); } catch(e) {}
      try { await this._unterordnerPruefen(); } catch(e) {}
      try { this._ordnerAnzeigen(); } catch(e) {}
    } catch (e) {
      console.warn('Fehler beim Laden:', e); this.toast('Fehler beim Laden der Datenbank', 'error');
    }
  },

  // ── Auto-Save (debounced 2s after last change) ──
  scheduleAutoSave() {
    if (this.demoMode || !this.dbFileHandle) return;
    if (this._netzWeg) {
      document.getElementById('dbStatusIndicator').innerHTML = `<span class="dot dot-red"></span>Getrennt · ${this._dirtyOps.length} lokal`;
      this._persistBald();
      try { this._offlineBannerAktualisieren(); } catch(e) {}
      return;
    }
    document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Geändert…';
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    // Sammelpause nach Leitung (1,5 s / 10 s / 30 s / 60 s): Chrome kopiert bei
    // jedem Anhängen die ganze Protokolldatei – weniger Anhänge, weniger Verkehr.
    // Verhungern ausgeschlossen: spätestens eine Sammelpause nach der ERSTEN
    // wartenden Änderung wird angehängt, auch wenn laufend weiter getippt wird.
    const minDelay = this.appendMindestabstandMs();
    if (!this._wartetSeit) this._wartetSeit = Date.now();
    let delay = Math.max(minDelay, Math.min(this._lastSaveDurationMs * 2, 30000));
    delay = Math.min(delay, Math.max(300, this._wartetSeit + minDelay - Date.now()));
    this.autoSaveTimer = setTimeout(() => this.doAutoSave(), delay);
  },

  async doAutoSave() {
    if (!this.db || !this.dbFileHandle) return;
    if (this._saveCooldownUntil && Date.now() < this._saveCooldownUntil) return;
    try {
      await this.mergeAndSave();
      // Sicherung GEMEINSAM je Datenbank (Alter der neuesten Datei im Ordner),
      // nicht je Rechner – drei Rechner sicherten sonst dreimal so oft
      if (await this._backupFaellig()) await this.createBackup();
    } catch (e) {
      console.error('Auto-save error:', e);
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Fehler';
    }
  },

  async writeDatabaseToFile(force = false) {
    if (!this.dbFileHandle || !this.db) return;
    // Respect cooldown after repeated failures
    if (this._saveCooldownUntil && Date.now() < this._saveCooldownUntil) return;
    // For force-writes (microSave, initial create): use mergeAndSave if we have dirty ops
    if (this._dirtyOps.length > 0) {
      return this.mergeAndSave(force);
    }
    // No dirty ops but force requested (e.g. initial DB creation): full write
    if (!force) return;
    try {
      const data = this.db.export();
      const writable = await this.dbFileHandle.createWritable();
      await writable.write(data);
      await writable.close();
      const f2 = await this.dbFileHandle.getFile();
      this.dbLastModified = f2.lastModified; this._lastFileSize = f2.size;
      this.unsavedChanges = false;
      this.saveCount++;
      this._writeRetryCount = 0;
      this._saveCooldownUntil = null;
      const timeStr = new Date().toLocaleTimeString('de-DE');
      document.getElementById('dbLastSaved').textContent = `✓ ${timeStr} (#${this.saveCount})`;
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Gespeichert';
      this._broadcastChange();
      this._writeSyncMarker();
    } catch (e) {
      // Re-acquire file handle on InvalidStateError (max 3 retries)
      this._writeRetryCount = (this._writeRetryCount || 0) + 1;
      if (e.name === 'InvalidStateError' && this.dirHandle && this._writeRetryCount <= 3) {
        try {
          const oldName = this.dbFileHandle?.name || 'berichtsheftkontrolle.sqlite';
          this.dbFileHandle = await this._dbDateiHandle(oldName);
          console.log('[Save] direct-write retry ' + this._writeRetryCount + '/3');
          return this.writeDatabaseToFile(force);
        } catch(re) { /* fall through */ }
      }
      if (this._writeRetryCount > 3) {
        console.warn('[Save] Cooldown 30s (direct write)');
        this._saveCooldownUntil = Date.now() + 30000;
      }
      this._writeRetryCount = 0;
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Fehler';
      console.error('Save error:', e);
    }
  },

  // ── Sicherungen ──
  //  Eine 33-MB-Datenbank alle 5 Minuten je Rechner zu sichern war bei drei
  //  Rechnern über 1 GB je Stunde – dazu Safe-Browsing-Nachlesen, Virenscanner
  //  und Serverversionierung. Jetzt: EINE Sicherung je Datenbank und Intervall
  //  (Einstellung backup_intervall_min, Standard 60), komprimiert (gzip über
  //  CompressionStream, etwa Faktor 5). Wer die Sicherung schreibt, entscheidet
  //  das Alter der neuesten Datei im Ordner, nicht die eigene Uhr.
  BACKUP_INTERVALL_MIN: 60,
  BACKUP_LISTE_TAKT_MS: 10 * 60000,   // Ordner höchstens alle 10 min auflisten
  _backupListeZeit: 0,
  _backupNeueste: 0,
  backupIntervallMs() {
    let min = 0;
    try { min = parseInt(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='backup_intervall_min'"), 10); } catch(e) {}
    if (!min || isNaN(min) || min < 5) min = this.BACKUP_INTERVALL_MIN;
    return min * 60000;
  },
  _backupZeitAusName(name) {
    const m = String(name).match(/^backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
    return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : 0;
  },
  _istBackupDatei(name) { return name.startsWith('backup_') && (name.endsWith('.sqlite') || name.endsWith('.sqlite.gz')); },
  async _backupFaellig() {
    if (!this.backupsDirHandle || this._netzWeg || this.offlineModus || this._tabIsPrimary === false) return false;
    // Nie über getaktete oder sehr langsame Leitung (ganze Datenbank hochladen) – das erledigen die Kollegen im Büro
    if (this.getaktet || this._networkQuality === 'very-slow') return false;
    const intervall = this.backupIntervallMs();
    const jetzt = Date.now();
    if (jetzt - this.lastBackupTime < intervall) return false;
    // Neueste Sicherung ALLER Rechner: erst dann auflisten, wenn die eigene
    // Frist abgelaufen ist, und nicht öfter als alle 10 Minuten
    if (jetzt - this._backupListeZeit > this.BACKUP_LISTE_TAKT_MS) {
      this._backupListeZeit = jetzt;
      let neueste = 0;
      try {
        for await (const entry of this.backupsDirHandle.values()) {
          if (entry.kind === 'file' && this._istBackupDatei(entry.name)) neueste = Math.max(neueste, this._backupZeitAusName(entry.name));
        }
      } catch(e) { return false; }
      this._backupNeueste = neueste;
    }
    if (jetzt - this._backupNeueste < intervall) { this.lastBackupTime = Math.max(this.lastBackupTime, this._backupNeueste); return false; }
    return true;
  },
  async _komprimieren(bytes) {
    if (typeof CompressionStream === 'undefined' || typeof Response === 'undefined' || typeof Blob === 'undefined') return null;
    try {
      const strom = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Uint8Array(await new Response(strom).arrayBuffer());
    } catch(e) { return null; }
  },
  async _dekomprimieren(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Dieser Browser kann komprimierte Sicherungen nicht lesen');
    const strom = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(strom).arrayBuffer());
  },
  async createBackup(tag) {
    if (!this.backupsDirHandle || !this.db) return false;
    if (this._netzWeg || this.offlineModus || (this._safeBrowsingBis && Date.now() < this._safeBrowsingBis)) return false;
    const t0 = Date.now();
    let backupName = '';
    try {
      const now = new Date();
      const ts = now.toISOString().replace(/[:.]/g, '-').substring(0, 19);
      // Client-Kürzel im Namen: 2-3 Nutzer sichern in DENSELBEN Ordner – ohne
      // Kürzel überschrieben sich Backups derselben Sekunde gegenseitig.
      const kuerzel = this._getClientId().slice(-4);
      const roh = this.db.export();
      const gz = await this._komprimieren(roh);
      const data = gz || roh;
      backupName = `backup_${ts}_${kuerzel}${tag ? '_' + tag : ''}.sqlite${gz ? '.gz' : ''}`;
      const backupHandle = await this.backupsDirHandle.getFileHandle(backupName, { create: true });
      const writable = await backupHandle.createWritable();
      await writable.write(data);
      await writable.close();
      this.lastBackupTime = Date.now();
      this._backupNeueste = Math.max(this._backupNeueste, this._backupZeitAusName(backupName));
      console.log('Backup erstellt:', backupName);
      BhkSpur.notiere('backup', 'Sicherung schreiben', { ok: true, ms: Date.now() - t0, info: `${Math.round(data.length / 1024)} KB${gz ? ' (gzip aus ' + Math.round(roh.length / 1024) + ' KB)' : ''}${tag ? ', ' + tag : ''}` });
      // Aufbewahrung: 30 Stück GEMEINSAM über alle Nutzer (Namen sortieren
      // chronologisch) – bei stündlicher Sicherung gut ein Tag Historie.
      await this.cleanOldBackups(30);
      return true;
    } catch (e) {
      console.warn('Backup failed:', e);
      BhkSpur.notiere('backup', 'Sicherung schreiben', { ok: false, ms: Date.now() - t0, fehler: e, info: backupName });
      this._verbindungsProblem(e, 'backup');
      return false;
    }
  },

  async cleanOldBackups(keep) {
    if (!this.backupsDirHandle) return;
    try {
      const backups = [];
      for await (const entry of this.backupsDirHandle.values()) {
        if (entry.kind === 'file' && this._istBackupDatei(entry.name)) {
          backups.push(entry.name);
        }
      }
      backups.sort();
      const toDelete = backups.slice(0, Math.max(0, backups.length - keep));
      for (const name of toDelete) {
        await this.backupsDirHandle.removeEntry(name);
      }
    } catch (e) { /* ignore cleanup errors */ }
  },

  async reloadFromFile() {
    if (!this.dbFileHandle) return;
    const file = await this.dbFileHandle.getFile();
    const buf = await file.arrayBuffer();
    const SQL = await App._getSqlJs();
    const alt = this.db;
    this.db = new SQL.Database(new Uint8Array(buf));
    try { alt?.close(); } catch(e) {}
    this.dbLastModified = file.lastModified; this._lastFileSize = file.size;
    // Schema der Arbeitskopie auf Stand bringen – die Disk-Datei kann älter sein
    this.migrateDB();
    // Sync-v3: Die rohe Snapshot-Datei enthält NICHT die Ops aus den Logs.
    // Ohne kompletten Re-Bootstrap wären alle Änderungen seit der letzten
    // Kompaktierung unsichtbar – und die nächste eigene Kompaktierung schriebe
    // diesen veralteten Stand als Snapshot für ALLE Clients.
    if (this._v3Active()) {
      this._v3Ready = false;
      await this._bootstrapV3();
    }
    this.unsavedChanges = this._dirtyOps.length > 0;
    try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
    this.renderCurrentView();
    this.toast('Datenbank neu geladen', 'success');
  },

  async saveDatabase() {
    if (this.demoMode) {
      this.toast('Demo-Modus: Änderungen werden nur im Speicher gehalten', 'warning');
      return;
    }
    await this.mergeAndSave(true);
    await this.createBackup();
    this.toast('Gespeichert + Backup erstellt', 'success');
  },

  startPolling() {
    if (this.demoMode) return;
    this._reconnectAttempts = 0;

    // ── BroadcastChannel: instant sync between tabs in same browser ──
    try {
      this._syncChannel = new BroadcastChannel('bhk-sync');
      this._syncChannel.onmessage = (e) => {
        if (e.data?.type === 'db-saved' && this.db && !this._mergeInProgress) {
          setTimeout(() => { this._v3Active() ? this._pollOplogs() : this._doSyncImport('broadcast'); }, 400);
        }
      };
    } catch(e) {}

    // ── Sync marker polling: adaptive interval based on connection speed ──
    this._syncMarkerHandle = null;
    this._lastSyncVersion = null; // eindeutiges Token, wird beim ersten Marker-Write gesetzt

    this._schedulePoll = () => {
      // Takt aus Netzqualität bzw. Feldmodus (3 s / 10 s / 30 s)
      const interval = this._netzWeg ? 30000 : this._pollIntervallBerechnen();
      this._pollIntervalMs = interval;
      this.pollInterval = setTimeout(async () => {
        if (this._netzWeg && !this.offlineModus) {
          // Netzlaufwerk weg: nur eine leichte Probe, kein Abgleich
          if (!document.hidden && this.dirHandle) await this._netzProbe(false);
          else BhkSpur.uebersprungen('takt', document.hidden ? 'Fenster verdeckt (Netzabriss-Probe ausgesetzt)' : 'kein Ordner');
        } else if (!document.hidden && this.dirHandle && !this._mergeInProgress && !this._appendInProgress && !this._snapshotSchreibt && !this._appendHaengt && !this.offlineModus) {
        // Nie parallel zu einem laufenden Anhängen: Chrome reiht Dateizugriffe
        // auf derselben Freigabe hintereinander – der Abgleich würde nur warten
          if (this._v3Active()) await this._abgleichTakt();
          else await this._pollSyncMarker();
          // Eigene Sperre, deren Freigabe scheiterte, erneut freigeben
          try { await this._sperreAufraeumen(); } catch(e) {}
          // Übersicht, die beim Eintreffen fremder Änderungen nicht neu gezeichnet
          // werden durfte (es wurde gerade getippt), jetzt nachziehen
          try { this._uebersichtNachholen(); } catch(e) {}
        } else if (!this.offlineModus) {
          // Warum kein Abgleich? Der Grund gehört in die Spur – ein verdecktes
          // Fenster oder ein langes Anhängen sah sonst aus wie ein Netzproblem
          BhkSpur.uebersprungen('takt', document.hidden ? 'Fenster verdeckt' : !this.dirHandle ? 'kein Ordner' : this._mergeInProgress ? 'Speichern/Kompaktierung läuft' : this._snapshotSchreibt ? 'Snapshot wird geschrieben' : this._appendHaengt ? 'Anhängen hängt (Freigabe sehr langsam)' : 'Anhängen läuft');
        }
        this._schedulePoll();
      }, interval);
    };
    // Browser meldet Datensparmodus (getaktete Verbindung)? Einmal die Stufe vorschlagen
    try {
      if (navigator.connection && navigator.connection.saveData && this.verbindungsStufe === 'auto' && !this.lsGet('bhk_sparhinweis')) {
        this.lsSet('bhk_sparhinweis', '1');
        this.toast('Der Browser meldet eine getaktete Verbindung – Tipp: Wartung → Verbindung → „Getaktete Verbindung“', 'info');
      }
    } catch(e) {}
    // Sync-v3: erst Snapshot-Meta + Logs einziehen, dann Polling starten
    if (this._v3Active()) {
      this._bootstrapV3().then(() => {
        if (this._ansichtBereit !== false) this._smartRefresh();
        this._schedulePoll();
        this._offlineCachePlanen();
      }).catch(() => this._schedulePoll());
    } else {
      this._schedulePoll();
    }

    // ── Single-Tab-Guard + Crash-Restore ──
    // Web Locks: Erst-Tab pro DB hält ein Browser-Lock. Ein Zweit-Tab derselben
    // DB bekommt es nicht → Warnung + kein Crash-Restore/-Persist (sonst
    // Doppel-Replays und gegenseitiges Überschreiben des Op-Puffers).
    // _startFertig löst ein, sobald Protokolle UND Absturzpuffer eingelesen sind.
    this._startFertig = (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.locks) {
          const gotLock = await new Promise((resolve) => {
            navigator.locks.request('bhk_tab_' + (this.autoLoadedDbName || 'default'), { ifAvailable: true }, (lock) => {
              if (!lock) { resolve(false); return; }
              resolve(true);
              return new Promise(() => {}); // Lock für die Tab-Lebensdauer halten
            }).catch(() => resolve(true));
          });
          if (!gotLock) {
            this._tabIsPrimary = false;
            // Zweit-Tab bekommt eine EIGENE Log-Identität: mit derselben
            // clientId schrieben beide Tabs versetzt in dieselbe Log-Datei
            // (Korruption durch überlappende Positions-Writes), keiner läse
            // die Ops des anderen, und die Rotation des einen löschte die
            // aktive Datei des anderen.
            if (!this._myLogSize && !(this._ownLogUids && this._ownLogUids.size)) {
              this._clientIdCache = this._getClientId() + 't' + Math.random().toString(36).slice(2, 6);
              this._logGen = 0;
            }
            this.toast('Diese Datenbank ist bereits in einem anderen Tab geöffnet – bitte nur in EINEM Tab arbeiten. In dieser Zweit-Registerkarte sind Import und Datenbank-Tools gesperrt.', 'warning');
            try { const ind = document.getElementById('dbStatusIndicator'); if (ind) { ind.innerHTML = '<span class="dot dot-green"></span>Verbunden (Zweit-Tab)'; ind.title = 'Diese Datenbank ist in einem anderen Tab/Fenster zuerst geöffnet worden. Diese Registerkarte kann keinen Snapshot schreiben: kein Import, keine Datenbank-Tools. Andere Tabs schließen und neu laden.'; } } catch(e) {}
          }
        }
      } catch(e) {}
      // Crash-Restore erst NACH dem Bootstrap: vorher ist das uid-Set des
      // eigenen Logs leer, sodass bereits geschriebene Ops ein zweites Mal
      // angehängt und bei allen Clients doppelt angewendet würden.
      if (this._v3Active()) {
        // Bis zu 10 min auf den Bootstrap warten (sehr langsame Leitung). Läuft
        // er dann immer noch, KEIN Restore: mit halb gefülltem _ownLogUids
        // würden bereits geloggte Ops erneut angehängt. Der Puffer bleibt
        // erhalten – _persistDirtyOps führt ihn bis dahin nur zusammen.
        for (let i = 0; i < 6000 && !this._v3Ready; i++) await new Promise(r => setTimeout(r, 100));
        if (this._v3Ready) await this._restoreDirtyOps();
        else console.warn('[SyncV3] Bootstrap nach 10 min nicht fertig – Crash-Restore übersprungen (Puffer bleibt erhalten)');
      } else {
        await this._restoreDirtyOps();
      }
    })();
    // Programmstände vergleichen, sobald der Start durch ist
    if (/^\d{4}-/.test(this.BUILD)) this._startFertig.then(() => setTimeout(() => this.programmStandPruefen('Start'), 5000)).catch(() => {});
  },

  async _pollSyncMarker() {
    try {
      // Read the tiny sync marker file (~50 bytes)
      const syncDir = this.bhkDirHandle || this.dirHandle;
      const syncName = 'sync' + (this.autoLoadedDbName ? '_' + this.autoLoadedDbName.replace(/\.sqlite$|\.db$/,'') : '');
      const handle = await syncDir.getFileHandle(syncName, { create: false });
      const file = await handle.getFile();
      const text = await file.text();
      const marker = JSON.parse(text);

      // Connection OK
      if (this._reconnectAttempts > 0) {
        this._reconnectAttempts = 0;
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
      }
      if (!this._syncReady) this._syncReady = true;

      // Check if another user saved (version changed)
      if (marker.v && marker.v !== this._lastSyncVersion) {
        console.log(`[Sync] Marker: v${marker.v} von ${marker.u} (lokal: v${this._lastSyncVersion})`);
        this._lastSyncVersion = marker.v;
        await this._doSyncImport('marker');
      }
    } catch(e) {
      // sync marker doesn't exist yet or read error → fall back to file size check
      if (e.name === 'NotFoundError') {
        // First run or other user hasn't saved yet – write our own marker
        this._writeSyncMarker();
        return;
      }
      this._reconnectAttempts++;
      if (this._reconnectAttempts > 5) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Getrennt';
      }
    }
  },

  // Write sync marker after each save (~50 bytes, fast even on network)
  // v ist ein eindeutiges Token (nicht der per-Client saveCount!) – zwei Clients
  // mit gleichem Zählerstand würden sonst gegenseitige Saves übersehen.
  async _writeSyncMarker() {
    if (!this.dirHandle) return;
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      const syncName = 'sync' + (this.autoLoadedDbName ? '_' + this.autoLoadedDbName.replace(/\.sqlite$|\.db$/,'') : '');
      const handle = await syncDir.getFileHandle(syncName, { create: true });
      const writable = await handle.createWritable();
      const token = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const marker = { v: token, t: new Date().toISOString(), u: KontrolleHandler?.activePruefer || '?' };
      await writable.write(JSON.stringify(marker));
      await writable.close();
      this._lastSyncVersion = token;
    } catch(e) { /* non-critical – polling still works via DB file */ }
  },

  // ── Lock file: prevents concurrent writes on slow connections ──
  _lockFileName: null,
  _lockNonce: null,
  // Windows/SMB: Chromium meldet InvalidStateError („state had changed since
  // it was read from disk"), wenn sein Metadaten-Cache zu einem Zugriffspunkt
  // nicht mehr zur Platte passt – typisch, nachdem ein Kollege die Datei durch
  // seine Kompaktierung ersetzt hat. Derselbe Zugriffspunkt bleibt danach
  // DAUERHAFT unbrauchbar; nur ein frisch aus dem Verzeichnis geholter heilt das.
  _istZustandsFehler(e) {
    if (!e) return false;
    const m = String(e.message || '');
    return e.name === 'InvalidStateError' || /state had changed since it was read from disk|state cached in an interface object/i.test(m);
  },
  async _handlesNeuHolen() {
    if (!this.dirHandle) return false;
    let ok = false;
    try { this.bhkDirHandle = await this.dirHandle.getDirectoryHandle('_bhk', { create: true }); ok = true; } catch(e) {}
    try { if (this.bhkDirHandle) this.backupsDirHandle = await this.bhkDirHandle.getDirectoryHandle('backups', { create: true }); } catch(e) {}
    try { this.dbDirHandle = await this.dirHandle.getDirectoryHandle('Datenbanken', { create: false }); } catch(e) {}
    const name = (this.dbFileHandle && this.dbFileHandle.name) || this.autoLoadedDbName;
    if (name) {
      // NUR in dem Ordner suchen, aus dem die Datenbank geladen wurde. Vorher
      // stand der Hauptordner an erster Stelle: lag dort eine gleichnamige
      // alte Kopie (die Auswahl blendet sie aus!), wechselte der Rechner nach
      // einem Cache-Fehler still auf diese Kopie – kompaktierte hinein,
      // während die Kollegen Datenbanken/… lasen. snapmeta (gemeinsam) und
      // Snapshot-Datei passten nicht mehr zusammen: Änderungen kamen nie an,
      // Vollabgleich und Neuladen halfen nicht, beide Puffer waren leer.
      for (const d of this._dbOrdnerKandidaten()) {
        try { this.dbFileHandle = await d.getFileHandle(name, { create: false }); ok = true; break; } catch(e) {}
      }
    }
    // Erst glauben, wenn die Datei damit auch WIRKLICH lesbar ist. Ist der
    // Ordner-Zugriffspunkt selbst veraltet, liefert er nur neue, ebenso tote
    // Kinder – dann hilft nur noch ein Neuladen der Seite.
    if (ok && this.dbFileHandle) {
      try { await this.dbFileHandle.getFile(); }
      catch(e) { console.warn('[SyncV3] Zugriffspunkt auch nach dem Neuholen unbrauchbar:', e.message); return false; }
    }
    if (ok) console.warn('[SyncV3] Datei-Zugriffspunkte nach Cache-Fehler neu geholt');
    BhkSpur.notiere('heilung', 'Zugriffspunkte neu geholt', { ok, fehler: ok ? null : 'Ordner-Zugriffspunkt selbst veraltet', art: ok ? '' : 'zustand' });
    return ok;
  },
  // ── Zentrale Selbstheilung nach einem Windows-Dateicache-Fehler ──
  //  Der Fehler trifft nicht nur die Kompaktierung, sondern JEDEN Schreibweg
  //  (Positionsdateien, Sicherungen, Probe). Deshalb an einer Stelle: höchstens
  //  einmal je Minute die Zugriffspunkte erneuern. Hilft das dreimal in Folge
  //  nicht, ist der Ordner-Zugriffspunkt selbst tot – dann EINMAL deutlich
  //  sagen, dass nur Neuladen hilft, statt still weiter zu scheitern.
  _zustandFehler: 0,
  _letzteHeilung: 0,
  async _zustandHeilen(quelle) {
    this._zustandFehler++;
    if (Date.now() - this._letzteHeilung < 60000) { BhkSpur.uebersprungen('heilung', `Heilung ausgesetzt (${quelle}, zuletzt vor unter 1 min)`); return false; }
    this._letzteHeilung = Date.now();
    let ok = false;
    try { ok = await this._handlesNeuHolen(); } catch(e) { ok = false; }
    if (ok) { this._zustandFehler = 0; return true; }
    if (this._zustandFehler >= 3) this._neuladenHinweis(quelle);
    return false;
  },
  _neuladenHinweis(quelle) {
    if (this._neuladenNoetig) return;
    this._neuladenNoetig = true;
    console.warn('[SyncV3] Zugriff auf das Netzlaufwerk veraltet (' + (quelle || '') + ') – nur Neuladen hilft');
    try {
      if (document.getElementById('neuladenBanner')) return;
      const b = document.createElement('div');
      b.id = 'neuladenBanner';
      b.setAttribute('role', 'alert');
      b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:9999;background:var(--clr-amber);color:#fff;padding:10px 14px;border-radius:10px;box-shadow:var(--shadow-md);font-size:13px;display:flex;gap:10px;align-items:center;max-width:90vw';
      const t = document.createElement('span');
      t.textContent = 'Der Zugriff auf das Netzlaufwerk ist veraltet (Windows-Dateicache). Änderungen werden nicht mehr sicher gespeichert.';
      b.appendChild(t);
      const knopf = document.createElement('button');
      knopf.className = 'btn btn-sm';
      knopf.style.cssText = 'background:#fff;color:var(--clr-text);border:none;white-space:nowrap';
      knopf.textContent = 'Seite neu laden';
      knopf.onclick = () => location.reload();
      b.appendChild(knopf);
      document.body.appendChild(b);
    } catch(e) {}
  },

  _lockErrorCount: 0,
  // Nonce einer eigenen Sperre, deren Freigabe fehlgeschlagen ist
  _lockVerwaist: null,
  _sperrHalter() {
    const p = (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || this.currentUser || '';
    return p ? `${p} (Rechner ${this._getClientId().slice(-4)})` : `Rechner ${this._getClientId().slice(-4)}`;
  },
  _lockName() { return 'lock' + (this.autoLoadedDbName ? '_' + this.autoLoadedDbName.replace(/\.sqlite$|\.db$/, '') : ''); },
  // Grund der letzten verweigerten Kompaktierung (für Meldungen und Datenbank-Tools)
  _compactGrund: '',
  _compactAbgelehnt(grund) { this._compactGrund = grund; console.warn('[SyncV3] Kompaktierung nicht möglich: ' + grund); return false; },
  async _acquireLock() {
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      if (!syncDir) return true;
      const lockName = this._lockName();
      try {
        // create:true statt create:false: Der Windows-Redirector cacht "Datei
        // nicht vorhanden" (FileNotFoundCacheLifetime, 5 s). Ein create:false-
        // Lookup lieferte dann NotFound, obwohl der Kollege die Sperre gerade
        // angelegt hatte – beide hielten das Lock. OPEN_ALWAYS geht immer zum
        // Server; eine leere Datei gilt als "frei".
        const existing = await syncDir.getFileHandle(lockName, { create: true });
        const file = await existing.getFile();
        const text = await file.text();
        if (!text.trim()) throw new Error('leer');
        const lock = JSON.parse(text);
        // EIGENE Sperre? Nach einem fehlgeschlagenen Schreibversuch (z.B. Safe
        // Browsing) kann die Freigabe scheitern – die Datei bleibt liegen und
        // blockierte uns 150 s lang selbst. Trägt sie unsere Kennung, gehört
        // sie uns: sofort übernehmen statt auf die Staleness zu warten.
        const eigene = lock.n && (lock.n === this._lockNonce || lock.n === this._lockVerwaist);
        if (eigene) {
          console.warn('[SyncV3] Eigene, nicht freigegebene Sperre übernommen');
        } else {
          // Staleness MUSS größer sein als der maximale Write-Timeout (120s),
          // sonst wird ein legitimer langsamer Save als "stale" übernommen.
          // Zwei Signale: eingebetteter Client-Timestamp UND Datei-mtime (Server-Uhr).
          // Nur stehlen wenn BEIDE stale sind – schützt gegen Clock-Skew des Schreibers.
          // Serverzeit: mit der eigenen, 30 min vorgehenden Uhr galt jede frische
          // Sperre des Kollegen als veraltet und wurde übernommen
          const ageEmbedded = this._serverJetzt() - new Date(lock.t).getTime();
          const ageMtime = this._serverJetzt() - file.lastModified;
          if (Math.min(ageEmbedded, ageMtime) < 150000) {
            this._lockErrorCount = 0;
            this._lockInfo = { von: lock.u || '?', alterS: Math.round(Math.min(ageEmbedded, ageMtime) / 1000), t: lock.t || '' };
            BhkSpur.notiere('sperre', 'Sperre belegt', { ok: true, info: `von ${this._lockInfo.von}, seit ${this._lockInfo.alterS} s` });
            return false;
          }
        }
      } catch(e) { /* no lock file or unreadable → proceed */ }
      const nonce = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      const handle = await syncDir.getFileHandle(lockName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify({ u: this._sperrHalter(), t: new Date(this._serverJetzt()).toISOString(), n: nonce }));
      await writable.close();
      // Verify: hat UNSER Write gewonnen? (check-then-create ist nicht atomar)
      // Doppel-Verify mit Zufalls-Wartezeit: Verify #1 fängt "anderer schrieb vor uns",
      // die Jitter-Pause + Verify #2 fängt "anderer schreibt gerade nach uns" –
      // sonst können auf langsamem SMB BEIDE Nutzer das Lock gleichzeitig halten.
      for (let v = 0; v < 2; v++) {
        // Zweite Prüfung erst nach 1,2–2,0 s: länger als die Metadaten-Caches
        // des SMB-Clients, damit ein gleichzeitig schreibender Kollege sicher
        // sichtbar ist. Kompaktierungen sind selten – die Wartezeit ist egal.
        if (v === 1) await new Promise(r => setTimeout(r, 1200 + Math.floor(Math.random() * 800)));
        try {
          const verify = await syncDir.getFileHandle(lockName, { create: false });
          const vLock = JSON.parse(await (await verify.getFile()).text());
          if (vLock.n && vLock.n !== nonce) { this._lockErrorCount = 0; this._lockInfo = { von: vLock.u || '?', alterS: 0, t: vLock.t || '' }; return false; } // anderer User war schneller
        } catch(e) {}
      }
      this._lockFileName = lockName;
      this._lockNonce = nonce;
      this._lockVerwaist = null;
      this._lockErrorCount = 0;
      BhkSpur.notiere('sperre', 'Sperre gesetzt', { ok: true, nurStat: true });
      return true;
    } catch(e) {
      // Fail-CLOSED: bei Fehlern im Lock-Mechanismus NICHT einfach ohne Lock
      // schreiben (Datenverlust-Risiko). Erst nach 3 Fehlversuchen in Folge
      // notfalls ohne Lock weitermachen, damit Speichern nie dauerhaft blockiert.
      this._lockErrorCount++;
      BhkSpur.notiere('sperre', 'Sperre setzen', { ok: false, fehler: e, info: `${this._lockErrorCount}. Fehler` });
      if (this._lockErrorCount >= 3) {
        console.warn('[Lock] Mechanismus fehlgeschlagen (' + this._lockErrorCount + 'x) – fahre ohne Lock fort:', e.message);
        return true;
      }
      if (this._istZustandsFehler(e) && !this._lockHandleRetry) {
        this._lockHandleRetry = true;
        try { if (await this._handlesNeuHolen()) { this._lockErrorCount = Math.max(0, this._lockErrorCount - 1); return await this._acquireLock(); } }
        finally { this._lockHandleRetry = false; }
      }
      console.warn('[Lock] Fehler beim Acquire – Save wird verschoben:', e.message);
      return false;
    }
  },
  // Heartbeat: Lock-Timestamp auffrischen (vor langer Schreibphase), damit
  // ein legitimer langsamer Save nicht durch die 150s-Staleness gestohlen wird.
  async _refreshLock() {
    if (!this._lockFileName || !this._lockNonce) return false;
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      if (!syncDir) return false;
      const handle = await syncDir.getFileHandle(this._lockFileName, { create: true });
      // Fremde Sperre nie überschreiben: hat ein Kollege unsere als veraltet
      // übernommen, ist sie weg – der Aufrufer prüft vor dem Schreiben mit _lockNochMeins
      try {
        const text = await (await handle.getFile()).text();
        if (text.trim()) { const l = JSON.parse(text); if (l.n && l.n !== this._lockNonce) { BhkSpur.notiere('sperre', 'Herzschlag: Sperre inzwischen fremd', { ok: false, info: l.u || '?' }); return false; } }
      } catch(e) {}
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify({ u: this._sperrHalter(), t: new Date(this._serverJetzt()).toISOString(), n: this._lockNonce }));
      await writable.close();
      return true;
    } catch(e) { return false; /* best effort */ }
  },
  async _releaseLock() {
    if (!this._lockFileName) return;
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      if (syncDir) {
        // Nur löschen wenn der Lock noch UNS gehört (Ownership-Check)
        try {
          const h = await syncDir.getFileHandle(this._lockFileName, { create: false });
          const lock = JSON.parse(await (await h.getFile()).text());
          if (!lock.n || lock.n === this._lockNonce) {
            await syncDir.removeEntry(this._lockFileName);
            this._lockVerwaist = null;
          }
        } catch(e) {
          // Ownership nicht verifizierbar (z.B. Safe-Browsing-Fehler) → NICHT
          // löschen, ein fremdes Lock bliebe sonst ungeschützt. Stattdessen die
          // eigene Kennung merken: _acquireLock erkennt die Sperre dann als
          // unsere und übernimmt sie sofort, und _sperreAufraeumen versucht die
          // Freigabe im Abgleich-Takt erneut.
          this._lockVerwaist = this._lockNonce;
          this._lockVerwaistDatei = this._lockFileName;
        }
      }
    } catch(e) { /* ignore */ }
    this._lockFileName = null;
    this._lockNonce = null;
  },

  // Freigabe einer eigenen Sperre nachholen, deren Löschen fehlgeschlagen ist
  async _sperreAufraeumen() {
    if (!this._lockVerwaist || this._compactInProgress) return false;
    const syncDir = this.bhkDirHandle || this.dirHandle;
    if (!syncDir || this._netzWeg || this.offlineModus) return false;
    try {
      const name = this._lockVerwaistDatei || this._lockName();
      const h = await syncDir.getFileHandle(name, { create: false });
      const lock = JSON.parse(await (await h.getFile()).text());
      if (lock.n && lock.n !== this._lockVerwaist) { this._lockVerwaist = null; return false; } // inzwischen fremd
      await syncDir.removeEntry(name);
      this._lockVerwaist = null;
      console.log('[SyncV3] Verwaiste eigene Sperre nachträglich freigegeben');
      return true;
    } catch(e) { return false; }
  },

  // ── Pre-write version check (closes TOCTOU window) ──
  async _readMarkerToken() {
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      if (!syncDir) return null;
      const syncName = 'sync' + (this.autoLoadedDbName ? '_' + this.autoLoadedDbName.replace(/\.sqlite$|\.db$/,'') : '');
      const handle = await syncDir.getFileHandle(syncName, { create: false });
      const file = await handle.getFile();
      const marker = JSON.parse(await file.text());
      return marker.v || null;
    } catch(e) { return null; }
  },
  async _checkMarkerChanged() {
    const token = await this._readMarkerToken();
    return !!(token && token !== this._lastSyncVersion);
  },

  // ── Network quality tracking ──
  _updateNetworkQuality() {
    // Speichern UND Abgleich fließen ein (ein Abgleich hat viele Round-Trips,
    // deshalb ×3 gewichtet). Schwellen so, dass 3-Sekunden-Abgleiche nur bei
    // wirklich schneller Leitung laufen.
    const dur = Math.max(this._lastSaveDurationMs || 0, this._lastAppendMs || 0, (this._lastPollMs || 0) * 3);
    const prev = this._networkQuality;
    if (dur < 1500) this._networkQuality = 'good';
    else if (dur < 5000) this._networkQuality = 'slow';
    else this._networkQuality = 'very-slow';
    if (this._networkQuality !== prev) {
      console.log(`[Network] Quality: ${prev} → ${this._networkQuality} (${(dur/1000).toFixed(1)}s)`);
      if (this._networkQuality === 'very-slow' && !this.feldmodus && !this._feldmodusHinweis) {
        this._feldmodusHinweis = true;
        this.toast('Sehr langsame Verbindung – Tipp: Wartung → Verbindung → „Langsame Leitung“ oder „Getaktete Verbindung“ (oder offline weiterarbeiten)', 'warning');
      }
    }
    this._updateNetworkUI();
  },
  _updateNetworkUI() {
    const el = document.getElementById('networkQuality');
    if (!el) return;
    if (this.offlineModus) {
      el.style.display = '';
      el.innerHTML = `<span style="color:var(--clr-amber)">Offline · ${this._dirtyOps.length + (this._opsInFlight || []).length} Änderungen lokal</span>`;
    } else if (this._netzWeg) {
      el.style.display = '';
      el.innerHTML = `<span style="color:var(--clr-red)">Netzlaufwerk nicht erreichbar · ${this._dirtyOps.length + (this._opsInFlight || []).length} lokal</span>`;
    } else if (this.feldmodus) {
      el.style.display = '';
      el.innerHTML = `<span style="color:var(--clr-blue)" title="${this.verbindungsText()}: Abgleich alle ${(this._pollIntervalMs / 1000).toFixed(0)} s, Speichern gebündelt (${Math.round(this.appendMindestabstandMs() / 1000)} s)">${this.verbindungsText()}</span>`;
    } else if (this._networkQuality === 'good') {
      el.style.display = 'none';
    } else {
      el.style.display = '';
      const dur = (this._lastSaveDurationMs / 1000).toFixed(0);
      const poll = (this._pollIntervalMs / 1000).toFixed(0);
      if (this._networkQuality === 'slow') {
        el.innerHTML = `<span style="color:var(--clr-amber)">Langsame Verbindung (${dur}s) · Polling ${poll}s · Backup alle 15 Min</span>`;
      } else {
        el.innerHTML = `<span style="color:var(--clr-red)">Sehr langsame Verbindung (${dur}s) · Polling ${poll}s · Backup alle 30 Min</span>`;
      }
    }
  },

  // ── IndexedDB: persist dirty ops across tab close / crash ──
  _getIDB() {
    return new Promise((resolve, reject) => {
      if (this._idbHandle) { resolve(this._idbHandle); return; }
      const req = indexedDB.open('bhk_sync', 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('dirtyOps')) d.createObjectStore('dirtyOps', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('snapshot')) d.createObjectStore('snapshot', { keyPath: 'id' }); // lokaler Stand für den Offline-Start
      };
      req.onsuccess = () => { this._idbHandle = req.result; resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  },
  // Crash-Store-Key pro Datenbank – zwei DBs (oder zwei Tabs verschiedener DBs)
  // dürfen sich nicht denselben Op-Puffer teilen (Replay in die falsche DB!)
  _idbOpsKey() { return 'ops_' + (this.autoLoadedDbName || 'default'); },
  async _persistDirtyOps() {
    if (this._tabIsPrimary === false) return; // Zweit-Tab überschreibt nicht den Puffer des Erst-Tabs
    if (this.demoMode) return;                // Demo: nichts zurückzuholen
    try {
      const db = await this._getIDB();
      const key = this._idbOpsKey();
      const tx = db.transaction('dirtyOps', 'readwrite');
      const store = tx.objectStore('dirtyOps');
      // Auch Ops sichern, die gerade in einem (evtl. hängenden) Append stecken:
      // _saveV3 nimmt sie per splice aus _dirtyOps – ohne _opsInFlight würde
      // dieser Persist sie aus dem Crash-Puffer löschen, bevor der Append
      // bestätigt ist. ts/seq mitschreiben, sonst bekämen die Ops beim
      // Wiederherstellen einen FRISCHEN Zeitstempel und gewännen fälschlich
      // Last-Write-Wins gegen zwischenzeitliche Änderungen der Kollegen.
      const alle = [...(this._opsInFlight || []), ...this._dirtyOps];
      const neu = alle.map(o => ({uid: o.uid, ts: o.ts, seq: o.seq, sql: o.sql, params: o.params, ...(o.zwang ? { zwang: 1 } : {})}));
      const schreiben = (ops, ts) => {
        store.delete('ops'); // Legacy-Key aufräumen
        if (ops.length > 0) store.put({ id: key, ops, ts });
        else store.delete(key);
      };
      if (this._restoreFertigFuer === key) { schreiben(neu, Date.now()); return; }
      // Der Puffer der vorigen Sitzung ist noch NICHT zurückgeholt: nie
      // überschreiben, sondern zusammenführen. Vorher vernichtete jede
      // Änderung vor dem Ende des Starts (auch eine automatische) alles, was
      // ein Absturz oder ein Offline-Tag hinterlassen hatte.
      if (!neu.length) return;
      const req = store.get(key);
      req.onsuccess = () => {
        const alt = (req.result && req.result.ops) || [];
        const bekannt = new Set(alt.map(o => o.uid).filter(Boolean));
        schreiben([...alt, ...neu.filter(o => !o.uid || !bekannt.has(o.uid))], Date.now());
      };
    } catch(e) { /* IndexedDB not available – non-critical */ }
  },
  // Für welche Datenbank der Absturzpuffer in dieser Sitzung schon zurückgeholt
  // ist (Schlüssel aus _idbOpsKey) – erst danach darf er überschrieben werden
  _restoreFertigFuer: null,
  async _restoreDirtyOps() {
    if (this._tabIsPrimary === false) return; // Zweit-Tab: kein Crash-Restore (Doppel-Replay)
    try {
      const db = await this._getIDB();
      const tx = db.transaction('dirtyOps', 'readonly');
      const store = tx.objectStore('dirtyOps');
      const key = this._idbOpsKey();
      const req = store.get(key);
      await new Promise((fertig) => { req.onerror = () => fertig(); req.onsuccess = () => { try {
        const record = req.result;
        this._restoreFertigFuer = key;
        // 7 Tage statt 1 Stunde: Ein Netzausfall am Feierabend + zugeklappter
        // Laptop ließ den Puffer sonst am nächsten Morgen still verfallen.
        // Die Ops tragen ihren Original-Zeitstempel – Last-Write-Wins ordnet
        // sie korrekt hinter zwischenzeitliche Änderungen der Kollegen ein.
        if (record && record.ops && record.ops.length > 0 && Date.now() - record.ts < 30 * 86400000) {
          // Sync-v3: Ops, die bereits im eigenen Log stehen, nicht erneut puffern
          const offen = this._ownLogUids
            ? record.ops.filter(o => !o.uid || !this._ownLogUids.has(o.uid))
            : record.ops;
          // Während des Starts angefallene Ops stehen schon in _dirtyOps (und
          // seit der Zusammenführung auch im Puffer) – nicht doppelt aufnehmen
          const da = new Set([...(this._opsInFlight || []), ...this._dirtyOps].map(o => o.uid).filter(Boolean));
          for (let i = offen.length - 1; i >= 0; i--) if (offen[i].uid && da.has(offen[i].uid)) offen.splice(i, 1);
          if (!offen.length) return;
          this._applyRestoredOps(offen);
          this._dirtyOps = [...offen, ...this._dirtyOps];
          this.unsavedChanges = true;
          this.toast(`↻ ${offen.length} nicht-gespeicherte Änderung(en) aus vorheriger Sitzung wiederhergestellt`, 'info');
          this.scheduleAutoSave();
        }
      } finally { fertig(); } }; });
    } catch(e) { /* IndexedDB not available */ }
  },
  // Wiederhergestellte Ops LOKAL nachspielen: die Arbeitskopie wurde beim Start
  // frisch vom Snapshot geladen und enthält diese Änderungen noch NICHT (sie
  // standen nur im Speicherpuffer der abgebrochenen Sitzung). Ohne Replay
  // blieben sie bis zum nächsten Neustart unsichtbar – und eine Kompaktierung
  // schriebe den Snapshot ohne die Zeilen, obwohl die Log-Offsets sie als
  // enthalten markieren: endgültiger Verlust. Doppelt vorhandene INSERTs
  // scheitern an UNIQUE und werden übersprungen (unkritisch).
  _applyRestoredOps(ops) {
    let n = 0;
    const cid = this._getClientId();
    const seit = this._offlineSeit || 0;
    // Ein Schub in einer Transaktion (ein wiederhergestellter Import hat Tausende Ops)
    let sp = false; try { this.db.run('SAVEPOINT bhk_restore'); sp = true; } catch(e) {}
    for (const o of ops) {
      const op = { sql: o.sql, params: o.params, ts: o.ts, c: cid, seq: o.seq };
      // Konflikt: dieselbe Zeile/Spalte wurde von einem Kollegen geändert,
      // während ich offline war – egal wer gewinnt, das gehört angezeigt
      try {
        const sig = seit ? this._opSignatur(o.sql, o.params) : null;
        if (sig) {
          const eintrag = this._rowStamps && this._rowStamps.get(sig.table + '|' + sig.key);
          if (eintrag) {
            const fremd = sig.cols.map(c => eintrag[c]).filter(st => st && st.c && st.c !== cid && st.ts >= seit - 60000);
            if (fremd.length) {
              const f = fremd.sort((a, b) => b.ts - a.ts)[0];
              const verloren = !!(o.ts && this._lwwSkip(op));
              this._konflikte.push({ table: sig.table, key: sig.key, cols: sig.cols, meinTs: o.ts || 0, fremdTs: f.ts, fremdC: f.c, gewinner: verloren ? 'kollege' : 'ich' });
            }
          }
        }
      } catch(e) {}
      if (o.ts && this._lwwSkip(op)) continue;
      const sqlR = o.ts ? this._zeitDefaultsEinfrieren(o.sql, this._lokalZeit(o.ts)) : o.sql;
      try { this._opAusfuehren({ sql: sqlR, params: o.params || [], ts: o.ts, c: cid, seq: o.seq, zwang: o.zwang || !o.ts }, (q, p) => this.db.run(q, p)); n++; this._notiereStamp(o.sql, o.params, o.ts, cid, o.seq); }
      catch(e) { console.warn('[Restore] Op nicht anwendbar:', e.message, (o.sql || '').slice(0, 60)); }
    }
    if (sp) { try { this.db.run('RELEASE bhk_restore'); } catch(e) {} }
    if (n) {
      try { this._entdoppleWiedervorlagen(); } catch(e) {}
      try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
      try { this._smartRefresh(); } catch(e) {}
    }
    return n;
  },

  // ── Position file system (no DB lock needed!) ──
  // Each prüfer writes _bhk/pos-{name}.json (~80 bytes) on every student switch
  // All prüfers read each other's files during poll
  _otherPositions: [],
  _posWriteWarnCount: 0,

  // seit = Zeitpunkt, seit dem der Prüfer auf DIESEM Azubi steht (bleibt bei
  // Heartbeats erhalten; ts ist nur die Frische der Datei). Daraus entscheidet
  // die Gegenseite, wer bei gleichzeitigem Einstieg Vorrang hat.
  // bereich = {von, bis} (1-basierte Nummern in der Terminliste): „Ich nehme
  // #1–20" – die Kollegen überspringen diesen Bereich beim Weiterschalten.
  async _writePositionFile(pruefer, terminId, schuelerId, schuelerName, seit, bereich, versuch = 0) {
    if (!this.dirHandle || this._netzWeg || this.offlineModus) return;
    // Mindestabstand (langsam 10 s, getaktet 60 s): nur der letzte Stand wird nachgeschrieben
    const abstand = this.posMindestabstandMs();
    if (!versuch && abstand > 0) {
      const rest = (this._posZuletzt || 0) + abstand - Date.now();
      if (rest > 0) {
        this._posAusstehend = [pruefer, terminId, schuelerId, schuelerName, seit, bereich];
        if (!this._posTimer) this._posTimer = setTimeout(() => { this._posTimer = null; const a = this._posAusstehend; this._posAusstehend = null; if (a) this._writePositionFile(...a); }, rest);
        return;
      }
    }
    this._posZuletzt = Date.now();
    const posDir = this.bhkDirHandle || this.dirHandle;
    const safeName = pruefer.replace(/[^a-zA-Z0-9äöüÄÖÜß]/g, '_');
    try {
      const handle = await posDir.getFileHandle('pos-' + safeName + '.json', { create: true });
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify({ p: pruefer, t: terminId, s: schuelerId, n: schuelerName, ts: Date.now(), seit: seit || Date.now(), b: bereich && bereich.von ? [bereich.von, bereich.bis] : null }));
      await writable.close();
      await this._zeigerAntippen('position');
    } catch(e) {
      // Veralteter Zugriffspunkt: einmal erneuern und genau einmal wiederholen
      if (!versuch && this._istZustandsFehler(e) && await this._zustandHeilen('Positionsdatei')) {
        return this._writePositionFile(pruefer, terminId, schuelerId, schuelerName, seit, bereich, 1);
      }
      BhkSpur.notiere('position', 'Positionsdatei schreiben', { ok: false, fehler: e, info: versuch ? 'auch nach Heilung' : '' });
      if (this._posWriteWarnCount < 3) {
        console.warn('[Pos] Write failed:', e.message);
        this._posWriteWarnCount++;
      }
    }
  },

  async _readPositionFiles(myPruefer, handles) {
    if (!this.dirHandle) return;
    const posDir = this.bhkDirHandle || this.dirHandle;
    const positions = [];
    const now = Date.now();
    try {
      const quelle = handles ? handles.map(h => [h.name, h]) : posDir;
      for await (const [name, handle] of quelle) {
        if (!name.startsWith('pos-') || !name.endsWith('.json')) continue;
        try {
          const file = await handle.getFile();
          const data = JSON.parse(await file.text());
          if (data.p && data.p !== myPruefer && data.ts && (now - data.ts < 15 * 60 * 1000)) {
            positions.push({ pruefer: data.p, terminId: data.t, schuelerId: data.s, schuelerName: data.n, seit: new Date(data.seit || data.ts).toISOString(),
              bereich: Array.isArray(data.b) && data.b.length === 2 ? { von: data.b[0], bis: data.b[1] } : null });
          }
        } catch(e) { /* skip unreadable files */ }
      }
    } catch(e) { /* directory iteration failed */ }
    this._otherPositions = positions;
  },

  async _deletePositionFile(pruefer) {
    if (!this.dirHandle) return;
    const posDir = this.bhkDirHandle || this.dirHandle;
    const safeName = pruefer.replace(/[^a-zA-Z0-9äöüÄÖÜß]/g, '_');
    try {
      await posDir.removeEntry('pos-' + safeName + '.json');
      await this._zeigerAntippen('position');
    } catch(e) { /* file may not exist */ }
  },

  // Actual import: reads full DB, merges, refreshes UI
  async _doSyncImport(source) {
    if (!this.dbFileHandle || !this.dirHandle || this._mergeInProgress) return;
    const t0 = Date.now();
    try {
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Sync…';
      const handle = await this.dirHandle.getFileHandle(this.dbFileHandle.name, { create: false });
      const file = await handle.getFile();
      const buf = await file.arrayBuffer();
      const readMs = Date.now() - t0;
      // Use sync-import read time to also gauge network speed
      if (readMs > 5000) {
        this._lastSaveDurationMs = Math.max(this._lastSaveDurationMs, readMs);
        this._updateNetworkQuality();
      }
      const SQL = await App._getSqlJs();
      const diskDb = new SQL.Database(new Uint8Array(buf));
      this._importChangeCount = 0;
      this._importFromDisk(diskDb);
      diskDb.close();
      this.dbLastModified = file.lastModified;
      this._lastFileSize = file.size;

      if (this._importChangeCount > 0) {
        console.log(`[Sync:${source}] ${this._importChangeCount} Änderungen importiert`);
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green" style="animation:syncPulse 0.6s"></span>Sync ✓';
        setTimeout(() => {
          const el = document.getElementById('dbStatusIndicator');
          if (el) el.innerHTML = '<span class="dot dot-green"></span>Verbunden';
        }, 2000);
        this._smartRefresh();
      } else {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
      }
    } catch(e) {
      console.warn(`[Sync:${source}] Import-Fehler:`, e.message);
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
    }
  },

  // Notify other tabs in the same browser that we saved
  _broadcastChange() {
    try {
      if (this._syncChannel) {
        this._syncChannel.postMessage({ type: 'db-saved', time: Date.now() });
      }
    } catch(e) { /* BroadcastChannel may be closed */ }
  },

  // Try to re-establish file access
  async tryReconnect() {
    document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Verbinde…';
    try {
      // First try: re-acquire file handle from directory (fixes InvalidStateError)
      if (this.dirHandle && this.dbFileHandle?.name) {
        try {
          this.dbFileHandle = await this._dbDateiHandle(this.dbFileHandle.name);
          const file = await this.dbFileHandle.getFile();
          this._reconnectAttempts = 0;
          this._saveRetryCount = 0; this._saveCooldownUntil = null;
          this._hideOfflineBanner();
          this.dbLastModified = file.lastModified; this._lastFileSize = file.size;
          document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
          // Only show toast if last reconnect message was >5 min ago
          if (!this._lastReconnectToast || (Date.now() - this._lastReconnectToast > 300000)) {
            this.toast('Verbindung wiederhergestellt', 'success');
            this._lastReconnectToast = Date.now();
          }
          // Retry pending saves
          if (this._dirtyOps.length > 0) setTimeout(() => this.doAutoSave(), 500);
          return;
        } catch(e) { /* fall through to next method */ }
      }
      // Second try: just re-read the file (handle may still be valid for reading)
      if (this.dbFileHandle) {
        try {
          const file = await this.dbFileHandle.getFile();
          this._reconnectAttempts = 0;
          this._saveRetryCount = 0; this._saveCooldownUntil = null;
          this._hideOfflineBanner();
          this.dbLastModified = file.lastModified; this._lastFileSize = file.size;
          document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Verbunden';
          if (!this._lastReconnectToast || (Date.now() - this._lastReconnectToast > 300000)) {
            this.toast('Verbindung wiederhergestellt', 'success');
            this._lastReconnectToast = Date.now();
          }
          return;
        } catch(e) { /* fall through */ }
      }
    } catch(e) {}
    try {
      // Third try: re-validate stored directory handle
      const stored = await this.restoreDirHandle();
      if (stored) {
        const perm = await stored.requestPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          this.dirHandle = stored;
          await this.enableWriteAccess();
          this._reconnectAttempts = 0;
          this._saveRetryCount = 0; this._saveCooldownUntil = null;
          this._hideOfflineBanner();
          this.toast('Ordner-Zugriff wiederhergestellt', 'success');
          return;
        }
      }
    } catch(e) {}
    // All failed
    this.toast('Verbindung konnte nicht hergestellt werden. Bitte Ordner erneut freigeben.', 'error');
    document.getElementById('btnGrantAccess').style.display = '';
  },

  _reconnectAttempts: 0,

  // Auto-import other prüfer's changes without losing our own
  _importChangeCount: 0,

  /**
   * Smart UI refresh after importing other user's changes
   * - Skips refresh if user is actively typing
   * - Preserves scroll position
   * - On Kontrolle: lightweight badge/status update only
   * - Shows subtle sync pulse
   */
  _smartRefresh() {
    // Don't interrupt active editing
    const active = document.activeElement;
    // Das Suchfeld der Übersicht zählt nicht: renderUebersicht erhält dort Text,
    // Fokus und Schreibmarke – sonst hielte ein stehendes Suchfeld fremde Änderungen auf
    const isEditing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT') && active.id !== 'uebSuche';
    let neuGezeichnet = false;

    if (this.currentView === 'kontrolle') {
      if (KontrolleHandler._viewMode === 'uebersicht' && !isEditing) {
        KontrolleHandler._uebNachholen = false;
        KontrolleHandler.renderUebersicht();
        neuGezeichnet = true;
      } else if (KontrolleHandler._viewMode === 'uebersicht') {
        // Beim Tippen nicht neu zeichnen, aber merken: der nächste Abgleich-Takt
        // holt es nach (vorher blieb die Übersicht bis zur nächsten fremden
        // Änderung auf dem alten Stand – z. B. ohne die Klasse des Kollegen)
        KontrolleHandler._uebNachholen = true;
      } else if (KontrolleHandler._viewMode === 'einzeln') {
        // Update quick-nav status (lock indicators, other prüfer positions)
        try { KontrolleHandler._updateQuickNavStatus(); } catch(e) {}
        // Update the "andere Prüfer" indicator in the header
        try { KontrolleHandler._updateAnderePrueferBar(); } catch(e) {}
        // Hat ein Kollege GENAU DIESEN Azubi geändert (gleicher Termin, KW-Raster,
        // Ergebnis)? Dann die Durchsicht neu zeichnen, sobald hier nicht getippt
        // wird – sonst arbeitete man auf einem veralteten Raster weiter.
        try {
          const s = KontrolleHandler.currentSchuelerList && KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex];
          if (s && this._betroffeneAzubis && this._betroffeneAzubis.has(s.id) && !isEditing) {
            KontrolleHandler.renderSchueler();
            neuGezeichnet = true;
            this.toast(`Ein Kollege hat ${s.nachname}, ${s.vorname} gerade geändert – Ansicht aktualisiert`, 'info');
          }
        } catch(e) {}
      }
      // Termin selbst geändert (Abschluss, Status, Nachbereitung durch einen
      // Kollegen)? Terminzeile und Fortschrittskarte nachziehen – die Op trägt
      // keinen Azubi und löste bisher nichts aus
      try {
        if (this._betroffeneTermine && KontrolleHandler.currentTerminId && this._betroffeneTermine.has(KontrolleHandler.currentTerminId)) {
          if (KontrolleHandler._terminZeileAuffrischen) KontrolleHandler._terminZeileAuffrischen();
          if (KontrolleHandler._viewMode === 'einzeln' && !isEditing && !neuGezeichnet) KontrolleHandler.renderSchueler();
        }
      } catch(e) {}
      // Beim Tippen NICHT vergessen, was der Kollege geändert hat: der nächste
      // Abgleich holt das Neuzeichnen nach (vorher wurde die Menge immer geleert)
      if (!isEditing) { if (this._betroffeneAzubis) this._betroffeneAzubis.clear(); if (this._betroffeneTermine) this._betroffeneTermine.clear(); }
    } else if (!isEditing) {
      const mc = document.getElementById('mainContent');
      const scrollY = mc ? mc.scrollTop : 0;
      this.renderCurrentView();
      if (mc) requestAnimationFrame(() => { mc.scrollTop = scrollY; });
    }

    this.updateBadges();
  },

  _uebersichtNachholen() {
    if (typeof KontrolleHandler === 'undefined' || !KontrolleHandler._uebNachholen) return false;
    if (this.currentView !== 'kontrolle' || KontrolleHandler._viewMode !== 'uebersicht') { KontrolleHandler._uebNachholen = false; return false; }
    const active = document.activeElement;
    if (active && active.id !== 'uebSuche' && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return false;
    KontrolleHandler._uebNachholen = false;
    const mc = document.getElementById('mainContent');
    const scrollY = mc ? mc.scrollTop : 0;
    KontrolleHandler.renderUebersicht();
    if (mc) { try { requestAnimationFrame(() => { mc.scrollTop = scrollY; }); } catch(e) { mc.scrollTop = scrollY; } }
    return true;
  },

  // ── Rückgängig aus Vorher/Nachher-Bild (Raster, Ergebnis, Sammelaktionen) ──
  // Eine Eingabe in der Durchsicht ändert oft mehr als ein Feld: „geprüft bis
  // hier“ füllt alle Wochen davor, „In Ordnung“ setzt Pflichtteile, Wochen und
  // Wiedervorlagen. Jeder Weg baute sein Rückgängig selbst und vergaß etwas
  // (ein versehentliches F galt danach als „behoben“, die grünen Wochen
  // blieben stehen, Wiederholen legte keine Wiedervorlage an). Jetzt wird vor
  // und nach der Änderung ein Bild der betroffenen Zeilen genommen; Rückgängig
  // und Wiederholen schreiben genau die Unterschiede zurück. Was ein Kollege
  // inzwischen geändert hat, bleibt stehen (Vergleich je Spalte).
  // ziele: [{ keId, sid }], fn: die Änderung selbst, danach: neu zeichnen
  UNDO_OHNE: new Set(['id', 'geaendert_am', 'geaendert_von', 'erstellt_am', 'fehltage_gesamt']),
  _undoBild(ziele) {
    const b = new Map();
    const setze = (key, r) => b.set(key, r);
    [...new Set(ziele.map(z => Number(z.sid)).filter(Boolean))].forEach(sid => {
      this.query('SELECT * FROM kw_status WHERE schueler_id=?', [sid]).forEach(r => setze(`kw_status|${sid}|${r.ausbildungsjahr}|${r.kalenderwoche}`, r));
      this.query('SELECT * FROM wiedervorlagen WHERE schueler_id=?', [sid]).forEach(r => setze(`wiedervorlagen|${r.id}`, r));
    });
    [...new Set(ziele.map(z => Number(z.keId)).filter(Boolean))].forEach(id => {
      const ke = this.query('SELECT * FROM kontrollergebnisse WHERE id=?', [id])[0];
      if (ke) setze(`kontrollergebnisse|${id}`, ke);
      this.query('SELECT * FROM kw_maengel WHERE kontrollergebnis_id=?', [id]).forEach(r => setze(`kw_maengel|${id}|${r.ausbildungsjahr}|${r.kalenderwoche}`, r));
    });
    return b;
  },
  _undoUnterschiede(vor, nach) {
    const liste = [], gleich = (a, b) => (a ?? '') === (b ?? '');
    new Set([...vor.keys(), ...nach.keys()]).forEach(key => {
      const alt = vor.get(key) || null, neu = nach.get(key) || null;
      const spalten = Object.keys(alt || neu).filter(c => !this.UNDO_OHNE.has(c) && (!alt || !neu || !gleich(alt[c], neu[c])));
      if (alt && neu && !spalten.length) return;
      if (!alt && key.startsWith('kontrollergebnisse|')) return; // Bögen legt das Rückgängig nicht an und nicht weg
      liste.push({ key, alt, neu, spalten });
    });
    return liste;
  },
  // geprueft_kws: nur die Wochen dieses Schritts herausnehmen bzw. wieder aufnehmen
  _undoWochenliste(ist, von, zu) {
    const lies = (t) => { try { return JSON.parse(t || '{}') || {}; } catch(e) { return {}; } };
    const I = lies(ist), V = lies(von), Z = lies(zu), pos = kw => kw >= 36 ? kw - 36 : kw + 18;
    new Set([...Object.keys(I), ...Object.keys(V), ...Object.keys(Z)]).forEach(aj => {
      const v = V[aj] || [], z = Z[aj] || [];
      const neu = [...new Set([...(I[aj] || []).filter(k => !v.includes(k) || z.includes(k)), ...z.filter(k => !v.includes(k))])];
      if (neu.length) I[aj] = neu.sort((a, b) => pos(a) - pos(b)); else delete I[aj];
    });
    return JSON.stringify(I);
  },
  _undoAnwenden(liste, von, nach, ziele) {
    const gleich = (a, b) => (a ?? '') === (b ?? '');
    const codes = new Map(); // sid → geänderte Mängel-Codes
    let bemOffen = false;
    const rang = d => d.key.startsWith('kontrollergebnisse|') ? 1 : 0;
    [...liste].sort((a, b) => rang(a) - rang(b)).forEach(d => {
      const teile = d.key.split('|'), tab = teile[0], ziel = d[nach], start = d[von];
      const wo = tab === 'kw_status' ? 'schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?'
        : tab === 'kw_maengel' ? 'kontrollergebnis_id=? AND ausbildungsjahr=? AND kalenderwoche=?' : 'id=?';
      const wp = teile.slice(1).map(Number);
      const ist = this.query(`SELECT * FROM ${tab} WHERE ${wo}`, wp)[0] || null;
      if (tab === 'kw_status') {
        const c = new Set([...(d.alt?.maengel_codes || '').split(','), ...(d.neu?.maengel_codes || '').split(',')].filter(Boolean));
        if (!codes.has(wp[0])) codes.set(wp[0], new Set());
        c.forEach(x => codes.get(wp[0]).add(x));
      }
      if (!ziel) {
        if (!ist || !d.spalten.every(c => gleich(ist[c], start[c]))) return; // inzwischen geändert → stehen lassen
        if (tab === 'wiedervorlagen') this.run('DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id=?', wp);
        this.run(`DELETE FROM ${tab} WHERE ${wo}`, wp);
        return;
      }
      if (!ist) {
        const sp = Object.keys(ziel).filter(c => c !== 'geaendert_am' && (c !== 'id' || tab === 'wiedervorlagen'));
        const konflikt = tab === 'kw_status' ? 'schueler_id,ausbildungsjahr,kalenderwoche' : tab === 'kw_maengel' ? 'kontrollergebnis_id,ausbildungsjahr,kalenderwoche' : '';
        const upd = sp.filter(c => c !== 'id' && !konflikt.split(',').includes(c)).map(c => `${c}=excluded.${c}`).join(', ');
        this.run(`INSERT INTO ${tab} (${sp.join(',')}) VALUES (${sp.map(() => '?').join(',')})${konflikt ? ` ON CONFLICT(${konflikt}) DO UPDATE SET ${upd}` : ''}`, sp.map(c => ziel[c]));
        return;
      }
      const setz = [];
      d.spalten.forEach(c => {
        if (tab === 'kontrollergebnisse' && c === 'geprueft_kws') { setz.push([c, this._undoWochenliste(ist[c], start && start[c], ziel[c])]); return; }
        if (start ? gleich(ist[c], start[c]) : !ist[c]) { if (!gleich(ist[c], ziel[c])) setz.push([c, ziel[c]]); }
        else if (c === 'bemerkung' && tab === 'kontrollergebnisse') bemOffen = true;
      });
      if (!setz.length) return;
      const zeit = tab === 'kontrollergebnisse' ? ", geaendert_am=datetime('now','localtime'), geaendert_von=?" : tab === 'wiedervorlagen' ? ", geaendert_am=datetime('now','localtime')" : '';
      const wer = tab === 'kontrollergebnisse' ? [(typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || this.currentUser || ''] : [];
      this.run(`UPDATE ${tab} SET ${setz.map(([c]) => c + '=?').join(', ')}${zeit} WHERE ${wo}`, [...setz.map(x => x[1]), ...wer, ...wp]);
    });
    if (typeof KontrolleHandler === 'undefined') return;
    ziele.forEach(z => {
      if (!z.keId || !z.sid) return;
      try { if (KontrolleHandler.autoUpdateFehltage) KontrolleHandler.autoUpdateFehltage(z.sid, z.keId); } catch(e) {}
      // Eigener Text seither ergänzt: ihn behalten, nur die automatischen Zeilen nachführen
      const c = codes.get(Number(z.sid));
      if (bemOffen && c && c.size) { try { KontrolleHandler.autoHinweiseCodesNachziehen(z.keId, z.sid, [...c]); } catch(e) {} }
    });
  },
  undoSchritt(label, ziele, fn, danach) {
    const vor = this._undoBild(ziele);
    const erg = fn();
    const d = this._undoUnterschiede(vor, this._undoBild(ziele));
    if (d.length && typeof UndoManager !== 'undefined') {
      const fertig = typeof danach === 'function' ? danach : () => {};
      UndoManager.push(label, () => { this._undoAnwenden(d, 'neu', 'alt', ziele); fertig(); }, () => { this._undoAnwenden(d, 'alt', 'neu', ziele); fertig(); });
    }
    return erg;
  },

  markDirty() {
    this.unsavedChanges = true;
    if (this.offlineModus) {
      // Offline: nur lokal puffern (IndexedDB), Anzeige mit Zähler
      const n = this._dirtyOps.length + (this._opsInFlight || []).length;
      const el = document.getElementById('dbStatusIndicator');
      if (el) el.innerHTML = `<span class="dot dot-amber"></span>Offline · ${n} lokal`;
      try { this._updateNetworkUI(); this._offlineBannerAktualisieren(); } catch(e) {}
      this._persistBald();
      return;
    }
    if (!this.dbFileHandle && !this.demoMode) {
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-amber"></span>Nur-Lesen';
      if (!this._writeAccessPrompted) {
        this._writeAccessPrompted = true;
        this.toast('Für das automatische Speichern bitte einmalig den Ordner freigeben', 'warning', 15000, { label: 'Ordner freigeben', tun: () => this.grantFolderAccess() });
      }
      return;
    }
    this.scheduleAutoSave();
    // Absturzpuffer SOFORT, nicht erst nach 5 s: Ein Hänger oder Absturz in
    // diesen Sekunden verlor sonst genau die letzten Eingaben.
    this._persistBald();
  },
  // Absturzpuffer schreiben, ohne parallele Läufe: läuft gerade einer, wird
  // danach genau einmal nachgeschrieben (viele Eingaben → ein Nachlauf).
  _persistLaeuft: false,
  _persistErneut: false,
  _persistBald() {
    if (this._persistLaeuft) { this._persistErneut = true; return; }
    this._persistLaeuft = true;
    Promise.resolve().then(() => this._persistDirtyOps()).catch(() => {}).then(() => {
      this._persistLaeuft = false;
      if (this._persistErneut) { this._persistErneut = false; this._persistBald(); }
    });
  },
  // Ein Berichtsheft ist fertig, der Azubi wechselt, der Termin schließt:
  // nicht auf die Wartezeit des Auto-Save vertrauen, sondern jetzt anhängen.
  // Rückgabe: true = alles auf dem Netzlaufwerk (oder nichts offen).
  async sofortSpeichern(quelle) {
    if (this.demoMode || !this.db) return true;
    if (this.autoSaveTimer) { clearTimeout(this.autoSaveTimer); this.autoSaveTimer = null; }
    try { await this._persistDirtyOps(); } catch(e) {}
    if (!this._dirtyOps.length && !(this._opsInFlight && this._opsInFlight.length)) return true;
    if (!this.dbFileHandle || this.offlineModus || this._netzWeg) return false;
    const t0 = Date.now();
    const n = this._dirtyOps.length;
    try { await this.mergeAndSave(); } catch(e) {}
    const ok = this._dirtyOps.length === 0 && !this._appendInProgress;
    BhkSpur.notiere('anhaengen', 'Sofort schreiben', { ok, ms: Date.now() - t0, info: `${quelle || ''}${quelle ? ', ' : ''}${n} Änderung(en)`, nurStat: ok, fehler: ok ? null : `noch ${this._dirtyOps.length} Änderung(en) offen`, art: ok ? '' : 'offen' });
    return ok;
  },
  // Welche Azubis haben Änderungen, die noch nicht auf dem Netzlaufwerk sind?
  _ungesichertAzubis: new Set(),
  azubiGesichert(sid) { return !this._ungesichertAzubis.has(Number(sid)); },
  _azubiAusOp(sql, params) {
    try {
      const sig = this._opSignatur(sql, params);
      let sid = null;
      if (sig) { const m = sig.key.match(/(?:^|\|)schueler_id:(\d+)/); if (m) sid = parseInt(m[1]); }
      if (sid == null && /schueler_id/i.test(sql || '')) {
        const pi = this._paramIndexForColumn(sql, 'schueler_id');
        if (pi >= 0 && params && pi < params.length) sid = parseInt(params[pi]);
      }
      if (sid == null && /^\s*UPDATE\s+schueler\s+SET/i.test(sql || '')) {
        const pi = this._paramIndexForColumn(sql, 'id');
        if (pi >= 0 && params && pi < params.length) sid = parseInt(params[pi]);
      }
      return sid != null && !isNaN(sid) ? sid : null;
    } catch(e) { return null; }
  },
  // Liste der wartenden Änderungen (Klick auf den Speicherstatus in der Kopfzeile)
  wartendeAenderungenDialog() {
    const offen = [...(this._opsInFlight || []), ...(this._dirtyOps || [])];
    const tabellen = {};
    const sids = new Set();
    let aeltester = 0;
    offen.forEach(o => {
      const m = String(o.sql || '').match(/^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_]+)/i);
      const t = m ? m[1].toLowerCase() : '?';
      tabellen[t] = (tabellen[t] || 0) + 1;
      const sid = o.sid != null ? o.sid : this._azubiAusOp(o.sql, o.params);
      if (sid != null) sids.add(sid);
      if (o.ts && (!aeltester || o.ts < aeltester)) aeltester = o.ts;
    });
    const namen = [...sids].slice(0, 30).map(id => { const s = this.query('SELECT nachname, vorname FROM schueler WHERE id=?', [id])[0]; return s ? `${s.nachname}, ${s.vorname}` : 'Azubi ' + id; });
    const TAB = { kw_status: 'Wochenzeilen', kontrollergebnisse: 'Kontrollergebnisse', wiedervorlagen: 'Wiedervorlagen', schueler: 'Azubis', kontrolltermine: 'Termine', kw_maengel: 'KW-Mängel', durchsicht_snapshots: 'Durchsichts-Snapshots', schueler_bemerkungen: 'Bemerkungen', einstellungen: 'Einstellungen' };
    const zustand = this.offlineModus ? 'Offline-Modus: Änderungen werden beim Wiederverbinden zusammengeführt'
      : this._netzWeg ? 'Netzlaufwerk nicht erreichbar – Änderungen bleiben im Absturzpuffer dieses Rechners'
      : this._appendHaengt ? `Netzlaufwerk sehr langsam – ein Schreibvorgang hängt seit ${Math.round((Date.now() - (this._appendHaengtSeit || Date.now())) / 1000)} s, nächster Versuch folgt automatisch`
      : this._netzLangsam ? `Netzlaufwerk sehr langsam – nächster Versuch in bis zu ${Math.round(this.langsamWartezeitMs() / 1000)} s`
      : this._appendInProgress ? 'Anhängen läuft gerade…'
      : !this.dbFileHandle ? 'Kein Datenbank-Ordner verbunden'
      : (this._saveRetryCount ? `${this._saveRetryCount} Fehlversuch(e) in Folge – nächster Versuch automatisch` : 'Verbunden');
    const zuletzt = document.getElementById('dbLastSaved') ? document.getElementById('dbLastSaved').textContent : '';
    this.openModal(offen.length ? `⏳ ${offen.length} Änderung(en) warten` : '✓ Alles auf dem Netzlaufwerk', `
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
        Jede Eingabe liegt sofort im Absturzpuffer dieses Rechners (übersteht Tab-Absturz und Neustart) und wird gebündelt nach ${Math.round(this.appendMindestabstandMs() / 1000) < 2 ? '1,5 s' : Math.round(this.appendMindestabstandMs() / 1000) + ' s'} (${this.verbindungsText()}) an das Protokoll auf dem Netzlaufwerk angehängt. Beim Abschluss eines Berichtshefts, beim Azubi-Wechsel und beim Verlassen der Kontrolle sofort.
      </div>
      <div style="font-size:13px"><strong>Zustand:</strong> ${esc(zustand)}${zuletzt ? ` · letztes Schreiben ${esc(zuletzt)}` : ''}</div>
      ${offen.length ? `
        <div style="font-size:13px;margin-top:6px"><strong>Wartend:</strong> ${offen.length} Änderung(en)${aeltester ? `, älteste von ${esc(new Date(aeltester).toLocaleTimeString('de-DE'))}` : ''}</div>
        <ul style="font-size:12px;margin:4px 0 0 18px">${Object.entries(tabellen).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<li>${n} × ${esc(TAB[t] || t)}</li>`).join('')}</ul>
        ${namen.length ? `<div style="font-size:12px;margin-top:6px"><strong>Betroffene Azubis:</strong> ${esc(namen.join(' · '))}${sids.size > 30 ? ` … (+${sids.size - 30})` : ''}</div>` : ''}
      ` : `<div style="font-size:12px;color:var(--clr-text-light);margin-top:6px">Keine wartenden Änderungen.</div>`}
      ${this._compactGrund ? `<div style="font-size:12px;color:var(--clr-amber);margin-top:8px">Kompaktierung: ${esc(this._compactGrund)}</div>` : ''}`,
      `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
       ${this.demoMode ? '' : `<button class="btn btn-secondary" onclick="App.closeModal();App.offlineUmschalten()" title="${this.offlineModus ? 'Zurück ans Netzlaufwerk und zusammenführen' : 'Ohne Netzlaufwerk weiterarbeiten – Änderungen werden später zusammengeführt'}">${this.offlineModus ? '↻ Wiederverbinden & zusammenführen' : '⇅ Offline weiterarbeiten'}</button>`}
       ${offen.length ? `<button class="btn btn-secondary" onclick="App.exportOpPuffer()" title="Wartende Änderungen als Datei sichern (Notausgang)">Änderungen als Datei</button>
       <button class="btn btn-primary" onclick="App.closeModal();App.sofortSpeichern('von Hand').then(ok=>App.toast(ok?'Alle Änderungen auf dem Netzlaufwerk':'Noch nicht alles geschrieben – Versuch läuft weiter','' + (ok?'success':'warning')))">Jetzt schreiben</button>` : ''}`);
  },

  // ── Query helpers ──
  query(sql, params = []) {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  },
  // ═══ Sync-v2: global eindeutige IDs + Natural-Key-Replay + Tombstones ═══
  // Tabellen, deren INSERTs eine clientseitig vergebene, global eindeutige ID
  // bekommen. Ohne das vergeben zwei Clients bei parallelen INSERTs dieselbe
  // AUTOINCREMENT-ID für verschiedene Zeilen → Replays/FKs treffen falsche Zeilen.
  ID_TABLES: new Set(['kontrolltermine','kontrollergebnisse','wiedervorlagen','wiedervorlage_notizen',
    'durchsicht_snapshots','ausbildungsphasen','schueler_bemerkungen','schueler_dateien',
    'schueler','betriebe','ausbilder','klassen','berufsschulen','aenderungslog',
    // Ohne globale IDs vergeben zwei Rechner beim gleichzeitigen Anlegen
    // dieselbe Nummer; ein späteres "WHERE id=?" trifft dann beim Kollegen die
    // falsche Zeile (Mängel landeten beim falschen Azubi, Löschungen beim
    // falschen Prüfer/Jahrgang).
    'kw_maengel','pruefer','abschlussjahrgaenge','import_historie','bhk_papierkorb']),
  // Natürliche Schlüssel: Replay-Adressierung (statt divergenter ids) + Tombstone-Keys
  NATURAL_KEYS: {
    kontrollergebnisse: ['kontrolltermin_id','schueler_id'],
    kw_status: ['schueler_id','ausbildungsjahr','kalenderwoche'],
    kw_maengel: ['kontrollergebnis_id','ausbildungsjahr','kalenderwoche'],
    kontrolltermin_klassen: ['kontrolltermin_id','klasse_id'],
    kontrolltermin_schueler: ['kontrolltermin_id','schueler_id'],
  },
  // Tabellen mit Lösch-Propagation (Tombstones verhindern Re-Import gelöschter Zeilen)
  TOMBSTONE_TABLES: new Set(['kontrolltermine','kontrollergebnisse','kw_status','kw_maengel',
    'wiedervorlagen','wiedervorlage_notizen','durchsicht_snapshots','ausbildungsphasen',
    'schueler_bemerkungen','schueler_dateien','schueler',
    'kontrolltermin_klassen','kontrolltermin_schueler']),
  _lastNewId: 0,
  // Zeitbasierte INTEGER-Kennung, monoton je Client: Sekunde × ID_JE_SEKUNDE +
  // Zufall (bis 2^53 reicht das bis ins Jahr 2112). Vorher galt Millisekunde ×
  // 1000 + Zufall 0…999: Legte ein Rechner viele Zeilen in EINER Millisekunde an
  // (Termin mit 300 Azubis → 300 fortlaufende Nummern), deckte er bis zu einem
  // Drittel des Millisekunden-Fensters ab; traf ein Kollege in dieselbe
  // Millisekunde, bekam er mit hoher Wahrscheinlichkeit dieselbe Nummer. Sein
  // INSERT scheiterte bei allen anderen still an UNIQUE („Zeile bereits
  // vorhanden“) – die Zeile fehlte dort für immer (Stresstest: eine von 66
  // Einfügungen verloren). Zwei Millionen Nummern je Sekunde statt tausend je
  // Millisekunde: Überlappung nur noch, wenn zwei Rechner in derselben Sekunde
  // gemeinsam über zwei Millionen Zeilen anlegen. Neue Nummern liegen über allen
  // alten, „ORDER BY id“ (jüngste Wiedervorlage, jüngster Snapshot) bleibt gültig.
  ID_JE_SEKUNDE: 2000000,
  newId() {
    let id = Math.floor(Date.now() / 1000) * this.ID_JE_SEKUNDE + Math.floor(Math.random() * this.ID_JE_SEKUNDE);
    if (id <= this._lastNewId) id = this._lastNewId + 1;
    this._lastNewId = id;
    return id;
  },
  _newUid() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); },
  // Streng monoton steigende Sequenznummer pro Client. Zusammen mit dem
  // Erfassungs-Zeitstempel legt sie die Anwendungsreihenfolge beim Empfänger
  // eindeutig fest – ein Zufalls-Tiebreaker zerstörte sonst die Reihenfolge
  // innerhalb einer Millisekunde (INSERT nach UPDATE → Änderung ging verloren).
  _opSeq: 0,
  _nextSeq() { return ++this._opSeq; },
  // Lamport-Uhr: Ops werden empfängerseitig nach ts sortiert. Eine nachgehende
  // Windows-Uhr ließe kausal SPÄTERE eigene Ops vor bereits gesehenen fremden
  // einsortieren – deshalb stempelt ein Client nie hinter das Maximum dessen,
  // was er von anderen gesehen hat (_maxSeenTs wird in _applyOps gepflegt).
  _maxSeenTs: 0,
  // Uhrversatz dieses Rechners zum Dateiserver (Server − lokal, ms). Ops
  // werden mit SERVERZEIT gestempelt: Ging die Uhr eines Rechners 30 Minuten
  // vor, gewann er jeden Konflikt um dasselbe Feld – auch gegen eine Änderung,
  // die der Kollege erst später (und in Kenntnis seiner) gemacht hatte; die
  // Lamport-Uhr schützt nur, wenn die fremde Op vorher gesehen wurde. Der
  // Versatz wird nach jedem gelungenen Anhängen aus der Änderungszeit des
  // eigenen Protokolls gelernt (Median der letzten Messungen) und auch von der
  // Schreibprobe des Verbindungstests gespeist.
  _uhrVersatzMs: 0,
  _uhrVersatzProben: null,
  _uhrVersatzGemessen: 0,
  UHRVERSATZ_WARNUNG_MS: 5 * 60000,
  _uhrVersatzLernen(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || Math.abs(ms) > 7 * 86400000) return this._uhrVersatzMs;
    if (!this._uhrVersatzProben) this._uhrVersatzProben = [];
    this._uhrVersatzProben.push(ms);
    if (this._uhrVersatzProben.length > 5) this._uhrVersatzProben.shift();
    const s = [...this._uhrVersatzProben].sort((a, b) => a - b);
    const median = s[Math.floor(s.length / 2)];
    // Kleine Abweichungen (Dateisystem-Auflösung, Latenz) sind kein Versatz
    this._uhrVersatzMs = Math.abs(median) < 2000 ? 0 : median;
    this._uhrVersatzGemessen = Date.now();
    if (Math.abs(this._uhrVersatzMs) >= this.UHRVERSATZ_WARNUNG_MS && !this._uhrVersatzGewarnt) {
      this._uhrVersatzGewarnt = true;
      const min = Math.round(Math.abs(this._uhrVersatzMs) / 60000);
      const richtung = this._uhrVersatzMs > 0 ? 'nach' : 'vor';
      BhkSpur.notiere('netz', 'Uhrversatz erkannt', { ok: false, fehler: `Uhr dieses Rechners geht etwa ${min} min ${richtung}`, art: 'zustand' });
      try { this.toast(`Die Uhr dieses Rechners geht etwa ${min} Minuten ${richtung}. Änderungen werden mit der Zeit des Dateiservers gestempelt; bitte die Uhr per Domäne synchronisieren lassen.`, 'warning'); } catch(e) {}
    }
    return this._uhrVersatzMs;
  },
  _serverJetzt() { return Date.now() + (this._uhrVersatzMs || 0); },
  // Versatz beim Start messen (Probedatei schreiben, Änderungszeit lesen,
  // löschen): Die ersten eigenen Ops sollen schon Serverzeit tragen – ein
  // einziger Stempel aus einer vorgehenden Uhr hebt sonst über die Lamport-
  // Regel die Zeitbasis ALLER Rechner an, bis die echte Zeit ihn einholt.
  async _uhrVersatzMessen(quelle = 'start') {
    const dir = this._syncDirV3();
    if (!dir) return null;
    const name = 'probe_' + this._dbSlug() + '_' + this._getClientId() + '.txt';
    const t0 = Date.now();
    try {
      const h = await dir.getFileHandle(name, { create: true });
      const w = await h.createWritable();
      await w.write('bhk-uhr ' + t0);
      await w.close();
      const f = await (await dir.getFileHandle(name, { create: false })).getFile();
      const versatz = f.lastModified - Date.now();
      try { await dir.removeEntry(name); } catch(e) {}
      this._uhrVersatzLernen(versatz);
      BhkSpur.notiere('probe', 'Uhrversatz messen', { ok: true, ms: Date.now() - t0, info: `${quelle}: ${Math.round(versatz / 1000)} s`, nurStat: Math.abs(versatz) < 2000 });
      return versatz;
    } catch(e) {
      try { await dir.removeEntry(name); } catch(_) {}
      BhkSpur.notiere('probe', 'Uhrversatz messen', { ok: false, ms: Date.now() - t0, fehler: e });
      return null;
    }
  },
  _stampTs() {
    const t = this._serverJetzt();
    return t > (this._maxSeenTs || 0) ? t : (this._maxSeenTs || 0) + 1;
  },
  _frozenNow() {
    const d = new Date(this._serverJetzt());
    const p2 = (n) => String(n).padStart(2, '0');
    return {
      local: this._zeitText(d),
      utc: `${d.getUTCFullYear()}-${p2(d.getUTCMonth()+1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`,
    };
  },
  // 'YYYY-MM-DD HH:MM:SS' in Ortszeit – dasselbe Format wie datetime('now','localtime')
  _zeitText(d) {
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  },
  _lokalZeit(ts) { return this._zeitText(new Date(ts)); },
  // ── Zeit-Vorgaben in INSERTs einfrieren ──
  // Spalten wie kontrollergebnisse.geaendert_am haben DEFAULT datetime('now',
  // 'localtime'). Fehlt die Spalte im INSERT, füllt SQLite sie auf JEDEM
  // Rechner mit dessen Uhr zum Zeitpunkt des Ausführens – beim Kollegen also
  // später, beim Neuladen (Nachspielen aus dem Protokoll) mit der Uhrzeit des
  // Neuladens. Die Rückfallregel von Last-Write-Wins ohne Stempel vergleicht
  // genau diese Spalte mit dem eingefrorenen Zeitpunkt einer späteren
  // Änderung und verwarf sie dann: Das Ergebnis eines Kontrollergebnisses kam
  // beim Kollegen nie an und verschwand beim Urheber nach dem Neuladen.
  // Deshalb bekommt jeder INSERT in diese Tabellen die fehlenden Zeitspalten
  // als festen Wert – beim Schreiben (Serverzeit) und beim Nachspielen alter
  // Protokollzeilen (Zeit der Op), damit jede Wiederholung dasselbe ergibt.
  ZEIT_DEFAULTS: {
    kontrollergebnisse: ['erstellt_am', 'geaendert_am'],
    wiedervorlagen: ['erstellt_am', 'geaendert_am'],
    durchsicht_snapshots: ['erstellt_am'],
    wiedervorlage_notizen: ['erstellt_am'],
    schueler_bemerkungen: ['erstellt_am'],
  },
  _zeitDefaultsEinfrieren(sql, lokal) {
    try {
      const m = sql.match(/^\s*INSERT(?:\s+OR\s+\w+)?\s+INTO\s+([A-Za-z_]+)\s*\(([^)]*)\)\s*VALUES\s*\(/i);
      if (!m) return sql;
      const spalten = this.ZEIT_DEFAULTS[m[1].toLowerCase()];
      if (!spalten) return sql;
      const cols = m[2].split(',').map(c => c.trim().toLowerCase());
      const fehlend = spalten.filter(c => !cols.includes(c));
      if (!fehlend.length) return sql;
      // Ende des ersten VALUES-Tupels suchen (Klammertiefe)
      let depth = 1, i = m.index + m[0].length;
      for (; i < sql.length && depth > 0; i++) { if (sql[i] === '(') depth++; else if (sql[i] === ')') depth--; }
      if (depth !== 0) return sql;
      const ende = i - 1; // Index der schließenden Klammer
      if (/^\s*,/.test(sql.slice(i))) return sql; // mehrzeiliges VALUES – nicht anfassen
      const kopfEnde = m.index + m[0].length - m[0].match(/\)\s*VALUES\s*\($/i)[0].length; // vor „) VALUES (“
      const wert = fehlend.map(() => `'${lokal}'`).join(',');
      return sql.slice(0, kopfEnde) + ',' + fehlend.join(',') + sql.slice(kopfEnde, ende) + ',' + wert + sql.slice(ende);
    } catch(e) { return sql; }
  },
  // VALUES-Inhalt (erstes Tupel) aus einem INSERT extrahieren
  _valuesContent(sql) {
    const m = sql.match(/VALUES\s*\(/i);
    if (!m) return null;
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    for (; i < sql.length && depth > 0; i++) {
      if (sql[i] === '(') depth++;
      else if (sql[i] === ')') depth--;
    }
    return depth === 0 ? sql.slice(start, i - 1) : null;
  },
  // Kommasplit auf Klammer-Tiefe 0 (respektiert datetime('now') etc.)
  _splitTokens(str) {
    const tokens = []; let depth = 0, cur = '';
    for (const ch of str) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { tokens.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) tokens.push(cur.trim());
    return tokens;
  },
  // Param-Index einer Spalte in einem Statement (INSERT-Spaltenliste oder "col=?")
  _paramIndexForColumn(sql, col) {
    const mIns = sql.match(/INSERT[^(]*\(([^)]*)\)\s*VALUES\s*\(/i);
    if (mIns) {
      const cols = mIns[1].split(',').map(c => c.trim().toLowerCase());
      const ci = cols.indexOf(col);
      if (ci < 0) return -1;
      const content = this._valuesContent(sql);
      if (!content) return -1;
      const tokens = this._splitTokens(content);
      if (ci >= tokens.length || tokens[ci] !== '?') return -1;
      // ALLE Platzhalter vor der Spalte zählen – auch die in einem Subselect
      // wie (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND
      // schueler_id=?), das _rewriteKeRef einsetzt. Vorher zählten nur reine
      // „?“-Token: bei Wiedervorlagen und Archiv-Snapshots galt dadurch die
      // Termin-Kennung als Azubi (Speicherstatus, bhk.pruefen, Auffrischen).
      return tokens.slice(0, ci).reduce((n, t) => n + (t.match(/\?/g) || []).length, 0);
    }
    // Wortgrenze: „id=?“ darf nicht „klasse_id=?“ treffen (sonst zeigte der
    // Speicherstatus den falschen Azubi als „wird geschrieben“)
    const re = new RegExp('(^|[^A-Za-z0-9_])' + col + '\\s*=\\s*\\?', 'i');
    const m = sql.match(re);
    if (!m) return -1;
    const idx = m.index + m[1].length;
    return (sql.slice(0, idx).match(/\?/g) || []).length;
  },
  /**
   * Bereitet eine Schreib-Op für lokale Ausführung + Replay vor:
   * - injiziert explizite newId() in INSERTs auf ID_TABLES
   * - friert datetime('now') im Replay-Op ein (Replay-Divergenz)
   * - schreibt UPDATE/DELETE "WHERE id=?" auf kontrollergebnisse/kw_status
   *   im Replay-Op auf den natürlichen Schlüssel um (id-divergenzfest)
   * - erfasst Tombstones für DELETEs / räumt Tombstones bei Re-INSERT
   */
  _prepareOp(sql, params) {
    const out = { sql, params: [...params], opSql: sql, opParams: [...params], pre: [], post: [] };
    const now = this._frozenNow();
    // Auch LOKAL einfrieren (Serverzeit): sonst stand bei diesem Rechner die
    // eigene Uhr (z.B. 30 min vor) in geaendert_am, bei allen anderen die
    // eingefrorene Serverzeit – und der Notfall-Vergleich über geaendert_am
    // (_lwwSkip ohne Stempel) urteilte auf zwei Rechnern verschieden.
    if (out.sql.includes("datetime('now'")) {
      const f = (s) => s.replace(/datetime\('now',\s*'localtime'\)/g, `'${now.local}'`).replace(/datetime\('now'\)/g, `'${now.utc}'`);
      out.sql = f(out.sql); out.opSql = f(out.opSql);
    }
    // date('now') ebenso einfrieren – sonst wertet der Empfänger es bei sich
    // NEU aus (anderer Tag über Mitternacht, dazu UTC statt lokal) und z.B.
    // ein "Nacherfasst am …"-Terminname divergiert zwischen den Clients.
    if (out.sql.includes("date('now'")) {
      const f = (s) => s.replace(/date\('now',\s*'localtime'\)/g, `'${now.local.slice(0, 10)}'`).replace(/date\('now'\)/g, `'${now.utc.slice(0, 10)}'`);
      out.sql = f(out.sql); out.opSql = f(out.opSql);
    }
    // ── INSERT ──
    const mIns = sql.match(/^\s*INSERT(\s+OR\s+\w+)?\s+INTO\s+([A-Za-z_]+)\s*\(([^)]*)\)\s*VALUES\s*\(/i);
    if (mIns) {
      const table = mIns[2].toLowerCase();
      let cols = mIns[3].split(',').map(c => c.trim().toLowerCase());
      if (this.ID_TABLES.has(table) && !cols.includes('id')) {
        const id = this.newId();
        const headOld = mIns[0];
        const headNew = headOld
          .replace('(' + mIns[3] + ')', '(id,' + mIns[3] + ')')
          .replace(/VALUES\s*\($/i, (mm) => mm + '?,');
        out.sql = out.sql.replace(headOld, headNew);
        out.opSql = out.opSql.replace(headOld, headNew);
        out.params.unshift(id);
        out.opParams.unshift(id);
        cols = ['id', ...cols];
      }
      // Zeit-Vorgaben (erstellt_am/geaendert_am) fest eintragen – lokal und im
      // Replay-Op derselbe Wert (Serverzeit), nie die Uhr des Ausführenden
      out.sql = this._zeitDefaultsEinfrieren(out.sql, now.local);
      out.opSql = this._zeitDefaultsEinfrieren(out.opSql, now.local);
      // Re-Anlage hebt eine frühere Löschung (Tombstone) auf
      if (this.TOMBSTONE_TABLES.has(table)) {
        const keyCols = this.NATURAL_KEYS[table] || ['id'];
        const content = this._valuesContent(out.sql);
        if (content) {
          const tokens = this._splitTokens(content);
          const vals = [];
          for (const k of keyCols) {
            const ci = cols.indexOf(k);
            if (ci < 0 || ci >= tokens.length) { vals.length = 0; break; }
            const tok = tokens[ci];
            if (tok === '?') vals.push(out.params[tokens.slice(0, ci).filter(t => t === '?').length]);
            else if (/^-?\d+$/.test(tok)) vals.push(Number(tok));
            else if (/^["'].*["']$/.test(tok)) vals.push(tok.slice(1, -1));
            else { vals.length = 0; break; }
          }
          if (vals.length === keyCols.length) {
            out.post.push({ sql: 'DELETE FROM bhk_tombstones WHERE tabelle=? AND key=?',
              params: [table, vals.map(v => String(v)).join('_')] });
          }
        }
      }
      this._rewriteKeRef(out);
      return out;
    }
    // ── DELETE: Tombstones VOR dem Löschen erfassen (beliebige WHERE-Formen) ──
    const mDel = sql.match(/^\s*DELETE\s+FROM\s+([A-Za-z_]+)\b([\s\S]*)$/i);
    if (mDel && this.TOMBSTONE_TABLES.has(mDel[1].toLowerCase())) {
      const table = mDel[1].toLowerCase();
      const keyCols = this.NATURAL_KEYS[table] || ['id'];
      try {
        const rows = this.query(`SELECT ${keyCols.join(',')} FROM ${table} ${mDel[2]}`, params);
        rows.forEach(r => out.pre.push({
          sql: 'INSERT OR REPLACE INTO bhk_tombstones (tabelle,key,geloescht_am) VALUES (?,?,?)',
          params: [table, keyCols.map(k => String(r[k])).join('_'), now.local],
        }));
      } catch(e) { /* z.B. Tabelle fehlt noch */ }
    }
    // ── Natural-Key-Rewrite (nur Replay-Op): id-divergenzfeste Adressierung ──
    // Auch "WHERE id=? AND <rest>" erfassen – die frühere Regex verlangte das
    // Statement-Ende und ließ mehrere reale Statements ungerewritten durch.
    const mNk = sql.match(/^\s*(UPDATE|DELETE\s+FROM)\s+(kontrollergebnisse|kw_status|kw_maengel)\b[\s\S]*?WHERE\s+id\s*=\s*\?(\s+AND\s[\s\S]*)?$/i);
    if (mNk) {
      const table = mNk[2].toLowerCase();
      const keyCols = this.NATURAL_KEYS[table];
      const rest = mNk[3] || '';
      try {
        // Die id ist der Parameter an der Position des "id=?" – bei angehängten
        // Bedingungen folgen danach noch weitere Parameter.
        const vorId = (sql.slice(0, sql.search(/WHERE\s+id\s*=\s*\?/i)).match(/\?/g) || []).length;
        const idWert = params[vorId];
        const row = keyCols && idWert != null
          ? this.query(`SELECT ${keyCols.join(',')} FROM ${table} WHERE id=?`, [idWert])[0] : null;
        if (row) {
          out.opSql = out.opSql.replace(/WHERE\s+id\s*=\s*\?/i, 'WHERE ' + keyCols.map(k => k + '=?').join(' AND '));
          out.opParams = [
            ...out.opParams.slice(0, vorId),
            ...keyCols.map(k => row[k]),
            ...out.opParams.slice(vorId + 1),
          ];
        }
      } catch(e) {}
    }
    this._rewriteKeRef(out);
    return out;
  },
  // FK-Verweise auf kontrollergebnisse (kontrollergebnis_id) im Replay-Op durch
  // einen Natural-Key-Subselect ersetzen: der Empfänger löst die id gegen SEINE
  // lokale Zeile auf – vollständig immun gegen KE-id-Divergenz zwischen Clients.
  _rewriteKeRef(out) {
    if (!/kontrollergebnis_id/i.test(out.opSql)) return;
    if (/^\s*INSERT[^(]*INTO\s+kontrollergebnisse\b/i.test(out.opSql)) return;
    try {
      const pi = this._paramIndexForColumn(out.opSql, 'kontrollergebnis_id');
      if (pi < 0 || pi >= out.opParams.length) return;
      const keId = out.opParams[pi];
      if (keId == null) return;
      const row = this.query('SELECT kontrolltermin_id, schueler_id FROM kontrollergebnisse WHERE id=?', [keId])[0];
      if (!row || row.kontrolltermin_id == null || row.schueler_id == null) return;
      let count = -1;
      out.opSql = out.opSql.replace(/\?/g, (q) => {
        count++;
        return count === pi ? '(SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?)' : q;
      });
      out.opParams = [...out.opParams.slice(0, pi), row.kontrolltermin_id, row.schueler_id, ...out.opParams.slice(pi + 1)];
    } catch(e) {}
  },
  run(sql, params = []) {
    // Bulk-Modus (Import, Bereinigung): keine Änderungsverfolgung je Anweisung,
    // aber DIESELBE Vorbereitung wie eine normale Op – globale Kennung in
    // INSERTs, eingefrorene Zeit, Tombstones. Vorher wurde das SQL roh
    // ausgeführt; die gemerkten _bulkOps trugen keine Kennungen und taugten
    // nur zur Wiederholung auf demselben Rechner. Jetzt sind sie vollwertige
    // Ops: bulkAlsOps() übergibt sie nach dem Import dem Protokoll, und alle
    // Kollegen bekommen dieselben Kennungen (kein Snapshot, keine Sperre).
    if (this._bulkImport) {
      const prep = this._prepareOp(sql, params);
      if (!this._bulkOps) this._bulkOps = [];
      const merke = (q, p) => { if (this._bulkOps.length < 200000) this._bulkOps.push({ sql: q, params: [...(p || [])] }); };
      prep.pre.forEach(x => { try { this.db.run(x.sql, x.params); merke(x.sql, x.params); } catch(e) {} });
      this.db.run(prep.sql, prep.params);
      merke(prep.opSql, prep.opParams);
      prep.post.forEach(x => { try { this.db.run(x.sql, x.params); merke(x.sql, x.params); } catch(e) {} });
      return;
    }
    const prep = this._prepareOp(sql, params);
    const stamp = () => ({ uid: this._newUid(), ts: this._stampTs(), seq: this._nextSeq(), ...(this._opZwang ? { zwang: 1 } : {}) });
    prep.pre.forEach(x => {
      try { this.db.run(x.sql, x.params); this._dirtyOps.push({ ...stamp(), sql: x.sql, params: x.params }); }
      catch(e) { console.warn('[Sync] Vor-Op fehlgeschlagen:', e.message, x.sql.slice(0, 60)); }
    });
    this.db.run(prep.sql, prep.params);
    prep.post.forEach(x => {
      try { this.db.run(x.sql, x.params); this._dirtyOps.push({ ...stamp(), sql: x.sql, params: x.params }); }
      catch(e) { console.warn('[Sync] Nach-Op fehlgeschlagen:', e.message, x.sql.slice(0, 60)); }
    });
    // ── Dirty-Tracking: record the (Replay-)SQL + params for merge-save ──
    const rec = { ...stamp(), sql: prep.opSql, params: prep.opParams };
    const sid = this._azubiAusOp(rec.sql, rec.params);
    if (sid != null) { rec.sid = sid; this._ungesichertAzubis.add(sid); }
    this._dirtyOps.push(rec);
    this._notiereStamp(rec.sql, rec.params, rec.ts, this._getClientId(), rec.seq, rec.zwang);
    // Suchindex verwerfen – sonst zeigt die Suche veraltete Werte
    try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
    this.markDirty();
  },
  _bulkImport: false,
  // Im Bulk-Modus ausgeführte Anweisungen (ab Index `ab`) als normale Ops in
  // den Puffer übernehmen: Stempel, Kennung, betroffener Azubi, Absturzpuffer,
  // Anhängen im Hintergrund in Häppchen (APPEND_MAX_BYTES). Der Import
  // wartet damit nicht mehr auf eine Kompaktierung mit Sperre und Zeitlimit
  // (über eine langsame Leitung 300 s und mehr, und bis dahin standen die
  // Daten nur im Speicher). Liefert die Zahl der übernommenen Ops.
  bulkAlsOps(ab = 0, quelle = 'Import') {
    const ops = (this._bulkOps || []).slice(ab);
    if (this._bulkOps) this._bulkOps.length = Math.min(this._bulkOps.length, ab);
    if (!ops.length) return 0;
    const cid = this._getClientId();
    for (const o of ops) {
      const rec = { uid: this._newUid(), ts: this._stampTs(), seq: this._nextSeq(), sql: o.sql, params: o.params };
      const sid = this._azubiAusOp(rec.sql, rec.params);
      if (sid != null) { rec.sid = sid; this._ungesichertAzubis.add(sid); }
      this._dirtyOps.push(rec);
      this._notiereStamp(rec.sql, rec.params, rec.ts, cid, rec.seq);
    }
    try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
    this.markDirty();
    BhkSpur.notiere('anhaengen', 'Bulk-Ops übernommen', { ok: true, info: `${quelle}: ${ops.length} Änderung(en) in den Puffer` });
    // Sofort in den Absturzpuffer und dann anhängen – ohne zu warten: die
    // Oberfläche bleibt frei, der Speicherstatus zeigt „n wartend“.
    this.sofortSpeichern(quelle).catch(() => {});
    return ops.length;
  },
  // Run without tracking (used during merge-import to avoid re-tracking)
  _runSilent(sql, params = []) {
    this.db.run(sql, params);
  },
  // Full-write after bulk import: merge other users' changes first, then write.
  // Fährt dasselbe Schutzprotokoll wie mergeAndSave (Lock + Marker-Check) –
  // sonst vernichten sich Bulk-Import und paralleler Save eines anderen
  // Nutzers gegenseitig (Full-Write ersetzt die ganze Datei).
  // opts: { versuche, pause, grund, label } – Datenbank-Tools warten länger
  // (8 × 15 s) als der Import, weil auf langsamem Netz eine fremde oder die
  // eigene Start-Kompaktierung minutenlang laufen kann.
  async fullSave(opts) {
    if (!this.dbFileHandle || !this.db) return;
    const o = Object.assign({ versuche: 3, pause: 3000, grund: 'import', label: 'Import' }, opts || {});
    this._bulkLabel = o.label;
    // Sync-v3: Bulk-Import → Snapshot direkt kompaktieren (Logs werden vorher
    // vollständig eingezogen, danach decken die Offsets alles ab)
    if (this._v3Active()) {
      // Bootstrap noch nicht fertig? Warten statt in den v2-Direktschreibpfad
      // zu fallen – der schriebe an snapmeta vorbei und die anderen Clients
      // erführen nie davon.
      for (let i = 0; i < 300 && !this._v3Ready; i++) await new Promise(r => setTimeout(r, 100));
      if (!this._v3Ready) throw new Error('Synchronisation nicht bereit (Bootstrap läuft)');
      // AWAITED Retries statt setTimeout: Aufrufer (z.B. der Import) müssen
      // sicher wissen, ob gespeichert wurde. Nach 3 Fehlversuchen wird hart
      // geworfen – der Import zeigt dann seine rote "NICHT gespeichert"-Warnung
      // statt fälschlich Erfolg zu melden.
      let ok = false;
      for (let versuch = 1; versuch <= o.versuche && !ok; versuch++) {
        ok = await this._compact(o.grund);
        if (!ok && versuch < o.versuche) await new Promise(r => setTimeout(r, o.pause));
      }
      if (!ok) {
        // Import bleibt im Speicher und wird nachgeholt (siehe _nachholenBulk);
        // bis dahin wird kein fremder Snapshot übernommen.
        this._bulkPending = true;
        this.unsavedChanges = true;
        document.getElementById('dbStatusIndicator').innerHTML = `<span class="dot dot-red"></span>${o.label} nicht gespeichert`;
        this.toast(`${o.label} konnte noch nicht gespeichert werden (Kompaktierung blockiert) – wird automatisch nachgeholt. Bitte das Fenster NICHT schließen.`, 'error');
        throw new Error('Kompaktierung nicht möglich' + (this._compactGrund ? ': ' + this._compactGrund : ' (Lock belegt oder Schreibfehler)'));
      }
      // _dirtyOps NICHT leeren: _saveV3 innerhalb von _compact hat den Puffer
      // bereits geclaimt und angehängt. Was JETZT noch drin steht, entstand
      // während des Snapshot-Writes und steckt weder im Export noch im Log –
      // es wird ganz normal vom nächsten Auto-Save angehängt.
      this.unsavedChanges = this._dirtyOps.length > 0;
      if (this._dirtyOps.length) this.scheduleAutoSave();
      this.saveCount++;
      const timeStr = new Date().toLocaleTimeString('de-DE');
      document.getElementById('dbLastSaved').textContent = `✓ ${timeStr} (#${this.saveCount})`;
      document.getElementById('dbStatusIndicator').innerHTML = this._dirtyOps.length
        ? '<span class="dot dot-yellow"></span>Geändert…'
        : '<span class="dot dot-green"></span>Gespeichert';
      this._broadcastChange();
      return;
    }
    if (this._mergeInProgress) { setTimeout(() => this.fullSave(), 2000); return; }
    this._mergeInProgress = true;
    try {
      // Retry-Schleife (siehe mergeAndSave): await-Semantik + Lock-Ownership pro Versuch
      for (let attempt = 1; attempt <= 5; attempt++) {
        const status = await this._fullSaveAttempt();
        if (status !== 'retry') break;
      }
    } finally {
      this._mergeInProgress = false;
    }
  },
  async _fullSaveAttempt() {
    let writable = null;
    try {
      // 0) Lock über die gesamte Read-Merge-Write-Sequenz
      const lockAcquired = await this._acquireLock();
      if (!lockAcquired) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Warte (anderer User speichert)…';
        setTimeout(() => this.fullSave(), 3000);
        return 'stop';
      }

      // 1) Read disk version to preserve other users' changes
      const file = await this.dbFileHandle.getFile();
      const buf = await file.arrayBuffer();
      const SQL = await App._getSqlJs();
      const diskDb = new SQL.Database(new Uint8Array(buf));

      // 2) Import other users' changes INTO our in-memory DB before writing
      this._importFromDisk(diskDb);
      diskDb.close();

      // 2b) Marker-Check direkt vor dem Schreiben: hat jemand zwischen unserem
      // Read und jetzt gespeichert? Dann mit frischem Disk-Stand neu ansetzen.
      const freshToken = await this._readMarkerToken();
      if (freshToken && freshToken !== this._lastSyncVersion) {
        this._lastSyncVersion = freshToken; // Retry liest die Disk sofort neu → Stand ist dann enthalten
        console.log('[Save] Marker changed during fullSave → retry with fresh disk data');
        return 'retry';
      }

      // 3) NOW export our merged in-memory DB (has both our import + others' edits)
      const data = this.db.export();
      writable = await this.dbFileHandle.createWritable();
      await writable.write(data);
      await writable.close();
      writable = null;

      const f2 = await this.dbFileHandle.getFile();
      this.dbLastModified = f2.lastModified;
      this._lastFileSize = f2.size;
      this._dirtyOps = [];
      this.unsavedChanges = false;
      this.saveCount++;
      this._saveRetryCount = 0;
      this._saveCooldownUntil = null;
      const timeStr = new Date().toLocaleTimeString('de-DE');
      document.getElementById('dbLastSaved').textContent = `✓ ${timeStr} (#${this.saveCount})`;
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Gespeichert';
      this._broadcastChange();
      await this._writeSyncMarker(); // VOR Lock-Release, sonst maskiert ein späterer Marker fremde Saves
      console.log('[Save] Full-write nach Import abgeschlossen (mit Merge)');
      return 'ok';
    } catch(e) {
      if (writable) { try { await writable.abort(); } catch(_) {} writable = null; }
      console.error('[Save] fullSave error:', e);
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Fehler';
      return 'stop';
    } finally {
      await this._releaseLock();
    }
  },

  // ═══════════════════════════════════════════
  //  SYNC-V3: Append-only Op-Logs pro Client
  //
  //  Kein konkurrierendes Schreiben mehr auf die geteilte DB-Datei:
  //  - Jeder Client schreibt AUSSCHLIESSLICH seine eigene Log-Datei
  //    (_bhk/oplog_<db>_<client>.jsonl, append-only) → keine Locks,
  //    keine Lost Updates, keine Zombie-Writes im Normalbetrieb.
  //  - Die DB-Datei ist nur noch der SNAPSHOT. Sie wird selten und mit
  //    Lock kompaktiert (Memory-Export nach vollständigem Log-Einzug).
  //  - Zustand = Snapshot + alle Logs ab snapmeta-Offsets, Ops nach
  //    Zeitstempel geordnet angewendet (LWW, wie bisheriges Verhalten).
  // ═══════════════════════════════════════════
  _logOffsets: {},          // Log-Dateiname → gelesene Bytes
  _myLogSize: 0,
  _ownLogUids: null,        // uids im eigenen Log (Crash-Restore-Dedupe)
  _appliedForeignUids: null,
  _appendInProgress: false,
  _compactInProgress: false,
  _lastCompactCheck: 0,
  _v3Ready: false,

  _v3Active() { return !this.demoMode && !!(this.bhkDirHandle || this.dirHandle) && !!this.dbFileHandle; },
  _syncDirV3() { return this.bhkDirHandle || this.dirHandle; },
  _getClientId() {
    if (this._clientIdCache) return this._clientIdCache;
    let id = null;
    try { id = localStorage.getItem('bhk_client_id'); } catch(e) {}
    if (!id) {
      id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try { localStorage.setItem('bhk_client_id', id); } catch(e) {}
    }
    this._clientIdCache = id;
    return id;
  },
  // Heutiges Datum in Ortszeit (toISOString wäre UTC: zwischen 0 und 2 Uhr der Vortag)
  _heuteIso() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; },
  _dbSlug() { return (this.autoLoadedDbName || 'db').replace(/\.sqlite$|\.db$/i, '').replace(/[^A-Za-z0-9_-]/g, '_'); },
  _oplogPrefix() { return 'oplog_' + this._dbSlug() + '_'; },
  // Generation im Dateinamen: Beim Rotieren wird eine NEUE Datei begonnen statt
  // die bestehende zu leeren. Leser erkannten ein geleertes Log nur daran, dass
  // es kleiner geworden war – wuchs es zwischen zwei Abfragen über die alte
  // Größe hinaus, lasen sie ab der falschen Stelle und verloren Änderungen.
  _logGen: 0,
  _myOplogName() { return this._oplogPrefix() + this._getClientId() + '_g' + this._logGen + '.jsonl'; },
  _snapMetaName() { return 'snapmeta_' + this._dbSlug() + '.json'; },

  // ── Speichern: eigene Ops an das eigene Log anhängen ──
  // ── Sehr langsame Freigabe ──
  //  Überschreitet ein Anhängen sein Zeitlimit, bricht Chrome den Schreib-
  //  vorgang NICHT ab: er läuft im Browserprozess weiter und hält die Datei.
  //  Jeder weitere createWritable reiht sich dahinter ein. So stapelten sich
  //  alle 45 s neue Versuche samt Puffern und Tauschdateien, das Zeitlimit
  //  zählte als Netzabriss, die Leseprobe hob ihn wieder auf, und der Rechner
  //  lahmte nach einer Stunde. Jetzt: den hängenden Versuch im Auge behalten
  //  (_appendHaengt), nie einen zweiten starten, bei spätem Erfolg die Ops
  //  als geschrieben verbuchen, Wartezeit zwischen Versuchen verdoppeln.
  APPEND_TIMEOUT_MIN_MS: 30000,
  APPEND_TIMEOUT_MAX_MS: 180000,
  APPEND_MAX_BYTES: 256 * 1024,   // je Anhängen höchstens so viele Bytes (Import in Häppchen)
  APPEND_HAENGT_MAX_MS: 10 * 60000, // nach so langem Hängen wird der Versuch aufgegeben (neue Generation)
  _appendHaengt: null,
  _netzLangsam: false,
  _langsamStufe: 0,
  appendTimeoutMs() { return Math.min(this.APPEND_TIMEOUT_MAX_MS, Math.max(this.APPEND_TIMEOUT_MIN_MS, (this._lastAppendMs || 0) * 3 + 10000)); },
  langsamWartezeitMs() { return Math.min(300000, 15000 * Math.pow(2, Math.max(0, (this._langsamStufe || 1) - 1))); },
  // Ein hängender Versuch ist doch noch durchgekommen: Ops nicht ein zweites
  // Mal schreiben, Zustand nachziehen
  _appendSpaeterGelungen(claimed, size, bytes, t0) {
    const uids = new Set(claimed.map(o => o.uid));
    this._dirtyOps = this._dirtyOps.filter(o => !uids.has(o.uid));
    claimed.forEach(o => { if (this._ownLogUids) this._ownLogUids.add(o.uid); });
    this._myLogSize = Math.max(this._myLogSize || 0, size + bytes.length);
    this._lastAppendMs = Date.now() - t0;
    this._lastSaveDurationMs = this._lastAppendMs;
    this._netzLangsam = false; this._langsamStufe = 0; this._saveRetryCount = 0;
    claimed.forEach(o => { if (o.sid != null) this._ungesichertAzubis.delete(o.sid); });
    this._dirtyOps.forEach(o => { if (o.sid != null) this._ungesichertAzubis.add(o.sid); });
    try { if (typeof KontrolleHandler !== 'undefined' && KontrolleHandler._gesichertAnzeigen) KontrolleHandler._gesichertAnzeigen(); } catch(e) {}
    this.unsavedChanges = this._dirtyOps.length > 0 || !!this._bulkPending;
    this._persistDirtyOps();
    try { this._updateNetworkQuality(); } catch(e) {}
    const el = document.getElementById('dbStatusIndicator');
    if (el) el.innerHTML = this._dirtyOps.length ? '<span class="dot dot-yellow"></span>Geändert…' : '<span class="dot dot-green"></span>Gespeichert';
    BhkSpur.notiere('anhaengen', 'Anhängen nachträglich gelungen', { ok: true, ms: this._lastAppendMs, info: `${claimed.length} Änderung(en) nach Zeitlimit doch geschrieben` });
    this._zeigerAntippen('anhaengen').catch(() => {});
    console.log(`[SyncV3] Hängendes Anhängen nach ${Math.round(this._lastAppendMs / 1000)} s doch gelungen (${claimed.length} Änderungen)`);
  },
  async _saveV3() {
    if (this._appendInProgress) {
      // NICHT stillschweigend verwerfen: der Aufruf kam von einem Autosave mit
      // neuen Ops – nach dem laufenden Append erneut versuchen.
      setTimeout(() => this.scheduleAutoSave(), 1500);
      return;
    }
    if (this._appendHaengt && Date.now() - (this._appendHaengtSeit || 0) > this.APPEND_HAENGT_MAX_MS) {
      // Chromes Schreibzusage hat sich nie gemeldet: nicht ewig warten. Die Ops
      // liegen im Puffer; auf eine neue Generation drehen, damit ein doch noch
      // durchkommender Zombie-Write nur die alte Datei trifft (höchstens ein
      // Duplikat, das UNIQUE abfängt)
      BhkSpur.notiere('anhaengen', 'Hängendes Anhängen aufgegeben', { ok: false, fehler: `keine Antwort seit ${Math.round((Date.now() - this._appendHaengtSeit) / 60000)} min`, info: `Generation ${this._logGen + 1}` });
      this._appendHaengt = null;
      this._logOffsets[this._myOplogName()] = this._myLogSize;
      this._logGen++;
      this._myLogSize = 0;
    }
    if (this._appendHaengt) {
      // Voriger Versuch hängt noch im Browser: nicht dahinter einreihen
      BhkSpur.uebersprungen('anhaengen', 'voriger Versuch hängt noch (Freigabe sehr langsam)');
      const el = document.getElementById('dbStatusIndicator');
      if (el) el.innerHTML = `<span class="dot dot-yellow"></span>Langsam · ${this._dirtyOps.length} wartend`;
      return;
    }
    if (this._snapshotSchreibt) {
      // Der eigene Snapshot wird gerade geschrieben – ein Anhängen reihte sich
      // nur dahinter ein und liefe ins Zeitlimit
      setTimeout(() => this.scheduleAutoSave(), 5000);
      return;
    }
    if (this._snapWechsel) {
      // Fremder Snapshot wird gerade übernommen: erst danach anhängen, sonst
      // fehlen diese Ops im neuen Speicherbild
      setTimeout(() => this.scheduleAutoSave(), 1000);
      return;
    }
    if (!this._dirtyOps.length) {
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Gespeichert';
      return;
    }
    if (this._netzWeg) {
      // Netzlaufwerk weg: kein Anhängen (würde 30 s hängen) – Puffer halten,
      // die Probe schaltet das Speichern wieder ein
      this._persistDirtyOps();
      document.getElementById('dbStatusIndicator').innerHTML = `<span class="dot dot-red"></span>Getrennt · ${this._dirtyOps.length} lokal`;
      try { this._offlineBannerAktualisieren(); } catch(e) {}
      return;
    }
    this._appendInProgress = true;
    // Höchstens APPEND_MAX_BYTES je Anhängen (ein Import bringt Tausende
    // Ops): ein einziger Megabyte-Schreibvorgang liefe über eine langsame
    // Leitung ins Zeitlimit; Häppchen kommen nacheinander durch, und nach
    // jedem rotiert das Protokoll (kein Kopieren großer Dateien). Der Rest
    // bleibt im Puffer und folgt mit dem nächsten Auto-Save.
    const pruefer = (typeof KontrolleHandler !== 'undefined' && KontrolleHandler?.activePruefer) || '?';
    const jetzt = Date.now();
    const cid = this._getClientId();
    const zeilen = [];
    let summe = 0, anzahl = 0;
    for (const o of this._dirtyOps) {
      const z = JSON.stringify({ uid: o.uid, ts: o.ts ?? jetzt, seq: o.seq ?? 0, c: cid, u: pruefer, sql: o.sql, params: o.params, ...(o.zwang ? { zwang: 1 } : {}) }) + '\n';
      if (anzahl > 0 && summe + z.length > this.APPEND_MAX_BYTES) break;
      zeilen.push(z); summe += z.length; anzahl++;
    }
    const claimed = this._dirtyOps.splice(0, anzahl);
    this._wartetSeit = 0;
    this._opsInFlight = claimed; // für _persistDirtyOps: Crash-Puffer behält sie
    let writable = null;
    try {
      const dir = this._syncDirV3();
      const bytes = new TextEncoder().encode(zeilen.join(''));
      let handle = await dir.getFileHandle(this._myOplogName(), { create: true });
      // Die Größe MUSS bekannt sein: Bei unlesbarer Datei galt bisher 0, und das
      // Anhängen überschrieb den Anfang des eigenen Protokolls – diese Ops las
      // kein Kollege je (alle standen schon dahinter) und der nächste Snapshot
      // erklärte sie für enthalten. Lieber den Versuch abbrechen: die Ops bleiben
      // im Puffer, der nächste Anlauf liest die Größe erneut.
      let size = 0;
      try { size = (await handle.getFile()).size; }
      catch(e) { throw new Error('Größe des eigenen Protokolls nicht lesbar (' + (e && e.message || e) + ')'); }
      // Eigene Log-Datei ist verschwunden (nach 3 Tagen Stillstand aufgeräumt,
      // Ordner wiederhergestellt …), obwohl wir schon hineingeschrieben hatten:
      // NICHT denselben Namen leer neu befüllen – die Leser hielten für diese
      // Datei einen Lesestand hinter dem neuen Dateiende. Stattdessen eine
      // neue Generation beginnen; die erkennen alle Leser ab Byte 0.
      if (size === 0 && this._myLogSize > 0) {
        // Nur rotieren, NICHT löschen: meldet die Freigabe eine veraltete 0 für
        // eine gefüllte Datei, blieben die Ops sonst nur noch im eigenen Speicher
        this._logOffsets[this._myOplogName()] = this._myLogSize;
        this._logGen++;
        this._myLogSize = 0;
        console.warn(`[SyncV3] Eigenes Log verschwunden → neue Generation ${this._logGen}`);
        handle = await dir.getFileHandle(this._myOplogName(), { create: true });
      }
      // Eigenes Log ist schon groß (Rotation nach einem Fehlversuch nie erfolgt,
      // alte Version ohne Rotation, ein einziger riesiger Schub): NICHT die
      // ganze Datei kopieren lassen – auf eine neue Generation drehen. Sonst
      // hängt jeder Versuch im Zeitlimit und die Datei wird nie kleiner.
      if (size >= this.LOG_ROTATE_BYTES) {
        const alt = size;
        this._logOffsets[this._myOplogName()] = size;
        this._logGen++;
        this._myLogSize = 0;
        size = 0;
        console.warn(`[SyncV3] Eigenes Log ist ${Math.round(alt / 1024)} KB groß → vor dem Anhängen auf Generation ${this._logGen} gedreht`);
        BhkSpur.notiere('anhaengen', 'Großes Log vor dem Anhängen rotiert', { ok: true, info: `Generation ${this._logGen}` });
        handle = await dir.getFileHandle(this._myOplogName(), { create: true });
        try { const f = await handle.getFile(); if (f.size > 0) size = f.size; } catch(e) {}
      }
      const writeOp = async () => {
        writable = await handle.createWritable({ keepExistingData: true });
        await writable.write({ type: 'write', position: size, data: bytes });
        await writable.close();
        writable = null;
      };
      const timeoutMs = this.appendTimeoutMs();
      const lauf = writeOp();
      try {
        await Promise.race([
          lauf,
          new Promise((_, reject) => setTimeout(() => reject(new Error('Oplog-Append Timeout')), timeoutMs)),
        ]);
      } catch(err) {
        if (/Timeout/i.test(String(err && err.message || ''))) {
          // Nicht abbrechen (abort hinge genauso): weiterlaufen lassen und
          // das Ergebnis nachträglich verbuchen – der nächste Versuch wartet
          this._appendHaengt = lauf; this._appendHaengtSeit = Date.now();
          lauf.then(() => { try { this._appendSpaeterGelungen(claimed, size, bytes, jetzt); } catch(e) {} }, (e2) => { BhkSpur.notiere('anhaengen', 'Hängendes Anhängen gescheitert', { ok: false, fehler: e2 }); })
            .finally(() => { this._appendHaengt = null; if (this._dirtyOps.length && !this._netzWeg) setTimeout(() => this.scheduleAutoSave(), 500); });
        } else if (writable) { try { await Promise.race([writable.abort(), new Promise(r => setTimeout(r, 10000))]); } catch(_) {} writable = null; }
        throw err;
      }
      this._netzLangsam = false; this._langsamStufe = 0;
      this._myLogSize = size + bytes.length;
      this._lastAppendMs = Date.now() - jetzt;
      // Uhrversatz zum Dateiserver aus der Änderungszeit des eigenen Protokolls
      // (höchstens jede Minute ein zusätzlicher Lesezugriff)
      if (Date.now() - (this._uhrVersatzGemessen || 0) > 60000) {
        try { const fNach = await handle.getFile(); if (fNach.lastModified) this._uhrVersatzLernen(fNach.lastModified - Date.now()); } catch(e) {}
      }
      // Ein gelungenes Anhängen IST die Speichermessung im v3-Betrieb – vorher
      // blieb ein Fehlversuch (30 s) für den Rest der Sitzung als Netzqualität
      // stehen und pinnte den Abgleich auf 30-Sekunden-Takt
      this._lastSaveDurationMs = this._lastAppendMs;
      try { this._updateNetworkQuality(); } catch(e) {}
      BhkSpur.notiere('anhaengen', 'Protokoll anhängen', { ok: true, ms: this._lastAppendMs, info: `${claimed.length} Änderung(en), ${bytes.length} B an ${Math.round(size / 1024)} KB` });
      claimed.forEach(o => { if (this._ownLogUids) this._ownLogUids.add(o.uid); });
      // Azubis dieser Ops gelten als gesichert – außer es warten schon neue Ops zu ihnen
      claimed.forEach(o => { if (o.sid != null) this._ungesichertAzubis.delete(o.sid); });
      this._dirtyOps.forEach(o => { if (o.sid != null) this._ungesichertAzubis.add(o.sid); });
      try { if (typeof KontrolleHandler !== 'undefined' && KontrolleHandler._gesichertAnzeigen) KontrolleHandler._gesichertAnzeigen(); } catch(e) {}
      // Kleine Protokolle: Chrome kopiert beim Anhängen die ganze Datei in
      // eine Swap-Datei – ab LOG_ROTATE_BYTES neue Generation. Die alte bleibt
      // liegen, bis der Snapshot sie enthält (siehe _pruneAlteGenerationen).
      if (this._myLogSize >= this.LOG_ROTATE_BYTES) {
        this._logOffsets[this._myOplogName()] = this._myLogSize;
        this._logGen++;
        this._myLogSize = 0;
        console.log(`[SyncV3] Eigenes Log ab ${Math.round(this.LOG_ROTATE_BYTES / 1024)} KB rotiert → Generation ${this._logGen}`);
      }
      this._opsInFlight = null;
      this.unsavedChanges = this._dirtyOps.length > 0 || !!this._bulkPending;
      this.saveCount++;
      if (this._saveRetryCount >= 3) { try { this._hideOfflineBanner(); } catch(e) {} }
      this._saveRetryCount = 0;
      const timeStr = new Date().toLocaleTimeString('de-DE');
      document.getElementById('dbLastSaved').textContent = `✓ ${timeStr} (#${this.saveCount})`;
      // Ehrlicher Status: Sind während des Appends neue Ops aufgelaufen,
      // ist noch NICHT alles gespeichert – nachfassen statt grün melden.
      if (this._dirtyOps.length > 0) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Geändert…';
        setTimeout(() => this.scheduleAutoSave(), 200);
      } else {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Gespeichert';
      }
      this._broadcastChange();
      this._persistDirtyOps();
      await this._zeigerAntippen('anhaengen');
      // Nicht gespeicherter Bulk-Import wartet auf seine Kompaktierung
      if (this._bulkPending) { this._nachholenBulk(); }
      // Kompaktierung fällig? (höchstens alle 5 Min prüfen)
      else if (Date.now() - this._lastCompactCheck > 300000) {
        this._lastCompactCheck = Date.now();
        if (!this._dbToolsAktiv && await this._compactionDue()) this._compact('groesse');
      }
    } catch(e) {
      // Ops zurücklegen (an den Anfang – Reihenfolge erhalten), später erneut
      this._dirtyOps = [...claimed, ...this._dirtyOps];
      this._opsInFlight = null;
      this.unsavedChanges = true;
      this._persistDirtyOps(); // Crash-Puffer sofort aktualisieren
      BhkSpur.notiere('anhaengen', 'Protokoll anhängen', { ok: false, fehler: e, info: `${claimed.length} Änderung(en) zurückgelegt` });
      console.error('[SyncV3] Append-Fehler:', e);
      const istTimeout = /Timeout/i.test(String(e && e.message || ''));
      // Zeitlimit = Freigabe sehr langsam, KEIN Netzabriss (die Leseprobe
      // hätte ihn sofort wieder aufgehoben und den nächsten Versuch angestoßen)
      if (istTimeout) {
        this._netzLangsam = true;
        this._langsamStufe = Math.min(6, (this._langsamStufe || 0) + 1);
        this._lastSaveDurationMs = Math.max(this._lastSaveDurationMs || 0, 5000);
        try { this._updateNetworkQuality(); } catch(_) {}
        if (this._langsamStufe === 1) this.toast('Das Netzlaufwerk antwortet sehr langsam – Änderungen bleiben gepuffert und werden nachgeschrieben', 'warning');
      }
      // Netzabriss / Safe-Browsing-Abbruch: pausieren statt sofort wieder anzurennen
      const netzFehler = istTimeout ? false : this._verbindungsProblem(e, 'anhaengen');
      // Nach drei Fehlversuchen in Folge sichtbar machen: Banner mit
      // "Erneut verbinden" (holt die Datei-Handles neu) statt nur roter Punkt.
      this._saveRetryCount = (this._saveRetryCount || 0) + 1;
      if (this._saveRetryCount >= 3 && !this._netzWeg && !istTimeout) {
        try { this._showOfflineBanner(true); } catch(_) {}
        if (!this._lastReconnectAttempt || Date.now() - this._lastReconnectAttempt > 60000) {
          this._lastReconnectAttempt = Date.now();
          try { this.tryReconnect(); } catch(_) {}
        }
      }
      // Windows-Netzlaufwerke: Chromium meldet InvalidStateError ("state had
      // changed since it was read from disk"), wenn sein Datei-Metadaten-Cache
      // nicht mehr zur Platte passt (SMB-Zeitstempel, Virenscanner, fremdes
      // Aufräumen). Ein erneuter Versuch auf DIESELBE Datei scheitert dann
      // dauerhaft – der Client könnte nie wieder speichern. Selbstheilung:
      // eigenes Log auf die nächste Generation drehen; die neue Datei hat
      // frischen Zustand, Leser erfassen ohnehin alle Generationen.
      if (e && e.name === 'InvalidStateError' && Date.now() - (this._lastCacheRotate || 0) > 5000) {
        this._lastCacheRotate = Date.now();
        // Lesestand der alten Datei festhalten, BEVOR die Generation wechselt:
        // sonst gilt sie ab jetzt als "fremdes" Log ohne Offset und würde beim
        // nächsten Poll komplett neu eingespielt (Selbst-Replay).
        this._logOffsets[this._myOplogName()] = this._myLogSize;
        this._logGen++;
        this._myLogSize = 0;
        console.warn(`[SyncV3] Datei-Cache-Fehler → eigenes Log rotiert auf Generation ${this._logGen}`);
        setTimeout(() => this.scheduleAutoSave(), 500);
      } else if (istTimeout) {
        // Sicherheitsnetz, falls der hängende Versuch sich nie meldet: mit
        // wachsender Wartezeit (15 s … 5 min) erneut anklopfen
        setTimeout(() => this.scheduleAutoSave(), this.langsamWartezeitMs());
      } else if (!this._netzWeg) {
        setTimeout(() => this.scheduleAutoSave(), netzFehler ? 15000 : 5000);
      }
      document.getElementById('dbStatusIndicator').innerHTML = this._netzWeg ? `<span class="dot dot-red"></span>Getrennt · ${this._dirtyOps.length} lokal` : istTimeout ? `<span class="dot dot-yellow"></span>Langsam · ${this._dirtyOps.length} wartend` : '<span class="dot dot-red"></span>Fehler';
    } finally {
      this._appendInProgress = false;
    }
  },

  // ── Fremde Logs inkrementell lesen und anwenden ──
  // ── Änderungszeiger: eine winzige Datei je Datenbank, die jeder Schreiber
  //  nach dem Anhängen, nach einer Positionsdatei und nach dem Snapshot
  //  antippt. Der Takt liest nur sie (ein Zugriff statt eines Dutzends);
  //  der volle Rundgang läuft nur bei Änderung – und als Sicherheitsnetz
  //  alle rundgangIntervallMs(). Scheitert das Antippen, kommen die Änderungen
  //  eben mit dem Sicherheitsnetz: der Zeiger beschleunigt, er entscheidet nicht. ──
  _zeigerName() { return 'zeiger_' + this._dbSlug() + '.txt'; },
  _zeigerGesehen: '',        // zuletzt gelesener Inhalt
  _zeigerEigen: '',          // zuletzt selbst geschriebener Inhalt
  _zeigerEigenOffen: false,  // nach eigenem Antippen genau EIN Rundgang (ein Kollege könnte zwischen unserem Lesen und Schreiben angetippt haben)
  _letzterRundgang: 0,
  _rundgangNoetig: '',       // von außen angemeldeter Rundgang (Kontrolle geöffnet, Netz wieder da)
  async _zeigerAntippen(grund) {
    if (this.demoMode || this.offlineModus || this._netzWeg || !this._v3Active()) return false;
    const dir = this._syncDirV3();
    const inhalt = `${this._getClientId()} ${Date.now()} ${grund || ''}`;
    const t0 = Date.now();
    try {
      const h = await dir.getFileHandle(this._zeigerName(), { create: true });
      const w = await h.createWritable();
      await w.write(inhalt);
      await w.close();
      this._zeigerEigen = inhalt; this._zeigerEigenOffen = true;
      BhkSpur.notiere('zeiger', 'Änderungszeiger antippen', { ok: true, ms: Date.now() - t0, info: grund || '', nurStat: true });
      return true;
    } catch(e) {
      BhkSpur.notiere('zeiger', 'Änderungszeiger antippen', { ok: false, ms: Date.now() - t0, fehler: e, info: grund || '' });
      return false;
    }
  },
  // Liefert { noetig, grund } – ob ein voller Rundgang ansteht
  async _zeigerLesen() {
    const dir = this._syncDirV3();
    let inhalt = '';
    try {
      const h = await dir.getFileHandle(this._zeigerName(), { create: false });
      inhalt = await (await h.getFile()).text();
    } catch(e) {
      if (e && e.name === 'NotFoundError') {
        // Frische Datenbank oder erster Start mit dieser Version: Zeiger anlegen,
        // damit ab dem nächsten Takt nur noch er gelesen wird – jetzt ein Rundgang
        if (await this._zeigerAntippen('start')) { this._zeigerGesehen = this._zeigerEigen; this._zeigerEigenOffen = false; }
        return { noetig: true, grund: 'kein Zeiger' };
      }
      throw e;
    }
    if (inhalt === this._zeigerGesehen) return { noetig: false };
    this._zeigerGesehen = inhalt;
    if (inhalt === this._zeigerEigen) {
      if (this._zeigerEigenOffen) { this._zeigerEigenOffen = false; return { noetig: true, grund: 'eigenes Antippen' }; }
      return { noetig: false };
    }
    return { noetig: true, grund: 'Zeiger geändert' };
  },
  async _abgleichTakt() {
    if (!this._v3Ready) return false;
    let grund = '';
    const t0 = Date.now();
    try { const z = await this._zeigerLesen(); if (z.noetig) grund = z.grund; }
    catch(e) { grund = 'Zeiger nicht lesbar'; BhkSpur.notiere('zeiger', 'Änderungszeiger lesen', { ok: false, ms: Date.now() - t0, fehler: e }); }
    if (!grund && Date.now() - (this._letzterRundgang || 0) >= this.rundgangIntervallMs()) grund = 'Sicherheitsnetz';
    if (!grund && this._rundgangNoetig) grund = this._rundgangNoetig;
    if (!grund) { BhkSpur.notiere('zeiger', 'Änderungszeiger lesen', { ok: true, ms: Date.now() - t0, nurStat: true }); return false; }
    this._rundgangNoetig = '';
    this._letzterRundgang = Date.now();
    this._rundgangGrund = grund;
    await this._pollOplogs();
    return true;
  },
  // Positionsdateien der Kollegen werden im Rundgang mitgelesen, solange die Kontrolle offen ist
  _positionenGewuenscht() {
    try { return typeof KontrolleHandler !== 'undefined' && !!KontrolleHandler._liveSyncTimer && !!KontrolleHandler.currentTerminId; } catch(e) { return false; }
  },
  async _pollOplogs() {
    if (!this._v3Ready) return;
    // Reentranz-Guard: Timer-Poll und BroadcastChannel-Zustellung können sich
    // überlappen – zwei parallele Läufe tauschten im Snapshot-Fall die DB
    // doppelt und verdoppelten Offsets-Fortschritt.
    if (this._pollBusy) return;
    const dir = this._syncDirV3();
    if (!dir || !this.db) return;
    this._pollBusy = true;
    const pollStart = Date.now();
    try {
      // ZUERST prüfen, ob ein anderer Rechner den Snapshot ersetzt hat: Wird er
      // danach getauscht, wären die soeben gelesenen Ops wieder verworfen.
      await this._pruefeFremdenSnapshot();
      // Nicht gespeicherter Bulk-Import: Kompaktierung regelmäßig nachholen
      if (this._bulkPending && Date.now() - (this._lastBulkVersuch || 0) > 30000) this._nachholenBulk();
      const prefix = this._oplogPrefix();
      const mine = this._myOplogName();
      const batch = [];
      const gelesen = [];   // [name, neuerOffset] – erst NACH dem Anwenden übernehmen
      let leseFehler = 0;
      const posHandles = [];
      const positionen = this._positionenGewuenscht();
      for await (const entry of dir.entries()) {
        const name = entry[0], h = entry[1];
        if (positionen && name.startsWith('pos-') && name.endsWith('.json')) { posHandles.push(h); continue; }
        if (!name.startsWith(prefix) || !name.endsWith('.jsonl') || name === mine) continue;
        // Jede Datei für sich: Ein Lesefehler (Chrome: NotReadableError, wenn
        // der Kollege die Datei zwischen getFile() und dem Lesen per Swap
        // ersetzt hat – auf SMB an der Tagesordnung) darf weder die schon
        // gelesenen Ops der ANDEREN Dateien verwerfen noch deren Offsets
        // vorrücken. Genau das passierte früher: Offset vor, Ops nie
        // angewendet – und die nächste eigene Kompaktierung erklärte sie
        // für "enthalten". Endgültiger Verlust bei allen.
        try {
          const r = await this._leseLogDatei(h, this._logOffsets[name] || 0);
          if (!r) continue;
          batch.push(...r.lines);
          gelesen.push([name, r.gelesen]);
        } catch(e) { leseFehler++; }
      }
      const applied = this._applyOps(batch);
      gelesen.forEach(([name, off]) => { this._logOffsets[name] = off; });
      if (leseFehler) this._reconnectAttempts = (this._reconnectAttempts || 0) + 1;
      else if (this._reconnectAttempts > 0) this._reconnectAttempts = 0;
      if (this._reconnectAttempts > 5) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Getrennt';
      }
      if (!this._syncReady) this._syncReady = true;
      if (applied > 0) {
        console.log(`[SyncV3] ${applied} fremde Änderungen übernommen`);
        try { this._entdoppleWiedervorlagen(); } catch(e) {}
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green" style="animation:syncPulse 0.6s"></span>Sync ✓';
        setTimeout(() => {
          const el = document.getElementById('dbStatusIndicator');
          if (el && !this.unsavedChanges) el.innerHTML = '<span class="dot dot-green"></span>Verbunden';
        }, 2000);
        this._smartRefresh();
      }
      await this._rotateOwnLogIfCovered();
      // Programmstände nebenbei vergleichen (selten, nicht im Takt)
      if (this._programmGeprueft && Date.now() - this._programmGeprueft > this.PROGRAMM_PRUEF_MS * (this.verbindungsStufe === 'auto' ? 1 : 4)) this.programmStandPruefen('Rundgang');
      // Positionen der Kollegen aus derselben Auflistung (kein zweiter Rundgang der Kontrolle)
      if (positionen) {
        try {
          await this._readPositionFiles(KontrolleHandler.activePruefer || '', posHandles);
          if (KontrolleHandler.doLiveSync) KontrolleHandler.doLiveSync();
        } catch(e) {}
      }
      BhkSpur.notiere('abgleich', 'Fremde Protokolle lesen', { ok: !leseFehler, ms: Date.now() - pollStart, fehler: leseFehler ? `${leseFehler} Protokoll(e) nicht lesbar` : null, art: leseFehler ? 'nicht-lesbar' : '', info: (applied ? `${applied} Änderung(en) übernommen` : '') + (this._rundgangGrund ? ` (${this._rundgangGrund})` : ''), nurStat: !applied });
      this._rundgangGrund = '';
    } catch(e) {
      this._reconnectAttempts = (this._reconnectAttempts || 0) + 1;
      BhkSpur.notiere('abgleich', 'Fremde Protokolle lesen', { ok: false, ms: Date.now() - pollStart, fehler: e });
      this._verbindungsProblem(e, 'abgleich');
      if (this._reconnectAttempts > 5) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Getrennt';
      }
    } finally {
      this._pollBusy = false;
      // Dauer des Abgleichs fließt in die Netzqualität ein (Takt-Drosselung)
      this._lastPollMs = Date.now() - pollStart;
      try { this._updateNetworkQuality(); } catch(e) {}
    }
  },

  // ── Vollabgleich: alle Protokolle ab dem Stand des Snapshots neu einlesen ──
  // Heilt einen Rechner, dessen Lesestand an Ops vorbeigelaufen ist (Lesefehler,
  // Absturz zwischen Anwenden und Merken, verworfener Schub): Jede Op wird
  // erneut angeboten; die Stempel (Last-Write-Wins je Spalte) sorgen dafür,
  // dass nichts Neueres überschrieben wird, Upserts und Natural-Key-Updates
  // sind wiederholbar. Ops, die der Snapshot laut snapmeta schon enthält,
  // werden NICHT erneut eingespielt (sie sind im Snapshot, ein Wiederholen
  // könnte bei fehlendem Stempel Neueres zurückdrehen).
  async vollabgleich(quelle = 'manuell') {
    const dir = this._syncDirV3();
    if (!dir || !this.db || !this._v3Ready) return { ok: false, grund: 'Kein Ordner verbunden oder Abgleich nicht bereit' };
    if (this._pollBusy) return { ok: false, grund: 'Abgleich läuft gerade – bitte gleich noch einmal' };
    this._pollBusy = true;
    const t0 = Date.now();
    let gelesen = 0, angewendet = 0, dateien = 0, fehler = 0;
    try {
      let meta = null;
      try { meta = JSON.parse(await (await dir.getFileHandle(this._snapMetaName(), { create: false })).getFile().then(f => f.text())); } catch(e) {}
      const base = (meta && meta.offsets) || {};
      const prefix = this._oplogPrefix();
      const mine = this._myOplogName();
      const batch = [];
      const neueOffsets = [];
      for await (const [name, h] of dir.entries()) {
        if (!name.startsWith(prefix) || !name.endsWith('.jsonl')) continue;
        try {
          const r = await this._leseLogDatei(h, base[name] || 0);
          dateien++;
          if (!r) continue;
          batch.push(...r.lines);
          gelesen += r.lines.length;
          if (name !== mine) neueOffsets.push([name, r.gelesen]);
        } catch(e) { fehler++; }
      }
      // uid-Mengen kurz beiseitelegen, damit bereits gesehene Ops erneut angeboten
      // werden; die Stempel entscheiden, was wirklich geschrieben wird
      const fremd = this._appliedForeignUids, eigen = this._ownLogUids;
      this._appliedForeignUids = new Set(); this._ownLogUids = new Set();
      try { angewendet = this._applyOps(batch); }
      finally {
        batch.forEach(l => { try { const op = JSON.parse(l); if (op && op.uid) (fremd || (this._appliedForeignUids)).add(op.uid); } catch(e) {} });
        this._appliedForeignUids = fremd || this._appliedForeignUids; this._ownLogUids = eigen || new Set();
      }
      neueOffsets.forEach(([name, off]) => { if ((this._logOffsets[name] || 0) < off) this._logOffsets[name] = off; });
      try { this._entdoppleWiedervorlagen(); } catch(e) {}
      BhkSpur.notiere('abgleich', 'Vollabgleich', { ok: !fehler, ms: Date.now() - t0, fehler: fehler ? `${fehler} Protokoll(e) nicht lesbar` : null, info: `${quelle}: ${dateien} Protokolle, ${gelesen} Ops gelesen, ${angewendet} angewendet` });
      if (angewendet) { try { this._smartRefresh(); } catch(e) {} }
      return { ok: true, dateien, gelesen, angewendet, fehler, ms: Date.now() - t0 };
    } catch(e) {
      BhkSpur.notiere('abgleich', 'Vollabgleich', { ok: false, ms: Date.now() - t0, fehler: e });
      return { ok: false, grund: e && e.message || String(e) };
    } finally {
      this._pollBusy = false;
    }
  },
  // Prüfung je Azubi: Was steht lokal, welche Ops zu diesem Azubi liegen in den
  // Protokollen, und welche davon hat dieser Rechner nie angewendet?
  async azubiPruefen(sid) {
    sid = parseInt(sid);
    const s = this.query('SELECT id, nachname, vorname FROM schueler WHERE id=?', [sid])[0];
    const out = { sid, name: s ? `${s.nachname}, ${s.vorname}` : '(unbekannt)', lokal: {}, protokolle: [], unbekannt: [], verworfen: [], gesamtOps: 0, zwangOps: 0, zwangUnbekannt: 0, zwangLetzte: 0, ordner: this._syncDirV3() ? (this._syncDirV3().name || '') : '', hauptordner: this.dirHandle ? (this.dirHandle.name || '') : '', bhkFehlt: this._bhkFehlt || '', protokolleAusserhalb: (this._protokolleAusserhalb || []).map(e => ({ datei: e.name, groesse: e.groesse, zuletzt: new Date(e.juengste).toLocaleString('de-DE') })), datenbank: this.autoLoadedDbName || '', andereDatenbanken: (this._fremdeDatenbanken || []).map(e => ({ datenbank: e.slug, protokolle: e.dateien, zuletzt: new Date(e.juengste).toLocaleString('de-DE') })), versatzMs: this._uhrVersatzMs || 0, build: this.BUILD, rechner: this._getClientId() };
    out.lokal.wochen = this.query('SELECT ausbildungsjahr aj, kalenderwoche kw, maengel_codes codes, fehltage, geprueft, bemerkung FROM kw_status WHERE schueler_id=? ORDER BY aj, kw', [sid]);
    out.lokal.wochenMitCodes = out.lokal.wochen.filter(w => w.codes).length;
    out.lokal.ergebnisse = this.query('SELECT ke.kontrolltermin_id termin, ke.ergebnis, ke.geaendert_am, ke.geaendert_von FROM kontrollergebnisse ke WHERE ke.schueler_id=? ORDER BY ke.id', [sid]);
    out.lokal.stempel = this._rowStamps ? [...this._rowStamps.keys()].filter(k => k.startsWith('kw_status|schueler_id:' + sid + '|') || k.startsWith('kontrollergebnisse|') && k.includes('schueler_id:' + sid)).length : 0;
    const dir = this._syncDirV3();
    if (!dir) { out.hinweis = 'Kein Ordner verbunden – nur lokaler Stand'; return out; }
    const bekannt = (uid) => (this._appliedForeignUids && this._appliedForeignUids.has(uid)) || (this._ownLogUids && this._ownLogUids.has(uid));
    const prefix = this._oplogPrefix();
    for await (const [name, h] of dir.entries()) {
      if (!name.startsWith(prefix) || !name.endsWith('.jsonl')) continue;
      const eintrag = { protokoll: name, ops: 0, unbekannt: 0, lesestand: this._logOffsets[name] || (name === this._myOplogName() ? this._myLogSize : 0), groesse: 0 };
      try {
        const f = await h.getFile();
        eintrag.groesse = f.size;
        const text = await f.text();
        text.split('\n').forEach(l => {
          if (!l.trim()) return;
          let op; try { op = JSON.parse(l); } catch(e) { return; }
          if (!op || !op.sql) return;
          const opSid = op.sid != null ? op.sid : this._azubiAusOp(op.sql, op.params);
          if (opSid !== sid) return;
          eintrag.ops++; out.gesamtOps++;
          const kurz = () => ({ protokoll: name, zeit: op.ts ? new Date(op.ts).toLocaleString('de-DE') : '', rechner: op.c || '', sql: String(op.sql).slice(0, 70), zwang: op.zwang ? 'ja' : '' });
          // Ausgeschriebener Stand (standAusschreiben): zählen und die jüngste Zeit merken
          if (op.zwang) { out.zwangOps++; if (op.ts > (out.zwangLetzte || 0)) out.zwangLetzte = op.ts; if (op.uid && !bekannt(op.uid)) out.zwangUnbekannt++; }
          if (op.uid && !bekannt(op.uid)) { eintrag.unbekannt++; if (out.unbekannt.length < 40) out.unbekannt.push(kurz()); }
          // „Bekannt“ heißt nur: gelesen. Eine Op, die beim Lesen älter war als
          // der lokale Stempel derselben Spalten, wurde VERWORFEN (Last-Write-
          // Wins) – der Rechner zeigt dann seinen eigenen Wert, obwohl er die
          // Op kennt. Das ist der häufigste Grund für „bei mir steht etwas
          // anderes“, und bhk.pruefen sagte bisher „alles angewendet“.
          // Nur zählen, wenn der lokale Stempel von einem ANDEREN Rechner als
          // dem Absender stammt – eine vom Absender selbst später ersetzte Op
          // (z.B. nach „für alle übernehmen“) ist überholt, nicht verworfen.
          else if (op.uid && op.c !== this._getClientId() && this._lwwSkip(op) && this._lwwGewinner(op) !== op.c) { eintrag.verworfen = (eintrag.verworfen || 0) + 1; if (out.verworfen.length < 40) out.verworfen.push({ ...kurz(), lokalVon: this._lwwGewinner(op) }); }
        });
      } catch(e) { eintrag.fehler = e && e.message || String(e); }
      out.protokolle.push(eintrag);
    }
    out.unbekanntGesamt = out.protokolle.reduce((n, p) => n + (p.unbekannt || 0), 0);
    out.verworfenGesamt = out.protokolle.reduce((n, p) => n + (p.verworfen || 0), 0);
    return out;
  },

  // ── Stand DIESES Rechners für alle: Durchsicht eines Azubis oder eines
  //    ganzen Termins als NEUESTE Änderung ins Protokoll schreiben ──
  // Wenn zwei Rechner nach einem Konflikt dauerhaft verschiedene Stände zeigen
  // (Uhrversatz, verlorener Lesestand, gegenseitig verworfene Ops), ist der
  // Vollabgleich die sanfte Heilung – er dreht Neueres nicht zurück. Sollen
  // die Kollegen aber genau DIESEN Stand haben, schreibt diese Funktion jede
  // Zeile der Durchsicht (Kontrollergebnis, alle Wochen des Azubis, Mängel,
  // Wiedervorlagen samt Notizen, die jüngsten Archiv-Snapshots) als Upsert mit
  // frischem Stempel ins eigene Protokoll. Der Stempel liegt über allem, was
  // dieser Rechner je gesehen hat (Lamport-Uhr, Serverzeit), deshalb übernimmt
  // jeder Kollege den Stand – auch wenn dort etwas anderes stand. Lokal ändert
  // sich nichts (gleiche Werte). Kein DELETE: Wochen, die nur beim Kollegen
  // existieren, bleiben dort – Löschen und Neuanlegen änderte kw_status-
  // Kennungen, an denen Wiedervorlagen hängen. Die Kennung des Kontroll-
  // ergebnisses wird nicht mitgeschickt (natürlicher Schlüssel Termin+Azubi),
  // Verweise darauf löst der Empfänger gegen seine Zeile auf (_rewriteKeRef).
  // Rückgabe { azubis, zeilen, ops, text }: text = dieselben Ops als
  // Änderungsdatei (Notausgang: Wartung → Verbindung → „Änderungsdatei
  // einspielen“ auf dem anderen Rechner, falls das Protokoll ihn nicht erreicht).
  standAusschreiben({ terminId, schuelerId } = {}) {
    terminId = terminId != null ? Number(terminId) : null;
    const sids = schuelerId != null ? [Number(schuelerId)]
      : terminId != null ? this.query('SELECT schueler_id FROM kontrollergebnisse WHERE kontrolltermin_id=? ORDER BY schueler_id', [terminId]).map(r => r.schueler_id)
      : [];
    const ab = this._dirtyOps.length;
    let zeilen = 0;
    const upsert = (table, row, keyCols, mitId) => {
      const cols = Object.keys(row).filter(c => mitId || c !== 'id');
      const set = cols.filter(c => !keyCols.includes(c));
      if (!set.length) return;
      this.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(${keyCols.join(',')}) DO UPDATE SET ${set.map(c => `${c}=excluded.${c}`).join(', ')}`, cols.map(c => row[c]));
      zeilen++;
    };
    // Zwang: Die Ops tragen `zwang: 1`. Ein Empfänger wendet sie IMMER an und
    // setzt seine Stempel darauf – auch wenn er für dieselben Felder einen
    // Stempel aus der Zukunft hat (alte Uhr, die vorging), den dieser Rechner
    // nie gesehen hat und mit der Lamport-Uhr deshalb nicht überbieten kann.
    this._opZwang = true;
    try {
    for (const sid of sids) {
      const kes = terminId != null
        ? this.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, sid])
        : this.query('SELECT * FROM kontrollergebnisse WHERE schueler_id=? ORDER BY id', [sid]);
      for (const ke of kes) {
        upsert('kontrollergebnisse', ke, ['kontrolltermin_id', 'schueler_id'], false);
        this.query('SELECT * FROM kw_maengel WHERE kontrollergebnis_id=?', [ke.id]).forEach(m => upsert('kw_maengel', m, ['kontrollergebnis_id', 'ausbildungsjahr', 'kalenderwoche'], false));
        this.query('SELECT * FROM wiedervorlagen WHERE kontrollergebnis_id=?', [ke.id]).forEach(w => {
          upsert('wiedervorlagen', w, ['id'], true);
          this.query('SELECT * FROM wiedervorlage_notizen WHERE wiedervorlage_id=?', [w.id]).forEach(n => upsert('wiedervorlage_notizen', n, ['id'], true));
        });
        this.query('SELECT * FROM durchsicht_snapshots WHERE kontrollergebnis_id=? ORDER BY id DESC LIMIT 3', [ke.id]).forEach(sn => upsert('durchsicht_snapshots', sn, ['id'], true));
      }
      this.query('SELECT * FROM kw_status WHERE schueler_id=? ORDER BY ausbildungsjahr, kalenderwoche', [sid]).forEach(k => upsert('kw_status', k, ['schueler_id', 'ausbildungsjahr', 'kalenderwoche'], false));
    }
    } finally { this._opZwang = false; }
    const ops = this._dirtyOps.slice(ab);
    const cid = this._getClientId();
    const text = ops.map(o => JSON.stringify({ uid: o.uid, ts: o.ts, seq: o.seq, c: cid, sql: o.sql, params: o.params, zwang: 1 })).join('\n') + (ops.length ? '\n' : '');
    try { BhkSpur.notiere('anhaengen', 'Stand ausgeschrieben', { ok: true, info: `${sids.length} Azubi(s), ${zeilen} Zeilen, ${ops.length} Ops${terminId != null ? ` (Termin ${terminId})` : ''}` }); } catch(e) {}
    if (ops.length) this.sofortSpeichern('Stand ausschreiben').catch(() => {});
    return { azubis: sids.length, zeilen, ops: ops.length, text };
  },
  // Die Ops eines Ausschreibens als Datei (Notausgang)
  standAlsDatei(text, kennung) {
    if (!text) return this.toast('Nichts auszuschreiben', 'info');
    const blob = new Blob([text], { type: 'application/x-ndjson' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.safeFilename(['bhk_stand', this.autoLoadedDbName || 'db', kennung || '', this._getClientId(), new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')], 'jsonl');
    a.click();
    this.toast('Stand als Datei gesichert – auf dem anderen Rechner unter Wartung → Verbindung → „Änderungsdatei einspielen“', 'success');
  },

  // Eine Log-Datei ab Offset lesen: liefert vollständige Zeilen + Lesestand
  // (= konsumierte Bytes; eine angerissene Zeile wird beim nächsten Mal
  // nachgelesen). Wirft bei Lesefehlern – der Aufrufer entscheidet pro Datei.
  async _leseLogDatei(h, off) {
    const f = await h.getFile();
    if (f.size < off) off = 0; // Datei kleiner als Lesestand → von vorn (uid-Set dedupt)
    if (f.size <= off) return null;
    const text = await f.slice(off).text();
    const nl = text.lastIndexOf('\n');
    if (nl < 0) return null; // Zeile noch unvollständig geschrieben
    const chunk = text.slice(0, nl + 1);
    const lines = [];
    chunk.split('\n').forEach(l => { if (l.trim()) lines.push(l); });
    return { lines, gelesen: off + new TextEncoder().encode(chunk).length, size: f.size };
  },

  // Ops (JSONL-Zeilen) nach Zeitstempel geordnet anwenden
  _applyOps(lines) {
    if (!lines.length) return 0;
    if (!this._appliedForeignUids) this._appliedForeignUids = new Set();
    // Großzügige Schwelle: Nach einem clear() schützt bei "geschrumpft
    // gemeldeter Datei + off=0" nur noch dieses Set vor Massen-Re-Apply.
    if (this._appliedForeignUids.size > 200000) this._appliedForeignUids.clear();
    const ops = [];
    for (const line of lines) {
      try { const op = JSON.parse(line); if (op && op.sql) ops.push(op); } catch(e) {}
    }
    // Deterministische Ordnung: Erfassungszeit, dann Client, dann dessen
    // laufende Nummer. Ein Zufalls-Tiebreaker (uid) zerstörte die Reihenfolge
    // innerhalb einer Millisekunde – abhängige Ops (INSERT, dann UPDATE
    // derselben Zeile) kamen beim Empfänger verdreht an.
    ops.sort((a, b) => (a.ts || 0) - (b.ts || 0)
      || String(a.c || '').localeCompare(String(b.c || ''))
      || (a.seq || 0) - (b.seq || 0));
    let applied = 0;
    const fehlgeschlagen = [];
    // Ein Schub in EINER Transaktion mit wiederverwendeten Anweisungen: 15.000
    // Ops eines Kontrolltags brauchten einzeln 2–4 s Stillstand (Autocommit
    // je Anweisung, jedes Mal neu übersetzt). Savepoint statt BEGIN, damit es
    // auch innerhalb einer laufenden Transaktion (Datenbank-Tools) geht. Eine
    // gescheiterte Anweisung rollt nur sich selbst zurück, nie den Schub.
    const anweisungen = new Map();
    const lauf = (sql, params) => {
      let st = anweisungen.get(sql);
      if (!st) { st = this.db.prepare(sql); anweisungen.set(sql, st); }
      st.run(params || []);
    };
    let savepoint = false;
    try { this.db.run('SAVEPOINT bhk_apply'); savepoint = true; } catch(e) {}
    try {
      for (const op of ops) {
        if (op.uid && (this._appliedForeignUids.has(op.uid) || (this._ownLogUids && this._ownLogUids.has(op.uid)))) continue;
        // Lamport-Uhr: eigene künftige Ops müssen NACH allem liegen, was wir
        // gesehen haben – sonst verliert ein Client mit nachgehender Uhr jede
        // kausal spätere Änderung in der ts-Sortierung der Empfänger.
        if (op.ts && op.ts > (this._maxSeenTs || 0)) this._maxSeenTs = op.ts;
        // Alte Protokollzeilen ohne feste Zeitspalten: mit der Zeit der Op
        // nachspielen, nicht mit der Uhr dieses Rechners (siehe _zeitDefaultsEinfrieren)
        if (op.ts) op.sql = this._zeitDefaultsEinfrieren(op.sql, this._lokalZeit(op.ts));
        try {
          if (!this._lwwSkip(op)) {
            this._opAusfuehren(op, lauf);
            this._notiereStamp(op.sql, op.params, op.ts, op.c, op.seq, op.zwang);
            this._merkeBetroffenenAzubi(op.sql, op.params);
            applied++;
          }
        } catch(e) {
          fehlgeschlagen.push(op);
        }
        if (op.uid) this._appliedForeignUids.add(op.uid);
      }
      // Zweiter Durchlauf: Bei Uhren-Versatz zwischen Clients kann eine abhängige
      // Op (z.B. Ergebnis zu einem Termin) im selben Batch VOR ihrer Grundlage
      // einsortiert sein. Ein einzelner Wiederholungsversuch heilt das; was dann
      // noch scheitert, ist wirklich defekt und wird gemeldet.
      let doppelt = 0;
      for (const op of fehlgeschlagen) {
        try {
          this._opAusfuehren(op, lauf);
          this._notiereStamp(op.sql, op.params, op.ts, op.c, op.seq, op.zwang);
          this._merkeBetroffenenAzubi(op.sql, op.params);
          applied++;
        } catch(e) {
          // Schon vorhandene Zeile (Op steckt bereits im Snapshot): kein Fehler,
          // nur zählen – Hunderte Einzelzeilen füllten sonst die Konsole
          if (/UNIQUE constraint/i.test(String(e.message || ''))) doppelt++;
          else console.warn('[SyncV3] Op übersprungen:', e.message, (op.sql || '').slice(0, 60));
        }
      }
      if (doppelt) {
        this._doppelteOps = (this._doppelteOps || 0) + doppelt;
        console.log(`[SyncV3] ${doppelt} Op(s) übersprungen – Zeilen bereits vorhanden (Snapshot enthielt sie schon)`);
      }
    } finally {
      anweisungen.forEach(st => { try { st.free(); } catch(e) {} });
      if (savepoint) { try { this.db.run('RELEASE bhk_apply'); } catch(e) {} }
    }
    if (applied) { try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {} }
    return applied;
  },

  // ── Zeilen-/Spalten-Stempel für Last-Write-Wins (ALLE Tabellen) ──
  // Pro Zeile (Tabelle + Schlüssel) merken wir uns je Spalte, welche Op sie
  // zuletzt gesetzt hat – als (ts, client, seq), also exakt die Ordnung, in der
  // _applyOps sortiert. Eine eintreffende Op wird nur verworfen, wenn JEDE
  // ihrer Nutzspalten lokal nachweislich von einer SPÄTEREN Op gesetzt wurde.
  // Vorher gab es diesen Schutz nur für kontrollergebnisse; kw_status,
  // Stammdaten, Wiedervorlagen usw. übernahmen stur die zuletzt EMPFANGENE
  // Op – zwei Nutzer, die dieselbe Zeile innerhalb des Poll-Fensters änderten,
  // sahen danach dauerhaft verschiedene Stände.
  _rowStamps: null,
  _spaltenAusSet(setTeil) {
    // Ziffern gehören dazu: p_1_1_gefuehrt und p_1_5_gefuehrt hießen sonst beide
    // „_gefuehrt“ und teilten sich einen Stempel – die Änderung am einen verwarf
    // beim Kollegen die am anderen
    return (setTeil.match(/[a-z_][a-z0-9_]*\s*=/gi) || [])
      .map(x => x.replace(/\s*=$/, '').trim().toLowerCase())
      .filter(c => c !== 'geaendert_am' && c !== 'geaendert_von' && c !== 'excluded');
  },
  // Signatur einer Schreib-Op: { table, key, cols } – für UPDATE … WHERE k=? [AND …]
  // und für UPSERTs (INSERT … ON CONFLICT(k…) DO UPDATE SET …). Sonst null.
  // Die SQL-Struktur (Tabelle, Spalten, Schlüsselbedingungen, Parameter-
  // Positionen) hängt nur vom SQL-Text ab und wird je Text einmal zerlegt –
  // ein Schub aus 15.000 gleichartigen Ops lief sonst 45.000-mal durch die
  // regulären Ausdrücke (Stempel, LWW-Prüfung, betroffener Azubi).
  _sigCache: null,
  _sigStruktur(sql) {
    if (!this._sigCache) this._sigCache = new Map();
    if (this._sigCache.has(sql)) return this._sigCache.get(sql);
    if (this._sigCache.size > 500) this._sigCache.clear();
    let s = null;
    let m = sql.match(/^\s*UPDATE\s+([A-Za-z_]+)\s+SET\s([\s\S]*?)\s+WHERE\s([\s\S]*)$/i);
    if (m) {
      const cols = this._spaltenAusSet(m[2]);
      if (cols.length) {
        const conds = m[3].trim().split(/\s+AND\s+/i);
        let pi = (m[2].match(/\?/g) || []).length;
        const bedingungen = [];
        let ok = true;
        for (const c of conds) {
          const mc = c.trim().match(/^([A-Za-z_]+)\s*=\s*(\?|-?\d+|'[^']*')$/);
          if (!mc) { ok = false; break; } // komplexere Bedingung → keine zeilengenaue Signatur
          if (mc[2] === '?') bedingungen.push({ col: mc[1].toLowerCase(), pi: pi++ });
          else if (mc[2][0] === "'") bedingungen.push({ col: mc[1].toLowerCase(), wert: mc[2].slice(1, -1) });
          else bedingungen.push({ col: mc[1].toLowerCase(), wert: Number(mc[2]) });
        }
        if (ok) s = { table: m[1].toLowerCase(), cols, bedingungen };
      }
    } else {
      m = sql.match(/^\s*INSERT(?:\s+OR\s+\w+)?\s+INTO\s+([A-Za-z_]+)\s*\(([^)]*)\)\s*VALUES\s*\([\s\S]*?\)\s*ON\s+CONFLICT\s*\(([^)]*)\)\s*DO\s+UPDATE\s+SET\s([\s\S]*)$/i);
      if (m) {
        const bedingungen = [];
        let ok = true;
        for (const k of m[3].split(',').map(x => x.trim().toLowerCase())) {
          const pi = this._paramIndexForColumn(sql, k);
          if (pi < 0) { ok = false; break; }
          bedingungen.push({ col: k, pi });
        }
        const cols = this._spaltenAusSet(m[4]);
        if (ok && cols.length) s = { table: m[1].toLowerCase(), cols, bedingungen };
      } else {
        s = this._sigEinstellung(sql) || this._sigLoeschung(sql);
      }
    }
    this._sigCache.set(sql, s);
    return s;
  },
  // INSERT OR REPLACE INTO einstellungen (schluessel,wert): fast alle
  // Einstellungen werden so geschrieben und hatten keinen Stempel – bei zwei
  // fast gleichzeitigen Änderungen behielt jeder Rechner die zuletzt EMPFANGENE.
  _sigEinstellung(sql) {
    if (!/^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+einstellungen\s*\(\s*schluessel\s*,\s*wert\s*\)\s*VALUES\s*\(/i.test(sql)) return null;
    const inhalt = this._valuesContent(sql);
    const t = inhalt ? this._splitTokens(inhalt) : [];
    if (t.length !== 2) return null;
    const b = t[0] === '?' ? { col: 'schluessel', pi: 0 } : (/^'[^']*'$/.test(t[0]) ? { col: 'schluessel', wert: t[0].slice(1, -1) } : null);
    return b ? { table: 'einstellungen', cols: ['wert'], bedingungen: [b] } : null;
  },
  // DELETE einer Woche (natürlicher Schlüssel). Der Stempel „*“ gilt für die
  // ganze Zeile: ein älteres Löschen („O“ auf leere Woche) nimmt keinen später
  // eingetragenen Mangel weg, ein älterer Eintrag belebt keine später gelöschte
  // Woche. Nur für kw_status – Zeilen mit eigener Kennung bleiben gelöscht.
  _sigLoeschung(sql) {
    return /^\s*DELETE\s+FROM\s+kw_status\s+WHERE\s+schueler_id\s*=\s*\?\s+AND\s+ausbildungsjahr\s*=\s*\?\s+AND\s+kalenderwoche\s*=\s*\?\s*$/i.test(sql)
      ? { table: 'kw_status', cols: ['*'], bedingungen: [{ col: 'schueler_id', pi: 0 }, { col: 'ausbildungsjahr', pi: 1 }, { col: 'kalenderwoche', pi: 2 }] } : null;
  },
  // Welche Spalten dieser Op sind lokal schon NEUER gesetzt? (Last-Write-Wins
  // je Spalte.) null = keine Aussage möglich
  _lwwNeuere(op) {
    if (op.zwang) return null;
    const sig = this._opSignatur(op.sql, op.params);
    const eintrag = sig && this._rowStamps && this._rowStamps.get(sig.table + '|' + sig.key);
    if (!eintrag) return null;
    const st = { ts: op.ts || 0, c: op.c || '', seq: op.seq || 0 };
    const weg = eintrag['*'] && this._stampNeuer(eintrag['*'], st);
    if (sig.cols[0] === '*') return { sig, alle: weg || Object.values(eintrag).some(s => s && this._stampNeuer(s, st)), spalten: [] };
    const spalten = sig.cols.filter(c => eintrag[c] && this._stampNeuer(eintrag[c], st));
    return { sig, alle: !!weg || spalten.length === sig.cols.length, spalten };
  },
  // Eine Op ausführen, ohne lokal neuere Spalten zurückzudrehen: Trägt sie
  // mehrere Spalten und ist nur ein Teil davon überholt, werden die neueren
  // Werte vorher gelesen und danach zurückgeschrieben. Vorher galt dann die
  // ganze Op – eine spätere Änderung des Kollegen war weg, und beide Rechner
  // zeigten auf Dauer Verschiedenes („erledigt“ hier, „offen“ dort).
  _opAusfuehren(op, lauf) {
    let halten = null;
    try {
      const n = this._lwwNeuere(op);
      if (n && !n.alle && n.spalten.length) {
        const teile = n.sig.key.split('|').map(x => { const i = x.indexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; });
        const wo = teile.map(([c]) => c + '=?').join(' AND ');
        const zeile = this.query(`SELECT ${n.spalten.join(',')} FROM ${n.sig.table} WHERE ${wo}`, teile.map(t => t[1]))[0];
        if (zeile) halten = { sql: `UPDATE ${n.sig.table} SET ${n.spalten.map(c => c + '=?').join(',')} WHERE ${wo}`, params: [...n.spalten.map(c => zeile[c]), ...teile.map(t => t[1])] };
      }
      // Hier geleerte Woche, die der Kollege DANACH geändert hat (UPDATE auf eine
      // Zeile, die es hier nicht mehr gibt): Zeile wieder anlegen, sonst ginge
      // sein Eintrag hier still ins Leere
      if (n && !n.alle && n.sig.table === 'kw_status' && n.sig.cols[0] !== '*' && /^\s*UPDATE/i.test(op.sql)) {
        const e = this._rowStamps.get('kw_status|' + n.sig.key);
        const w = n.sig.key.split('|').map(x => x.split(':'));
        if (e && e['*'] && w.map(x => x[0]).join() === 'schueler_id,ausbildungsjahr,kalenderwoche' && this.query('SELECT 1 AS da FROM schueler WHERE id=?', [w[0][1]]).length) {
          this.db.run('INSERT OR IGNORE INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche) VALUES (?,?,?)', w.map(x => Number(x[1])));
        }
      }
    } catch(e) { halten = null; }
    lauf(op.sql, op.params);
    if (halten) { try { this.db.run(halten.sql, halten.params); } catch(e) { console.warn('[SyncV3] Neuere Spalten nicht gehalten:', e.message); } }
  },
  _opSignatur(sql, params) {
    if (!sql) return null;
    params = params || [];
    const s = this._sigStruktur(sql);
    if (!s) return null;
    const key = [];
    for (const b of s.bedingungen) {
      if ('pi' in b) { if (b.pi >= params.length) return null; key.push(b.col + ':' + String(params[b.pi])); }
      else key.push(b.col + ':' + String(b.wert));
    }
    return { table: s.table, key: key.join('|'), cols: s.cols };
  },
  _stampNeuer(a, b) {
    if ((a.ts || 0) !== (b.ts || 0)) return (a.ts || 0) > (b.ts || 0);
    const ca = String(a.c || ''), cb = String(b.c || '');
    if (ca !== cb) return ca.localeCompare(cb) > 0;
    return (a.seq || 0) > (b.seq || 0);
  },
  // zwang: Stempel dieser Op übernehmen, auch wenn lokal ein neuerer steht
  // (Stand ausschreiben – siehe standAusschreiben)
  _notiereStamp(sql, params, ts, c, seq, zwang) {
    try {
      if (!ts) return;
      const sig = this._opSignatur(sql, params);
      if (!sig) return;
      if (!this._rowStamps) this._rowStamps = new Map();
      // Nie ALLE Stempel wegwerfen: vorher wurde die ganze Karte geleert, sobald
      // sie 2 × STAMPS_MAX überschritt – danach fiel jede Kontrollergebnis-Zeile
      // auf die Rückfallregel über geaendert_am zurück und kw_status hatte gar
      // keinen Schutz mehr. Jetzt werden nur die ältesten Zeilen verdrängt.
      if (this._rowStamps.size > this.STAMPS_MAX * 2) this._stampsEindampfen();
      const k = sig.table + '|' + sig.key;
      const eintrag = this._rowStamps.get(k) || {};
      const st = { ts, c: c || '', seq: seq || 0 };
      sig.cols.forEach(col => { if (zwang || !eintrag[col] || this._stampNeuer(st, eintrag[col])) eintrag[col] = st; });
      this._rowStamps.set(k, eintrag);
    } catch(e) {}
  },
  // Stempel in den Snapshot schreiben (vor dem Export) bzw. daraus laden
  // (Bootstrap, Snapshot-Tausch). Ohne das wüsste ein Client nach dem Tausch
  // oder Neustart nichts über die Aktualität der Zeilen im Snapshot – seine
  // eigenen, älteren Nachzügler-Ops überschrieben dann neuere Werte der
  // Kollegen. Lokale Tabelle, nie als Op geloggt.
  // Kompakte Ablage „spalte=ts,client,seq;…“ statt JSON: 50.000 Stempel
  // belegten als JSON 16 MB in jedem Snapshot und jeder Sicherung.
  STAMPS_MAX: 20000,
  _stampText(v) {
    return Object.entries(v).map(([col, s]) => `${col}=${s.ts || 0},${s.c || ''},${s.seq || 0}`).join(';');
  },
  _stampAusText(t) {
    if (!t) return null;
    if (t[0] === '{') { try { return JSON.parse(t); } catch(e) { return null; } } // alte JSON-Fassung
    const v = {};
    t.split(';').forEach(teil => {
      const i = teil.indexOf('=');
      if (i < 0) return;
      const [ts, c, seq] = teil.slice(i + 1).split(',');
      v[teil.slice(0, i)] = { ts: Number(ts) || 0, c: c || '', seq: Number(seq) || 0 };
    });
    return v;
  },
  // Nur die jüngsten STAMPS_MAX Zeilen behalten (älteste Stempel verdrängen)
  _stampsEindampfen() {
    try {
      if (!this._rowStamps || this._rowStamps.size <= this.STAMPS_MAX) return 0;
      const juengster = (v) => Math.max(0, ...Object.values(v).map(s => s.ts || 0));
      const eintraege = [...this._rowStamps].sort((a, b) => juengster(b[1]) - juengster(a[1]));
      const weg = eintraege.length - this.STAMPS_MAX;
      this._rowStamps = new Map(eintraege.slice(0, this.STAMPS_MAX));
      return weg;
    } catch(e) { return 0; }
  },
  _stampsSpeichern() {
    try {
      this.db.run('CREATE TABLE IF NOT EXISTS bhk_stamps (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
      this.db.run('DELETE FROM bhk_stamps');
      if (!this._rowStamps || !this._rowStamps.size) return;
      // Nur die jüngsten STAMPS_MAX Zeilen mitschreiben (älteste Stempel zuerst verwerfen)
      let eintraege = [...this._rowStamps];
      if (eintraege.length > this.STAMPS_MAX) {
        const juengster = (v) => Math.max(0, ...Object.values(v).map(s => s.ts || 0));
        eintraege.sort((a, b) => juengster(b[1]) - juengster(a[1]));
        eintraege = eintraege.slice(0, this.STAMPS_MAX);
      }
      const st = this.db.prepare('INSERT INTO bhk_stamps (k,v) VALUES (?,?)');
      this.db.run('BEGIN');
      try { for (const [k, v] of eintraege) { st.run([k, this._stampText(v)]); } this.db.run('COMMIT'); }
      catch(e) { try { this.db.run('ROLLBACK'); } catch(_) {} }
      st.free();
    } catch(e) { console.warn('[SyncV3] Stempel speichern:', e.message); }
  },
  _stampsLaden() {
    try {
      const rows = this.query('SELECT k, v FROM bhk_stamps');
      if (!rows.length) return 0;
      if (!this._rowStamps) this._rowStamps = new Map();
      let n = 0;
      rows.forEach(r => {
        const v = this._stampAusText(r.v);
        if (!v) return;
        const eintrag = this._rowStamps.get(r.k) || {};
        Object.keys(v).forEach(col => { if (!eintrag[col] || this._stampNeuer(v[col], eintrag[col])) eintrag[col] = v[col]; if (v[col].ts > (this._maxSeenTs || 0)) this._maxSeenTs = v[col].ts; });
        this._rowStamps.set(r.k, eintrag); n++;
      });
      return n;
    } catch(e) { return 0; }
  },

  // ── Durchsichts-Snapshots kompakt ──
  //  Beim Abschluss eines Termins wurde je Azubi das KOMPLETTE Wochenraster
  //  aller Ausbildungsjahre mit allen Spalten als JSON in den Snapshot
  //  kopiert – rund 28 KB je Durchsicht, bei 4300 Azubis 120 MB, das
  //  Vierfache des Rasters selbst. Archiv-Ansicht und PDF brauchen nur die
  //  Wochen mit Inhalt. Neue Fassung: {v:2, n:<Zeilen>, z:[[aj,kw,codes,
  //  fehltage,behoben,bemerkung?],…]}; Leser verstehen beide Fassungen.
  snapshotKompakt(kwRows) {
    const z = [];
    (kwRows || []).forEach(r => {
      const codes = r.maengel_codes || '', beh = r.behobene_codes || '', bem = r.bemerkung || '', ft = Number(r.fehltage) || 0;
      if (!codes && !beh && !bem && !ft) return;
      const t = [r.ausbildungsjahr, r.kalenderwoche, codes, ft, beh];
      if (bem) t.push(bem);
      z.push(t);
    });
    return JSON.stringify({ v: 2, n: (kwRows || []).length, z });
  },
  snapshotIstAlt(json) { return typeof json === 'string' && /^\s*\[/.test(json); },
  // Zeilen eines Snapshots wie kw_status-Zeilen – aus alter (volle Zeilen)
  // oder neuer (kompakte Tupel) Fassung
  snapshotZeilen(snapOderJson) {
    const json = typeof snapOderJson === 'string' ? snapOderJson : ((snapOderJson && snapOderJson.kw_daten_json) || '[]');
    let d; try { d = JSON.parse(json || '[]'); } catch(e) { return []; }
    if (Array.isArray(d)) return d;
    if (d && Array.isArray(d.z)) return d.z.map(t => ({ ausbildungsjahr: t[0], kalenderwoche: t[1], maengel_codes: t[2] || '', fehltage: t[3] || 0, behobene_codes: t[4] || '', bemerkung: t[5] || '', geprueft: 1 }));
    return [];
  },
  // Kompatibilität: alter Name (kontrollergebnisse-spezifisch)
  _notiereKeSpalten(sql, params, ts) { this._notiereStamp(sql, params, ts, '', 0); },
  _keSpaltenAusSql(setTeil) { return this._spaltenAusSet(setTeil); },

  // Fremde Op verwerfen? Nur wenn jede Nutzspalte lokal von einer späteren Op
  // stammt. Ohne Stempel (frisch nach Reload) greift für kontrollergebnisse
  // der Zeilen-Zeitstempel geaendert_am mit 5 s Toleranz; alle anderen
  // Tabellen werden dann angewendet.
  // Welcher Rechner hat den lokalen Stempel gesetzt, der diese Op schlägt?
  // (für die Diagnose: '' = keiner / Op wäre nicht verworfen)
  _lwwGewinner(op) {
    try {
      const sig = this._opSignatur(op.sql, op.params);
      const eintrag = sig && this._rowStamps && this._rowStamps.get(sig.table + '|' + sig.key);
      if (!eintrag) return '';
      const st = { ts: op.ts || 0, c: op.c || '', seq: op.seq || 0 };
      const neuere = this._lwwNeuere(op);
      if (!neuere || !neuere.alle) return '';
      const sieger = [...sig.cols.map(c => eintrag[c]), eintrag['*'], ...(sig.cols[0] === '*' ? Object.values(eintrag) : [])].filter(s => s && this._stampNeuer(s, st));
      if (!sieger.length) return '';
      return sieger.reduce((a, b) => this._stampNeuer(b, a) ? b : a).c || '';
    } catch(e) { return ''; }
  },
  _lwwSkip(op) {
    try {
      if (op.zwang) return false; // ausgeschriebener Stand gilt immer
      const sig = this._opSignatur(op.sql, op.params);
      if (!sig) return false;
      const neuere = this._lwwNeuere(op);
      if (neuere) return neuere.alle;
      if (sig.table !== 'kontrollergebnisse') return false;
      const m = (op.sql || '').match(/^\s*UPDATE\s+kontrollergebnisse\s+SET\s([\s\S]*?)\s+WHERE\s+kontrolltermin_id=\?\s+AND\s+schueler_id=\?\s*$/i);
      if (!m || !op.params || op.params.length < 2) return false;
      const tsMatch = m[1].match(/geaendert_am='([^']+)'/);
      if (!tsMatch) return false;
      const lokal = this.query('SELECT geaendert_am, erstellt_am FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [op.params[op.params.length - 2], op.params[op.params.length - 1]])[0];
      // Nur angelegt, nie geändert (beim Öffnen des Termins automatisch erzeugte
      // leere Zeile): ihre Uhrzeit sagt nichts über den Inhalt aus
      if (lokal && lokal.erstellt_am && lokal.erstellt_am === lokal.geaendert_am) return false;
      if (!lokal || !lokal.geaendert_am || lokal.geaendert_am <= tsMatch[1]) return false;
      const diffSek = (Date.parse(lokal.geaendert_am.replace(' ', 'T')) - Date.parse(tsMatch[1].replace(' ', 'T'))) / 1000;
      return diffSek > 5;
    } catch(e) { return false; }
  },

  // Welche Azubis haben fremde Ops gerade berührt? (für den gezielten
  // Refresh der offenen Durchsicht – siehe _smartRefresh)
  _betroffeneAzubis: null,
  _merkeBetroffenenAzubi(sql, params) {
    const sid = this._azubiAusOp(sql, params);
    if (sid != null) { if (!this._betroffeneAzubis) this._betroffeneAzubis = new Set(); this._betroffeneAzubis.add(sid); }
    // Termin-Ops (Status, Abschluss, Nachbereitung, Aufteilung) merken
    try {
      if (/^\s*UPDATE\s+kontrolltermine\b/i.test(sql)) {
        const pi = this._paramIndexForColumn(sql, 'id');
        if (pi >= 0 && pi < (params || []).length) { if (!this._betroffeneTermine) this._betroffeneTermine = new Set(); this._betroffeneTermine.add(Number(params[pi])); }
      }
    } catch(e) {}
  },

  // ── Bootstrap nach dem Laden der Snapshot-Datei ──
  async _bootstrapV3() {
    const dir = this._syncDirV3();
    if (!dir) { this._v3Ready = false; return; }
    this._appliedForeignUids = new Set();
    this._ownLogUids = new Set();
    this._logOffsets = {};
    this._myLogSize = 0;
    // Uhrversatz zum Dateiserver vor der ersten eigenen Op kennen
    try { await this._uhrVersatzMessen('start'); } catch(e) {}
    // Eigene Log-Generation fortsetzen (nach Reload/Neustart)
    try {
      const eigen = this._oplogPrefix() + this._getClientId() + '_g';
      let maxGen = 0;
      for await (const [name] of dir.entries()) {
        if (!name.startsWith(eigen) || !name.endsWith('.jsonl')) continue;
        const n = parseInt(name.slice(eigen.length), 10);
        if (!isNaN(n) && n > maxGen) maxGen = n;
      }
      this._logGen = maxGen;
    } catch(e) {}
    let meta = null;
    try {
      const h = await dir.getFileHandle(this._snapMetaName(), { create: false });
      meta = JSON.parse(await (await h.getFile()).text());
    } catch(e) { /* erste Nutzung: kein Snapshot-Meta → Logs komplett anwenden */ }
    // Offsets aus der geladenen Datei selbst (bhk_meta), snapmeta.json nur als Rückfall
    const wahl = this._snapshotMetaWaehlen(this._snapshotMetaIntern(), meta, 'Start');
    const baseOffsets = wahl.offsets;
    // Eigene Protokolle, die nach drei Tagen Stillstand aufgeräumt wurden, sind
    // weg – ihr Lesestand steht aber weiter in snapmeta/bhk_meta und bei den
    // Kollegen. Denselben Namen leer neu zu beginnen hieß: die Kollegen
    // übersprangen alles bis zum alten Lesestand (die ersten Änderungen nach
    // dem Urlaub fehlten bei allen, nach der Kompaktierung auch hier). Deshalb
    // eine Generation über der höchsten je verwendeten beginnen.
    try {
      const eigen = this._oplogPrefix() + this._getClientId() + '_g';
      const namen = new Set([...Object.keys(baseOffsets || {}), ...Object.keys((meta && meta.offsets) || {})]);
      let hoechste = -1;
      namen.forEach(n => {
        if (!n.startsWith(eigen) || !n.endsWith('.jsonl')) return;
        const g = parseInt(n.slice(eigen.length), 10);
        if (!isNaN(g) && g > hoechste) hoechste = g;
      });
      if (hoechste >= this._logGen) {
        let vorhanden = false;
        if (hoechste === this._logGen) { try { await dir.getFileHandle(this._myOplogName(), { create: false }); vorhanden = true; } catch(e) {} }
        if (!vorhanden) this._logGen = hoechste + 1;
      }
    } catch(e) {}
    const prefix = this._oplogPrefix();
    const mine = this._myOplogName();
    const batch = [];
    const fremde = new Map(); // Protokolle ANDERER Datenbanken im selben Ordner
    try {
      for await (const entry of dir.entries()) {
        const name = entry[0], h = entry[1];
        if (name.startsWith('oplog_') && name.endsWith('.jsonl') && !name.startsWith(prefix)) {
          // Feldfall: zwei Kollegen im selben Ordner, aber auf verschiedenen
          // Datenbankdateien (jeder Browser merkt sich seine letzte) – keiner
          // sieht die Änderungen des anderen, und beide melden „keine
          // Änderungen“. Jüngste Änderungszeit je fremder Datenbank merken.
          const m = name.match(/^oplog_(.+)_([a-z0-9]+)_g\d+\.jsonl$/);
          if (m) {
            try {
              const f = await h.getFile();
              const e = fremde.get(m[1]) || { slug: m[1], dateien: 0, juengste: 0 };
              e.dateien++; if (f.lastModified > e.juengste) e.juengste = f.lastModified;
              fremde.set(m[1], e);
            } catch(e) {}
          }
          continue;
        }
        if (!name.startsWith(prefix) || !name.endsWith('.jsonl')) continue;
        const off = baseOffsets[name] || 0;
        // Offset = KONSUMIERTE Bytes, nicht Dateigröße: Endet die Datei mitten
        // in einer halb geschriebenen Zeile (SMB-Flush), wird diese Op beim
        // nächsten Poll ab der Zeilengrenze nachgelesen. Mit "= f.size" wäre
        // sie für immer übersprungen worden – und eine spätere Kompaktierung
        // hätte sie als abgedeckt markiert, ohne dass sie je in einem
        // Snapshot stand.
        // Jede Datei einzeln: Ein Lesefehler lässt den Lesestand auf dem
        // snapmeta-Offset stehen (der nächste Poll liest ab dort), statt
        // den ganzen Bootstrap mit halb gesetzten Offsets abzubrechen.
        let gelesen = off;
        const istEigenes = name.startsWith(this._oplogPrefix() + this._getClientId() + '_g');
        try {
          const r = await this._leseLogDatei(h, off);
          if (r) {
            gelesen = r.gelesen;
            r.lines.forEach(l => {
              if (istEigenes) {
                try { const op = JSON.parse(l); if (op.uid) this._ownLogUids.add(op.uid); batch.push(l); } catch(e) {}
              } else batch.push(l);
            });
          }
        } catch(e) { console.warn('[SyncV3] Bootstrap: Log nicht lesbar, wird nachgelesen:', name, e.message); }
        if (name === mine) this._myLogSize = gelesen;
        else this._logOffsets[name] = gelesen;
      }
      // Endet das EIGENE aktuelle Log in einer angerissenen Zeile (Absturz
      // mitten im Append), nicht dahinter weiterschreiben – das ergäbe eine
      // unlesbare Doppelzeile für alle Leser. Stattdessen sauber auf eine neue
      // Generation drehen; der Lesestand der alten Datei ist notiert.
      try {
        const fh = await dir.getFileHandle(mine, { create: false });
        const echt = (await fh.getFile()).size;
        if (echt > this._myLogSize) {
          this._logOffsets[mine] = this._myLogSize;
          this._logGen++;
          this._myLogSize = 0;
          console.warn('[SyncV3] Eigenes Log endet in halber Zeile – neue Generation ' + this._logGen);
        }
      } catch(e) { /* eigenes Log existiert noch nicht */ }
      // Großes eigenes Log (Rotation nach Fehlversuchen nie erfolgt): schon jetzt
      // drehen, damit das erste Anhängen nicht Megabytes kopiert
      if (this._myLogSize >= this.LOG_ROTATE_BYTES) {
        this._logOffsets[mine] = this._myLogSize;
        this._logGen++;
        this._myLogSize = 0;
        console.warn('[SyncV3] Eigenes Log groß – neue Generation ' + this._logGen);
      }
      // Stempel des Snapshots übernehmen – erst dann die Log-Ops anwenden
      this._stampsLaden();
      // Eigene wie fremde Ops in globaler ts-Ordnung anwenden (eigene sind im
      // Snapshot evtl. noch nicht enthalten); _ownLogUids ist bereits gefüllt,
      // daher eigene NICHT über das uid-Set ausschließen: temporär leeren Set nutzen
      const ownUids = this._ownLogUids;
      this._ownLogUids = new Set();
      this._applyOps(batch);
      this._ownLogUids = ownUids;
      this._snapGen = wahl.gen;
      this._v3Ready = true;
      console.log(`[SyncV3] Bootstrap: ${batch.length} Log-Ops angewendet (${Object.keys(this._logOffsets).length + 1} Logs)`);
      this._fremdeDatenbankenPruefen([...fremde.values()]);
      await this._protokolleAusserhalbPruefen();
      // Große Logs nach dem Start kompaktieren (beschleunigt künftige Starts).
      // Zufällig 20–80 s verzögert: Starten zwei Kollegen morgens zur selben
      // Minute, kompaktierten sonst beide gleichzeitig um das Lock.
      setTimeout(async () => {
        try { if (!this._bulkPending && !this._dbToolsAktiv && await this._compactionDue()) this._compact('start'); } catch(e) {}
      }, 20000 + Math.floor(Math.random() * 60000));
    } catch(e) {
      console.warn('[SyncV3] Bootstrap-Fehler:', e.message);
      this._v3Ready = true; // Polling darf trotzdem starten
    }
  },

  // ── Andere Datenbanken im selben Ordner ──
  // Liegen im Ordner Protokolle einer ANDEREN Datenbankdatei, die in den
  // letzten Tagen beschrieben wurden, arbeitet dort sehr wahrscheinlich ein
  // Kollege – und keiner sieht die Änderungen des anderen. Einmal je Sitzung
  // deutlich sagen; Liste bleibt für Wartung, Zustandsbild und bhk.pruefen.
  FREMDE_DB_TAGE: 7,
  _fremdeDatenbanken: [],
  _fremdeDatenbankenPruefen(liste) {
    try {
      const grenze = Date.now() - this.FREMDE_DB_TAGE * 86400000;
      this._fremdeDatenbanken = (liste || []).filter(e => e.juengste >= grenze).sort((a, b) => b.juengste - a.juengste);
      if (!this._fremdeDatenbanken.length) return;
      const namen = this._fremdeDatenbanken.map(e => `„${e.slug}“ (zuletzt ${new Date(e.juengste).toLocaleString('de-DE')})`).join(', ');
      const text = `Achtung: Im selben Ordner werden gerade auch Protokolle für eine andere Datenbank geschrieben: ${namen}. Diese Datenbank hier heißt „${this.autoLoadedDbName || '?'}“. Alle Kollegen müssen dieselbe Datei öffnen (Name rechts in der Kopfzeile), sonst sieht keiner die Änderungen des anderen.`;
      console.warn('[SyncV3] ' + text);
      try { BhkSpur.notiere('netz', 'Andere Datenbank im Ordner', { ok: false, fehler: 'andere Datenbank', info: namen }); } catch(e) {}
      if (!this._fremdeDbGewarnt) { this._fremdeDbGewarnt = true; this.toast(text, 'warning', 15000); }
    } catch(e) {}
  },

  // ── Protokolle außerhalb von _bhk ──
  // Konnte ein Rechner den Unterordner _bhk nicht öffnen, fällt _syncDirV3()
  // auf den Hauptordner zurück: seine Protokolle liegen dann neben der
  // HTML-Datei, die Kollegen lesen nur in _bhk – wieder sieht keiner den
  // anderen (Feldfall: „8 Protokolle bei Zilz, 16 bei Pix“ bei EINER Datei).
  // Wer _bhk hat, schaut deshalb beim Start auch in den Hauptordner.
  _protokolleAusserhalb: [],
  async _protokolleAusserhalbPruefen() {
    try {
      const root = this.dirHandle, sync = this._syncDirV3();
      if (!root || !sync || root === sync) return;
      const prefix = this._oplogPrefix();
      const grenze = Date.now() - this.FREMDE_DB_TAGE * 86400000;
      const liste = [];
      for await (const [name, h] of root.entries()) {
        if (!name.startsWith('oplog_') || !name.endsWith('.jsonl')) continue;
        try { const f = await h.getFile(); liste.push({ name, groesse: f.size, juengste: f.lastModified, eigeneDb: name.startsWith(prefix) }); } catch(e) {}
      }
      this._protokolleAusserhalb = liste.filter(e => e.juengste >= grenze).sort((a, b) => b.juengste - a.juengste);
      if (!this._protokolleAusserhalb.length) return;
      const n = this._protokolleAusserhalb.length;
      const text = `Achtung: Im Hauptordner (neben der HTML-Datei) liegen ${n} aktuelle Protokoll-Datei(en), die nicht in „_bhk“ stehen (zuletzt ${new Date(this._protokolleAusserhalb[0].juengste).toLocaleString('de-DE')}). Ein Rechner konnte „_bhk“ offenbar nicht öffnen und schreibt daneben – seine Änderungen kommen hier nicht an. Dort: Ordnerrechte prüfen, neu verbinden; danach die Dateien in „_bhk“ verschieben.`;
      console.warn('[SyncV3] ' + text);
      try { BhkSpur.notiere('netz', 'Protokolle außerhalb von _bhk', { ok: false, fehler: 'Hauptordner', info: this._protokolleAusserhalb.map(e => e.name).join(', ') }); } catch(e) {}
      if (!this._ausserhalbGewarnt) { this._ausserhalbGewarnt = true; this.toast(text, 'warning', 20000); }
    } catch(e) {}
  },

  // ── Kompaktierung: Snapshot (DB-Datei) aktualisieren, mit Lock ──
  // Wann lohnt eine Kompaktierung? Schwelle wächst mit dem Snapshot (10 %,
  // mindestens 1,5 MB), höchstens alle 30 Minuten (eigene oder fremde), und
  // nie von selbst über eine sehr schwache Leitung oder im Feldmodus – ein
  // 33-MB-Snapshot über VPN lief sonst regelmäßig ins Zeitlimit und wurde alle
  // fünf Minuten erneut versucht.
  KOMPAKT_MIN_BYTES: 1500000,
  KOMPAKT_ANTEIL: 0.1,
  KOMPAKT_MIN_ABSTAND_MS: 30 * 60000,
  _letzteKompaktierung: 0,     // Zeitpunkt der letzten bekannten Kompaktierung (eigene oder snapmeta.t)
  kompaktSchwelle() { return Math.max(this.KOMPAKT_MIN_BYTES, Math.round((this._lastFileSize || 0) * this.KOMPAKT_ANTEIL)); },
  snapshotTimeoutMs(bytes) { return 120000 + Math.ceil((bytes || 0) / 1048576) * 10000; },
  KOMPAKT_DRINGEND_BYTES: 8 * 1024 * 1024, // ab so vielen ungedeckten Protokoll-Bytes auch über langsame Leitung kompaktieren
  // dringend = ungedeckte Protokolle über KOMPAKT_DRINGEND_BYTES: dann bremst
  // nur noch die getaktete Verbindung und der Mindestabstand – jeder Start
  // läse sonst Megabytes Protokoll und spielte Zehntausende Ops nach
  _kompaktGebremst(dringend = false) {
    if (Date.now() - (this._letzteKompaktierung || 0) < this.KOMPAKT_MIN_ABSTAND_MS) return `letzte Kompaktierung vor ${Math.round((Date.now() - this._letzteKompaktierung) / 60000)} min`;
    if (this.getaktet) return 'getaktete Verbindung (Einstellung)';
    if (dringend) return '';
    if (this.feldmodus) return 'langsame Leitung (Einstellung)';
    if (this._networkQuality === 'very-slow') return 'sehr langsame Leitung';
    return '';
  },
  async _compactionDue() {
    try {
      const dir = this._syncDirV3();
      if (!dir) return false;
      if (this._kompaktGebremst(true)) { BhkSpur.uebersprungen('kompakt', 'automatische Kompaktierung zurückgestellt: ' + this._kompaktGebremst(true)); return false; }
      // Nur Bytes zählen, die der Snapshot noch NICHT abdeckt. Die Gesamtgröße
      // wäre irreführend: verwaiste (aber vollständig abgedeckte) Logs toter
      // Clients ließen sonst jede 5 Minuten eine sinnlose Kompaktierung samt
      // Lock-Kontention anlaufen.
      let covered = {};
      try {
        const mh = await dir.getFileHandle(this._snapMetaName(), { create: false });
        covered = JSON.parse(await (await mh.getFile()).text())?.offsets || {};
      } catch(e) {}
      let offen = 0;
      const prefix = this._oplogPrefix();
      for await (const entry of dir.entries()) {
        const name = entry[0], h = entry[1];
        if (!name.startsWith(prefix) || !name.endsWith('.jsonl')) continue;
        try { offen += Math.max(0, (await h.getFile()).size - (covered[name] || 0)); } catch(e) {}
      }
      if (offen <= this.kompaktSchwelle()) return false; // ungedeckte Ops über der Schwelle → kompakt
      const bremse = this._kompaktGebremst(offen > this.KOMPAKT_DRINGEND_BYTES);
      if (bremse) { BhkSpur.uebersprungen('kompakt', 'automatische Kompaktierung zurückgestellt: ' + bremse); return false; }
      if (offen > this.KOMPAKT_DRINGEND_BYTES) console.log(`[SyncV3] ${Math.round(offen / 1024 / 1024)} MB ungedeckte Protokolle – Kompaktierung trotz langsamer Leitung`);
      return true;
    } catch(e) { return false; }
  },
  async _compact(reason) {
    if (this._tabIsPrimary === false) return this._compactAbgelehnt('Zweit-Registerkarte dieser Datenbank – nur die zuerst geöffnete Registerkarte schreibt den Snapshot'); // Zweit-Tab kompaktiert nie
    if (this._compactInProgress) return this._compactAbgelehnt('läuft bereits');
    if (!this.db || !this.dbFileHandle) return this._compactAbgelehnt('keine Datenbankdatei verbunden');
    // Während eines Imports (Bulk-Modus) nie: der Snapshot enthielte den halben
    // Import, und _bulkOps würde geleert – bulkAlsOps fände danach nichts mehr
    if (this._bulkImport) return this._compactAbgelehnt('Import läuft gerade – Kompaktierung wartet');
    this._compactInProgress = true;
    let writable = null;
    let herzschlag = null;
    const tKompakt = Date.now();
    try {
      const gotLock = await this._acquireLock();
      if (!gotLock) { BhkSpur.notiere('kompakt', 'Kompaktierung', { ok: false, ms: Date.now() - tKompakt, fehler: 'Sperre belegt', art: 'sperre', info: reason }); return this._compactAbgelehnt(`Sperre belegt${this._lockInfo ? ` von „${this._lockInfo.von}“ (seit ${this._lockInfo.alterS} s)` : ''}`); } // ein anderer kompaktiert bereits
      // Fail-open der Sperre (nach drei Fehlern) reicht für einen Snapshot nicht:
      // zwei Clients ohne Sperre schrieben dieselbe Generation
      if (!this._lockNonce) return this._compactAbgelehnt('Sperre konnte nicht gesetzt werden (Sperrmechanismus gestört) – Kompaktierung wartet');
      // Herzschlag ab JETZT: Anhängen und Einlesen vor dem Schreiben können auf
      // langsamer Leitung länger als die Staleness (150 s) dauern
      herzschlag = setInterval(() => { this._refreshLock().catch(() => {}); }, 60000);
      // 1) Eigene Ops sichern + alle fremden Logs vollständig einziehen
      this.ladeText && this._ladeTimer && this.ladeText('Änderungen sichern…');
      await this._saveV3();
      // Eigene Ops, die NICHT im Protokoll stehen, stecken trotzdem im Speicher-
      // abbild: der Snapshot enthielte sie, die Offsets nicht – beim späteren
      // Anhängen spielten alle sie erneut ein (UNIQUE-Meldungen beim Start,
      // 160.000 Ops im Bootstrap). Automatische Läufe warten deshalb; Import und
      // Bereinigung müssen ihren Stand schreiben und laufen weiter.
      if ((this._dirtyOps.length || this._appendHaengt) && (reason === 'groesse' || reason === 'start')) {
        BhkSpur.notiere('kompakt', 'Kompaktierung', { ok: false, ms: Date.now() - tKompakt, fehler: 'eigene Änderungen noch nicht angehängt', info: reason });
        return this._compactAbgelehnt(`${this._dirtyOps.length} eigene Änderung(en) noch nicht angehängt${this._appendHaengt ? ' (Anhängen hängt)' : ''} – Kompaktierung wartet`);
      }
      this.ladeText && this._ladeTimer && this.ladeText('Fremde Änderungen einlesen…');
      await this._pollOplogs();
      // 2) Offsets = eigener LESESTAND. Ein erneuter Verzeichnis-Scan würde
      // Änderungen, die gerade WÄHREND der Kompaktierung angehängt wurden, als
      // "im Snapshot enthalten" markieren, obwohl der Snapshot aus dem Speicher
      // stammt – sie würden anschließend beim Rotieren verworfen.
      const dir = this._syncDirV3();
      const offsets = { ...this._logOffsets, [this._myOplogName()]: this._myLogSize };
      // 2b) Generation MONOTON halten: snapmeta frisch von der Platte lesen.
      // Der lokale _snapGen kann veraltet sein (fremde Kompaktierung noch nicht
      // gesehen) – zwei Clients schrieben dann DIESELBE Generationsnummer und
      // der jeweils andere lud den neuen Snapshot nie.
      let diskGen = 0;
      try {
        const mh = await dir.getFileHandle(this._snapMetaName(), { create: false });
        diskGen = JSON.parse(await (await mh.getFile()).text())?.gen || 0;
      } catch(e) {}
      if (diskGen > (this._snapGen || 0)) {
        // Es gibt einen Snapshot, den wir noch nicht übernommen haben – NICHT
        // blind überschreiben, erst regulär nachladen (nächster Poll).
        return this._compactAbgelehnt(`fremder Snapshot (Generation ${diskGen}) noch nicht übernommen – wird beim nächsten Abgleich geladen`);
      }
      // 3) Memory-Export → Snapshot-Datei (mit Timeout + Zombie-Abort).
      // Vorher Lock auffrischen: _saveV3 + _pollOplogs können auf langsamem
      // Laufwerk zusammen >150s brauchen – ohne Heartbeat gälte unser Lock als
      // stale und ein zweiter Client kompaktierte parallel.
      await this._refreshLock();
      this._stampsSpeichern();
      // Offsets und Generation IN die Snapshot-Datei schreiben (bhk_meta):
      // snapmeta.json und .sqlite waren bisher nicht gekoppelt. Wer eine
      // ältere Datei mit neuerem snapmeta las (Start-Rennen, Zugriff auf eine
      // gleichnamige Kopie, Windows-Zwischenspeicher), übersprang alle Ops
      // zwischen beiden Ständen für immer. Jetzt liest jeder Lader die
      // Offsets aus der Datei selbst – sie gehören garantiert zu ihr.
      const neueGen = Math.max(diskGen, this._snapGen || 0) + 1;
      const metaIntern = { offsets, gen: neueGen, t: new Date().toISOString(), by: this._getClientId(), grund: reason };
      this._snapshotMetaSchreiben(metaIntern);
      const data = this.db.export();
      this.ladeText && this._ladeTimer && this.ladeText(`Datenbank schreiben (${Math.round(data.length / 1024 / 1024)} MB)…`);
      // Zeitlimit nach Größe (120 s + 10 s je MB) und Sperren-Herzschlag
      // während des Schreibens: Die Staleness der Sperre liegt bei 150 s, ein
      // großer Snapshot über VPN dauert länger – ohne Herzschlag übernähme ein
      // Kollege die Sperre mitten im Schreibvorgang.
      const timeoutMs = this.snapshotTimeoutMs(data.length);
      // Unmittelbar vor dem Schreiben: gehört die Sperre noch uns? Ein Kollege
      // kann sie in der Zwischenzeit als veraltet übernommen und selbst
      // geschrieben haben – unser Export überschriebe dann seinen Stand
      if (!(await this._lockNochMeins())) throw new Error('Sperre inzwischen von einem Kollegen übernommen – Kompaktierung abgebrochen');
      this._snapshotSchreibt = true; // Abgleich und Anhängen warten so lange (reihten sich sonst dahinter ein)
      const writeOp = async () => {
        writable = await this.dbFileHandle.createWritable();
        await writable.write(data);
        await writable.close();
        writable = null;
      };
      try {
        await Promise.race([
          writeOp(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Snapshot-Write Timeout')), timeoutMs)),
        ]);
      } catch(err) {
        if (writable) { try { await Promise.race([writable.abort(), new Promise(r => setTimeout(r, 15000))]); } catch(_) {} writable = null; }
        // Veralteter Zugriffspunkt (fremde Kompaktierung dazwischen): frisch
        // holen und EINMAL wiederholen, sonst scheitert jeder weitere Versuch.
        if (this._istZustandsFehler(err) && await this._handlesNeuHolen()) {
          console.warn('[SyncV3] Snapshot-Write nach Cache-Fehler wiederholt');
          try {
            await Promise.race([
              writeOp(),
              new Promise((_, reject) => setTimeout(() => reject(new Error('Snapshot-Write Timeout')), timeoutMs)),
            ]);
          } catch(err2) {
            if (writable) { try { await Promise.race([writable.abort(), new Promise(r => setTimeout(r, 15000))]); } catch(_) {} writable = null; }
            clearInterval(herzschlag);
            throw err2;
          }
        } else { clearInterval(herzschlag); throw err; }
      }
      clearInterval(herzschlag);
      // 4) snapmeta schreiben (Lock nochmals auffrischen – der Write kann bis
      // zu 120s gedauert haben). Vorher prüfen, ob das Lock noch UNS gehört:
      // hat es ein anderer Kompaktierer übernommen (Staleness nach sehr
      // langem Write), schreiben wir KEIN snapmeta – seine Offsets und sein
      // Snapshot gehören zusammen, unsere nicht mehr.
      if (!(await this._lockNochMeins())) throw new Error('Lock während der Kompaktierung verloren');
      await this._refreshLock();
      const metaHandle = await dir.getFileHandle(this._snapMetaName(), { create: true });
      const mw = await metaHandle.createWritable();
      this._snapGen = neueGen;
      await mw.write(JSON.stringify(metaIntern));
      await mw.close();
      try { const f2 = await this.dbFileHandle.getFile(); this.dbLastModified = f2.lastModified; this._lastFileSize = f2.size; } catch(e) {}
      await this._writeSyncMarker();
      await this._zeigerAntippen('snapshot');
      // 5) Tote Logs aufräumen: Dateien verwaister Clients (PC-Tausch, neues
      // Browserprofil) rotieren nie selbst und ließen _compactionDue sonst
      // dauerhaft anschlagen. Löschen ist sicher, wenn ALLES im Snapshot steckt
      // (Offset >= Größe) und die Datei seit Tagen unverändert ist.
      try {
        const prefix = this._oplogPrefix();
        const eigen = prefix + this._getClientId() + '_g';
        for await (const [name, fh] of dir.entries()) {
          if (!name.startsWith(prefix) || !name.endsWith('.jsonl') || name.startsWith(eigen)) continue;
          try {
            const f = await fh.getFile();
            if ((offsets[name] || 0) >= f.size && Date.now() - f.lastModified > 3 * 86400000) {
              await dir.removeEntry(name);
              console.log('[SyncV3] Verwaistes Log entfernt:', name);
            }
          } catch(e) {}
        }
      } catch(e) {}
      this._compactGrund = '';
      this._letzteKompaktierung = Date.now();
      BhkSpur.notiere('kompakt', 'Kompaktierung', { ok: true, ms: Date.now() - tKompakt, info: `${reason}, ${Math.round(data.length / 1024 / 1024)} MB, Generation ${this._snapGen}` });
      console.log(`[SyncV3] Snapshot kompaktiert (${reason})`);
      // Bulk-Ops nur verwerfen, wenn dieser Snapshot sie trägt (Import-Nachholung,
      // Bereinigung) – eine Größen-/Start-Kompaktierung darf einen laufenden
      // Import nicht um seine Anweisungen bringen
      if (this._bulkPending || /import|bereinigung/.test(String(reason))) this._bulkOps = null;
      if (this._bulkPending) {
        this._bulkPending = false;
        this.unsavedChanges = this._dirtyOps.length > 0;
        this.toast(`${this._bulkLabel || 'Import'} ist jetzt gespeichert (Kompaktierung nachgeholt)`, 'success');
      }
      return true;
    } catch(e) {
      const sb = /safe browsing/i.test(String(e.message || ''));
      this._compactGrund = sb
        ? 'Chrome konnte die Datei nicht prüfen („Safe Browsing") – Schreiben auf das Netzlaufwerk abgelehnt. Hilfe → Netzabriss beschreibt, wie die IT das abstellt.'
        : this._istZustandsFehler(e)
          ? 'Der Zugriff auf die Datenbankdatei ist veraltet (Windows-Dateicache) und ließ sich auch durch Erneuern nicht wiederherstellen. Bitte die Seite neu laden (F5) und den Vorgang wiederholen – die Änderungen bleiben bis dahin erhalten.'
          : 'Schreibfehler: ' + e.message;
      if (this._istZustandsFehler(e)) this._neuladenHinweis('Kompaktierung');
      console.warn('[SyncV3] Kompaktierung fehlgeschlagen:', e.message);
      BhkSpur.notiere('kompakt', 'Kompaktierung', { ok: false, ms: Date.now() - tKompakt, fehler: e, info: reason });
      return false;
    } finally {
      if (herzschlag) clearInterval(herzschlag);
      this._snapshotSchreibt = false;
      await this._releaseLock();
      this._compactInProgress = false;
    }
  },
  async _lockNochMeins() {
    if (!this._lockFileName || !this._lockNonce) return true; // ohne Lock-Mechanismus (Fail-open nach 3 Fehlern)
    try {
      const syncDir = this.bhkDirHandle || this.dirHandle;
      const h = await syncDir.getFileHandle(this._lockFileName, { create: true });
      const text = await (await h.getFile()).text();
      if (!text.trim()) return false;
      const lock = JSON.parse(text);
      return !lock.n || lock.n === this._lockNonce;
    } catch(e) { return true; }
  },
  // Bulk-Import (IBYKUS, Backup-Wiederherstellung), dessen Kompaktierung
  // fehlgeschlagen ist: Die Daten stehen NUR im Speicher (nicht im Op-Log).
  // Bis die Kompaktierung gelingt, gilt: kein fremder Snapshot übernehmen
  // (er hätte den Import gelöscht) und regelmäßig erneut versuchen.
  _bulkPending: false,
  _lastBulkVersuch: 0,
  async _nachholenBulk() {
    if (!this._bulkPending || this._compactInProgress) return false;
    this._lastBulkVersuch = Date.now();
    const ok = await this._compact('import-nachholung');
    if (!ok) console.warn(`[SyncV3] ${this._bulkLabel || 'Import'} weiterhin nicht kompaktiert (${this._compactGrund || 'Grund unbekannt'}) – nächster Versuch folgt`);
    return ok;
  },

  // Eigenes Log leeren, wenn der Snapshot es vollständig abdeckt
  // Hat ein anderer Rechner den Snapshot ersetzt (Kompaktierung oder
  // IBYKUS-Import)? Dann muss dieser Client ihn neu laden – sonst überschreibt
  // seine nächste eigene Kompaktierung den fremden Stand mit seinem älteren
  // Speicherabbild (der komplette Import wäre weg).
  _snapWechsel: false,   // Snapshot-Tausch läuft (Datei lesen, DB tauschen, nachspielen) – Anhängen wartet so lange
  async _pruefeFremdenSnapshot() {
    if (this._compactInProgress || this._appendInProgress || this._snapWechsel) return;
    // Während eines Imports laufen die Anweisungen nur auf der Arbeitskopie
    // (_bulkOps): ein Tausch jetzt verlöre sie lokal – erst nach bulkAlsOps
    if (this._bulkImport) return;
    try {
      const dir = this._syncDirV3();
      const h = await dir.getFileHandle(this._snapMetaName(), { create: false });
      const meta = JSON.parse(await (await h.getFile()).text());
      const gen = meta?.gen || 0;
      if (meta && meta.t) { const t = Date.parse(meta.t); if (t && t > (this._letzteKompaktierung || 0)) this._letzteKompaktierung = t; }
      if (!gen || gen <= (this._snapGen || 0)) return;
      if (meta.by === this._getClientId()) { this._snapGen = gen; return; }
      // Reine Protokoll-Kompaktierung, deren Ops wir alle schon angewendet
      // haben? Dann steckt im Snapshot nichts, was wir nicht hätten – nur die
      // Generation übernehmen statt 33 MB zu laden und die Datenbank zu
      // tauschen. Nach Import, Bereinigung oder Wiederherstellung (grund ≠
      // groesse/start) trägt der Snapshot Daten, die in keinem Protokoll
      // stehen – dann wird IMMER nachgeladen.
      if (this._snapshotSchonEnthalten(meta)) {
        this._snapGen = gen;
        console.log(`[SyncV3] Fremder Snapshot (Generation ${gen}, ${meta.grund || 'groesse'}) bereits vollständig enthalten – kein Nachladen`);
        BhkSpur.notiere('snapshot', 'Generation übernommen ohne Nachladen', { ok: true, info: `Generation ${gen}, ${meta.grund || 'groesse'}` });
        return;
      }
      console.log(`[SyncV3] Fremder Snapshot erkannt (Generation ${gen}) – lade neu`);
      // Ab hier kein Anhängen: Ops, die während des Lesens angehängt würden,
      // fehlten sonst im neuen Speicherbild (der Tausch liest das eigene Log
      // vor dem Anhängen) – die nächste eigene Kompaktierung erklärte sie für
      // enthalten, und sie wären überall weg
      this._snapWechsel = true;
      const tLade = Date.now();
      const file = await this.dbFileHandle.getFile();
      const buf = await file.arrayBuffer();
      BhkSpur.notiere('snapshot', 'Fremden Snapshot laden', { ok: true, ms: Date.now() - tLade, info: `Generation ${gen}, ${Math.round(buf.byteLength / 1024)} KB` });
      const SQL = await App._getSqlJs();
      const neu = new SQL.Database(new Uint8Array(buf));
      // Sanity: niemals gegen eine leer oder abgeschnitten gelesene Datei
      // tauschen (SMB liefert bei laufendem Write gern Teilinhalte). Der
      // Schema-Header allein reicht nicht – quick_check prüft alle Seiten.
      try {
        const tabellen = neu.exec("SELECT COUNT(*) FROM sqlite_master WHERE type='table'");
        if (!tabellen.length || tabellen[0].values[0][0] < 3) throw new Error('kein Schema');
        const qc = neu.exec('PRAGMA quick_check(1)');
        if (!qc.length || qc[0].values[0][0] !== 'ok') throw new Error('quick_check: ' + (qc.length ? qc[0].values[0][0] : '?'));
      } catch(e) { neu.close(); console.warn('[SyncV3] Fremder Snapshot unbrauchbar – bleibe beim alten Stand:', e.message); return; }
      // Offsets aus der DATEI (bhk_meta), nicht aus snapmeta.json – ist die
      // Datei älter als das Meta, würde sonst alles dazwischen übersprungen
      const wahl = this._snapshotMetaWaehlen(this._snapshotMetaIntern(neu), meta, 'Tausch');
      // Alles, was NICHT im Snapshot steckt, VOR dem Tausch einsammeln:
      // eigene Log-Enden (der Kompaktierer kannte unser Log nur bis zu
      // seinem Lesestand) UND fremde Log-Enden. Beides wird anschließend
      // GEMEINSAM in Zeitstempel-Ordnung angewendet – früher spielte der
      // Tausch erst die eigenen Ops nach und der folgende Poll danach die
      // fremden: eine ältere fremde Op überschrieb so die neuere eigene.
      const eigenPrefix = this._oplogPrefix() + this._getClientId() + '_g';
      const prefix = this._oplogPrefix();
      const mine = this._myOplogName();
      const batch = [];
      const eigeneUids = new Set();
      const positionen = {};
      let eigenesUnlesbar = false;
      for await (const [name, fh] of dir.entries()) {
        if (!name.startsWith(prefix) || !name.endsWith('.jsonl')) continue;
        const off = wahl.offsets[name] || 0;
        const istEigenes = name.startsWith(eigenPrefix);
        try {
          const r = await this._leseLogDatei(fh, off);
          positionen[name] = r ? r.gelesen : off;
          if (r) r.lines.forEach(l => {
            if (istEigenes) { try { const op = JSON.parse(l); if (op.uid) eigeneUids.add(op.uid); } catch(e) {} }
            batch.push(l);
          });
        } catch(e) {
          if (istEigenes) eigenesUnlesbar = true;   // eigene Nachzügler nicht greifbar → Tausch verschieben
          positionen[name] = off;
        }
      }
      if (eigenesUnlesbar) { neu.close(); console.warn('[SyncV3] Eigenes Log gerade nicht lesbar – Snapshot-Tausch beim nächsten Poll'); return; }
      // Lokale Kontrollergebnis-IDs beibehalten: Die offene Durchsicht kennt
      // ihre Zeilen unter der ID, die sie beim Rendern hatte. Trägt der
      // Snapshot für dieselbe (Termin, Azubi)-Zeile die ID des Kollegen (beide
      // hatten die Zeile gleichzeitig angelegt), schrieb die Durchsicht danach
      // ins Leere – jede weitere Eingabe ging verloren. Die Ops selbst reisen
      // ohnehin über den fachlichen Schlüssel, lokale IDs sind Privatsache.
      const lokaleKe = this.query('SELECT id, kontrolltermin_id, schueler_id FROM kontrollergebnisse');
      const alt = this.db;
      this.db = neu;
      try { alt.close(); } catch(e) {}
      this.migrateDB();
      this._keIdsLokalHalten(lokaleKe);
      this._stampsLaden();
      this._snapGen = wahl.gen;
      this._logOffsets = {};
      this._appliedForeignUids = new Set();
      this._ownLogUids = new Set();
      // Eigene Ops im Batch nicht über das uid-Set ausschließen (siehe Bootstrap)
      const n = this._applyOps(batch);
      eigeneUids.forEach(u => this._ownLogUids.add(u));
      Object.entries(positionen).forEach(([name, pos]) => {
        if (name === mine) this._myLogSize = pos;
        else this._logOffsets[name] = pos;
      });
      if (n) console.log(`[SyncV3] ${n} Ops nach Snapshot-Tausch in Zeitstempel-Ordnung nachgespielt`);
      // Ungespeicherte Puffer-Ops ebenfalls auf die frische DB anwenden –
      // sie waren nur auf der alten Arbeitskopie sichtbar. Aber LWW-geprüft:
      // eine noch nicht gespeicherte eigene Op kann ÄLTER sein als eine
      // soeben nachgespielte fremde Op auf dieselbe Zeile.
      // Auch Ops, die gerade in einem (evtl. hängenden) Anhängen stecken – sie
      // sind weder im Snapshot noch im gelesenen Log-Stand
      const offen = [...(this._opsInFlight || []), ...this._dirtyOps];
      if (offen.length) {
        const cid = this._getClientId();
        // In EINER Transaktion: nach einem Import warten Tausende Ops im Puffer,
        // einzeln mit Autocommit dauerte das Sekunden
        let sp = false; try { this.db.run('SAVEPOINT bhk_puffer'); sp = true; } catch(e) {}
        for (const o of offen) {
          if (this._lwwSkip({ sql: o.sql, params: o.params, ts: o.ts, c: cid, seq: o.seq, zwang: o.zwang })) continue;
          try { this.db.run(o.ts ? this._zeitDefaultsEinfrieren(o.sql, this._lokalZeit(o.ts)) : o.sql, o.params || []); } catch(e) {}
        }
        if (sp) { try { this.db.run('RELEASE bhk_puffer'); } catch(e) {} }
      }
      // Nicht kompaktierter Bulk-Import (steht in keinem Log): auf der frischen
      // DB wiederholen, damit der Tausch ihn nicht auslöscht. Die Nachholung
      // der Kompaktierung läuft danach weiter (jetzt mit aktueller Generation).
      if (this._bulkPending && this._bulkOps && this._bulkOps.length) {
        let n = 0;
        this._bulkImport = true;
        try { for (const o of this._bulkOps) { try { this.db.run(o.sql, o.params || []); n++; } catch(e) {} } }
        finally { this._bulkImport = false; }
        console.log(`[SyncV3] Nicht gespeicherter Import nach Snapshot-Tausch wiederholt (${n} Anweisungen)`);
      }
      try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
      this._smartRefresh();
    } catch(e) {
      // Vor der ersten Kompaktierung gibt es kein snapmeta – das ist kein
      // Fehler und erst recht kein Netzabriss (kostete eine neue Datenbank
      // sonst den Import: zwei Fehlzählungen → „nicht erreichbar“)
      if (BhkSpur.fehlerArt(e) === 'nicht-gefunden') return;
      BhkSpur.notiere('snapshot', 'Snapshot prüfen', { ok: false, fehler: e });
      if (this._verbindungsProblem(e, 'snapshot')) { if (Date.now() - (this._snapWarnZeit || 0) > 60000) { this._snapWarnZeit = Date.now(); console.warn('[SyncV3] Snapshot-Prüfung: Netzlaufwerk nicht erreichbar –', e.message); } }
      else console.warn('[SyncV3] Snapshot-Prüfung:', e.message);
    } finally {
      if (this._snapWechsel) { this._snapWechsel = false; if (this._dirtyOps.length && !this._netzWeg) setTimeout(() => this.scheduleAutoSave(), 200); }
    }
  },
  // ── Offsets/Generation in der Snapshot-Datei selbst (Tabelle bhk_meta) ──
  _snapshotMetaSchreiben(meta) {
    try {
      this.db.run('CREATE TABLE IF NOT EXISTS bhk_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
      this.db.run("INSERT OR REPLACE INTO bhk_meta (k, v) VALUES ('snapmeta', ?)", [JSON.stringify(meta)]);
      return true;
    } catch(e) { console.warn('[SyncV3] bhk_meta schreiben:', e.message); return false; }
  },
  // Liest die in der Datenbank (db oder übergebene Instanz) hinterlegten
  // Snapshot-Offsets; null bei alten Snapshots ohne bhk_meta.
  _snapshotMetaIntern(db) {
    try {
      const r = (db || this.db).exec("SELECT v FROM bhk_meta WHERE k='snapmeta'");
      if (!r.length || !r[0].values.length) return null;
      const m = JSON.parse(r[0].values[0][0]);
      return m && m.offsets ? m : null;
    } catch(e) { return null; }
  },
  // Welche Offsets gelten für die geladene Datei? Die aus der Datei, wenn sie
  // welche trägt; snapmeta.json nur für Snapshots ohne bhk_meta. Passt die
  // Datei nicht zur Generation in snapmeta.json (älter), wird das gemeldet –
  // gelesen wird ab dem Stand der DATEI, damit nichts übersprungen wird.
  _snapshotMetaWaehlen(intern, extern, quelle) {
    if (intern && intern.offsets) {
      if (extern && (extern.gen || 0) > (intern.gen || 0)) {
        const text = `Snapshot-Datei ist älter (Generation ${intern.gen}) als snapmeta.json (Generation ${extern.gen}) – Protokolle werden ab dem Stand der Datei gelesen (${quelle})`;
        console.warn('[SyncV3] ' + text);
        try { BhkSpur.notiere('snapshot', 'Snapshot älter als snapmeta', { ok: false, fehler: 'Generation ' + intern.gen + ' < ' + extern.gen, info: quelle }); } catch(e) {}
      }
      return { offsets: intern.offsets, gen: Math.max(intern.gen || 0, (extern && extern.gen) || 0), intern: true };
    }
    return { offsets: (extern && extern.offsets) || {}, gen: (extern && extern.gen) || 0, intern: false };
  },
  // Deckt der eigene Lesestand jedes Protokoll mindestens bis zu dem Offset
  // ab, den der Snapshot enthält? Nur für reine Protokoll-Kompaktierungen.
  _snapshotSchonEnthalten(meta) {
    if (!meta || !this._v3Ready || this._bulkPending) return false;
    const grund = meta.grund || 'groesse';
    if (grund !== 'groesse' && grund !== 'start') return false;
    const offsets = meta.offsets || {};
    const mine = this._myOplogName();
    for (const [name, off] of Object.entries(offsets)) {
      if (!off) continue;
      const eigen = name === mine ? (this._myLogSize || 0) : (this._logOffsets[name] || 0);
      if (eigen < off) return false;
    }
    return true;
  },
  // Nach einem Snapshot-Tausch: KE-Zeilen mit gleichem fachlichem Schlüssel,
  // aber fremder ID, auf die bisherige LOKALE ID zurückschreiben (samt
  // FK-Verweisen). Rein lokal – nie als Op geloggt.
  _keIdsLokalHalten(lokaleKe) {
    if (!lokaleKe || !lokaleKe.length) return;
    try {
      const neu = this.query('SELECT id, kontrolltermin_id, schueler_id FROM kontrollergebnisse');
      const neuByKey = new Map(neu.map(r => [r.kontrolltermin_id + '_' + r.schueler_id, r.id]));
      const neuIds = new Set(neu.map(r => r.id));
      let n = 0;
      lokaleKe.forEach(l => {
        const nId = neuByKey.get(l.kontrolltermin_id + '_' + l.schueler_id);
        if (nId == null || nId === l.id || neuIds.has(l.id)) return;
        ['kw_maengel', 'wiedervorlagen', 'durchsicht_snapshots'].forEach(t => {
          try { this._runSilent(`UPDATE ${t} SET kontrollergebnis_id=? WHERE kontrollergebnis_id=?`, [l.id, nId]); } catch(e) {}
        });
        try { this._runSilent('UPDATE kw_status SET erstellt_bei=? WHERE erstellt_bei=?', [l.id, nId]); } catch(e) {}
        try { this._runSilent('UPDATE kw_status SET behoben_bei=? WHERE behoben_bei=?', [l.id, nId]); } catch(e) {}
        try { this._runSilent('UPDATE kontrollergebnisse SET id=? WHERE id=?', [l.id, nId]); n++; } catch(e) {}
      });
      if (n) console.log(`[SyncV3] ${n} Kontrollergebnis-ID(s) nach Snapshot-Tausch lokal beibehalten`);
    } catch(e) { console.warn('KE-IDs beibehalten:', e.message); }
  },

  async _rotateOwnLogIfCovered() {
    try {
      if (this._tabIsPrimary === false) return; // Zweit-Tab: nicht rotieren/prunen
      if (this._dirtyOps.length || this._appendInProgress || !this._myLogSize) return;
      const dir = this._syncDirV3();
      const h = await dir.getFileHandle(this._snapMetaName(), { create: false });
      const meta = JSON.parse(await (await h.getFile()).text());
      const aktuell = this._myOplogName();
      const covered = meta?.offsets?.[aktuell];
      if (covered == null) return;
      const fh = await dir.getFileHandle(aktuell, { create: false });
      const size = (await fh.getFile()).size;
      if (size > 0 && covered >= size) {
        // Neue Generation beginnen; die alte Datei bleibt zunächst liegen,
        // damit Leser sie zu Ende lesen können.
        // WICHTIG: (a) Lesestand der alten Datei eintragen – sie zählt ab jetzt
        // in _pollOplogs als "fremdes" Log; ohne Offset würde sie ab Byte 0
        // gelesen und die eigene komplette Historie erneut angewendet
        // (Selbst-Replay, überschreibt zwischenzeitliche Änderungen der
        // Kollegen). (b) _ownLogUids NICHT leeren – es ist die zweite
        // Verteidigungslinie gegen genau dieses Re-Apply.
        this._logOffsets[aktuell] = size;
        this._logGen++;
        this._myLogSize = 0;
        await this._pruneAlteGenerationen(dir);
        console.log('[SyncV3] Eigenes Log rotiert → Generation ' + this._logGen);
      }
    } catch(e) { /* meta/log fehlt – ok */ }
  },
  // Nur die letzten beiden eigenen Generationen aufheben
  async _pruneAlteGenerationen(dir) {
    try {
      const eigen = this._oplogPrefix() + this._getClientId() + '_g';
      const gens = [];
      for await (const [name] of dir.entries()) {
        if (!name.startsWith(eigen) || !name.endsWith('.jsonl')) continue;
        const n = parseInt(name.slice(eigen.length), 10);
        if (!isNaN(n)) gens.push(n);
      }
      gens.sort((a, b) => b - a);
      // Nur löschen, was der Snapshot vollständig enthält (Offsets in snapmeta):
      // seit der Größen-Rotation können mehrere unkompaktierte Generationen
      // liegen – die dürfen nie verschwinden
      let offsets = {};
      try {
        const mh = await dir.getFileHandle(this._snapMetaName(), { create: false });
        offsets = (JSON.parse(await (await mh.getFile()).text()) || {}).offsets || {};
      } catch(e) {}
      for (const n of gens.slice(2)) {
        const name = eigen + n + '.jsonl';
        try {
          const size = (await (await dir.getFileHandle(name, { create: false })).getFile()).size;
          if (size > 0 && !(offsets[name] >= size)) continue;
          await dir.removeEntry(name);
        } catch(e) {}
      }
    } catch(e) {}
  },

  // ═══════════════════════════════════════════
  //  LÖSCHEN MIT KASKADE
  //  PRAGMA foreign_keys ist in sql.js standardmäßig AUS, die ON DELETE
  //  CASCADE im Schema greifen also nie. Ohne diese Helfer blieben nach jedem
  //  Löschen verwaiste Zeilen liegen: unsichtbar, aber weiterhin in Ampel,
  //  Statistik und Mängelcode-Auswertung mitgezählt.
  // ═══════════════════════════════════════════
  deleteSchuelerKaskade(id, opts) {
    if (!id) return;
    // Ohne Papierkorb = endgültig → Akten-Dateien mit entfernen
    // dateienBehalten: Aufrufer verschiebt die Akten-Dateien selbst (Archiv-Löschung)
    if (opts && opts.ohnePapierkorb && !opts.dateienBehalten) { try { this._loescheAkteDateien(id); } catch(e) {} }
    if (!(opts && opts.ohnePapierkorb)) {
      try {
        const s = this.query('SELECT * FROM schueler WHERE id=?', [id])[0];
        if (s) {
          this._papierkorbAblegen('schueler', id, `${s.nachname}, ${s.vorname}`, {
            schueler: 'WHERE id=?',
            kw_status: 'WHERE schueler_id=?',
            kontrollergebnisse: 'WHERE schueler_id=?',
            kw_maengel: 'WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE schueler_id=?)',
            durchsicht_snapshots: 'WHERE schueler_id=?',
            wiedervorlagen: 'WHERE schueler_id=?',
            wiedervorlage_notizen: 'WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE schueler_id=?)',
            ausbildungsphasen: 'WHERE schueler_id=?',
            schueler_bemerkungen: 'WHERE schueler_id=?',
            schueler_dateien: 'WHERE schueler_id=?',
            kontrolltermin_schueler: 'WHERE schueler_id=?',
          }, [id]);
          // Löschung im Änderungs-Logbuch festhalten (Nachvollziehbarkeit / IBYKUS-Abgleich)
          try { this.logChange(id, 'datensatz', `${s.nachname}, ${s.vorname}` + (s.ibykus_id ? ` (IBYKUS ${s.ibykus_id})` : ''), 'gelöscht', 'geloescht'); } catch(e) {}
        }
      } catch(e) { console.warn('Papierkorb:', e); }
    }
    ['DELETE FROM kw_maengel WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE schueler_id=?)',
     'DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE schueler_id=?)',
     'DELETE FROM durchsicht_snapshots WHERE schueler_id=?',
     'DELETE FROM wiedervorlagen WHERE schueler_id=?',
     'DELETE FROM kontrollergebnisse WHERE schueler_id=?',
     'DELETE FROM kw_status WHERE schueler_id=?',
     'DELETE FROM ausbildungsphasen WHERE schueler_id=?',
     'DELETE FROM schueler_bemerkungen WHERE schueler_id=?',
     'DELETE FROM schueler_dateien WHERE schueler_id=?',
     'DELETE FROM kontrolltermin_schueler WHERE schueler_id=?',
     'DELETE FROM aktive_sitzung WHERE schueler_id=?',
     "DELETE FROM termin_versand WHERE art IN ('betrieb','azubi','betrieb_vor','azubi_vor') AND ziel=CAST(CAST(? AS INTEGER) AS TEXT)",
     'DELETE FROM schueler WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) { /* Tabelle evtl. nicht vorhanden */ } });
  },
  // Eine Durchsicht eines Azubis an einem Termin vollständig entfernen:
  //  Kontrollergebnis samt Wiedervorlagen (mit Notizen), KW-Mängeln und
  //  Archiv-Bögen sowie die Einzelzuordnung zum Termin. Natürlicher Schlüssel
  //  (Termin + Azubi), damit der Abgleich es auf jedem Rechner richtig trifft.
  //  Hängt der Azubi über eine Klasse am Termin, entsteht beim nächsten Öffnen
  //  des Termins wieder ein leerer Bogen (ohne Ergebnis) – das ist gewollt.
  deleteKontrollergebnisKaskade(terminId, schuelerId) {
    const ke = this.query('SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, schuelerId])[0];
    const n = { snapshots: 0, wiedervorlagen: 0 };
    if (ke) {
      n.snapshots = this.scalar('SELECT COUNT(*) FROM durchsicht_snapshots WHERE kontrollergebnis_id=?', [ke.id]) || 0;
      n.wiedervorlagen = this.scalar('SELECT COUNT(*) FROM wiedervorlagen WHERE kontrollergebnis_id=?', [ke.id]) || 0;
      ['DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=?)',
       'DELETE FROM wiedervorlagen WHERE kontrollergebnis_id=?',
       'DELETE FROM kw_maengel WHERE kontrollergebnis_id=?',
       'DELETE FROM durchsicht_snapshots WHERE kontrollergebnis_id=?'].forEach(q => { try { this.run(q, [ke.id]); } catch(e) {} });
    }
    this.run('DELETE FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, schuelerId]);
    this.run('DELETE FROM kontrolltermin_schueler WHERE kontrolltermin_id=? AND schueler_id=?', [terminId, schuelerId]);
    try { this.invalidateTerminCache(); } catch(e) {}
    return n;
  },
  // Einen einzelnen Archiv-Bogen (Snapshot) löschen – das Ergebnis bleibt
  deleteSnapshot(snapId) {
    this.run('DELETE FROM durchsicht_snapshots WHERE id=?', [snapId]);
  },
  deleteTerminKaskade(id, opts) {
    if (!id) return;
    if (!(opts && opts.ohnePapierkorb)) {
      try {
        const t = this.query('SELECT * FROM kontrolltermine WHERE id=?', [id])[0];
        if (t) {
          const bs = this.getTerminSchule(id);
          const n = this.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=?', [id]) || 0;
          this._papierkorbAblegen('termin', id, `${t.geplant_datum || ''}${bs ? ' · ' + bs.name : ''}${t.bemerkung ? ' · ' + t.bemerkung : ''} (${n} Ergebnis-Zeilen)`, {
            kontrolltermine: 'WHERE id=?',
            kontrolltermin_klassen: 'WHERE kontrolltermin_id=?',
            kontrolltermin_schueler: 'WHERE kontrolltermin_id=?',
            kontrollergebnisse: 'WHERE kontrolltermin_id=?',
            kw_maengel: 'WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
            durchsicht_snapshots: 'WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
            wiedervorlagen: 'WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
            wiedervorlage_notizen: 'WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?))',
            termin_versand: 'WHERE kontrolltermin_id=?',
          }, [id]);
        }
      } catch(e) { console.warn('Papierkorb:', e); }
    }
    ['DELETE FROM kw_maengel WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
     'DELETE FROM durchsicht_snapshots WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
     'DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id IN (SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?))',
     'DELETE FROM wiedervorlagen WHERE kontrollergebnis_id IN (SELECT id FROM kontrollergebnisse WHERE kontrolltermin_id=?)',
     'DELETE FROM kontrollergebnisse WHERE kontrolltermin_id=?',
     'DELETE FROM kontrolltermin_klassen WHERE kontrolltermin_id=?',
     'DELETE FROM kontrolltermin_schueler WHERE kontrolltermin_id=?',
     'DELETE FROM aktive_sitzung WHERE kontrolltermin_id=?',
     'DELETE FROM termin_versand WHERE kontrolltermin_id=?',
     'DELETE FROM kontrolltermine WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) {} });
  },
  deleteKlasseKaskade(id) {
    if (!id) return;
    ['UPDATE schueler SET klasse_id=NULL WHERE klasse_id=?',
     'UPDATE kontrolltermine SET klasse_id=NULL WHERE klasse_id=?',
     'DELETE FROM kontrolltermin_klassen WHERE klasse_id=?',
     'DELETE FROM klassen WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) {} });
  },
  deleteSchuleKaskade(id) {
    if (!id) return;
    try {
      this.query('SELECT id FROM klassen WHERE berufsschule_id=?', [id]).forEach(k => this.deleteKlasseKaskade(k.id));
    } catch(e) {}
    ['DELETE FROM blockplan WHERE berufsschule_id=?',
     'UPDATE kontrolltermine SET berufsschule_id=NULL WHERE berufsschule_id=?',
     'DELETE FROM berufsschulen WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) {} });
  },
  deleteBetriebKaskade(id) {
    if (!id) return;
    ['UPDATE schueler SET betrieb_id=NULL WHERE betrieb_id=?',
     'UPDATE kontrolltermine SET betrieb_id=NULL WHERE betrieb_id=?',
     'DELETE FROM ausbilder WHERE betrieb_id=?',
     'DELETE FROM betriebe WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) {} });
  },
  deleteJahrgangKaskade(id) {
    if (!id) return;
    ['UPDATE schueler SET jahrgang_id=NULL WHERE jahrgang_id=?',
     'UPDATE klassen SET jahrgang_id=NULL WHERE jahrgang_id=?',
     'UPDATE kontrolltermine SET jahrgang_id=NULL WHERE jahrgang_id=?',
     'DELETE FROM abschlussjahrgaenge WHERE id=?',
    ].forEach(sql => { try { this.run(sql, [id]); } catch(e) {} });
  },

  // ═══════════════════════════════════════════
  //  STAMMDATEN HEILEN: Aliase, Dubletten, Zusammenführen
  //  IBYKUS-Exporte ändern gelegentlich Schreibweisen (Schulname, Betrieb,
  //  Jahrgang). Ohne Alias legt der Import dann eine Dublette an. Aliase
  //  werden normalisiert gespeichert (Groß/Klein, Umlaute, Füllwörter) und
  //  beim Import VOR dem Anlegen geprüft. Zusammenführen verschmilzt auch
  //  Klassen mit gleichem Jahrgang/Fachrichtung (UNIQUE-Bedingung), statt
  //  sie zu löschen und Azubis ohne Klasse zurückzulassen.
  // ═══════════════════════════════════════════
  ALIAS_ARTEN: { schule: { tab: 'berufsschulen', col: 'name', label: 'Berufsschule' }, betrieb: { tab: 'betriebe', col: 'name', label: 'Betrieb' }, jahrgang: { tab: 'abschlussjahrgaenge', col: 'bezeichnung', label: 'Jahrgang' } },
  _FUELLWOERTER: {
    schule: ['berufsschule', 'berufsschulzentrum', 'berufliche', 'berufliches', 'bs', 'bsz', 'gbs', 'schule', 'schulen', 'schulzentrum', 'bildungszentrum', 'gewerbliche', 'gewerblich', 'kaufmaennische', 'landwirtschaftliche', 'hauswirtschaftliche', 'fuer', 'und', 'der', 'die', 'das', 'in', 'am', 'an', 'zentrum'],
    betrieb: ['gmbh', 'co', 'kg', 'gbr', 'ohg', 'ag', 'ek', 'ug', 'inh', 'inhaber', 'und', 'u', 'fa', 'firma', 'haftungsbeschraenkt'],
    jahrgang: [],
  },
  normName(s, art) {
    let x = String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
    x = x.replace(/[^a-z0-9]+/g, ' ').trim();
    const fuell = this._FUELLWOERTER[art] || [];
    if (fuell.length) {
      const woerter = x.split(' ').filter(w => w && !fuell.includes(w));
      if (woerter.length) x = woerter.join(' ');
    }
    return x.replace(/\s+/g, '');
  },
  _levenshtein(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let zeilenMin = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < zeilenMin) zeilenMin = cur[j];
      }
      if (zeilenMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  },
  _aehnlichkeit(na, nb) {
    if (!na || !nb) return '';
    if (na === nb) return 'gleicher Name (nur Schreibweise)';
    if (na.length >= 5 && nb.length >= 5 && (na.includes(nb) || nb.includes(na))) return 'Name enthalten';
    const max = Math.max(1, Math.floor(Math.min(na.length, nb.length) / 8));
    if (na.length >= 6 && nb.length >= 6 && this._levenshtein(na, nb, max) <= max) return 'Tippfehler-Nähe';
    return '';
  },
  // Paare ähnlicher Stammdaten einer Art
  dublettenKandidaten(art) {
    const cfg = this.ALIAS_ARTEN[art];
    if (!cfg) return [];
    const rows = this.query(`SELECT * FROM ${cfg.tab} ORDER BY ${cfg.col}`);
    const norm = rows.map(r => this.normName(r[cfg.col], art));
    const out = [];
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      const grund = this._aehnlichkeit(norm[i], norm[j]);
      if (grund) out.push({ art, a: rows[i], b: rows[j], grund });
    }
    return out;
  },
  // Vorhandene Einträge, die einem NEUEN Namen ähneln (Import-Wächter)
  aehnlicheStammdaten(art, name) {
    const cfg = this.ALIAS_ARTEN[art];
    if (!cfg) return [];
    const n = this.normName(name, art);
    return this.query(`SELECT * FROM ${cfg.tab}`)
      .map(r => ({ id: r.id, name: r[cfg.col], grund: this._aehnlichkeit(n, this.normName(r[cfg.col], art)) }))
      .filter(x => x.grund)
      .sort((x, y) => (x.grund.startsWith('gleicher') ? 0 : 1) - (y.grund.startsWith('gleicher') ? 0 : 1));
  },
  aliasZiel(art, name) {
    const cfg = this.ALIAS_ARTEN[art];
    const norm = this.normName(name, art);
    if (!cfg || !norm) return null;
    try {
      const r = this.query('SELECT ziel_id FROM stammdaten_aliase WHERE art=? AND norm=?', [art, norm])[0];
      if (!r) return null;
      return this.scalar(`SELECT id FROM ${cfg.tab} WHERE id=?`, [r.ziel_id]) ? r.ziel_id : null;
    } catch(e) { return null; }
  },
  // Gleicher Ort? Fehlende Angaben und Kurzformen („Freiburg“ / „Freiburg i. Br.“) widersprechen nicht
  gleicherOrt(a, b) {
    const x = this.normName(a, 'ort'), y = this.normName(b, 'ort');
    return !x || !y || x.startsWith(y) || y.startsWith(x);
  },
  // Freitext „Name, Zusatz (Ort)“ aus dem Azubi-Datensatz → Betrieb. Nur ein
  // genauer Name mit passendem Ort und genau einem Treffer zählt: der frühere
  // Teiltreffer („Bauer“ in „Bauernhof …“) hängte Azubis an fremde Betriebe,
  // und deren Schreiben gingen dorthin. Rückgabe { id, mehrere, name, ort }.
  betriebZuText(text) {
    const t = String(text || '').trim(), m = t.match(/^(.*?)\s*\(([^()]*)\)$/);
    const name = (m ? m[1] : t).trim(), ort = m ? m[2].trim() : '';
    const n = this.normName(name, 'betrieb');
    if (!n) return { id: null, mehrere: false, name, ort };
    if (!this._betriebTextListe || this._betriebTextListe.db !== this.db || this._betriebTextListe.n !== this.scalar('SELECT COUNT(*) FROM betriebe')) {
      const map = new Map();
      this.query('SELECT id, name, zusatzbezeichnung z, ort FROM betriebe').forEach(b => {
        new Set([b.name, b.z, b.z ? `${b.name}, ${b.z}` : ''].map(x => this.normName(x, 'betrieb')).filter(Boolean))
          .forEach(k => { if (!map.has(k)) map.set(k, []); map.get(k).push(b); });
      });
      this._betriebTextListe = { db: this.db, n: this.scalar('SELECT COUNT(*) FROM betriebe'), map };
    }
    const treffer = (this._betriebTextListe.map.get(n) || []).filter(b => this.gleicherOrt(ort, b.ort));
    return { id: treffer.length === 1 ? treffer[0].id : null, mehrere: treffer.length > 1, name, ort };
  },
  aliasSetzen(art, alias, zielId) {
    const cfg = this.ALIAS_ARTEN[art];
    const norm = this.normName(alias, art);
    if (!cfg || !norm || !zielId) return false;
    // Kein Alias auf den (wörtlich) eigenen Namen des Ziels; abweichende
    // Schreibweisen mit gleichem Normalschlüssel sind ausdrücklich erwünscht
    const eigen = this.scalar(`SELECT ${cfg.col} FROM ${cfg.tab} WHERE id=?`, [zielId]);
    if (eigen === null || eigen === undefined) return false;
    if (String(eigen).trim().toLowerCase() === String(alias).trim().toLowerCase()) return false;
    this.run('INSERT INTO stammdaten_aliase (art, norm, alias, ziel_id) VALUES (?,?,?,?) ON CONFLICT(art, norm) DO UPDATE SET alias=excluded.alias, ziel_id=excluded.ziel_id', [art, norm, String(alias).trim(), zielId]);
    return true;
  },
  aliasLoeschen(art, norm) { this.run('DELETE FROM stammdaten_aliase WHERE art=? AND norm=?', [art, norm]); },
  aliasListe(art, zielId) {
    try { return this.query('SELECT * FROM stammdaten_aliase WHERE art=?' + (zielId ? ' AND ziel_id=?' : '') + ' ORDER BY alias', zielId ? [art, zielId] : [art]); } catch(e) { return []; }
  },
  // Aliase eines Ziels komplett aus einer Liste setzen (Bearbeiten-Dialog)
  aliaseSetzenAus(art, zielId, namen) {
    this.run('DELETE FROM stammdaten_aliase WHERE art=? AND ziel_id=?', [art, zielId]);
    (namen || []).map(x => String(x || '').trim()).filter(Boolean).forEach(a => this.aliasSetzen(art, a, zielId));
    return this.aliasListe(art, zielId).length;
  },
  _leereFelderFuellen(tab, ziel, quelle, felder) {
    felder.forEach(f => {
      const zw = ziel[f], qw = quelle[f];
      if ((zw === null || zw === undefined || zw === '' || zw === '[]') && qw !== null && qw !== undefined && qw !== '' && qw !== '[]') {
        this.run(`UPDATE ${tab} SET ${f}=? WHERE id=?`, [qw, ziel.id]);
        ziel[f] = qw;
      }
    });
  },
  // Quell-Klasse in Ziel-Klasse aufgehen lassen (Azubis, Termine, Termin-Klassen)
  _klasseVerschmelzen(quellId, zielId) {
    if (!quellId || !zielId || quellId === zielId) return 0;
    const n = this.scalar('SELECT COUNT(*) FROM schueler WHERE klasse_id=?', [quellId]) || 0;
    this.run('UPDATE schueler SET klasse_id=? WHERE klasse_id=?', [zielId, quellId]);
    this.run('UPDATE kontrolltermine SET klasse_id=? WHERE klasse_id=?', [zielId, quellId]);
    this.query('SELECT kontrolltermin_id FROM kontrolltermin_klassen WHERE klasse_id=?', [quellId])
      .forEach(r => this.run('INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id, klasse_id) VALUES (?,?)', [r.kontrolltermin_id, zielId]));
    this.deleteKlasseKaskade(quellId);
    return n;
  },
  // Klassen einer Quelle ins Ziel übernehmen: gleiche Klasse vorhanden → verschmelzen, sonst umhängen
  _klassenUebernehmen(quellKlassen, zielFinden, umhaengenSql, zielId, r) {
    quellKlassen.forEach(k => {
      const z = zielFinden(k);
      if (z && z !== k.id) { r.azubis += this._klasseVerschmelzen(k.id, z); r.klassenVerschmolzen++; }
      else { r.azubis += this.scalar('SELECT COUNT(*) FROM schueler WHERE klasse_id=?', [k.id]) || 0; this.run(umhaengenSql, [zielId, k.id]); r.klassenVerschoben++; }
    });
  },
  mergeSchulen(zielId, quellIds) {
    const ziel = this.query('SELECT * FROM berufsschulen WHERE id=?', [zielId])[0];
    if (!ziel) throw new Error('Ziel-Schule nicht gefunden');
    const r = { klassenVerschmolzen: 0, klassenVerschoben: 0, azubis: 0, termine: 0, blockplan: 0, aliase: 0, quellen: [] };
    (quellIds || []).map(Number).filter(id => id && id !== zielId).forEach(qid => {
      const quelle = this.query('SELECT * FROM berufsschulen WHERE id=?', [qid])[0];
      if (!quelle) return;
      this._klassenUebernehmen(
        this.query('SELECT * FROM klassen WHERE berufsschule_id=?', [qid]),
        k => this.scalar('SELECT id FROM klassen WHERE berufsschule_id=? AND jahrgang_id IS ? AND fachrichtung_id IS ?', [zielId, k.jahrgang_id, k.fachrichtung_id]),
        'UPDATE klassen SET berufsschule_id=? WHERE id=?', zielId, r);
      r.termine += this.scalar('SELECT COUNT(*) FROM kontrolltermine WHERE berufsschule_id=?', [qid]) || 0;
      this.run('UPDATE kontrolltermine SET berufsschule_id=? WHERE berufsschule_id=?', [zielId, qid]);
      this.query('SELECT schuljahr, lehrjahr, kalenderwoche FROM blockplan WHERE berufsschule_id=?', [qid]).forEach(b => {
        this.run('INSERT OR IGNORE INTO blockplan (berufsschule_id, schuljahr, lehrjahr, kalenderwoche) VALUES (?,?,?,?)', [zielId, b.schuljahr, b.lehrjahr, b.kalenderwoche]); r.blockplan++;
      });
      this.run('DELETE FROM blockplan WHERE berufsschule_id=?', [qid]);
      this._leereFelderFuellen('berufsschulen', ziel, quelle, ['ort', 'ansprechpartner', 'telefon', 'email', 'email_cc', 'ansprechpartner_json']);
      if (this.aliasSetzen('schule', quelle.name, zielId)) r.aliase++;
      try { this.run("UPDATE stammdaten_aliase SET ziel_id=? WHERE art='schule' AND ziel_id=?", [zielId, qid]); } catch(e) {}
      this.deleteSchuleKaskade(qid);
      r.quellen.push(quelle.name);
    });
    return r;
  },
  mergeBetriebe(zielId, quellIds) {
    const ziel = this.query('SELECT * FROM betriebe WHERE id=?', [zielId])[0];
    if (!ziel) throw new Error('Ziel-Betrieb nicht gefunden');
    const r = { azubis: 0, termine: 0, ausbilder: 0, aliase: 0, quellen: [] };
    (quellIds || []).map(Number).filter(id => id && id !== zielId).forEach(qid => {
      const quelle = this.query('SELECT * FROM betriebe WHERE id=?', [qid])[0];
      if (!quelle) return;
      r.azubis += this.scalar('SELECT COUNT(*) FROM schueler WHERE betrieb_id=?', [qid]) || 0;
      this.run('UPDATE schueler SET betrieb_id=? WHERE betrieb_id=?', [zielId, qid]);
      r.termine += this.scalar('SELECT COUNT(*) FROM kontrolltermine WHERE betrieb_id=?', [qid]) || 0;
      this.run('UPDATE kontrolltermine SET betrieb_id=? WHERE betrieb_id=?', [zielId, qid]);
      r.ausbilder += this.scalar('SELECT COUNT(*) FROM ausbilder WHERE betrieb_id=?', [qid]) || 0;
      this.run('UPDATE ausbilder SET betrieb_id=? WHERE betrieb_id=?', [zielId, qid]);
      if (this.aliasSetzen('betrieb', quelle.name, zielId)) r.aliase++;
      if (quelle.betriebsnummer && this.aliasSetzen('betrieb', quelle.betriebsnummer, zielId)) r.aliase++;
      if (quelle.ort) this.aliasSetzen('betrieb', `${quelle.name} (${quelle.ort})`, zielId); // gilt beim Import trotz anderem Ort
      try { this.run("UPDATE stammdaten_aliase SET ziel_id=? WHERE art='betrieb' AND ziel_id=?", [zielId, qid]); } catch(e) {}
      // Betriebsnummer ist UNIQUE: erst Quelle löschen, dann ggf. ans Ziel übernehmen
      const bnr = quelle.betriebsnummer;
      this.deleteBetriebKaskade(qid);
      const felder = ['vorname', 'zusatzbezeichnung', 'firma', 'ansprechpartner', 'strasse', 'plz', 'ort', 'telefon', 'fax', 'email'];
      this._leereFelderFuellen('betriebe', ziel, quelle, felder);
      if (bnr && !ziel.betriebsnummer) { this.run('UPDATE betriebe SET betriebsnummer=? WHERE id=?', [bnr, zielId]); ziel.betriebsnummer = bnr; }
      r.quellen.push(quelle.name);
    });
    return r;
  },
  mergeJahrgaenge(zielId, quellIds) {
    const ziel = this.query('SELECT * FROM abschlussjahrgaenge WHERE id=?', [zielId])[0];
    if (!ziel) throw new Error('Ziel-Jahrgang nicht gefunden');
    const r = { klassenVerschmolzen: 0, klassenVerschoben: 0, azubis: 0, termine: 0, aliase: 0, quellen: [] };
    (quellIds || []).map(Number).filter(id => id && id !== zielId).forEach(qid => {
      const quelle = this.query('SELECT * FROM abschlussjahrgaenge WHERE id=?', [qid])[0];
      if (!quelle) return;
      this._klassenUebernehmen(
        this.query('SELECT * FROM klassen WHERE jahrgang_id=?', [qid]),
        k => this.scalar('SELECT id FROM klassen WHERE jahrgang_id=? AND berufsschule_id IS ? AND fachrichtung_id IS ?', [zielId, k.berufsschule_id, k.fachrichtung_id]),
        'UPDATE klassen SET jahrgang_id=? WHERE id=?', zielId, r);
      // Azubis ohne Klasse, aber mit Jahrgang
      r.azubis += this.scalar('SELECT COUNT(*) FROM schueler WHERE jahrgang_id=? AND (klasse_id IS NULL OR klasse_id NOT IN (SELECT id FROM klassen))', [qid]) || 0;
      this.run('UPDATE schueler SET jahrgang_id=? WHERE jahrgang_id=?', [zielId, qid]);
      r.termine += this.scalar('SELECT COUNT(*) FROM kontrolltermine WHERE jahrgang_id=?', [qid]) || 0;
      this.run('UPDATE kontrolltermine SET jahrgang_id=? WHERE jahrgang_id=?', [zielId, qid]);
      this._leereFelderFuellen('abschlussjahrgaenge', ziel, quelle, ['pruefungstermin', 'typ']);
      if (this.aliasSetzen('jahrgang', quelle.bezeichnung, zielId)) r.aliase++;
      try { this.run("UPDATE stammdaten_aliase SET ziel_id=? WHERE art='jahrgang' AND ziel_id=?", [zielId, qid]); } catch(e) {}
      this.deleteJahrgangKaskade(qid);
      r.quellen.push(quelle.bezeichnung);
    });
    return r;
  },
  mergeStammdaten(art, zielId, quellIds) {
    if (art === 'schule') return this.mergeSchulen(zielId, quellIds);
    if (art === 'betrieb') return this.mergeBetriebe(zielId, quellIds);
    if (art === 'jahrgang') return this.mergeJahrgaenge(zielId, quellIds);
    throw new Error('Unbekannte Stammdaten-Art: ' + art);
  },

  // ═══════════════════════════════════════════
  //  PAPIERKORB
  //  Gelöschte Azubis und Termine landen samt aller abhängigen Zeilen als
  //  JSON im Papierkorb (90 Tage) und lassen sich in den Einstellungen mit
  //  einem Klick wiederherstellen. Die Zeilen behalten ihre IDs, Verknüpfungen
  //  bleiben also intakt; der Re-INSERT hebt die Tombstones automatisch auf.
  // ═══════════════════════════════════════════
  PAPIERKORB_MAX_BYTES: 400000,
  _papierkorbAblegen(art, refId, label, tabellen, params) {
    const daten = {};
    Object.entries(tabellen).forEach(([tab, where]) => {
      try { const rows = this.query(`SELECT * FROM ${tab} ${where}`, params); if (rows.length) daten[tab] = rows; } catch(e) {}
    });
    let json = JSON.stringify(daten);
    let gekuerzt = '';
    // Zu große Pakete (sehr viele Durchsichtsbogen-Snapshots) ohne Snapshots ablegen –
    // die Kontrollergebnisse selbst bleiben vollständig erhalten
    if (json.length > this.PAPIERKORB_MAX_BYTES && daten.durchsicht_snapshots) {
      delete daten.durchsicht_snapshots; gekuerzt = ' – ohne PDF-Snapshots'; json = JSON.stringify(daten);
    }
    if (json.length > this.PAPIERKORB_MAX_BYTES) { console.warn('Papierkorb: Paket zu groß, nicht abgelegt'); return; }
    const anzahl = Object.values(daten).reduce((n, r) => n + r.length, 0);
    this.run('INSERT INTO bhk_papierkorb (art, ref_id, label, daten, geloescht_von) VALUES (?,?,?,?,?)',
      [art, refId, `${label}${gekuerzt} · ${anzahl} Zeilen`, json, this.currentUser || '']);
  },
  papierkorbListe() {
    try { return this.query('SELECT id, art, ref_id, label, geloescht_von, geloescht_am, length(daten) AS bytes FROM bhk_papierkorb ORDER BY geloescht_am DESC'); }
    catch(e) { return []; }
  },
  // Reihenfolge: Eltern vor Kindern (FKs werden zwar nicht erzwungen, aber
  // _rewriteKeRef & Co. erwarten vorhandene Elternzeilen)
  PAPIERKORB_REIHENFOLGE: ['schueler','kontrolltermine','kontrolltermin_klassen','kontrolltermin_schueler',
    'kontrollergebnisse','kw_status','kw_maengel','durchsicht_snapshots','wiedervorlagen','wiedervorlage_notizen',
    'ausbildungsphasen','schueler_bemerkungen','schueler_dateien','termin_versand'],
  papierkorbWiederherstellen(pkId) {
    const e = this.query('SELECT * FROM bhk_papierkorb WHERE id=?', [pkId])[0];
    if (!e) return { ok: false, grund: 'Eintrag nicht gefunden' };
    let daten;
    try { daten = JSON.parse(e.daten); } catch(err) { return { ok: false, grund: 'Daten nicht lesbar' }; }
    // Hauptzeile schon wieder vorhanden (z.B. per Import neu angelegt)? Dann nicht doppelt anlegen
    const haupt = e.art === 'schueler' ? 'schueler' : 'kontrolltermine';
    if (this.scalar(`SELECT COUNT(*) FROM ${haupt} WHERE id=?`, [e.ref_id])) {
      return { ok: false, grund: (e.art === 'schueler' ? 'Azubi' : 'Termin') + ' existiert bereits wieder – Papierkorb-Eintrag wird verworfen', vorhanden: true };
    }
    let zeilen = 0;
    this.PAPIERKORB_REIHENFOLGE.forEach(tab => {
      const rows = daten[tab];
      if (!rows || !rows.length) return;
      let cols;
      try { cols = new Set(this.query(`PRAGMA table_info(${tab})`).map(r => r.name)); } catch(err) { return; }
      rows.forEach(row => {
        const keys = Object.keys(row).filter(k => cols.has(k));
        if (!keys.length) return;
        try {
          this.run(`INSERT OR IGNORE INTO ${tab} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map(k => row[k]));
          zeilen++;
        } catch(err) { console.warn('Papierkorb-Restore', tab, err.message); }
      });
    });
    if (e.art === 'schueler') { try { this.logChange(e.ref_id, 'datensatz', 'gelöscht', 'wiederhergestellt', 'wiederhergestellt'); } catch(err) {} }
    this.run('DELETE FROM bhk_papierkorb WHERE id=?', [pkId]);
    try { this.invalidateTerminCache && this.invalidateTerminCache(); } catch(err) {}
    return { ok: true, zeilen };
  },
  // Endgültiges Löschen: auch die Dateien der Akte (dateien/<id>/) vom
  // Netzlaufwerk entfernen – Datenschutz; die Datenbankzeilen allein reichten
  // nicht, die Anhänge blieben liegen.
  async _loescheAkteDateien(schuelerId) {
    if (!schuelerId || !this.bhkDirHandle) return false;
    try {
      const d = await this.bhkDirHandle.getDirectoryHandle('dateien');
      await d.removeEntry(String(schuelerId), { recursive: true });
      return true;
    } catch(e) { return false; }
  },
  papierkorbEintragLoeschen(pkId) {
    const e = this.query('SELECT art, ref_id FROM bhk_papierkorb WHERE id=?', [pkId])[0];
    if (e && e.art === 'schueler') this._loescheAkteDateien(e.ref_id);
    this.run('DELETE FROM bhk_papierkorb WHERE id=?', [pkId]);
  },
  papierkorbLeeren() {
    try { this.query("SELECT ref_id FROM bhk_papierkorb WHERE art='schueler'").forEach(r => this._loescheAkteDateien(r.ref_id)); } catch(e) {}
    this.run('DELETE FROM bhk_papierkorb');
  },

  // ═══════════════════════════════════════════
  //  BACKUP-WIEDERHERSTELLUNG
  // ═══════════════════════════════════════════
  async listBackups() {
    if (!this.backupsDirHandle) return [];
    const out = [];
    try {
      for await (const entry of this.backupsDirHandle.values()) {
        if (entry.kind !== 'file' || !this._istBackupDatei(entry.name)) continue;
        try { const f = await entry.getFile(); out.push({ name: entry.name, size: f.size, lastModified: f.lastModified, komprimiert: entry.name.endsWith('.gz') }); } catch(e) {}
      }
    } catch(e) {}
    return out.sort((a, b) => b.name.localeCompare(a.name));
  },
  // Stellt ein Backup als neuen gemeinsamen Stand her: eigene Änderungen werden
  // vorher weggeschrieben, der aktuelle Stand als Sicherung abgelegt, dann wird
  // das Backup als Snapshot kompaktiert – die anderen Rechner übernehmen ihn
  // beim nächsten Abgleich (neue Snapshot-Generation).
  async restoreBackup(name) {
    if (!this.backupsDirHandle || !this.dbFileHandle || !this.db) { this.toast('Kein Datenbank-Ordner verbunden', 'error'); return false; }
    if (this._tabIsPrimary === false) { this.toast('Bitte im ersten geöffneten Tab wiederherstellen', 'warning'); return false; }
    this.showLoading && this.showLoading('Backup wird geprüft…');
    let neu = null;
    try {
      const fh = await this.backupsDirHandle.getFileHandle(name, { create: false });
      let bytes = new Uint8Array(await (await fh.getFile()).arrayBuffer());
      if (name.endsWith('.gz')) bytes = await this._dekomprimieren(bytes);
      const SQL = await App._getSqlJs();
      neu = new SQL.Database(bytes);
      const check = neu.exec('PRAGMA integrity_check');
      const ok = check[0] && check[0].values[0] && check[0].values[0][0];
      if (ok !== 'ok') throw new Error('Integritätsprüfung fehlgeschlagen: ' + ok);
      // 1) Eigene ungesicherte Änderungen wegschreiben + aktuellen Stand sichern
      this.showLoading && this.showLoading('Aktueller Stand wird gesichert…');
      try { await this.mergeAndSave(true); } catch(e) { console.warn('Vor Wiederherstellung:', e); }
      await this.createBackup('vor-wiederherstellung');
      // 2) Umschalten
      this.showLoading && this.showLoading('Backup wird eingespielt…');
      const alt = this.db;
      this.db = neu; neu = null;
      try { alt.close(); } catch(e) {}
      this.migrateDB();
      this._dirtyOps = [];
      this._opsInFlight = [];
      try { await this._persistDirtyOps(); } catch(e) {}
      try { if (typeof GlobalSearch !== 'undefined') GlobalSearch._hayCache = null; } catch(e) {}
      // 3) Als neuen Snapshot schreiben (v3: Kompaktierung mit neuer Generation)
      await this.fullSave();
      this.unsavedChanges = false;
      this.hideLoading && this.hideLoading();
      this.renderCurrentView();
      this.toast(`Backup „${name}" wiederhergestellt – die anderen Rechner übernehmen den Stand automatisch`, 'success');
      return true;
    } catch(e) {
      console.error('Wiederherstellung fehlgeschlagen:', e);
      this._bulkPending = false; this._bulkOps = null;
      try { neu && neu.close(); } catch(_) {}
      this.hideLoading && this.hideLoading();
      this.toast('Wiederherstellung fehlgeschlagen: ' + e.message + ' – Stand wird von der Platte neu geladen', 'error');
      try { await this.reloadFromFile(); } catch(_) {}
      return false;
    }
  },

  scalar(sql, params = []) {
    const r = this.query(sql, params);
    if (!r.length) return null;
    return Object.values(r[0])[0];
  },

  // ═══════════════════════════════════════════
  //  DIRTY-TRACKING + MERGE-SAVE
  // ═══════════════════════════════════════════
  _dirtyOps: [],        // Tracked SQL operations since last save
  _mergeInProgress: false,

  // Tables that get merged (written during Kontrolle by multiple Prüfer)
  MERGE_TABLES: ['kontrollergebnisse','kw_status','kw_maengel',
                 'wiedervorlagen','wiedervorlage_notizen','durchsicht_snapshots',
                 'kontrolltermine','kontrolltermin_schueler'],

  // Tables where we import ALL rows from disk (to see other's changes)
  SYNC_IMPORT_TABLES: ['kontrollergebnisse','kw_status'],

  /**
   * mergeAndSave() – The core sync mechanism
   * 
   * Instead of blindly overwriting the file with our full DB:
   * 1) Read the current .sqlite file from disk → diskDb
   * 2) Replay our tracked dirty operations onto diskDb
   * 3) Write diskDb back to file
   * 4) Import OTHER prüfer's changes from diskDb into our in-memory DB
   * 5) Clear dirty-tracking
   */
  async mergeAndSave(force = false) {
    if (!this.dbFileHandle || !this.db || this._mergeInProgress) return;
    if (this._dirtyOps.length === 0 && !force) return;
    if (this._saveCooldownUntil && Date.now() < this._saveCooldownUntil) return;

    // Sync-v3: Ops ans eigene Log anhängen statt die geteilte Datei zu beschreiben
    if (this._v3Active() && this._v3Ready) return this._saveV3();
    // v3-Verzeichnis vorhanden, aber Bootstrap läuft noch: AUFSCHIEBEN statt in
    // den v2-Direktschreibpfad zu fallen. Der v2-Pfad ersetzt die geteilte
    // .sqlite ohne snapmeta-Update – kein anderer v3-Client erführe je davon,
    // und die nächste fremde Kompaktierung überschriebe die Änderungen.
    if (this._v3Active() && !this._v3Ready) {
      setTimeout(() => this.scheduleAutoSave(), 2000);
      return;
    }

    this._mergeInProgress = true;
    try {
      // Retry-SCHLEIFE statt Rekursion/setTimeout: (a) await-Semantik bleibt
      // erhalten (Aufrufer weiß, wann wirklich gespeichert ist), (b) das
      // finally eines äußeren Aufrufs kann nie das Lock eines inneren
      // Retry-Aufrufs freigeben (Ownership pro Versuch).
      for (let attempt = 1; attempt <= 5; attempt++) {
        const status = await this._mergeAttempt(force);
        if (status !== 'retry') break;
      }
    } finally {
      this._mergeInProgress = false;
    }
  },
  // Ein einzelner Merge-Save-Versuch. Rückgabe: 'ok' | 'retry' | 'stop'.
  async _mergeAttempt(force) {
    const t0 = Date.now();
    try {
      // 0) Acquire lock file to prevent concurrent writes
      const lockAcquired = await this._acquireLock();
      if (!lockAcquired) {
        document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-yellow"></span>Warte (anderer User speichert)…';
        setTimeout(() => this.scheduleAutoSave(), 3000);
        return 'stop';
      }

      // 1) Read disk version
      const file = await this.dbFileHandle.getFile();
      const buf = await file.arrayBuffer();
      const SQL = await App._getSqlJs();
      const diskDb = new SQL.Database(new Uint8Array(buf));

      // 1b) Sanity-Check: Wenn die Disk-DB leer/korrupt gelesen wurde (SMB-Glitch),
      // NIEMALS die gute Datei damit überschreiben.
      try {
        const diskTables = diskDb.exec("SELECT COUNT(*) FROM sqlite_master WHERE type='table'");
        const tableCount = diskTables.length ? diskTables[0].values[0][0] : 0;
        const memSchueler = this.scalar('SELECT COUNT(*) FROM schueler') || 0;
        if (tableCount < 3 && memSchueler > 0) {
          diskDb.close();
          console.error('[Save] Disk-DB unlesbar/leer gelesen – Save abgebrochen (Schutz vor Überschreiben)');
          this.toast('Netzlaufwerk-Lesefehler – Speichern übersprungen, wird erneut versucht', 'warning');
          setTimeout(() => this.scheduleAutoSave(), 5000);
          return 'stop';
        }
      } catch(e) {
        diskDb.close();
        this.toast('Disk-DB nicht lesbar – Speichern übersprungen', 'warning');
        setTimeout(() => this.scheduleAutoSave(), 5000);
        return 'stop';
      }

      // 2) Ensure diskDb has the same schema
      this._migrateDiskDb(diskDb);

      // 2c) KE-Id-Reconciliation VOR dem Replay: hat ein anderer Client dieselbe
      // Kontrollergebnis-Zeile (Natural Key) mit anderer id auf der Disk angelegt,
      // übernehmen wir die Disk-id lokal + in allen pendenten Ops.
      this._reconcileKeIds(diskDb);

      // 3) Replay our dirty ops onto diskDb (idempotent via Ledger)
      const ops = [...this._dirtyOps];
      let replayErrors = 0;
      let permanentlyDropped = 0;
      const retryOps = []; // fehlgeschlagen, aber < 3 Versuche → beim nächsten Save erneut
      const appliedStmt = (() => {
        try { return diskDb.prepare('SELECT 1 FROM bhk_applied_ops WHERE op_uid=?'); } catch(e) { return null; }
      })();
      const wasApplied = (uid) => {
        if (!appliedStmt || !uid) return false;
        try { appliedStmt.bind([uid]); const hit = appliedStmt.step(); appliedStmt.reset(); return hit; } catch(e) { return false; }
      };
      ops.forEach((op) => {
        try {
          // Bereits angewendet (Crash/Retry nach Disk-Write)? → überspringen statt doppeln
          if (wasApplied(op.uid)) return;
          diskDb.run(op.sql, op.params);
          if (op.uid) { try { diskDb.run('INSERT OR IGNORE INTO bhk_applied_ops (op_uid,ts) VALUES (?,?)', [op.uid, new Date().toISOString()]); } catch(e) {} }
        } catch(e) {
          op._retries = (op._retries || 0) + 1;
          replayErrors++;
          console.warn('Merge-replay skip:', e.message, op.sql.substring(0, 60));
          if (op._retries >= 3) permanentlyDropped++;
          else retryOps.push(op);
        }
      });
      if (appliedStmt) { try { appliedStmt.free(); } catch(e) {} }
      // Ledger begrenzen (die letzten ~5000 Ops reichen für jedes Crash-Fenster)
      try { diskDb.run('DELETE FROM bhk_applied_ops WHERE rowid NOT IN (SELECT rowid FROM bhk_applied_ops ORDER BY rowid DESC LIMIT 5000)'); } catch(e) {}
      if (permanentlyDropped) {
        console.error(`Permanently dropped ${permanentlyDropped} ops after 3 failed replays`);
      }

      // 3b) Pre-write version check: detect if another user saved between our read and now
      const freshToken = await this._readMarkerToken();
      if (freshToken && freshToken !== this._lastSyncVersion) {
        diskDb.close();
        // Fremdes Token als gesehen übernehmen – der Retry liest die Disk sofort
        // neu, damit ist der fremde Stand enthalten. Ohne das dreht der Retry
        // endlos (Livelock), weil derselbe Marker immer wieder "neu" ist.
        this._lastSyncVersion = freshToken;
        console.log('[Save] Marker changed during save → retry with fresh disk data');
        return 'retry';
      }

      // 3c) Lock-Heartbeat: Timestamp auffrischen, damit ein langsamer Save
      // (Lesen+Migrieren+Replay können >30s dauern) nicht als stale gestohlen wird.
      await this._refreshLock();

      // 4) Write merged diskDb back to file (adaptive timeout based on connection speed)
      const data = diskDb.export();
      const timeoutMs = this._networkQuality === 'good' ? 30000
        : this._networkQuality === 'slow' ? 60000 : 120000;
      let writable = null;
      const writeOp = async () => {
        writable = await this.dbFileHandle.createWritable();
        await writable.write(data);
        await writable.close();
        writable = null;
      };
      try {
        await Promise.race([
          writeOp(),
          new Promise((_, reject) => setTimeout(() => reject(new Error(`Schreibvorgang Timeout (${timeoutMs/1000}s) – Netzlaufwerk reagiert nicht`)), timeoutMs))
        ]);
      } catch(writeErr) {
        // Zombie-Write verhindern: Der Timeout gewinnt nur das Race – der Write
        // läuft im Hintergrund WEITER und würde beim späteren close() die Datei
        // atomar ersetzen (überschreibt dann den Save eines anderen Nutzers,
        // dessen Lock wir gleich freigeben). abort() verwirft die Swap-Datei.
        if (writable) {
          try {
            await Promise.race([writable.abort(), new Promise(r => setTimeout(r, 15000))]);
          } catch(_) {}
          writable = null;
        }
        throw writeErr;
      }

      // 5) Import other prüfer's changes into our in-memory DB
      this._importFromDisk(diskDb);

      // 6) Update timestamp + clear tracking
      const f2 = await this.dbFileHandle.getFile();
      this.dbLastModified = f2.lastModified; this._lastFileSize = f2.size;
      // Behalte: fehlgeschlagene Ops (mit Retry-Budget) + Ops die WÄHREND des Saves dazukamen
      const opsSet = new Set(ops);
      this._dirtyOps = [...retryOps, ...this._dirtyOps.filter(o => !opsSet.has(o))];
      this.unsavedChanges = this._dirtyOps.length > 0;
      this.saveCount++;
      this._saveRetryCount = 0;
      this._saveCooldownUntil = null;

      diskDb.close();

      // 7) Track timing for adaptive scheduling + update network quality
      this._lastSaveDurationMs = Date.now() - t0;
      this._updateNetworkQuality();

      // Update UI
      const timeStr = new Date().toLocaleTimeString('de-DE');
      const durSec = (this._lastSaveDurationMs / 1000).toFixed(1);
      document.getElementById('dbLastSaved').textContent = `✓ ${timeStr} (#${this.saveCount}, ${durSec}s)`;
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-green"></span>Gespeichert';

      this._broadcastChange();
      // Marker awaited und VOR dem Lock-Release (finally): ein fire-and-forget-
      // Marker kann nach dem Release den frischen Marker eines anderen Nutzers
      // überschreiben und dessen Save für alle maskieren.
      await this._writeSyncMarker();
      this._persistDirtyOps();

      if (permanentlyDropped) {
        this.toast(`⚠︎ ${permanentlyDropped} Änderung(en) endgültig fehlgeschlagen und verworfen. Bitte Daten prüfen.`, 'error');
      } else if (replayErrors > 0) {
        console.warn(`Merge-save: ${ops.length} ops replayed, ${replayErrors} skipped (will retry)`);
      }
      return 'ok';
    } catch(e) {
      this._saveRetryCount = (this._saveRetryCount || 0) + 1;
      // Ein schneller Fehlschlag ist keine schnelle Leitung: Dauer nie nach
      // unten korrigieren (sonst sprang der Takt zurück auf 3 s)
      this._lastSaveDurationMs = Math.max(this._lastSaveDurationMs || 0, Date.now() - t0, 5000);
      this._updateNetworkQuality();
      this._verbindungsProblem(e, 'speichern');

      const isStale = e.name === 'InvalidStateError' || e.message?.includes('state');
      const isPermission = e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.message?.includes('not allowed');
      const isTimeout = e.message?.includes('Timeout');

      if (isStale && this.dirHandle && this._saveRetryCount <= 3) {
        try {
          const oldName = this.dbFileHandle?.name || 'berichtsheftkontrolle.sqlite';
          this.dbFileHandle = await this.dirHandle.getFileHandle(oldName, { create: false });
          console.log('[Save] retry ' + this._saveRetryCount + '/3');
          return 'retry';
        } catch(reacquireErr) {}
      }

      // Adaptive cooldown: 30s (good), 45s (slow), 60s (very-slow)
      const cooldownMs = this._networkQuality === 'good' ? 30000
        : this._networkQuality === 'slow' ? 45000 : 60000;
      if (this._saveRetryCount >= 3 || isPermission) {
        this._saveCooldownUntil = Date.now() + cooldownMs;
        this._saveRetryCount = 0;
        document.getElementById('dbStatusIndicator').innerHTML = `<span class="dot dot-yellow"></span>Warte ${cooldownMs/1000}s…`;
        console.warn('[Save] Cooldown ' + cooldownMs/1000 + 's nach ' + (isPermission ? 'Permission-Error' : isTimeout ? 'Timeout' : '3 Fehlversuchen'));
        const now = Date.now();
        if (!this._lastReconnectAttempt || (now - this._lastReconnectAttempt > 60000)) {
          this._lastReconnectAttempt = now;
          await this.tryReconnect();
        }
        return 'stop';
      }

      if (this._saveRetryCount <= 2) {
        console.error('Merge-save error:', e);
      }
      document.getElementById('dbStatusIndicator').innerHTML = '<span class="dot dot-red"></span>Fehler';
      return 'stop';
    } finally {
      // Lock-Ownership endet mit diesem Versuch; der nächste acquiriert neu
      await this._releaseLock();
    }
  },

  /**
   * Import other prüfer's changes from diskDb into our in-memory DB
   * Uses timestamp + geaendert_von for intelligent conflict resolution
   */
  _conflicts: [], // [{schueler_id, schueler_name, local_pruefer, disk_pruefer, field, resolved}]

  /**
   * Apply schema migrations to diskDb so dirty-op replay doesn't fail
   * on missing columns/tables. Mirrors the ALTERs from migrateDB().
   */
  // Einmalige Datenmigration (In-Memory UND Disk-DB, Parität wie bei Schema-
  // Änderungen): Teil 1.2 wurde bisher von „In Ordnung“/„Alle OK“ automatisch
  // auf „ja“ gesetzt und hatte keine fachliche Wirkung. Jetzt bedeutet „ja“
  // „Zusatzvereinbarung zur Berichtsheftführung liegt vor“ und schaltet, ob
  // Wetter (D) als Zulassungsmangel zählt – die Automatik-Werte werden geleert.
  _migrateZusatzvereinbarung(db) {
    const marker = 'f12_zusatzvereinbarung_v1';
    const st = db.prepare("SELECT wert FROM einstellungen WHERE schluessel=?");
    st.bind([marker]);
    const vorhanden = st.step();
    st.free();
    if (vorhanden) return false;
    db.run("UPDATE kontrollergebnisse SET f_1_2_vertragliche_regelungen='' WHERE f_1_2_vertragliche_regelungen='ja'");
    db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?, '1')", [marker]);
    return true;
  },

  // Prüfregel der Raster-Nummer erweitern (In-Memory UND Disk-DB): Die Wochen
  // vor dem ersten Schuljahr (Beginn 1.8. → KW 31–35 des Startjahres) liegen im
  // Raster VOR dem ersten (Nummer erstesAJ − 1, bei Regelverträgen 0); bisher
  // ließ CHECK (… BETWEEN 1 AND 4) weder 0 noch ein fünftes Raster zu. Die
  // Regel steht nur im Schema-Text – deshalb ohne Neuaufbau der Tabelle
  // (kw_status hat bei großem Bestand 33 MB): Schema-Text ersetzen, Schema-
  // Version hochzählen. Rückfall: Tabelle neu aufbauen.
  AJ_CHECK_ALT: 'ausbildungsjahr BETWEEN 1 AND 4',
  AJ_CHECK_NEU: 'ausbildungsjahr BETWEEN 0 AND 6',
  _migrateAjCheck(db) {
    const lies = (sql) => { const r = db.exec(sql); return r.length && r[0].values.length ? r[0].values[0][0] : null; };
    const betroffen = ['kw_status', 'kw_maengel'].filter(t => String(lies(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${t}'`) || '').includes(this.AJ_CHECK_ALT));
    if (!betroffen.length) return false;
    try {
      const v = lies('PRAGMA schema_version') || 0;
      db.run('PRAGMA writable_schema=ON');
      db.run(`UPDATE sqlite_master SET sql = replace(sql, '${this.AJ_CHECK_ALT}', '${this.AJ_CHECK_NEU}') WHERE type='table' AND name IN ('kw_status','kw_maengel')`);
      db.run('PRAGMA schema_version=' + (v + 1));
      db.run('PRAGMA writable_schema=OFF');
    } catch(e) { try { db.run('PRAGMA writable_schema=OFF'); } catch(e2) {} }
    // Rückfall für Tabellen, deren Schema-Text sich nicht ersetzen ließ
    betroffen.forEach(t => {
      const sql = String(lies(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${t}'`) || '');
      if (!sql.includes(this.AJ_CHECK_ALT)) return;
      db.run(`ALTER TABLE ${t} RENAME TO ${t}_alt`);
      db.run(sql.split(this.AJ_CHECK_ALT).join(this.AJ_CHECK_NEU));
      db.run(`INSERT INTO ${t} SELECT * FROM ${t}_alt`);
      db.run(`DROP TABLE ${t}_alt`);
      try { db.run(this.INDIZES); } catch(e) {}
    });
    return true;
  },

  // Teil 1.4 kennt zusätzlich „Unterschrift fehlt“ ('unterschrift'), Teil 1.6
  // „Skizze nicht vorhanden“ ('skizze'): die Prüfregel der Spalte wird im
  // Schema-Text erweitert (ohne Neuaufbau der Tabelle; Rückfall: Neuaufbau).
  // Läuft in migrateDB UND _migrateDiskDb.
  PFLICHT_CHECK_NEU: {
    p_1_4_auszubildende: "CHECK (p_1_4_auszubildende IN ('','ja','nein','unterschrift','nicht_vorhanden'))",
    f_1_6_ausbildungsbetrieb: "CHECK (f_1_6_ausbildungsbetrieb IN ('','ja','nein','skizze','nicht_vorhanden'))",
  },
  _pflichtCheckText(sql) {
    let neu = String(sql || '');
    Object.keys(this.PFLICHT_CHECK_NEU).forEach(spalte => {
      neu = neu.replace(new RegExp('CHECK\\s*\\(\\s*' + spalte + '\\s+IN\\s*\\([^)]*\\)\\s*\\)', 'i'), this.PFLICHT_CHECK_NEU[spalte]);
    });
    return neu;
  },
  _migratePflichtCheck(db) {
    const lies = (q) => { const r = db.exec(q); return r.length && r[0].values.length ? r[0].values[0][0] : null; };
    const alt = String(lies("SELECT sql FROM sqlite_master WHERE type='table' AND name='kontrollergebnisse'") || '');
    if (!alt) return false;
    const neu = this._pflichtCheckText(alt);
    if (neu === alt) return false;
    try {
      const v = lies('PRAGMA schema_version') || 0;
      db.run('PRAGMA writable_schema=ON');
      db.run("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='kontrollergebnisse'", [neu]);
      db.run('PRAGMA schema_version=' + (v + 1));
      db.run('PRAGMA writable_schema=OFF');
    } catch(e) { try { db.run('PRAGMA writable_schema=OFF'); } catch(e2) {} }
    // Rückfall, wenn sich der Schema-Text nicht ersetzen ließ: Tabelle neu aufbauen
    const jetzt = String(lies("SELECT sql FROM sqlite_master WHERE type='table' AND name='kontrollergebnisse'") || '');
    if (jetzt !== neu) {
      db.run('ALTER TABLE kontrollergebnisse RENAME TO kontrollergebnisse_alt');
      db.run(neu);
      db.run('INSERT INTO kontrollergebnisse SELECT * FROM kontrollergebnisse_alt');
      db.run('DROP TABLE kontrollergebnisse_alt');
      try { db.run(this.INDIZES); } catch(e) {}
    }
    return true;
  },

  _migrateDiskDb(diskDb) {
    const run = (sql) => { try { diskDb.run(sql); } catch(e) { if (!e.message?.includes('duplicate column') && !e.message?.includes('already exists')) console.warn('DiskDB-Migration:', e.message, sql.substring(0,60)); } };
    try { this._migrateZusatzvereinbarung(diskDb); } catch(e) { console.warn('DiskDB-Migration Zusatzvereinbarung:', e.message); }
    try { this._migrateAjCheck(diskDb); } catch(e) { console.warn('DiskDB-Migration Raster-Nummer:', e.message); }
    try { this._migratePflichtCheck(diskDb); } catch(e) { console.warn('DiskDB-Migration Pflichtteil-Werte:', e.message); }
    // Tables
    run(`CREATE TABLE IF NOT EXISTS aktive_sitzung (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER, schueler_id INTEGER,
      pruefer TEXT DEFAULT '', seit TEXT DEFAULT (datetime('now','localtime')),
      UNIQUE(kontrolltermin_id, pruefer)
    )`);
    run(`CREATE TABLE IF NOT EXISTS betriebe (
      id INTEGER PRIMARY KEY AUTOINCREMENT, betriebsnummer TEXT DEFAULT '',
      name TEXT NOT NULL, firma TEXT DEFAULT '', ansprechpartner TEXT DEFAULT '',
      strasse TEXT DEFAULT '', plz TEXT DEFAULT '', ort TEXT DEFAULT '',
      telefon TEXT DEFAULT '', fax TEXT DEFAULT '', email TEXT DEFAULT '',
      UNIQUE(betriebsnummer)
    )`);
    // kontrollergebnisse columns
    run("ALTER TABLE kontrollergebnisse ADD COLUMN geprueft_kws TEXT DEFAULT '{}'");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN durchsicht_nr INTEGER DEFAULT 1");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN bescheinigungen_anzahl INTEGER DEFAULT 0");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN anwesend INTEGER DEFAULT 1");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN geaendert_von TEXT DEFAULT ''");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN zulassung_ap INTEGER DEFAULT 0");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN pruefungsausschuss INTEGER DEFAULT 0");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN zulassung_manuell INTEGER DEFAULT 0");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN pruefer TEXT DEFAULT ''");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN fehltage_pauschal INTEGER DEFAULT 0");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_1_gefuehrt TEXT DEFAULT ''");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_5_gefuehrt TEXT DEFAULT ''");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_1_unterschrift TEXT DEFAULT ''");
    // Vorlage des Berichtshefts: '' = Papier | 'digital' | 'digital_offen' (wird digital nachgereicht) + Notiz für die Übersicht
    run("ALTER TABLE kontrollergebnisse ADD COLUMN heft_form TEXT DEFAULT ''");
    run("ALTER TABLE kontrollergebnisse ADD COLUMN heft_notiz TEXT DEFAULT ''");
    // Anzahl Pflanzenberichte (optional, neben der Anzahl Erfahrungsberichte)
    run("ALTER TABLE kontrollergebnisse ADD COLUMN pflanzenberichte_anzahl INTEGER DEFAULT 0");
    // schueler columns
    run("ALTER TABLE schueler ADD COLUMN betrieb_id INTEGER DEFAULT NULL");
    run("ALTER TABLE schueler ADD COLUMN status TEXT DEFAULT 'aktiv'");
    run("ALTER TABLE schueler ADD COLUMN ap_zugelassen INTEGER DEFAULT 0");
    run("ALTER TABLE schueler ADD COLUMN ap_bestanden INTEGER DEFAULT 0");
    run("ALTER TABLE schueler ADD COLUMN inaktiv_grund TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN inaktiv_datum TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN zustaendiges_amt TEXT DEFAULT ''");
    // Versandnachweis + Mahnstufe je Wiedervorlage (Paket E5)
    run("ALTER TABLE wiedervorlagen ADD COLUMN versand_datum TEXT DEFAULT ''");
    run("ALTER TABLE wiedervorlagen ADD COLUMN versand_art TEXT DEFAULT ''");
    run("ALTER TABLE wiedervorlagen ADD COLUMN mahnstufe INTEGER DEFAULT 0");
    // Über die Wiedervorlage als behoben markierte Wochen – für „Wieder öffnen“
    run("ALTER TABLE wiedervorlagen ADD COLUMN erledigt_behoben TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN telefon TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN email TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN geschlecht TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN schulabschluss TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN pruefungserfolg TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN pruefungserfolg_wdh1 TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN pruefungserfolg_wdh2 TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN bav_status TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN zwischenpruefung TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN landesfachklasse TEXT DEFAULT ''");
    // berufsschulen columns
    run("ALTER TABLE berufsschulen ADD COLUMN email_cc TEXT DEFAULT ''");
    run("ALTER TABLE berufsschulen ADD COLUMN ansprechpartner_json TEXT DEFAULT '[]'");
    run("CREATE TABLE IF NOT EXISTS stammdaten_aliase (art TEXT NOT NULL, norm TEXT NOT NULL, alias TEXT NOT NULL, ziel_id INTEGER NOT NULL, erstellt_am TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY (art, norm))");
    // betriebe columns
    run("ALTER TABLE betriebe ADD COLUMN vorname TEXT DEFAULT ''");
    run("ALTER TABLE betriebe ADD COLUMN zusatzbezeichnung TEXT DEFAULT ''");
    // kontrolltermine columns
    run("ALTER TABLE kontrolltermine ADD COLUMN typ TEXT DEFAULT 'schulkontrolle'");
    run("ALTER TABLE kontrolltermine ADD COLUMN berufsschule_id INTEGER DEFAULT NULL");
    // Termin-Statuskette: angefragt → bestätigt → durchgeführt → nachbereitet
    run("ALTER TABLE kontrolltermine ADD COLUMN angefragt_am TEXT DEFAULT ''");
    run("ALTER TABLE kontrolltermine ADD COLUMN angefragt_von TEXT DEFAULT ''");
    run("ALTER TABLE kontrolltermine ADD COLUMN bestaetigt_am TEXT DEFAULT ''");
    run("ALTER TABLE kontrolltermine ADD COLUMN nachbereitet_am TEXT DEFAULT ''");
    // Prüferaufteilung am Termin (JSON {Prüfer: [von, bis]}) – für Offline-Betrieb in der DB, nicht nur in Positionsdateien
    run("ALTER TABLE kontrolltermine ADD COLUMN aufteilung TEXT DEFAULT ''");
    run("ALTER TABLE kontrolltermine ADD COLUMN ort TEXT DEFAULT ''");
    // Termin von Hand ins Archiv gelegt (nur Anzeige – Daten bleiben unverändert)
    run("ALTER TABLE kontrolltermine ADD COLUMN archiviert_am TEXT DEFAULT ''");
    // Nachholung für Abwesende (JSON: Datum, Form, Ort, angelegter Nachholtermin) – für die Schreiben der Nachbereitung
    run("ALTER TABLE kontrolltermine ADD COLUMN nachholung TEXT DEFAULT ''");
    // Versandstand der Nachbereitung (wer hat wann wen angeschrieben)
    run(this.TERMIN_VERSAND_SQL);
    // kw_status: Tabelle kann auf sehr alten Disk-DBs komplett fehlen –
    // ohne CREATE schlagen alle kw_status-Replays still fehl (Parität zu migrateDB!)
    run(`CREATE TABLE IF NOT EXISTS kw_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER NOT NULL REFERENCES schueler(id),
      ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
      kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
      maengel_codes TEXT DEFAULT '', behobene_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
      geprueft INTEGER DEFAULT 0, bemerkung TEXT DEFAULT '',
      erstellt_bei INTEGER DEFAULT NULL, behoben_bei INTEGER DEFAULT NULL,
      UNIQUE(schueler_id, ausbildungsjahr, kalenderwoche))`);
    // kw_status columns
    run("ALTER TABLE kw_status ADD COLUMN bemerkung TEXT DEFAULT ''");
    // Schueler-Bemerkungen + Dateien
    run(`CREATE TABLE IF NOT EXISTS schueler_bemerkungen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER REFERENCES schueler(id),
      text TEXT DEFAULT '',
      erstellt_von TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    )`);
    run(`CREATE TABLE IF NOT EXISTS schueler_dateien (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER REFERENCES schueler(id),
      dateiname TEXT NOT NULL,
      original_name TEXT NOT NULL,
      beschreibung TEXT DEFAULT '',
      dateityp TEXT DEFAULT '',
      groesse INTEGER DEFAULT 0,
      erstellt_von TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    )`);
    // Ausbilder table
    run(`CREATE TABLE IF NOT EXISTS ausbilder (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      betrieb_id INTEGER REFERENCES betriebe(id),
      nachname TEXT DEFAULT '',
      vorname TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      email TEXT DEFAULT '',
      mobil TEXT DEFAULT '',
      funktion TEXT DEFAULT ''
    )`);
    // Ansprechpartner als E-Mail-Empfänger des Betriebs (0/1)
    run("ALTER TABLE ausbilder ADD COLUMN empfaenger INTEGER DEFAULT 0");
    // Junction tables for multi-class termine + einsendungen
    run(`CREATE TABLE IF NOT EXISTS kontrolltermin_klassen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE,
      klasse_id INTEGER REFERENCES klassen(id),
      UNIQUE(kontrolltermin_id, klasse_id)
    )`);
    run(`CREATE TABLE IF NOT EXISTS kontrolltermin_schueler (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE,
      schueler_id INTEGER REFERENCES schueler(id),
      UNIQUE(kontrolltermin_id, schueler_id)
    )`);
    // Durchsichtsbögen-Archiv (Definition identisch zu SCHEMA halten!)
    run(`CREATE TABLE IF NOT EXISTS durchsicht_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrollergebnis_id INTEGER REFERENCES kontrollergebnisse(id),
      schueler_id INTEGER REFERENCES schueler(id),
      snapshot_datum TEXT NOT NULL,
      kw_daten_json TEXT DEFAULT '{}',
      geprueft_kws_json TEXT DEFAULT '{}',
      pflichtteile_json TEXT DEFAULT '{}',
      ergebnis TEXT DEFAULT '',
      bemerkung TEXT DEFAULT '',
      pruefer TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime'))
    )`);
    // Fehlende Spalten auf Bestands-DBs nachrüsten (ältere _migrateDiskDb-Version hatte andere Definition)
    run("ALTER TABLE durchsicht_snapshots ADD COLUMN kontrollergebnis_id INTEGER");
    run("ALTER TABLE durchsicht_snapshots ADD COLUMN erstellt_am TEXT DEFAULT ''");
    // Blockplan table (Definition identisch zu SCHEMA)
    run(`CREATE TABLE IF NOT EXISTS blockplan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      berufsschule_id INTEGER REFERENCES berufsschulen(id),
      schuljahr TEXT DEFAULT '2025/2026',
      lehrjahr INTEGER DEFAULT 1,
      kalenderwoche INTEGER NOT NULL,
      UNIQUE(berufsschule_id, schuljahr, lehrjahr, kalenderwoche)
    )`);
    // Prüfer-Eindeutigkeit wie in der Arbeitskopie: Tabelle sicherstellen,
    // deduplizieren, dann Unique-Index – sonst verhält sich die Disk-DB bei
    // INSERTs anders als die In-Memory-DB (ON CONFLICT(name) braucht den Index)
    run(`CREATE TABLE IF NOT EXISTS pruefer (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      email TEXT DEFAULT '',
      telefon TEXT DEFAULT '',
      aktiv INTEGER DEFAULT 1
    )`);
    // Prüfer: Telefon für den Briefkopf der PDF-Briefe (Name · Telefon · E-Mail)
    run("ALTER TABLE pruefer ADD COLUMN telefon TEXT DEFAULT ''");
    // Prüfer: eigene E-Mail-Signatur (ersetzt Grußformel + Absenderblock der E-Mail-Entwürfe)
    run("ALTER TABLE pruefer ADD COLUMN signatur TEXT DEFAULT ''");
    try { diskDb.run(`DELETE FROM pruefer WHERE id NOT IN (SELECT MIN(id) FROM pruefer GROUP BY name)`); } catch(e) {}
    run('CREATE UNIQUE INDEX IF NOT EXISTS idx_pruefer_name ON pruefer(name)');
    // Ausbildungsphasen + erweiterte Azubi-Felder
    run(`CREATE TABLE IF NOT EXISTS ausbildungsphasen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schueler_id INTEGER NOT NULL REFERENCES schueler(id),
      von TEXT NOT NULL, bis TEXT,
      typ TEXT NOT NULL CHECK (typ IN ('ausbildung','unterbrechung')),
      betrieb TEXT, teilzeit_prozent INTEGER DEFAULT 100,
      grund TEXT, pauschal_fehltage_e INTEGER DEFAULT 0,
      pauschal_fehltage_u INTEGER DEFAULT 0, anmerkung TEXT
    )`);
    run("ALTER TABLE schueler ADD COLUMN regulaer_dauer_monate INTEGER DEFAULT 36");
    run("ALTER TABLE schueler ADD COLUMN verkuerzung_monate INTEGER DEFAULT 0");
    run("ALTER TABLE schueler ADD COLUMN vorzeitige_zulassung INTEGER DEFAULT 0");
    // Klasse an der Berufsschule, frei eingetragen (z.B. „G2a“) – unabhängig von klasse_id
    run("ALTER TABLE schueler ADD COLUMN schulklasse TEXT DEFAULT ''");
    // Wiederholer: '' automatisch, 'frei' kein Heft mehr nötig, 'pflicht:<Anlass>' legt weiter vor
    run("ALTER TABLE schueler ADD COLUMN heft_pflicht TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN vollzeit_wochenstunden REAL DEFAULT 39");
    run("ALTER TABLE schueler ADD COLUMN beruf_id TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN geburtsdatum TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN zp_termin TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN ap_termin TEXT DEFAULT ''");
    run("ALTER TABLE schueler ADD COLUMN brutto_lohn REAL DEFAULT 0");
    run(`CREATE TABLE IF NOT EXISTS aenderungslog (
      id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER, schueler_name TEXT DEFAULT '',
      feld TEXT NOT NULL, alter_wert TEXT DEFAULT '', neuer_wert TEXT DEFAULT '',
      aktion TEXT DEFAULT 'geaendert', bearbeiter TEXT DEFAULT '',
      zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
      ibykus_relevant INTEGER DEFAULT 1, exportiert INTEGER DEFAULT 0
    )`);
    // kw_maengel table (legacy, aber Replay-Ziel)
    run(`CREATE TABLE IF NOT EXISTS kw_maengel (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kontrollergebnis_id INTEGER REFERENCES kontrollergebnisse(id),
      ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
      kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
      maengel_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
      UNIQUE(kontrollergebnis_id, ausbildungsjahr, kalenderwoche)
    )`);
    run(`CREATE TABLE IF NOT EXISTS wiedervorlage_notizen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wiedervorlage_id INTEGER REFERENCES wiedervorlagen(id),
      notiz TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime')),
      erstellt_von TEXT DEFAULT ''
    )`);
    // Tombstones (Replay-Ziel für Lösch-Propagation)
    run(`CREATE TABLE IF NOT EXISTS bhk_tombstones (
      tabelle TEXT NOT NULL, key TEXT NOT NULL,
      geloescht_am TEXT DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (tabelle, key))`);
    run('CREATE TABLE IF NOT EXISTS bhk_stamps (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    // Papierkorb: gelöschte Azubis/Termine samt abhängiger Zeilen (90 Tage)
    run(`CREATE TABLE IF NOT EXISTS bhk_papierkorb (
      id INTEGER PRIMARY KEY AUTOINCREMENT, art TEXT NOT NULL, ref_id INTEGER,
      label TEXT DEFAULT '', daten TEXT NOT NULL, geloescht_von TEXT DEFAULT '',
      geloescht_am TEXT DEFAULT (datetime('now','localtime')))`);
    try { this.query("SELECT ref_id FROM bhk_papierkorb WHERE art='schueler' AND geloescht_am < datetime('now','localtime','-90 days')").forEach(r => this._loescheAkteDateien(r.ref_id)); } catch(e) {}
    run("DELETE FROM bhk_papierkorb WHERE geloescht_am < datetime('now','localtime','-90 days')");
    run(`CREATE TABLE IF NOT EXISTS import_historie (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
      typ TEXT DEFAULT 'azubis',
      datei TEXT DEFAULT '',
      bearbeiter TEXT DEFAULT '',
      zeilen INTEGER DEFAULT 0,
      neu INTEGER DEFAULT 0,
      aktualisiert INTEGER DEFAULT 0,
      uebersprungen INTEGER DEFAULT 0,
      fehler INTEGER DEFAULT 0,
      datums_fehler INTEGER DEFAULT 0,
      datumsformat TEXT DEFAULT '',
      details_json TEXT DEFAULT '[]'
    )`);
    // Idempotenz-Ledger: verhindert Doppel-Anwendung von Ops nach Crash/Retry
    run(`CREATE TABLE IF NOT EXISTS bhk_applied_ops (op_uid TEXT PRIMARY KEY, ts TEXT DEFAULT '')`);
    // Indizes auch auf der Disk-DB – sonst sind Replays dort quälend langsam
    try { diskDb.run(this.INDIZES); } catch(e) {}
    // UNIQUE-Index gegen doppelte Kontrollergebnisse bei gleichzeitiger Auto-Erstellung
    try {
      diskDb.run("DELETE FROM kontrollergebnisse WHERE id NOT IN (SELECT MIN(id) FROM kontrollergebnisse GROUP BY kontrolltermin_id, schueler_id)");
      diskDb.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_ke_termin_schueler ON kontrollergebnisse(kontrolltermin_id, schueler_id)");
    } catch(e) {}
    // ── CHECK-Constraint-Rebuilds (spiegeln migrateDB) ──
    // Ohne diese schlagen Replays auf alten Disk-DBs still fehl (AJ 4, neue Berufe, F/H-Jahrgänge)
    const rebuild = (name, checkSig, createSql, copySql) => {
      try {
        const res = diskDb.exec(`SELECT sql FROM sqlite_master WHERE name='${name}'`);
        const chk = res.length && res[0].values.length ? (res[0].values[0][0] || '') : '';
        if (chk.includes(checkSig)) {
          diskDb.run(`CREATE TABLE ${name}_new AS SELECT * FROM ${name}`);
          diskDb.run(`DROP TABLE ${name}`);
          diskDb.run(createSql);
          diskDb.run(copySql);
          diskDb.run(`DROP TABLE ${name}_new`);
        }
      } catch(e) { console.warn(`DiskDB rebuild ${name}:`, e.message); }
    };
    rebuild('kw_status', 'IN (1,2,3)',
      `CREATE TABLE kw_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER NOT NULL REFERENCES schueler(id),
        ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
        kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
        maengel_codes TEXT DEFAULT '', behobene_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
        geprueft INTEGER DEFAULT 0, bemerkung TEXT DEFAULT '',
        erstellt_bei INTEGER DEFAULT NULL, behoben_bei INTEGER DEFAULT NULL,
        UNIQUE(schueler_id, ausbildungsjahr, kalenderwoche))`,
      `INSERT OR IGNORE INTO kw_status (id,schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes,fehltage,geprueft,bemerkung,erstellt_bei,behoben_bei) SELECT id,schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,COALESCE(behobene_codes,''),fehltage,geprueft,COALESCE(bemerkung,''),erstellt_bei,behoben_bei FROM kw_status_new`);
    rebuild('kw_maengel', 'IN (1,2,3)',
      `CREATE TABLE kw_maengel (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kontrollergebnis_id INTEGER NOT NULL REFERENCES kontrollergebnisse(id),
        ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
        kalenderwoche INTEGER, maengel_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
        UNIQUE(kontrollergebnis_id, ausbildungsjahr, kalenderwoche))`,
      `INSERT OR IGNORE INTO kw_maengel SELECT * FROM kw_maengel_new`);
    rebuild('fachrichtungen', "IN ('Gärtner','Fachwerker')",
      `CREATE TABLE fachrichtungen (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL DEFAULT '', bezeichnung TEXT NOT NULL, typ TEXT DEFAULT 'Gärtner', UNIQUE(code))`,
      `INSERT OR IGNORE INTO fachrichtungen SELECT * FROM fachrichtungen_new`);
    rebuild('abschlussjahrgaenge', "IN ('Sommer','Winter')",
      `CREATE TABLE abschlussjahrgaenge (
        id INTEGER PRIMARY KEY AUTOINCREMENT, bezeichnung TEXT NOT NULL UNIQUE,
        typ TEXT NOT NULL DEFAULT '', jahr INTEGER, pruefungstermin TEXT DEFAULT '', aktiv INTEGER DEFAULT 1)`,
      `INSERT OR IGNORE INTO abschlussjahrgaenge SELECT * FROM abschlussjahrgaenge_new`);
  },

  /**
   * KE-Id-Reconciliation: gleiche Kontrollergebnis-Zeile (kontrolltermin_id +
   * schueler_id), aber unterschiedliche id lokal vs. Disk (Auto-Anlage-Race,
   * INSERT OR IGNORE hat auf der Disk verloren). Die Disk-id ist autoritativ:
   * lokale Zeile + alle FK-Verweise + pendente Op-Parameter übernehmen sie.
   */
  _reconcileKeIds(diskDb) {
    try {
      const disk = [];
      const stmt = diskDb.prepare('SELECT id, kontrolltermin_id, schueler_id FROM kontrollergebnisse');
      while (stmt.step()) disk.push(stmt.getAsObject());
      stmt.free();
      if (!disk.length) return;
      const diskByKey = new Map(disk.map(r => [r.kontrolltermin_id + '_' + r.schueler_id, r.id]));
      const local = this.query('SELECT id, kontrolltermin_id, schueler_id FROM kontrollergebnisse');
      local.forEach(l => {
        const dId = diskByKey.get(l.kontrolltermin_id + '_' + l.schueler_id);
        if (dId == null || dId === l.id) return;
        // FK-Verweise umziehen, dann die Zeile selbst
        ['kw_maengel', 'wiedervorlagen', 'durchsicht_snapshots'].forEach(t => {
          try { this._runSilent(`UPDATE ${t} SET kontrollergebnis_id=? WHERE kontrollergebnis_id=?`, [dId, l.id]); } catch(e) {}
        });
        // Auch die KE-Verweise in kw_status (erstellt_bei / behoben_bei)
        try { this._runSilent('UPDATE kw_status SET erstellt_bei=? WHERE erstellt_bei=?', [dId, l.id]); } catch(e) {}
        try { this._runSilent('UPDATE kw_status SET behoben_bei=? WHERE behoben_bei=?', [dId, l.id]); } catch(e) {}
        try {
          this._runSilent('UPDATE kontrollergebnisse SET id=? WHERE id=?', [dId, l.id]);
        } catch(e) {
          // Ziel-id existiert lokal bereits (Duplikat aus früherem Import) → Duplikat entfernen
          try { this._runSilent('DELETE FROM kontrollergebnisse WHERE id=?', [l.id]); } catch(e2) {}
        }
        // Pendente Ops: kontrollergebnis_id-Parameter positionsgenau umschreiben
        this._dirtyOps.forEach(op => {
          if (!/kontrollergebnis_id/i.test(op.sql)) return;
          const pi = this._paramIndexForColumn(op.sql, 'kontrollergebnis_id');
          if (pi >= 0 && pi < op.params.length && op.params[pi] === l.id) op.params[pi] = dId;
        });
        console.log(`[Sync] KE-Id reconciled: lokal ${l.id} → Disk ${dId} (Termin ${l.kontrolltermin_id}, Azubi ${l.schueler_id})`);
      });
    } catch(e) { console.warn('KE-Reconcile:', e.message); }
  },

  _importFromDisk(diskDb) {
    const myPruefer = (KontrolleHandler?.activePruefer || '').toLowerCase();
    // Build set of schueler_ids with pending dirty ops (don't overwrite these!)
    const dirtySchuelerIds = new Set();
    // kw_status-Zeilen mit pendenten lokalen Ops (Natural Key s_aj_kw) –
    // deren Felder dürfen beim Import nicht überschrieben werden.
    const dirtyKwKeys = new Set();
    const dirtyKwIds = new Set();
    const dirtyKeIds = new Set();
    this._dirtyOps.forEach(op => {
      const m = op.sql.match(/schueler_id[=,]\s*\?/i);
      if (m && op.params) {
        // Find the param index that corresponds to schueler_id
        const sqlBefore = op.sql.substring(0, op.sql.indexOf(m[0]));
        const paramIdx = (sqlBefore.match(/\?/g) || []).length;
        if (op.params[paramIdx]) dirtySchuelerIds.add(op.params[paramIdx]);
      }
      // Häufigste Op-Form ist "UPDATE <tabelle> ... WHERE id=?" – die id ist der
      // letzte Parameter. Der schueler_id-Regex oben greift dort nicht.
      if (/^\s*UPDATE\s+kontrollergebnisse\b/i.test(op.sql) && /WHERE\s+id\s*=\s*\?\s*$/i.test(op.sql)) {
        const id = op.params[op.params.length - 1];
        if (id != null) dirtyKeIds.add(id);
      }
      if (/kw_status/i.test(op.sql)) {
        if (/WHERE\s+id\s*=\s*\?\s*$/i.test(op.sql)) {
          const id = op.params[op.params.length - 1];
          if (id != null) dirtyKwIds.add(id);
        }
        const mCols = op.sql.match(/INSERT\s+(?:OR\s+\w+\s+)?INTO\s+kw_status\s*\(([^)]*)\)/i);
        if (mCols) {
          const cols = mCols[1].split(',').map(c => c.trim().toLowerCase());
          const si = cols.indexOf('schueler_id'), ai = cols.indexOf('ausbildungsjahr'), ki = cols.indexOf('kalenderwoche');
          if (si >= 0 && ai >= 0 && ki >= 0 && op.params.length > Math.max(si, ai, ki)) {
            dirtyKwKeys.add(op.params[si] + '_' + op.params[ai] + '_' + op.params[ki]);
          }
        }
      }
    });
    // ids → natürliche Schlüssel auflösen (lokale DB kennt die Zeilen)
    dirtyKwIds.forEach(id => {
      const r = this.query('SELECT schueler_id,ausbildungsjahr,kalenderwoche FROM kw_status WHERE id=?', [id])[0];
      if (r) dirtyKwKeys.add(r.schueler_id + '_' + r.ausbildungsjahr + '_' + r.kalenderwoche);
    });
    dirtyKeIds.forEach(id => {
      const sid = this.scalar('SELECT schueler_id FROM kontrollergebnisse WHERE id=?', [id]);
      if (sid != null) dirtySchuelerIds.add(sid);
    });

    try {
      // ── 0) KE-Ids angleichen + Tombstones anwenden ──
      this._reconcileKeIds(diskDb);
      // Löschungen anderer Clients übernehmen; eigene Tombstones blockieren Re-Import
      const tsSet = new Set();
      try {
        const localTs = new Set(this.query("SELECT tabelle||'|'||key AS k FROM bhk_tombstones").map(r => r.k));
        this._readTable(diskDb, 'bhk_tombstones').forEach(t => {
          const k = t.tabelle + '|' + t.key;
          if (!localTs.has(k)) {
            this._runSilent('INSERT OR REPLACE INTO bhk_tombstones (tabelle,key,geloescht_am) VALUES (?,?,?)',
              [t.tabelle, t.key, t.geloescht_am || '']);
            const keyCols = this.NATURAL_KEYS[t.tabelle] || ['id'];
            const vals = String(t.key).split('_');
            if (vals.length === keyCols.length) {
              try {
                this._runSilent(`DELETE FROM ${t.tabelle} WHERE ${keyCols.map(c => c + '=?').join(' AND ')}`, vals);
                this._importChangeCount++;
              } catch(e) {}
            }
          }
        });
        this.query("SELECT tabelle||'|'||key AS k FROM bhk_tombstones").forEach(r => tsSet.add(r.k));
      } catch(e) { /* bhk_tombstones evtl. noch nicht vorhanden */ }
      const tomb = (tabelle, ...vals) => tsSet.has(tabelle + '|' + vals.map(v => String(v)).join('_'));

      // ── 1) kontrollergebnisse: COLUMN-LEVEL merge ──
      const diskKE = [];
      const stmtKe = diskDb.prepare('SELECT * FROM kontrollergebnisse');
      while (stmtKe.step()) diskKE.push(stmtKe.getAsObject());
      stmtKe.free();

      const mergeColumns = ['ergebnis','p_1_1_ausbildungsplan','p_1_1_gefuehrt','p_1_1_unterschrift','p_1_4_auszubildende','p_1_5_bescheinigungen','p_1_5_gefuehrt',
        'bescheinigungen_anzahl','f_1_2_vertragliche_regelungen','f_1_6_ausbildungsbetrieb',
        'fehltage_gesamt','fehltage_pauschal','anwesend','bemerkung','heft_form','heft_notiz','durchsicht_nr','geprueft_kws',
        'zulassung_ap','pruefungsausschuss','sachberichte_anzahl','pflanzenberichte_anzahl','geaendert_von','geaendert_am'];

      diskKE.forEach(dke => {
        const local = this.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?',
          [dke.kontrolltermin_id, dke.schueler_id]);

        if (!local.length) {
          if (tomb('kontrollergebnisse', dke.kontrolltermin_id, dke.schueler_id)) return;
          // Row exists on disk but not locally → import fully
          this._runSilent('INSERT OR IGNORE INTO kontrollergebnisse (kontrolltermin_id,schueler_id,ergebnis,p_1_1_ausbildungsplan,p_1_4_auszubildende,p_1_5_bescheinigungen,bescheinigungen_anzahl,f_1_2_vertragliche_regelungen,f_1_6_ausbildungsbetrieb,fehltage_gesamt,anwesend,bemerkung,durchsicht_nr,geprueft_kws,zulassung_ap,pruefungsausschuss,sachberichte_anzahl,erstellt_am,geaendert_am,geaendert_von) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [dke.kontrolltermin_id,dke.schueler_id,dke.ergebnis,dke.p_1_1_ausbildungsplan,dke.p_1_4_auszubildende,dke.p_1_5_bescheinigungen,dke.bescheinigungen_anzahl,dke.f_1_2_vertragliche_regelungen,dke.f_1_6_ausbildungsbetrieb,dke.fehltage_gesamt,dke.anwesend,dke.bemerkung,dke.durchsicht_nr,dke.geprueft_kws,dke.zulassung_ap??0,dke.pruefungsausschuss??0,dke.sachberichte_anzahl??0,dke.erstellt_am||'',dke.geaendert_am||'',dke.geaendert_von||'']);
          this._importChangeCount++;
          return;
        }

        const lke = local[0];
        const diskVon = (dke.geaendert_von || '').toLowerCase();
        const isFromOther = diskVon && diskVon !== myPruefer;

        // Skip if disk version is from us
        if (!isFromOther) return;

        // Skip if we have pending dirty ops for this student (our save will handle it)
        if (dirtySchuelerIds.has(dke.schueler_id)) return;

        // COLUMN-LEVEL MERGE: only update columns where disk differs AND we didn't change
        const localVon = (lke.geaendert_von || '').toLowerCase();
        const weEdited = localVon === myPruefer;
        let updates = [];
        let values = [];
        let hasConflict = false;

        mergeColumns.forEach(col => {
          const diskVal = dke[col] ?? '';
          const localVal = lke[col] ?? '';
          if (String(diskVal) !== String(localVal)) {
            if (weEdited) {
              // We also edited this row – real column-level conflict!
              // For key fields (ergebnis, bemerkung), log conflict
              if (col === 'ergebnis' || col === 'bemerkung') {
                hasConflict = true;
                this._conflicts.push({
                  schueler_id: dke.schueler_id,
                  schueler_name: this.scalar('SELECT nachname FROM schueler WHERE id=?', [dke.schueler_id]) || '?',
                  local_pruefer: lke.geaendert_von || '?',
                  disk_pruefer: dke.geaendert_von || '?',
                  field: col,
                  local_val: localVal,
                  disk_val: diskVal,
                  resolved: (dke.geaendert_am||'') > (lke.geaendert_am||'') ? 'disk_wins' : 'local_wins'
                });
              }
              // Newer timestamp wins for conflicting fields
              if ((dke.geaendert_am||'') > (lke.geaendert_am||'')) {
                updates.push(`${col}=?`);
                values.push(diskVal);
              }
              // else: keep local (we're newer)
            } else {
              // We didn't edit this row → take disk version
              updates.push(`${col}=?`);
              values.push(diskVal);
            }
          }
        });

        if (updates.length) {
          // Also update metadata if we're taking any disk changes
          updates.push('geaendert_am=?', 'geaendert_von=?');
          values.push(dke.geaendert_am||'', dke.geaendert_von||'');
          values.push(dke.kontrolltermin_id, dke.schueler_id);
          this._runSilent(`UPDATE kontrollergebnisse SET ${updates.join(',')} WHERE kontrolltermin_id=? AND schueler_id=?`, values);
          this._importChangeCount++;
        }
      });

      // ── 2) kw_status: merge non-conflicting KW data ──
      const diskKW = [];
      const stmtKw = diskDb.prepare('SELECT * FROM kw_status');
      while (stmtKw.step()) diskKW.push(stmtKw.getAsObject());
      stmtKw.free();

      diskKW.forEach(dkw => {
        const kwKey = dkw.schueler_id + '_' + dkw.ausbildungsjahr + '_' + dkw.kalenderwoche;
        const localDirty = dirtyKwKeys.has(kwKey);
        const local = this.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?',
          [dkw.schueler_id, dkw.ausbildungsjahr, dkw.kalenderwoche]);
        if (!local.length) {
          if (tomb('kw_status', dkw.schueler_id, dkw.ausbildungsjahr, dkw.kalenderwoche)) return;
          // New KW data from disk → import (inkl. bemerkung – fehlte früher)
          this._runSilent('INSERT OR IGNORE INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes,fehltage,geprueft,bemerkung,erstellt_bei,behoben_bei) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [dkw.schueler_id,dkw.ausbildungsjahr,dkw.kalenderwoche,dkw.maengel_codes,dkw.behobene_codes,dkw.fehltage,dkw.geprueft,dkw.bemerkung||'',dkw.erstellt_bei,dkw.behoben_bei]);
          this._importChangeCount++;
        } else {
          const lkw = local[0];
          // If disk has more behobene_codes, merge them (Union, immer sicher)
          if (dkw.behobene_codes && dkw.behobene_codes !== lkw.behobene_codes) {
            const localBehoben = (lkw.behobene_codes || '').split(',').filter(Boolean);
            const diskBehoben = (dkw.behobene_codes || '').split(',').filter(Boolean);
            const merged = [...new Set([...localBehoben, ...diskBehoben])].join(',');
            if (merged !== lkw.behobene_codes) {
              this._runSilent('UPDATE kw_status SET behobene_codes=? WHERE id=?', [merged, lkw.id]);
            }
          }
          if (localDirty) return; // ungespeicherte lokale Eingaben nie überschreiben
          // Zeile lokal NICHT dirty → geänderte Felder des anderen Prüfers übernehmen
          // (früher wurden maengel_codes/fehltage/geprueft/bemerkung NIE importiert →
          // Lost Update beim nächsten eigenen Schreiben auf dieselbe Zeile)
          const fieldUpdates = [];
          const fieldValues = [];
          ['maengel_codes','fehltage','geprueft','bemerkung','erstellt_bei','behoben_bei'].forEach(col => {
            const dv = dkw[col] ?? (col === 'fehltage' || col === 'geprueft' ? 0 : '');
            const lv = lkw[col] ?? (col === 'fehltage' || col === 'geprueft' ? 0 : '');
            if (String(dv) !== String(lv)) { fieldUpdates.push(col + '=?'); fieldValues.push(dkw[col] ?? null); }
          });
          if (fieldUpdates.length) {
            fieldValues.push(lkw.id);
            this._runSilent('UPDATE kw_status SET ' + fieldUpdates.join(',') + ' WHERE id=?', fieldValues);
            this._importChangeCount++;
          }
        }
      });

      // ── 3) kw_maengel: additive sync (import new rows from other users) ──
      try {
        const diskKM = this._readTable(diskDb, 'kw_maengel');
        const localKMKeys = new Set(
          this.query('SELECT kontrollergebnis_id||"_"||ausbildungsjahr||"_"||kalenderwoche as k FROM kw_maengel').map(r => r.k)
        );
        diskKM.forEach(dkm => {
          const key = dkm.kontrollergebnis_id + '_' + dkm.ausbildungsjahr + '_' + dkm.kalenderwoche;
          if (!localKMKeys.has(key)) {
            if (tomb('kw_maengel', dkm.kontrollergebnis_id, dkm.ausbildungsjahr, dkm.kalenderwoche)) return;
            this._runSilent('INSERT OR IGNORE INTO kw_maengel (kontrollergebnis_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage) VALUES (?,?,?,?,?)',
              [dkm.kontrollergebnis_id, dkm.ausbildungsjahr, dkm.kalenderwoche, dkm.maengel_codes||'', dkm.fehltage||0]);
            this._importChangeCount++;
          } else {
            // Update if disk has newer/more data
            const lkm = this.query('SELECT * FROM kw_maengel WHERE kontrollergebnis_id=? AND ausbildungsjahr=? AND kalenderwoche=?',
              [dkm.kontrollergebnis_id, dkm.ausbildungsjahr, dkm.kalenderwoche])[0];
            if (lkm && dkm.maengel_codes && dkm.maengel_codes !== lkm.maengel_codes) {
              // Merge codes: union of both sets
              const localCodes = (lkm.maengel_codes||'').split(',').filter(Boolean);
              const diskCodes = (dkm.maengel_codes||'').split(',').filter(Boolean);
              const merged = [...new Set([...localCodes, ...diskCodes])].join(',');
              if (merged !== lkm.maengel_codes) {
                this._runSilent('UPDATE kw_maengel SET maengel_codes=? WHERE kontrollergebnis_id=? AND ausbildungsjahr=? AND kalenderwoche=?',
                  [merged, dkm.kontrollergebnis_id, dkm.ausbildungsjahr, dkm.kalenderwoche]);
                this._importChangeCount++;
              }
            }
          }
        });
      } catch(e) { /* kw_maengel table may not exist */ }

      // ── 4) kontrolltermine: import new + update status/pruefer ──
      try {
      const diskKT = this._readTable(diskDb, 'kontrolltermine');
      const localKTIds = new Set(this.query('SELECT id FROM kontrolltermine').map(r => r.id));
      diskKT.forEach(dkt => {
        if (!localKTIds.has(dkt.id)) {
          if (tomb('kontrolltermine', dkt.id)) return;
          this._runSilent('INSERT INTO kontrolltermine (id,betrieb_id,klasse_id,jahrgang_id,geplant_datum,durchgefuehrt_datum,pruefer,status,typ,bemerkung) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [dkt.id,dkt.betrieb_id??null,dkt.klasse_id??null,dkt.jahrgang_id??null,dkt.geplant_datum,dkt.durchgefuehrt_datum||'',dkt.pruefer||'',dkt.status||'geplant',dkt.typ||'schulkontrolle',dkt.bemerkung||'']);
          this._importChangeCount++;
        } else {
          // Update status + pruefer if disk is newer
          const lkt = this.query('SELECT * FROM kontrolltermine WHERE id=?', [dkt.id])[0];
          if (lkt && dkt.status !== lkt.status) {
            this._runSilent('UPDATE kontrolltermine SET status=?,pruefer=?,bemerkung=? WHERE id=?',
              [dkt.status, dkt.pruefer||lkt.pruefer, dkt.bemerkung||lkt.bemerkung, dkt.id]);
            this._importChangeCount++;
          }
        }
      });
      } catch(e) { console.warn('Sync kontrolltermine:', e.message); }

      // ── 5) kontrolltermin_klassen: additive sync ──
      try {
      const diskTKK = this._readTable(diskDb, 'kontrolltermin_klassen');
      const localTKK = new Set(this.query('SELECT kontrolltermin_id||"_"||klasse_id as k FROM kontrolltermin_klassen').map(r => r.k));
      diskTKK.forEach(d => {
        const key = d.kontrolltermin_id + '_' + d.klasse_id;
        if (!localTKK.has(key)) {
          if (tomb('kontrolltermin_klassen', d.kontrolltermin_id, d.klasse_id)) return;
          this._runSilent('INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id,klasse_id) VALUES (?,?)',
            [d.kontrolltermin_id, d.klasse_id]);
          this._importChangeCount++;
        }
      });
      } catch(e) { console.warn('Sync kontrolltermin_klassen:', e.message); }

      // ── 6) kontrolltermin_schueler: additive sync ──
      try {
        const diskTKS = this._readTable(diskDb, 'kontrolltermin_schueler');
        const localTKS = new Set(this.query('SELECT kontrolltermin_id||"_"||schueler_id as k FROM kontrolltermin_schueler').map(r => r.k));
        diskTKS.forEach(d => {
          const key = d.kontrolltermin_id + '_' + d.schueler_id;
          if (!localTKS.has(key)) {
            if (tomb('kontrolltermin_schueler', d.kontrolltermin_id, d.schueler_id)) return;
            this._runSilent('INSERT OR IGNORE INTO kontrolltermin_schueler (kontrolltermin_id,schueler_id) VALUES (?,?)',
              [d.kontrolltermin_id, d.schueler_id]);
            this._importChangeCount++;
          }
        });
      } catch(e) {} // table may not exist in older DBs

      // ── 7) wiedervorlagen: import new + update status ──
      try {
      const diskWV = this._readTable(diskDb, 'wiedervorlagen');
      const localWVIds = new Set(this.query('SELECT id FROM wiedervorlagen').map(r => r.id));
      diskWV.forEach(d => {
        if (!localWVIds.has(d.id)) {
          if (tomb('wiedervorlagen', d.id)) return;
          this._runSilent('INSERT INTO wiedervorlagen (id,kontrollergebnis_id,schueler_id,art,frist_datum,erinnerung_datum,status,erledigt_datum,erledigt_bemerkung,erstellt_am) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [d.id,d.kontrollergebnis_id,d.schueler_id,d.art||'',d.frist_datum,d.erinnerung_datum||'',d.status||'offen',d.erledigt_datum||'',d.erledigt_bemerkung||'',d.erstellt_am||'']);
          this._importChangeCount++;
        } else {
          const lw = this.query('SELECT status,frist_datum,erledigt_datum,erledigt_bemerkung FROM wiedervorlagen WHERE id=?', [d.id])[0];
          if (lw && (d.status !== lw.status || d.frist_datum !== lw.frist_datum
              || (d.erledigt_datum||'') !== (lw.erledigt_datum||'') || (d.erledigt_bemerkung||'') !== (lw.erledigt_bemerkung||''))) {
            this._runSilent('UPDATE wiedervorlagen SET status=?,frist_datum=?,erledigt_datum=?,erledigt_bemerkung=? WHERE id=?',
              [d.status, d.frist_datum, d.erledigt_datum||'', d.erledigt_bemerkung||'', d.id]);
            this._importChangeCount++;
          }
        }
      });
      } catch(e) { console.warn('Sync wiedervorlagen:', e.message); }

      // ── 8) wiedervorlage_notizen: additive ──
      try {
      const diskWN = this._readTable(diskDb, 'wiedervorlage_notizen');
      const localWNIds = new Set(this.query('SELECT id FROM wiedervorlage_notizen').map(r => r.id));
      diskWN.forEach(d => {
        if (!localWNIds.has(d.id)) {
          if (tomb('wiedervorlage_notizen', d.id)) return;
          this._runSilent('INSERT INTO wiedervorlage_notizen (id,wiedervorlage_id,notiz,erstellt_am,erstellt_von) VALUES (?,?,?,?,?)',
            [d.id,d.wiedervorlage_id,d.notiz||'',d.erstellt_am||'',d.erstellt_von||'']);
          this._importChangeCount++;
        }
      });
      } catch(e) { console.warn('Sync wv_notizen:', e.message); }

      // ── 9) durchsicht_snapshots: additive ──
      try {
      const diskDS = this._readTable(diskDb, 'durchsicht_snapshots');
      const localDSIds = new Set(this.query('SELECT id FROM durchsicht_snapshots').map(r => r.id));
      diskDS.forEach(d => {
        if (!localDSIds.has(d.id)) {
          if (tomb('durchsicht_snapshots', d.id)) return;
          this._runSilent('INSERT INTO durchsicht_snapshots (id,kontrollergebnis_id,schueler_id,snapshot_datum,kw_daten_json,geprueft_kws_json,pflichtteile_json,ergebnis,bemerkung,pruefer,erstellt_am) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [d.id,d.kontrollergebnis_id??null,d.schueler_id,d.snapshot_datum||'',d.kw_daten_json||'{}',d.geprueft_kws_json||'{}',d.pflichtteile_json||'{}',d.ergebnis||'',d.bemerkung||'',d.pruefer||'',d.erstellt_am||'']);
          this._importChangeCount++;
        }
      });
      } catch(e) { console.warn('Sync snapshots:', e.message); }

      // ── 10) schueler: import new students ──
      try {
      const diskS = this._readTable(diskDb, 'schueler');
      const localSIds = new Set(this.query('SELECT id FROM schueler').map(r => r.id));
      // Spaltenliste dynamisch (Schnittmenge Disk-Zeile / lokales Schema):
      // eine feste 16-Spalten-Liste hat ~20 Felder (Beruf, Dauer, ZP/AP-Termine,
      // Bruttolohn, Status …) verworfen – Folge-Saves löschten sie dauerhaft.
      const schuelerCols = this.query('PRAGMA table_info(schueler)').map(c => c.name);
      diskS.forEach(d => {
        if (!localSIds.has(d.id)) {
          if (tomb('schueler', d.id)) return;
          const cols = schuelerCols.filter(c => c in d);
          this._runSilent(`INSERT OR IGNORE INTO schueler (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
            cols.map(c => d[c] ?? null));
          this._importChangeCount++;
        }
      });
      } catch(e) { console.warn('Sync schueler:', e.message); }

      // ── 11) Show conflicts if any ──
      if (this._conflicts.length > 0) {
        this._showConflicts();
      }

    } catch(e) {
      console.warn('Import-from-disk error:', e);
      this.toast('Sync-Fehler beim Laden. Daten ggf. nicht aktuell.', 'warning');
    }
  },

  /**
   * Show conflict notifications to the user
   */
  // Helper: read all rows from a diskDb table
  _readTable(diskDb, table) {
    const rows = [];
    try {
      const stmt = diskDb.prepare(`SELECT * FROM ${table}`);
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
    } catch(e) { /* table may not exist */ }
    return rows;
  },

  /**
   * Show conflict notifications to the user
   */
  _showConflicts() {
    const conflicts = this._conflicts;
    if (!conflicts.length) return;

    // Group by student
    const byStudent = {};
    conflicts.forEach(c => {
      if (!byStudent[c.schueler_id]) byStudent[c.schueler_id] = c;
    });
    const entries = Object.values(byStudent);

    if (entries.length === 1) {
      const c = entries[0];
      this.toast(`⚠︎ Sync-Konflikt: ${c.disk_pruefer} hat ${c.schueler_name} ebenfalls bearbeitet. Neuerer Stand übernommen.`, 'warning');
    } else {
      this.toast(`⚠︎ ${entries.length} Sync-Konflikte erkannt. Neuerer Stand wurde jeweils übernommen.`, 'warning');
    }

    // Log details
    console.warn('Sync-Konflikte:', conflicts);
    // Clear after showing
    this._conflicts = [];
  },

  // ── Multi-Klassen helpers (with cache) ──
  _tkCache: {}, // terminId → {klassen: [...], ids: [...], schuelerCount: N}
  _tkCacheTime: 0,
  _tkCacheTTL: 3000, // 3s TTL

  // Bulk-preload all termin→klassen mappings (1 query instead of N)
  preloadTerminKlassen(terminIds) {
    if (!terminIds || !terminIds.length) return;
    const now = Date.now();
    // Skip if cache is fresh
    if (now - this._tkCacheTime < this._tkCacheTTL && terminIds.every(id => this._tkCache[id])) return;
    
    this._tkCache = {};
    // 1) Load all junction entries
    const allJunctions = this.query('SELECT kontrolltermin_id, klasse_id FROM kontrolltermin_klassen');
    const junctionMap = {}; // terminId → [klasseId, ...]
    allJunctions.forEach(j => {
      if (!junctionMap[j.kontrolltermin_id]) junctionMap[j.kontrolltermin_id] = [];
      junctionMap[j.kontrolltermin_id].push(j.klasse_id);
    });
    // Legacy fallback for termine without junction entries
    const allTermine = this.query('SELECT id, klasse_id FROM kontrolltermine WHERE klasse_id IS NOT NULL');
    allTermine.forEach(t => {
      if (!junctionMap[t.id]) junctionMap[t.id] = [t.klasse_id];
    });

    // 2) Load all klassen with joins (single query)
    const allKlassen = this.query(`SELECT k.*, bs.name as schule, bs.ort as schule_ort,
      CASE WHEN f.typ='Fachwerker' THEN 'FW: ' ELSE '' END || COALESCE(f.bezeichnung,'') as fachrichtung,
      j.bezeichnung as jg_bez
      FROM klassen k 
      JOIN berufsschulen bs ON k.berufsschule_id=bs.id
      LEFT JOIN fachrichtungen f ON k.fachrichtung_id=f.id
      LEFT JOIN abschlussjahrgaenge j ON k.jahrgang_id=j.id`);
    const klassenById = {};
    allKlassen.forEach(k => { klassenById[k.id] = k; });

    // 3) Load schüler counts per klasse (single query)
    const counts = this.query('SELECT klasse_id, COUNT(*) as cnt FROM schueler WHERE aktiv=1 AND klasse_id IS NOT NULL GROUP BY klasse_id');
    const countMap = {};
    counts.forEach(c => { countMap[c.klasse_id] = c.cnt; });

    // 4) Build cache. Die Azubi-Zahl wird NICHT mehr aus den Klassen summiert
    // (Kampagnen-Termine mit Einzel-Zuordnung zeigten überall „0"), sondern
    // beim ersten Zugriff über getTerminSchueler berechnet und gemerkt.
    terminIds.forEach(tid => {
      const klassenIds = junctionMap[tid] || [];
      const klassen = klassenIds.map(kid => klassenById[kid]).filter(Boolean);
      this._tkCache[tid] = { klassen, ids: klassenIds, schuelerCount: null };
    });
    this._tkCacheTime = now;
  },

  // Invalidate cache (call after termin/klassen changes)
  invalidateTerminCache() {
    this._tkCache = {};
    this._tkCacheTime = 0;
  },

  // Get all klasse_ids for a Termin (cached)
  getTerminKlassenIds(terminId) {
    if (this._tkCache[terminId]) return this._tkCache[terminId].ids;
    const ids = this.query('SELECT klasse_id FROM kontrolltermin_klassen WHERE kontrolltermin_id=?', [terminId]).map(r => r.klasse_id);
    if (ids.length) return ids;
    const legacy = this.scalar('SELECT klasse_id FROM kontrolltermine WHERE id=? AND klasse_id IS NOT NULL', [terminId]);
    return legacy ? [legacy] : [];
  },

  // Get all Azubi for a Termin (from all linked Klassen)
  getTerminSchueler(terminId, opts) {
    const klassenIds = this.getTerminKlassenIds(terminId);
    // Students from linked classes – nur AKTIVE (konsistent mit der Zählung im
    // Termin-Dialog und dem Aufräumen in saveTermin; bereits kontrollierte,
    // inzwischen inaktive Azubis kommen über den KE-Zweig unten wieder herein)
    let schueler = [];
    if (klassenIds.length) {
      const placeholders = klassenIds.map(() => '?').join(',');
      schueler = this.query(`SELECT * FROM schueler WHERE klasse_id IN (${placeholders}) AND aktiv=1`, klassenIds);
    }
    // Students directly linked (Einsendungen / manuell hinzugefügt)
    const direkt = this.query(`SELECT s.* FROM schueler s JOIN kontrolltermin_schueler kts ON kts.schueler_id=s.id WHERE kts.kontrolltermin_id=?`, [terminId]);
    // Azubi mit vorhandenem Kontrollergebnis IMMER einbeziehen: sie wurden
    // real kontrolliert (z.B. am Kontrolltag ad hoc hinzugefügte LFK-Gäste
    // oder inzwischen inaktive Azubis) – ohne diesen Zweig fehlten genau
    // ihre Bögen in sämtlichen Termin-Exporten.
    const mitKE = this.query(`SELECT DISTINCT s.* FROM schueler s JOIN kontrollergebnisse ke ON ke.schueler_id=s.id WHERE ke.kontrolltermin_id=?`, [terminId]);
    // Merge without duplicates
    const ids = new Set(schueler.map(s => s.id));
    const direktIds = new Set(direkt.map(s => s.id));
    direkt.forEach(s => { if (!ids.has(s.id)) { schueler.push(s); ids.add(s.id); } });
    mitKE.forEach(s => { if (!ids.has(s.id)) { schueler.push(s); ids.add(s.id); } });
    // Wiederholer legen kein Heft mehr vor: aus geplanten Terminen fallen sie
    // heraus, solange noch nichts zu ihnen erfasst ist. Wer einzeln zugeordnet
    // wurde, bleibt; durchgeführte Termine ändern sich nie.
    if (!opts || !opts.mitWiederholern) {
      const weg = this._terminWiederholerWeg(terminId, schueler, direktIds);
      if (weg.size) schueler = schueler.filter(s => !weg.has(s.id));
    }
    return schueler.sort((a,b) => (a.nachname||'').localeCompare(b.nachname||''));
  },

  // ── Wiederholer: Berichtsheft nicht mehr nötig ──
  // Vorgabe der Sachbearbeitung (Dez. 2026): Wer einmal zur Abschlussprüfung
  // zugelassen war, sie nicht besteht und länger in Ausbildung ist, legt sein
  // Heft nicht mehr vor. heftStand liefert je Azubi { frei, art, grund }:
  //   'hand'       von Hand festgelegt (schueler.heft_pflicht)
  //   'pruefung'   Prüfungserfolg „nicht bestanden“ (IBYKUS) → frei
  //   'zulassung'  Zulassung gesetzt und Prüfungszeitraum vorbei → frei
  //   'vermutet'   Vertrag deutlich länger als die reguläre Dauer, keine
  //                Teilzeit/Unterbrechung erfasst → NICHT frei, nur Rückfrage:
  //                es kann auch jemand sein, der noch nie zugelassen wurde
  //   ''           legt vor wie alle
  // datum: Stichtag (Termindatum); die Vermutung gilt immer zum heutigen Tag.
  HEFT_ZULASSUNG_MONATE: 10,
  HEFT_UEBER_MONATE: 3,
  _isoPlusMonate(iso, monate) {
    const d = this._parseDate(iso);
    if (!d) return '';
    const tag = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + monate);
    d.setDate(Math.min(tag, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  heftStand(liste, datum) {
    const out = new Map();
    if (!liste.length) return out;
    const heute = this._heuteIso(), ref = datum || heute;
    const ids = liste.map(s => parseInt(s.id)).filter(Boolean);
    // Bei wenigen Azubis nur deren Zeilen lesen, sonst je eine Abfrage für alle
    const nur = (spalte) => ids.length <= 300 ? ` AND ${spalte} IN (${ids.join(',') || '0'})` : '';
    const zul = new Map(this.query(`SELECT ke.schueler_id AS sid, MAX(kt.geplant_datum) AS d FROM kontrollergebnisse ke
      JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id WHERE ke.zulassung_ap=1${nur('ke.schueler_id')} GROUP BY ke.schueler_id`).map(r => [r.sid, r.d]));
    let teilzeit = new Set();
    try { teilzeit = new Set(this.query(`SELECT DISTINCT schueler_id AS sid FROM ausbildungsphasen WHERE (typ='unterbrechung' OR COALESCE(teilzeit_prozent,100)<100)${nur('schueler_id')}`).map(r => r.sid)); } catch(e) {}
    liste.forEach(s => {
      const soll = s.ausbildungsbeginn ? this._isoPlusMonate(s.ausbildungsbeginn, Math.max(6, (parseInt(s.regulaer_dauer_monate) || 36) - (parseInt(s.verkuerzung_monate) || 0))) : '';
      const erfolge = [s.pruefungserfolg, s.pruefungserfolg_wdh1, s.pruefungserfolg_wdh2];
      const ueber = !!soll && ref >= soll;
      const zulAm = zul.get(s.id) || '';
      let art = '', grund = '';
      if (erfolge.includes('bestanden')) { /* fertig – der Status regelt das */ }
      else if (erfolge.includes('nicht_bestanden')) { art = 'pruefung'; grund = 'Prüfungserfolg „nicht bestanden“ – war bereits zugelassen'; }
      else if ((zulAm && (ueber || ref >= this._isoPlusMonate(zulAm, this.HEFT_ZULASSUNG_MONATE))) || (ueber && (s.ap_zugelassen || s.status === 'ap_zugelassen'))) {
        art = 'zulassung'; grund = zulAm ? `Berichtsheft bei der Durchsicht am ${formatDate(zulAm)} zugelassen, seither länger in Ausbildung` : 'Zur Abschlussprüfung zugelassen, seither länger in Ausbildung';
      } else if (s.aktiv && soll && s.ausbildungsende && s.ausbildungsende >= this._isoPlusMonate(soll, this.HEFT_UEBER_MONATE)
        && s.ausbildungsende >= heute && heute >= this._isoPlusMonate(soll, -1) && !teilzeit.has(s.id)) {
        art = 'vermutet'; grund = `Vertrag bis ${formatDate(s.ausbildungsende)}, regulär bis ${formatDate(soll)}`;
      }
      const hand = String(s.heft_pflicht || '');
      if (hand === 'frei') { out.set(s.id, { frei: true, art: 'hand', grund: grund && art !== 'vermutet' ? grund : 'von Hand festgelegt' }); return; }
      // „legt weiter vor“ gilt für den Anlass, zu dem es festgelegt wurde: Fällt
      // die Person später durch die Prüfung, ist das ein neuer Anlass
      if (hand.startsWith('pflicht') && (!art || hand === 'pflicht:' + art)) { out.set(s.id, { frei: false, art: 'hand', grund: 'von Hand festgelegt: legt weiter vor' }); return; }
      out.set(s.id, { frei: art === 'pruefung' || art === 'zulassung', art, grund });
    });
    return out;
  },
  heftStandVon(s, datum) { return this.heftStand([s], datum).get(s.id); },
  // wert: 'frei' | 'pflicht' | '' (automatisch). Schreibt nur Geändertes.
  heftPflichtSetzen(ids, wert) {
    let n = 0;
    (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean).forEach(id => {
      const s = this.query('SELECT * FROM schueler WHERE id=?', [id])[0];
      if (!s) return;
      const neu = wert === 'frei' ? 'frei' : wert === 'pflicht' ? 'pflicht:' + this.heftStandVon({ ...s, heft_pflicht: '' }).art : '';
      if (String(s.heft_pflicht || '') === neu) return;
      this.run('UPDATE schueler SET heft_pflicht=? WHERE id=?', [neu, id]);
      this.logChange(id, 'heft_pflicht', s.heft_pflicht || '', neu, 'stammdaten_bearbeitet');
      n++;
    });
    this._heftSqlCache = null;
    this.invalidateTerminCache();
    return n;
  },
  // SQL-Bedingung für Listen (Alias s): art 'frei' | 'vermutet' | 'pflicht'
  _heftIdsSql(art) {
    const now = Date.now();
    if (!this._heftSqlCache || now - this._heftSqlCache.t > 10000) {
      const m = { frei: [], vermutet: [] };
      try {
        const alle = this.query('SELECT * FROM schueler WHERE aktiv=1');
        this.heftStand(alle).forEach((st, id) => { if (st.frei) m.frei.push(id); else if (st.art === 'vermutet') m.vermutet.push(id); });
      } catch(e) {}
      this._heftSqlCache = { t: now, m };
    }
    const m = this._heftSqlCache.m;
    if (art === 'pflicht') return m.frei.length ? `s.id NOT IN (${m.frei.join(',')})` : '1=1';
    const l = m[art] || [];
    return l.length ? `s.id IN (${l.join(',')})` : '0';
  },
  // Welche Azubis eines GEPLANTEN Termins als Wiederholer herausfallen: nicht
  // einzeln zugeordnet und noch ohne jede Eingabe in diesem Termin
  _terminWiederholerWeg(terminId, schueler, direktIds) {
    const weg = new Set();
    const t = this.query('SELECT status, geplant_datum FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!t || t.status !== 'geplant' || !schueler.length) return weg;
    const kand = schueler.filter(s => !direktIds.has(s.id));
    this.heftStand(kand, t.geplant_datum).forEach((st, id) => { if (st.frei) weg.add(id); });
    if (!weg.size) return weg;
    this.query(`SELECT schueler_id FROM kontrollergebnisse ke WHERE ke.kontrolltermin_id=? AND (COALESCE(ke.ergebnis,'')!='' OR ke.anwesend=0
        OR COALESCE(ke.bemerkung,'')!='' OR COALESCE(ke.heft_form,'')!='' OR COALESCE(ke.heft_notiz,'')!=''
        OR EXISTS (SELECT 1 FROM wiedervorlagen w WHERE w.kontrollergebnis_id=ke.id)
        OR EXISTS (SELECT 1 FROM kw_maengel m WHERE m.kontrollergebnis_id=ke.id)
        OR EXISTS (SELECT 1 FROM durchsicht_snapshots d WHERE d.kontrollergebnis_id=ke.id))`, [terminId]).forEach(r => weg.delete(r.schueler_id));
    return weg;
  },
  // Für Anzeigen: { weg: nicht mehr aufgeführt, drin: trotzdem im Termin (einzeln zugeordnet, ohne Eingaben) }
  terminWiederholer(terminId) {
    const t = this.query('SELECT status, geplant_datum FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!t || t.status !== 'geplant') return { weg: [], drin: [] };
    const alle = this.getTerminSchueler(terminId, { mitWiederholern: true });
    const ohneEingabe = this._terminWiederholerWeg(terminId, alle, new Set());
    const direkt = new Set(this.query('SELECT schueler_id FROM kontrolltermin_schueler WHERE kontrolltermin_id=?', [terminId]).map(r => r.schueler_id));
    const w = alle.filter(s => ohneEingabe.has(s.id));
    return { weg: w.filter(s => !direkt.has(s.id)), drin: w.filter(s => direkt.has(s.id)) };
  },

  // Offene Wiedervorlagen zum Berichtsheft von Azubis, die keins mehr vorlegen
  // (nicht das Beratungsgespräch § 76): [{ id, schueler_id, …, grund }]
  wiederholerWv() {
    const wvs = this.query(`SELECT w.*, s.nachname, s.vorname, s.ausbildungsstaette FROM wiedervorlagen w JOIN schueler s ON s.id=w.schueler_id
      WHERE w.status IN ('offen','ueberfaellig') AND COALESCE(w.art,'')!='beratung_betrieb' ORDER BY s.nachname, s.vorname, w.frist_datum`);
    if (!wvs.length) return [];
    const stand = this.heftStand(this.query("SELECT * FROM schueler WHERE id IN (SELECT schueler_id FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig'))"));
    return wvs.filter(w => (stand.get(w.schueler_id) || {}).frei).map(w => ({ ...w, grund: stand.get(w.schueler_id).grund }));
  },
  // Geplante Termine, in denen Wiederholer noch einzeln zugeordnet sind:
  // [{ terminId, datum, ort, schueler: [{ id, nachname, vorname, grund }] }]
  wiederholerTermine() {
    return this.query(`SELECT id, geplant_datum FROM kontrolltermine kt WHERE status='geplant' AND COALESCE(archiviert_am,'')=''
        AND EXISTS (SELECT 1 FROM kontrolltermin_schueler ks WHERE ks.kontrolltermin_id=kt.id) ORDER BY geplant_datum`).map(t => {
      const drin = this.terminWiederholer(t.id).drin;
      if (!drin.length) return null;
      const st = this.heftStand(drin, t.geplant_datum), ort = this.getTerminSchule(t.id);
      return { terminId: t.id, datum: t.geplant_datum, ort: ort ? ort.name : '', schueler: drin.map(s => ({ ...s, grund: st.get(s.id).grund })) };
    }).filter(Boolean);
  },

  // Azubi eines fremden Zuständigkeitsbereichs? Wird bei uns mitkontrolliert,
  // Nachbereitung (Betriebs-Anschreiben, Nachhol-Wiedervorlagen) läuft aber
  // über die Übergabe an das zuständige Amt.
  istFremdesAmt(s) {
    const a = String(s?.zustaendiges_amt || '').trim();
    return !!a && a !== this.EIGENES_AMT;
  },

  // ── E-Mail-Entwurf als .eml (Outlook klassisch öffnet „X-Unsent: 1“ als
  //    unversendeten Entwurf mit Empfänger, Betreff, Text und Anhängen) ──
  // Kein mailto-Längenlimit, Anhänge möglich. Text und Anhänge base64
  // (Umlaute sicher), Betreff als kodiertes Wort, CRLF-Zeilenenden.
  _b64(bytes) {
    const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      out += T[(n >> 18) & 63] + T[(n >> 12) & 63] + (i + 1 < bytes.length ? T[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? T[n & 63] : '=');
    }
    return out;
  },
  _b64Zeilen(bytes) { return (this._b64(bytes).match(/.{1,76}/g) || []).join('\r\n'); },
  _b64Text(text) { return this._b64(new TextEncoder().encode(String(text || ''))); },
  _mimeWort(text) { return /^[\x20-\x7e]*$/.test(text || '') ? (text || '') : `=?UTF-8?B?${this._b64Text(text)}?=`; },
  // ── E-Mail-Empfänger eines Betriebs ──
  // Ein Betrieb hat oft mehrere Adressen: Büro und Ausbilder getrennt, mehrere
  // Ausbilder. Empfänger sind die Adresse(n) im Feld „E-Mail“ des Betriebs
  // (mehrere mit ; , oder Leerzeichen getrennt) und alle Ansprechpartner mit
  // dem Haken „erhält E-Mails“. ALLE Versandwege fragen hier.
  emailListe(text) {
    const out = [], gesehen = new Set();
    (Array.isArray(text) ? text : String(text || '').split(/[;,\s]+/)).forEach(x => {
      const a = String(x || '').trim().replace(/^<|>$/g, '');
      if (!a.includes('@')) return;
      const k = a.toLowerCase();
      if (!gesehen.has(k)) { gesehen.add(k); out.push(a); }
    });
    return out;
  },
  // [{ email, name, funktion, haupt }] – haupt = aus dem Feld E-Mail des Betriebs.
  // hauptFeld: Inhalt von betriebe.email, wenn der Aufrufer ihn schon gelesen hat
  betriebEmpfaenger(betriebId, hauptFeld) {
    const out = [], gesehen = new Set();
    const dazu = (email, name, funktion, haupt) => this.emailListe(email).forEach(a => {
      const k = a.toLowerCase();
      if (gesehen.has(k)) return;
      gesehen.add(k); out.push({ email: a, name: name || '', funktion: funktion || '', haupt: !!haupt });
    });
    let haupt = hauptFeld;
    if (haupt === undefined && betriebId) haupt = (this.query('SELECT email FROM betriebe WHERE id=?', [betriebId])[0] || {}).email;
    dazu(haupt, '', '', true);
    if (betriebId) {
      let ap = [];
      try { ap = this.query("SELECT * FROM ausbilder WHERE betrieb_id=? AND COALESCE(empfaenger,0)=1 AND COALESCE(email,'') != '' ORDER BY nachname, vorname, id", [betriebId]); } catch(e) {}
      ap.forEach(a => dazu(a.email, [a.vorname, a.nachname].filter(Boolean).join(' '), a.funktion, false));
    }
    return out;
  },
  betriebEmails(betriebId, hauptFeld) { return this.betriebEmpfaenger(betriebId, hauptFeld).map(e => e.email); },
  // Für das Feld „An“: Adressen mit „; “ getrennt (leer = keine Adresse)
  betriebEmailText(betriebId, hauptFeld) { return this.betriebEmails(betriebId, hauptFeld).join('; '); },
  // SQL-Bedingung „Betrieb b hat mindestens eine Empfänger-Adresse“ (Alias des Betriebs)
  betriebHatEmailSql(alias) {
    const b = alias || 'b';
    return `(COALESCE(${b}.email,'') != '' OR EXISTS (SELECT 1 FROM ausbilder apx WHERE apx.betrieb_id=${b}.id AND COALESCE(apx.empfaenger,0)=1 AND COALESCE(apx.email,'') != ''))`;
  },
  // replyTo: Antwortadresse; ohne Angabe das Funktionspostfach (antwortKopf),
  // false = keine Reply-To-Zeile. html: zusätzlich eine HTML-Fassung (Tabellen) –
  // dann trägt der Entwurf beide Fassungen (multipart/alternative), Outlook zeigt
  // die HTML-Fassung, die Textfassung bleibt für Programme ohne HTML
  emlErzeugen({ to, cc, bcc, subject, body, html, anhaenge, replyTo, inline }) {
    // Steht eine gestaltete Signatur im Text und der Aufrufer liefert keine
    // HTML-Fassung, entsteht sie hier – sonst gingen Verweise und Logo verloren
    if (!html && typeof Workflows !== 'undefined' && Workflows._mailHtml) {
      try { const sg = this.signaturIn(body); if (sg && this.signaturGestaltet(sg.roh)) html = Workflows._mailHtml(subject, body, '', []); } catch(e) {}
    }
    // Eingebettete Bilder (Content-ID): das Logo der Signatur
    const bilder = (inline || []).filter(b => b && b.bytes && b.cid);
    if (html && String(html).includes('cid:' + this.SIGNATUR_LOGO_CID) && !bilder.some(b => b.cid === this.SIGNATUR_LOGO_CID)) {
      const l = this.signaturLogo();
      if (l) bilder.push({ cid: this.SIGNATUR_LOGO_CID, name: l.name, bytes: l.bytes, typ: l.typ });
    }
    // Empfängerlisten gefaltet (eine Adresse je Zeile) – lange Bcc-Listen bleiben unter 78 Zeichen je Zeile
    const liste = (v) => (Array.isArray(v) ? v : String(v || '').split(/[;,]/)).map(x => String(x).trim()).filter(Boolean).join(',\r\n ');
    const antwort = replyTo === false ? '' : (replyTo || this.antwortKopf());
    const grenze = '----=_bhk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    const kopf = [
      'X-Unsent: 1',
      'MIME-Version: 1.0',
      'Date: ' + new Date().toUTCString().replace(/GMT$/, '+0000'),
      'To: ' + liste(to),
      ...(cc && liste(cc) ? ['Cc: ' + liste(cc)] : []),
      ...(bcc && liste(bcc) ? ['Bcc: ' + liste(bcc)] : []),
      // lange Kopfzeile gefaltet (Zeilen ≤ 78 Zeichen): Name und Adresse getrennt
      ...(antwort ? ['Reply-To: ' + antwort.replace(/ </, '\r\n <')] : []),
      'Subject: ' + this._mimeWort(subject || ''),
    ];
    const nurText = ['Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', this._b64Zeilen(new TextEncoder().encode(String(body || '')))];
    // Mit HTML: Text- und HTML-Fassung als Alternativen (zuerst Text, dann HTML – die letzte gilt als bevorzugt)
    const alt = '----=_bhk_alt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    const textTeil = html ? [`Content-Type: multipart/alternative; boundary="${alt}"`, '', '--' + alt, ...nurText, '', '--' + alt,
      'Content-Type: text/html; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', this._b64Zeilen(new TextEncoder().encode(String(html))), '', '--' + alt + '--'] : nurText;
    // Mit eingebetteten Bildern: Outlooks Aufbau multipart/related um die beiden
    // Fassungen – nur so steht das Bild im Text statt in der Anhangsleiste
    const rel = '----=_bhk_rel_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    const koerper = html && bilder.length ? [`Content-Type: multipart/related; type="multipart/alternative"; boundary="${rel}"`, '', '--' + rel, ...textTeil,
      ...bilder.flatMap(b => ['', '--' + rel, `Content-Type: ${b.typ || 'image/png'}; name="${b.name || 'bild.png'}"`, 'Content-Transfer-Encoding: base64', `Content-ID: <${b.cid}>`, `Content-Disposition: inline; filename="${b.name || 'bild.png'}"`, '', this._b64Zeilen(b.bytes)]),
      '', '--' + rel + '--'] : textTeil;
    const teile = (anhaenge || []).filter(a => a && a.bytes && a.name);
    if (!teile.length) return kopf.concat(koerper).join('\r\n') + '\r\n';
    const zeilen = kopf.concat([`Content-Type: multipart/mixed; boundary="${grenze}"`, '', 'This is a multi-part message in MIME format.', '', '--' + grenze], koerper);
    teile.forEach(a => {
      // Endung bleibt (PDF, Word); ohne Endung gilt PDF
      const endung = (a.name.match(/\.(pdf|docx|xlsx|txt)$/i) || [null, 'pdf'])[1].toLowerCase();
      const name = this.emlAnhangName(a.name);
      const typ = a.typ || this.EML_TYPEN[endung] || 'application/octet-stream';
      zeilen.push('', '--' + grenze, `Content-Type: ${typ}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', this._b64Zeilen(a.bytes));
    });
    zeilen.push('', '--' + grenze + '--', '');
    return zeilen.join('\r\n');
  },
  // Dateiname eines Anhangs, wie er im Entwurf steht (ä → ae, keine Sonderzeichen) –
  // Anlagenlisten im Text nennen denselben Namen
  emlAnhangName(name) {
    const endung = (String(name || '').match(/\.(pdf|docx|xlsx|txt)$/i) || [null, 'pdf'])[1].toLowerCase();
    return this.safeFilename(String(name || '').replace(/\.(pdf|docx|xlsx|txt)$/i, ''), endung);
  },
  EML_TYPEN: { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain' },
  // Datei zum Herunterladen anbieten (Bytes oder Text)
  downloadBlob(daten, name, mime) {
    const blob = daten instanceof Blob ? daten : new Blob([daten], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch(e) {} }, 10000);
  },
  // ── Namenssuche: tolerant gegen Groß/Klein, Umlaute und ß ──
  // SQLite vergleicht bei LIKE nur ASCII ohne Groß/Klein: „ärmel“ fand „Ärmel“
  // nicht, „weiss“ nicht „Weiß“ (Feldfall: Azubi Weiß ließ sich keinem Termin
  // hinzufügen). Zwei Normalformen wie in der globalen Suche: ä→ae und ä→a.
  suchNorm(s) {
    return String(s ?? '').normalize('NFC').toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s ]+/g, ' ').trim();
  },
  suchNorm2(s) {
    return String(s ?? '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s ]+/g, ' ').trim();
  },
  // Heuhaufen aus mehreren Feldern (beide Normalformen)
  suchText(...teile) {
    const t = teile.filter(x => x != null && x !== '').join(' ');
    return this.suchNorm(t) + ' \u0001 ' + this.suchNorm2(t);
  },
  suchWoerter(q) {
    return String(q ?? '').split(/[,;\s ]+/).map(t => t.trim()).filter(Boolean).map(t => [this.suchNorm(t), this.suchNorm2(t)]);
  },
  // Jedes Wort der Eingabe muss vorkommen (Reihenfolge egal)
  suchPasst(heu, woerter) {
    return woerter.every(([a, b]) => heu.includes(a) || heu.includes(b));
  },
  // Azubis nach einer Eingabe filtern und ordnen: Nachname beginnt mit dem
  // ersten Wort → Nachname enthält es → Vorname → übrige Felder (Betrieb, Klasse …).
  // felder(s) liefert die weiteren Suchfelder. Kein Abschneiden vor dem Filtern.
  azubiSuche(liste, q, felder) {
    const w = this.suchWoerter(q);
    if (!w.length) return [];
    const rang = (s) => {
      const nn = this.suchText(s.nachname), vn = this.suchText(s.vorname);
      const [a, b] = w[0];
      if (nn.startsWith(a) || this.suchNorm2(s.nachname).startsWith(b)) return 0;
      if (nn.includes(a) || nn.includes(b)) return 1;
      if (vn.includes(a) || vn.includes(b)) return 2;
      return 3;
    };
    return (liste || []).filter(s => this.suchPasst(this.suchText(s.nachname, s.vorname, ...(felder ? felder(s) : [])), w))
      .map((s, i) => ({ s, r: rang(s), i })).sort((x, y) => x.r - y.r || x.i - y.i).map(x => x.s);
  },
  // Schreibweisen eines Suchworts für SQL-LIKE (das nur ASCII ohne Groß/Klein
  // vergleicht): Groß/Klein der Umlaute, ß ↔ ss, ä ↔ ae …
  suchVarianten(token) {
    const t = String(token ?? '').normalize('NFC');
    if (!t) return [];
    const basis = new Set([t]);
    const dazu = (x) => { if (x) basis.add(x); };
    const tausch = [[/ß/g, 'ss'], [/ss/gi, 'ß'], [/ä/gi, 'ae'], [/ö/gi, 'oe'], [/ü/gi, 'ue'], [/ae/gi, 'ä'], [/oe/gi, 'ö'], [/ue/gi, 'ü']];
    tausch.forEach(([re, neu]) => { if (re.test(t)) dazu(t.replace(re, neu)); });
    const alle = new Set();
    basis.forEach(x => {
      // ẞ (großes ß) nie erzeugen: toUpperCase macht aus ß „SS“, das deckt die ss-Schreibweise ab
      [x, x.toLowerCase(), x.toUpperCase(), x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()].forEach(v => alle.add(v));
    });
    // LIKE ist für ASCII ohnehin unabhängig von Groß/Klein: gleiche Schreibweisen zusammenfassen
    const gesehen = new Set(), out = [];
    alle.forEach(v => { const k = v.replace(/[A-Z]/g, c => c.toLowerCase()); if (!gesehen.has(k)) { gesehen.add(k); out.push(v); } });
    return out.slice(0, 8);
  },

  // Einheitlicher Dateiname: Umlaute transliteriert, Sonderzeichen → _,
  // Teile mit _ verbunden (z.B. safeFilename(['Uebergabe','Amt 94','BS Freiburg','2026-09-15'],'xlsx'))
  safeFilename(teile, ext) {
    const tr = (s) => String(s ?? '').replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/Ä/g,'Ae').replace(/Ö/g,'Oe').replace(/Ü/g,'Ue').replace(/ß/g,'ss')
      .replace(/[^\x00-\x7f]/g, c => /[łŁđĐıİ]/.test(c) ? this.PDF_ZEICHEN[c] : c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
      .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
    const name = (Array.isArray(teile) ? teile : [teile]).map(tr).filter(Boolean).join('_');
    return ext ? `${name}.${ext.replace(/^\./, '')}` : name;
  },

  // Eigenes Amt (RP Freiburg): Azubis mit anderem zustaendiges_amt werden an
  // unseren Schulen MIT kontrolliert; ihre Ergebnisse gehen danach an den
  // zuständigen Ausbildungsberater des anderen Bezirks.
  EIGENES_AMT: '93',

  // Schule, AN DER der Termin stattfindet: explizites Feld (berufsschule_id,
  // z.B. LFK-Standort) mit Fallback auf die Stammschule der ersten Klasse.
  // Ein frei eingetragener Ort (Büro des RP, Betrieb, Zwischenprüfung …)
  // gewinnt und kommt als Schein-Schule { frei: true, name } zurück, damit
  // alle Anzeigen, Texte und Exporte ihn wie eine Schule nennen.
  getTerminSchule(terminId) {
    const t = this.query('SELECT berufsschule_id, ort FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (t && String(t.ort || '').trim()) return { id: null, name: String(t.ort).trim(), ort: '', frei: true };
    if (t && t.berufsschule_id) {
      const bs = this.query('SELECT * FROM berufsschulen WHERE id=?', [t.berufsschule_id])[0];
      if (bs) return bs;
    }
    const klassen = this.getTerminKlassen(terminId);
    if (klassen.length) return this.query('SELECT * FROM berufsschulen WHERE id=?', [klassen[0].berufsschule_id])[0] || null;
    return null;
  },

  // Get Klassen info for a Termin (cached)
  getTerminKlassen(terminId) {
    if (this._tkCache[terminId]) return this._tkCache[terminId].klassen;
    const klassenIds = this.getTerminKlassenIds(terminId);
    if (!klassenIds.length) return [];
    const placeholders = klassenIds.map(() => '?').join(',');
    return this.query(`SELECT k.*, bs.name as schule, bs.ort as schule_ort,
      CASE WHEN f.typ='Fachwerker' THEN 'FW: ' ELSE '' END || COALESCE(f.bezeichnung,'') as fachrichtung,
      j.bezeichnung as jg_bez
      FROM klassen k 
      JOIN berufsschulen bs ON k.berufsschule_id=bs.id
      LEFT JOIN fachrichtungen f ON k.fachrichtung_id=f.id
      LEFT JOIN abschlussjahrgaenge j ON k.jahrgang_id=j.id
      WHERE k.id IN (${placeholders})
      ORDER BY bs.name, k.klassenbezeichnung`, klassenIds);
  },

  // Get cached Azubi count for a Termin
  getTerminSchuelerCount(terminId) {
    const c = this._tkCache[terminId];
    if (c && c.schuelerCount != null) return c.schuelerCount;
    const n = this.getTerminSchueler(terminId).length;
    if (c) c.schuelerCount = n;
    return n;
  },

  // Format Klassen names for display
  formatTerminKlassen(terminId) {
    const klassen = this.getTerminKlassen(terminId);
    return klassen.map(k => k.klassenbezeichnung).join(' + ') || '–';
  },

  // Aussagekräftiges Label für einen Kontrolltermin (z.B. für Dropdowns)
  formatTerminLabel(t) {
    const klassen = this.getTerminKlassen(t.id);
    const ortBs = this.getTerminSchule(t.id);
    const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
    const frAj = this.formatTerminFrAj(t.id);
    const count = this.getTerminSchuelerCount(t.id);
    const isEins = t.typ === 'einsendung';
    const kw = 'KW' + this._isoKW(new Date(t.geplant_datum + 'T00:00:00'));
    const datum = (t.geplant_datum || '').replace(/(\d{4})-(\d{2})-(\d{2})/, '$3.$2.$1');
    const parts = [`${kw} ${datum}`];
    if (isEins) {
      parts.push('✉︎ Einsendung');
    } else if (schule) {
      parts.push(schule);
    }
    if (frAj && frAj !== '–') parts.push(frAj);
    parts.push(`${count} Sch.`);
    if (t.pruefer) parts.push(t.pruefer);
    const label = parts.join(' – ') + ` (${t.status || 'geplant'})`;
    return t.bemerkung ? `${label} — ${t.bemerkung}` : label;
  },

  generateTerminTitel(terminId) {
    const t = this.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!t) return '';
    const klassen = this.getTerminKlassen(terminId);
    const isEins = t.typ === 'einsendung';
    const frAj = this.formatTerminFrAj(terminId);
    if (isEins) {
      const schueler = this.query(`SELECT s.nachname, s.vorname FROM kontrolltermin_schueler kts JOIN schueler s ON kts.schueler_id=s.id WHERE kts.kontrolltermin_id=?`, [terminId]);
      if (schueler.length <= 3) return 'Einsendung ' + schueler.map(s => `${s.nachname}`).join(', ');
      return `Einsendung ${schueler.length} Azubis` + (frAj && frAj !== '–' ? ` ${frAj}` : '');
    }
    const schule = klassen.length ? klassen[0].schule : '';
    const parts = [];
    if (frAj && frAj !== '–') parts.push(frAj);
    if (schule) parts.push(schule);
    return parts.join(' ') || 'Durchsicht';
  },

  // Format FR + AJ for display (e.g. "GaLaBau 2. AJ, Zierpfl. 2. AJ")
  formatTerminFrAj(terminId, refDate) {
    return this.terminGruppen(terminId, refDate).map(g => `${g.fr} ${g.aj != null ? g.aj + '. AJ' : 'AJ ?'}`).join(', ') || '–';
  },
  // Gruppen (Fachrichtung + Ausbildungsjahr ZUM TERMINDATUM) eines Termins:
  // aus den verknüpften Klassen und zusätzlich aus allen Azubis, die keiner
  // dieser Klassen angehören (Einzel-Zuordnung, LFK-Gäste, Kampagnen-Termine
  // ohne Klassen – die zeigten vorher „–" bzw. „– – –" im Betreff).
  // Liefert [{fr, aj, jgBez, count}], sortiert nach Fachrichtung und AJ.
  terminGruppen(terminId, refDate) {
    const datum = refDate || this.query('SELECT geplant_datum FROM kontrolltermine WHERE id=?', [terminId])[0]?.geplant_datum || this._heuteIso();
    const klassen = this.getTerminKlassen(terminId);
    const schueler = this.getTerminSchueler(terminId);
    const groups = {};
    klassen.forEach(k => {
      const aj = this.getAJFromJahrgang(k.jahrgang_id, datum);
      const fr = k.fachrichtung || 'Gartenbau';
      const key = `${fr}|${aj}`;
      if (!groups[key]) groups[key] = { fr, aj, jgBez: k.jg_bez || '', count: 0 };
    });
    const frCache = {}, jgCache = {};
    schueler.forEach(s => {
      const k = klassen.find(x => x.id === s.klasse_id);
      if (k) {
        const key = `${k.fachrichtung || 'Gartenbau'}|${this.getAJFromJahrgang(k.jahrgang_id, datum)}`;
        if (groups[key]) { groups[key].count++; return; }
      }
      if (s.fachrichtung_id && frCache[s.fachrichtung_id] === undefined) frCache[s.fachrichtung_id] = this.query('SELECT bezeichnung FROM fachrichtungen WHERE id=?', [s.fachrichtung_id])[0]?.bezeichnung || '';
      const fr = (s.fachrichtung_id && frCache[s.fachrichtung_id]) || 'Gartenbau';
      let aj = null;
      // Lehrjahr (Klassenstufe), nicht Raster-Nummer – für März-Beginner verschieden
      try { aj = s.ausbildungsbeginn ? this.getLehrjahr(s.id, datum) : null; } catch(e) {}
      if (aj == null) aj = this.getAJFromJahrgang(s.jahrgang_id, datum);
      if (s.jahrgang_id && jgCache[s.jahrgang_id] === undefined) jgCache[s.jahrgang_id] = this.query('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [s.jahrgang_id])[0]?.bezeichnung || '';
      const key = `${fr}|${aj}`;
      if (!groups[key]) groups[key] = { fr, aj, jgBez: (s.jahrgang_id && jgCache[s.jahrgang_id]) || '', count: 0 };
      groups[key].count++;
    });
    return Object.values(groups).sort((a, b) => a.fr.localeCompare(b.fr) || (a.aj || 0) - (b.aj || 0));
  },

  // ── Verkürzer-Erkennung: < 30 Monate Ausbildungszeit ──
  isVerkuerzer(beginn, ende, schuelerId) {
    if (schuelerId) {
      const s = this.query('SELECT verkuerzung_monate, regulaer_dauer_monate FROM schueler WHERE id=?', [schuelerId])[0];
      if (s && s.verkuerzung_monate > 0) return true;
    }
    if (!beginn || !ende) return false;
    const d1 = this._parseDate(beginn), d2 = this._parseDate(ende);
    if (!d1 || !d2) return false;
    const months = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
    return months < 30;
  },

  // ── Parse date from various formats (DD.MM.YYYY, YYYY-MM-DD, etc.) ──
  _parseDate(t) {
    if (!t) return null;
    if (t instanceof Date) return isNaN(t) ? null : t;
    const s = String(t).trim();
    // DD.MM.YYYY (IBYKUS-Format)
    let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (m) return new Date(+m[3], m[2]-1, +m[1]);
    // YYYY-MM-DD (ISO)
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return new Date(+m[1], m[2]-1, +m[3]);
    // Fallback
    const d = new Date(s);
    return isNaN(d) ? null : d;
  },

  // ── Dynamische AJ-Liste aus tatsächlich überspannten Schuljahren ──
  // Zählt Schuljahre (Sep–Aug) die zwischen AV-Beginn und AV-Ende liegen.
  // Ein Verkürzer der im März startet spannt 3 Schuljahre → braucht 3 KW-Grids.
  getSchuelerAJs(schuelerId) {
    // regulaer_dauer_monate/verkuerzung_monate MÜSSEN mitselektiert werden –
    // sie werden unten für das Phasen-Ende gebraucht (fehlten früher → immer
    // 36 Monate/0 Verkürzung, Verkürzer bekamen ein Raster zu viel).
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende, regulaer_dauer_monate, verkuerzung_monate FROM schueler WHERE id=?', [schuelerId])[0];
    if (!s?.ausbildungsbeginn) return [1, 2, 3];
    const d1 = this._parseDate(s.ausbildungsbeginn);
    if (!d1) return [1, 2, 3];

    // Effektives Ende: Phasen → berechnetes Vertragsende, sonst DB-Feld
    let d2 = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    if (typeof Phasen !== 'undefined') {
      try {
        const phasen = Phasen.getPhasen(schuelerId);
        if (phasen.length) {
          const phasenMit = Phasen.phasenMitEnden(phasen, s.regulaer_dauer_monate || 36, s.verkuerzung_monate || 0);
          const berechnetesEnde = Phasen.vertragsendeAusPhasen(phasenMit);
          // Das berechnete Phasen-Ende ist der Tag NACH dem Vertrag (Beginn + n
          // Monate, z.B. 1.9.); das Vertragsende ist der Tag davor (31.8.) –
          // sonst zählte ein Vertrag bis 31.8. ein Schuljahr zu viel
          if (berechnetesEnde) { d2 = new Date(berechnetesEnde); d2.setDate(d2.getDate() - 1); }
        }
      } catch(e) {}
    }
    if (!d2) return [1, 2, 3];

    // Anzahl der Ausbildungsjahre aus der VERTRAGSDAUER, nicht aus überspannten
    // Kalender-Schuljahren: Eine feste Schuljahresgrenze kann 1.8.- und
    // 1.9.-Verträge nicht gleichzeitig richtig zählen (Sep-Grenze → jeder
    // August-Beginner bekam ein Raster zu viel, Aug-Grenze → jeder
    // September-Beginner). Die Dauer ist von der Grenze unabhängig.
    const endeExkl = new Date(d2); endeExkl.setDate(endeExkl.getDate() + 1);
    let monate = (endeExkl.getFullYear() - d1.getFullYear()) * 12 + (endeExkl.getMonth() - d1.getMonth());
    if (endeExkl.getDate() < d1.getDate()) monate -= 1;
    // Erstes Ausbildungsjahr aus der Vertragsdauer: 36 Monate → 1, 24 → 2
    // (Verkürzer steigen im 2. Lehrjahr ein), 12 → 3; Verlängerer ab 1.
    const jahreVertrag = Math.max(1, Math.ceil(monate / 12));
    const erstesAJ = Math.max(1, Math.min(3, 4 - jahreVertrag));
    // ANZAHL der Raster = überspannte Schuljahre (Sep–Aug, August zählt zum
    // kommenden Schuljahr, s. _schuljahrBeginn): Die Raster sind Schuljahre,
    // nicht Vertragsjahre. Aus der Dauer gezählt fehlte einem Vertrag ab 1.3.
    // (oder 1.7.) das letzte Schuljahr – die Wochen des letzten Vertragsjahres
    // hatten kein Raster. Für Verträge ab 1.8./1.9. ändert sich nichts.
    const anzahlSJ = Math.max(1, Math.min(5, this._schuljahrAm(d2) - this._schuljahrBeginn(d1) + 1));
    return Array.from({ length: anzahlSJ }, (_, i) => erstesAJ + i);
  },
  // Schuljahr-Zuordnung der Raster (Sep–Aug): Beginnt ein Vertrag im August,
  // zählt er zum KOMMENDEN Schuljahr – die Augustwochen KW 31–35 liegen am Ende
  // des Rasters (getAJKWBounds: „ganzes Raster aktiv“). Ein beliebiges Datum
  // (Stichtag, heute, Vertragsende) gehört im August noch zum ablaufenden Schuljahr.
  _schuljahrBeginn(d) { return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; },
  _schuljahrAm(d) { return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; },
  // Raster (Ausbildungsjahr) zu einem Datum: Schuljahr des Datums relativ zum
  // ersten Raster. Vorher „Monate seit Beginn / 12 + 1“ – für Verkürzer mit
  // Raster [2,3] ergab das im zweiten Jahr weiter AJ 2 (Stichtag „geprüft bis
  // KW“ landete im falschen Raster), und für Verträge ab 1.8. passte es nicht
  // zu den Schuljahres-Beschriftungen.
  _ajZumDatum(beginn, ref, ajs) {
    const d = this._parseDate(beginn);
    if (!d || !ref) return null;
    const idx = this._schuljahrAm(ref) - this._schuljahrBeginn(d);
    return Math.min(Math.max(ajs[0], ajs[0] + idx), Math.max(...ajs));
  },
  // ── Lehrjahr (Klassenstufe der Berufsschule) ≠ Raster-Nummer ──
  // Ein Raster ist ein Schuljahr. Wer nicht im August/September beginnt,
  // hat ein angebrochenes Schuljahr mehr als Lehrjahre: Ein Vertrag ab 1.3.2025
  // (bis 29.2.2028) überspannt 2024/25, 25/26, 26/27, 27/28 – vier Raster,
  // aber drei Lehrjahre. Das Lehrjahr hängt an der Abschlussprüfung: Das
  // Schuljahr, in dem der Vertrag endet (Winterprüfung im Nov–Feb, Sommer-
  // prüfung im Jun–Jul; Ende Sep/Okt = Restzeit nach der Sommerprüfung,
  // deshalb Anker = Vertragsende − 2 Monate), ist das letzte Lehrjahr, davor
  // wird zurückgezählt. Ein angebrochenes Schuljahr VOR dem ersten Lehrjahr
  // heißt „Vorlauf“ (0), eines NACH dem letzten „Restzeit“. Vorher hieß das
  // erste Raster immer „1. Lehrjahr“ – ein März-Beginner stand so im zweiten
  // Schuljahr auf „3. Lehrjahr“ und bekam ein „4. Lehrjahr“.
  _lehrjahrInfo(schuelerId) {
    const ajs = this.getSchuelerAJs(schuelerId) || [1, 2, 3];
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende, regulaer_dauer_monate, verkuerzung_monate FROM schueler WHERE id=?', [schuelerId])[0];
    const erstesAJ = ajs[0];
    const info = { ajs, erstesAJ, letztesLJ: Math.max(3, ajs[ajs.length - 1]), rasterAnker: ajs[ajs.length - 1] };
    if (!s || !s.ausbildungsbeginn) return info;
    const d1 = this._parseDate(s.ausbildungsbeginn);
    let d2 = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    if (typeof Phasen !== 'undefined') {
      try {
        const phasen = Phasen.getPhasen(schuelerId);
        if (phasen.length) {
          const ende = Phasen.vertragsendeAusPhasen(Phasen.phasenMitEnden(phasen, s.regulaer_dauer_monate || 36, s.verkuerzung_monate || 0));
          if (ende) { d2 = new Date(ende); d2.setDate(d2.getDate() - 1); }
        }
      } catch(e) {}
    }
    if (!d1 || !d2) return info;
    const endeExkl = new Date(d2); endeExkl.setDate(endeExkl.getDate() + 1);
    let monate = (endeExkl.getFullYear() - d1.getFullYear()) * 12 + (endeExkl.getMonth() - d1.getMonth());
    if (endeExkl.getDate() < d1.getDate()) monate -= 1;
    const jahreVertrag = Math.max(1, Math.ceil(monate / 12));
    info.letztesLJ = Math.max(3, jahreVertrag);           // Verlängerer: 4
    const anker = new Date(d2); anker.setMonth(anker.getMonth() - 2);
    info.rasterAnker = erstesAJ + (this._schuljahrAm(anker) - this._schuljahrBeginn(d1));
    return info;
  },
  // Lehrjahr eines Rasters: 0 = Vorlauf, > letztesLJ = Restzeit
  lehrjahrVonRaster(schuelerId, aj, info) {
    const i = info || this._lehrjahrInfo(schuelerId);
    const lj = i.letztesLJ - (i.rasterAnker - aj);
    return lj < i.erstesAJ ? 0 : lj;
  },
  lehrjahrLabel(schuelerId, aj, info) {
    const i = info || this._lehrjahrInfo(schuelerId);
    const lj = this.lehrjahrVonRaster(schuelerId, aj, i);
    if (lj === 0) return `Vorlauf (vor dem ${i.erstesAJ}. Lehrjahr)`;
    if (lj > i.letztesLJ) return `Restzeit nach dem ${i.letztesLJ}. Lehrjahr`;
    return `${lj}. Lehrjahr`;
  },
  // Lehrjahr zu einem Datum (Listen, Filter, Planung): Vorlauf zählt zum ersten,
  // Restzeit zum letzten Lehrjahr
  getLehrjahr(schuelerId, datum) {
    const s = this.query('SELECT ausbildungsbeginn FROM schueler WHERE id=?', [schuelerId])[0];
    if (!s || !s.ausbildungsbeginn) return null;
    const i = this._lehrjahrInfo(schuelerId);
    const ref = datum ? (datum instanceof Date ? datum : this._parseDate(datum)) : new Date();
    const aj = this._ajZumDatum(s.ausbildungsbeginn, ref, i.ajs);
    if (aj == null) return null;
    const lj = this.lehrjahrVonRaster(schuelerId, aj, i);
    return Math.min(i.letztesLJ, Math.max(i.erstesAJ, lj));
  },

  // ── Status-Modell für Azubis (Audit 7 Paket B) ──
  // EINE Funktion für Dialog, Sammelaktion, Jahrgang abschließen und Import.
  // aktiv folgt dem Status: aktiv/ap_zugelassen/verlaengert = in Ausbildung.
  // Endstatus setzt Datum + Grund, schließt auf Wunsch offene Wiedervorlagen
  // und schreibt alles ins Änderungs-Logbuch. Rückkehr zu "aktiv" räumt auf.
  STATUS_LABELS: { aktiv: 'Aktiv', ap_zugelassen: 'AP zugelassen', verlaengert: 'Verlängert', ap_bestanden: 'AP bestanden', abgebrochen: 'Ausbildung beendet / Vertrag gelöst' },
  STATUS_AKTIV: new Set(['aktiv', 'ap_zugelassen', 'verlaengert']),
  setSchuelerStatus(id, status, opts = {}) {
    const s = this.query('SELECT * FROM schueler WHERE id=?', [id])[0];
    if (!s) return false;
    if (!this.STATUS_LABELS[status]) status = 'abgebrochen';
    const aktiv = this.STATUS_AKTIV.has(status) ? 1 : 0;
    const heute = todayStr();
    let datum = '', grund = '';
    if (!aktiv) {
      datum = opts.datum || s.inaktiv_datum || (status === 'ap_bestanden' && s.ausbildungsende ? s.ausbildungsende : heute);
      grund = opts.grund != null ? opts.grund : (s.inaktiv_grund || (status === 'ap_bestanden' ? 'AP bestanden' : ''));
    }
    const apBestanden = status === 'ap_bestanden' ? 1 : (s.ap_bestanden || 0);
    this.run('UPDATE schueler SET status=?, aktiv=?, ap_bestanden=?, inaktiv_datum=?, inaktiv_grund=? WHERE id=?',
      [status, aktiv, apBestanden, datum, grund, id]);
    if (s.status !== status) this.logChange(id, 'status', s.status, status, opts.aktion || 'status_gesetzt');
    if (s.aktiv !== aktiv) this.logChange(id, 'aktiv', s.aktiv, aktiv, opts.aktion || 'status_gesetzt');
    let wvGeschlossen = 0;
    if (!aktiv && opts.wvSchliessen !== false) {
      wvGeschlossen = this.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig')", [id]) || 0;
      if (wvGeschlossen) this.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung=?, geaendert_am=datetime('now','localtime') WHERE schueler_id=? AND status IN ('offen','ueberfaellig')",
        [heute, 'Ausbildung beendet: ' + (grund || this.STATUS_LABELS[status]), id]);
    }
    return { aktiv, wvGeschlossen };
  },

  // ── Fehltage EINHEITLICH (Audit 7 A1) ──
  // KW-genaue Summe (kumulativ über alle Durchsichten) + pauschal nacherfasster
  // Anteil der letzten Durchsicht (steht bewusst in keiner Kalenderwoche).
  // Übersicht, Druckliste, Auto-Zulassung, Stammdaten-Dialog und Azubi-
  // Dashboard rechneten bisher jeweils anders – ein per Nacherfassung mit
  // 40 pauschalen Fehltagen erfasster Azubi stand in der Übersicht mit 0 %.
  getFehltageGesamt(schuelerId) {
    const kw = this.scalar('SELECT COALESCE(SUM(fehltage),0) FROM kw_status WHERE schueler_id=?', [schuelerId]) || 0;
    const ke = this.query(`SELECT ke.id, COALESCE(ke.fehltage_pauschal,0) AS pauschal FROM kontrollergebnisse ke
      JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id WHERE ke.schueler_id=?
      ORDER BY kt.geplant_datum DESC, ke.id DESC LIMIT 1`, [schuelerId])[0];
    const pauschal = ke ? (ke.pauschal || 0) : 0;
    return { kw, pauschal, gesamt: kw + pauschal, keId: ke ? ke.id : null };
  },
  // Fehltage-Stand EINES Kontrollergebnisses, live aus den Wochen: alle
  // kw_status-Fehltage des Azubis + Pauschale dieses Ergebnisses. Die Spalte
  // kontrollergebnisse.fehltage_gesamt ist nur ein Zwischenspeicher, den der
  // H-Schreibweg nachführt – sie veraltete (Feldfall: Jahre 8/23/54, „Gesamt:
  // 0 Tage“, PDF „Fehltage gesamt: 0 (0,0 %)“ bei 10,8 % in der Warnzeile),
  // wenn ein später angelegtes Ergebnis den alten Stand kopierte oder die
  // Wochen auf einem anderen Rechner kamen. Anzeige und Bogen rechnen deshalb
  // hier, nicht aus der Spalte.
  fehltageGesamtKE(ke) {
    if (!ke) return { kw: 0, pauschal: 0, gesamt: 0 };
    const kw = this.scalar('SELECT COALESCE(SUM(fehltage),0) FROM kw_status WHERE schueler_id=?', [ke.schueler_id]) || 0;
    const pauschal = parseInt(ke.fehltage_pauschal) || 0;
    return { kw, pauschal, gesamt: kw + pauschal };
  },
  // Zwischenspeicher heilen: weicht fehltage_gesamt vom Live-Stand ab, wird er
  // nachgezogen (UPDATE … WHERE id=? – im Protokoll auf den natürlichen Schlüssel
  // umgeschrieben), damit Übersichten, Excel und Wiedervorlagen dieselbe Zahl
  // zeigen. Liefert den Live-Stand.
  fehltageGesamtNachziehen(ke) {
    const f = this.fehltageGesamtKE(ke);
    if (ke && ke.id != null && (parseInt(ke.fehltage_gesamt) || 0) !== f.gesamt) {
      try {
        this.run(`UPDATE kontrollergebnisse SET fehltage_gesamt=?, geaendert_am=datetime('now','localtime') WHERE id=?`, [f.gesamt, ke.id]);
        ke.fehltage_gesamt = f.gesamt;
      } catch(e) {}
    }
    return f.gesamt;
  },
  // Lehrjahr-Filter (Audit 7 A2): dynamisch aus dem Ausbildungsverlauf statt
  // aus dem statischen klassen.lehrjahr, das ab dem zweiten Schuljahr
  // zwangsläufig veraltet. 30 s gecacht (ein Aufruf je Filterauswertung).
  _lehrjahrIdsSql(lj) {
    const now = Date.now();
    if (!this._ljCache || now - this._ljCache.t > 30000) {
      const map = {};
      try {
        this.query('SELECT id, ausbildungsbeginn FROM schueler WHERE aktiv=1').forEach(s => {
          const lj = this.getLehrjahr(s.id);
          if (lj) (map[lj] = map[lj] || []).push(s.id);
        });
      } catch(e) {}
      this._ljCache = { t: now, map };
    }
    const ids = this._ljCache.map[lj] || [];
    return ids.length ? `s.id IN (${ids.join(',')})` : '0';
  },

  // ── Aktuelles Ausbildungsjahr berechnen (phasen-aware wenn verfügbar) ──
  getCurrentAJ(beginn, schuelerId) {
    if (!beginn) return null;
    const ajs = schuelerId ? (this.getSchuelerAJs(schuelerId) || [1, 2, 3]) : [1, 2, 3];
    // Kalenderbasiert wie das Raster selbst (Schuljahr Sep–Aug); Teilzeit und
    // Unterbrechungen verschieben nur das Vertragsende (getSchuelerAJs), nicht
    // die Kalenderwoche, in der der Prüfer gerade steht
    return this._ajZumDatum(beginn, new Date(), ajs);
  },

  // Ausbildungsjahr, in dem sich der Azubi an einem STICHTAG befindet (nicht
  // heute): Monate seit Ausbildungsbeginn / 12, gedeckelt auf die Zahl der
  // tatsächlichen Ausbildungsjahre (Verkürzer/Verlängerer).
  getAJAtDate(beginn, datum, schuelerId) {
    const ref = datum instanceof Date ? datum : this._parseDate(datum);
    if (!ref) return null;
    const ajs = schuelerId ? (this.getSchuelerAJs(schuelerId) || [1, 2, 3]) : [1, 2, 3];
    return this._ajZumDatum(beginn, ref, ajs);
  },

  // Zu welchem Ausbildungsjahr gehört eine Kalenderwoche, die bei einer
  // Durchsicht am Stichtag "bis KW x geprüft" gemeldet wird? Liegt die KW in
  // der Schuljahres-Reihenfolge (36…52, 1…35) NICHT hinter der KW des
  // Stichtags, ist es das Ausbildungsjahr des Stichtags – sonst das davor
  // (z.B. Nacherfassung im September für "geprüft bis KW 30").
  // Rückgabe: { aj, kw } oder null.
  ajKwFuerStichtag(schuelerId, datum, kw) {
    kw = parseInt(kw);
    if (!kw || kw < 1 || kw > 53) return null;
    // KW 53 rechnet in der Reihenfolge wie die KW 52; hat das Raster des Azubis
    // in diesem Jahr ein Feld für die KW 53, bleibt sie am Ende die 53
    if (kw === 53) {
      const r = this.ajKwFuerStichtag(schuelerId, datum, 52);
      if (!r) return null;
      let hat = false;
      try { hat = this.rasterInfo(schuelerId).map.has(r.aj + '_53'); } catch(e) {}
      return hat ? { aj: r.aj, kw: 53 } : r;
    }
    const s = this.query('SELECT ausbildungsbeginn FROM schueler WHERE id=?', [schuelerId])[0];
    const ref = datum instanceof Date ? datum : this._parseDate(datum);
    if (!s || !ref) return null;
    const ajs = this.getSchuelerAJs(schuelerId) || [1, 2, 3];
    const order = [36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35];
    // Schuljahr des Stichtags aus der ISO-WOCHE (Raster KW 36 … 35), nicht aus
    // dem Monat: An der Grenze August/September passten beide nicht zusammen –
    // am 1.–5.9.2027 (KW 35) galt schon das neue Schuljahr, „bis KW 30“ traf die
    // Wochen des übernächsten Sommers und markierte ein ganzes Jahr als geprüft.
    const wRef = this._isoWoche(ref);
    const syRef = wRef.kw >= 36 ? wRef.jahr : wRef.jahr - 1;
    const dBeginn = this._parseDate(s.ausbildungsbeginn);
    let aj = dBeginn ? Math.min(Math.max(ajs[0], ajs[0] + syRef - this._schuljahrBeginn(dBeginn)), Math.max(...ajs)) : ajs[0];
    // KW 53 liegt nicht in `order`: indexOf(-1) machte JEDE Woche zur „späteren“
    // und schob das Ausbildungsjahr um eins zurück (Stichtag 28.12.–03.01.)
    const kwStichtag = Math.min(52, this._isoKW(ref));
    // Wochen VOR dem ersten Schuljahres-Raster (Beginn 1.8.: KW 31–35 des
    // Startjahres) liegen im Raster davor – ohne Deckelung rechnen und nur
    // übernehmen, wenn das Raster des Azubis diese Woche wirklich hat
    try {
      const d1 = this._parseDate(s.ausbildungsbeginn);
      if (d1) {
        let roh = ajs[0] + (syRef - this._schuljahrBeginn(d1));
        if (order.indexOf(kw) > order.indexOf(kwStichtag)) roh -= 1;
        if (roh < ajs[0] && this.rasterInfo(schuelerId).map.has(roh + '_' + kw)) return { aj: roh, kw };
      }
    } catch(e) {}
    if (order.indexOf(kw) > order.indexOf(kwStichtag)) aj = aj - 1;
    if (aj < ajs[0]) aj = ajs[0];
    if (aj > ajs[ajs.length - 1]) aj = ajs[ajs.length - 1];
    return { aj, kw };
  },

  // ── Arbeitstage berechnen (individuell aus aktiven KWs pro Azubi) ──
  // Aktive Wochen aus rasterInfo (mit der KW 53 in Jahren, die sie haben) × 5 Werktage − Feiertage (BW)
  // ── Feiertage (Baden-Württemberg) ──
  // BwFeiertage rechnet die gesetzlichen Feiertage; zusätzliche arbeitsfreie
  // Tage stehen in der Einstellung `feiertage_zusatz` (Einstellungen → Regeln).
  // Die Einstellung wird je geöffneter Datenbank einmal gelesen.
  _feiertageBereit() {
    if (this._ftDb === this.db && this._ftDb) return;
    this._ftDb = this.db;
    let text = '';
    try { text = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='feiertage_zusatz'") || ''; } catch(e) {}
    BwFeiertage.zusatzSetzen(text);
  },
  feiertageZusatzRoh() { try { return this.scalar("SELECT wert FROM einstellungen WHERE schluessel='feiertage_zusatz'") || ''; } catch(e) { return ''; } },
  // Speichert die Liste; Rückgabe { anzahl, fehler: [unlesbare Zeilen] }
  feiertageZusatzSetzen(text) {
    const liste = BwFeiertage.zusatzLesen(text);
    const sauber = String(text || '').split(/\r?\n/).map(z => z.trim()).filter(z => z && !liste.fehler.includes(z)).join('\n');
    if (sauber) this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('feiertage_zusatz',?)", [sauber]);
    else this.run("DELETE FROM einstellungen WHERE schluessel='feiertage_zusatz'");
    this._ftDb = null; this._rasterCache = null;
    return { anzahl: liste.length, fehler: liste.fehler };
  },
  feiertagAm(datum) { this._feiertageBereit(); return BwFeiertage.am(datum instanceof Date ? datum : this._parseDate(datum) || datum); },
  feiertageImJahr(jahr) { this._feiertageBereit(); return BwFeiertage.liste(jahr); },
  // Feiertage Mo–Fr einer Kalenderwoche im Schuljahr sy: [{ datum, name, tag }]
  kwFeiertage(kw, sy) {
    if (!kw || !sy) return [];
    this._feiertageBereit();
    return BwFeiertage.inWoche(this._kwMontag(kw, sy));
  },
  // Kurztext für Tooltips: „Fr 03.04. Karfreitag“
  feiertageText(liste) {
    const T = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];
    return (liste || []).map(f => `${T[f.tag]} ${f.datum.slice(8, 10)}.${f.datum.slice(5, 7)}. ${f.name}`).join(', ');
  },
  // Arbeitstage einer Woche des Azubis (Raster-Kennung aj/kw): { tage, feiertage: [...] }
  wocheArbeitstage(schuelerId, aj, kw) {
    let zelle = null;
    try { zelle = this.rasterInfo(schuelerId).map.get(aj + '_' + kw) || null; } catch(e) {}
    const feiertage = zelle && zelle.sy ? this.kwFeiertage(kw, zelle.sy) : [];
    return { tage: 5 - feiertage.length, feiertage };
  },
  // Arbeitstage einer Liste von Rasterwochen: Montag bis Freitag ohne Feiertage.
  // Wochen ohne Datum (Azubi ohne Ausbildungsbeginn) rechnen mit dem Mittelwert
  // von 11 Feiertagen je Jahr wie früher.
  _arbeitstage(wochen) {
    let tage = 0, feiertage = 0, ohneDatum = 0;
    (wochen || []).forEach(w => {
      if (!w.sy) { ohneDatum++; tage += 5; return; }
      const n = this.kwFeiertage(w.kw, w.sy).length;
      feiertage += n; tage += 5 - n;
    });
    if (ohneDatum) { const n = Math.round(ohneDatum / 52 * 11); feiertage += n; tage -= n; }
    return { tage: Math.max(0, tage), feiertage, wochen: (wochen || []).length };
  },
  // Aktive Wochen des Azubis bis vor die laufende Woche (heute) – bzw. alle, wenn die Ausbildung vorbei ist
  _wochenBisher(schuelerId, heute) {
    heute = heute || new Date();
    const info = this.rasterInfo(schuelerId);
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende FROM schueler WHERE id=?', [schuelerId])[0];
    if (!s?.ausbildungsbeginn) return info.wochen.filter(w => w.aktiv);
    const ende = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    if (ende && ende < heute) return info.wochen.filter(w => w.aktiv);
    let grenze = null;
    if (info._ident) { const i = info._ident(heute); grenze = info._posVon(i.aj, i.kw); }
    else { const jetzt = this.ajKwFuerStichtag(schuelerId, heute, this._isoKW(heute)); const zelle = jetzt ? info.map.get(jetzt.aj + '_' + jetzt.kw) : null; grenze = zelle ? zelle.pos : 0; }
    return info.wochen.filter(w => w.aktiv && w.pos < grenze);
  },
  // { tage, feiertage, wochen } der ganzen Ausbildung bzw. der zurückgelegten Zeit
  arbeitstageInfo(schuelerId, heute) {
    const info = this.rasterInfo(schuelerId);
    const alle = info.wochen.filter(w => w.aktiv);
    return { gesamt: this._arbeitstage(alle), bisher: this._arbeitstage(this._wochenBisher(schuelerId, heute)) };
  },

  calcArbeitstage(beginn, ende, schuelerId) {
    // If schuelerId given → genaue Rechnung aus den aktiven Wochen: Mo–Fr ohne Feiertage (BW)
    if (schuelerId) {
      // Wochen vom Ausbildungsbeginn bis zum Ende laut Stammdaten/Phasen, ohne Unterbrechungen
      const aktiv = this.rasterInfo(schuelerId).wochen.filter(w => w.aktiv);
      if (!aktiv.length) return Math.max(1, 156 * 5 - 33); // fallback 3×52
      return Math.max(1, this._arbeitstage(aktiv).tage);
    }
    // Fallback: date-based calculation
    if (!beginn) return 660;
    const d1 = this._parseDate(beginn);
    const d2 = ende ? this._parseDate(ende) : new Date();
    if (!d1 || !d2) return 660;
    const msPerDay = 86400000;
    const totalDays = Math.max(0, Math.floor((d2 - d1) / msPerDay));
    const weeks = totalDays / 7;
    const workdays = Math.floor(weeks * 5);
    const years = totalDays / 365.25;
    const feiertage = Math.round(years * 11);
    return Math.max(1, workdays - feiertage);
  },

  // Arbeitstage bis HEUTE (zurückgelegte Ausbildungszeit): nur aktive Wochen
  // vor der laufenden Kalenderwoche, Montag bis Freitag ohne Feiertage.
  // Maßstab der 10-%-Regel ist die zurückgelegte Zeit – bezogen auf die
  // Gesamtdauer stand ein Azubi im 2. Lehrjahr mit 30 Fehltagen bei 4 %,
  // tatsächlich waren es 8 %, und der Hinweis auf eine Verlängerung nach
  // § 8 Abs. 2 BBiG kam zu spät.
  calcArbeitstageBisher(schuelerId, heute) {
    heute = heute || new Date();
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende FROM schueler WHERE id=?', [schuelerId])[0];
    if (!s?.ausbildungsbeginn) return this.calcArbeitstage(null, null, schuelerId);
    const ende = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    if (ende && ende < heute) return this.calcArbeitstage(s.ausbildungsbeginn, s.ausbildungsende, schuelerId);
    return this._arbeitstage(this._wochenBisher(schuelerId, heute)).tage;
  },

  // ── Zulassung zur Abschlussprüfung, § 43 Abs. 1 Nr. 2 BBiG ──
  // Zulassungsrelevant sind Mängel an den Tagesberichten und den
  // Unterschriften: A/B (Unterschriften), C (Berufsschul-/ÜBA-Themen, BIBB-
  // Empfehlung 2020 Nr. 4), D (Wetterbeobachtungen), E/F (Inhalt, Fehlen),
  // G (KW/Datum). Wetterbeobachtungen sind für ALLE Auszubildenden Pflicht
  // (Vorgabe der Sachbearbeitung, Nov. 2026) – vorher zählte D nur mit
  // Zusatzvereinbarung (Teil 1.2). Die Zusatzvereinbarung betrifft nur noch
  // Erfahrungsberichte und Pflanze der Woche. I (Sonstiges) ist ein Hinweis.
  ZULASSUNG_CODES: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
  hatZusatzvereinbarung(ke) { return !!ke && ke.f_1_2_vertragliche_regelungen === 'ja'; },
  // Für alle gleich; der Parameter bleibt, weil alle Aufrufer das Ergebnis mitgeben
  zulassungsCodes(ke) { return this.ZULASSUNG_CODES; },
  istZulassungsMangel(codesStr, ke) {
    const rel = this.zulassungsCodes(ke);
    return String(codesStr || '').split(',').some(c => rel.includes(c.trim()));
  },
  // Wochen mit zulassungsrelevanten Mängeln (über alle Durchsichten)
  offeneZulassungsMaengel(schuelerId, ke) {
    const rel = this.zulassungsCodes(ke);
    return this.query("SELECT maengel_codes FROM kw_status WHERE schueler_id=? AND maengel_codes != ''", [schuelerId])
      .filter(r => String(r.maengel_codes).split(',').some(c => rel.includes(c.trim()))).length;
  },
  // Schwelle „geringfügige Fehlzeiten“ (Praxis der zuständigen Stellen in BW:
  // i.d.R. 10 % der Ausbildungszeit, Einzelfallentscheidung) – einstellbar
  fehlzeitenSchwelle() {
    const v = parseFloat(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='fehlzeiten_prozent'"));
    return v > 0 && v <= 100 ? v : 10;
  },
  // Fehlzeiten-Stand eines Azubis: Summe, Arbeitstage gesamt und bisher,
  // beide Prozentwerte; die Warnung folgt der ZURÜCKGELEGTEN Zeit
  fehlzeitenStand(s, heute) {
    const gesamt = this.getFehltageGesamt(s.id).gesamt;
    const arbeitstage = this.calcArbeitstage(s.ausbildungsbeginn, s.ausbildungsende, s.id);
    const bisher = this.calcArbeitstageBisher(s.id, heute);
    const prozent = arbeitstage > 0 ? gesamt / arbeitstage * 100 : 0;
    const prozentBisher = bisher > 0 ? gesamt / bisher * 100 : prozent;
    const schwelle = this.fehlzeitenSchwelle();
    let feiertageBisher = 0;
    try { feiertageBisher = this._arbeitstage(this._wochenBisher(s.id, heute)).feiertage; } catch(e) {}
    return { gesamt, arbeitstage, arbeitstageBisher: bisher, feiertageBisher, prozent, prozentBisher, schwelle, warn: prozentBisher >= schwelle };
  },

  // ── Befund + Nachweisweg (Logik-Audit Paket 4) ──
  // Die sechs Ergebnisarten der Durchsicht kodieren zwei Fragen: WIE ist das
  // Heft (in Ordnung / Mängel) und WIE kommt der Nachweis (nächste Durchsicht,
  // E-Mail, Post, persönlich). Die Datenbank behält die alten Werte; die
  // Oberfläche fragt die zwei Dinge getrennt. Mapping in beide Richtungen:
  WEGE: [
    { val: 'naechste_durchsicht', label: 'bis zur nächsten Durchsicht', ergebnis: 'nachholung_naechste_durchsicht' },
    { val: 'email', label: 'per E-Mail nachreichen', ergebnis: 'berichte_bis_termin_email' },
    // Nicht mehr wählbar (Nov. 2026): fehlendes Wetter wird nachgetragen, Sonderfälle
    // stehen in der Bemerkung. Bleibt für ältere Ergebnisse lesbar (alt: true).
    { val: 'email_sachberichte', label: 'per E-Mail: Erfahrungsberichte für fehlendes Wetter (alt)', ergebnis: 'sachberichte_wetter_email', alt: true },
    { val: 'post', label: 'per Post ans RP', ergebnis: 'post_an_rp' },
    { val: 'persoenlich', label: 'persönliche Vorlage im RP', ergebnis: 'persoenliche_vorlage_rp' },
  ],
  // Wählbare Wege; ein alter Weg erscheint nur, solange das Ergebnis ihn trägt
  wegeWaehlbar(aktuellerWeg) { return this.WEGE.filter(w => !w.alt || w.val === aktuellerWeg); },
  befundAus(ergebnis) {
    if (!ergebnis) return { befund: '', weg: '' };
    if (ergebnis === 'in_ordnung') return { befund: 'ok', weg: '' };
    const w = this.WEGE.find(x => x.ergebnis === ergebnis);
    return { befund: 'maengel', weg: w ? w.val : 'naechste_durchsicht' };
  },
  ergebnisAus(befund, weg) {
    if (!befund) return '';
    if (befund === 'ok') return 'in_ordnung';
    const w = this.WEGE.find(x => x.val === weg) || this.WEGE[0];
    return w.ergebnis;
  },

  // ── Wiedervorlage-Fristen in Tagen (Logik-Audit Paket 5: Praxis, keine
  //    Rechtsvorgabe – deshalb Einstellung `wv_fristen`, Standard wie bisher) ──
  WV_FRISTEN_STANDARD: {
    nachholung_naechste_durchsicht: 28, sachberichte_wetter_email: 28, berichte_bis_termin_email: 28,
    persoenliche_vorlage_rp: 14, post_an_rp: 21,
    erinnerung: 14, nachholung_abwesend: 21, beratung_betrieb: 14, digital_nachreichen: 14,
  },
  WV_FRISTEN_LABELS: {
    nachholung_naechste_durchsicht: 'Nachholung bis nächste Durchsicht (wenn kein Termin geplant)', sachberichte_wetter_email: 'Erfahrungsberichte/Wetter per E-Mail', berichte_bis_termin_email: 'Berichte per E-Mail',
    persoenliche_vorlage_rp: 'Persönliche Vorlage im RP (ohne Wirkung – der Termin wird von Hand eingetragen)', post_an_rp: 'Per Post ans RP',
    erinnerung: 'Erinnerung (neue Frist nach Überschreitung)', nachholung_abwesend: 'Nachholung für Abwesende', beratung_betrieb: 'Beratungsgespräch Betrieb (§ 76)',
    digital_nachreichen: 'Berichtsheft wird digital nachgereicht',
  },
  wvFristen() {
    let o = {};
    try { const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='wv_fristen'"); if (j) o = JSON.parse(j) || {}; } catch(e) { o = {}; }
    return { ...this.WV_FRISTEN_STANDARD, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => k in this.WV_FRISTEN_STANDARD && v >= 1 && v <= 365)) };
  },
  wvFristTage(art) { const f = this.wvFristen(); return f[art] || this.WV_FRISTEN_STANDARD[art] || 28; },
  // ── Termin der Wiedervorlage ist optional (Nov. 2026) ──
  // frist_datum leer heißt bei „nächste Durchsicht“ wie bisher: bei der nächsten
  // Durchsicht; bei jeder anderen Art: OHNE TERMIN (wird nie überfällig).
  // Bei persönlicher Vorlage im RP ist das Datum ein vereinbarter Termin, keine
  // Frist – es wird deshalb nicht vorgeschlagen, sondern von Hand eingetragen.
  WV_TERMIN_ARTEN: ['persoenliche_vorlage_rp'],
  wvIstTermin(art) { return this.WV_TERMIN_ARTEN.includes(String(art || '')); },
  wvNaechsteDurchsicht(art) { const a = String(art || ''); return !a || a === 'nachholung_naechste_durchsicht' || a === 'nachholung'; },
  // 'datum' | 'naechste' | 'ohne'
  wvFristArt(w) {
    if (w && w.frist_datum) return 'datum';
    return this.wvNaechsteDurchsicht(w && w.art) ? 'naechste' : 'ohne';
  },
  // Text für Listen: „08.12.2026“ · „Termin 08.12.2026“ (mitArt, persönliche
  // Vorlage) · „nächste Durchsicht“ · „ohne Termin“
  wvFristText(w, mitArt) {
    const art = this.wvFristArt(w);
    if (art === 'naechste') return 'nächste Durchsicht';
    if (art === 'ohne') return 'ohne Termin';
    return (mitArt && this.wvIstTermin(w.art) ? 'Termin ' : '') + formatDate(w.frist_datum);
  },
  // Für Sätze wie „bis spätestens {frist}“ in Anschreiben
  wvFristSatz(w) {
    const art = this.wvFristArt(w);
    return art === 'datum' ? formatDate(w.frist_datum) : art === 'naechste' ? 'zur nächsten Durchsicht' : 'zum vereinbarten Termin';
  },
  // Für Aufzählungen: „Frist 08.12.2026“ · „Termin 08.12.2026“ · „bis zur nächsten Durchsicht“ · „ohne Termin“
  wvFristAngabe(w) {
    const art = this.wvFristArt(w);
    if (art === 'naechste') return 'bis zur nächsten Durchsicht';
    if (art === 'ohne') return 'ohne Termin';
    return (this.wvIstTermin(w.art) ? 'Termin ' : 'Frist ') + formatDate(w.frist_datum);
  },
  wvFrist(art) { return addDaysStr(this.wvFristTage(art)); },
  wvFristenSetzen(text) {
    // Zeilen "art;tage"; leer = Standard
    const o = {};
    String(text || '').split('\n').map(z => z.trim()).filter(Boolean).forEach(z => {
      const [art, t] = z.split(/[;,\t ]+/); const n = parseInt(t);
      if (art && art in this.WV_FRISTEN_STANDARD && n >= 1 && n <= 365) o[art] = n;
    });
    if (Object.keys(o).length) this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('wv_fristen',?)", [JSON.stringify(o)]);
    else this.run("DELETE FROM einstellungen WHERE schluessel='wv_fristen'");
    return o;
  },

  // ── ÜBA-Sollzahlen je Fachrichtungs-Code (Praxis des RP, Einstellung `uba_soll`) ──
  ubaSoll() {
    try { const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='uba_soll'"); if (j) { const o = JSON.parse(j); if (o && typeof o === 'object') return o; } } catch(e) {}
    return {};
  },
  ubaSollSetzen(text) {
    const o = {};
    String(text || '').split('\n').map(z => z.trim()).filter(Boolean).forEach(z => {
      const [code, n] = z.split(/[;,\t ]+/); const v = parseInt(n);
      if (code && v >= 0 && v <= 20) o[code.trim()] = v;
    });
    if (Object.keys(o).length) this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('uba_soll',?)", [JSON.stringify(o)]);
    else this.run("DELETE FROM einstellungen WHERE schluessel='uba_soll'");
    return o;
  },
  // ── Erforderliche ÜBA-Bescheinigungen nach Fachrichtung ──
  // Einstellung `uba_soll` (Code;Anzahl) hat Vorrang; Standard: GaLaBau
  // (Code 036, 176) 6, Fachwerker 1, alle anderen Fachrichtungen 2
  getRequiredUBA(fachrichtungId) {
    if (!fachrichtungId) return 2;
    const fr = this.query('SELECT code, bezeichnung, typ FROM fachrichtungen WHERE id=?', [fachrichtungId])[0];
    if (!fr) return 2;
    const soll = this.ubaSoll();
    if (fr.code && soll[fr.code] != null) return soll[fr.code];
    if (fr.typ === 'Fachwerker' || (fr.bezeichnung||'').toLowerCase().includes('fachwerker') || (fr.bezeichnung||'').toLowerCase().includes('fachpraktiker')) return 1;
    if (fr.code === '036' || fr.code === '176' || (fr.bezeichnung||'').toLowerCase().includes('galabau')) return 6;
    return 2;
  },

  // Gruppe für die Anzeige „n/Soll (…)“: GaLaBau 6, Produktionsgartenbau
  // (Gemüse, Zierpflanzen, Friedhof, Stauden, Obst, Baumschule) 2, Fachwerker 1
  ubaGruppe(fachrichtungId) {
    const fr = fachrichtungId ? this.query('SELECT code, bezeichnung, typ FROM fachrichtungen WHERE id=?', [fachrichtungId])[0] : null;
    if (!fr) return '';
    const b = (fr.bezeichnung || '').toLowerCase();
    if (fr.typ === 'Fachwerker' || b.includes('fachwerker') || b.includes('fachpraktiker')) return 'Fachwerker';
    if (fr.code === '036' || fr.code === '176' || b.includes('galabau')) return 'GaLaBau';
    return 'Produktion';
  },

  // ── Kampagnen-Hinweise (Hersendungs-Schulen, Fachrichtungs-Ausnahmen, ZP-
  //    Zuordnung): Praxis des RP, die sich jährlich ändert – Einstellung
  //    `kampagne_hinweise` statt Code (Logik-Audit Paket 5) ──
  KAMPAGNE_HINWEISE_STANDARD: {
    kontrolle23: ['Alle Fachrichtungen 2.+3. AJ – Kontrolle an den Schulen',
      'NICHT die Azubis, die im Herbst bereits an der ZP Produktion kontrolliert wurden (i.d.R. Gemüsebau, Obstbau, Friedhof am RPK)',
      'Hersendung ans RP: Christiane-Herzog-Schule Heilbronn*, Johannes-Gutenberg-Schule Heidelberg*, Freie Landbauschule Bodensee Überlingen* (Standort erfragen!), Justus-von-Liebig-Schule Göppingen, Paulinenpflege Winnenden, Landw. Schule Stuttgart-Hohenheim, alle OHNE Beschulung',
      '* nur die, die noch nicht an der ZP H kontrolliert wurden'],
    zpF: ['Kontrolle an den Zwischenprüfungen (an Frau Pfirsig zum Einsortieren in die Mappen)',
      'GaLaBau: immer · Zierpflanzenbau: ab ZP F27',
      'Ggf. Kontrolle bei der ZP eines anderen RP (meist Friedhof)'],
    zpH: ['Kontrolle an den Zwischenprüfungen (an Frau Pfirsig zum Einsortieren in die Mappen)',
      'GaLaBau: immer · Produktion vorgezogen: Gemüsebau, Obstbau (Baumschule nur bis H25 – danach Schuländerung Offenburg)',
      'Übrige Fachrichtungen erst bei der Nov./Dez.-Kontrolle (2.+3. AJ)'],
    apS: ['Alle Fachrichtungen – Kontrolle an den Schulen',
      'Hersendung ans RP: Heilbronn, Heidelberg, Überlingen, Göppingen, Winnenden, Stuttgart-Hohenheim, alle OHNE Beschulung',
      'Anmeldeschluss Sommerprüfung 1. April – das Berichtsheft wird mit der Anmeldung vorgelegt'],
    apW: ['Reguläre und Verkürzer senden ihre Berichtshefte per Post ans RP – mit der Anmeldung zum 1.11.',
      'Eingang der Hefte bis 1.11. (Anmeldeschluss Winterprüfung), Durchsicht bis Mitte November'],
  },
  KAMPAGNE_TITEL: { kontrolle23: 'Kontrolle 2.+3. Ausbildungsjahr (Nov./Dez.)', zpF: 'Zwischenprüfung Frühjahr', zpH: 'Zwischenprüfung Herbst', apS: 'Zulassungskontrolle AP Sommer', apW: 'Zulassungskontrolle AP Winter' },
  _kampagneHinweiseAlle() {
    try { const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='kampagne_hinweise'"); if (j) { const o = JSON.parse(j); if (o && typeof o === 'object') return o; } } catch(e) {}
    return {};
  },
  kampagneHinweise(key) {
    const o = this._kampagneHinweiseAlle();
    const eigene = Array.isArray(o[key]) ? o[key].map(z => String(z).trim()).filter(Boolean) : null;
    return eigene && eigene.length ? eigene : (this.KAMPAGNE_HINWEISE_STANDARD[key] || []);
  },
  kampagneHinweiseSetzen(key, text) {
    if (!(key in this.KAMPAGNE_HINWEISE_STANDARD)) return;
    const o = this._kampagneHinweiseAlle();
    const zeilen = String(text || '').split('\n').map(z => z.trim()).filter(Boolean);
    if (zeilen.length) o[key] = zeilen; else delete o[key];
    if (Object.keys(o).length) this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('kampagne_hinweise',?)", [JSON.stringify(o)]);
    else this.run("DELETE FROM einstellungen WHERE schluessel='kampagne_hinweise'");
  },
  // Ergebnis-Mail an die Schule: Namensliste je Ergebnis nur auf Wunsch
  // (Datenminimierung – die Schule braucht Zahlen und die Abwesenden)
  schuleErgebnisMitNamen() { return this.scalar("SELECT wert FROM einstellungen WHERE schluessel='schule_ergebnis_namen'") === '1'; },

  isFachwerker(fachrichtungId) {
    if (!fachrichtungId) return false;
    const fr = this.query('SELECT typ, bezeichnung FROM fachrichtungen WHERE id=?', [fachrichtungId])[0];
    if (!fr) return false;
    return fr.typ === 'Fachwerker' || (fr.bezeichnung||'').toLowerCase().includes('fachwerker') || (fr.bezeichnung||'').toLowerCase().includes('fachpraktiker');
  },
  // S2027 + Kontrolle am 15.03.2026 → AJ 2
  // Verkürzer mit S2027 + Start Sep 2025 → auch AJ 2 (gleiche Klasse)
  getAJFromJahrgang(jahrgang_id, refDate) {
    if (!jahrgang_id) return null;
    const jg = this.query('SELECT * FROM abschlussjahrgaenge WHERE id=?', [jahrgang_id])[0];
    if (!jg) return null;
    const abschlussJahr = jg.jahr; // z.B. 2027
    const ref = refDate ? new Date(refDate) : new Date();
    // Schuljahr-Start: Aug/Sep → dieses Jahr, Jan-Jul → Vorjahr
    const currentSJStart = ref.getMonth() >= 7 ? ref.getFullYear() : ref.getFullYear() - 1;
    // Letztes Schuljahr vor Prüfung = AJ 3
    const lastSJStart = abschlussJahr - 1;
    const aj = 3 - (lastSJStart - currentSJStart);
    return Math.max(1, Math.min(3, aj));
  },

  // ── AJ-Label für Anzeige (z.B. "2. AJ (S2027)") ──
  getAJLabel(jahrgang_id, refDate) {
    const aj = this.getAJFromJahrgang(jahrgang_id, refDate);
    if (!aj) return '';
    const jg = this.query('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [jahrgang_id])[0];
    return `${aj}. AJ` + (jg ? ` (${jg.bezeichnung})` : '');
  },

  // ── Aktuelle Schule: Landesfachklasse-Regeln nach Fachrichtung + AJ ──
  // Bestimmte Fachrichtungen besuchen in höheren AJs eine andere Berufsschule (Landesfachklasse).
  // Regeln: Gemüsebau: 3. AJ, Obstbau: 2.+3. AJ, Baumschule: 3. AJ, Stauden: 3. AJ
  // Gibt {schule, isLandesfachklasse} zurück.
  getAktuelleSchule(schueler, refDate) {
    const regulaereSchule = schueler.schule || '';
    const lfk = (schueler.landesfachklasse || '').trim();
    if (!lfk) return { schule: regulaereSchule, isLandesfachklasse: false };

    // Fachrichtung-Code ermitteln
    const frCode = schueler.fr_code || (schueler.fachrichtung_id
      ? (this.query('SELECT code FROM fachrichtungen WHERE id=?', [schueler.fachrichtung_id])[0]?.code || '')
      : '');
    if (!frCode) return { schule: regulaereSchule, isLandesfachklasse: false };

    // Aktuelles Ausbildungsjahr
    const aj = this.getAJFromJahrgang(schueler.jahrgang_id, refDate);
    if (!aj) return { schule: regulaereSchule, isLandesfachklasse: false };

    // Regeln: Code → ab welchem AJ gilt die Landesfachklasse
    // Gemüsebau (032/172): 3. AJ | Obstbau (034/174): 2.+3. AJ | Baumschule (033/173): 3. AJ | Stauden (035/175): 3. AJ
    const abAJ = this.lfkRegeln()[frCode];
    if (abAJ && aj >= abAJ) {
      // Feste Schule der Landesfachklasse je Fachrichtung (z.B. Baumschule →
      // Edith-Stein-Schule Freiburg) geht der Angabe aus IBYKUS vor
      const fest = this.lfkSchuleFuer(frCode);
      if (fest) return { schule: fest.name, isLandesfachklasse: true, lfkFest: true, lfkAngabe: lfk };
      return { schule: lfk, isLandesfachklasse: true };
    }
    return { schule: regulaereSchule, isLandesfachklasse: false };
  },

  // ── Standortgruppen: Azubi nach aktuellem Schulstandort gruppieren ──
  // Berücksichtigt Landesfachklasse-Regeln je nach Fachrichtung + AJ.
  // opts: { jahrgangId, fachrichtungId, amt, zwischenpruefung, refDate }
  // Jeder Filter akzeptiert auch eine LISTE von Werten (Mehrfachauswahl).
  // Jahrgang + ZP zusammen wirken als VEREINIGUNG (siehe gf()).
  // Gibt Array von { schule, isLFK, schueler: [...], klasse_ids: Set } zurück.
  getStandortgruppen(opts) {
    if (!opts) opts = {};
    const liste = (v) => v == null || v === '' ? [] : (Array.isArray(v) ? v : [v]);
    const jgIds = this._safeIntList(liste(opts.jahrgangId));
    const frIds = this._safeIntList(liste(opts.fachrichtungId));
    const amts = this._safeStrList(liste(opts.amt));
    const zps = this._safeStrList(liste(opts.zwischenpruefung));
    let sql = `SELECT s.*,
      f.code as fr_code, f.bezeichnung as fr_bez, f.typ as fr_typ,
      k.klassenbezeichnung, k.lehrjahr, k.berufsschule_id,
      bs.name as schule,
      j.bezeichnung as jahrgang
      FROM schueler s
      LEFT JOIN fachrichtungen f ON s.fachrichtung_id=f.id
      LEFT JOIN klassen k ON s.klasse_id=k.id
      LEFT JOIN berufsschulen bs ON k.berufsschule_id=bs.id
      LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
      WHERE s.aktiv=1`;
    const jgC = jgIds.length ? `s.jahrgang_id IN (${jgIds.join(',')})` : '';
    const zpC = zps.length ? `s.zwischenpruefung IN (${this._sqlInStr(zps)})` : '';
    if (jgC && zpC) sql += ` AND (${jgC} OR ${zpC})`;
    else if (jgC) sql += ` AND ${jgC}`;
    else if (zpC) sql += ` AND ${zpC}`;
    if (frIds.length) sql += ` AND s.fachrichtung_id IN (${frIds.join(',')})`;
    if (amts.length) sql += ` AND s.zustaendiges_amt IN (${this._sqlInStr(amts)})`;
    sql += ' ORDER BY s.nachname, s.vorname';

    let schuelerList = this.query(sql);
    // Lehrjahr-Filter, z.B. [2,3] für die Nov./Dez.-Kontrolle "alle 2.+3.
    // Lehrjahr an der Schule". Primär aus dem AKTUELLEN Ausbildungsjahr des
    // Azubis berechnet (Ausbildungsbeginn/Phasen – berücksichtigt Verkürzer),
    // Fallback ist das Lehrjahr-Feld der Stammklasse. Azubis, deren Lehrjahr
    // sich nicht bestimmen lässt, bleiben SICHTBAR statt still zu verschwinden.
    // opts.refDate = Stichtag (z.B. Kampagnen-Fenster/Termindatum): das
    // Lehrjahr wird ZU DIESEM Datum bestimmt – eine Juli-Planung für November
    // verfehlte sonst alle künftigen 2.-Lehrjahre.
    const ljs = this._safeIntList(liste(opts.lehrjahre));
    if (ljs.length) {
      schuelerList = schuelerList.filter(s => {
        let aj = null;
        try { aj = s.ausbildungsbeginn ? this.getLehrjahr(s.id, opts.refDate || null) : null; } catch(e) {}
        if (aj == null && s.lehrjahr) aj = s.lehrjahr;
        return aj == null ? true : ljs.includes(aj);
      });
    }
    // Wiederholer legen kein Heft mehr vor (heftStand) – weder in der Kampagne
    // noch in den Standort-Vorschlägen des Termin-Dialogs
    const heft = this.heftStand(schuelerList, opts.refDate);
    const vorher = schuelerList.length;
    schuelerList = schuelerList.filter(s => !heft.get(s.id).frei);
    this._wiederholerWeggelassen = vorher - schuelerList.length;
    const gruppen = {}; // key = schulName → { schule, isLFK, schueler, klasse_ids }

    schuelerList.forEach(s => {
      const ak = this.getAktuelleSchule(s, opts.refDate);
      const key = ak.schule || '(ohne Schule)';
      if (!gruppen[key]) {
        gruppen[key] = { schule: key, isLFK: ak.isLandesfachklasse, schueler: [], klasse_ids: new Set(), hasLFK: false, hasRegulaer: false };
      }
      gruppen[key].schueler.push(s);
      if (s.klasse_id) gruppen[key].klasse_ids.add(s.klasse_id);
      if (ak.isLandesfachklasse) gruppen[key].hasLFK = true;
      else gruppen[key].hasRegulaer = true;
    });

    return Object.values(gruppen).sort((a, b) => b.schueler.length - a.schueler.length);
  },

  // ── Prüfbereich: erste/letzte KW aus Ausbildungsbeginn + heute ──
  getKWRange(beginn) {
    if (!beginn) return null;
    const d = this._parseDate(beginn);
    if (!d) return null;
    // First KW: week of ausbildungsbeginn
    const getKW = (dt) => { const target = new Date(dt.valueOf()); const dayNr = (dt.getDay() + 6) % 7; target.setDate(target.getDate() - dayNr + 3); const firstThursday = target.valueOf(); target.setMonth(0, 1); if (target.getDay() !== 4) target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7); return 1 + Math.round((firstThursday - target) / 604800000); };
    return { startKW: getKW(d), endKW: getKW(new Date()) };
  },

  // ── Landesfachklassen-Regeln: Fachrichtungs-Code → ab welchem Ausbildungsjahr
  //    (Tabelle in den Einstellungen statt fest im Code) ──
  LFK_REGELN_STANDARD: { '032': 3, '172': 3, '034': 2, '174': 2, '033': 3, '173': 3, '035': 3, '175': 3 },
  lfkRegeln() {
    try {
      const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='lfk_regeln'");
      if (j) { const o = JSON.parse(j); if (o && typeof o === 'object' && Object.keys(o).length) return o; }
    } catch(e) {}
    return this.LFK_REGELN_STANDARD;
  },
  // ── Feste Schule der Landesfachklasse je Fachrichtung (Dez. 2026) ──
  // Bisher kam die Schule allein aus der IBYKUS-Angabe je Azubi
  // (schueler.landesfachklasse). Zieht eine Landesfachklasse um (Baumschule:
  // von Offenburg an die Edith-Stein-Schule Freiburg), steht dort noch die alte
  // Schule. Deshalb: Fachrichtungs-Code → Schule; sie gilt für alle Azubis der
  // Fachrichtung, die einer Landesfachklasse zugeordnet sind, ab dem Jahr der
  // Regel. Ohne Eintrag bleibt es bei der IBYKUS-Angabe. Eigene Einstellung
  // `lfk_schulen` (getrennt von `lfk_regeln`, damit eine von Hand angepasste
  // Jahres-Tabelle den Standard hier nicht verdeckt); '{}' = bewusst keine.
  LFK_SCHULEN_STANDARD: { '033': 'Edith-Stein-Schule Freiburg', '173': 'Edith-Stein-Schule Freiburg' },
  lfkSchulen() {
    try {
      const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='lfk_schulen'");
      if (j != null && String(j).trim()) { const o = JSON.parse(j); if (o && typeof o === 'object') return o; }
    } catch(e) {}
    return this.LFK_SCHULEN_STANDARD;
  },
  // Angabe aus der Regel → Berufsschule der Stammdaten. Der Name aus den
  // Stammdaten gewinnt, damit die Landesfachklasse in Standortgruppen, Filtern
  // und Terminen mit den übrigen Klassen dieser Schule zusammenfällt.
  // Rückgabe { name, id, ort } – id null = nicht in den Stammdaten gefunden.
  lfkSchuleAufloesen(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    let alle = [];
    try { alle = this.query("SELECT id, name, ort FROM berufsschulen WHERE name != ''"); } catch(e) {}
    const norm = v => ' ' + this.suchNorm(v).replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
    const ziel = norm(t);
    const treffer = b => ({ name: b.name, id: b.id, ort: b.ort || '' });
    const exakt = alle.find(b => norm(b.name) === ziel) || alle.find(b => norm(b.name + ' ' + (b.ort || '')) === ziel);
    if (exakt) return treffer(exakt);
    // alle Wörter der Angabe stehen in Name + Ort („Edith-Stein-Schule Freiburg“
    // trifft „Edith-Stein-Schule“ in Freiburg, nicht die gleichnamige anderswo)
    const fuell = new Set(['schule', 'berufsschule', 'bs', 'die', 'der', 'in']);
    const woerter = ziel.trim().split(' ').filter(w => w.length >= 2 && !fuell.has(w));
    if (woerter.length) {
      const passend = alle.filter(b => { const h = norm(b.name + ' ' + (b.ort || '')); return woerter.every(w => h.includes(w)); })
        .sort((a, b) => a.name.length - b.name.length);
      if (passend.length) return treffer(passend[0]);
    }
    const id = this.berufsschuleIdZuName(t);
    const b = id ? alle.find(x => x.id === id) : null;
    return b ? treffer(b) : { name: t, id: null, ort: '' };
  },
  lfkSchuleFuer(frCode) {
    const angabe = String((this.lfkSchulen() || {})[frCode] || '').trim();
    return angabe ? this.lfkSchuleAufloesen(angabe) : null;
  },
  // Zeilen der Regeltabelle für die Einstellungen: Code;ab Jahr;Schule
  lfkRegelnText() {
    const r = this.lfkRegeln(), s = this.lfkSchulen() || {};
    return Object.entries(r).map(([c, ab]) => `${c};${ab}` + (String(s[c] || '').trim() ? ';' + String(s[c]).trim() : '')).join('\n');
  },
  // Wie die Regeln zurzeit wirken (Einstellungen, Hilfe bei der Fehlersuche)
  lfkRegelnStand() {
    const r = this.lfkRegeln(), s = this.lfkSchulen() || {};
    return Object.entries(r).map(([code, ab]) => {
      let fr = null;
      try { fr = this.query('SELECT bezeichnung, typ FROM fachrichtungen WHERE code=?', [code])[0] || null; } catch(e) {}
      const angabe = String(s[code] || '').trim();
      return { code, ab, fachrichtung: fr ? (fr.typ === 'Fachwerker' ? 'FW ' : '') + fr.bezeichnung : '', angabe, schule: angabe ? this.lfkSchuleAufloesen(angabe) : null };
    });
  },
  // Anzeige der Landesfachklasse eines Azubis: feste Schule der Fachrichtung,
  // sonst die Angabe aus IBYKUS. '' = keiner Landesfachklasse zugeordnet.
  lfkText(schueler) {
    const lfk = String((schueler && schueler.landesfachklasse) || '').trim();
    if (!lfk) return '';
    let code = schueler.fr_code || '';
    if (!code && schueler.fachrichtung_id) { try { code = this.scalar('SELECT code FROM fachrichtungen WHERE id=?', [schueler.fachrichtung_id]) || ''; } catch(e) {} }
    const ab = code ? this.lfkRegeln()[code] : null;
    const fest = ab ? this.lfkSchuleFuer(code) : null;
    if (!fest) return lfk;
    const gleich = this.suchNorm(fest.name).replace(/[^a-z0-9]/g, '') === this.suchNorm(lfk).replace(/[^a-z0-9]/g, '');
    return `${fest.name} (ab dem ${ab}. Ausbildungsjahr` + (gleich ? ')' : ` · Angabe in IBYKUS: ${lfk})`);
  },
  lfkRegelnSetzen(text) {
    // Zeilen "Code;abAJ" oder "Code;abAJ;Schule" (z.B. "033;3;Edith-Stein-Schule
    // Freiburg"); ohne Schule gilt die Angabe aus IBYKUS. Leer = Standard.
    const o = {}, schulen = {};
    String(text || '').split('\n').map(z => z.trim()).filter(Boolean).forEach(z => {
      let teile = z.split(/[;\t]/).map(t => t.trim());
      if (teile.length < 2) teile = z.split(/[,\s]+/);
      const code = (teile[0] || '').trim();
      const n = parseInt(teile[1]);
      if (!code || !(n >= 1 && n <= 4)) return;
      o[code] = n;
      const rest = z.match(/^[^;\t]*[;\t][^;\t]*[;\t](.*)$/);
      const schule = rest ? rest[1].trim() : '';
      if (schule) schulen[code] = schule;
    });
    if (Object.keys(o).length) {
      this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('lfk_regeln',?)", [JSON.stringify(o)]);
      this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('lfk_schulen',?)", [JSON.stringify(schulen)]);
    } else {
      this.run("DELETE FROM einstellungen WHERE schluessel='lfk_regeln'");
      this.run("DELETE FROM einstellungen WHERE schluessel='lfk_schulen'");
    }
    return o;
  },

  // ── Kontrolltag-Cockpit: Startzeit, Ø Minuten je Durchsicht, Prognose ──
  // Aus den Änderungszeitpunkten der heutigen Ergebnisse (geaendert_am)
  kontrolltagCockpit(terminId, jetzt) {
    jetzt = jetzt || new Date();
    const heute = `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, '0')}-${String(jetzt.getDate()).padStart(2, '0')}`;
    const zeiten = this.query("SELECT geaendert_am FROM kontrollergebnisse WHERE kontrolltermin_id=? AND ergebnis != '' AND substr(geaendert_am,1,10)=? ORDER BY geaendert_am", [terminId, heute])
      .map(r => this._parseDate ? new Date(String(r.geaendert_am).replace(' ', 'T')) : null).filter(d => d && !isNaN(d));
    const offen = this.scalar("SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=? AND ergebnis='' AND anwesend != 0", [terminId]) || 0;
    if (zeiten.length < 2) return { fertig: zeiten.length, offen, start: zeiten[0] || null, minutenProAzubi: null, prognose: null };
    const start = zeiten[0], letzte = zeiten[zeiten.length - 1];
    const minuten = (letzte - start) / 60000 / (zeiten.length - 1);
    const prognose = offen ? new Date(jetzt.getTime() + offen * minuten * 60000) : null;
    return { fertig: zeiten.length, offen, start, minutenProAzubi: Math.round(minuten * 10) / 10, prognose };
  },
  // Blockplan eines Schuljahres kopieren bzw. aus Text (je Zeile "LJ: KW, KW, …") übernehmen
  blockplanKopieren(bsId, vonSj, nachSj) {
    const rows = this.query('SELECT lehrjahr, kalenderwoche FROM blockplan WHERE berufsschule_id=? AND schuljahr=?', [bsId, vonSj]);
    rows.forEach(r => this.run('INSERT OR IGNORE INTO blockplan (berufsschule_id,schuljahr,lehrjahr,kalenderwoche) VALUES (?,?,?,?)', [bsId, nachSj, r.lehrjahr, r.kalenderwoche]));
    return rows.length;
  },
  blockplanAusText(bsId, sj, text) {
    // Zeilen wie "1: 36-40, 45, 3-6"  oder "LJ 2; 41 42 43"  (Bereiche im Schuljahres-Sinn: 36-40, 50-3)
    // KW 53 nur in 53-Wochen-Jahren (ISO), sonst springt 52 → 1
    const y1 = parseInt(sj) || new Date().getFullYear();
    const order = []; for (let i = 36; i <= (this.hatKW53(y1) ? 53 : 52); i++) order.push(i); for (let i = 1; i <= 35; i++) order.push(i);
    let n = 0;
    String(text || '').split('\n').map(z => z.trim()).filter(Boolean).forEach(z => {
      const m = z.match(/^(?:LJ\s*)?([1-4])\s*[:;]\s*(.*)$/i);
      if (!m) return;
      const lj = parseInt(m[1]);
      m[2].split(/[,;\s]+/).filter(Boolean).forEach(tok => {
        const r = tok.match(/^(\d{1,2})-(\d{1,2})$/);
        let kws = [];
        if (r) {
          const a = order.indexOf(parseInt(r[1])), b = order.indexOf(parseInt(r[2]));
          if (a >= 0 && b >= 0) kws = a <= b ? order.slice(a, b + 1) : order.slice(a).concat(order.slice(0, b + 1));
        } else if (/^\d{1,2}$/.test(tok)) kws = [parseInt(tok)];
        kws.filter(k => k >= 1 && k <= 53).forEach(kw => { this.run('INSERT OR IGNORE INTO blockplan (berufsschule_id,schuljahr,lehrjahr,kalenderwoche) VALUES (?,?,?,?)', [bsId, sj, lj, kw]); n++; });
      });
    });
    return n;
  },

  // ── Betriebs- und Schul-Ampel (Stufe 3) ──
  ampelIcon(ampel) {
    const f = { rot: 'var(--clr-red)', gelb: 'var(--clr-amber)', gruen: 'var(--clr-green)', grau: 'var(--clr-sage-light)' }[ampel] || 'var(--clr-sage-light)';
    return `<span style="color:${f}">●</span>`;
  },
  // Betrieb: Wiederholungsbetrieb (≥ 2 Azubis mit Mängeln bzw. ≥ 3 Mangel-
  // Ergebnisse in 24 Monaten), offene/überfällige WV, Ø Tage bis zum Nachweis
  betriebKennzahlen(betriebId) {
    const heute = this._heuteIso();
    const seit = new Date(); seit.setMonth(seit.getMonth() - 24);
    const seitIso = seit.toISOString().slice(0, 10);
    const k = { betriebId };
    k.azubis = this.scalar('SELECT COUNT(*) FROM schueler WHERE betrieb_id=? AND aktiv=1', [betriebId]) || 0;
    const mangel = this.query(`SELECT ke.schueler_id FROM kontrollergebnisse ke JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id JOIN schueler s ON s.id=ke.schueler_id
      WHERE s.betrieb_id=? AND ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung' AND kt.geplant_datum >= ?`, [betriebId, seitIso]);
    k.mangelErgebnisse = mangel.length;
    k.mangelAzubis = new Set(mangel.map(r => r.schueler_id)).size;
    k.wvOffen = this.scalar("SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON s.id=w.schueler_id WHERE s.betrieb_id=? AND w.status IN ('offen','ueberfaellig')", [betriebId]) || 0;
    k.wvUeberfaellig = this.scalar("SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON s.id=w.schueler_id WHERE s.betrieb_id=? AND (w.status='ueberfaellig' OR (w.status='offen' AND w.frist_datum != '' AND w.frist_datum < ?))", [betriebId, heute]) || 0;
    const tage = this.scalar("SELECT AVG(julianday(w.erledigt_datum) - julianday(substr(w.erstellt_am,1,10))) FROM wiedervorlagen w JOIN schueler s ON s.id=w.schueler_id WHERE s.betrieb_id=? AND w.status='erledigt' AND w.erledigt_datum != ''", [betriebId]);
    k.nachweisTage = tage == null ? null : Math.max(0, Math.round(tage));
    k.wiederholer = k.mangelAzubis >= 2 || k.mangelErgebnisse >= 3;
    k.ampel = (k.wvUeberfaellig || k.wiederholer) ? 'rot' : (k.wvOffen || k.mangelAzubis) ? 'gelb' : (k.azubis ? 'gruen' : 'grau');
    return k;
  },
  wiederholungsbetriebe() {
    const seit = new Date(); seit.setMonth(seit.getMonth() - 24);
    return this.query(`SELECT s.betrieb_id AS id, COUNT(DISTINCT ke.schueler_id) AS azubis FROM kontrollergebnisse ke JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id JOIN schueler s ON s.id=ke.schueler_id
      WHERE s.betrieb_id IS NOT NULL AND ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung' AND kt.geplant_datum >= ? GROUP BY s.betrieb_id HAVING azubis >= 2`, [seit.toISOString().slice(0, 10)]);
  },
  // Schule: Abdeckung (kontrolliert / aktive Azubis) und Mängelquote im laufenden Schuljahr
  schuleKennzahlen(bsId) {
    const sj = this.schuljahrZu(new Date());
    const von = sj.slice(0, 4) + '-08-01';
    const k = { bsId, sj };
    k.azubis = this.scalar('SELECT COUNT(*) FROM schueler s JOIN klassen k ON s.klasse_id=k.id WHERE k.berufsschule_id=? AND s.aktiv=1', [bsId]) || 0;
    k.kontrolliert = this.scalar(`SELECT COUNT(DISTINCT ke.schueler_id) FROM kontrollergebnisse ke JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id JOIN schueler s ON s.id=ke.schueler_id JOIN klassen k ON s.klasse_id=k.id
      WHERE k.berufsschule_id=? AND s.aktiv=1 AND ke.ergebnis != '' AND kt.geplant_datum >= ?`, [bsId, von]) || 0;
    k.mangel = this.scalar(`SELECT COUNT(DISTINCT ke.schueler_id) FROM kontrollergebnisse ke JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id JOIN schueler s ON s.id=ke.schueler_id JOIN klassen k ON s.klasse_id=k.id
      WHERE k.berufsschule_id=? AND s.aktiv=1 AND ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung' AND kt.geplant_datum >= ?`, [bsId, von]) || 0;
    k.abdeckung = k.azubis ? Math.round(k.kontrolliert / k.azubis * 100) : 0;
    k.mangelQuote = k.kontrolliert ? Math.round(k.mangel / k.kontrolliert * 100) : 0;
    k.ampel = !k.azubis ? 'grau' : (k.abdeckung >= 90 && k.mangelQuote < 25) ? 'gruen' : k.abdeckung >= 50 ? 'gelb' : 'rot';
    return k;
  },

  // ── Vollbild (Fullscreen-API): Browserleisten weg, wie eine installierte
  //    App – funktioniert auch auf file:// ohne Server. Esc oder F11 beenden
  //    es; der Knopf in der Kopfzeile zeigt den Zustand. ──
  vollbildAktiv() { return !!(document.fullscreenElement || document.webkitFullscreenElement); },
  async vollbildUmschalten() {
    try {
      if (this.vollbildAktiv()) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else {
        const el = document.documentElement;
        if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
        else return this.toast('Vollbild wird von diesem Browser nicht unterstützt – bitte F11 verwenden', 'warning');
      }
    } catch(e) {
      this.toast('Vollbild nicht möglich: ' + (e.message || e) + ' – F11 versuchen', 'warning');
    }
  },
  _vollbildInit() {
    if (this._vollbildInitDone) return;
    this._vollbildInitDone = true;
    const zeigen = () => {
      const an = this.vollbildAktiv();
      document.body.classList.toggle('vollbild', an);
      const b = document.getElementById('btnVollbild');
      if (b) {
        b.classList.toggle('active', an);
        b.title = an ? 'Vollbild beenden (Esc oder F11)' : 'Vollbild: Browserleisten ausblenden (F11 oder Esc beendet)';
        b.setAttribute('aria-pressed', an ? 'true' : 'false');
      }
    };
    document.addEventListener('fullscreenchange', zeigen);
    document.addEventListener('webkitfullscreenchange', zeigen);
    zeigen();
  },

  // ── Kopfzeile und Filterbalken gleiten beim Scrollen nach unten weg ──
  // Kein Schalter, keine Einstellung: nach unten scrollen versteckt, nach
  // oben scrollen zeigt (wie im Handy-Browser). Nach einem Wechsel wird der
  // Scroll-Takt 350 ms ignoriert, weil das Ein-/Ausblenden selbst die Höhe
  // des Scrollbereichs ändert und sonst am unteren Rand hin- und herspränge.
  _kopfInit() {
    if (this._kopfInitDone) return;
    const mc = document.getElementById('mainContent'), kopf = document.getElementById('kopfBlock');
    if (!mc || !kopf) return;
    this._kopfInitDone = true;
    let letzter = 0, sperre = 0;
    mc.addEventListener('scroll', () => {
      const y = mc.scrollTop, delta = y - letzter; letzter = y;
      if (Date.now() < sperre) return;
      const weg = document.body.classList.contains('kopf-weg');
      if (y < 40) { if (weg) { document.body.classList.remove('kopf-weg'); sperre = Date.now() + 350; } return; }
      if (delta > 8 && !weg) { document.body.style.setProperty('--kopf-h', kopf.offsetHeight + 'px'); document.body.classList.add('kopf-weg'); sperre = Date.now() + 350; }
      else if (delta < -8 && weg) { document.body.classList.remove('kopf-weg'); sperre = Date.now() + 350; }
    }, { passive: true });
  },
  kopfZeigen() { document.body.classList.remove('kopf-weg'); },

  // ── Aufklappmenü für Listen und Kontrolltag ──
  // <details> ohne eigene Zustandslogik: ein Klick auf einen Eintrag oder
  // daneben schließt es, Scrollen ebenso. Die Liste wird beim Öffnen fest
  // positioniert (position:fixed), damit sie in scrollenden Karten und am
  // unteren Rand nicht abgeschnitten wird; Klasse „oben“ erzwingt nach oben,
  // „klein“ macht den Knopf schmal (⋯ in Tabellenzeilen).
  // Einträge: { label, onclick, title } oder { trenner: true }.
  menue(titel, eintraege, title, klasse) {
    if (!this._menueInit) {
      this._menueInit = true;
      try {
        const zu = (e) => { document.querySelectorAll('details.aktionen-menue[open]').forEach(d => { if (!e || !d.contains(e.target)) d.removeAttribute('open'); }); };
        document.addEventListener('click', zu);
        document.addEventListener('scroll', () => zu(null), true);
        window.addEventListener('resize', () => zu(null));
      } catch(e) {}
    }
    return `<details class="aktionen-menue${klasse ? ' ' + klasse : ''}" ontoggle="App._menuePosition(this)"><summary class="btn btn-sm btn-secondary" title="${esc(title || '')}" aria-label="${esc(title || 'Weitere Aktionen')}" aria-haspopup="menu">${titel}${klasse && klasse.includes('klein') ? '' : ' ▾'}</summary><div class="menue-liste">${eintraege.map(e => e.trenner ? '<hr>' : `<button type="button" onclick="this.closest('details').removeAttribute('open');${e.onclick}" title="${esc(e.title || '')}">${e.label}</button>`).join('')}</div></details>`;
  },
  _menuePosition(d) {
    try {
      const l = d.querySelector('.menue-liste'); if (!l) return;
      if (!d.open) { try { if (l.matches(':popover-open')) l.hidePopover(); } catch(e) {} l.removeAttribute('popover'); l.style.cssText = ''; return; }
      // Oberste Ebene des Browsers: sonst schneidet ein Dialog (overflow, transform)
      // die Liste ab oder verschiebt sie. Ohne Popover bleibt position:fixed.
      try { if (l.showPopover) { l.setAttribute('popover', 'manual'); l.showPopover(); l.style.margin = '0'; } } catch(e) {}
      const r = d.querySelector('summary').getBoundingClientRect();
      l.style.position = 'fixed'; l.style.top = 'auto'; l.style.bottom = 'auto'; l.style.left = 'auto'; l.style.right = 'auto';
      const h = l.offsetHeight, w = l.offsetWidth;
      const oben = d.classList.contains('oben') || (r.bottom + h + 8 > window.innerHeight && r.top - h - 8 > 0);
      l.style.top = (oben ? r.top - h - 4 : r.bottom + 4) + 'px';
      l.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    } catch(e) {}
  },

  // ── Kontextbezogene Hilfe (F1 / ?-Link im Seitentitel) ──
  HILFE_MAP: { dashboard: 'help_1', stammdaten: 'help_2', azubi: 'help_2', import: 'help_3', planung: 'help_4', termin: 'help_4', kontrolle: 'help_5', nacherfassung: 'help_3', wiedervorlagen: 'help_6', berichte: 'help_7', einstellungen: 'help_10', wartung: 'help_10', hilfe: 'help_0' },
  kontextHilfe(view) {
    const id = this.HILFE_MAP[view || this.currentView] || 'help_0';
    if (this.currentView !== 'hilfe') this.navigate('hilfe');
    setTimeout(() => { const el = document.getElementById(id); if (el) { try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch(e) { el.scrollIntoView(); } } }, 150);
  },
  _hilfeLinkEinblenden() {
    const h = document.querySelector('#mainContent .page-header h2');
    if (!h || h.querySelector('.hilfe-link') || this.currentView === 'hilfe') return;
    h.insertAdjacentHTML('beforeend', ` <a href="#" class="hilfe-link" onclick="App.kontextHilfe();return false" title="Hilfe zu dieser Ansicht (F1)" style="font-size:12px;font-weight:400;color:var(--clr-sage);text-decoration:none;vertical-align:middle;border:1px solid var(--clr-sand);border-radius:50%;padding:0 6px;margin-left:6px">?</a>`);
  },

  // ── Rollenprofile über die Sidebar-Schalter ──
  ROLLEN: {
    berater: { label: 'Ausbildungsberater (alles)', features: { import: true, nacherfassung: false, kontrolle: true } },
    assistenz: { label: 'Assistenz (Stammdaten, Import, Planung, Wiedervorlagen, Berichte – keine Durchführung)', features: { import: true, nacherfassung: false, kontrolle: false } },
  },
  setRolle(key) {
    const r = this.ROLLEN[key];
    if (!r) return;
    this.uSet('sidebar_features', JSON.stringify(r.features));
    this.uSet('rolle', key);
    this._applySidebarVisibility();
    this.toast(`Rollenprofil „${r.label.split(' (')[0]}" aktiv`, 'success');
  },

  // ── Schulferien Baden-Württemberg (Richtwerte; in den Einstellungen anpassbar) ──
  FERIEN_BW_STANDARD: [
    { name: 'Herbstferien 2025', von: '2025-10-27', bis: '2025-10-31' }, { name: 'Weihnachtsferien 2025/26', von: '2025-12-22', bis: '2026-01-05' },
    { name: 'Osterferien 2026', von: '2026-03-30', bis: '2026-04-11' }, { name: 'Pfingstferien 2026', von: '2026-05-26', bis: '2026-06-05' },
    { name: 'Sommerferien 2026', von: '2026-07-30', bis: '2026-09-12' }, { name: 'Herbstferien 2026', von: '2026-10-26', bis: '2026-10-30' },
    { name: 'Weihnachtsferien 2026/27', von: '2026-12-23', bis: '2027-01-09' }, { name: 'Osterferien 2027', von: '2027-03-29', bis: '2027-04-10' },
    { name: 'Pfingstferien 2027', von: '2027-05-18', bis: '2027-05-29' }, { name: 'Sommerferien 2027', von: '2027-07-29', bis: '2027-09-11' },
    { name: 'Herbstferien 2027', von: '2027-10-25', bis: '2027-10-30' }, { name: 'Weihnachtsferien 2027/28', von: '2027-12-23', bis: '2028-01-08' },
    { name: 'Osterferien 2028', von: '2028-04-10', bis: '2028-04-21' }, { name: 'Pfingstferien 2028', von: '2028-06-06', bis: '2028-06-16' },
    { name: 'Sommerferien 2028', von: '2028-07-27', bis: '2028-09-09' },
  ],
  ferienBW() {
    try {
      const j = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='ferien_bw'");
      if (j) { const a = JSON.parse(j); if (Array.isArray(a) && a.length) return a.filter(f => f && f.von && f.bis); }
    } catch(e) {}
    return this.FERIEN_BW_STANDARD;
  },
  istFerien(datum) {
    const d = String(datum || '').slice(0, 10);
    const f = this.ferienBW().find(x => x.von <= d && d <= x.bis);
    return f ? f.name : '';
  },

  // ── Jahresablauf: „Wo stehen wir?" und der nächste sinnvolle Schritt ──
  jahresstand() {
    const heute = this._heuteIso();
    const st = { heute };
    st.azubis = this.scalar('SELECT COUNT(*) FROM schueler WHERE aktiv=1') || 0;
    st.pruefer = this.scalar('SELECT COUNT(*) FROM pruefer WHERE aktiv=1') || 0;
    let imp = null;
    try { imp = this.query('SELECT zeitpunkt, neu, aktualisiert FROM import_historie ORDER BY zeitpunkt DESC, id DESC LIMIT 1')[0] || null; } catch(e) {}
    st.letzterImport = imp ? String(imp.zeitpunkt).slice(0, 10) : '';
    st.importAlterTage = st.letzterImport ? Math.round((new Date(heute) - new Date(st.letzterImport)) / 86400000) : null;
    st.kampagne = null;
    try {
      if (typeof PlanungHandler !== 'undefined' && PlanungHandler._kampFensterRoh) {
        const jetzt = new Date();
        const fen = ['kontrolle23', 'zpF', 'zpH', 'apS', 'apW'].map(k => ({ key: k, ...PlanungHandler._kampFensterRoh(k, jetzt) })).sort((a, b) => a.von - b.von);
        const k = fen.find(f => f.von <= jetzt && jetzt <= f.bis) || fen.find(f => f.von > jetzt) || null;
        if (k) {
          const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const v = PlanungHandler._kontrollVorlagen(jetzt).find(x => x.key === k.key);
          k.titel = v ? v.titel : k.key; k.vonIso = iso(k.von); k.bisIso = iso(k.bis);
          k.laeuft = k.von <= jetzt; k.tageBis = Math.round((k.von - jetzt) / 86400000);
          k.termine = this.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE geplant_datum BETWEEN ? AND ? AND status != 'abgesagt'", [k.vonIso, k.bisIso]) || 0;
          st.kampagne = k;
        }
      }
    } catch(e) {}
    const in21 = new Date(); in21.setDate(in21.getDate() + 21);
    const in21Iso = in21.toISOString().slice(0, 10);
    st.termineOffen = this.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE status='geplant' AND COALESCE(archiviert_am,'')='' AND geplant_datum >= ?", [heute]) || 0;
    st.nichtAngefragt = this.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE status='geplant' AND COALESCE(archiviert_am,'')='' AND typ='schulkontrolle' AND geplant_datum BETWEEN ? AND ? AND COALESCE(angefragt_am,'')=''", [heute, in21Iso]) || 0;
    st.ohneAbschluss = this.scalar("SELECT COUNT(*) FROM kontrolltermine kt WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND kt.geplant_datum < ? AND EXISTS (SELECT 1 FROM kontrollergebnisse ke WHERE ke.kontrolltermin_id=kt.id AND ke.ergebnis != '')", [heute]) || 0;
    st.ohneNachbereitung = this.scalar("SELECT COUNT(*) FROM kontrolltermine WHERE status='durchgefuehrt' AND COALESCE(archiviert_am,'')='' AND COALESCE(nachbereitet_am,'')='' AND geplant_datum >= date(?, '-60 days')", [heute]) || 0;
    st.wvUeberfaellig = this.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status='ueberfaellig' OR (status='offen' AND frist_datum != '' AND frist_datum < ?)", [heute]) || 0;
    st.wvOffen = this.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig')") || 0;
    return st;
  },
  naechsterSchritt(st) {
    st = st || this.jahresstand();
    if (!st.pruefer) return { schritt: 'pruefer', text: 'Prüfer (Ausbildungsberater) anlegen', view: 'stammdaten' };
    if (!st.azubis) return { schritt: 'import', text: 'IBYKUS-Export importieren', view: 'import' };
    if (st.ohneAbschluss) return { schritt: 'abschluss', text: `${st.ohneAbschluss} Termin(e) mit Ergebnissen abschließen (Archiv-Bögen, Wiedervorlagen)`, view: 'kontrolle' };
    if (st.wvUeberfaellig) return { schritt: 'wv', text: `${st.wvUeberfaellig} überfällige Wiedervorlage(n) bearbeiten`, view: 'wiedervorlagen' };
    if (st.ohneNachbereitung) return { schritt: 'nachbereitung', text: `${st.ohneNachbereitung} durchgeführte(n) Termin(e) nachbereiten (Schule, Betriebe)`, view: 'planung' };
    if (st.nichtAngefragt) return { schritt: 'anfrage', text: `${st.nichtAngefragt} Schultermin(e) bei der Schule anfragen`, view: 'planung' };
    if (st.kampagne && st.kampagne.termine === 0 && st.kampagne.tageBis <= 56) return { schritt: 'kampagne', text: `Kampagne „${st.kampagne.titel}" planen (Fenster ab ${formatDate(st.kampagne.vonIso)})`, view: 'planung' };
    if (st.importAlterTage === null || st.importAlterTage > 90) return { schritt: 'import', text: st.importAlterTage === null ? 'IBYKUS-Export importieren (noch kein Import protokolliert)' : `IBYKUS-Export aktualisieren (letzter Import vor ${st.importAlterTage} Tagen)`, view: 'import' };
    return { schritt: 'ok', text: 'Alles im grünen Bereich – Berichte und Statistik ansehen', view: 'berichte' };
  },

  // ═══════════════════════════════════════════
  //  OFFLINE-BETRIEB (Kontrollort ohne Netz)
  //  Jeder Rechner arbeitet auf seiner Kopie; Änderungen liegen als Ops mit
  //  Zeitstempel im Browser-Speicher. Beim Wiederverbinden: Kollegen-Logs
  //  einziehen (Bootstrap), eigene Ops nachspielen (Last-Write-Wins je Feld),
  //  anhängen, Konflikte anzeigen. Die Prüferaufteilung steht in der DB.
  // ═══════════════════════════════════════════
  _offlineCacheKey(name) { return 'snap_' + (name || this.autoLoadedDbName || 'default'); },
  async _offlineCacheSchreiben() {
    if (!this.db || this.demoMode || this._tabIsPrimary === false) return false;
    try {
      try { this._stampsSpeichern(); } catch(e) {}
      const bytes = this.db.export();
      const db = await this._getIDB();
      const tx = db.transaction('snapshot', 'readwrite');
      const st = tx.objectStore('snapshot');
      const name = this.autoLoadedDbName || 'default';
      const rec = { id: this._offlineCacheKey(name), name, bytes, ts: Date.now(), gen: this._snapGen || 0, saveCount: this.saveCount || 0, dirName: (this.dirHandle && this.dirHandle.name) || '' };
      st.put(rec);
      st.put({ id: 'snap_letzte', name, ts: rec.ts });
      this._offlineCacheSaveCount = this.saveCount || 0;
      this._offlineCacheTs = rec.ts;
      return true;
    } catch(e) { console.warn('[Offline] Lokaler Stand konnte nicht gesichert werden:', e.message); return false; }
  },
  async _offlineCacheLesen(name) {
    try {
      const db = await this._getIDB();
      const tx = db.transaction('snapshot', 'readonly');
      const st = tx.objectStore('snapshot');
      const get = (k) => new Promise((res, rej) => { const r = st.get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); });
      if (!name) { const l = await get('snap_letzte'); if (!l) return null; name = l.name; }
      return await get(this._offlineCacheKey(name));
    } catch(e) { return null; }
  },
  // Lokalen Stand regelmäßig auffrischen (nur wenn sich etwas geändert hat)
  // Lokaler Stand für den Offline-Start: nur auf Wunsch (Einstellung je
  // Rechner), dann höchstens einmal je Stunde. Vorher wanderte die ganze
  // Datenbank alle 10 Minuten in die IndexedDB – bei umgeleiteten Browser-
  // Profilen ebenfalls über das Netz.
  OFFLINE_STAND_TAKT_MS: 60 * 60000,
  get offlineStandAn() { return this.lsGet('bhk_offline_stand') === '1'; },
  setOfflineStand(an) {
    this.lsSet('bhk_offline_stand', an ? '1' : '0');
    if (an) { this._offlineCachePlanen(); this.toast('Lokaler Stand wird jetzt und dann stündlich gesichert', 'info'); }
    else { if (this._offlineCacheTimer) { clearInterval(this._offlineCacheTimer); this._offlineCacheTimer = null; } this.toast('Lokaler Stand wird nicht mehr automatisch gesichert („Lokalen Stand jetzt sichern“ bleibt möglich)', 'info'); }
  },
  _offlineCachePlanen() {
    if (this._offlineCacheTimer || !this.offlineStandAn) return;
    setTimeout(() => { if (this.offlineStandAn) this._offlineCacheSchreiben(); }, 20000);
    this._offlineCacheTimer = setInterval(() => {
      if (this.offlineModus || document.hidden || !this.offlineStandAn) return;
      if ((this.saveCount || 0) !== (this._offlineCacheSaveCount || 0) || Date.now() - (this._offlineCacheTs || 0) > 24 * 3600000) this._offlineCacheSchreiben();
    }, this.OFFLINE_STAND_TAKT_MS);
  },
  async _offlineStartAnbieten() {
    try {
      const rec = await this._offlineCacheLesen();
      // Nebenweg unter „Weitere Möglichkeiten“ (vorher ein vierter Knopf
      // auf dem Startbildschirm)
      const box = document.getElementById('connectMehrListe') || document.getElementById('connectActions');
      if (!rec || !box || document.getElementById('btnOfflineStart')) return;
      const wann = new Date(rec.ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      box.insertAdjacentHTML('beforeend', `<button id="btnOfflineStart" class="btn btn-secondary" style="border-color:var(--clr-amber)" onclick="App.startOffline()" title="Ohne Netzlaufwerk mit dem zuletzt gesicherten Stand arbeiten; Änderungen werden beim Wiederverbinden zusammengeführt">
        ⇅ Offline weiterarbeiten<div style="font-size:12px;font-weight:400;color:var(--clr-text-light)">„${esc(rec.name)}", lokaler Stand vom ${wann}</div></button>`);
    } catch(e) {}
  },
  // Start ohne Netzlaufwerk: lokaler Stand + gepufferte eigene Änderungen
  async startOffline() {
    const rec = await this._offlineCacheLesen();
    if (!rec || !rec.bytes) return this.toast('Kein lokaler Stand vorhanden – bitte einmal mit Netzlaufwerk starten', 'warning');
    try {
      const SQL = await App._getSqlJs();
      this.db = new SQL.Database(new Uint8Array(rec.bytes));
      this.autoLoadedDbName = rec.name;
      this.migrateDB();
      try { this._stampsLaden(); } catch(e) {}
      this.offlineModus = true;
      this._offlineSeit = this._offlineSeit || Date.now();
      this.demoMode = false;
      document.getElementById('dbFileName').textContent = `${rec.name} (offline, Stand ${new Date(rec.ts).toLocaleDateString('de-DE')})`;
      this.showApp();
      this._offlineBannerZeigen();
      this.toast('Offline-Modus: Änderungen werden lokal gesammelt und beim Wiederverbinden zusammengeführt', 'info');
    } catch(e) { console.warn('Offline-Start:', e); this.toast('Lokaler Stand konnte nicht geladen werden', 'error'); }
  },
  // Verbunden → offline (z.B. vor dem Kontrolltag ohne Netz)
  async offlineModusEinschalten() {
    if (this.offlineModus) return;
    if (!this.db) return;
    if (this.dbFileHandle && this._dirtyOps.length && !this._netzWeg) { try { await this._saveV3(); } catch(e) {} }
    const ok = await this._offlineCacheSchreiben();
    this._netzWeg = false; this._verbFehler = 0;
    if (!ok) return this.toast('Lokaler Stand konnte nicht gesichert werden – Offline-Modus nicht möglich', 'error');
    this._dirHandleOffline = this.dirHandle;
    this._dbNameOffline = this.autoLoadedDbName;
    this._subDirOffline = this.dbDirHandle ? 'Datenbanken' : '';
    if (this.pollInterval) { clearTimeout(this.pollInterval); this.pollInterval = null; }
    if (this.autoSaveTimer) { clearTimeout(this.autoSaveTimer); this.autoSaveTimer = null; }
    try { KontrolleHandler.stopLiveSync(); } catch(e) {}
    this.offlineModus = true;
    this._offlineSeit = Date.now();
    this._konflikte = [];
    this.dirHandle = null; this.bhkDirHandle = null; this.dbFileHandle = null; this.dbDirHandle = null;
    this._v3Ready = false;
    document.getElementById('dbFileName').textContent = `${this._dbNameOffline} (offline)`;
    this._offlineBannerZeigen();
    this.toast('Offline-Modus an – Änderungen werden lokal gesammelt', 'info');
  },
  offlineUmschalten() { return this.offlineModus ? this.wiederverbinden() : this.offlineModusEinschalten(); },
  _offlineBannerZeigen() {
    let banner = document.getElementById('offlineBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offlineBanner';
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9000;padding:8px 16px;text-align:center;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap';
      document.body.prepend(banner);
    }
    const n = this._dirtyOps.length + (this._opsInFlight || []).length;
    banner.style.background = '#fef7ec'; banner.style.color = '#92400e'; banner.style.transform = 'translateY(0)';
    banner.innerHTML = `<span style="color:var(--clr-amber)">⇅</span> Offline-Modus – <span id="offlineOpsZahl">${n}</span> Änderung(en) lokal gesammelt
      <button class="btn btn-sm btn-primary" style="margin-left:8px;padding:3px 12px;font-size:12px" onclick="App.wiederverbinden()">↻ Wiederverbinden &amp; zusammenführen</button>
      <button class="btn btn-sm btn-secondary" style="padding:3px 12px;font-size:12px" onclick="App.exportOpPuffer()" title="Falls dieser Rechner nicht mehr ans Netz kommt: Änderungen als Datei sichern und an einem anderen Rechner einspielen">Änderungen als Datei</button>`;
  },
  _offlineBannerAktualisieren() {
    const el = document.getElementById('offlineOpsZahl');
    if (el) el.textContent = this._dirtyOps.length + (this._opsInFlight || []).length;
  },
  // Offline → verbunden: Ordner wieder öffnen, Stand vom Netz laden, eigene
  // Ops aus dem Puffer nachspielen (Crash-Restore-Pfad), Konflikte zeigen
  async wiederverbinden() {
    if (!this.offlineModus) return;
    await this._persistDirtyOps();
    const anzahl = this._dirtyOps.length + (this._opsInFlight || []).length;
    let dir = this._dirHandleOffline;
    try {
      if (dir) {
        let perm = await dir.queryPermission({ mode: 'readwrite' });
        if (perm !== 'granted') perm = await dir.requestPermission({ mode: 'readwrite' });
        if (perm !== 'granted') dir = null;
      }
      if (!dir) {
        const startIn = await this.restoreDirHandle() || 'desktop';
        dir = await window.showDirectoryPicker({ mode: 'readwrite', startIn });
        await this.storeDirHandle(dir);
      }
    } catch(e) { if (e.name !== 'AbortError') this.toast('Ordner konnte nicht geöffnet werden: ' + e.message, 'error'); return; }
    const name = this._dbNameOffline || this.autoLoadedDbName;
    // Filter/Ansicht über den Neustart retten
    const filter = { j: this.filterJahrgang, z: this.filterZp, f: this.filterFachrichtungen, a: this.filterAmt, b: this.filterBavStatus, e: this.extraFilters };
    const konflikteVorher = this._konflikte;
    this._cleanupDB();
    this.offlineModus = false;
    this._konflikte = konflikteVorher || [];
    this._offlineOpsErwartet = anzahl;
    this.dirHandle = dir;
    try {
      await this.ensureAppDirs();
      const dbs = await this.scanForDatabases();
      const treffer = dbs.find(d => d.name === name) || (dbs.length === 1 ? dbs[0] : null);
      if (!treffer) { this.toast(`Datenbank „${name}" im Ordner nicht gefunden`, 'error'); return; }
      Object.assign(this, { filterJahrgang: filter.j, filterZp: filter.z, filterFachrichtungen: filter.f, filterAmt: filter.a, filterBavStatus: filter.b, extraFilters: filter.e });
      const banner = document.getElementById('offlineBanner'); if (banner) banner.remove();
      await this.loadDatabaseFromHandle(treffer.handle, treffer.subDir);
      this.toast(`Wieder verbunden – ${anzahl} lokale Änderung(en) werden zusammengeführt`, 'success');
      // Konfliktbericht, sobald Bootstrap + Crash-Restore durch sind
      // (vorher fest nach 4 s – auf langsamer Leitung stand dann „ohne Konflikte“
      // da, und die später gefundenen erschienen nie), nach der Anmeldung
      (async () => {
        try { await this._startFertig; } catch(e) {}
        await new Promise(r => setTimeout(r, 1500));
        for (let i = 0; i < 1200 && this._anmeldungOffen; i++) await new Promise(r => setTimeout(r, 500));
        this._konfliktBerichtZeigen();
      })();
    } catch(e) { console.warn('Wiederverbinden:', e); this.toast('Wiederverbinden fehlgeschlagen: ' + e.message, 'error'); }
  },
  // Konflikte lesbar machen: Zeile → Azubi/Termin, Spalten → Feldnamen
  _konfliktBeschreibung(k) {
    let wer = k.table;
    try {
      const sid = (k.key.match(/schueler_id:(\d+)/) || [])[1] || (k.table === 'schueler' ? (k.key.match(/id:(\d+)/) || [])[1] : null);
      if (sid) { const s = this.query('SELECT nachname, vorname FROM schueler WHERE id=?', [sid])[0]; if (s) wer = `${s.nachname}, ${s.vorname}`; }
      const tid = (k.key.match(/kontrolltermin_id:(\d+)/) || [])[1];
      if (tid) { const t = this.query('SELECT geplant_datum FROM kontrolltermine WHERE id=?', [tid])[0]; if (t) wer += ` (Termin ${typeof formatDate === 'function' ? formatDate(t.geplant_datum) : t.geplant_datum})`; }
    } catch(e) {}
    return { wer, felder: (k.cols || []).join(', ') };
  },
  _konfliktBerichtZeigen() {
    const liste = this._konflikte || [];
    this._konflikte = [];
    if (!liste.length) { if (this._offlineOpsErwartet) this.toast('Zusammenführung ohne Konflikte', 'success'); this._offlineOpsErwartet = 0; return; }
    const fmt = ts => ts ? new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
    this.openModal(`Zusammenführung: ${liste.length} Feld-Konflikt(e)`, `
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">Diese Felder wurden während Ihrer Offline-Phase auch von einem Kollegen geändert. Es gilt je Feld die zeitlich spätere Änderung – bitte prüfen.</div>
      <table class="data-table" style="font-size:12px"><thead><tr><th>Wer / Zeile</th><th>Felder</th><th>Meine Änderung</th><th>Kollege</th><th>Gilt</th></tr></thead><tbody>
      ${liste.slice(0, 200).map(k => { const b = this._konfliktBeschreibung(k); return `<tr><td>${esc(b.wer)}</td><td>${esc(b.felder)}</td><td>${fmt(k.meinTs)}</td><td>${fmt(k.fremdTs)} (${esc(String(k.fremdC || '?').slice(0, 8))})</td><td>${k.gewinner === 'ich' ? '<span style="color:var(--clr-green)">meine</span>' : '<span style="color:var(--clr-red)">Kollege</span>'}</td></tr>`; }).join('')}
      </tbody></table>`, '<button class="btn btn-primary" onclick="App.closeModal()">Verstanden</button>');
    this._offlineOpsErwartet = 0;
  },
  // Genau EINE Wiedervorlage je Kontrollergebnis: zwei Prüfer (offline oder
  // im selben Poll-Fenster) legten sonst je eine an. Deterministisch: die
  // kleinste id bleibt, Notizen wandern mit – auf allen Rechnern gleich.
  _entdoppleWiedervorlagen() {
    const dop = this.query(`SELECT kontrollergebnis_id AS ke, MIN(id) AS behalten, COUNT(*) AS n FROM wiedervorlagen
      WHERE kontrollergebnis_id IS NOT NULL GROUP BY kontrollergebnis_id HAVING n > 1`);
    let entfernt = 0;
    dop.forEach(d => {
      const andere = this.query('SELECT id, status, erledigt_datum, erledigt_bemerkung FROM wiedervorlagen WHERE kontrollergebnis_id=? AND id != ?', [d.ke, d.behalten]);
      andere.forEach(w => {
        this.run('UPDATE wiedervorlage_notizen SET wiedervorlage_id=? WHERE wiedervorlage_id=?', [d.behalten, w.id]);
        // Erledigt-Status nicht verlieren, wenn nur das Duplikat erledigt war
        if (w.status === 'erledigt') this.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung=? WHERE id=? AND status != 'erledigt'", [w.erledigt_datum || '', w.erledigt_bemerkung || '', d.behalten]);
        this.run('DELETE FROM wiedervorlagen WHERE id=?', [w.id]);
        entfernt++;
      });
    });
    return entfernt;
  },
  // Änderungspuffer als Datei (Notausgang, wenn der Rechner nicht ans Netz kommt)
  _opPufferText() {
    const cid = this._getClientId();
    const alle = [...(this._opsInFlight || []), ...this._dirtyOps];
    return alle.map(o => JSON.stringify({ uid: o.uid, ts: o.ts, seq: o.seq, c: cid, sql: o.sql, params: o.params, ...(o.zwang ? { zwang: 1 } : {}) })).join('\n') + (alle.length ? '\n' : '');
  },
  exportOpPuffer() {
    const text = this._opPufferText();
    if (!text) return this.toast('Keine lokalen Änderungen vorhanden', 'info');
    const blob = new Blob([text], { type: 'application/x-ndjson' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.safeFilename(['bhk_aenderungen', this.autoLoadedDbName || 'db', this._getClientId(), new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')], 'jsonl');
    a.click();
    this.toast('Änderungen als Datei gesichert – auf einem verbundenen Rechner unter Wartung → Verbindung einspielen', 'success');
  },
  // Datei eines anderen Rechners einspielen: lokal anwenden (Last-Write-Wins)
  // und ins eigene Protokoll übernehmen, damit alle Kollegen sie bekommen
  importOpPufferText(text) {
    const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
    const ops = [];
    lines.forEach(l => { try { const o = JSON.parse(l); if (o && o.sql) ops.push(o); } catch(e) {} });
    if (!ops.length) return { angewendet: 0, uebernommen: 0 };
    const neu = ops.filter(o => !o.uid || !((this._ownLogUids && this._ownLogUids.has(o.uid)) || (this._appliedForeignUids && this._appliedForeignUids.has(o.uid))));
    const angewendet = this._applyOps(neu.map(o => JSON.stringify(o)));
    neu.forEach(o => this._dirtyOps.push({ uid: o.uid, ts: o.ts, seq: o.seq, sql: o.sql, params: o.params, ...(o.zwang ? { zwang: 1 } : {}) }));
    try { this._entdoppleWiedervorlagen(); } catch(e) {}
    if (neu.length) { this.unsavedChanges = true; this.scheduleAutoSave(); this._smartRefresh(); }
    return { angewendet, uebernommen: neu.length };
  },
  async importOpPufferDatei(file) {
    if (!file) return;
    const r = this.importOpPufferText(await file.text());
    this.toast(`${r.uebernommen} Änderung(en) eingespielt (${r.angewendet} angewendet)`, r.uebernommen ? 'success' : 'info');
  },
  // Prüferaufteilung am Termin (in der DB, damit sie offline gilt)
  terminAufteilung(terminId) {
    try { const j = this.scalar('SELECT aufteilung FROM kontrolltermine WHERE id=?', [terminId]); const o = j ? JSON.parse(j) : {}; return o && typeof o === 'object' ? o : {}; } catch(e) { return {}; }
  },
  terminAufteilungSetzen(terminId, pruefer, bereich) {
    if (!terminId || !pruefer) return;
    const o = this.terminAufteilung(terminId);
    if (bereich && bereich.von) o[pruefer] = [bereich.von, bereich.bis]; else delete o[pruefer];
    this.run('UPDATE kontrolltermine SET aufteilung=? WHERE id=?', [Object.keys(o).length ? JSON.stringify(o) : '', terminId]);
    try { this.invalidateTerminCache(); } catch(e) {}
  },

  // ── Alte Termine ausblenden: „anstehend" (geplant, auch überfällig ohne
  //    Abschluss), „kuerzlich" (in den letzten 90 Tagen), sonst „alt" ──
  TERMIN_KUERZLICH_TAGE: 90,
  terminAktuell(t, heute) {
    if (!t) return 'alt';
    if (t.archiviert_am) return 'alt';   // von Hand ins Archiv gelegt
    heute = heute || this._heuteIso();
    if (t.status === 'geplant') return 'anstehend';
    const grenze = new Date(heute + 'T00:00:00'); grenze.setDate(grenze.getDate() - this.TERMIN_KUERZLICH_TAGE);
    const g = `${grenze.getFullYear()}-${String(grenze.getMonth() + 1).padStart(2, '0')}-${String(grenze.getDate()).padStart(2, '0')}`;
    return (t.geplant_datum || '') >= g ? 'kuerzlich' : 'alt';
  },

  // ── Termine archivieren ──
  // Reine Ablage: der Termin verschwindet aus den laufenden Listen (Termine,
  // Startseite, Terminwahl der Durchsicht, Zieltermine) und steht unter
  // „Archiv“. Status, Ergebnisse, Wiedervorlagen und Bögen bleiben unberührt;
  // zurückholen jederzeit. SQL-Baustein für Abfragen: TERMIN_NICHT_ARCHIVIERT.
  TERMIN_NICHT_ARCHIVIERT: "COALESCE(archiviert_am,'')=''",
  terminArchivieren(ids, an = true) {
    const liste = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
    const wert = an ? this._heuteIso() : '';
    let n = 0;
    liste.forEach(id => {
      const t = this.query('SELECT archiviert_am FROM kontrolltermine WHERE id=?', [id])[0];
      if (!t || !!t.archiviert_am === !!an) return;
      this.run('UPDATE kontrolltermine SET archiviert_am=? WHERE id=?', [wert, id]);
      n++;
    });
    if (n) { try { this.invalidateTerminCache(); } catch(e) {} try { this.updateBadges && this.updateBadges(); } catch(e) {} }
    return n;
  },

  // ── Nachholung für Abwesende: Datum, Form und Ort je Termin ──
  // Die Nachhol-Aufforderungen der Nachbereitung (E-Mail an Betrieb und Azubi,
  // Brief) nannten immer die Standardfrist und fest „per Post oder nach
  // Absprache persönlich“ – ein angelegter Nachholtermin kam im Text nicht vor.
  // Jetzt hält kontrolltermine.nachholung (JSON) je Termin:
  //   d = Datum von Hand (ISO) · f = Formen (email, post, persoenlich) ·
  //   o = Ort/Uhrzeit (freier Text) · t = Kennung des angelegten Nachholtermins
  // Was nicht gesetzt ist, folgt dem angelegten Nachholtermin, sonst der
  // Standardfrist und dem bisherigen Wortlaut.
  // Bisheriger Wortlaut der Nachhol-Vorlagen – nur zum Erkennen in angepassten Vorlagen (Migration)
  NACHREICH_SATZ_ALT: {
    nachholung: 'Wir bitten Sie, das vollständig geführte und unterschriebene Berichtsheft bis spätestens {frist} zur Durchsicht vorzulegen (per Post an die unten genannte Adresse oder nach Absprache persönlich).',
    azubi_nachholung: 'Bitte legen Sie das vollständig geführte und unterschriebene Berichtsheft bis spätestens {frist} zur Durchsicht vor (per Post an die unten genannte Adresse oder nach Absprache persönlich).',
  },
  NACHHOL_FORMEN: [['email', 'per E-Mail (PDF)'], ['post', 'per Post'], ['persoenlich', 'persönlich']],
  NACHHOL_FORMEN_STANDARD: ['post', 'persoenlich'],
  NACHHOL_ORT_MAX: 120,
  _nachholRoh(terminId) {
    let roh = '';
    try { roh = this.scalar('SELECT nachholung FROM kontrolltermine WHERE id=?', [terminId]) || ''; } catch(e) {}
    if (!roh) return {};
    try { const o = JSON.parse(roh); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch(e) { return {}; }
  },
  _nachholFormen(liste) {
    const erlaubt = this.NACHHOL_FORMEN.map(x => x[0]);
    const f = erlaubt.filter(k => (Array.isArray(liste) ? liste : []).includes(k));
    return f;
  },
  // Der zu diesem Termin angelegte Nachholtermin: { id, datum, ort } oder null.
  // Zuerst über die gemerkte Kennung, sonst (Altbestand) über die Bemerkung,
  // die „Nachholtermin anlegen“ schreibt.
  nachholterminZu(terminId, roh) {
    const r = roh || this._nachholRoh(terminId);
    let n = null;
    if (r.t) n = this.query(`SELECT id, geplant_datum FROM kontrolltermine WHERE id=? AND ${this.TERMIN_NICHT_ARCHIVIERT}`, [r.t])[0] || null;
    if (!n) {
      const t = this.query('SELECT id, geplant_datum FROM kontrolltermine WHERE id=?', [terminId])[0];
      if (!t) return null;
      let bs = null; try { bs = this.getTerminSchule(terminId); } catch(e) {}
      const marke = `Nachholtermin zu ${formatDate(t.geplant_datum)}${bs ? ' – ' + bs.name : ''}`;
      n = this.query(`SELECT id, geplant_datum FROM kontrolltermine WHERE id != ? AND bemerkung = ? AND geplant_datum >= ? AND ${this.TERMIN_NICHT_ARCHIVIERT} ORDER BY geplant_datum DESC, id DESC LIMIT 1`, [terminId, marke, t.geplant_datum])[0] || null;
    }
    if (!n) return null;
    let ort = '';
    try {
      const bs = this.getTerminSchule(n.id) || this.getTerminSchule(terminId);
      // „Edith-Stein-Schule Freiburg“ nennt den Ort schon
      if (bs) ort = bs.ort && !String(bs.name || '').toLowerCase().includes(String(bs.ort).toLowerCase()) ? `${bs.name}, ${bs.ort}` : (bs.name || '');
    } catch(e) {}
    return { id: n.id, datum: n.geplant_datum, ort };
  },
  // Stand für die Schreiben: { datum, formen, ort, termin, quelle, vonHand }
  // quelle: 'eingabe' (Datum von Hand) · 'termin' (angelegter Nachholtermin) · 'standard' (Frist aus den Einstellungen)
  nachholung(terminId) {
    const r = this._nachholRoh(terminId);
    const termin = this.nachholterminZu(terminId, r);
    const vonHand = /^\d{4}-\d{2}-\d{2}$/.test(r.d || '') ? r.d : '';
    const datum = vonHand || (termin && termin.datum) || this.wvFrist('nachholung_abwesend');
    let formen = this._nachholFormen(r.f);
    // Ein angelegter Nachholtermin heißt: das Heft wird dort persönlich vorgelegt
    if (!formen.length) formen = termin ? ['persoenlich'] : this.NACHHOL_FORMEN_STANDARD.slice();
    const ort = typeof r.o === 'string' ? r.o : (termin ? termin.ort : '');
    return { datum, formen, ort, termin, quelle: vonHand ? 'eingabe' : termin ? 'termin' : 'standard', vonHand: !!vonHand,
      abweichend: !!(vonHand && termin && termin.datum !== vonHand) };
  },
  // Angaben setzen: { datum (ISO; '' = wieder automatisch), formen (Liste; leer = Vorgabe),
  // ort (Text; null = wieder vom Nachholtermin), terminId (angelegter Nachholtermin; null = lösen) }.
  // Nur genannte Schlüssel ändern sich; schreibt als eigene Anweisung und nur bei Änderung.
  nachholungSetzen(terminId, werte) {
    const alt = this._nachholRoh(terminId), neu = { ...alt }, w = werte || {};
    if ('datum' in w) { if (/^\d{4}-\d{2}-\d{2}$/.test(w.datum || '')) neu.d = w.datum; else delete neu.d; }
    if ('formen' in w) { const f = this._nachholFormen(w.formen); if (f.length) neu.f = f; else delete neu.f; }
    if ('ort' in w) { if (w.ort == null) delete neu.o; else neu.o = String(w.ort).replace(/\s+/g, ' ').trim().slice(0, this.NACHHOL_ORT_MAX); }
    if ('terminId' in w) { if (w.terminId) neu.t = Number(w.terminId); else delete neu.t; }
    const text = Object.keys(neu).length ? JSON.stringify(neu) : '';
    const vorher = Object.keys(alt).length ? JSON.stringify(alt) : '';
    if (text === vorher) return false;
    this.run('UPDATE kontrolltermine SET nachholung=? WHERE id=?', [text, terminId]);
    return true;
  },
  // Offene Wiedervorlagen „Nachholung für Abwesende“ dieses Termins auf das Datum
  // der Nachholung stellen – die Frist, die im Schreiben steht, ist auch die der
  // Wiedervorlage. Schreibt nur Geändertes (absolute Werte); Rückgabe = Anzahl.
  nachholWvAngleichen(terminId) {
    const datum = this.nachholung(terminId).datum;
    if (!datum) return 0;
    const heute = this._heuteIso();
    // Bis Dez. 2026 legte der Abschluss sie als „nächste Durchsicht“ mit Datum an –
    // erkennbar daran, dass der Azubi abwesend war und kein Ergebnis hat
    const wvs = this.query(`SELECT w.id, w.frist_datum, w.status FROM wiedervorlagen w JOIN kontrollergebnisse ke ON ke.id=w.kontrollergebnis_id
      WHERE ke.kontrolltermin_id=? AND w.status IN ('offen','ueberfaellig')
        AND (w.art='nachholung_abwesend' OR (w.art='nachholung_naechste_durchsicht' AND ke.anwesend=0 AND COALESCE(ke.ergebnis,'')=''))`, [terminId]);
    let n = 0;
    wvs.forEach(w => {
      const status = datum < heute ? w.status : 'offen';
      if (w.frist_datum === datum && w.status === status) return;
      this.run('UPDATE wiedervorlagen SET frist_datum=?, status=? WHERE id=?', [datum, status, w.id]);
      n++;
    });
    if (n) { try { this.updateBadges && this.updateBadges(); } catch(e) {} }
    return n;
  },
  _wochentagDatum(iso) {
    try { return new Date(iso + 'T00:00:00').toLocaleDateString('de-DE', { weekday: 'long' }) + ', ' + formatDate(iso); } catch(e) { return formatDate(iso); }
  },
  nachholWege(n) {
    const mail = this.antwortEmail ? this.antwortEmail() : '';
    const ort = String((n && n.ort) || '').trim();
    const text = { email: 'als PDF per E-Mail' + (mail ? ' an ' + mail : ''), post: 'per Post an die unten genannte Adresse',
      persoenlich: ort ? `persönlich (${ort})` : 'nach Absprache persönlich' };
    const w = ((n && n.formen) || []).map(k => text[k]).filter(Boolean);
    return w.length > 1 ? w.slice(0, -1).join(', ') + ' oder ' + w[w.length - 1] : (w[0] || '');
  },
  // Nur „persönlich“ gewählt: das Datum ist ein Termin („am“), sonst eine Frist („bis spätestens“)
  nachholIstTermin(n) { return !!(n && n.formen && n.formen.length === 1 && n.formen[0] === 'persoenlich'); },
  // Der Satz für die Schreiben; wer = 'betrieb' | 'azubi'. n.datumText übersteuert das formatierte Datum.
  nachreichSatz(n, wer) {
    const x = n || {};
    const azubi = wer === 'azubi';
    const heft = 'das vollständig geführte und unterschriebene Berichtsheft';
    if (this.nachholIstTermin(x)) {
      const wann = x.datumText || this._wochentagDatum(x.datum);
      const ort = String(x.ort || '').trim();
      return `Der Nachholtermin ist am ${wann}${ort ? ` (${ort})` : ''}. ` + (azubi
        ? `Bitte legen Sie ${heft} an diesem Termin persönlich zur Durchsicht vor.`
        : `Wir bitten Sie, dafür zu sorgen, dass ${heft} an diesem Termin persönlich zur Durchsicht vorgelegt wird.`);
    }
    const bis = x.datumText || formatDate(x.datum);
    const wege = this.nachholWege(x);
    return (azubi ? `Bitte legen Sie ${heft} bis spätestens ${bis} zur Durchsicht vor` : `Wir bitten Sie, ${heft} bis spätestens ${bis} zur Durchsicht vorzulegen`)
      + (wege ? ` (${wege})` : '') + '.';
  },
  // Eine Zeile je abwesendem Azubi (Liste im Text, Tabelle „Was ist noch zu erledigen?“, Checkliste)
  nachholZeile(n) {
    const x = n || {};
    if (this.nachholIstTermin(x)) {
      const ort = String(x.ort || '').trim();
      return `Berichtsheft am Nachholtermin (${this._wochentagDatum(x.datum)}${ort ? ', ' + ort : ''}) persönlich vorlegen`;
    }
    const wege = this.nachholWege(x);
    return `Berichtsheft bis ${formatDate(x.datum)} zur Durchsicht vorlegen` + (wege ? ` (${wege})` : '');
  },
  // Kurzfassung für Listen und Hinweise: „bis 12.01.2027 · per Post oder persönlich“
  nachholKurz(n) {
    if (!n) return '';
    const formen = (n.formen || []).map(k => (this.NACHHOL_FORMEN.find(f => f[0] === k) || [])[1]).filter(Boolean).join(', ');
    return (this.nachholIstTermin(n) ? 'am ' : 'bis ') + formatDate(n.datum) + (formen ? ' · ' + formen : '');
  },

  // ── Termin-Statuskette (Stufe 2) ──
  // angefragt (Schul-Mail geöffnet) → bestätigt (Schule hat zugesagt) →
  // durchgeführt (status) → nachbereitet (Abschluss-Assistent / Ergebnis-Mail).
  // Jeder Schritt mit Datum; „angefragt" merkt sich auch, wer angefragt hat –
  // zwei Kollegen fragten sonst doppelt an.
  terminSchritt(terminId, schritt) {
    const heute = this._heuteIso();
    if (schritt === 'angefragt') this.run('UPDATE kontrolltermine SET angefragt_am=?, angefragt_von=? WHERE id=?', [heute, this.currentUser || '', terminId]);
    else if (schritt === 'bestaetigt') this.run('UPDATE kontrolltermine SET bestaetigt_am=? WHERE id=?', [heute, terminId]);
    else if (schritt === 'nachbereitet') this.run("UPDATE kontrolltermine SET nachbereitet_am=? WHERE id=? AND COALESCE(nachbereitet_am,'')=''", [heute, terminId]);
    else if (schritt === 'anfrage_zurueck') this.run("UPDATE kontrolltermine SET angefragt_am='', angefragt_von='', bestaetigt_am='' WHERE id=?", [terminId]);
    else return;
    try { this.invalidateTerminCache(); } catch(e) {}
  },
  // ── Nachbereitung: gespeicherter Versandstand und die Schritte daraus ──
  // Bis Dez. 2026 stand „geöffnet 10:32“ nur im Arbeitsspeicher eines Rechners,
  // und der Abschluss-Assistent erklärte den Termin sofort für nachbereitet,
  // auch wenn noch keine E-Mail hinausgegangen war. Jetzt hält termin_versand
  // je Termin fest, wer wann wen worüber angeschrieben hat – für alle sichtbar.
  //   art 'betrieb'  ziel = Azubi (Mitteilung an seinen Betrieb), stand = Ergebnis
  //                  in der Mitteilung: ändert es sich, ist der Schritt wieder offen
  //   art 'azubi'    ziel = Azubi (eigene E-Mail)
  //   art 'schule'   ziel = ''      art 'amt'  ziel = Amtskennzahl
  //   … mit '_vor'   dasselbe für die Ankündigung vor der Durchsicht
  // weg: entwurf | link | brief | bcc | hand (anderweitig erledigt) | entfaellt.
  // am = '' heißt zurückgenommen (es wird nie gelöscht, damit Last-Write-Wins greift).
  TERMIN_VERSAND_SQL: `CREATE TABLE IF NOT EXISTS termin_versand (
      kontrolltermin_id INTEGER NOT NULL,
      art TEXT NOT NULL,
      ziel TEXT NOT NULL DEFAULT '',
      typ TEXT DEFAULT '',
      weg TEXT DEFAULT '',
      stand TEXT DEFAULT '',
      am TEXT DEFAULT '',
      wer TEXT DEFAULT '',
      PRIMARY KEY (kontrolltermin_id, art, ziel)
    )`,
  VERSAND_WEGE: { entwurf: 'Entwurf erzeugt', link: 'geöffnet', brief: 'Brief erstellt', bcc: 'Rundmail', hand: 'erledigt vermerkt', entfaellt: 'nicht nötig' },
  ergebnisStand(ke) {
    if (!ke) return 'offen';
    return ke.ergebnis || (ke.heft_form === 'digital_offen' ? 'digital_offen' : ke.anwesend === 0 ? 'abwesend' : 'offen');
  },
  // ziele: ein Wert oder Liste; stand: Text oder Map/Objekt ziel → Text
  versandMerken(terminId, art, ziele, o) {
    const p = o || {}, am = p.zurueck ? '' : this._zeitText(new Date(this._serverJetzt()));
    (Array.isArray(ziele) ? ziele : [ziele]).forEach(z => {
      const ziel = String(z == null ? '' : z);
      const stand = p.stand && typeof p.stand === 'object' ? (p.stand[ziel] || '') : (p.stand || '');
      this.run(`INSERT INTO termin_versand (kontrolltermin_id,art,ziel,typ,weg,stand,am,wer) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(kontrolltermin_id,art,ziel) DO UPDATE SET typ=excluded.typ, weg=excluded.weg, stand=excluded.stand, am=excluded.am, wer=excluded.wer`,
        [terminId, art, ziel, p.typ || '', p.zurueck ? '' : (p.weg || ''), stand, am, this.currentUser || '']);
    });
  },
  versandVon(terminId) {
    const m = new Map();
    try { this.query("SELECT * FROM termin_versand WHERE kontrolltermin_id=? AND am != ''", [terminId]).forEach(r => m.set(r.art + '|' + r.ziel, r)); } catch(e) {}
    return m;
  },
  // „Entwurf erzeugt 12.01.2027, 10:32 (Pix)“
  versandText(r) {
    if (!r) return '';
    const d = String(r.am || '');
    return `${this.VERSAND_WEGE[r.weg] || 'erledigt'} ${formatDate(d.slice(0, 10))}${d.length >= 16 ? ', ' + d.slice(11, 16) : ''}${r.wer ? ` (${r.wer})` : ''}`;
  },
  // Die Mitteilung an einen Betrieb deckt mehrere Azubis: fertig, wenn für jeden
  // mit einem Ergebnis (auch abwesend / digital) eine Mitteilung mit DIESEM Stand vorliegt
  versandStandAzubis(azubis, versand, art) {
    const noetig = azubis.map(a => ({ id: String(a.id), stand: this.ergebnisStand(a.ke) })).filter(x => art !== 'betrieb' || x.stand !== 'offen');
    const zeilen = noetig.map(x => ({ x, r: versand.get(art + '|' + x.id) }));
    const da = zeilen.filter(z => z.r);
    const passt = (z) => art !== 'betrieb' || z.r.weg === 'entfaellt' || z.r.stand === z.x.stand;
    const letzte = da.map(z => z.r).sort((a, b) => a.am < b.am ? 1 : -1)[0] || null;
    return { noetig: noetig.length > 0, fertig: noetig.length > 0 && zeilen.every(z => z.r && passt(z)), geaendert: da.some(z => !passt(z)), letzte };
  },
  // Schritte der Nachbereitung: [{ key, titel, soll, fertig, offen: [{ key, name, geaendert }], letzte }]
  nachbereitungStand(terminId) {
    const t = this.query('SELECT * FROM kontrolltermine WHERE id=?', [terminId])[0];
    const schritte = [];
    if (!t) return { schritte, ok: false, fertig: 0 };
    const v = this.versandVon(terminId);
    const neueste = (l) => l.filter(Boolean).sort((a, b) => a.am < b.am ? 1 : -1)[0] || null;
    const ort = this.getTerminSchule(terminId);
    if (t.typ !== 'einsendung' && ort && !ort.frei) {
      const r = v.get('schule|');
      schritte.push({ key: 'schule', titel: 'Ergebnisse an die Schule', soll: 1, fertig: r ? 1 : 0, offen: r ? [] : [{ key: '', name: ort.name }], letzte: r || null });
    }
    if (typeof Workflows !== 'undefined' && Workflows._betriebeDesTermins) {
      const { betriebe, fremde } = Workflows._betriebeDesTermins(terminId, true);
      const st = betriebe.map(g => ({ g, s: this.versandStandAzubis(g.azubis, v, 'betrieb') })).filter(x => x.s.noetig);
      if (st.length) schritte.push({ key: 'betriebe', titel: 'Mitteilungen an die Betriebe', soll: st.length, fertig: st.filter(x => x.s.fertig).length,
        offen: st.filter(x => !x.s.fertig).map(x => ({ key: x.g.key, name: x.g.name || 'ohne Betrieb: ' + x.g.azubis.map(a => a.nachname).join(', '), geaendert: x.s.geaendert, ohneMail: !x.g.email })), letzte: neueste(st.map(x => x.s.letzte)) });
      const ke = new Map(this.query('SELECT * FROM kontrollergebnisse WHERE kontrolltermin_id=?', [terminId]).map(k => [k.schueler_id, k]));
      const aemter = [...new Set((fremde || []).filter(s => this.ergebnisStand(ke.get(s.id)) !== 'offen').map(s => String(s.zustaendiges_amt)))].sort();
      if (aemter.length) schritte.push({ key: 'aemter', titel: 'Übergabe an andere Ämter', soll: aemter.length, fertig: aemter.filter(a => v.has('amt|' + a)).length,
        offen: aemter.filter(a => !v.has('amt|' + a)).map(a => ({ key: a, name: this.amtLabel(a) })), letzte: neueste(aemter.map(a => v.get('amt|' + a))) });
    }
    const fertig = schritte.filter(s => s.fertig >= s.soll).length;
    return { schritte, fertig, ok: fertig === schritte.length };
  },
  // „Nachbereitet“ ergibt sich aus den Schritten – nach jedem Versand aufrufen
  nachbereitungPruefen(terminId) {
    const t = this.query('SELECT status, nachbereitet_am FROM kontrolltermine WHERE id=?', [terminId])[0];
    if (!t || t.status !== 'durchgefuehrt' || t.nachbereitet_am) return false;
    if (!this.nachbereitungStand(terminId).ok) return false;
    this.terminSchritt(terminId, 'nachbereitet');
    return true;
  },
  // Schritt von Hand: 'hand' (anderweitig erledigt), 'entfaellt', '' (wieder offen)
  nachbereitungVonHand(terminId, key, weg) {
    const zurueck = !weg;
    if (key === 'schule') this.versandMerken(terminId, 'schule', '', { weg, zurueck });
    else if (key === 'aemter') {
      const { fremde } = Workflows._betriebeDesTermins(terminId, true);
      const v = this.versandVon(terminId);
      const aemter = [...new Set((fremde || []).map(s => String(s.zustaendiges_amt)))].filter(a => zurueck ? v.has('amt|' + a) : !v.has('amt|' + a));
      this.versandMerken(terminId, 'amt', aemter, { weg, zurueck });
    } else if (key === 'betriebe') {
      const v = this.versandVon(terminId);
      Workflows._betriebeDesTermins(terminId, true).betriebe.forEach(g => {
        const s = this.versandStandAzubis(g.azubis, v, 'betrieb');
        if (zurueck ? !s.letzte : (!s.noetig || s.fertig)) return;
        this.versandMerken(terminId, 'betrieb', g.azubis.map(a => a.id), { weg, zurueck, stand: this.versandStaende(g.azubis) });
      });
    }
    if (zurueck) this.run("UPDATE kontrolltermine SET nachbereitet_am='' WHERE id=?", [terminId]);
    else this.nachbereitungPruefen(terminId);
  },
  versandStaende(azubis) { return Object.fromEntries(azubis.map(a => [String(a.id), this.ergebnisStand(a.ke)])); },
  // Lesbarer Stand der Kette für Listen/Dashboard: {schritt, label, farbe}
  terminKette(t) {
    if (!t) return { schritt: '', label: '', farbe: '' };
    if (t.status === 'durchgefuehrt') return t.nachbereitet_am
      ? { schritt: 'nachbereitet', label: `nachbereitet ${formatDate(t.nachbereitet_am)}`, farbe: 'var(--clr-green)' }
      : { schritt: 'offen_nachbereitung', label: 'Nachbereitung offen', farbe: 'var(--clr-amber)' };
    if (t.status !== 'geplant') return { schritt: t.status, label: '', farbe: '' };
    if (t.bestaetigt_am) return { schritt: 'bestaetigt', label: `bestätigt ${formatDate(t.bestaetigt_am)}`, farbe: 'var(--clr-green)' };
    if (t.angefragt_am) return { schritt: 'angefragt', label: `angefragt ${formatDate(t.angefragt_am)}${t.angefragt_von ? ' (' + t.angefragt_von + ')' : ''}`, farbe: 'var(--clr-blue)' };
    return { schritt: 'nicht_angefragt', label: 'noch nicht angefragt', farbe: 'var(--clr-text-light)' };
  },

  // ── Kalender-Helfer für Planung und Blockplan ──
  // ISO 8601: ein Jahr hat 53 Wochen, wenn der 1. Januar ein Donnerstag ist
  // (Schaltjahr: auch Mittwoch). Sonst zeigte das Raster KW 53 in
  // 52-Wochen-Jahren.
  hatKW53(jahr) {
    const jan1 = new Date(jahr, 0, 1).getDay();
    const schalt = (jahr % 4 === 0 && jahr % 100 !== 0) || jahr % 400 === 0;
    return jan1 === 4 || (schalt && jan1 === 3);
  },
  // Schuljahr-Bezeichnung „2026/2027" zu einem Datum (ab August neues Schuljahr)
  schuljahrZu(datum) {
    const d = datum instanceof Date ? datum : (this._parseDate(datum) || new Date());
    const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
    return `${y}/${y + 1}`;
  },
  // Berufsschule zu einem (Freitext-)Standortnamen, z.B. aus Landesfachklassen-
  // Angaben: exakt, sonst enthält der Name den Suchbegriff oder umgekehrt.
  berufsschuleIdZuName(name) {
    const n = String(name || '').trim();
    if (!n) return null;
    const exakt = this.scalar('SELECT id FROM berufsschulen WHERE name=? COLLATE NOCASE', [n]);
    if (exakt) return exakt;
    const enthaelt = this.scalar('SELECT id FROM berufsschulen WHERE name LIKE ? COLLATE NOCASE ORDER BY length(name) LIMIT 1', ['%' + n + '%']);
    if (enthaelt) return enthaelt;
    const alle = this.query('SELECT id, name FROM berufsschulen WHERE name != \'\'');
    const nl = n.toLowerCase();
    const treffer = alle.filter(b => b.name.length >= 4 && nl.includes(b.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
    return treffer ? treffer.id : null;
  },
  // Termine an einer Schule im Zeitraum (Doppeltermin-Prüfung)
  termineImZeitraum(bsId, von, bis, ausserId) {
    if (!bsId) return [];
    const iso = d => d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d || '');
    return this.query(`SELECT id, geplant_datum, status, pruefer, bemerkung FROM kontrolltermine
      WHERE berufsschule_id=? AND geplant_datum BETWEEN ? AND ? AND status != 'abgesagt' AND id != ? ORDER BY geplant_datum`,
      [bsId, iso(von), iso(bis), ausserId || 0]);
  },
  terminKollisionen(bsId, datum, tage = 14, ausserId) {
    const d = datum instanceof Date ? new Date(datum) : this._parseDate(datum);
    if (!d || !bsId) return [];
    const von = new Date(d); von.setDate(von.getDate() - tage);
    const bis = new Date(d); bis.setDate(bis.getDate() + tage);
    return this.termineImZeitraum(bsId, von, bis, ausserId);
  },

  // ── KW-Nummern-Berechnung (ISO 8601) ──
  _isoKW(dt) {
    const target = new Date(dt.valueOf());
    const dayNr = (dt.getDay() + 6) % 7;
    target.setDate(target.getDate() - dayNr + 3);
    const firstThursday = target.valueOf();
    target.setMonth(0, 1);
    if (target.getDay() !== 4) target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
    // Use Math.round instead of Math.ceil to avoid DST rounding errors
    // (DST transition adds/subtracts 1 hour → ±0.006 weeks → ceil rounds up incorrectly)
    return 1 + Math.round((firstThursday - target) / 604800000);
  },

  // ── Aktive KW-Bereiche pro AJ aus AV-Daten berechnen ──
  // Returns { 1: {start:36, end:35, active:true}, 2: {...}, 3: {...} }
  // Inaktive KWs: vor AV-Beginn (1. AJ) oder nach AV-Ende (letztes AJ)
  getAJKWBounds(schuelerId) {
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende FROM schueler WHERE id=?', [schuelerId])[0];
    const ajs = this.getSchuelerAJs(schuelerId);
    const result = {};
    const allKWOrder = [36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35];

    if (!s?.ausbildungsbeginn) {
      ajs.forEach(aj => { result[aj] = { startKW: 36, endKW: 35, inactiveKWs: [], schoolYear: '' }; });
      return result;
    }

    const d1 = this._parseDate(s.ausbildungsbeginn);
    const d2 = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    // KW 53 (Beginn/Ende zwischen 28.12. und 03.01.) auf 52 abbilden – sonst
    // fand indexOf sie nicht und die Wochen vor dem Beginn/nach dem Ende blieben aktiv
    const startKW = d1 ? Math.min(52, this._isoKW(d1)) : 36;
    const endKW = d2 ? Math.min(52, this._isoKW(d2)) : 35;

    // Schuljahr des ersten Rasters (August zählt zum kommenden Schuljahr – vorher
    // bekam ein Vertrag ab 1.8. das Raster des VORjahres mit falschen Daten in den
    // Tooltips, und sein letztes Vertragsjahr hatte kein Raster)
    const firstSY = d1 ? this._schuljahrBeginn(d1) : null;

    // Diagnostic: log once per student to help debug KW issues
    if (!this._kwBoundsLogged) this._kwBoundsLogged = {};
    if (!this._kwBoundsLogged[schuelerId]) {
      this._kwBoundsLogged[schuelerId] = true;
      // console.log(`[KW-Bounds] Azubi ${schuelerId}: AV ${s.ausbildungsbeginn} → ${s.ausbildungsende}, d1=${d1?.toISOString()}, d2=${d2?.toISOString()}, startKW=${startKW}, endKW=${endKW}, AJs=[${ajs}]`);
    }

    ajs.forEach((aj, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === ajs.length - 1;
      const inactive = [];

      if (isFirst && startKW !== 36) {
        const startIdx = allKWOrder.indexOf(startKW);
        // KWs 31-35 (Indizes 47-51) = August, also Schuljahresgrenze → ganzes
        // Raster aktiv. Ein Vertrag ab 1.8. hat sein erstes volles Rasterjahr
        // ab September; die Augustwochen davor liegen vor dem ersten Raster.
        if (startIdx > 0 && startIdx < 47) {
          for (let i = 0; i < startIdx; i++) inactive.push(allKWOrder[i]);
        }
      }

      if (isLast && endKW !== 35) {
        const endIdx = allKWOrder.indexOf(endKW);
        // BOUNDARY FIX: endKW in range 33-36 (indices 49-51 or 0) = school year end zone
        // Student ends near Aug/Sep → full last AJ should be active
        if (endIdx > 2 && endIdx < 49) {
          for (let i = endIdx + 1; i < allKWOrder.length; i++) inactive.push(allKWOrder[i]);
        }
        // endIdx 0-2 (KW 36-38) or >= 49 (KW 33-35) → treat as full year
      }

      // Unterbrechungs-Phasen als inaktive KWs markieren
      if (typeof Phasen !== 'undefined') {
        const phasen = Phasen.getPhasen(schuelerId);
        const unterbrechungen = phasen.filter(p => p.typ === 'unterbrechung' && p.von && p.bis);
        const sy = firstSY !== null ? firstSY + idx : null;
        const syStart = sy ? new Date(sy, 8, 1) : null; // Sep 1
        const syEnd = sy ? new Date(sy + 1, 7, 31) : null; // Aug 31
        unterbrechungen.forEach(u => {
          const uVon = Phasen.parseISO(u.von);
          const uBis = Phasen.parseISO(u.bis);
          if (!syStart || !syEnd) return;
          if (uBis < syStart || uVon > syEnd) return;
          const effVon = uVon < syStart ? syStart : uVon;
          const effBis = uBis > syEnd ? syEnd : uBis;
          let cur = new Date(effVon);
          while (cur <= effBis) {
            const kw = this._isoKW(cur);
            if (!inactive.includes(kw)) inactive.push(kw);
            cur.setDate(cur.getDate() + 7);
          }
        });
      }

      const sy = firstSY !== null ? firstSY + idx : null;
      const syLabel = sy ? `${sy}/${String(sy+1).slice(-2)}` : '';
      result[aj] = { startKW: isFirst ? startKW : 36, endKW: isLast ? endKW : 35, inactiveKWs: inactive, schoolYear: syLabel, syStart: sy };
    });

    return result;
  },

  // ── KW to date range (Montag–Sonntag) for a given school year ──
  // kwDateRange(10, 2025) → { mon: '03.03.2025', sun: '09.03.2025', label: '03.03.–09.03.2025' }
  kwDateRange(kw, syStart) {
    if (!syStart || !kw) return null;
    // Determine calendar year: KW 36-52 → syStart year, KW 1-35 → syStart+1
    const year = kw >= 36 ? syStart : syStart + 1;
    // ISO 8601: Monday of week 1 is the week containing Jan 4
    const jan4 = new Date(year, 0, 4);
    const dayOfWeek = (jan4.getDay() + 6) % 7; // 0=Mon
    const monday1 = new Date(jan4);
    monday1.setDate(jan4.getDate() - dayOfWeek); // Monday of week 1
    const targetMon = new Date(monday1);
    targetMon.setDate(monday1.getDate() + (kw - 1) * 7);
    const targetSun = new Date(targetMon);
    targetSun.setDate(targetMon.getDate() + 6);
    const fmt = (d) => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`;
    const fmtShort = (d) => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.`;
    return {
      mon: fmt(targetMon), sun: fmt(targetSun),
      label: targetMon.getFullYear() === targetSun.getFullYear()
        ? `${fmtShort(targetMon)}\u2013${fmt(targetSun)}`
        : `${fmt(targetMon)}\u2013${fmt(targetSun)}`
    };
  },

  // ═══════════════════════════════════════════
  //  ANZEIGE-RASTER: Zeilen = Ausbildungsjahre AB DEM AUSBILDUNGSBEGINN
  //  (Vorgabe der Sachbearbeitung, Nov. 2026: „wenn jemand am 1.8. beginnt,
  //  muss die Ausbildung in der Berichtsheftkontrolle auch zur entsprechenden
  //  KW beginnen“). Bisher begann jede Zeile fest mit KW 36; wer am 1.8.
  //  anfing, hatte für die Augustwochen des Startjahres gar keine Zellen.
  //
  //  Gespeichert wird unverändert je Woche (ausbildungsjahr, kalenderwoche) =
  //  (Schuljahres-Raster, KW) – KEINE Datenmigration. Neu ist nur die
  //  Zusammenstellung der Zeilen. Seit Nov. 2026 (Vorgabe der Sachbearbeitung)
  //  sind die Zeilen LEHRJAHRE: Das erste beginnt mit der KW des Ausbildungs-
  //  beginns (Samstag/Sonntag → folgender Montag) – ein früherer Beginn (1.8.)
  //  wird vor das erste Lehrjahr gestückelt, ein späterer (1.10.) verkürzt es –,
  //  jedes weitere beginnt mit dem Schuljahr in KW 36, das letzte endet mit
  //  der Woche des Vertragsendes. So stimmt die Zahl der Wochen insgesamt.
  //  Die Wochen vor dem ersten Schuljahr liegen im Raster davor (erstesAJ − 1,
  //  bei Regelverträgen 0 – s. _migrateAjCheck). Für einen Beginn am 1.9. in
  //  KW 36 sind Zeile und Schuljahres-Raster identisch.
  // ═══════════════════════════════════════════
  KW_FOLGE: [36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35],
  RASTER_JAHRE_MAX: 6,
  // Stelle in KW_FOLGE: 36 → 0 … 52 → 16, 1 → 17 … 35 → 51. Die KW 53 (nur in
  // Schuljahren, deren Kalenderjahr 53 ISO-Wochen hat) liegt zwischen 52 und 1
  // und teilt sich in der Anzeige das Feld mit der KW 52 → 16,5.
  _kwSI(kw) { return kw === 53 ? 16.5 : kw >= 36 ? kw - 36 : kw + 16; },
  // Reihenfolge der Wochen eines Schuljahres (Beginn im Kalenderjahr sy):
  // mit KW 53 nur, wenn es sie in diesem Jahr gibt (2020, 2026, 2032 …)
  kwFolge(sy) {
    if (!sy || !this.hatKW53(sy)) return this.KW_FOLGE;
    if (!this._kwFolge53) this._kwFolge53 = [...this.KW_FOLGE.slice(0, 17), 53, ...this.KW_FOLGE.slice(17)];
    return this._kwFolge53;
  },
  // ISO-Woche eines Datums: { kw (1…53), jahr (ISO-Jahr) }. Die KW 53 hat seit
  // Dez. 2026 ein eigenes Feld; vorher zählte sie überall zur KW 52.
  _isoWoche(d) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3);   // Donnerstag der Woche
    return { kw: this._isoKW(d), jahr: t.getFullYear() };
  },
  // Zelle einer gespeicherten Woche. Eine KW 53 in einem Schuljahr ohne 53.
  // Woche (Altbestand, Azubi ohne Ausbildungsbeginn) zählt zur KW 52.
  rasterZelle(info, aj, kw) {
    aj = parseInt(aj); kw = parseInt(kw);
    if (!info || !info.map) return null;
    return info.map.get(aj + '_' + kw) || (kw === 53 ? info.map.get(aj + '_52') : null) || null;
  },
  // Montag der KW im Schuljahr sy (KW 36–52 → Jahr sy, KW 1–35 → sy + 1)
  _kwMontag(kw, sy) {
    const jahr = kw >= 36 ? sy : sy + 1;
    const jan4 = new Date(jahr, 0, 4);
    const mo = new Date(jan4);
    mo.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (kw - 1) * 7);
    return mo;
  },
  // Vertragszeitraum: Beginn laut Stammdaten, Ende aus den Phasen (Tag vor dem
  // berechneten Ende), sonst aus den Stammdaten, sonst Beginn + Dauer
  _ausbildungsZeitraum(schuelerId) {
    const s = this.query('SELECT ausbildungsbeginn, ausbildungsende, regulaer_dauer_monate, verkuerzung_monate FROM schueler WHERE id=?', [schuelerId])[0];
    const d1 = s && s.ausbildungsbeginn ? this._parseDate(s.ausbildungsbeginn) : null;
    if (!d1) return { d1: null, d2: null, unterbrechungen: [], sig: 'ohne' };
    let d2 = s.ausbildungsende ? this._parseDate(s.ausbildungsende) : null;
    let unterbrechungen = [];
    if (typeof Phasen !== 'undefined') {
      try {
        const phasen = Phasen.getPhasen(schuelerId);
        if (phasen.length) {
          const ende = Phasen.vertragsendeAusPhasen(Phasen.phasenMitEnden(phasen, s.regulaer_dauer_monate || 36, s.verkuerzung_monate || 0));
          if (ende) { d2 = new Date(ende); d2.setDate(d2.getDate() - 1); }
          unterbrechungen = phasen.filter(p => p.typ === 'unterbrechung' && p.von && p.bis).map(p => [p.von, p.bis]);
        }
      } catch(e) {}
    }
    if (!d2) {
      d2 = new Date(d1);
      d2.setMonth(d2.getMonth() + Math.max(1, (s.regulaer_dauer_monate || 36) - (s.verkuerzung_monate || 0)));
      d2.setDate(d2.getDate() - 1);
    }
    return { d1, d2, unterbrechungen, sig: [s.ausbildungsbeginn, d2.getTime(), JSON.stringify(unterbrechungen)].join('|') };
  },
  // Das Raster eines Azubis: { jahre: [{ nr, index, zellen, einfach, sy, von, bis }],
  // wochen (alle Zellen in zeitlicher Reihenfolge), map ('aj_kw' → Zelle),
  // start { aj, kw }, endPos, einfach }. Zelle: { aj, kw, sy, pos, jahr, aktiv }.
  rasterInfo(schuelerId) {
    const ajs = this.getSchuelerAJs(schuelerId) || [1, 2, 3];
    const z = this._ausbildungsZeitraum(schuelerId);
    const sig = z.sig + '|' + ajs.join(',');
    if (!this._rasterCache) this._rasterCache = new Map();
    const alt = this._rasterCache.get(schuelerId);
    if (alt && alt.sig === sig) return alt.info;
    const F = this.KW_FOLGE;
    const info = { jahre: [], wochen: [], map: new Map(), start: null, endPos: 0, einfach: true, ajs, erstesAJ: ajs[0], firstSY: null, von: z.d1, bis: z.d2 };
    const neu = (aj, kw, sy, pos, jahrIdx, aktiv, nr) => {
      const zelle = { aj, kw, sy, pos, jahr: nr == null ? ajs[0] + jahrIdx : nr, jahrIndex: jahrIdx, aktiv, doppelt: false };
      info.wochen.push(zelle); info.map.set(aj + '_' + kw, zelle);
      return zelle;
    };
    if (!z.d1) {
      // Ohne Ausbildungsbeginn: drei volle Jahre KW 36–35 wie bisher
      ajs.forEach((aj, i) => {
        const jahr = { nr: aj, index: i, zellen: [], einfach: true, sy: null, von: null, bis: null };
        F.forEach((kw, k) => jahr.zellen.push(neu(aj, kw, null, i * 52 + k, i, true)));
        info.jahre.push(jahr);
      });
      info.endPos = info.wochen.length - 1;
      this._rasterMerken(schuelerId, sig, info);
      return info;
    }
    // Beginn: Woche des ersten Ausbildungstags (Sa/So → folgender Montag)
    const eff = new Date(z.d1.getFullYear(), z.d1.getMonth(), z.d1.getDate());
    if (eff.getDay() === 6) eff.setDate(eff.getDate() + 2); else if (eff.getDay() === 0) eff.setDate(eff.getDate() + 1);
    const firstSY = this._schuljahrBeginn(z.d1);
    const ident = (d) => { const w = this._isoWoche(d); const sy = w.kw >= 36 ? w.jahr : w.jahr - 1; return { aj: ajs[0] + (sy - firstSY), kw: w.kw, sy }; };
    const st = ident(eff);
    // Länge eines Schuljahres-Rasters: 53 Wochen, wenn das Kalenderjahr, in dem
    // es beginnt, eine KW 53 hat – sonst 52. Stelle einer Woche in ihrem Raster:
    // 36 → 0 … 52 → 16, (53 → 17,) 1 → 17 bzw. 18 … 35 → 51 bzw. 52
    const hat53 = (aj) => this.hatKW53(firstSY + (aj - ajs[0]));
    const laenge = (aj) => hat53(aj) ? 53 : 52;
    const stelle = (aj, kw) => kw >= 36 ? Math.min(kw, hat53(aj) ? 53 : 52) - 36 : kw + 16 + (hat53(aj) ? 1 : 0);
    const kwAn = (aj, i) => i <= 16 ? 36 + i : (hat53(aj) ? (i === 17 ? 53 : i - 17) : i - 16);
    const jahrAb = (aj) => { let n = 0; for (let a = st.aj; a < aj; a++) n += laenge(a); for (let a = aj; a < st.aj; a++) n -= laenge(a); return n; };
    const siS = stelle(st.aj, st.kw);
    const posVon = (aj, kw) => jahrAb(aj) + stelle(aj, kw) - siS;
    const en = ident(z.d2);
    let endPos = posVon(en.aj, en.kw);
    if (endPos < 0) endPos = 51;                             // Ende vor Beginn (Datenfehler): ein Jahr zeigen
    // Zeilen = Lehrjahre. Ein Schuljahres-Raster vor dem ersten Lehrjahr
    // (Vorlauf: Augustwochen bei Beginn 1.8., Frühjahr bei Beginn 1.3.) gehört
    // zur ersten Zeile, eines nach dem letzten (Restzeit im September) zur
    // letzten – dazwischen wechselt die Zeile mit dem Schuljahr in KW 36.
    let lj = null;
    try { lj = this._lehrjahrInfo(schuelerId); } catch(e) {}
    const ersteLJ = lj ? lj.erstesAJ : ajs[0];
    const letzteLJ = Math.max(ersteLJ, lj ? lj.letztesLJ : ajs[ajs.length - 1]);
    const ljVon = (aj) => Math.max(ersteLJ, Math.min(letzteLJ, lj ? lj.letztesLJ - (lj.rasterAnker - aj) : aj));
    const ljStart = ljVon(st.aj);
    const zeileVon = (aj) => Math.max(0, ljVon(aj) - ljStart);
    const letztePos = endPos;
    // Unterbrechungen (Wochen je 7 Tage ab Beginn der Unterbrechung, wie bisher)
    const pause = new Set();
    z.unterbrechungen.forEach(([von, bis]) => {
      const a = this._parseDate(von), b = this._parseDate(bis);
      if (!a || !b) return;
      const cur = new Date(a);
      while (cur <= b) { const i = ident(cur); pause.add(i.aj + '_' + i.kw); cur.setDate(cur.getDate() + 7); }
    });
    for (let pos = 0, aj = st.aj, i = siS; pos <= letztePos; pos++, i++) {
      if (i >= laenge(aj)) { aj++; i = 0; }
      if (aj > this.RASTER_JAHRE_MAX) break;                // Prüfregel der Tabelle: 0…6
      const kw = kwAn(aj, i);
      const jahrIdx = zeileVon(aj);
      if (!info.jahre[jahrIdx]) info.jahre[jahrIdx] = { nr: ljStart + jahrIdx, index: jahrIdx, zellen: [], einfach: false, sy: null, von: null, bis: null };
      const sy = firstSY + (aj - ajs[0]);
      info.jahre[jahrIdx].zellen.push(neu(aj, kw, sy, pos, jahrIdx, pos <= endPos && !pause.has(aj + '_' + kw), ljStart + jahrIdx));
    }
    info.jahre = info.jahre.filter(Boolean);
    info.jahre.forEach((j, i) => {
      // „einfach“ = die Zeile ist genau ein Schuljahr (KW 36 … 35)
      // (52 Wochen, in einem Jahr mit KW 53 sind es 53)
      const zLetzte = j.zellen[j.zellen.length - 1];
      j.einfach = j.zellen[0].kw === 36 && zLetzte.kw === 35 && zLetzte.aj === j.zellen[0].aj && j.zellen.length === laenge(zLetzte.aj);
      j.sy = j.einfach ? j.zellen[0].sy : null;
      // Wochen, deren KW-Nummer in der Zeile zweimal vorkommt (KW 31–35 bei
      // Beginn 1.8.: im Startjahr und am Ende des ersten Schuljahres) –
      // Beschriftungen nennen dann das Jahr dazu (kwText)
      const zahl = {};
      j.zellen.forEach(c => { zahl[c.kw] = (zahl[c.kw] || 0) + 1; });
      j.zellen.forEach(c => { c.doppelt = zahl[c.kw] > 1; });
      const erste = j.zellen[0], letzte = j.zellen[j.zellen.length - 1];
      j.von = i === 0 ? z.d1 : this._kwMontag(erste.kw, erste.sy);
      const so = this._kwMontag(letzte.kw, letzte.sy); so.setDate(so.getDate() + 6);
      j.bis = i === info.jahre.length - 1 && z.d2 < so ? z.d2 : so;
    });
    info.einfach = info.jahre.every(j => j.einfach);
    info.start = { aj: st.aj, kw: st.kw };
    info.endPos = endPos;
    info.firstSY = firstSY;
    info._ident = ident; info._posVon = posVon; info._nrVon = (aj) => ljStart + zeileVon(aj);
    this._rasterMerken(schuelerId, sig, info);
    return info;
  },
  // Zwischenspeicher je Azubi (Schlüssel: Beginn, Ende, Unterbrechungen, Raster) –
  // gedeckelt, damit Auswertungen über tausende Azubis keinen Speicher binden
  _rasterMerken(schuelerId, sig, info) {
    if (this._rasterCache.size >= 300) this._rasterCache.clear();
    this._rasterCache.set(schuelerId, { sig, info });
  },
  rasterJahre(schuelerId) { return this.rasterInfo(schuelerId).jahre; },
  // Nummer des Lehrjahres (Zeile), in dem eine gespeicherte Woche steht –
  // für alle Beschriftungen „AJ n“ (Bemerkung, Anschreiben, Fehltage je Jahr)
  jahrNr(schuelerId, aj, kw) {
    aj = parseInt(aj); kw = parseInt(kw);
    try {
      const info = this.rasterInfo(schuelerId);
      const zelle = this.rasterZelle(info, aj, kw);
      if (zelle) return zelle.jahr;
      if (!info._nrVon) return aj;
      const nrs = info.jahre.map(j => j.nr);
      return Math.max(nrs[0], Math.min(nrs[nrs.length - 1], info._nrVon(aj)));
    } catch(e) { return aj; }
  },
  // KW-Nummer für Beschriftungen: „33“, oder „33/2025“, wenn dieselbe KW in der
  // Zeile zweimal vorkommt (früher Beginn: Augustwochen des Startjahres und
  // des Folgejahres stehen beide im ersten Lehrjahr)
  kwText(schuelerId, aj, kw) {
    kw = parseInt(kw);
    try {
      const zelle = schuelerId ? this.rasterZelle(this.rasterInfo(schuelerId), aj, kw) : null;
      if (zelle) kw = zelle.kw;
      if (zelle && zelle.doppelt && zelle.sy != null) return `${kw}/${kw >= 36 ? zelle.sy : zelle.sy + 1}`;
    } catch(e) {}
    return String(kw);
  },
  // Anzeige-Zeilen eines Lehrjahres zu je 13 Wochen, spaltengleich über alle
  // Jahre: eine neue Zeile beginnt in KW 36, 49, 10 und 23. Ein früherer
  // Beginn steht als kurze erste Zeile rechtsbündig über KW 36 (versatz =
  // Spalte der ersten Woche). Rückgabe [{ zellen, versatz }].
  rasterZeilen(zellen, frei) {
    // Je Zeile: zellen, versatz (Spalte der ersten Woche), spalten[i] (Spalte
    // 0…12 der Zelle) und halb[i] (0 = ganzes Feld, 1 = linke, 2 = rechte
    // Hälfte). Die KW 53 – es gibt sie nur in Jahren mit 53 ISO-Wochen – teilt
    // sich das Feld mit der KW 52 davor: die Spalten bleiben über alle Jahre
    // gleich, keine Zeile hat 14 Felder.
    const out = [];
    if (frei) {   // lose Wochen (Einträge außerhalb der Ausbildungszeit): einfach je 13
      for (let i = 0; i < zellen.length; i += 13) {
        const teil = zellen.slice(i, i + 13);
        out.push({ zellen: teil, versatz: 0, spalten: teil.map((c, k) => k), halb: teil.map(() => 0) });
      }
      return out;
    }
    let akt = null;
    zellen.forEach(c => {
      const sp = Math.floor(this._kwSI(c.kw)) % 13;
      const vor = akt && akt.zellen.length ? akt.zellen[akt.zellen.length - 1] : null;
      if (c.kw === 53 && vor && vor.kw === 52 && vor.aj === c.aj) {
        akt.halb[akt.zellen.length - 1] = 1;
        akt.halb.push(2); akt.spalten.push(akt.spalten[akt.spalten.length - 1]); akt.zellen.push(c);
        return;
      }
      if (!akt || sp === 0 || akt.versatz + akt.felder >= 13) { akt = { zellen: [], versatz: sp, spalten: [], halb: [], felder: 0 }; out.push(akt); }
      akt.spalten.push(akt.versatz + akt.felder); akt.halb.push(0); akt.felder++;
      akt.zellen.push(c);
    });
    return out;
  },
  // Zelle der Woche, in der ein Datum liegt (null außerhalb des Rasters)
  rasterZelleAm(schuelerId, datum) {
    const d = datum instanceof Date ? datum : this._parseDate(datum);
    const info = this.rasterInfo(schuelerId);
    if (!d || !info._ident) return null;
    const i = info._ident(d);
    return info.map.get(i.aj + '_' + i.kw) || null;
  },
  // Kopfzeile eines Lehrjahres: ein volles Schuljahr (KW 36 … 35) heißt
  // „Schuljahr 2026/27 · 2. Lehrjahr“, eine Zeile mit früherem Beginn oder
  // früherem Ende „Ausbildungsjahr 1 · 01.08.2025 – 30.08.2026 · 1. Lehrjahr“
  rasterJahrLabel(schuelerId, jahr, ljInfo) {
    const fmt = d => d ? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}` : '';
    // Lehrjahr des Schuljahres-Rasters, das die meisten Wochen der Zeile stellt (bei Gleichstand das spätere)
    const je = {};
    jahr.zellen.forEach(c => { je[c.aj] = (je[c.aj] || 0) + 1; });
    const haupt = Object.keys(je).map(Number).sort((a, b) => (je[b] - je[a]) || (b - a))[0];
    let lj = '';
    try { lj = this.lehrjahrLabel(schuelerId, haupt, ljInfo || this._lehrjahrInfo(schuelerId)); } catch(e) {}
    if (jahr.einfach) return { titel: jahr.sy ? `Schuljahr ${jahr.sy}/${String(jahr.sy + 1).slice(-2)}` : `Ausbildungsjahr ${jahr.nr}`, zusatz: lj, zeitraum: '', lehrjahr: lj, schuljahr: jahr.sy ? `${jahr.sy}/${String(jahr.sy + 1).slice(-2)}` : '' };
    const zeitraum = jahr.von && jahr.bis ? `${fmt(jahr.von)} – ${fmt(jahr.bis)}` : '';
    return { titel: `Ausbildungsjahr ${jahr.nr}`, zusatz: [zeitraum, lj].filter(Boolean).join(' · '), zeitraum, lehrjahr: lj, schuljahr: '' };
  },
  // Wochen MIT Inhalt, die in keiner Zeile stehen (vor dem Beginn oder nach dem
  // Ende laut Stammdaten – z.B. nach einer Korrektur des Ausbildungsbeginns):
  // werden gezeigt, nie versteckt
  rasterWaisen(schuelerId, kwRows) {
    const info = this.rasterInfo(schuelerId);
    const rows = kwRows || this.query('SELECT * FROM kw_status WHERE schueler_id=?', [schuelerId]);
    return rows.filter(r => !this.rasterZelle(info, r.ausbildungsjahr, r.kalenderwoche)
        && (r.maengel_codes || r.behobene_codes || r.fehltage || r.bemerkung))
      .sort((a, b) => (a.ausbildungsjahr - b.ausbildungsjahr) || (this._kwSI(a.kalenderwoche) - this._kwSI(b.kalenderwoche)));
  },
  // Fehltage je Ausbildungsjahr (Zeile): { nr: summe }, Wochen außerhalb unter 'x'
  rasterFehltage(schuelerId) {
    const info = this.rasterInfo(schuelerId);
    const je = {};
    info.jahre.forEach(j => { je[j.nr] = 0; });
    this.query('SELECT ausbildungsjahr, kalenderwoche, fehltage FROM kw_status WHERE schueler_id=? AND fehltage > 0', [schuelerId]).forEach(r => {
      const zelle = this.rasterZelle(info, r.ausbildungsjahr, r.kalenderwoche);
      const k = zelle ? zelle.jahr : 'x';
      je[k] = (je[k] || 0) + (r.fehltage || 0);
    });
    return je;
  },

  // ── Klasse an der Berufsschule (frei eingetragen, je Azubi) ──
  // Die Klassen der Stammdaten (klasse_id) sind je Schule, Jahrgang und
  // Fachrichtung eindeutig. An der Schule selbst gibt es aber z.B. drei
  // GaLaBau-Klassen, oder Produktionsgärtner mehrerer Fachrichtungen sitzen
  // in einer Klasse. Dafür trägt jeder Azubi ein freies Feld (schulklasse),
  // das in der Übersicht der Durchsicht eingetragen, gruppiert und sortiert wird.
  SCHULKLASSE_MAX: 24,
  schulklasseNormal(wert) { return String(wert == null ? '' : wert).replace(/\s+/g, ' ').trim().slice(0, this.SCHULKLASSE_MAX); },
  // Setzt die Klasse für einen oder mehrere Azubis; liefert die Zahl der geänderten
  setSchulklasse(ids, wert) {
    const w = this.schulklasseNormal(wert);
    let n = 0;
    (Array.isArray(ids) ? ids : [ids]).forEach(id => {
      const alt = this.scalar('SELECT COALESCE(schulklasse,\'\') FROM schueler WHERE id=?', [id]);
      if (alt == null || alt === w) return;
      this.run('UPDATE schueler SET schulklasse=? WHERE id=?', [w, id]);
      n++;
    });
    return n;
  },
  // ── Vorlage des Berichtshefts je Durchsicht (Nov. 2026) ──
  // kontrollergebnisse.heft_form: '' = Papier (wie bisher) | 'digital' = digital
  // vorgelegt (Gerät am Termin oder PDF per E-Mail) | 'digital_offen' = wird
  // digital nachgereicht. heft_notiz = kurze interne Notiz für die Übersicht
  // (nicht auf dem Bogen, nicht an den Betrieb). Kein Datei-Upload ins Tool.
  HEFT_FORMEN: [['', 'Papier'], ['digital', 'digital'], ['digital_offen', 'wird digital nachgereicht']],
  HEFT_NOTIZ_MAX: 120,
  heftForm(wert) { const w = String(wert || ''); return this.HEFT_FORMEN.some(f => f[0] === w) ? w : ''; },
  heftFormLabel(wert, lang) {
    const w = this.heftForm(wert);
    if (lang) return w === 'digital' ? 'digital vorgelegt' : w === 'digital_offen' ? 'wird digital nachgereicht' : 'Papier';
    return (this.HEFT_FORMEN.find(f => f[0] === w) || this.HEFT_FORMEN[0])[1];
  },
  heftNotizNormal(text) { return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, this.HEFT_NOTIZ_MAX); },
  // Setzt die Vorlage-Form für einen oder mehrere Azubis eines Termins (natürlicher
  // Schlüssel Termin + Azubi, eigene Anweisung – ein Rechner mit älterem
  // Programmstand überspringt sie, ohne etwas anderes zu verlieren). Liefert die Zahl der geänderten.
  setHeftForm(terminId, ids, wert, pruefer) {
    const w = this.heftForm(wert);
    let n = 0;
    (Array.isArray(ids) ? ids : [ids]).forEach(sid => {
      const alt = this.query("SELECT COALESCE(heft_form,'') AS f FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?", [terminId, sid])[0];
      if (!alt || alt.f === w) return;
      this.run("UPDATE kontrollergebnisse SET heft_form=?, geaendert_von=? WHERE kontrolltermin_id=? AND schueler_id=?", [w, pruefer || this.currentUser || '', terminId, sid]);
      n++;
    });
    return n;
  },
  setHeftNotiz(terminId, sid, text) {
    const t = this.heftNotizNormal(text);
    const alt = this.query("SELECT COALESCE(heft_notiz,'') AS n FROM kontrollergebnisse WHERE kontrolltermin_id=? AND schueler_id=?", [terminId, sid])[0];
    if (!alt || alt.n === t) return false;
    this.run('UPDATE kontrollergebnisse SET heft_notiz=? WHERE kontrolltermin_id=? AND schueler_id=?', [t, terminId, sid]);
    return true;
  },
  // Hat der Azubi sein Heft zuletzt digital vorgelegt? Dann steht die nächste
  // Durchsicht gleich auf „digital“ (letzte bewertete Durchsicht außer diesem Termin)
  heftZuletztDigital(sid, ohneTerminId) {
    const f = this.scalar(`SELECT COALESCE(ke.heft_form,'') FROM kontrollergebnisse ke JOIN kontrolltermine kt ON kt.id=ke.kontrolltermin_id
      WHERE ke.schueler_id=? AND ke.kontrolltermin_id != ? AND ke.ergebnis != '' ORDER BY kt.geplant_datum DESC, ke.id DESC LIMIT 1`, [sid, ohneTerminId || -1]);
    return f === 'digital' || f === 'digital_offen';
  },
  // Hinweis in den Ankündigungen (Platzhalter {digital_hinweis}); Einstellung
  // `digital_hinweis`: nicht gesetzt = Standard, leer gespeichert = kein Hinweis
  DIGITAL_HINWEIS_STANDARD: 'Wird das Berichtsheft elektronisch geführt, kann es auch digital vorgelegt werden: am Termin auf einem eigenen Gerät (Tablet, Laptop) oder vorab als PDF per E-Mail an {antwort_email}. Auch digital muss es vollständig geführt und von Auszubildender/Auszubildendem und Ausbilderin/Ausbilder abgezeichnet sein.',
  digitalHinweisRoh() {
    const r = this.query("SELECT wert FROM einstellungen WHERE schluessel='digital_hinweis'")[0];
    return r ? String(r.wert || '') : this.DIGITAL_HINWEIS_STANDARD;
  },
  digitalHinweis() {
    const roh = this.digitalHinweisRoh().trim();
    if (!roh) return '';
    const adr = (this.antwortEmail ? this.antwortEmail() : '') || this.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_email'") || '';
    // ohne Adresse entfällt der Zusatz „an …“ sauber
    return adr ? roh.replace(/\{antwort_email\}/g, adr) : roh.replace(/\s*(per E-Mail )?an \{antwort_email\}/g, (m, p) => p ? ' per E-Mail' : '');
  },
  digitalHinweisSetzen(text) {
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (t === this.DIGITAL_HINWEIS_STANDARD) this.run("DELETE FROM einstellungen WHERE schluessel='digital_hinweis'");
    else this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('digital_hinweis',?)", [t]);
  },

  // Vorschläge: Klassen, die an denselben Berufsschulen schon eingetragen sind
  schulklassenVorschlaege(schuelerListe) {
    const eigene = (schuelerListe || []).map(s => this.schulklasseNormal(s.schulklasse)).filter(Boolean);
    let weitere = [];
    try {
      const klassenIds = [...new Set((schuelerListe || []).map(s => s.klasse_id).filter(Boolean))];
      if (klassenIds.length) {
        weitere = this.query(`SELECT DISTINCT s.schulklasse AS k FROM schueler s JOIN klassen kl ON s.klasse_id=kl.id
          WHERE COALESCE(s.schulklasse,'') != '' AND kl.berufsschule_id IN (SELECT berufsschule_id FROM klassen WHERE id IN (${klassenIds.map(() => '?').join(',')}))`, klassenIds).map(r => r.k);
      }
    } catch(e) {}
    return [...new Set([...eigene, ...weitere])].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  },

  // ── Änderungs-Logbuch (für IBYKUS-Nachtrag) ──
  IBYKUS_FELDER: ['nachname','vorname','ausbildungsbeginn','ausbildungsende','ausbildungsstaette','fachrichtung_id','klasse_id','jahrgang_id','betrieb_id','status','aktiv','ap_zugelassen','ap_bestanden','zwischenpruefung','zustaendiges_amt','landesfachklasse','inaktiv_datum','inaktiv_grund'],
  logChange(schuelerId, feld, alterWert, neuerWert, aktion) {
    if (String(alterWert) === String(neuerWert)) return;
    const s = this.query('SELECT nachname, vorname FROM schueler WHERE id=?', [schuelerId])[0];
    const name = s ? `${s.nachname}, ${s.vorname}` : `ID ${schuelerId}`;
    const bearbeiter = (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || '';
    const ibykusRelevant = this.IBYKUS_FELDER.includes(feld) ? 1 : 0;
    this.run("INSERT OR IGNORE INTO aenderungslog (schueler_id, schueler_name, feld, alter_wert, neuer_wert, aktion, bearbeiter, ibykus_relevant) VALUES (?,?,?,?,?,?,?,?)",
      [schuelerId, name, feld, String(alterWert ?? ''), String(neuerWert ?? ''), aktion || 'geaendert', bearbeiter, ibykusRelevant]);
  },

  // ── Ampel-System: Azubi-Status auf Basis der letzten Kontrolle ──
  // Returns {color:'green'|'yellow'|'red'|'gray', icon:'<span style="color:var(--clr-green)">●</span>'|'<span style="color:var(--clr-amber)">◐</span>'|'<span style="color:var(--clr-red)">◆</span>'|'<span style="color:var(--clr-sage-light)">○</span>', label:'...', prevErgebnis:'...', wvOffen:bool}
  getSchuelerAmpel(schuelerId) {
    const lastKE = this.query(`SELECT ke.ergebnis, ke.kontrolltermin_id, kt.geplant_datum
      FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
      WHERE ke.schueler_id=? AND ke.ergebnis != '' ORDER BY kt.geplant_datum DESC LIMIT 1`, [schuelerId]);
    const wvOffen = this.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig')", [schuelerId]) > 0;
    const offeneMaengel = this.scalar("SELECT COUNT(*) FROM kw_status WHERE schueler_id=? AND maengel_codes != '' AND maengel_codes != 'H'", [schuelerId]) || 0;

    if (!lastKE.length) return { color: 'gray', icon: '<span style="color:var(--clr-sage-light)">○</span>', label: 'Noch nie kontrolliert', prevErgebnis: '', wvOffen, offeneMaengel };
    const e = lastKE[0].ergebnis;
    if (e === 'in_ordnung' && !wvOffen && offeneMaengel === 0) {
      return { color: 'green', icon: '<span style="color:var(--clr-green)">●</span>', label: 'Letzte Kontrolle OK', prevErgebnis: e, wvOffen, offeneMaengel };
    }
    // Mangel-Ergebnis, aber Wiedervorlage mit Nachweis erledigt und keine
    // offenen Mängel mehr → nachgewiesen (zählt wie „in Ordnung")
    if (e !== 'in_ordnung' && !wvOffen && offeneMaengel === 0) {
      const nachweis = this.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status='erledigt' AND (erledigt_bemerkung LIKE 'Nachweis%' OR erledigt_bemerkung LIKE 'Automatisch erledigt%')", [schuelerId]) || 0;
      if (nachweis) return { color: 'green', icon: '<span style="color:var(--clr-green)">◉</span>', label: 'Mängel behoben / nachgewiesen', prevErgebnis: e, wvOffen, offeneMaengel, nachgewiesen: true };
    }
    if (e === 'nachholung_naechste_durchsicht' || e === 'sachberichte_wetter_email' || e === 'berichte_bis_termin_email') {
      return { color: 'yellow', icon: '<span style="color:var(--clr-amber)">◐</span>', label: 'Nachholung/E-Mail nötig', prevErgebnis: e, wvOffen, offeneMaengel };
    }
    if (e === 'persoenliche_vorlage_rp' || e === 'post_an_rp' || wvOffen) {
      return { color: 'red', icon: '<span style="color:var(--clr-red)">◆</span>', label: 'Eskalation / WV offen', prevErgebnis: e, wvOffen, offeneMaengel };
    }
    return { color: 'yellow', icon: '<span style="color:var(--clr-amber)">◐</span>', label: 'Mängel vorhanden', prevErgebnis: e, wvOffen, offeneMaengel };
  },

  // ── Wiederholungstäter-Erkennung ──
  // Returns {count:N, codes:['D','A',...], isRepeat:bool, suggestion:'...'}
  getWiederholungstaeter(schuelerId) {
    // Get all past kontrollergebnisse with issues
    const history = this.query(`SELECT ke.ergebnis, ke.kontrolltermin_id
      FROM kontrollergebnisse ke JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
      WHERE ke.schueler_id=? AND ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung'
      ORDER BY kt.geplant_datum DESC`, [schuelerId]);
    // Get recurring mängel codes
    const allCodes = this.query(`SELECT maengel_codes FROM kw_status WHERE schueler_id=? AND maengel_codes != ''`, [schuelerId]);
    const codeCount = {};
    allCodes.forEach(r => r.maengel_codes.split(',').filter(Boolean).forEach(c => { if (c !== 'H') codeCount[c] = (codeCount[c]||0) + 1; }));
    const recurring = Object.entries(codeCount).filter(([c, n]) => n >= 3).map(([c]) => c).sort();

    const isRepeat = history.length >= 2;
    let suggestion = '';
    if (history.length >= 3) suggestion = 'Persönliche Vorlage im RP empfohlen (3+ Beanstandungen)';
    else if (history.length === 2) suggestion = 'Erneute Beanstandung – engere Begleitung empfohlen';

    return { count: history.length, codes: recurring, isRepeat, suggestion, codeCount };
  },

  // ── Vorheriges Ergebnis als Template laden ──
  getPreviousKETemplate(schuelerId, currentTerminId) {
    const prev = this.query(`SELECT ke.* FROM kontrollergebnisse ke
      JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
      WHERE ke.schueler_id=? AND ke.kontrolltermin_id != ? AND ke.ergebnis != ''
      ORDER BY kt.geplant_datum DESC LIMIT 1`, [schuelerId, currentTerminId]);
    return prev.length ? prev[0] : null;
  },

  // ── Pflichtteile des Berichtshefts in der Reihenfolge des Registers ──
  // art 'pflicht' = muss im Heft sein · 'hinweis' = informativ; zul = zählt für
  // die Berichtsheft-Voraussetzung der Zulassung (§ 43 Abs. 1 Nr. 2 BBiG).
  // Teil 1.4 ist Pflicht, aber NICHT zulassungsrelevant (Vorgabe Nov. 2026).
  PFLICHT_TEILE: [
    { nr: '1.1', feld: 'p_1_1_ausbildungsplan', titel: 'Ausbildungsplan', art: 'pflicht', zul: true },
    { nr: '1.2', feld: 'f_1_2_vertragliche_regelungen', titel: 'Zusatzvereinbarung Berichtsheftführung', art: 'hinweis', zul: false },
    { nr: '1.4', feld: 'p_1_4_auszubildende', titel: 'Der/die Auszubildende', art: 'pflicht', zul: false },
    { nr: '1.5', feld: 'p_1_5_bescheinigungen', titel: 'Bescheinigungen ÜBA', art: 'pflicht', zul: true },
    { nr: '1.6', feld: 'f_1_6_ausbildungsbetrieb', titel: 'Ausbildungsbetrieb / Skizze', art: 'hinweis', zul: false },
  ],
  // Auswahlwerte je Feld: [wert, Beschriftung]. Gespeichert bleiben die
  // bisherigen Werte ('ja', 'nein', 'nicht_vorhanden'); neu sind 'unterschrift'
  // (1.4) und 'skizze' (1.6). Bei 1.1 heißt ein altes 'nein' „nicht vorhanden“.
  PFLICHT_OPTIONEN: {
    p_1_1_ausbildungsplan: [['ja', 'vorhanden'], ['nicht_vorhanden', 'nicht vorhanden']],
    p_1_1_gefuehrt: [['ja', 'geführt'], ['nein', 'nicht geführt']],
    p_1_1_unterschrift: [['ja', 'unterschrieben'], ['nein', 'Unterschrift fehlt']],
    f_1_2_vertragliche_regelungen: [['ja', 'Ja'], ['nein', 'Nein'], ['nicht_vorhanden', 'Nicht vorhanden']],
    p_1_4_auszubildende: [['ja', 'geführt'], ['nein', 'nicht geführt'], ['unterschrift', 'Unterschrift fehlt'], ['nicht_vorhanden', 'nicht vorhanden']],
    zusammenstellung: [['ja', 'geführt'], ['nein', 'nicht geführt'], ['nicht_vorhanden', 'nicht vorhanden']],
    f_1_6_ausbildungsbetrieb: [['ja', 'geführt'], ['nein', 'nicht geführt'], ['skizze', 'Skizze nicht vorhanden'], ['nicht_vorhanden', 'alles nicht vorhanden']],
  },
  // Wert, wie ihn die Auswahl zeigt (Altwerte abgebildet)
  pflichtWert(feld, wert) {
    const w = String(wert || '');
    if (feld === 'p_1_1_ausbildungsplan' && w === 'nein') return 'nicht_vorhanden';
    return w;
  },
  pflichtLabel(feld, wert) {
    const w = this.pflichtWert(feld, wert);
    const o = (this.PFLICHT_OPTIONEN[feld] || []).find(x => x[0] === w);
    return o ? o[1] : (w ? w : '–');
  },
  // 'gut' | 'mangel' | 'teil' | '' – für Farbe in Auswahl und Bogen
  pflichtStufe(feld, wert) {
    const w = this.pflichtWert(feld, wert);
    if (!w) return '';
    if (w === 'ja') return 'gut';
    return (w === 'unterschrift' || w === 'skizze') ? 'teil' : 'mangel';
  },
  // Teil 1.5: EINE Auswahl „Zusammenstellung“ (geführt / nicht geführt / nicht
  // vorhanden) über den beiden Spalten p_1_5_bescheinigungen (Seite da?) und
  // p_1_5_gefuehrt (geführt?) – die Zahl der Bescheinigungen steht daneben.
  zusammenstellung(ke) {
    const k = ke || {};
    if (this.pflichtFehlt(k.p_1_5_bescheinigungen)) return 'nicht_vorhanden';
    if (k.p_1_5_gefuehrt === 'nein') return 'nein';
    return k.p_1_5_bescheinigungen === 'ja' ? 'ja' : '';
  },
  // → { p_1_5_bescheinigungen, p_1_5_gefuehrt } zu einem Wert der Auswahl
  zusammenstellungFelder(wert) {
    if (wert === 'ja') return { p_1_5_bescheinigungen: 'ja', p_1_5_gefuehrt: 'ja' };
    if (wert === 'nein') return { p_1_5_bescheinigungen: 'ja', p_1_5_gefuehrt: 'nein' };
    if (wert === 'nicht_vorhanden') return { p_1_5_bescheinigungen: 'nicht_vorhanden', p_1_5_gefuehrt: '' };
    return { p_1_5_bescheinigungen: '', p_1_5_gefuehrt: '' };
  },

  // ── Automatische Sätze zu den Pflichtteilen (Nov. 2026: kurz in Bemerkung
  //  und Bogen, ausformuliert in E-Mails und Briefen). Je Feld und Zustand:
  //  'fehlt' (nein / nicht vorhanden), 'nein' (nicht geführt), 'unterschrift',
  //  'skizze'. Jeder Satz steht auf einer EIGENEN Zeile der Bemerkung, damit er
  //  sich sauber wieder entfernen lässt; von Hand geänderte Fassungen bleiben.
  HINWEISE_KURZ: {
    p_1_1_ausbildungsplan: { fehlt: '1.1 Ausbildungsplan fehlt.' },
    p_1_1_gefuehrt: { nein: '1.1 Ausbildungsplan wird nicht geführt.' },
    p_1_1_unterschrift: { nein: '1.1 Ausbildungsplan: Unterschrift fehlt.' },
    p_1_4_auszubildende: { nein: '1.4 Angaben zur/zum Auszubildenden nicht ausgefüllt.', unterschrift: '1.4 Angaben zur/zum Auszubildenden: Unterschrift fehlt.', fehlt: '1.4 Angaben zur/zum Auszubildenden fehlen.' },
    p_1_5_bescheinigungen: { fehlt: '1.5 Zusammenstellung der ÜBA-Bescheinigungen fehlt.' },
    p_1_5_gefuehrt: { nein: '1.5 Zusammenstellung der ÜBA-Bescheinigungen wird nicht geführt.' },
    f_1_6_ausbildungsbetrieb: { nein: '1.6 Angaben zum Ausbildungsbetrieb nicht ausgefüllt.', skizze: '1.6 Betriebsskizze fehlt.', fehlt: '1.6 Angaben zum Ausbildungsbetrieb und Betriebsskizze fehlen.' },
  },
  HINWEISE_MAIL: {
    p_1_1_ausbildungsplan: { fehlt: 'Der individuelle Ausbildungsplan (Teil 1.1) fehlt im Berichtsheft. Bitte legen Sie ihn bei – unterschrieben von Ausbildungsbetrieb und Auszubildender/Auszubildendem.' },
    p_1_1_gefuehrt: { nein: 'Der individuelle Ausbildungsplan (Teil 1.1) wird nicht geführt. Bitte kreuzen Sie die vermittelten Ausbildungsinhalte laufend an.' },
    p_1_1_unterschrift: { nein: 'Im individuellen Ausbildungsplan (Teil 1.1) fehlen Unterschriften. Bitte unterschreiben Sie ihn als Ausbildungsbetrieb und als Auszubildende/r.' },
    p_1_4_auszubildende: {
      nein: 'Das Blatt „Der/die Auszubildende“ (Teil 1.4) ist nicht ausgefüllt. Bitte tragen Sie die Angaben nach.',
      unterschrift: 'Auf dem Blatt „Der/die Auszubildende“ (Teil 1.4) fehlt die Unterschrift. Bitte holen Sie sie nach.',
      fehlt: 'Das Blatt „Der/die Auszubildende“ (Teil 1.4) fehlt im Berichtsheft. Bitte fügen Sie es ausgefüllt bei.' },
    p_1_5_bescheinigungen: { fehlt: 'Die Zusammenstellung der Bescheinigungen über die überbetriebliche Ausbildung (Teil 1.5) fehlt. Bitte fügen Sie sie zusammen mit den Bescheinigungen dem Berichtsheft bei.' },
    p_1_5_gefuehrt: { nein: 'Die Zusammenstellung der Bescheinigungen über die überbetriebliche Ausbildung (Teil 1.5) wird nicht geführt. Bitte ergänzen Sie sie nach jedem Lehrgang.' },
    f_1_6_ausbildungsbetrieb: {
      nein: 'Die Angaben zum Ausbildungsbetrieb (Teil 1.6) sind nicht ausgefüllt. Bitte tragen Sie sie nach.',
      skizze: 'Die Betriebsskizze (Teil 1.6) fehlt. Bitte ergänzen Sie sie.',
      fehlt: 'Die Angaben zum Ausbildungsbetrieb und die Betriebsskizze (Teil 1.6) fehlen. Bitte ergänzen Sie beides.' },
  },
  // Frühere lange Fassungen – nur noch zum Erkennen: sie gelten weiter als
  // automatische Zeile (gehen also nicht als „eigene Bemerkung“ an den Betrieb)
  // und werden beim nächsten Nachziehen durch die kurze Fassung ersetzt
  HINWEISE_ALT: {
    p_1_1_gefuehrt: ['Individueller Ausbildungsplan (1.1): vorhanden, wird aber nicht geführt. Die vermittelten Ausbildungsinhalte sind während der gesamten Ausbildung laufend im Ausbildungsplan anzukreuzen.'],
    p_1_1_unterschrift: ['Individueller Ausbildungsplan (1.1): Unterschrift fehlt. Der Ausbildungsplan ist von Ausbildungsbetrieb und Auszubildender/Auszubildendem zu unterschreiben.'],
    p_1_5_gefuehrt: ['Zusammenstellung der Bescheinigungen (1.5): wird nicht geführt. Die Übersicht ist laufend zu führen und nach jeder überbetrieblichen Ausbildungsmaßnahme zu ergänzen.'],
    p_1_1_ausbildungsplan: ['Individueller Ausbildungsplan (1.1) fehlt. Der Ausbildungsplan ist Anlage zum Ausbildungsvertrag, von Betrieb und Azubi zu unterschreiben und dem Berichtsheft beizufügen.'],
    p_1_4_auszubildende: ['Angaben zum/zur Auszubildenden (1.4) fehlen – Personalbogen ausfüllen.'],
    p_1_5_bescheinigungen: ['Zusammenstellung der Bescheinigungen (1.5) fehlt. Die Bescheinigungen der überbetrieblichen Ausbildung sind zusammenzustellen und dem Berichtsheft beizufügen.'],
    f_1_6_ausbildungsbetrieb: ['Angaben zum Ausbildungsbetrieb / Betriebsskizze (1.6) fehlen – bitte ergänzen.'],
  },
  // Die bisherigen Namen bleiben als Sicht auf die kurzen Sätze
  get HINWEISE_NICHT_GEFUEHRT() {
    const k = this.HINWEISE_KURZ;
    return { p_1_1_gefuehrt: k.p_1_1_gefuehrt.nein, p_1_1_unterschrift: k.p_1_1_unterschrift.nein, p_1_5_gefuehrt: k.p_1_5_gefuehrt.nein };
  },
  get HINWEISE_PFLICHT_FEHLT() {
    const k = this.HINWEISE_KURZ;
    return { p_1_1_ausbildungsplan: k.p_1_1_ausbildungsplan.fehlt, p_1_4_auszubildende: k.p_1_4_auszubildende.fehlt, p_1_5_bescheinigungen: k.p_1_5_bescheinigungen.fehlt, f_1_6_ausbildungsbetrieb: k.f_1_6_ausbildungsbetrieb.fehlt };
  },
  // ── Mängel-Codes im Raster → was nachzuholen ist (Stamm; die betroffenen
  //    Wochen kommen in Klammern dahinter) ──
  HINWEISE_CODES: {
    A: 'Unterschriften des/der Auszubildenden nachholen',
    B: 'Unterschriften des Ausbilders / der Ausbilderin nachholen',
    C: 'Berufsschul-/ÜBA-Themen nachtragen',
    D: 'Wetterangaben nachtragen',
    E: 'Lückenhafte Tagesberichte vervollständigen',
    F: 'Fehlende Tagesberichte nachholen',
    G: 'Datum / Kalenderwoche berichtigen',
  },
  // Frühere Wortlaute der Code-Sätze – nur zum Erkennen: sie gelten weiter als
  // automatische Zeile und werden beim nächsten Nachziehen durch die aktuelle
  // Fassung ersetzt (Dez. 2026: Code C gilt auch für Themen der
  // überbetrieblichen Ausbildung, vorher „Berufsschulthemen nachtragen“)
  HINWEISE_CODES_ALT: {
    C: ['Berufsschulthemen nachtragen'],
  },
  // Feste Reihenfolge der automatischen Zeilen am Ende der Bemerkung
  HINWEISE_REIHENFOLGE: ['p_1_1_ausbildungsplan', 'p_1_1_gefuehrt', 'p_1_1_unterschrift', 'p_1_4_auszubildende', 'p_1_5_bescheinigungen', 'p_1_5_gefuehrt', 'f_1_6_ausbildungsbetrieb', 'A', 'B', 'C', 'D', 'E', 'F', 'G'],
  autoHinweisStamm(key) {
    return this.autoHinweisStaemme(key)[0] || null;
  },
  // Alle Sätze, an denen eine automatische Zeile zu `key` erkannt wird:
  // die aktuellen kurzen Fassungen (je Zustand) und die früheren langen
  autoHinweisStaemme(key) {
    if (this.HINWEISE_CODES[key]) return [this.HINWEISE_CODES[key], ...((this.HINWEISE_CODES_ALT || {})[key] || [])];
    return [...Object.values(this.HINWEISE_KURZ[key] || {}), ...(this.HINWEISE_ALT[key] || [])];
  },
  // Unterpunkt → Hauptpunkt. Fehlt der Hauptpunkt („nein“ / „nicht vorhanden“),
  // sagt sein Satz schon alles: die Sätze der Unterpunkte entfallen dann, damit
  // nichts doppelt (oder widersprüchlich: „fehlt“ + „vorhanden, aber …“) steht.
  HINWEISE_HAUPTPUNKT: {
    p_1_1_gefuehrt: 'p_1_1_ausbildungsplan',
    p_1_1_unterschrift: 'p_1_1_ausbildungsplan',
    p_1_5_gefuehrt: 'p_1_5_bescheinigungen',
  },
  // Alle Pflichtteil-Felder mit automatischem Satz, in Anzeige-Reihenfolge
  HINWEIS_PFLICHT_FELDER: ['p_1_1_ausbildungsplan', 'p_1_1_gefuehrt', 'p_1_1_unterschrift', 'p_1_4_auszubildende', 'p_1_5_bescheinigungen', 'p_1_5_gefuehrt', 'f_1_6_ausbildungsbetrieb'],
  pflichtFehlt(wert) { return wert === 'nein' || wert === 'nicht_vorhanden'; },
  // Unterpunkte eines Hauptpunkts (leer, wenn das Feld kein Hauptpunkt ist)
  hinweisUnterpunkte(feld) {
    return Object.keys(this.HINWEISE_HAUPTPUNKT).filter(k => this.HINWEISE_HAUPTPUNKT[k] === feld);
  },
  // Automatische Zeile zu einem Pflichtteil-Wert (null = keine) – EIN Feld für
  // sich, ohne Blick auf den Hauptpunkt (dafür: autoHinweisePflicht)
  // art 'mail' = ausformulierte Fassung für E-Mails und Briefe
  autoHinweisPflicht(feld, wert, art) {
    const v = this._hinweisVariante(feld, wert);
    if (!v) return null;
    const mail = art === 'mail' && this.HINWEISE_MAIL[feld] && this.HINWEISE_MAIL[feld][v];
    return mail || this.HINWEISE_KURZ[feld][v];
  },
  // Zustand eines Werts: 'fehlt' | 'nein' | 'unterschrift' | 'skizze' | null
  _hinweisVariante(feld, wert) {
    const k = this.HINWEISE_KURZ[feld];
    if (!k || !wert || wert === 'ja') return null;
    if (wert === 'nicht_vorhanden') return k.fehlt ? 'fehlt' : null;
    if (wert === 'nein') return k.nein ? 'nein' : (k.fehlt ? 'fehlt' : null);
    return k[wert] ? wert : null;
  },
  // Automatische Zeilen zu den Pflichtteilen EINES Kontrollergebnisses:
  // { feld: zeile | null } für `felder` (Vorgabe: alle). Ein Unterpunkt liefert
  // null, solange sein Hauptpunkt fehlt – so entsteht nie eine Doppelung.
  autoHinweisePflicht(ke, felder, art) {
    const neu = {};
    (felder || this.HINWEIS_PFLICHT_FELDER).forEach(f => {
      const haupt = this.HINWEISE_HAUPTPUNKT[f];
      neu[f] = haupt && this.pflichtFehlt((ke || {})[haupt]) ? null : this.autoHinweisPflicht(f, (ke || {})[f], art);
    });
    return neu;
  },
  // Felder, deren Zeilen beim Speichern von `feld` neu zu setzen sind: ein
  // Hauptpunkt nimmt seine Unterpunkte mit (fehlt er, verschwinden ihre Sätze;
  // ist er wieder da, kommen sie nach ihrem Wert zurück), ein Unterpunkt nur sich
  hinweisFamilie(feld) {
    return [feld, ...this.hinweisUnterpunkte(feld)];
  },
  // Bemerkung ohne Doppelungen: Sätze von Unterpunkten, deren Hauptpunkt fehlt,
  // fallen heraus (Altbestand aus der Zeit vor der Regel). Entfernt nur.
  bemerkungOhneDoppelungen(bemerkung, ke) {
    const weg = {};
    Object.keys(this.HINWEISE_HAUPTPUNKT).forEach(k => { if (this.pflichtFehlt((ke || {})[this.HINWEISE_HAUPTPUNKT[k]])) weg[k] = null; });
    if (!Object.keys(weg).length) return String(bemerkung || '');
    const vorher = String(bemerkung || '');
    if (!vorher.split('\n').some(z => { const k = this._autoZeileKey(z); return k && k in weg; })) return vorher;
    return this.bemerkungMitAutoZeilen(vorher, weg);
  },
  // Erkennt eine automatische Zeile: genau der Stamm oder Stamm + „ (…)“.
  // Von Hand veränderte Sätze gelten als eigener Text und bleiben stehen.
  _autoZeileKey(zeile) {
    const z = String(zeile || '').trim();
    if (!z) return null;
    for (const k of this.HINWEISE_REIHENFOLGE) {
      for (const st of this.autoHinweisStaemme(k)) {
        if (z === st || (z.startsWith(st + ' (') && z.endsWith(')'))) return k;
      }
    }
    return null;
  },
  // Bemerkung mit automatischen Zeilen: `neu` = { key: zeile | null } – nur
  // diese Schlüssel werden ersetzt bzw. entfernt; andere automatische Zeilen
  // bleiben (eine vom Nutzer gelöschte kommt so nicht zurück). Alle
  // automatischen Zeilen stehen in fester Reihenfolge hinter dem eigenen Text.
  bemerkungMitAutoZeilen(bemerkung, neu) {
    const eigene = [], auto = {};
    String(bemerkung || '').split('\n').forEach(z => {
      const k = this._autoZeileKey(z);
      if (k) auto[k] = z.trim(); else eigene.push(z);
    });
    Object.keys(neu || {}).forEach(k => { if (neu[k]) auto[k] = neu[k]; else delete auto[k]; });
    let text = eigene.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    this.HINWEISE_REIHENFOLGE.forEach(k => { if (auto[k]) text = text ? text + '\n' + auto[k] : auto[k]; });
    return text;
  },
  // Bemerkung passend zum Wert: bei 'nein' Hinweis anhängen (genau einmal),
  // sonst einen vorhandenen Hinweis entfernen
  bemerkungMitHinweis(bemerkung, feld, wert) {
    if (!this.HINWEISE_KURZ[feld] || !this.HINWEISE_KURZ[feld].nein || this.HINWEISE_KURZ[feld].fehlt) return String(bemerkung || '');
    return this.bemerkungMitAutoZeilen(bemerkung, { [feld]: this.autoHinweisPflicht(feld, wert) });
  },
  // Zeile zu einem Mängel-Code: Stamm + betroffene Wochen (offene Mängel des
  // Azubis über alle Raster – was noch nachzuholen ist)
  autoHinweisCode(schuelerId, code) {
    if (!this.HINWEISE_CODES[code]) return null;
    const rows = this.query("SELECT ausbildungsjahr, kalenderwoche, maengel_codes FROM kw_status WHERE schueler_id=? AND maengel_codes != '' ORDER BY ausbildungsjahr, kalenderwoche", [schuelerId]);
    return this.hinweisCodeZeile(rows, code, null, schuelerId);
  },
  // Dieselbe Zeile aus bereits gelesenen kw_status-Zeilen (Anschreiben an
  // Betriebe nutzen sie – ein Wortlaut für Bemerkung, Bogen und Brief)
  hinweisCodeZeile(kwRows, code, stammOverride, schuelerId) {
    const stamm = stammOverride || this.HINWEISE_CODES[code];
    if (!stamm) return null;
    const rows = (kwRows || []).filter(r => (r.maengel_codes || '').split(',').map(c => c.trim()).includes(code))
      .sort((a, b) => (a.ausbildungsjahr - b.ausbildungsjahr) || (a.kalenderwoche - b.kalenderwoche));
    if (!rows.length) return null;
    // „AJ n: KW …“ wie überall in der Kontrolle (Rasterkopf, KW-Modal, Anschreiben).
    // n ist das Ausbildungsjahr der ZEILE im Raster (ab dem Ausbildungsbeginn),
    // nicht die gespeicherte Schuljahres-Kennung – bei Beginn 1.9. dasselbe.
    const sid = schuelerId || rows[0].schueler_id;
    const nrVon = r => sid ? this.jahrNr(sid, r.ausbildungsjahr, r.kalenderwoche) : r.ausbildungsjahr;
    if (sid) {
      let karte = null;
      try { karte = this.rasterInfo(sid); } catch(e) {}
      const pos = r => { const z = karte && this.rasterZelle(karte, r.ausbildungsjahr, r.kalenderwoche); return z ? z.pos : r.ausbildungsjahr * 52 + this._kwSI(r.kalenderwoche); };
      rows.sort((a, b) => pos(a) - pos(b));
    }
    const je = {};
    rows.forEach(r => { const n = nrVon(r); (je[n] = je[n] || []).push(sid ? this.kwText(sid, r.ausbildungsjahr, r.kalenderwoche) : r.kalenderwoche); });
    const teile = Object.keys(je).sort((a, b) => a - b).map(aj => {
      const kws = je[aj];
      const liste = kws.length > 12 ? kws.slice(0, 12).join(', ') + ` … (+${kws.length - 12})` : kws.join(', ');
      return `AJ ${aj}: KW ${liste}`;
    });
    return `${stamm} (${rows.length} Woche${rows.length > 1 ? 'n' : ''}: ${teile.join(' · ')})`;
  },

  // Warnung bei vielen Fehltagen – als eigene Konstante, weil sie sowohl in
  // der Standardliste als auch in der Nachtrags-Migration gebraucht wird
  TB_FEHLTAGE: 'Achtung Fehltage! Reguläre Zulassung gefährdet bei mehr als 10 % der zurückgelegten Ausbildungszeit – ggf. Verlängerung nach § 8 Abs. 2 BBiG (Antrag durch den Azubi) prüfen',
  TB_FEHLTAGE_ALT: 'Achtung Fehltage! Reguläre Zulassung gefährdet bei mehr als 10 %',
  // Alter Wortlaut → neuer Wortlaut, seit Wetterbeobachtungen für alle Pflicht
  // sind (Textbausteine und Vorlagen; Migration wetter_pflicht_v1)
  WETTER_TEXT_ALT: {
    'Wetterbericht fehlt durchgehend (Hinweis – nur bei Zusatzvereinbarung verbindlich)': 'Wetterbericht fehlt durchgehend',
    'Sachberichte zu Wetter nachzureichen per E-Mail (nur bei Zusatzvereinbarung)': 'Sachberichte zu Wetter nachzureichen per E-Mail',
    '- Bei Zusatzvereinbarung zur Berichtsheftführung zusätzlich: Wetterbeobachtungen, Sachberichte, Pflanze der Woche': '- Wetterbeobachtungen\n- Bei Zusatzvereinbarung zur Berichtsheftführung zusätzlich: Sachberichte, Pflanze der Woche',
    'ÜBA-Bescheinigungen – bei Zusatzvereinbarung auch Wetter, Sachberichte und Pflanze der Woche.': 'ÜBA-Bescheinigungen, Wetterbeobachtungen – bei Zusatzvereinbarung auch Sachberichte und Pflanze der Woche.',
  },

  // ── Bemerkung-Textbausteine (loaded from DB) ──
  getTextbausteine() {
    try { return JSON.parse(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]'); }
    catch(e) { return []; }
  },

  // ═══════════════════════════════════════════
  //  VORLAGEN für den Schriftverkehr (E-Mails, Briefe)
  //  Jede Vorlage hat Betreff + Text mit {Platzhaltern}. Die Standardtexte
  //  stehen hier; in den Einstellungen können sie überschrieben werden
  //  (einstellungen: vorlage_<typ>_betreff / vorlage_<typ>_body). Unbekannte
  //  Platzhalter bleiben sichtbar stehen statt "undefined" zu erzeugen.
  // ═══════════════════════════════════════════
  VORLAGEN: {
    schule_anfrage: { titel: 'Schule: Terminanfrage (vor der Kontrolle)',
      platzhalter: ['schule','schule_ort','datum','wochentag','gruppen','azubi_liste','anzahl','dauer','anzahl_pruefer','raumhinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Terminanfrage Berichtsheftkontrolle – {gruppen_kurz} – {schule} – {datum}',
      body: `Sehr geehrte Damen und Herren,

im Rahmen der Überwachung der Berufsausbildung im Gartenbau möchte das Regierungspräsidium Freiburg die Berichtsheftführung der Auszubildenden kontrollieren.

Wir würden gerne am {wochentag}, den {datum}, an der {schule}{schule_ort} die Berichtsheftkontrolle durchführen.

Betroffene Fachrichtungen und Ausbildungsjahre:
{gruppen}

Betroffene Auszubildende ({anzahl}):
{azubi_liste}

Voraussichtliche Dauer: ca. {dauer} (ca. 10 Min. pro Berichtsheft, {anzahl_pruefer} Prüfer)
Prüfer: {pruefer}

Könnten Sie uns bitte mitteilen, ob dieser Termin für Sie möglich ist? Wir benötigen {raumhinweis}.

Die Auszubildenden werden gebeten, ihre vollständigen und unterschriebenen Berichtshefte einschließlich aller Ausbildungsnachweise am Kontrolltag bereitzuhalten. Die Berichtshefte sollen geordnet nach Kalenderwochen vorliegen.

Falls der vorgeschlagene Termin nicht möglich ist, schlagen Sie uns bitte Alternativtermine in der gleichen oder folgenden Woche vor.

Vielen Dank für Ihre Unterstützung.

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    schule_ergebnis: { titel: 'Schule: Ergebnis-Mitteilung (nach der Kontrolle)',
      platzhalter: ['schule','schule_ort','datum','gruppen','anzahl','ergebnisse','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Ergebnisse Berichtsheftkontrolle – {gruppen_kurz} – {schule} – {datum}',
      body: `Sehr geehrte Damen und Herren,

am {datum} wurde an der {schule}{schule_ort} die Berichtsheftkontrolle durchgeführt.

Kontrollierte Fachrichtungen/Ausbildungsjahre:
{gruppen}

Ergebnisse ({anzahl} Auszubildende):
{ergebnisse}
Bei Auszubildenden mit Beanstandungen wurden die Ausbildungsbetriebe gesondert angeschrieben.

Vielen Dank für die Bereitstellung der Räumlichkeiten und die gute Zusammenarbeit.

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    betrieb_bcc: { titel: 'Betriebe: Serien-E-Mail Terminankündigung (BCC)',
      platzhalter: ['datum','schule','schule_ort','fachrichtung','klassen','lehrjahr','lehrjahr_satz','lehrjahr_betreff','pruefer','pruefer_email','rp_adresse','digital_hinweis'],
      betreff: 'Berichtsheftdurchsicht am {datum} – {schule}{lehrjahr_betreff}',
      body: `Sehr geehrte Ausbilderinnen und Ausbilder,

im Rahmen der Berufsausbildung zum/zur {fachrichtung} findet am {datum} an der {schule}{schule_ort} eine Durchsicht der Berichtshefte (Ausbildungsnachweise) statt.

{lehrjahr_satz}

Bitte stellen Sie sicher, dass Ihr Auszubildender/Ihre Auszubildende das Berichtsheft vollständig und ordnungsgemäß geführt zur Durchsicht mitbringt.

Folgende Unterlagen werden geprüft:
- Tagesberichte (Teil 2.1, lückenlos geführt, mit Kalenderwoche, Datum sowie Berufsschul- und ÜBA-Themen)
- Unterschriften des Auszubildenden und des Ausbilders/der Ausbilderin mit Datum
- Individueller Ausbildungsplan (ausgefüllt, unterschrieben und laufend geführt)
- Bescheinigungen über die überbetriebliche Ausbildung
- Wetterbeobachtungen
- Bei Zusatzvereinbarung zur Berichtsheftführung zusätzlich: Erfahrungsberichte, Pflanze der Woche

{digital_hinweis}

Bei Rückfragen stehe ich Ihnen gerne zur Verfügung.

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    azubi_bcc: { titel: 'Azubis: Serien-E-Mail Terminankündigung (BCC)',
      platzhalter: ['datum','schule','schule_ort','fachrichtung','klassen','lehrjahr','lehrjahr_satz','lehrjahr_betreff','pruefer','pruefer_email','rp_adresse','digital_hinweis'],
      betreff: 'Berichtsheftdurchsicht am {datum}{lehrjahr_betreff} – bitte Berichtsheft mitbringen',
      body: `Guten Tag,

am {datum} findet an der {schule}{schule_ort} die Durchsicht der Berichtshefte (Ausbildungsnachweise) statt.

{lehrjahr_satz}

Bitte bringen Sie Ihr Berichtsheft an diesem Tag vollständig geführt und mit allen erforderlichen Unterschriften mit.

Geprüft werden:
- Tagesberichte (Teil 2.1, lückenlos geführt, mit Kalenderwoche, Datum sowie Berufsschul- und ÜBA-Themen)
- Ihre Unterschrift und die Ihrer Ausbilderin/Ihres Ausbilders mit Datum
- Individueller Ausbildungsplan (ausgefüllt, unterschrieben und laufend geführt)
- Bescheinigungen über die überbetriebliche Ausbildung
- Wetterbeobachtungen
- Bei Zusatzvereinbarung zur Berichtsheftführung zusätzlich: Erfahrungsberichte, Pflanze der Woche

{digital_hinweis}

Ihr Ausbildungsbetrieb wird ebenfalls über den Termin informiert.

Wenn Sie an diesem Tag verhindert sind oder Fragen haben, melden Sie sich bitte vorab bei mir.

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    betrieb_ankuendigung: { titel: 'Betrieb: Terminankündigung (individuell)',
      platzhalter: ['anrede','datum','schule','schule_ort','fachrichtung','klassen','lehrjahr','lehrjahr_klammer','azubi_block','pruefer','pruefer_email','rp_adresse','digital_hinweis'],
      betreff: 'Berichtsheftkontrolle am {datum} – {azubi_namen}',
      body: `Sehr geehrte Damen und Herren,{anrede}

am {datum} findet an der {schule}{schule_ort} die Berichtsheftkontrolle für {fachrichtung} ({klassen}{lehrjahr_klammer}) statt.

Folgende Ihrer Auszubildenden sind betroffen:
{azubi_block}

Bitte stellen Sie sicher, dass die Berichtshefte vollständig geführt, mit allen erforderlichen Unterschriften versehen und am Kontrolltag in der Berufsschule vorliegen.

Geprüft werden: Tagesberichte (lückenlos, mit Berufsschul- und ÜBA-Themen), Wetterbeobachtungen, Unterschriften mit Datum, individueller Ausbildungsplan, ÜBA-Bescheinigungen – bei Zusatzvereinbarung auch Erfahrungsberichte und Pflanze der Woche.

{digital_hinweis}

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    betrieb_maengel: { titel: 'Betrieb: Mängelmitteilung (nach der Kontrolle)',
      platzhalter: ['anrede','datum','schule','schule_ort','azubi_block','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle – Ergebnis für {azubi_namen}',
      body: `Sehr geehrte Damen und Herren,{anrede}

am {datum} wurde an der {schule}{schule_ort} die Berichtsheftkontrolle durchgeführt.

Für folgende Ihrer Auszubildenden ergab sich Handlungsbedarf:

{azubi_block}

Wir bitten Sie, dafür Sorge zu tragen, dass die genannten Mängel zeitnah behoben werden. Als Ausbildende sind Sie verpflichtet, Ihre Auszubildenden zum Führen des Ausbildungsnachweises anzuhalten und diesen regelmäßig durchzusehen (§ 14 Abs. 2 BBiG).

Bitte beachten Sie, dass ein ordnungsgemäß geführtes Berichtsheft Voraussetzung für die Zulassung zur Abschlussprüfung ist (§ 43 Abs. 1 Nr. 2 BBiG).

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    betrieb_ok: { titel: 'Betrieb: Bestätigung „ohne Beanstandung" (nach der Kontrolle)',
      platzhalter: ['anrede','datum','schule','schule_ort','azubi_block','hinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – ohne Beanstandung ({azubi_namen})',
      body: `Sehr geehrte Damen und Herren,{anrede}

am {datum} wurde an der {schule}{schule_ort} die Berichtsheftkontrolle durchgeführt.

Die Berichtshefte folgender Auszubildender waren ohne Beanstandung:
{azubi_block}

Vielen Dank für die sorgfältige Begleitung der Ausbildungsnachweise – {hinweis}

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    // ── Eigene E-Mail je Azubi (Datenschutz): nur das eigene Ergebnis, der
    //    eigene Bogen; der Betrieb bekommt seine Mitteilung getrennt, ohne CC ──
    azubi_ankuendigung: { titel: 'Azubi: Terminankündigung (eigene E-Mail)',
      platzhalter: ['azubi_anrede','datum','schule','schule_ort','betrieb_hinweis','pruefer','pruefer_email','rp_adresse','digital_hinweis'],
      betreff: 'Berichtsheftkontrolle am {datum} – bitte Berichtsheft mitbringen',
      body: `{azubi_anrede}

am {datum} findet an der {schule}{schule_ort} die Durchsicht der Berichtshefte (Ausbildungsnachweise) statt.

Bitte bringen Sie Ihr Berichtsheft an diesem Tag vollständig geführt und mit allen erforderlichen Unterschriften mit.

Geprüft werden: Tagesberichte (lückenlos, mit Berufsschul- und ÜBA-Themen), Wetterbeobachtungen, Unterschriften mit Datum, individueller Ausbildungsplan, ÜBA-Bescheinigungen – bei Zusatzvereinbarung auch Erfahrungsberichte und Pflanze der Woche.

{digital_hinweis}

{betrieb_hinweis}

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    azubi_ok: { titel: 'Azubi: Ergebnis „ohne Beanstandung“ (eigene E-Mail)',
      platzhalter: ['azubi_anrede','datum','schule','schule_ort','bemerkung_block','bogen_hinweis','betrieb_hinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – Ihr Berichtsheft ist in Ordnung',
      body: `{azubi_anrede}

am {datum} wurde an der {schule}{schule_ort} Ihr Berichtsheft (Ausbildungsnachweis) durchgesehen. Es war ohne Beanstandung – vielen Dank für die sorgfältige Führung.

{bemerkung_block}

{bogen_hinweis}

{betrieb_hinweis}

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    azubi_maengel: { titel: 'Azubi: Ergebnis mit Nacharbeit (eigene E-Mail)',
      platzhalter: ['azubi_anrede','datum','schule','schule_ort','ergebnis','nachzuholen_block','bemerkung_block','bogen_hinweis','betrieb_hinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – Ergebnis und Nacharbeit',
      body: `{azubi_anrede}

am {datum} wurde an der {schule}{schule_ort} Ihr Berichtsheft (Ausbildungsnachweis) durchgesehen.

Ergebnis: {ergebnis}

{nachzuholen_block}

{bemerkung_block}

{bogen_hinweis}

Ein ordnungsgemäß geführtes Berichtsheft ist Voraussetzung für die Zulassung zur Abschlussprüfung (§ 43 Abs. 1 Nr. 2 BBiG). Bei Fragen wenden Sie sich bitte an Ihre Ausbilderin oder Ihren Ausbilder oder an die Ausbildungsberatung.

{betrieb_hinweis}

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}` },
    azubi_nachholung: { titel: 'Azubi: Nachhol-Aufforderung (am Kontrolltag abwesend, eigene E-Mail)',
      platzhalter: ['azubi_anrede','datum','schule','nachreich_satz','frist','betrieb_hinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – bitte Berichtsheft nachreichen',
      body: `{azubi_anrede}

am {datum} wurde an der {schule} die Berichtsheftkontrolle durchgeführt. Sie waren an diesem Tag nicht anwesend, Ihr Berichtsheft konnte daher nicht geprüft werden.

{nachreich_satz}

Ein ordnungsgemäß geführtes Berichtsheft ist Voraussetzung für die Zulassung zur Abschlussprüfung (§ 43 Abs. 1 Nr. 2 BBiG).

{betrieb_hinweis}

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    digital_nachreichen: { titel: 'Betrieb: Berichtsheft digital nachreichen (am Kontrolltag nicht vorgelegt)',
      platzhalter: ['anrede','azubi_block','azubi_namen','datum','schule','frist','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – Berichtsheft digital nachreichen ({azubi_namen})',
      body: `Sehr geehrte Damen und Herren,{anrede}

am {datum} wurde an der {schule} die Berichtsheftkontrolle durchgeführt. Für folgende Ihrer Auszubildenden lag das Berichtsheft an diesem Tag nicht zur Durchsicht vor; es wird digital nachgereicht:
{azubi_block}

Bitte sorgen Sie dafür, dass das vollständig geführte und abgezeichnete Berichtsheft bis spätestens {frist} als PDF per E-Mail an {pruefer_email} gesendet wird (elektronisch geführtes Heft als PDF-Export, Papierheft als Scan oder gut lesbare Fotos in einer Datei).

Bitte beachten Sie, dass ein ordnungsgemäß geführtes Berichtsheft Voraussetzung für die Zulassung zur Abschlussprüfung ist (§ 43 Abs. 1 Nr. 2 BBiG).

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    azubi_digital_nachreichen: { titel: 'Azubi: Berichtsheft digital nachreichen (eigene E-Mail)',
      platzhalter: ['azubi_anrede','datum','schule','frist','betrieb_hinweis','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – bitte Berichtsheft digital nachreichen',
      body: `{azubi_anrede}

am {datum} wurde an der {schule} die Berichtsheftkontrolle durchgeführt. Ihr Berichtsheft lag an diesem Tag nicht zur Durchsicht vor; Sie reichen es digital nach.

Bitte senden Sie Ihr vollständig geführtes und abgezeichnetes Berichtsheft bis spätestens {frist} als PDF per E-Mail an {pruefer_email} (elektronisch geführtes Heft als PDF-Export, Papierheft als Scan oder gut lesbare Fotos in einer Datei).

Ein ordnungsgemäß geführtes Berichtsheft ist Voraussetzung für die Zulassung zur Abschlussprüfung (§ 43 Abs. 1 Nr. 2 BBiG).

{betrieb_hinweis}

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    brief_betrieb: { titel: 'Betrieb: Anschreiben als Brief (PDF-Seriendruck)',
      platzhalter: ['datum','schule','schule_ort','klassen','fachrichtung','lehrjahr','lehrjahr_klammer','azubi_liste','pruefer','rp_name','digital_hinweis'],
      betreff: 'Berichtsheftkontrolle am {datum}',
      body: `Sehr geehrte Damen und Herren,

am {datum} findet an der {schule}{schule_ort} die Berichtsheftkontrolle für die Klasse(n) {klassen} ({fachrichtung}{lehrjahr_klammer}) statt.

Folgende Ihrer Auszubildenden sind betroffen:
{azubi_liste}

Bitte stellen Sie sicher, dass die Berichtshefte Ihrer Auszubildenden vollständig geführt, mit allen erforderlichen Unterschriften versehen und am Kontrolltag in der Berufsschule vorliegen.

{digital_hinweis}

Fehlende oder mangelhafte Berichtshefte können die Zulassung zur Abschlussprüfung gefährden.

Mit freundlichen Grüßen

{pruefer}
{rp_name}` },
    wv_mahnung: { titel: 'Wiedervorlage: Mängelmitteilung mit Frist',
      platzhalter: ['anrede','azubi','maengel','frist','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle – Mängel im Berichtsheft von {azubi}',
      body: `Sehr geehrte Damen und Herren,{anrede}

bei der Berichtsheftkontrolle Ihres/Ihrer Auszubildenden {azubi} wurden folgende Mängel festgestellt:

{maengel}

Wir bitten Sie, dafür Sorge zu tragen, dass die genannten Mängel bis spätestens {frist} behoben werden.

Bitte beachten Sie, dass ein ordnungsgemäß geführtes Berichtsheft Voraussetzung für die Zulassung zur Abschlussprüfung ist (§ 43 Abs. 1 Nr. 2 BBiG).

Den Durchsichtsbogen der letzten Kontrolle fügen wir als Anlage bei.

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}

Anlage: Durchsichtsbogen {azubi}` },
    wv_erledigt: { titel: 'Wiedervorlage: Bestätigung nach dem Erledigen (mit aktuellem Durchsichtsbogen)',
      platzhalter: ['anrede','azubi','ergebnis_satz','offen_block','anlage_satz','betreff_stand','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheft von {azubi} – {betreff_stand}',
      body: `Sehr geehrte Damen und Herren,{anrede}

{ergebnis_satz}

{offen_block}

{anlage_satz}

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    wv_erinnerung: { titel: 'Wiedervorlage: Erinnerung bei überschrittener Frist',
      platzhalter: ['anrede','azubi','maengel','frist_alt','frist_neu','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Erinnerung: Mängel im Berichtsheft von {azubi} – Frist {frist_alt} überschritten',
      body: `Sehr geehrte Damen und Herren,{anrede}

mit unserer Mitteilung hatten wir Sie gebeten, die bei der Berichtsheftkontrolle festgestellten Mängel im Berichtsheft Ihres/Ihrer Auszubildenden {azubi} bis zum {frist_alt} beheben zu lassen. Ein Nachweis liegt uns bisher nicht vor.

Offene Mängel:
{maengel}

Wir bitten Sie, das vollständige Berichtsheft bis spätestens {frist_neu} vorzulegen bzw. die Behebung der Mängel zu bestätigen.

Bitte beachten Sie, dass ein ordnungsgemäß geführtes Berichtsheft Voraussetzung für die Zulassung zur Abschlussprüfung ist (§ 43 Abs. 1 Nr. 2 BBiG).

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    nachholung: { titel: 'Betrieb: Nachhol-Aufforderung (am Kontrolltag abwesend)',
      platzhalter: ['anrede','azubi_block','datum','schule','nachreich_satz','frist','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle am {datum} – Nachholung für {azubi_namen}',
      body: `Sehr geehrte Damen und Herren,{anrede}

am {datum} wurde an der {schule} die Berichtsheftkontrolle durchgeführt. Folgende Ihrer Auszubildenden waren an diesem Tag nicht anwesend, ihr Berichtsheft konnte daher nicht geprüft werden:
{azubi_block}

{nachreich_satz}

Bitte beachten Sie, dass ein ordnungsgemäß geführtes Berichtsheft Voraussetzung für die Zulassung zur Abschlussprüfung ist (§ 43 Abs. 1 Nr. 2 BBiG).

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
    wv_sammel: { titel: 'Wiedervorlage: Sammel-Erinnerung je Betrieb (mehrere Azubis)',
      platzhalter: ['anrede','azubi_block','azubi_namen','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle – offene Nachweise ({azubi_namen})',
      body: `Sehr geehrte Damen und Herren,{anrede}

für folgende Auszubildende Ihres Betriebs stehen Nachweise zur Berichtsheftführung noch aus:

{azubi_block}

Bitte reichen Sie die Unterlagen bis zu den genannten Fristen nach oder teilen Sie uns den Stand kurz mit.

Mit freundlichen Grüßen
{pruefer}
{rp_adresse}
{pruefer_email}` },
    amt_uebergabe: { titel: 'Fremdes Amt: Übergabeschreiben zu mitkontrollierten Azubis',
      platzhalter: ['amt','amt_name','schule','datum','anzahl','azubi_liste','anlagen','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Berichtsheftkontrolle {schule} am {datum} – Ergebnisse für Auszubildende aus Ihrem Zuständigkeitsbereich ({amt})',
      body: `Sehr geehrte Kolleginnen und Kollegen,

bei der Berichtsheftkontrolle am {datum} an der {schule} haben wir auch {anzahl} Auszubildende aus Ihrem Zuständigkeitsbereich ({amt_name}) mitkontrolliert:
{azubi_liste}

Die Durchsichtsbögen und eine Übergabeliste mit den Ergebnissen fügen wir als Anlage bei. Eventuelle Wiedervorlagen/Nachholungen bitten wir in Ihrer Zuständigkeit weiterzuverfolgen.

Bei Rückfragen stehe ich gerne zur Verfügung.

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}

Anlagen: {anlagen}` },
    beratung_betrieb: { titel: 'Betrieb: Einladung zum Beratungsgespräch (§ 76 BBiG)',
      platzhalter: ['anrede','azubi','betrieb','anlass','frist','pruefer','pruefer_email','rp_adresse'],
      betreff: 'Beratungsgespräch zur Berufsausbildung von {azubi}',
      body: `Sehr geehrte Damen und Herren,{anrede}

im Rahmen unserer Aufgabe, die Berufsausbildung zu überwachen und durch Beratung zu fördern (§ 76 Abs. 1 BBiG), möchten wir mit Ihnen ein Gespräch über die Berichtsheftführung und den Ausbildungsverlauf von {azubi} führen.

Anlass:
{anlass}

Bitte schlagen Sie uns bis {frist} einen Termin vor – gerne telefonisch oder per E-Mail. Das Gespräch kann in Ihrem Betrieb oder im Regierungspräsidium stattfinden.

Bitte halten Sie das Berichtsheft, den betrieblichen Ausbildungsplan und die Bescheinigungen der überbetrieblichen Ausbildung bereit. Ausbildende sind verpflichtet, die zur Überwachung erforderlichen Auskünfte zu erteilen und Unterlagen vorzulegen (§ 76 Abs. 2 BBiG).

Mit freundlichen Grüßen
{pruefer}
{pruefer_email}
{rp_adresse}` },
  },
  getVorlage(typ) {
    const def = this.VORLAGEN[typ];
    if (!def) return null;
    const betreff = this.scalar("SELECT wert FROM einstellungen WHERE schluessel=?", ['vorlage_' + typ + '_betreff']);
    const body = this.scalar("SELECT wert FROM einstellungen WHERE schluessel=?", ['vorlage_' + typ + '_body']);
    return { ...def, betreff: (betreff && betreff.trim()) ? betreff : def.betreff, body: (body && body.trim()) ? body : def.body,
      angepasst: !!((betreff && betreff.trim()) || (body && body.trim())) };
  },
  saveVorlage(typ, betreff, body) {
    if (!this.VORLAGEN[typ]) return;
    const def = this.VORLAGEN[typ];
    // Standardtext = Überschreibung entfernen
    const b = (betreff || '').trim() === def.betreff.trim() ? '' : (betreff || '');
    const t = (body || '').trim() === def.body.trim() ? '' : (body || '');
    this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?,?)", ['vorlage_' + typ + '_betreff', b]);
    this.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?,?)", ['vorlage_' + typ + '_body', t]);
  },
  resetVorlage(typ) {
    this.run("DELETE FROM einstellungen WHERE schluessel IN (?,?)", ['vorlage_' + typ + '_betreff', 'vorlage_' + typ + '_body']);
  },
  // Platzhalter ersetzen: {name} → ctx.name; unbekannte bleiben stehen
  fuellePlatzhalter(text, ctx) {
    return String(text || '').replace(/\{([a-z_]+)\}/g, (m, k) => (ctx && ctx[k] != null) ? String(ctx[k]) : m);
  },
  // ── E-Mail-Signatur je Prüfer ──
  // pruefer.signatur (Stammdaten → Prüfer → Bearbeiten) ersetzt in E-Mail-
  // Entwürfen den Schlussblock der Vorlage (Grußformel, Name, Adresse). Nur
  // E-Mails – Briefe tragen Absender und Unterschrift im Briefbogen.
  SIGNATUR_VORGABEN: {
    'Hannes Pix': `Mit freundlichen Grüßen
Hannes Pix

[Logo]
---
**Hannes Pix** Ausbildungsberatung Gartenbau 🌻
Referat 31 - Recht und Verwaltung, Bildung
Bertoldstraße 43
79098 Freiburg

Telefon: (+49) 761 208-1356
E-Mail: hannes.pix@rpf.bwl.de oder Abteilung3@rpf.bwl.de
Internet: [www.rp-freiburg.de](https://www.rp-freiburg.de)
---
Das Regierungspräsidium in den sozialen Netzwerken:
[Facebook](https://www.facebook.com/RegierungspraesidiumFreiburg/) | [Instagram](https://www.instagram.com/regierungspraesidium_freiburg/) | [X](https://x.com/RPFreiburg)
---
klein: Informationen zum Schutz personenbezogener Daten finden Sie [auf unserer Internetseite](https://rp.baden-wuerttemberg.de/fileadmin/RP-Internet/_DocumentLibraries/DSE/A-01.pdf) oder postalisch auf Anfrage.`,
  },
  // ── Signatur: Text mit leichter Auszeichnung → Text- und HTML-Fassung ──
  // Im Prüfer-Dialog steht die Signatur als Text. Vier Zeichen machen daraus
  // in den Outlook-Entwürfen eine gestaltete Signatur:
  //   [Text](https://…)  Verweis        **Text**  fett
  //   ---                Trennlinie     [Logo]    Landeslogo (eingebettetes Bild)
  //   klein: Text        kleine Schrift (Datenschutzhinweis)
  // E-Mail-Adressen, www-Adressen und die Nummer hinter „Telefon:“ werden von
  // selbst zu Verweisen. Die Textfassung (E-Mail-Link, Kopieren, Text-Teil des
  // Entwurfs) zeigt nur die Wörter.
  SIGNATUR_LOGO_CID: 'bhk-logo@rpf',
  SIGNATUR_LINK: /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|tel:)[^\s)]+)\)/g,
  signaturText(roh) {
    return String(roh || '').replace(/\r\n/g, '\n').split('\n')
      .filter(z => !/^\s*\[logo\]\s*$/i.test(z))
      .map(z => /^\s*-{3,}\s*$/.test(z) ? '' : z.replace(/^\s*klein:\s*/i, '').replace(this.SIGNATUR_LINK, '$1').replace(/\*\*([^*\n]+)\*\*/g, '$1'))
      .join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  },
  // Trägt die Signatur Auszeichnung oder etwas, das zum Verweis wird?
  signaturGestaltet(roh) {
    const t = String(roh || '');
    return /^\s*\[logo\]\s*$/im.test(t) || /^\s*-{3,}\s*$/m.test(t) || /^\s*klein:/im.test(t) || /\*\*[^*\n]+\*\*/.test(t) || new RegExp(this.SIGNATUR_LINK.source).test(t);
  },
  _sigH(x) { return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); },
  // Eine Zeile: Verweise, fett, E-Mail- und www-Adressen (alles andere maskiert)
  _sigZeile(z, farbe) {
    const h = this._sigH;
    const link = (ziel, text) => `<a href="${h(ziel)}" style="color:${farbe};text-decoration:underline">${text}</a>`;
    const re = /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|tel:)[^\s)]+)\)|\*\*([^*\n]+)\*\*|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})|((?:https?:\/\/|www\.)[^\s<>()|]*[^\s<>()|.,;:!?])/g;
    // „Telefon: (+49) 761 208-1356“ → Nummer als tel-Verweis
    const tel = z.match(/^(\s*(?:Telefon|Tel\.?|Mobil|Handy)\s*:\s*)(\(?\+?\d[\d\s()\/.-]{4,}\d)\s*$/i);
    if (tel) {
      let nr = tel[2].replace(/[^\d+]/g, '');
      if (!nr.startsWith('+')) nr = /^\(?\s*\+/.test(tel[2]) ? '+' + nr : nr.startsWith('00') ? '+' + nr.slice(2) : nr.startsWith('0') ? '+49' + nr.slice(1) : nr;
      return h(tel[1]) + link('tel:' + nr, h(tel[2]));
    }
    let out = '', pos = 0, m;
    while ((m = re.exec(z))) {
      out += h(z.slice(pos, m.index));
      if (m[1]) out += link(m[2], h(m[1]));
      else if (m[3]) out += `<strong>${h(m[3])}</strong>`;
      else if (m[4]) out += link('mailto:' + m[4], h(m[4]));
      else out += link(/^www\./i.test(m[5]) ? 'https://' + m[5] : m[5], h(m[5]));
      pos = re.lastIndex;
    }
    return out + h(z.slice(pos));
  },
  // HTML-Fassung für den Entwurf (nur Inline-Stile, Tabellen für Linien – Outlook
  // setzt mit der Word-Engine). opts.logo: 'cid' = eingebettetes Bild des Entwurfs,
  // eine data-URL für die Vorschau, sonst kein Logo.
  signaturHtml(roh, opts) {
    const o = opts || {};
    const F = { text: '#2A2623', leise: '#56524E' };
    const schrift = 'font-family:Arial,Helvetica,sans-serif';
    const teile = [];
    let absatz = [], klein = false;
    const fertig = () => {
      if (!absatz.length) return;
      teile.push(`<p style="margin:0 0 12px 0;${schrift};font-size:${klein ? '12px' : '13px'};line-height:1.4;color:${klein ? F.leise : F.text}">${absatz.join('<br>')}</p>`);
      absatz = []; klein = false;
    };
    String(roh || '').replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n').forEach(z => {
      if (/^\s*\[logo\]\s*$/i.test(z)) {
        fertig();
        const logo = o.logo ? this.signaturLogo() : null;
        if (logo) teile.push(`<p style="margin:0 0 10px 0"><img src="${o.logo === 'cid' ? 'cid:' + this.SIGNATUR_LOGO_CID : this._sigH(o.logo === true ? logo.dataUrl : o.logo)}" width="${logo.breite}" height="${logo.hoehe}" alt="Baden-Württemberg – Regierungspräsidium Freiburg" style="display:block;border:0;width:${logo.breite}px;height:${logo.hoehe}px"></p>`);
        return;
      }
      if (/^\s*-{3,}\s*$/.test(z)) {
        fertig();
        teile.push(`<table role="presentation" width="355" cellpadding="0" cellspacing="0" border="0" style="width:355px;max-width:100%;margin:0 0 4px 0;mso-table-lspace:0;mso-table-rspace:0"><tr><td height="6" style="border-top:1px solid ${F.text};height:6px;line-height:6px;mso-line-height-rule:exactly">&nbsp;</td></tr></table>`);
        return;
      }
      if (!z.trim()) { fertig(); return; }
      const k = /^\s*klein:\s*/i.test(z);
      if (absatz.length && k !== klein) fertig();
      klein = k;
      absatz.push(this._sigZeile(k ? z.replace(/^\s*klein:\s*/i, '') : z, k ? F.leise : F.text));
    });
    fertig();
    return teile.join('');
  },
  // Landeslogo für die Signatur (aus der Kopfzeile der App): PNG, doppelte
  // Auflösung für 212 px Breite. Ohne Oberfläche bzw. ohne Logo: null.
  signaturLogo() {
    if (this._sigLogo !== undefined) return this._sigLogo;
    try {
      const img = typeof document !== 'undefined' && document.querySelector ? document.querySelector('img.topbar-logo--pos') : null;
      if (!img || !img.src || !img.naturalWidth) { if (img && img.src && !img.complete) return null; this._sigLogo = null; return null; }
      const breite = 212, hoehe = Math.round(breite * img.naturalHeight / img.naturalWidth);
      const c = document.createElement('canvas'); c.width = breite * 2; c.height = hoehe * 2;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL('image/png');
      const roh = atob(dataUrl.split(',')[1]);
      const bytes = new Uint8Array(roh.length);
      for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);
      this._sigLogo = { dataUrl, bytes, breite, hoehe, name: 'rpf-logo.png', typ: 'image/png' };
    } catch(e) { this._sigLogo = null; }
    return this._sigLogo;
  },
  // Welche hinterlegte Signatur steht in diesem E-Mail-Text? → { roh, text, von, bis }
  // (gesucht wird die Textfassung, wie mitSignatur sie einsetzt; die längste gewinnt)
  signaturIn(text) {
    const t = String(text || '').replace(/\r\n/g, '\n');
    if (!t) return null;
    let treffer = null;
    try {
      this.query("SELECT signatur FROM pruefer WHERE COALESCE(signatur,'')!=''").forEach(r => {
        const txt = this.signaturText(r.signatur);
        if (!txt) return;
        const von = t.lastIndexOf(txt);
        if (von >= 0 && (!treffer || txt.length > treffer.text.length)) treffer = { roh: String(r.signatur).replace(/\r\n/g, '\n'), text: txt, von, bis: von + txt.length };
      });
    } catch(e) {}
    return treffer;
  },
  // Vorschau im Tool: das eingebettete Logo des Entwurfs als data-URL zeigen
  signaturVorschau(html) {
    const l = this.signaturLogo();
    return String(html || '').split('cid:' + this.SIGNATUR_LOGO_CID).join(l ? l.dataUrl : '');
  },
  // Signatur zu einem Namen oder einer Prüferliste („Zilz, Pix“): die
  // angemeldete Person zuerst, wenn sie dazugehört – sie versendet die E-Mail
  signaturVon(name) {
    const kand = [String(name || '').trim(), ...String(name || '').split(',').map(x => x.trim())].filter(Boolean);
    if (!kand.length) return '';
    const reihe = this.currentUser && kand.includes(this.currentUser) ? [this.currentUser, ...kand] : kand;
    try {
      for (const k of reihe) { const s = this.scalar('SELECT signatur FROM pruefer WHERE name=?', [k]); if (s && String(s).trim()) return String(s).replace(/\r\n/g, '\n').replace(/\s+$/, ''); }
    } catch(e) {}
    return '';
  },
  // Schlussblock der Vorlage (letzte Grußformel + die direkt folgenden Zeilen)
  // durch die Signatur ersetzen; was danach noch kommt („Anlage: …“), rückt
  // vor die Signatur. Ohne hinterlegte Signatur bleibt der Text unverändert.
  mitSignatur(body, name) {
    // Textfassung der Signatur (ohne Auszeichnung); die HTML-Fassung des
    // Entwurfs findet sie daran wieder (signaturIn) und setzt Verweise und Logo
    const sig = this.signaturText(this.signaturVon(name));
    if (!sig) return body;
    const zeilen = String(body || '').replace(/\r\n/g, '\n').split('\n');
    let g = -1;
    for (let i = zeilen.length - 1; i >= 0; i--) if (/^\s*mit freundlichen gr(ü|ue)(ß|ss)en\b/i.test(zeilen[i])) { g = i; break; }
    let kopf = zeilen, rest = [];
    if (g >= 0) {
      let e = g + 1;
      while (e < zeilen.length && zeilen[e].trim() !== '') e++;
      kopf = zeilen.slice(0, g); rest = zeilen.slice(e);
    }
    const k = kopf.join('\n').replace(/\s+$/, ''), r = rest.join('\n').trim();
    const hatGruss = /^\s*(mit\s+)?(freundliche[nm]?|beste[nm]?|herzliche[nm]?|viele[nm]?|liebe[nm]?)\s+gr[üu]/i.test(sig);
    return k + (r ? '\n\n' + r : '') + '\n\n' + (hatGruss ? '' : 'Mit freundlichen Grüßen\n') + sig + '\n';
  },
  // Ort im Satz: „an der {schule}{schule_ort}“ stimmt nur für eine Berufsschule.
  // Bei einem frei eingetragenen Ort (Büro, Betrieb) und bei Einzelterminen ohne
  // Ort stand sonst „an der Regierungspräsidium“ bzw. „an der ?“ im Schreiben.
  // Gilt auch für angepasste Vorlagen (ctx.ort_art aus Workflows._ortCtx).
  _ortImText(text, ctx) {
    if (!ctx || !ctx.ort_art || ctx.ort_art === 'schule') return text;
    const frei = ctx.ort_art === 'frei';
    let t = String(text || '').replace(/ an der \{schule\}(\{schule_ort\})?/g, frei ? ' (Ort: {schule})' : '').replace(/ in der Berufsschule(?= )/g, '');
    if (!frei) t = t.replace(/ – \{schule\}/g, '').replace(/ \{schule\}/g, '');
    if (ctx.einsendung) t = t
      .replace('Folgende Ihrer Auszubildenden waren an diesem Tag nicht anwesend, ihr Berichtsheft konnte daher nicht geprüft werden:', 'Von folgenden Ihrer Auszubildenden lag kein Berichtsheft vor:')
      .replace('Sie waren an diesem Tag nicht anwesend, Ihr Berichtsheft konnte daher nicht geprüft werden.', 'Ihr Berichtsheft lag nicht vor und konnte daher nicht geprüft werden.');
    return t;
  },
  // Zeichen, die die PDF-Schrift (Helvetica, WinAnsi) nicht kennt, durch den
  // Grundbuchstaben ersetzen: „Kovačević“ stand sonst verstümmelt auf dem Bogen
  PDF_ZEICHEN: { 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ı': 'i', 'İ': 'I', 'ħ': 'h', 'ŧ': 't', '→': '–', '←': '–', '✓': 'OK', '✔': 'OK', '✗': 'x', '✕': 'x', '⚠': '!', '≥': '>=', '≤': '<=', '−': '-', '‑': '-', '\u202f': ' ', '\u2009': ' ' },
  pdfZeichen(s) {
    if (Array.isArray(s)) return s.map(x => this.pdfZeichen(x));
    if (typeof s !== 'string' || /^[\x00-\xff]*$/.test(s)) return s;
    return s.normalize('NFC').replace(/[^\x00-\xff]/g, c => {
      if ('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.includes(c)) return c;
      if (c in this.PDF_ZEICHEN) return this.PDF_ZEICHEN[c];
      return c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    });
  },
  // Einmal für alle PDFs: jsPDF ruft „preProcessText“ vor jeder Textausgabe
  _pdfZeichenAnmelden() {
    try {
      const J = window.jspdf && window.jspdf.jsPDF;
      if (!J || !J.API || J.API._bhkZeichen) return;
      J.API.events.push(['preProcessText', p => { if (p && p.text) p.text = App.pdfZeichen(p.text); }]);
      Object.defineProperty(J.API, '_bhkZeichen', { value: true, enumerable: false });
    } catch(e) { console.warn('PDF-Zeichen:', e); }
  },
  renderVorlage(typ, ctx) {
    const v0 = this.getVorlage(typ);
    if (!v0) return { betreff: '', body: '' };
    // Adresse für digital nachgereichte Hefte: das Funktionspostfach – auch wenn
    // die Signatur „Keine“ ist ({pruefer_email} ist dann leer: „per E-Mail an gesendet“)
    const mail = t => String(t || '').replace(/per E-Mail an \{pruefer_email\}/g, 'per E-Mail an {antwort_email}');
    if (ctx && !ctx.antwort_email) ctx = { ...ctx, antwort_email: (this.antwortEmail && this.antwortEmail()) || ctx.pruefer_email || ctx.rp_email || '' };
    const v = { ...v0, betreff: this._ortImText(v0.betreff, ctx), body: this._ortImText(mail(v0.body), ctx) };
    // {digital_hinweis}: Text aus den Einstellungen; ist er leer, verschwindet der Absatz
    let body = v.body;
    if (/\{digital_hinweis\}/.test(body) && !(ctx && ctx.digital_hinweis != null)) {
      const h = this.digitalHinweis();
      if (h) ctx = { ...(ctx || {}), digital_hinweis: h };
      else body = body.replace(/\n*[ \t]*\{digital_hinweis\}[ \t]*\n*/g, '\n\n');
    }
    // {nachreich_satz}: liefert ihn der Aufrufer nicht (Vorschau in den Einstellungen),
    // steht der bisherige Wortlaut mit der Frist des Aufrufers bzw. der Standardfrist
    if (/\{nachreich_satz\}/.test(body) && !(ctx && ctx.nachreich_satz != null)) {
      const n = { datum: this.wvFrist('nachholung_abwesend'), formen: this.NACHHOL_FORMEN_STANDARD, ort: '', datumText: (ctx && ctx.frist) || '' };
      ctx = { ...(ctx || {}), nachreich_satz: this.nachreichSatz(n, /^azubi_/.test(typ) ? 'azubi' : 'betrieb') };
    }
    return { betreff: this.fuellePlatzhalter(v.betreff, ctx), body: this.fuellePlatzhalter(body, ctx) };
  },
  // Gemeinsame Absenderdaten für Vorlagen
  absenderCtx(prueferName) {
    const rpAdressePost = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_adresse_post'") || 'Regierungspräsidium Freiburg';
    const rpEmail = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_email'") || '';
    // Prüfer-Datensatz finden: erst der volle Name ("Nachname, Vorname"),
    // dann die Teile einer Prüferliste ("Pix, Zilz")
    const kandidaten = [(prueferName || '').trim(), ...(prueferName || '').split(',').map(x => x.trim())].filter(Boolean);
    let pr = null;
    for (const k of kandidaten) { pr = this.query('SELECT * FROM pruefer WHERE name=?', [k])[0]; if (pr) break; }
    return {
      pruefer: prueferName || 'Ausbildungsberater',
      pruefer_email: (pr && pr.email) || rpEmail || '',
      pruefer_telefon: (pr && pr.telefon) || '',
      antwort_email: this.antwortEmail ? this.antwortEmail() : '',
      rp_adresse: rpAdressePost,
      rp_email: rpEmail,
      rp_name: 'Regierungspräsidium Freiburg',
      // zweistellig wie im Behördenbrief („02.11.2026“ statt „2.11.2026“)
      datum_heute: new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    };
  },
  // Briefbogen der PDF-Briefe an Betriebe (Vorlage: Rücksendeschreiben des RP
  // Freiburg, Abteilung 3). Jede Zeile ist unter Einstellungen → Kontakt
  // änderbar (`brief_<key>`), leer heißt Standardtext.
  BRIEF_STANDARD: {
    abteilung: 'Abteilung 3 – Landwirtschaft, Ländlicher Raum, Veterinär- und Lebensmittelwesen',
    ruecksende: 'Regierungspräsidium Freiburg, Abteilung 3 · 79095 Freiburg i. Br.',
    geschaeftszeichen: 'RPF31-8412-239',
    fusszeile: 'Dienstgebäude: Bertoldstraße 43, 79098 Freiburg i. Br. | Paketadresse: Bissierstraße 7, 79114 Freiburg i. Br. | E-Mail: abteilung3@rpf.bwl.de | Telefon: 0761 208-0 | Homepage: www.rp-freiburg.de | Serviceportal: www.service-bw.de',
    datenschutz: 'Informationen zum Schutz personenbezogener Daten finden Sie auf unserer Internetseite www.rp-freiburg.de unter „Datenschutzerklärungen“, Titel „A-01: Datenschutzerklärung zur Verwaltungstätigkeit der Regierungspräsidien“. Auf Wunsch werden diese Informationen in Papierform versandt.',
    anlagen: 'Berichtsheftdurchsichtsbogen\nBerichtsheft',
    // Betriebe und Azubis antworten an das Funktionspostfach, nicht an die
    // Sachbearbeitung (Reply-To der E-Mails, E-Mail im Briefkopf)
    antwort: 'Freisprechung.GB@rpf.bwl.de',
    antwort_name: 'Regierungspräsidium Freiburg',
  },
  antwortEmail() { return String(this.briefEinstellung('antwort') || '').trim(); },
  // Kopfzeile „Reply-To“: "Name" <adresse>, Name als kodiertes Wort
  antwortKopf() {
    const mail = this.antwortEmail();
    if (!mail) return '';
    const name = String(this.briefEinstellung('antwort_name') || '').trim();
    return name ? `${this._mimeWort(name)} <${mail}>` : mail;
  },
  // Gespeicherter Wert gewinnt – auch ein leerer (z. B. kein Geschäftszeichen);
  // nur ohne Eintrag gilt der Standardtext
  briefEinstellung(key) {
    const w = this.scalar("SELECT wert FROM einstellungen WHERE schluessel=?", ['brief_' + key]);
    return (w === null || w === undefined) ? (this.BRIEF_STANDARD[key] || '') : String(w);
  },
  // E-Mail-Adressen fremder Ämter (Einstellungen, JSON {amt: email})
  aemterEmails() {
    try { return JSON.parse(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='aemter_email'") || '{}') || {}; }
    catch(e) { return {}; }
  },

  // ── Show main app ──
  showApp() {
    document.getElementById('connectScreen').style.display = 'none';
    this._kopfInit();
    try { this._vollbildInit(); } catch(e) {}
    const appEl = document.getElementById('appMain');
    appEl.style.display = 'flex';
    document.getElementById('btnSwitchDB').style.display = '';
    if (this.dbFileHandle) {
      this.dbFileHandle.getFile().then(f => {
        document.getElementById('dbFileName').textContent = f.name;
      });
      document.getElementById('btnGrantAccess').style.display = 'none';
    } else if (!this.demoMode) {
      document.getElementById('btnGrantAccess').style.display = '';
    }
    // ── Migrate old kw_maengel → kw_status if needed ──
    this.migrateDB();
    this._ansichtBereit = false;
    this.startPolling();

    // Mark sync as ready after a short delay (file handle needs to stabilize after F5)
    this._syncReady = false;
    setTimeout(() => { this._syncReady = true; }, 3000);

    // ── Default-Filter: Gartenbauberufe (Gärtner + Fachwerker) vorauswählen ──
    if (this.filterFachrichtungen.length === 0) {
      const gaertnerIds = this.query("SELECT id FROM fachrichtungen WHERE typ IN ('Gärtner','Fachwerker')").map(r => r.id);
      if (gaertnerIds.length > 0) {
        this.filterFachrichtungen = gaertnerIds;
        this._updateBgButton();
      }
    }

    // ── Default-Filter: Zuständiges Amt = 93 RP Freiburg ──
    if (this.filterAmt.length === 0) {
      const hasFreiburg = this.scalar("SELECT COUNT(*) FROM schueler WHERE zustaendiges_amt='93'");
      if (hasFreiburg > 0) {
        this.filterAmt = ['93'];
        this._updateAmtButton();
      }
    }
    // Dieser Stand ist der Standard – solange er gilt, zeigt der Balken einen Chip
    this._filterStandardMerken();

    // Ansicht, Anmeldung und damit jede Eingabe erst, wenn Protokolle und
    // Absturzpuffer eingelesen sind (siehe _startSchranke)
    this._startSchranke(() => this._ansichtStarten());
  },
  // ── Startschranke ──
  // Beim Start steht zuerst nur der nackte Snapshot im Speicher; die Änderungen
  // des Tages liegen in den Protokollen, die _bootstrapV3 erst liest. Früher
  // öffnete sich die letzte Ansicht schon nach 100 ms: die Übersicht legte
  // fehlende Kontrollergebnisse leer an (mit der Uhrzeit des Neuladens), und die
  // echten Ergebnisse aus dem Protokoll galten danach als älter und wurden
  // verworfen – F5 am Kontrolltag löschte so Ergebnisse, nach der nächsten
  // Kompaktierung bei allen. Deshalb: Ladeanzeige bis Bootstrap und Absturz-
  // puffer fertig sind. Nach START_MAX_MS geht es mit Warnung trotzdem weiter.
  START_MAX_MS: 180000,
  _startFertig: null,
  _ansichtBereit: true,
  async _startSchranke(weiter) {
    const fertig = this._startFertig;
    if (!fertig) { this._ansichtBereit = true; return weiter(); }
    this.showLoading('Änderungen aus den Protokollen werden eingelesen…');
    let wecker = null;
    const ok = await Promise.race([
      fertig.then(() => true, () => true),
      new Promise(r => { wecker = setTimeout(() => r(false), this.START_MAX_MS); }),
    ]);
    if (wecker) clearTimeout(wecker);
    this.hideLoading();
    if (!ok) {
      this.toast('Das Netzlaufwerk antwortet sehr langsam – die letzten Änderungen der Kollegen fehlen noch und erscheinen, sobald sie gelesen sind. Bitte vor der Eingabe kurz warten.', 'warning', 20000);
      try { BhkSpur.notiere('netz', 'Start ohne fertig gelesene Protokolle', { ok: false, fehler: 'Zeitlimit', info: `${Math.round(this.START_MAX_MS / 1000)} s` }); } catch(e) {}
    }
    this._ansichtBereit = true;
    weiter();
  },
  _ansichtStarten() {
    const validViews = ['dashboard','stammdaten','import','planung','kontrolle','nacherfassung','wiedervorlagen','berichte','einstellungen','hilfe'];
    const hashView = location.hash.replace('#','');

    // ── Restore current user ── (VOR der Ansicht: „letzte Ansicht" ist
    // benutzerbezogen gespeichert und griff sonst nie)
    try { this.currentUser = localStorage.getItem('bhk_current_user') || ''; } catch(e) {}
    this._populateUserSelect();
    if (this.currentUser) this._restoreUserSettings();
    // Anmeldung: Wer arbeitet an diesem Rechner? (im Demo-Modus nicht)
    if (!this.demoMode) setTimeout(() => { try { this.anmeldung(); } catch(e) {} }, 50);

    // ── Restore last position after reload ──
    // Ein ausdrücklicher Hash (#planung, Lesezeichen/Link) gewinnt gegen die
    // gemerkte letzte Ansicht
    let restored = false;
    if (hashView && validViews.includes(hashView)) { this.navigate(hashView); restored = true; }
    try {
      const lastView = restored ? '' : (App.uGet('last_view') || '');
      const pos = JSON.parse(App.uGet('last_position') || 'null');

      if (lastView === 'kontrolle' && pos && pos.terminId && (Date.now() - pos.timestamp < 4 * 60 * 60 * 1000)) {
        // Kontrolle with specific position (< 4h old)
        const termin = this.query('SELECT id FROM kontrolltermine WHERE id=?', [pos.terminId]);
        if (termin.length) {
          this.navigate('kontrolle');
          setTimeout(() => {
            const sel = document.getElementById('selKontrolltermin');
            if (sel) sel.value = pos.terminId;
            KontrolleHandler.loadTermin(pos.terminId);
            setTimeout(() => {
              if (pos.schuelerId) {
                const idx = KontrolleHandler.currentSchuelerList.findIndex(s => s.id === pos.schuelerId);
                if (idx >= 0) KontrolleHandler.currentIndex = idx;
              }
              if (pos.viewMode === 'einzeln') {
                KontrolleHandler._viewMode = 'einzeln';
                KontrolleHandler.enterSchüler();
              }
            }, 150);
          }, 100);
          restored = true;
          console.log(`[Session] Kontrolle wiederhergestellt: Termin ${pos.terminId}, Azubi ${pos.schuelerId}`);
        }
      } else if (lastView && validViews.includes(lastView)) {
        // Any other view → navigate directly
        this.navigate(lastView);
        restored = true;
        console.log(`[Session] View wiederhergestellt: ${lastView}`);
      }
    } catch(e) { console.warn('[Session] Restore failed:', e.message); }

    if (!restored) {
      this.navigate(validViews.includes(hashView) ? hashView : 'dashboard');
    }
    window.addEventListener('hashchange', () => {
      const v = location.hash.replace('#','');
      if (validViews.includes(v) && v !== App.currentView) App.navigate(v, true);
    });
    // Zurück-Taste bei offenem Modal: Modal schließen statt Ansicht verlassen
    window.addEventListener('popstate', () => {
      // Zurück-Schritt aus closeModal() – nicht als Nutzer-Zurück werten
      if (App._modalBackPending) { App._modalBackPending = false; App._hashNachBackSetzen(); return; }
      const overlay = document.getElementById('modalOverlay');
      if (App._modalHistoryPushed && overlay && overlay.classList.contains('active')) {
        App._modalHistoryPushed = false;
        App.closeModal(true);
      }
    });
    this._initSidebarResize();
    this._restoreSidebarState();
    this._restoreFilterPanel();
    this._updateFilterCount();
    this._applySidebarVisibility();
  },

  // ── Sidebar Feature Toggle System ──
  SIDEBAR_FEATURES: {
    nacherfassung: { label: 'Nacherfassung (vergangene Durchsichten)', default: false },
    kontrolle: { label: 'Durchsicht (Kontrolltag)', default: true },
  },

  _getSidebarVisibility() {
    try { return JSON.parse(App.uGet('sidebar_features') || '{}'); } catch(e) { return {}; }
  },

  _applySidebarVisibility() {
    const vis = this._getSidebarVisibility();
    document.querySelectorAll('.sidebar-optional').forEach(el => {
      const key = el.dataset.feature;
      const show = vis[key] !== undefined ? vis[key] : (this.SIDEBAR_FEATURES[key]?.default ?? true);
      el.style.display = show ? '' : 'none';
    });
  },

  _toggleSidebarFeature(key, enabled) {
    const vis = this._getSidebarVisibility();
    vis[key] = enabled;
    App.uSet('sidebar_features', JSON.stringify(vis));
    this._applySidebarVisibility();
  },

  _initSidebarResize() {
    const handle = document.getElementById('sidebarResize');
    const sidebar = document.getElementById('sidebarNav');
    if (!handle || !sidebar) return;
    // Restore saved width
    try {
      const saved = App.uGet('sidebar_w');
      if (saved) { const w = parseInt(saved); if (w >= 160 && w <= 400) sidebar.style.width = w + 'px'; }
    } catch(e) {}
    let dragging = false, startX = 0, startW = 0;
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true; startX = e.clientX; startW = sidebar.offsetWidth;
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const newW = Math.min(400, Math.max(160, startW + e.clientX - startX));
      sidebar.style.width = newW + 'px';
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try { App.uSet('sidebar_w', sidebar.offsetWidth); } catch(e) {}
    });
  },

  migrateDB() {
    // Last-Write-Wins-Stempel reisen mit dem Snapshot (siehe _stampsSpeichern)
    try { this.db.run('CREATE TABLE IF NOT EXISTS bhk_stamps (k TEXT PRIMARY KEY, v TEXT NOT NULL)'); } catch(e) {}
    // Papierkorb (gelöschte Azubis/Termine, 90 Tage) – auch auf Bestands-DBs
    try {
      this.db.run(`CREATE TABLE IF NOT EXISTS bhk_papierkorb (
        id INTEGER PRIMARY KEY AUTOINCREMENT, art TEXT NOT NULL, ref_id INTEGER,
        label TEXT DEFAULT '', daten TEXT NOT NULL, geloescht_von TEXT DEFAULT '',
        geloescht_am TEXT DEFAULT (datetime('now','localtime')))`);
      this.db.run("DELETE FROM bhk_papierkorb WHERE geloescht_am < datetime('now','localtime','-90 days')");
    } catch(e) { console.warn('Papierkorb-Migration:', e); }
    try {
      // Ensure new tables exist (SCHEMA handles CREATE IF NOT EXISTS)
      // wiedervorlage_notizen fehlte als einzige Zusatztabelle in beiden
      // Migrationen: auf gewachsenen Datenbanken schlugen alle Abfragen darauf fehl.
      this.db.run(`CREATE TABLE IF NOT EXISTS wiedervorlage_notizen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wiedervorlage_id INTEGER REFERENCES wiedervorlagen(id),
      notiz TEXT DEFAULT '',
      erstellt_am TEXT DEFAULT (datetime('now','localtime')),
      erstellt_von TEXT DEFAULT ''
    )`);
      // Import-Historie (nachvollziehbar, wer wann was importiert hat)
      this.db.run(`CREATE TABLE IF NOT EXISTS import_historie (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
      typ TEXT DEFAULT 'azubis',
      datei TEXT DEFAULT '',
      bearbeiter TEXT DEFAULT '',
      zeilen INTEGER DEFAULT 0,
      neu INTEGER DEFAULT 0,
      aktualisiert INTEGER DEFAULT 0,
      uebersprungen INTEGER DEFAULT 0,
      fehler INTEGER DEFAULT 0,
      datums_fehler INTEGER DEFAULT 0,
      datumsformat TEXT DEFAULT '',
      details_json TEXT DEFAULT '[]'
    )`);
      // Idempotenz-Ledger auch in der Arbeitskopie vorhalten
      this.db.run(`CREATE TABLE IF NOT EXISTS bhk_applied_ops (op_uid TEXT PRIMARY KEY, ts TEXT DEFAULT '')`);
      // Tombstones (Lösch-Propagation) – auch auf Bestands-DBs anlegen + alte Einträge räumen
      this.db.run(`CREATE TABLE IF NOT EXISTS bhk_tombstones (
        tabelle TEXT NOT NULL, key TEXT NOT NULL,
        geloescht_am TEXT DEFAULT (datetime('now','localtime')),
        PRIMARY KEY (tabelle, key))`);
      try { this.db.run("DELETE FROM bhk_tombstones WHERE geloescht_am < datetime('now','localtime','-60 days')"); } catch(e) {}
      this.db.run(`CREATE TABLE IF NOT EXISTS bhk_papierkorb (
        id INTEGER PRIMARY KEY AUTOINCREMENT, art TEXT NOT NULL, ref_id INTEGER,
        label TEXT DEFAULT '', daten TEXT NOT NULL, geloescht_von TEXT DEFAULT '',
        geloescht_am TEXT DEFAULT (datetime('now','localtime')))`);
      // Add columns to kontrollergebnisse if missing
      const keCols = this.query("PRAGMA table_info(kontrollergebnisse)").map(r => r.name);
      if (!keCols.includes('geprueft_kws')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN geprueft_kws TEXT DEFAULT '{}'");
      }
      if (!keCols.includes('durchsicht_nr')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN durchsicht_nr INTEGER DEFAULT 1");
      }
      if (!keCols.includes('bescheinigungen_anzahl')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN bescheinigungen_anzahl INTEGER DEFAULT 0");
      }
      if (!keCols.includes('anwesend')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN anwesend INTEGER DEFAULT 1");
      }
      if (!keCols.includes('geaendert_von')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN geaendert_von TEXT DEFAULT ''");
      }
      // Manuelle Abwahl der AP-Zulassung dauerhaft merken (war nur im Speicher →
      // nach Reload bzw. beim Kollegen setzte die Automatik sie wieder auf 1)
      if (!keCols.includes('zulassung_manuell')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN zulassung_manuell INTEGER DEFAULT 0");
      }
      // Prüfer, der das Ergebnis festgestellt hat (Unterschrift im Bogen) –
      // geaendert_von ist nur der letzte Schreiber
      if (!keCols.includes('pruefer')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN pruefer TEXT DEFAULT ''");
      }
      // Pauschal nacherfasste Fehltage (nicht KW-genau, z.B. aus dem Papierbogen):
      // fehltage_gesamt = Summe der KW-Einträge + dieser Pauschalwert
      if (!keCols.includes('fehltage_pauschal')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN fehltage_pauschal INTEGER DEFAULT 0");
      }
      // 1.1 / 1.5 vorhanden, aber nicht GEFÜHRT (Inhalte nicht laufend angekreuzt
      // bzw. Zusammenstellung nicht ergänzt): '' | 'ja' | 'nein'
      if (!keCols.includes('p_1_1_gefuehrt')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_1_gefuehrt TEXT DEFAULT ''");
      }
      if (!keCols.includes('p_1_5_gefuehrt')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_5_gefuehrt TEXT DEFAULT ''");
      }
      // 1.1 vorhanden, aber nicht unterschrieben: '' | 'ja' | 'nein' (= Unterschrift fehlt)
      if (!keCols.includes('p_1_1_unterschrift')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN p_1_1_unterschrift TEXT DEFAULT ''");
      }
      // Vorlage des Berichtshefts (Papier / digital / wird digital nachgereicht) + Notiz
      if (!keCols.includes('heft_form')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN heft_form TEXT DEFAULT ''");
      }
      if (!keCols.includes('heft_notiz')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN heft_notiz TEXT DEFAULT ''");
      }
      // Anzahl Pflanzenberichte (optional)
      if (!keCols.includes('pflanzenberichte_anzahl')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN pflanzenberichte_anzahl INTEGER DEFAULT 0");
      }
      if (!keCols.includes('zulassung_ap')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN zulassung_ap INTEGER DEFAULT 0");
      }
      if (!keCols.includes('pruefungsausschuss')) {
        this.db.run("ALTER TABLE kontrollergebnisse ADD COLUMN pruefungsausschuss INTEGER DEFAULT 0");
      }
      // Aktive Sitzung tracking
      this.db.run(`CREATE TABLE IF NOT EXISTS aktive_sitzung (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kontrolltermin_id INTEGER, schueler_id INTEGER,
        pruefer TEXT DEFAULT '', seit TEXT DEFAULT (datetime('now','localtime')),
        UNIQUE(kontrolltermin_id, pruefer)
      )`);
      // Betriebe table
      this.db.run(`CREATE TABLE IF NOT EXISTS betriebe (
        id INTEGER PRIMARY KEY AUTOINCREMENT, betriebsnummer TEXT DEFAULT '',
        name TEXT NOT NULL, firma TEXT DEFAULT '', ansprechpartner TEXT DEFAULT '',
        strasse TEXT DEFAULT '', plz TEXT DEFAULT '', ort TEXT DEFAULT '',
        telefon TEXT DEFAULT '', fax TEXT DEFAULT '', email TEXT DEFAULT '',
        UNIQUE(betriebsnummer)
      )`);
      const sCols = this.query("PRAGMA table_info(schueler)").map(r => r.name);
      if (!sCols.includes('betrieb_id')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN betrieb_id INTEGER DEFAULT NULL");
      }
      if (!sCols.includes('status')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN status TEXT DEFAULT 'aktiv'");
      }
      if (!sCols.includes('ap_zugelassen')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN ap_zugelassen INTEGER DEFAULT 0");
      }
      if (!sCols.includes('ap_bestanden')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN ap_bestanden INTEGER DEFAULT 0");
      }
      if (!sCols.includes('inaktiv_grund')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN inaktiv_grund TEXT DEFAULT ''");
      }
      if (!sCols.includes('inaktiv_datum')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN inaktiv_datum TEXT DEFAULT ''");
      }
      if (!sCols.includes('zustaendiges_amt')) {
        this.db.run("ALTER TABLE schueler ADD COLUMN zustaendiges_amt TEXT DEFAULT ''");
      }
      // Versandnachweis + Mahnstufe je Wiedervorlage (Paket E5)
      try {
        const wvCols = this.query("PRAGMA table_info(wiedervorlagen)").map(r => r.name);
        if (!wvCols.includes('versand_datum')) this.db.run("ALTER TABLE wiedervorlagen ADD COLUMN versand_datum TEXT DEFAULT ''");
        if (!wvCols.includes('versand_art')) this.db.run("ALTER TABLE wiedervorlagen ADD COLUMN versand_art TEXT DEFAULT ''");
        if (!wvCols.includes('mahnstufe')) this.db.run("ALTER TABLE wiedervorlagen ADD COLUMN mahnstufe INTEGER DEFAULT 0");
        if (!wvCols.includes('erledigt_behoben')) this.db.run("ALTER TABLE wiedervorlagen ADD COLUMN erledigt_behoben TEXT DEFAULT ''");
      } catch(e) { console.warn('WV-Spalten:', e.message); }
      // Clean stale sessions (silent – don't track as dirty op)
      try { this.db.run("DELETE FROM aktive_sitzung WHERE seit < datetime('now','localtime','-30 minutes')"); } catch(e) {}
      // kw_status.bemerkung for "I - Sonstiges" notes
      try { this.db.run("ALTER TABLE kw_status ADD COLUMN bemerkung TEXT DEFAULT ''"); } catch(e) {}
      // schueler: telefon + email
      try { this.db.run("ALTER TABLE schueler ADD COLUMN telefon TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN email TEXT DEFAULT ''"); } catch(e) {}
      // pruefer: telefon (Briefkopf der PDF-Briefe)
      try { this.db.run("ALTER TABLE pruefer ADD COLUMN telefon TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE pruefer ADD COLUMN signatur TEXT DEFAULT ''"); } catch(e) {}
      // schueler: geschlecht (m/w/d)
      try { this.db.run("ALTER TABLE schueler ADD COLUMN geschlecht TEXT DEFAULT ''"); } catch(e) {}
      // schueler: schulabschluss + pruefungserfolg
      try { this.db.run("ALTER TABLE schueler ADD COLUMN schulabschluss TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN pruefungserfolg TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN pruefungserfolg_wdh1 TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN pruefungserfolg_wdh2 TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN bav_status TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN zwischenpruefung TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN landesfachklasse TEXT DEFAULT ''"); } catch(e) {}
      // berufsschulen: email_cc + ansprechpartner_json
      try { this.db.run("ALTER TABLE berufsschulen ADD COLUMN email_cc TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE berufsschulen ADD COLUMN ansprechpartner_json TEXT DEFAULT '[]'"); } catch(e) {}
      // Stammdaten-Aliase (alte Schreibweisen → Ziel, Import-Wächter)
      try { this.db.run("CREATE TABLE IF NOT EXISTS stammdaten_aliase (art TEXT NOT NULL, norm TEXT NOT NULL, alias TEXT NOT NULL, ziel_id INTEGER NOT NULL, erstellt_am TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY (art, norm))"); } catch(e) {}
      // betriebe: vorname + zusatzbezeichnung
      try { this.db.run("ALTER TABLE betriebe ADD COLUMN vorname TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE betriebe ADD COLUMN zusatzbezeichnung TEXT DEFAULT ''"); } catch(e) {}
      // kontrolltermine: typ (schulkontrolle vs einsendung)
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN typ TEXT DEFAULT 'schulkontrolle'"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN berufsschule_id INTEGER DEFAULT NULL"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN angefragt_am TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN ort TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN archiviert_am TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN nachholung TEXT DEFAULT ''"); } catch(e) {}
      // Versandstand der Nachbereitung (wer hat wann wen angeschrieben)
      try { this.db.run(this.TERMIN_VERSAND_SQL); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN angefragt_von TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN bestaetigt_am TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN nachbereitet_am TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE kontrolltermine ADD COLUMN aufteilung TEXT DEFAULT ''"); } catch(e) {}
      // Relax fachrichtungen CHECK constraint + add new professions
      try {
        const chk = this.query("SELECT sql FROM sqlite_master WHERE name='fachrichtungen'")[0]?.sql || '';
        if (chk.includes("IN ('Gärtner','Fachwerker')")) {
          this.db.run("CREATE TABLE fachrichtungen_new (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL DEFAULT '', bezeichnung TEXT NOT NULL, typ TEXT DEFAULT 'Gärtner', UNIQUE(code))");
          this.db.run("INSERT INTO fachrichtungen_new SELECT * FROM fachrichtungen");
          this.db.run("DROP TABLE fachrichtungen");
          this.db.run("ALTER TABLE fachrichtungen_new RENAME TO fachrichtungen");
          console.debug('fachrichtungen CHECK constraint removed');
        }
      } catch(e) { console.warn('fachrichtungen migration:', e.message); }
      // Fix old codes without leading zero (31→031 etc.)
      [['31','031'],['32','032'],['33','033'],['34','034'],['35','035'],['36','036'],['37','037']].forEach(([old,nw]) => {
        try { this.db.run("UPDATE fachrichtungen SET code=? WHERE code=?", [nw, old]); } catch(e) {}
      });
      // Insert all new professions (INSERT OR IGNORE = safe for existing DBs)
      const newBerufe = [
        ['030','Gärtner (allgemein)','Gärtner'],['170','Gartenbaufachwerker (allg.)','Fachwerker'],
        ['010','Landwirt','Landwirt'],['015','Landwirtschaftsfachwerker/in','Landwirt'],
        ['020','Hauswirtschafter','Hauswirtschaft'],['021','Hauswirtschafter LW','Hauswirtschaft'],
        ['160','Hauswirtschaftshelfer','Hauswirtschaft'],['161','Fachpraktiker/in Hauswirtschaft','Hauswirtschaft'],
        ['040','Winzer','Winzer'],
        ['050','Tierwirt (allgemein)','Tierwirt'],['051','Tierwirt: Rinderhaltung','Tierwirt'],
        ['052','Tierwirt: Schweinehaltung','Tierwirt'],['054','Tierwirt: Geflügelhaltung','Tierwirt'],
        ['055','Tierwirt: Schäferei','Tierwirt'],['056','Tierwirt: Imkerei','Tierwirt'],
        ['060','Pferdewirt (allgemein)','Pferdewirt'],['061','Pferdewirt: Pferdezucht und -haltung','Pferdewirt'],
        ['062','Pferdewirt: Reiten','Pferdewirt'],['063','Pferdewirt: Rennreiten','Pferdewirt'],
        ['064','Pferdewirt: Trabrennfahren','Pferdewirt'],['065','Pferdewirt: Pferdehaltung und Service','Pferdewirt'],
        ['066','Pferdewirt: Pferdezucht','Pferdewirt'],['067','Pferdewirt: Klassische Reitausbildung','Pferdewirt'],
        ['068','Pferdewirt: Pferderennen','Pferdewirt'],['069','Pferdewirt: Spezialreitweisen','Pferdewirt'],
        ['070','Fischwirt (allgemein)','Fischwirt'],['071','Fischwirt: Fischhaltung und Fischzucht','Fischwirt'],
        ['072','Fischwirt: Seen- und Flussfischerei','Fischwirt'],['073','Fischwirt: Kleine Hochsee-/Küstenfischerei','Fischwirt'],
        ['074','Fischwirt: Aquakultur und Binnenfischerei','Fischwirt'],['075','Fischwirt: Küstenfischerei/Hochseefischerei','Fischwirt'],
        ['080','Fachkraft Agrarservice','Agrar/Forst'],['081','Pflanzentechnologe/in','Agrar/Forst'],
        ['091','Revierjäger/in','Agrar/Forst'],['092','Forstwirt/in','Agrar/Forst'],
        ['110','Molkereifachmann','Milchwirtschaft'],['111','Milchtechnologe/in','Milchwirtschaft'],
        ['121','Milchwirtschaftl. Laborant/in','Milchwirtschaft']
      ];
      newBerufe.forEach(([c,b,t]) => {
        try { this.db.run("INSERT OR IGNORE INTO fachrichtungen (code,bezeichnung,typ) VALUES (?,?,?)", [c,b,t]); } catch(e) {}
      });
      // Relax CHECK constraint on abschlussjahrgaenge.typ to allow Frühjahr/Herbst
      try {
        const jgChk = this.query("SELECT sql FROM sqlite_master WHERE name='abschlussjahrgaenge'")[0]?.sql || '';
        if (jgChk.includes("IN ('Sommer','Winter')") && !jgChk.includes('Frühjahr')) {
          this.db.run("CREATE TABLE abschlussjahrgaenge_new AS SELECT * FROM abschlussjahrgaenge");
          this.db.run("DROP TABLE abschlussjahrgaenge");
          this.db.run(`CREATE TABLE abschlussjahrgaenge (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            bezeichnung TEXT NOT NULL UNIQUE,
            typ TEXT NOT NULL DEFAULT '',
            jahr INTEGER,
            pruefungstermin TEXT DEFAULT '',
            aktiv INTEGER DEFAULT 1
          )`);
          this.db.run("INSERT INTO abschlussjahrgaenge SELECT * FROM abschlussjahrgaenge_new");
          this.db.run("DROP TABLE abschlussjahrgaenge_new");
          console.debug('abschlussjahrgaenge CHECK constraint expanded: +Frühjahr, +Herbst');
        }
      } catch(e) { console.warn('abschlussjahrgaenge migration:', e.message); }
      // kontrolltermin_schueler junction table for Einsendungen
      this.db.run("CREATE TABLE IF NOT EXISTS kontrolltermin_schueler (id INTEGER PRIMARY KEY AUTOINCREMENT, kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE, schueler_id INTEGER REFERENCES schueler(id), UNIQUE(kontrolltermin_id, schueler_id))");
      // Migrate: copy firma→zusatzbezeichnung if zusatzbezeichnung empty (one-time)
      try { this.db.run("UPDATE betriebe SET zusatzbezeichnung=firma WHERE zusatzbezeichnung='' AND firma!=''"); } catch(e) {}
      // Remove LLM settings (CSO security requirement)
      try { this.db.run("DELETE FROM einstellungen WHERE schluessel LIKE 'llm_%'"); } catch(e) {}
      // Relax CHECK constraint on kw_status/kw_maengel to allow AJ 4 (Verlängerer)
      try {
        const chk = this.query("SELECT sql FROM sqlite_master WHERE name='kw_status'")[0]?.sql || '';
        if (chk.includes('IN (1,2,3)')) {
          this.db.run("CREATE TABLE kw_status_new AS SELECT * FROM kw_status");
          this.db.run("DROP TABLE kw_status");
          this.db.run(`CREATE TABLE kw_status (
            id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER NOT NULL REFERENCES schueler(id),
            ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
            kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
            maengel_codes TEXT DEFAULT '', behobene_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
            geprueft INTEGER DEFAULT 0, bemerkung TEXT DEFAULT '',
            erstellt_bei INTEGER DEFAULT NULL, behoben_bei INTEGER DEFAULT NULL,
            UNIQUE(schueler_id, ausbildungsjahr, kalenderwoche))`);
          this.db.run("INSERT OR IGNORE INTO kw_status (id,schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes,fehltage,geprueft,bemerkung,erstellt_bei,behoben_bei) SELECT id,schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,behobene_codes,fehltage,geprueft,COALESCE(bemerkung,''),erstellt_bei,behoben_bei FROM kw_status_new");
          this.db.run("DROP TABLE kw_status_new");
          console.debug('kw_status CHECK constraint relaxed to BETWEEN 1 AND 4');
        }
      } catch(e) { console.warn('kw_status migration:', e.message); }
      try {
        const chk2 = this.query("SELECT sql FROM sqlite_master WHERE name='kw_maengel'")[0]?.sql || '';
        if (chk2.includes('IN (1,2,3)')) {
          this.db.run("CREATE TABLE kw_maengel_new AS SELECT * FROM kw_maengel");
          this.db.run("DROP TABLE kw_maengel");
          this.db.run(`CREATE TABLE kw_maengel (
            id INTEGER PRIMARY KEY AUTOINCREMENT, kontrollergebnis_id INTEGER NOT NULL REFERENCES kontrollergebnisse(id),
            ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
            kalenderwoche INTEGER, maengel_codes TEXT DEFAULT '', fehltage INTEGER DEFAULT 0,
            UNIQUE(kontrollergebnis_id, ausbildungsjahr, kalenderwoche))`);
          this.db.run("INSERT OR IGNORE INTO kw_maengel SELECT * FROM kw_maengel_new");
          this.db.run("DROP TABLE kw_maengel_new");
        }
      } catch(e) { console.warn('kw_maengel migration:', e.message); }
      // Default Textbausteine if not set (unified for Bemerkung + Sonstiges)
      const hasTB = this.query("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'");
      if (!hasTB.length) {
        // Migrate from old key if exists
        const oldTB = this.query("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_sonstiges'");
        if (oldTB.length) {
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [oldTB[0].wert]);
          this.db.run("DELETE FROM einstellungen WHERE schluessel='textbausteine_sonstiges'");
        } else {
          this.db.run("INSERT OR IGNORE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)",
            [JSON.stringify([
              'Wetterbericht fehlt durchgehend',
              'Unterschrift Ausbilder fehlt',
              'Erfahrungsberichte zu Wetter nachzureichen per E-Mail',
              'Berichte komplett lückenhaft – persönliches Gespräch empfohlen',
              'Berichtsheft ordentlich und vollständig geführt',
              'Fehltage-Nachweise nicht beigelegt',
              'Überbetriebliche Ausbildungsnachweise fehlen',
              'Ausbildungsplan nicht abgeheftet',
              'Berichtsheft nicht vollständig unterschrieben',
              'Erfahrungsberichte fehlen teilweise',
              'Wochenberichte zu knapp / nicht aussagekräftig',
              'Zeichnungen/Skizzen fehlen',
              'Berichtsheft verschmutzt / unordentlich',
              'Ausbildungsnachweis nicht chronologisch geordnet',
              this.TB_FEHLTAGE
            ])]);
        }
      }
      // Nachträglich ergänzter Standard-Baustein. Bestehende Datenbanken haben die
      // Liste bereits, deshalb MUSS das außerhalb der Erst-Befüllung laufen.
      // Einmalig (Merker), damit eine bewusste Löschung nicht bei jedem Start
      // zurückkommt.
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='tb_fehltage_ergaenzt'")) {
          const tb = JSON.parse(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
          if (Array.isArray(tb) && !tb.includes(this.TB_FEHLTAGE)) {
            tb.push(this.TB_FEHLTAGE);
            this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(tb)]);
          }
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('tb_fehltage_ergaenzt','1')");
        }
        // Fassung mit Hinweis auf § 8 Abs. 2 BBiG ersetzt den alten Wortlaut (einmalig)
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='tb_fehltage_v2'")) {
          const tb = JSON.parse(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
          if (Array.isArray(tb)) {
            const i = tb.indexOf(this.TB_FEHLTAGE_ALT);
            if (i >= 0 && !tb.includes(this.TB_FEHLTAGE)) { tb[i] = this.TB_FEHLTAGE; this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(tb)]); }
          }
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('tb_fehltage_v2','1')");
        }
      } catch(e) { console.warn('Textbaustein-Migration:', e); }
      // Wetterbeobachtungen sind für alle Pflicht (Nov. 2026): die Zusätze
      // E-Mail-Signaturen aus SIGNATUR_VORGABEN einmalig eintragen (nur wo noch
      // keine steht) – danach gilt, was im Prüfer-Dialog steht, auch „leer“
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='signatur_vorgabe_v1'")) {
          Object.entries(this.SIGNATUR_VORGABEN).forEach(([name, sig]) => this.db.run("UPDATE pruefer SET signatur=? WHERE name=? AND COALESCE(signatur,'')=''", [sig, name]));
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('signatur_vorgabe_v1','1')");
        }
      } catch(e) { console.warn('Signatur-Vorgabe:', e); }
      // Gestaltete Signatur (Verweise, Logo, Linien): wer noch genau die
      // Textfassung der Vorgabe trägt, bekommt die neue – eigene Texte bleiben
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='signatur_vorgabe_v2'")) {
          Object.entries(this.SIGNATUR_VORGABEN).forEach(([name, sig]) => {
            const alt = this.scalar('SELECT signatur FROM pruefer WHERE name=?', [name]);
            if (alt && alt !== sig && this.signaturText(alt) === this.signaturText(sig) && !this.signaturGestaltet(alt)) this.db.run('UPDATE pruefer SET signatur=? WHERE name=?', [sig, name]);
          });
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('signatur_vorgabe_v2','1')");
        }
      } catch(e) { console.warn('Signatur-Vorgabe (gestaltet):', e); }
      // „nur bei Zusatzvereinbarung“ fallen aus den Standard-Textbausteinen und
      // aus gespeicherten Vorlagen heraus (einmalig, nur der alte Wortlaut)
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='wetter_pflicht_v1'")) {
          const tb = JSON.parse(this.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
          if (Array.isArray(tb)) {
            const neu = tb.map(t => this.WETTER_TEXT_ALT[t] || t).filter((t, i, a) => a.indexOf(t) === i);
            if (JSON.stringify(neu) !== JSON.stringify(tb)) this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(neu)]);
          }
          this.query("SELECT schluessel, wert FROM einstellungen WHERE schluessel LIKE 'vorlage_%'").forEach(r => {
            let w = String(r.wert || '');
            Object.keys(this.WETTER_TEXT_ALT).forEach(alt => { if (w.includes(alt)) w = w.split(alt).join(this.WETTER_TEXT_ALT[alt]); });
            if (w !== r.wert) this.db.run('UPDATE einstellungen SET wert=? WHERE schluessel=?', [w, r.schluessel]);
          });
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('wetter_pflicht_v1','1')");
        }
      } catch(e) { console.warn('Wetter-Pflicht-Migration:', e); }
      // „Sachberichte“ heißen „Erfahrungsberichte“ – auch in gespeicherten
      // Textbausteinen und von Hand angepassten Vorlagen (einmalig)
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='erfahrungsberichte_v1'")) {
          const um = (t) => String(t == null ? '' : t).replace(/Sachbericht/g, 'Erfahrungsbericht');
          const roh = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'");
          if (roh && roh !== um(roh)) this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [um(roh)]);
          this.query("SELECT schluessel, wert FROM einstellungen WHERE schluessel LIKE 'vorlage_%'").forEach(r => {
            if (r.wert !== um(r.wert)) this.db.run('UPDATE einstellungen SET wert=? WHERE schluessel=?', [um(r.wert), r.schluessel]);
          });
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('erfahrungsberichte_v1','1')");
        }
      } catch(e) { console.warn('Umbenennung Erfahrungsberichte:', e); }
      // Bestätigung „ohne Beanstandung“: der feste Schlusssatz „es besteht kein
      // weiterer Handlungsbedarf“ wird zum Platzhalter {hinweis}, damit bei
      // vorhandenen Bemerkungen „bitte beachten Sie die Bemerkungen“ steht –
      // auch in einer von Hand angepassten Vorlage (einmalig)
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_hinweis_v1'")) {
          const body = this.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_betrieb_ok_body'") || '';
          if (body && !body.includes('{hinweis}') && /es besteht kein weiterer Handlungsbedarf\.?/.test(body)) {
            this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_betrieb_ok_body',?)", [body.replace(/es besteht kein weiterer Handlungsbedarf\.?/, '{hinweis}')]);
          }
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_hinweis_v1','1')");
        }
      } catch(e) { console.warn('Vorlagen-Migration:', e); }
      // Nachhol-Aufforderung: der Satz mit Frist und Form kommt jetzt aus
      // {nachreich_satz} (Datum, Form und Ort je Termin) – auch in einer von
      // Hand angepassten Vorlage, wenn dort noch der bisherige Satz steht (einmalig)
      try {
        if (!this.scalar("SELECT wert FROM einstellungen WHERE schluessel='vorlage_nachreich_v1'")) {
          Object.entries(this.NACHREICH_SATZ_ALT).forEach(([typ, satz]) => {
            const key = 'vorlage_' + typ + '_body';
            const body = this.scalar('SELECT wert FROM einstellungen WHERE schluessel=?', [key]) || '';
            if (body && !body.includes('{nachreich_satz}') && body.includes(satz)) this.db.run('INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?,?)', [key, body.replace(satz, '{nachreich_satz}')]);
          });
          this.db.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('vorlage_nachreich_v1','1')");
        }
      } catch(e) { console.warn('Vorlagen-Migration Nachholung:', e); }
      // Teil 1.2 heißt jetzt „Zusatzvereinbarung zur Berichtsheftführung liegt vor“
      // (Erfahrungsberichte, Pflanze der Woche; Wetter ist für alle Pflicht). Bisher setzte
      // „In Ordnung“ das Feld automatisch auf „ja“ (ohne fachliche Bedeutung) –
      // diese Automatik-Werte werden einmalig geleert, der Prüfer setzt den
      // neuen Wert bei der nächsten Durchsicht (Wert wird weitervererbt).
      try { this._migrateZusatzvereinbarung(this.db); } catch(e) { console.warn('Zusatzvereinbarung-Migration:', e); }
      // Blockplan table for school presence weeks
      try {
        this.db.run(`CREATE TABLE IF NOT EXISTS blockplan (
          id INTEGER PRIMARY KEY AUTOINCREMENT, berufsschule_id INTEGER REFERENCES berufsschulen(id),
          schuljahr TEXT DEFAULT '2025/2026', lehrjahr INTEGER DEFAULT 1, kalenderwoche INTEGER NOT NULL,
          UNIQUE(berufsschule_id, schuljahr, lehrjahr, kalenderwoche))`);
      } catch(e) {}
      // Ensure default pruefer exist (deduplicate first for existing DBs)
      try {
        // Remove duplicates: keep lowest id per name
        this.db.run(`DELETE FROM pruefer WHERE id NOT IN (SELECT MIN(id) FROM pruefer GROUP BY name)`);
        // Add unique index if not exists
        try { this.db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_pruefer_name ON pruefer(name)'); } catch(e) {}
      } catch(e) { console.warn('Pruefer dedup:', e); }
      // Standard-Prüfer werden NUR beim Anlegen einer neuen Datenbank
      // (SEED_DATA) eingetragen – ein gelöschter Prüfer kam sonst bei jedem
      // Start wieder.
      // Ensure kw_status and durchsicht_snapshots tables exist
      this.db.run(`CREATE TABLE IF NOT EXISTS kw_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schueler_id INTEGER NOT NULL REFERENCES schueler(id),
        ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
        kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
        maengel_codes TEXT DEFAULT '',
        behobene_codes TEXT DEFAULT '',
        fehltage INTEGER DEFAULT 0,
        geprueft INTEGER DEFAULT 0,
        bemerkung TEXT DEFAULT '',
        erstellt_bei INTEGER DEFAULT NULL,
        behoben_bei INTEGER DEFAULT NULL,
        UNIQUE(schueler_id, ausbildungsjahr, kalenderwoche)
      )`);
      // Parität mit _migrateDiskDb: ältere Fassungen der Snapshot-Tabelle
      try { this.db.run('ALTER TABLE durchsicht_snapshots ADD COLUMN kontrollergebnis_id INTEGER'); } catch(e) {}
      try { this.db.run("ALTER TABLE durchsicht_snapshots ADD COLUMN erstellt_am TEXT DEFAULT ''"); } catch(e) {}
      this.db.run(`CREATE TABLE IF NOT EXISTS durchsicht_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kontrollergebnis_id INTEGER NOT NULL,
        schueler_id INTEGER NOT NULL,
        snapshot_datum TEXT NOT NULL,
        kw_daten_json TEXT DEFAULT '{}',
        geprueft_kws_json TEXT DEFAULT '{}',
        pflichtteile_json TEXT DEFAULT '{}',
        ergebnis TEXT DEFAULT '',
        bemerkung TEXT DEFAULT '',
        pruefer TEXT DEFAULT '',
        erstellt_am TEXT DEFAULT (datetime('now','localtime'))
      )`);
      // kw_maengel VOR dem COUNT anlegen: Auf einer Alt-DB ohne diese Tabelle
      // warf der COUNT und riss das ganze try mit – schueler_bemerkungen,
      // schueler_dateien und ausbilder wurden dann nie angelegt (Azubi-Akte
      // und Ausbilder-Verwaltung liefen still ins Leere).
      this.db.run(`CREATE TABLE IF NOT EXISTS kw_maengel (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kontrollergebnis_id INTEGER REFERENCES kontrollergebnisse(id),
        ausbildungsjahr INTEGER CHECK (ausbildungsjahr BETWEEN 0 AND 6),
        kalenderwoche INTEGER CHECK (kalenderwoche BETWEEN 1 AND 53),
        maengel_codes TEXT DEFAULT '',
        fehltage INTEGER DEFAULT 0,
        UNIQUE(kontrollergebnis_id, ausbildungsjahr, kalenderwoche)
      )`);
      // Migrate kw_maengel → kw_status (if kw_status is empty but kw_maengel has data)
      const kwStatusCount = this.scalar('SELECT COUNT(*) FROM kw_status') || 0;
      const kwMaengelCount = this.scalar('SELECT COUNT(*) FROM kw_maengel') || 0;
      if (kwStatusCount === 0 && kwMaengelCount > 0) {
        console.log(`Migrating ${kwMaengelCount} kw_maengel → kw_status...`);
        this.db.run(`INSERT OR IGNORE INTO kw_status (schueler_id, ausbildungsjahr, kalenderwoche, maengel_codes, fehltage, geprueft, erstellt_bei)
          SELECT ke.schueler_id, km.ausbildungsjahr, km.kalenderwoche, km.maengel_codes, km.fehltage, 1, km.kontrollergebnis_id
          FROM kw_maengel km JOIN kontrollergebnisse ke ON km.kontrollergebnis_id=ke.id`);
        console.debug('Migration done');
      }
      // Schueler-Bemerkungen (notes per student)
      this.db.run(`CREATE TABLE IF NOT EXISTS schueler_bemerkungen (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schueler_id INTEGER REFERENCES schueler(id),
        text TEXT DEFAULT '',
        erstellt_von TEXT DEFAULT '',
        erstellt_am TEXT DEFAULT (datetime('now','localtime'))
      )`);
      // Schueler-Dateien (file attachments per student)
      this.db.run(`CREATE TABLE IF NOT EXISTS schueler_dateien (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schueler_id INTEGER REFERENCES schueler(id),
        dateiname TEXT NOT NULL,
        original_name TEXT NOT NULL,
        beschreibung TEXT DEFAULT '',
        dateityp TEXT DEFAULT '',
        groesse INTEGER DEFAULT 0,
        erstellt_von TEXT DEFAULT '',
        erstellt_am TEXT DEFAULT (datetime('now','localtime'))
      )`);
      // Ausbilder table for Betriebe
      this.db.run(`CREATE TABLE IF NOT EXISTS ausbilder (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        betrieb_id INTEGER REFERENCES betriebe(id),
        nachname TEXT DEFAULT '',
        vorname TEXT DEFAULT '',
        telefon TEXT DEFAULT '',
        email TEXT DEFAULT '',
        mobil TEXT DEFAULT '',
        funktion TEXT DEFAULT ''
      )`);
    } catch(e) { console.warn('Migration:', e); }
    // Ansprechpartner als E-Mail-Empfänger des Betriebs (0/1)
    try { this.db.run("ALTER TABLE ausbilder ADD COLUMN empfaenger INTEGER DEFAULT 0"); } catch(e) {}

    // ── Multi-Klassen Migration ──
    try {
      // Create junction table if not exists
      this.db.run(`CREATE TABLE IF NOT EXISTS kontrolltermin_klassen (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kontrolltermin_id INTEGER REFERENCES kontrolltermine(id) ON DELETE CASCADE,
        klasse_id INTEGER REFERENCES klassen(id),
        UNIQUE(kontrolltermin_id, klasse_id)
      )`);
      // Migrate existing kontrolltermine.klasse_id → kontrolltermin_klassen
      const junctionCount = this.scalar('SELECT COUNT(*) FROM kontrolltermin_klassen') || 0;
      if (junctionCount === 0) {
        const oldTermine = this.query('SELECT id, klasse_id FROM kontrolltermine WHERE klasse_id IS NOT NULL');
        if (oldTermine.length) {
          oldTermine.forEach(t => {
            this.db.run('INSERT OR IGNORE INTO kontrolltermin_klassen (kontrolltermin_id, klasse_id) VALUES (?,?)', [t.id, t.klasse_id]);
          });
          console.debug(`Multi-Klassen-Migration: ${oldTermine.length} Termine migriert`);
        }
      }
    } catch(e) { console.warn('Multi-Klassen-Migration:', e); }

    // ── Ausbildungsphasen + erweiterte Azubi-Felder ──
    try {
      this.db.run(`CREATE TABLE IF NOT EXISTS ausbildungsphasen (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        schueler_id INTEGER NOT NULL REFERENCES schueler(id),
        von TEXT NOT NULL, bis TEXT,
        typ TEXT NOT NULL CHECK (typ IN ('ausbildung','unterbrechung')),
        betrieb TEXT, teilzeit_prozent INTEGER DEFAULT 100,
        grund TEXT, pauschal_fehltage_e INTEGER DEFAULT 0,
        pauschal_fehltage_u INTEGER DEFAULT 0, anmerkung TEXT
      )`);
      try { this.db.run("ALTER TABLE schueler ADD COLUMN regulaer_dauer_monate INTEGER DEFAULT 36"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN verkuerzung_monate INTEGER DEFAULT 0"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN vorzeitige_zulassung INTEGER DEFAULT 0"); } catch(e) {}
      // Klasse an der Berufsschule, frei eingetragen (z.B. „G2a“) – unabhängig von klasse_id
      try { this.db.run("ALTER TABLE schueler ADD COLUMN schulklasse TEXT DEFAULT ''"); } catch(e) {}
      // Wiederholer: '' automatisch, 'frei' kein Heft mehr nötig, 'pflicht:<Anlass>' legt weiter vor
      try { this.db.run("ALTER TABLE schueler ADD COLUMN heft_pflicht TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN vollzeit_wochenstunden REAL DEFAULT 39"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN beruf_id TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN geburtsdatum TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN zp_termin TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN ap_termin TEXT DEFAULT ''"); } catch(e) {}
      try { this.db.run("ALTER TABLE schueler ADD COLUMN brutto_lohn REAL DEFAULT 0"); } catch(e) {}
      // UNIQUE-Index gegen doppelte Kontrollergebnisse (2 Prüfer öffnen denselben Termin)
      try {
        this.db.run("DELETE FROM kontrollergebnisse WHERE id NOT IN (SELECT MIN(id) FROM kontrollergebnisse GROUP BY kontrolltermin_id, schueler_id)");
        this.db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_ke_termin_schueler ON kontrollergebnisse(kontrolltermin_id, schueler_id)");
      } catch(e) { console.warn('KE-Unique-Index:', e.message); }
      this.db.run(`CREATE TABLE IF NOT EXISTS aenderungslog (
        id INTEGER PRIMARY KEY AUTOINCREMENT, schueler_id INTEGER, schueler_name TEXT DEFAULT '',
        feld TEXT NOT NULL, alter_wert TEXT DEFAULT '', neuer_wert TEXT DEFAULT '',
        aktion TEXT DEFAULT 'geaendert', bearbeiter TEXT DEFAULT '',
        zeitpunkt TEXT DEFAULT (datetime('now','localtime')),
        ibykus_relevant INTEGER DEFAULT 1, exportiert INTEGER DEFAULT 0
      )`);
    } catch(e) { console.warn('Ausbildungsphasen-Migration:', e); }

    // ── Indizes (auch auf Bestands-Datenbanken nachziehen) ──
    try { this._migrateAjCheck(this.db); } catch(e) { console.warn('Migration Raster-Nummer:', e); }
    try { this._migratePflichtCheck(this.db); } catch(e) { console.warn('Migration Pflichtteil-Werte:', e); }
    try { this.db.run(this.INDIZES); } catch(e) { console.warn('Index-Migration:', e); }

    // ── Auto-link schueler.ausbildungsstaette → betriebe ──
    try {
      const unlinked = this.query("SELECT id, ausbildungsstaette FROM schueler WHERE betrieb_id IS NULL AND ausbildungsstaette != '' AND aktiv=1");
      if (unlinked.length) {
        let linked = 0;
        unlinked.forEach(s => {
          const b = this.betriebZuText(s.ausbildungsstaette);
          if (b.id) { this.db.run('UPDATE schueler SET betrieb_id=? WHERE id=?', [b.id, s.id]); linked++; }
        });
        if (linked) console.log(`Auto-Link: ${linked} Azubis mit Betrieben verknüpft`);
      }
    } catch(e) { console.warn('Auto-Link Betriebe:', e); }
  },

  // ── Jahrgang management ──
  // Jahrgang is now a per-view filter, no global state needed
  loadJahrgaenge() { /* no-op, kept for compatibility */ },
  setJahrgang(id) { /* no-op */ },

  // ── Navigation ──
  toggleSidebar() {
    const sidebar = document.getElementById('sidebarNav');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (window.innerWidth <= 768) {
      // Mobile: overlay mode
      const isOpen = sidebar.classList.contains('open');
      sidebar.classList.toggle('open', !isOpen);
      backdrop.classList.toggle('active', !isOpen);
      document.body.style.overflow = isOpen ? '' : 'hidden';
    } else {
      // Desktop: collapse/expand
      sidebar.classList.toggle('collapsed');
      try { App.uSet('sidebar_collapsed', sidebar.classList.contains('collapsed') ? '1' : ''); } catch(e) {}
    }
  },

  closeSidebar() {
    const sidebar = document.getElementById('sidebarNav');
    const backdrop = document.getElementById('sidebarBackdrop');
    sidebar.classList.remove('open');
    backdrop.classList.remove('active');
    document.body.style.overflow = '';
  },

  _restoreSidebarState() {
    try {
      const collapsed = App.uGet('sidebar_collapsed');
      if (collapsed === '1') document.getElementById('sidebarNav')?.classList.add('collapsed');
    } catch(e) {}
  },

  MENUE_ZUORDNUNG: { azubi: 'stammdaten', import: 'stammdaten', wartung: 'einstellungen', termin: 'planung' },
  // Filterbalken nur dort, wo er filtert (Listen); Dashboard, Einstellungen,
  // Hilfe, Azubi-Seite und die Einzelansicht der Durchsicht laufen ohne
  FILTER_ANSICHTEN: ['stammdaten', 'planung', 'kontrolle', 'nacherfassung', 'wiedervorlagen', 'berichte'],
  _filterbalkenAnpassen(view, einzelansicht) {
    const ohne = !this.FILTER_ANSICHTEN.includes(view) || !!einzelansicht;
    try { document.body.classList.toggle('ohne-filter', ohne); } catch(e) {}
  },
  // Standardfilter als ein Chip: Weichen die Filter nicht vom Stand beim Start
  // ab, verdichtet sich der Balken zu „Filter: Gärtner · § 93 RP Freiburg ▾“;
  // ein Klick klappt alle Chips auf. Sobald ein Filter abweicht, bleibt der
  // Balken offen und die abweichenden Chips stehen schwarz.
  _filterSchluessel() {
    return JSON.stringify([this.filterJahrgang, this.filterZp, this.filterFachrichtungen, this.filterAmt, this.filterBavStatus, (this.extraFilters || []).filter(f => this._efAktiv(f))]);
  },
  _filterStandardMerken() { this._filterStandard = this._filterSchluessel(); this._filterKompaktAktualisieren(); },
  filterAufklappen(an) { this._filterOffen = !!an; this._filterKompaktAktualisieren(); },
  filterIstStandard() { return this._filterStandard !== undefined && this._filterSchluessel() === this._filterStandard; },
  _filterKompaktAktualisieren() {
    const panel = document.getElementById('filterPanel'); if (!panel || !panel.classList) return;
    const standard = this.filterIstStandard();
    panel.classList.toggle('kompakt', standard && !this._filterOffen);
    const chip = document.getElementById('filterKompaktBtn');
    if (chip) {
      const teile = ['jgFilterBtn', 'bgFilterBtn', 'amtFilterBtn', 'bavFilterBtn'].map(id => document.getElementById(id)).filter(Boolean)
        .map(b => String(b.textContent || '').replace(/[▾▤]/g, '').trim()).filter(t => t && !/^Alle /.test(t) && !/^§ Alle/.test(t));
      chip.textContent = 'Filter: ' + (teile.length ? teile.join(' · ') : 'alle') + ' ▾';
    }
    const zu = document.getElementById('filterZuklappen'); if (zu) zu.style.display = standard && this._filterOffen ? '' : 'none';
  },
  navigate(view, skipHash) {
    this.currentView = view;
    this.kopfZeigen();
    // Läuft noch der Zurück-Schritt aus closeModal() (history.back() ist
    // asynchron), nähme er den neuen Hash gleich wieder zurück und die Ansicht
    // spränge auf die alte (Dialog schließen + navigieren in einem Klick).
    // Dann den Hash erst nach diesem Schritt setzen.
    if (!skipHash) {
      if (this._modalBackPending) this._hashNachBack = view;
      else { this._hashNachBack = null; location.hash = '#' + view; }
    }
    // Persist current view for reload recovery
    try { App.uSet('last_view', view); } catch(e) {}
    // Azubi-Seite und Import gehören zu den Stammdaten, Wartung zu den Einstellungen
    const menuView = this.MENUE_ZUORDNUNG[view] || view;
    this._filterbalkenAnpassen(view);
    document.querySelectorAll('.sidebar-item').forEach(el => {
      el.classList.toggle('active', el.dataset.view === menuView);
    });
    // Auswahl für die Sammelauswertung gilt nur in der Termine-Liste
    if (view !== 'planung' && typeof Sammel !== 'undefined') { try { Sammel._ids.clear(); } catch(e) {} }
    // Stop live sync when leaving kontrolle
    if (view !== 'kontrolle' && typeof KontrolleHandler !== 'undefined') {
      KontrolleHandler.stopLiveSync();
    }
    // KW-Selektion + Popover aufräumen (verhindert stale DOM-Referenzen)
    if (typeof KWNav !== 'undefined') {
      try { KWNav.clearSelection(); KWNav.closePopover(); } catch(e) {}
    }
    // Close sidebar on mobile after navigation
    if (window.innerWidth <= 768) this.closeSidebar();
    this.renderCurrentView();
  },
  renderCurrentView() {
    this.updateBadges();
    this.refreshJgDropdown();
    const views = {
      dashboard: Views.dashboard,
      stammdaten: Views.stammdaten,
      import: Views.importView,
      planung: Views.planung,
      kontrolle: Views.kontrolle,
      nacherfassung: Views.nacherfassung,
      wiedervorlagen: Views.wiedervorlagen,
      berichte: Views.berichte,
      einstellungen: Views.einstellungen,
      wartung: Views.wartung,
      hilfe: Views.hilfe,
      azubi: () => AzubiSeite.render(),
      termin: () => TerminSeite.render(),
    };
    const fn = views[this.currentView];
    if (fn) fn.call(Views);
    try { this._hilfeLinkEinblenden(); } catch(e) {}
    // Make all data-tables sortable after render
    setTimeout(() => TableSort.initAll(), 100);
  },

  updateBadges() {
    if (!this.db) return;
    const today = todayStr();
    const jf = this.jgWhere('s.jahrgang_id');
    // Gleiche Zählung wie Dashboard und WV-Liste: 'ueberfaellig' UND offene
    // mit abgelaufener Frist (der Status-Flip passiert erst beim Öffnen der Liste)
    const overdue = this.scalar(`SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id WHERE (w.status='ueberfaellig' OR (w.status='offen' AND w.frist_datum != '' AND w.frist_datum < ?))${jf.where}`, [today, ...jf.params]) || 0;
    const b1 = document.getElementById('badgeOverdue');
    const b2 = document.getElementById('badgeWV');
    if (overdue > 0) {
      b1.textContent = overdue; b1.style.display = '';
      b2.textContent = overdue; b2.style.display = '';
    } else {
      b1.style.display = 'none';
      b2.style.display = 'none';
    }
  },

  // ── Toast notifications ──
  showLoading(text) {
    const el = document.getElementById('loadingOverlay');
    document.getElementById('loadingText').textContent = text || 'Wird geladen…';
    el.style.display = 'flex';
    this._ladePause = null;
    this._ladeStart = Date.now();
    this._ladeBasis = text || 'Wird geladen…';
    if (this._ladeTimer) clearInterval(this._ladeTimer);
    // Mitlaufende Sekundenanzeige: Auf langsamen Netzlaufwerken dauert ein
    // einzelner Schreibvorgang Minuten – ohne Lebenszeichen wirkt das eingefroren.
    this._ladeTimer = setInterval(() => {
      const t = document.getElementById('loadingText');
      if (!t) return;
      const s = Math.round((Date.now() - this._ladeStart) / 1000);
      t.textContent = this._ladeBasis + (s >= 3 ? `  (${s} s)` : '');
    }, 1000);
  },
  // Text der laufenden Anzeige ändern, ohne die Uhr zurückzusetzen
  ladeText(text) {
    this._ladeBasis = text || this._ladeBasis;
    const t = document.getElementById('loadingText');
    if (t) t.textContent = this._ladeBasis;
  },
  hideLoading() {
    if (this._ladeTimer) { clearInterval(this._ladeTimer); this._ladeTimer = null; }
    this._ladePause = null;
    document.getElementById('loadingOverlay').style.display = 'none';
  },
  // Ladeanzeige für eine Rückfrage ausblenden (App.confirm/App.prompt) und
  // danach mit demselben Text wieder zeigen. Liefert null, wenn keine lief.
  _ladePausieren() {
    const el = document.getElementById('loadingOverlay');
    if (!el || el.style.display === 'none' || !el.style.display) return null;
    const pause = { basis: this._ladeBasis };
    if (this._ladeTimer) { clearInterval(this._ladeTimer); this._ladeTimer = null; }
    el.style.display = 'none';
    this._ladePause = pause;
    return pause;
  },
  _ladeFortsetzen(pause) {
    // Nur wenn seitdem niemand hideLoading/showLoading aufgerufen hat
    if (!pause || this._ladePause !== pause) return;
    this._ladePause = null;
    this.showLoading(pause.basis);
  },
  _showOfflineBanner(critical) {
    let banner = document.getElementById('offlineBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offlineBanner';
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9000;padding:8px 16px;text-align:center;font-size:13px;font-weight:600;transition:transform 0.3s;display:flex;align-items:center;justify-content:center;gap:8px';
      document.body.prepend(banner);
    }
    if (critical) {
      banner.style.background = '#fde8e8'; banner.style.color = '#991b1b';
      banner.innerHTML = `<span style="color:var(--clr-red)">◆</span> Verbindung zur Datenbank getrennt – Änderungen werden lokal gehalten <button class="btn btn-sm" style="background:#e8a820;color:#fff;border:none;margin-left:8px;padding:3px 12px;font-size:12px" onclick="App.tryReconnect()">↻ Erneut verbinden</button>`;
    } else {
      banner.style.background = '#fef7ec'; banner.style.color = '#92400e';
      banner.innerHTML = '<span style="color:var(--clr-amber)">◐</span> Verbindungsversuch…';
    }
    banner.style.transform = 'translateY(0)';
  },
  _hideOfflineBanner() {
    this._netzWeg = false; this._verbFehler = 0;
    const banner = document.getElementById('offlineBanner');
    if (banner) banner.remove();
  },

  // aktion (optional): { label, tun } – ein Knopf in der Meldung (Text wird nie als HTML gelesen)
  toast(msg, type = 'info', dauerMs = 4000, aktion = null) {
    const c = document.getElementById('toastContainer');
    if (c && !c.getAttribute('aria-live')) { c.setAttribute('aria-live', 'polite'); c.setAttribute('role', 'status'); }
    const t = document.createElement('div');
    t.className = `toast toast-${type}`;
    if (type === 'error') t.setAttribute('role', 'alert');
    t.textContent = msg;
    if (aktion && aktion.label && typeof aktion.tun === 'function') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-aktion'; b.textContent = aktion.label;
      b.addEventListener('click', () => { t.remove(); aktion.tun(); });
      t.appendChild(b);
    }
    c.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, Math.max(1000, Number(dauerMs) || 4000));
  },

  // ── Modal ──
  openModal(title, bodyHtml, footerHtml = '') {
    const m = document.getElementById('modalContent');
    m.innerHTML = `
      <div class="modal-header">
        <h3>${title}</h3>
        <button class="btn-icon" onclick="App.closeModal()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    `;
    const ov = document.getElementById('modalOverlay');
    ov.classList.add('active');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', String(title || '').replace(/<[^>]*>/g, ''));
    // Fokus in den Dialog holen und dort halten (Tab läuft im Kreis);
    // beim Schließen zurück zum auslösenden Element
    if (!this._modalHatFokus) this._modalVorherFokus = document.activeElement;
    this._modalHatFokus = true;
    if (!this._modalTrapInstalled) {
      this._modalTrapInstalled = true;
      ov.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || !ov.classList.contains('active')) return;
        const f = [...m.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
    setTimeout(() => {
      if (!ov.classList.contains('active') || m.contains(document.activeElement)) return;
      const f = m.querySelector('.modal-body input:not([type=hidden]),.modal-body select,.modal-body textarea,.modal-footer .btn-primary,.modal-footer button');
      if (f) { try { f.focus({ preventScroll: true }); } catch(e) { f.focus(); } }
    }, 40);
    // Zurück-Taste (v.a. Mobile) soll das Modal schließen, nicht die Ansicht
    // verlassen: einen History-Eintrag pushen, den popstate wieder konsumiert.
    // Bei ausstehendem Zurück-Schritt (Dialogwechsel) keinen neuen Eintrag
    // pushen – der Eintrag wäre nach dem popstate weg und die Zählung falsch
    if (!this._modalHistoryPushed && !this._modalBackPending) {
      try { history.pushState({ bhkModal: true }, ''); this._modalHistoryPushed = true; } catch(e) {}
    }
    setTimeout(() => TableSort.initAll(), 50);
  },
  // ── Editor-Inhalt: in den Dialog oder in einen Abschnitt der Azubi-Seite ──
  //  Die Editoren (Stammdaten bearbeiten, Ausbildungsverlauf, Akte) bauen ihren
  //  Inhalt wie bisher; ist die Azubi-Seite für diesen Azubi offen, landet er
  //  im Abschnitt #azTeil_<abschnitt> statt im Dialog. Knöpfe, die nur den
  //  Dialog schlössen, entfallen dort; „App.closeModal();X“ wird zu „X“.
  oeffneEditor(abschnitt, id, title, bodyHtml, footerHtml = '') {
    if (typeof AzubiSeite !== 'undefined' && AzubiSeite.istOffen(id)) {
      const el = document.getElementById('azTeil_' + abschnitt);
      if (el) {
        const fuss = String(footerHtml || '')
          .replace(/<button[^>]*data-nur-dialog[^>]*>[\s\S]*?<\/button>/g, '')
          .replace(/<button[^>]*onclick="App\.closeModal\(\)"[^>]*>[^<]*<\/button>/g, '')
          .replace(/onclick="App\.closeModal\(\);\s*/g, 'onclick="');
        el.innerHTML = `<div class="az-teil-body">${bodyHtml}</div>${fuss.trim() ? `<div class="az-teil-fuss">${fuss}</div>` : ''}`;
        // Ein noch offener Dialog (z.B. das Phasen-Formular) ist damit erledigt
        const ov = document.getElementById('modalOverlay');
        if (ov && ov.classList && ov.classList.contains('active')) this.closeModal();
        return true;
      }
    }
    this.openModal(title, bodyHtml, footerHtml);
    if (typeof _makeModalWide === 'function') _makeModalWide();
    return false;
  },
  // ── Bestätigung und Eingabe als eigene Dialoge ──
  //  Kein window.confirm/prompt mehr: die Browser-Dialoge sehen fremd aus,
  //  lassen sich nicht gestalten, sind bei Zoom winzig und blockieren den
  //  ganzen Tab. App.confirm/App.prompt liefern Promises und liegen auf einer
  //  EIGENEN Ebene über dem normalen Dialog (#dlgOverlay über #modalOverlay):
  //  eine Rückfrage aus einem offenen Dialog heraus (Termin speichern, Phase
  //  löschen, Bemerkung löschen) lässt den Dialog darunter stehen. Enter = OK,
  //  Esc/X = Abbrechen, Fokus auf der Aktion, Tab läuft im Kreis, danach zurück.
  //  Ohne DOM (Test-Sandkasten) greift der globale confirm/prompt, falls vorhanden.
  dialogeImDom() {
    // Echter Browser: document.body ist ein HTMLElement. Test-Sandkästen stellen
    // nur Attrappen (ohne addEventListener) – dort greift der globale confirm.
    try { return typeof HTMLElement === 'function' && typeof document !== 'undefined' && document.body instanceof HTMLElement; }
    catch(e) { return false; }
  },
  _dlgOverlay() {
    let ov = document.getElementById('dlgOverlay');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'dlgOverlay'; ov.className = 'dlg-overlay';
    ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = '<div class="modal dlg-box" id="dlgBox"></div>';
    ov.addEventListener('keydown', (e) => {
      if (!ov.classList.contains('active')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this._dialogEnde(this._dialogAbbruchWert); return; }
      if (e.key === 'Enter' && !(e.target && e.target.tagName === 'TEXTAREA')) {
        e.preventDefault(); e.stopPropagation();
        const w = document.getElementById('dlgWert');
        this._dialogEnde(w ? w.value : true); return;
      }
      if (e.key === 'Tab') {
        const f = [...ov.querySelectorAll('button,input,select,textarea,[href]')].filter(x => !x.disabled);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      e.stopPropagation(); // Tastenkürzel der Seite (Pfeile, Ziffern) nicht auslösen
    });
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) { e.preventDefault(); } }); // Klick daneben schließt NICHT (Rückfragen brauchen eine Antwort)
    document.body.appendChild(ov);
    return ov;
  },
  _dialogZeigen(titel, bodyHtml, footerHtml, abbruchWert, resolve, fokusId) {
    // Ein offener Dialog wird als Abbruch beendet, bevor der nächste kommt
    if (this._dialogResolve) { const r = this._dialogResolve; this._dialogResolve = null; try { r(this._dialogAbbruchWert); } catch(e) {} }
    const ov = this._dlgOverlay();
    const box = document.getElementById('dlgBox');
    // Laufende Ladeanzeige (z-index 10000) für die Dauer der Rückfrage
    // beiseitelegen: Sie lag sonst ÜBER der Rückfrage (1100), der Vorgang
    // (z. B. Import → „Aktiver Jahrgang“) wartete auf eine Antwort, die niemand
    // klicken konnte, und die Sekunden zählten endlos hoch (Feldfall Import).
    const ladePause = this._ladePausieren();
    this._dialogVorherFokus = document.activeElement;
    this._dialogAbbruchWert = abbruchWert;
    this._dialogResolve = (v) => {
      this._dialogResolve = null;
      ov.classList.remove('active');
      box.innerHTML = '';
      const z = this._dialogVorherFokus; this._dialogVorherFokus = null;
      if (z && z.focus && document.contains(z)) { try { z.focus({ preventScroll: true }); } catch(e) {} }
      if (ladePause) this._ladeFortsetzen(ladePause);
      resolve(v);
    };
    ov.setAttribute('aria-label', String(titel || '').replace(/<[^>]*>/g, ''));
    box.innerHTML = `
      <div class="modal-header"><h3>${titel}</h3>
        <button class="btn-icon" aria-label="Abbrechen" onclick="App._dialogEnde(App._dialogAbbruchWert)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer">${footerHtml}</div>`;
    ov.classList.add('active');
    setTimeout(() => { const f = document.getElementById(fokusId); if (f) { try { f.focus({ preventScroll: true }); } catch(e) { f.focus(); } if (f.select) f.select(); } }, 30);
  },
  confirm(text, opts = {}) {
    if (!this.dialogeImDom()) {
      // Sandkasten ohne DOM: globaler confirm, falls vorhanden (Tests stellen ihn)
      let v = true; try { if (typeof confirm === 'function') v = confirm(text); } catch(e) {}
      return Promise.resolve(!!v);
    }
    return new Promise(resolve => {
      this._dialogZeigen(esc(opts.titel || 'Bestätigung'), `<div class="dlg-text">${esc(text)}</div>`,
        `<button class="btn btn-secondary" onclick="App._dialogEnde(false)">${esc(opts.abbrechen || 'Abbrechen')}</button>
         <button class="btn btn-primary${opts.gefaehrlich ? ' btn-gefaehrlich' : ''}" id="dlgOk" onclick="App._dialogEnde(true)">${esc(opts.ok || 'OK')}</button>`,
        false, resolve, 'dlgOk');
    });
  },
  prompt(text, opts = {}) {
    if (!this.dialogeImDom()) {
      let v = null; try { if (typeof prompt === 'function') v = prompt(text, opts.wert || ''); } catch(e) {}
      return Promise.resolve(v);
    }
    return new Promise(resolve => {
      this._dialogZeigen(esc(opts.titel || 'Eingabe'), `<div class="dlg-text" style="margin-bottom:8px">${esc(text)}</div>
        <input class="form-control" id="dlgWert" value="${esc(opts.wert || '')}" placeholder="${esc(opts.platzhalter || '')}" aria-label="${esc(opts.titel || 'Eingabe')}">`,
        `<button class="btn btn-secondary" onclick="App._dialogEnde(null)">Abbrechen</button>
         <button class="btn btn-primary" id="dlgOk" onclick="App._dialogEnde(document.getElementById('dlgWert').value)">${esc(opts.ok || 'OK')}</button>`,
        null, resolve, 'dlgWert');
    });
  },
  _dialogEnde(v) { const r = this._dialogResolve; if (r) r(v); },

  // Hash einer Navigation nachtragen, die während des Zurück-Schritts aus
  // closeModal() stattfand (siehe navigate)
  _hashNachBackSetzen() {
    const v = this._hashNachBack; this._hashNachBack = null;
    try { if (v && v === this.currentView && location.hash !== '#' + v) location.hash = '#' + v; } catch(e) {}
  },
  closeModal(fromPopstate = false) {
    document.getElementById('modalOverlay').classList.remove('active');
    { const mc = document.getElementById('modalContent'); if (mc && mc.classList) { mc.classList.remove('modal-brief'); mc.classList.remove('kt-dialog'); mc.classList.remove('hp-dialog'); } }
    // Fokus zurück zum auslösenden Element
    this._modalHatFokus = false;
    const zurueck = this._modalVorherFokus; this._modalVorherFokus = null;
    if (zurueck && zurueck.focus && document.contains(zurueck)) { try { zurueck.focus({ preventScroll: true }); } catch(e) {} }
    // KW-Modal-Kontext aufräumen: bleibt er stehen, schreibt ein späterer
    // Tastendruck (O/Enter) in einem FREMDEN Dialog auf die zuletzt
    // betrachtete Kalenderwoche.
    try { if (typeof KontrolleHandler !== 'undefined') KontrolleHandler._kwModalContext = null; } catch(e) {}
    // Modal-History-Eintrag wieder entfernen (außer die Zurück-Taste hat ihn
    // bereits konsumiert) – sonst müsste man nach dem X-Klick 2× zurück drücken
    if (this._modalHistoryPushed && !fromPopstate) {
      this._modalHistoryPushed = false;
      // history.back() ist asynchron – das zugehörige popstate kommt erst
      // später. Öffnet der Aufrufer sofort einen neuen Dialog
      // (closeModal(); open…()), schloss dieses späte popstate den NEUEN
      // Dialog wieder. Merker, den der popstate-Handler einmal konsumiert.
      this._modalBackPending = true;
      try { history.back(); } catch(e) { this._modalBackPending = false; }
      setTimeout(() => { this._modalBackPending = false; this._hashNachBackSetzen(); }, 800);
    } else {
      this._modalHistoryPushed = false;
    }
  },

  // ── ICS Export ──
  // ICS-Text (RFC 5545): Termine als VEVENT mit stabiler UID (bhk-termin-<id>,
  // Re-Import aktualisiert statt zu doppeln), DTSTAMP/DTEND/LOCATION;
  // Wiedervorlagen als VTODO mit Fälligkeit. e: {uid, date, title,
  // description, location, todo}
  icsText(events) {
    // Feldinhalte maskieren – ein Komma im Schulnamen zerbrach sonst die SUMMARY-Zeile
    const esc5545 = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const dOnly = d => String(d || '').slice(0, 10).replace(/-/g, '');
    const folgetag = d => { const x = this._parseDate(String(d || '').slice(0, 10)) || new Date(); x.setDate(x.getDate() + 1); return `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; };
    let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Berichtsheftkontrolle//DE\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\n';
    events.forEach((e, i) => {
      const uid = `${e.uid || 'bhk-' + dOnly(e.date) + '-' + i}@berichtsheftkontrolle`;
      if (e.todo) {
        ics += `BEGIN:VTODO\r\nUID:${uid}\r\nDTSTAMP:${stamp}\r\nDUE;VALUE=DATE:${dOnly(e.date)}\r\nSUMMARY:${esc5545(e.title)}\r\nDESCRIPTION:${esc5545(e.description || '')}\r\nSTATUS:NEEDS-ACTION\r\nEND:VTODO\r\n`;
      } else {
        ics += `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:${stamp}\r\nDTSTART;VALUE=DATE:${dOnly(e.date)}\r\nDTEND;VALUE=DATE:${folgetag(e.date)}\r\nSUMMARY:${esc5545(e.title)}\r\n${e.location ? 'LOCATION:' + esc5545(e.location) + '\r\n' : ''}DESCRIPTION:${esc5545(e.description || '')}\r\nEND:VEVENT\r\n`;
      }
    });
    return ics + 'END:VCALENDAR';
  },
  exportICS(events, dateiname) {
    const ics = this.icsText(events);
    const blob = new Blob([ics], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = dateiname || `BH-Kontrolltermine_${todayStr()}.ics`;
    a.click();
  },
};
