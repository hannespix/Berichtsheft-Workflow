// ═══════════════════════════════════════════════════════════════════
//  Versandpaket für Outlook – Serienversand ohne Einzelklicks
//
//  Der Browser kann keine E-Mails senden, und PowerShell ist auf den
//  Dienstrechnern gesperrt (eingeschränkter Sprachmodus). Deshalb schreibt
//  das Tool je Termin ein PAKET in den Arbeitsordner (Versand/<Paket>/):
//  je Empfänger ein Unterordner mit Text (mail.htm, mail.txt) und NUR den
//  eigenen Anhängen, dazu die Liste versand.txt. Ein kleines Outlook-Makro
//  (VersandPaket.MAKRO, einmal einfügen) legt daraus je Empfänger eine
//  eigene E-Mail an und sendet sie – ein Start für alle offenen Pakete.
//  Das Makro schreibt gesendet.txt zurück; das Tool liest sie ein
//  (Status je Zeile, Versandnachweis an den Wiedervorlagen).
//
//  Textdateien für das Makro sind UTF-16LE mit BOM: VBA liest die Bytes
//  ohne Hilfsbibliothek direkt in einen String (s = b).
// ═══════════════════════════════════════════════════════════════════
const VersandPaket = {
  ORDNER: 'Versand',
  KENNUNG: 'BHK-VERSAND',
  FORMAT: 1,
  MAKRO_FASSUNG: 3,
  PROBE_MAX: 3,
  // Windows (und damit Chrome, VBA und Outlook) erlaubt höchstens 260 Zeichen
  // je Pfad: Netzlaufwerk + Versand + Paket + Ordner der E-Mail + Datei. Der
  // Arbeitsordner liegt in der Praxis schon 130 Zeichen tief (Feldfall: das
  // Schreiben brach mit „file or directory could not be found“ ab). Deshalb
  // heißen Anhänge IM PAKET nur a1.pdf, a2.pdf …; ihren richtigen Namen nennt
  // die Liste anhang.txt im Ordner der E-Mail – das Makro kopiert sie unter
  // diesem Namen in den TEMP-Ordner und hängt sie von dort an.
  ANHANG_MAX: 120,        // Name des Anhangs in der E-Mail
  ORDNER_NAME_MAX: 12,
  PFAD_MAX: 255,
  MAKRO_DATEI: 'Makro_BerichtsheftVersand.txt',
  _stand: {},
  _laeuft: false,

  // ── Kodierung ──
  utf16(text) {
    const s = String(text == null ? '' : text);
    const b = new Uint8Array(2 + s.length * 2);
    b[0] = 0xFF; b[1] = 0xFE;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[2 + i * 2] = c & 0xFF; b[3 + i * 2] = c >> 8; }
    return b;
  },
  utf8(text) { return new TextEncoder().encode(String(text == null ? '' : text)); },
  // UTF-16LE (mit BOM, vom Makro) oder UTF-8 (eigene Merkdateien)
  text(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) {
      let s = '';
      for (let i = 2; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
      return s;
    }
    return new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');
  },
  // Ein Feld der Liste: keine Tabulatoren, keine Zeilenumbrüche
  _feld(x) { return String(x == null ? '' : x).replace(/[\t\r\n]+/g, ' ').trim(); },
  _stempel(d) {
    const z = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
  },
  // „2026-12-03 14:15:02“ → „03.12. 14:15“
  _zeitKurz(t) {
    const m = String(t || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T_](\d{2}):?(\d{2})/);
    return m ? `${m[3]}.${m[2]}. ${m[4]}:${m[5]}` : String(t || '');
  },

  // Termin im Paketnamen: kleine Kennungen wie sie sind, die langen (16 Ziffern,
  // App.newId) zur Basis 36 mit „x“ davor – kürzt den Pfad um sechs Zeichen
  terminKennung(id) {
    const n = Number(id);
    return Number.isSafeInteger(n) && n >= 1e6 ? 'x' + n.toString(36) : String(id);
  },
  // Name eines Anhangs in der E-Mail: ohne Umlaute, höchstens ANHANG_MAX
  // Zeichen – Anfang (Ergebnis, Name) und Ende (Datum) bleiben stehen
  kurzName(name) {
    const n = App.emlAnhangName(name);
    if (n.length <= this.ANHANG_MAX) return n;
    const m = n.match(/^(.*?)(\.[A-Za-z0-9]+)$/) || [n, n, ''];
    const hinten = 12, platz = this.ANHANG_MAX - m[2].length;
    return m[1].slice(0, platz - hinten - 1).replace(/[_.-]+$/, '') + '_' + m[1].slice(-hinten).replace(/^[_.-]+/, '') + m[2];
  },
  // ── Inhalt sammeln: je Empfänger genau eine E-Mail ──
  // schon: Set „B:<Betrieb>“ / „A:<Azubi>“ – bereits über Outlook gesendet
  _offeneWv(d, m) {
    if (!d.isDone || !m || !m.g) return [];
    if (m.typ !== 'betrieb_maengel' && m.typ !== 'nachholung' && m.typ !== 'digital_nachreichen') return [];
    const ids = [];
    m.g.azubis.forEach(a => {
      if (!a.ke) return;
      App.query("SELECT id FROM wiedervorlagen WHERE kontrollergebnis_id=? AND status IN ('offen','ueberfaellig')", [a.ke.id]).forEach(w => ids.push(w.id));
    });
    return ids;
  },
  sammeln(opts = {}) {
    const W = Workflows, d = W._individualData; if (!d) return null;
    const schon = opts.schon || new Set();
    const max = opts.max || 0;
    // Bögen mit dem Namen, den sie im Paket tragen – die Anlagenliste im Text nennt denselben
    const quelle = W._bogenQuelle();
    const bogen = (a) => { const b = quelle(a); return b ? { name: this.kurzName(b.name), bytes: b.bytes } : null; };
    bogen.erwartet = quelle.erwartet;
    const azubiMails = W._azubiMailEmpfaenger();
    const mails = [], fehlend = [];
    let uebersprungen = 0;
    const voll = () => max > 0 && mails.length >= max;
    d.betriebe.forEach((g, idx) => {
      if (g.email && !voll()) {
        if (schon.has('B:' + this._feld(g.key))) uebersprungen++;
        else {
          const e = W._betriebEntwurf(idx, bogen);
          if (e) {
            e.fehlend.forEach(n => fehlend.push(n));
            mails.push({ art: 'B', schluessel: this._feld(g.key), name: g.name, idx, an: g.email, betreff: e.m.betreff, html: e.m.html, text: e.m.body,
              anhaenge: e.anhaenge, typ: e.m.typ, wv: this._offeneWv(d, e.m) });
          }
        }
      }
      azubiMails.filter(x => x.idx === idx).forEach(({ ai, a }) => {
        if (voll()) return;
        if (schon.has('A:' + a.id)) { uebersprungen++; return; }
        const b = bogen(a);
        if (!b && bogen.erwartet && bogen.erwartet(a)) fehlend.push(a.vorname + ' ' + a.nachname);
        const m = W._azubiMailInhalt(idx, ai, b ? [App.emlAnhangName(b.name)] : []); if (!m) return;
        mails.push({ art: 'A', schluessel: String(a.id), name: a.nachname + ' ' + a.vorname, idx, ai, an: m.to, betreff: m.betreff, html: m.html, text: m.body,
          anhaenge: b ? [b] : [], typ: m.typ, wv: [] });
      });
    });
    return { mails, fehlend, uebersprungen };
  },
  // Paket-Objekt: Name, Kopf, Mails mit Nummer, Unterordner und Dateinamen
  paket(opts = {}) {
    const d = Workflows._individualData; if (!d) return null;
    const s = this.sammeln({ schon: opts.schon, max: opts.probe ? this.PROBE_MAX : 0 });
    let mails = s.mails;
    if (opts.probe) mails = mails.slice(0, this.PROBE_MAX).map(m => ({ ...m, an: opts.probeAn || '', betreff: '[Probelauf] ' + m.betreff, wv: [] }));
    const jetzt = opts.jetzt || new Date();
    mails.forEach((m, i) => {
      m.nr = String(i + 1).padStart(3, '0');
      m.ordner = `${m.nr}_${m.art}_${(App.safeFilename(m.name) || 'x').slice(0, this.ORDNER_NAME_MAX).replace(/[_.-]+$/, '') || 'x'}`;
      // Anhänge: im Paket a1.pdf, a2.pdf … (kurzer Pfad), in der E-Mail mit ihrem
      // richtigen, eindeutigen Namen (zwei Azubis gleichen Namens im selben Betrieb)
      const namen = new Set();
      m.dateien = (m.anhaenge || []).map((a, k0) => {
        const basis = this.kurzName(a.name);
        let n = basis, k = 2;
        while (namen.has(n.toLowerCase())) n = basis.replace(/(\.[A-Za-z0-9]+)$/, `_${k++}$1`);
        namen.add(n.toLowerCase());
        const endung = (n.match(/\.([A-Za-z0-9]+)$/) || [null, 'pdf'])[1].toLowerCase();
        return { datei: `a${k0 + 1}.${endung}`, name: n, bytes: a.bytes };
      });
    });
    return {
      // ohne Schule im Namen (Pfadlänge) – sie steht als TITEL in der Liste
      name: `${this._stempel(jetzt)}_T${this.terminKennung(d.terminId)}${opts.probe ? '_Probe' : ''}`,
      titel: `${d.t.ctx.schule} – ${d.t.ctx.datum}${opts.probe ? ' (Probelauf – geht nur an Sie)' : ''}`,
      modus: opts.entwurf ? 'ENTWURF' : 'SENDEN', probe: !!opts.probe, terminId: d.terminId,
      antwort: (App.antwortEmail && App.antwortEmail()) || '', von: App.currentUser || '', zeit: jetzt,
      mails, fehlend: s.fehlend, uebersprungen: s.uebersprungen,
    };
  },
  // Liste für das Makro (Felder mit Tabulator getrennt, Zeilen mit CRLF)
  manifest(p) {
    const z = [
      [this.KENNUNG, this.FORMAT], ['MAKRO', this.MAKRO_FASSUNG], ['TITEL', p.titel], ['MODUS', p.modus],
      ['ANTWORT', p.antwort], ['TERMIN', p.terminId], ['VON', p.von, this._stempel(p.zeit)],
    ];
    if (p.probe) z.push(['PROBE', 1]);
    p.mails.forEach(m => z.push(['MAIL', m.nr, m.ordner, m.an, m.betreff, m.dateien.length, m.art, m.schluessel, m.typ || '', (m.wv || []).join(',')]));
    return z.map(t => t.map(x => this._feld(x)).join('\t')).join('\r\n') + '\r\n';
  },
  // Alle Dateien des Pakets; die Liste versand.txt steht ZULETZT – das Makro
  // sieht ein Paket erst, wenn alles andere geschrieben ist
  dateien(p) {
    const liste = [];
    p.mails.forEach(m => {
      liste.push({ ordner: m.ordner, name: 'mail.htm', bytes: this.utf16(m.html || '') });
      liste.push({ ordner: m.ordner, name: 'mail.txt', bytes: this.utf16(String(m.text || '').replace(/\r?\n/g, '\r\n')) });
      m.dateien.forEach(a => liste.push({ ordner: m.ordner, name: a.datei, bytes: a.bytes }));
      // Datei im Paket <Tab> Name in der E-Mail
      if (m.dateien.length) liste.push({ ordner: m.ordner, name: 'anhang.txt', bytes: this.utf16(m.dateien.map(a => this._feld(a.datei) + '\t' + this._feld(a.name)).join('\r\n') + '\r\n') });
    });
    liste.push({ ordner: '', name: 'versand.txt', bytes: this.utf16(this.manifest(p)) });
    return liste;
  },

  // ── Ordnerzugriff ──
  async _basis(anlegen) {
    if (App.demoMode || !App.dirHandle || !App.dirHandle.getDirectoryHandle) return null;
    try { return await App.dirHandle.getDirectoryHandle(this.ORDNER, { create: !!anlegen }); } catch(e) { if (anlegen) throw e; return null; }
  },
  async _schreibe(dir, name, bytes) {
    const h = await dir.getFileHandle(name, { create: true });
    const w = await h.createWritable();
    await w.write(bytes);
    await w.close();
  },
  async _lies(dir, name) {
    try { const h = await dir.getFileHandle(name, { create: false }); const f = await h.getFile(); return new Uint8Array(await f.arrayBuffer()); }
    catch(e) { return null; }
  },
  // Längster Pfad innerhalb des Ordners „Versand“ (Zeichen)
  laengsterPfad(p) {
    let max = 0;
    p.mails.forEach(m => ['anhang.txt', ...m.dateien.map(a => a.datei)].forEach(n => { max = Math.max(max, p.name.length + 1 + m.ordner.length + 1 + n.length); }));
    return max;
  },
  async schreiben(p, basis, fortschritt) {
    const dir = await basis.getDirectoryHandle(p.name, { create: true });
    let letzter = '', unter = null, i = 0;
    for (const f of this.dateien(p)) {
      let ziel = dir;
      if (f.ordner) {
        if (f.ordner !== letzter) { unter = await dir.getDirectoryHandle(f.ordner, { create: true }); letzter = f.ordner; i++; if (fortschritt) fortschritt(i, p.mails.length); }
        ziel = unter;
      }
      try { await this._schreibe(ziel, f.name, f.bytes); }
      catch(e) {
        // Welche Datei, wie lang der Pfad – sonst bleibt nur die Meldung des Browsers
        const rel = `${p.name}/${f.ordner ? f.ordner + '/' : ''}${f.name}`;
        const fehler = new Error(`${(e && e.message) || e} (Datei „${rel}“, ${rel.length} Zeichen im Ordner „${this.ORDNER}“)`);
        fehler.name = (e && e.name) || 'Error'; fehler.datei = rel;
        throw fehler;
      }
    }
    return dir;
  },
  zipBytes(p) {
    const zip = new PizZip();
    this.dateien(p).forEach(f => zip.file(`${p.name}/${f.ordner ? f.ordner + '/' : ''}${f.name}`, f.bytes));
    zip.file(this.MAKRO_DATEI, this.utf8('﻿' + this.makroText()));
    zip.file('LIESMICH.txt', this.utf8('﻿' + this.liesmich()));
    return zip.generate({ type: 'uint8array', compression: 'DEFLATE' });
  },

  // ── Stand lesen: Pakete eines Termins samt Rückmeldung des Makros ──
  async _paketLesen(name, h) {
    const roh = await this._lies(h, 'versand.txt'); if (!roh) return null;
    const zeilen = this.text(roh).split(/\r?\n/).map(z => z.split('\t'));
    if (!zeilen.length || zeilen[0][0] !== this.KENNUNG) return null;
    const p = { name, handle: h, titel: '', modus: 'SENDEN', probe: false, terminId: null, verworfen: false, mails: [] };
    zeilen.forEach(t => {
      if (t[0] === 'TITEL') p.titel = t[1] || '';
      else if (t[0] === 'MODUS') p.modus = t[1] || 'SENDEN';
      else if (t[0] === 'TERMIN') p.terminId = parseInt(t[1]) || null;
      else if (t[0] === 'PROBE') p.probe = true;
      else if (t[0] === 'MAIL' && t.length >= 5) p.mails.push({ nr: t[1], ordner: t[2], an: t[3], betreff: t[4], art: t[6] || '', schluessel: t[7] || '', typ: t[8] || '',
        wv: String(t[9] || '').split(',').map(x => parseInt(x)).filter(Boolean), status: '', zeit: '', info: '', eingelesen: false });
    });
    p.verworfen = !!(await this._lies(h, 'verworfen.txt'));
    const prot = await this._lies(h, 'gesendet.txt');
    if (prot) {
      const nach = {}; p.mails.forEach(m => { nach[m.nr] = m; });
      this.text(prot).split(/\r?\n/).forEach(z => {
        const t = z.split('\t'); const m = nach[t[0]]; if (!m || !t[1]) return;
        // „gesendet“ bleibt stehen – ein späterer Fehlversuch dreht es nicht zurück
        if (m.status === 'OK' || m.status === 'ENTWURF') return;
        m.status = t[1]; m.zeit = t[2] || ''; m.info = t[3] || '';
      });
    }
    const gel = await this._lies(h, 'eingelesen.txt');
    if (gel) { const set = new Set(this.text(gel).split(/\r?\n/).map(x => x.trim()).filter(Boolean)); p.mails.forEach(m => { m.eingelesen = set.has(m.nr); }); }
    const zahl = { gesamt: p.mails.length, ok: 0, entwurf: 0, fehler: 0, wartet: 0 };
    p.mails.forEach(m => { if (m.status === 'OK') zahl.ok++; else if (m.status === 'ENTWURF') zahl.entwurf++; else if (m.status === 'FEHLER') zahl.fehler++; else zahl.wartet++; });
    p.zahl = zahl;
    p.offen = p.verworfen ? 0 : zahl.wartet + zahl.fehler;
    return p;
  },
  async standLaden(terminId) {
    const stand = { pakete: [], status: {} };
    const basis = await this._basis(false); if (!basis || !basis.entries) return stand;
    const kennung = this.terminKennung(terminId);
    for await (const [name, h] of basis.entries()) {
      if (!h || h.kind !== 'directory' || !(name.endsWith(`_T${kennung}`) || name.includes(`_T${kennung}_`))) continue;
      let p = null;
      try { p = await this._paketLesen(name, h); } catch(e) { console.warn('Versandpaket nicht lesbar:', name, e); }
      if (p && (p.terminId == null || p.terminId === Number(terminId))) stand.pakete.push(p);
    }
    stand.pakete.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // Stand je Empfänger: „gesendet“ gewinnt, sonst gilt das jüngste Paket
    // (aus einem verworfenen Paket zählt nur, was wirklich hinausging)
    const rang = { OK: 3, ENTWURF: 2, FEHLER: 1, WARTET: 1 };
    stand.pakete.filter(p => !p.probe).forEach(p => p.mails.forEach(m => {
      const fertig = m.status === 'OK' || m.status === 'ENTWURF';
      const st = p.verworfen ? (fertig ? m.status : '') : (m.status || 'WARTET'); if (!st) return;
      const k = m.art + ':' + m.schluessel, alt = stand.status[k];
      if (!alt || rang[st] >= rang[alt.status]) stand.status[k] = { status: st, zeit: m.zeit, info: m.info, paket: p.name };
    }));
    return stand;
  },
  // Rückmeldung des Makros übernehmen: Stand in die Liste, Versandnachweis an
  // den offenen Wiedervorlagen (einmal je E-Mail – eingelesen.txt merkt es)
  async einlesen(terminId) {
    const stand = await this.standLaden(terminId);
    this._stand[terminId] = stand;
    let neu = 0;
    for (const p of stand.pakete) {
      if (p.probe) continue;
      const frisch = p.mails.filter(m => (m.status === 'OK' || m.status === 'ENTWURF') && !m.eingelesen);
      if (!frisch.length) continue;
      frisch.forEach(m => {
        if (m.art === 'B') m.wv.forEach(id => {
          const offen = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE id=? AND status IN ('offen','ueberfaellig')", [id]);
          if (offen) Workflows.versandVermerken(id, 'email', m.typ === 'nachholung' || m.typ === 'digital_nachreichen' ? m.typ : 'wv_mahnung',
            m.status === 'OK' ? 'über Outlook gesendet' : 'als Entwurf in Outlook abgelegt');
        });
        m.eingelesen = true; neu++;
      });
      try { await this._schreibe(p.handle, 'eingelesen.txt', this.utf8(p.mails.filter(m => m.eingelesen).map(m => m.nr).join('\r\n') + '\r\n')); }
      catch(e) { console.warn('Versandpaket: Merkdatei nicht geschrieben', e); }
    }
    this._aufListe(terminId, stand, neu);
    return { stand, neu };
  },
  // Stand in die offene E-Mail-Liste des Termins übertragen
  _aufListe(terminId, stand, neu) {
    const d = typeof Workflows !== 'undefined' && Workflows._individualData;
    if (!d || d.terminId !== terminId) return;
    d.versand = stand.status;
    const fertig = (st) => st && (st.status === 'OK' || st.status === 'ENTWURF');
    d.betriebe.forEach((g, idx) => {
      const st = stand.status['B:' + this._feld(g.key)];
      if (fertig(st) && !(d.status[idx] && d.status[idx].outlook)) d.status[idx] = { zeit: this._zeitKurz(st.zeit), outlook: st.status };
      g.azubis.forEach((a, ai) => {
        const sa = stand.status['A:' + a.id], k = idx + '_' + ai;
        if (fertig(sa) && !(d.statusAzubi[k] && d.statusAzubi[k].outlook)) d.statusAzubi[k] = { zeit: this._zeitKurz(sa.zeit), outlook: sa.status };
      });
    });
    if (neu && d.isDone && d.betriebe.some(g => g.email) && !Workflows._betriebMailOffen().length) { try { App.terminSchritt(terminId, 'nachbereitet'); } catch(e) {} }
    this._zeichnen();
  },
  _zeichnen() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('versandBox'); if (box) box.innerHTML = this.boxHtml();
    const liste = document.getElementById('betriebMailListe'); if (liste) liste.innerHTML = Workflows._betriebMailListeHtml();
    const fuss = document.getElementById('betriebMailFuss'); if (fuss) fuss.innerHTML = Workflows._betriebMailFussHtml();
  },
  async aktualisieren(still) {
    const d = Workflows._individualData; if (!d) return null;
    try {
      const r = await this.einlesen(d.terminId);
      if (!still) App.toast(r.neu ? `${r.neu} über Outlook gesendete E-Mail(s) übernommen` : 'Stand des Versands eingelesen – nichts Neues', r.neu ? 'success' : 'info');
      return r;
    } catch(e) { console.warn('Versandstand:', e); if (!still) App.toast('Der Ordner „Versand“ ist gerade nicht lesbar: ' + (e.message || e), 'warning', 8000); return null; }
  },
  async verwerfen(name) {
    const d = Workflows._individualData; if (!d) return;
    const stand = this._stand[d.terminId]; const p = stand && stand.pakete.find(x => x.name === name); if (!p) return;
    if (!(await App.confirm(`Versandpaket verwerfen?\n\n${p.offen} noch nicht gesendete E-Mail(s) dieses Pakets werden dann nicht mehr verschickt. Schon gesendete bleiben vermerkt.`, { titel: 'Versandpaket verwerfen', ok: 'Verwerfen', gefaehrlich: true }))) return;
    try { await this._schreibe(p.handle, 'verworfen.txt', this.utf8(`verworfen von ${App.currentUser || ''}\r\n`)); }
    catch(e) { return App.toast('Verwerfen nicht möglich: ' + (e.message || e), 'error'); }
    await this.aktualisieren(true);
  },

  // ── Paket erzeugen (Knopf in der E-Mail-Liste) ──
  // Zahl der E-Mails, die noch nicht über Outlook gesendet sind
  offeneZahl() {
    const d = Workflows._individualData; if (!d) return 0;
    const v = d.versand || {};
    const fertig = (k) => v[k] && (v[k].status === 'OK' || v[k].status === 'ENTWURF');
    let n = 0;
    d.betriebe.forEach(g => { if (g.email && !fertig('B:' + this._feld(g.key))) n++; });
    Workflows._azubiMailEmpfaenger().forEach(x => { if (!fertig('A:' + x.a.id)) n++; });
    return n;
  },
  nurEntwurf() { try { return App.uGet('versand_entwurf') === '1'; } catch(e) { return false; } },
  nurEntwurfSetzen(an) { try { App.uSet('versand_entwurf', an ? '1' : '0'); } catch(e) {} },
  async _probeAdresse() {
    let an = '';
    try { an = String(App.scalar('SELECT email FROM pruefer WHERE name=?', [App.currentUser || '']) || '').trim(); } catch(e) {}
    if (!/@/.test(an)) an = String((await App.prompt('Probelauf: An welche E-Mail-Adresse sollen die Probe-Mails gehen?\n(Ihre eigene Adresse – hinterlegen lässt sie sich unter Stammdaten → Prüfer.)', { titel: 'Probelauf', platzhalter: 'vorname.nachname@rpf.bwl.de' })) || '').trim();
    return /@/.test(an) ? an : '';
  },
  async erzeugen(opts = {}) {
    const d = Workflows._individualData; if (!d || this._laeuft) return null;
    const probe = !!opts.probe;
    let probeAn = '';
    if (probe) { probeAn = opts.probeAn || await this._probeAdresse(); if (!probeAn) return null; }
    const entwurf = opts.entwurf != null ? !!opts.entwurf : this.nurEntwurf();
    this._laeuft = true;
    let p = null, inOrdner = false, basis = null, angefangen = false;
    const ort = this.pfadHinweis();
    try {
      basis = await this._basis(true);
      const stand = basis ? await this.standLaden(d.terminId) : { pakete: [], status: {} };
      const schon = new Set();
      if (!probe && !opts.alle) Object.keys(stand.status).forEach(k => { const s = stand.status[k]; if (s.status === 'OK' || s.status === 'ENTWURF') schon.add(k); });
      App.showLoading('Versandpaket wird zusammengestellt …');
      await new Promise(r => setTimeout(r, 30));
      p = this.paket({ probe, probeAn, entwurf, schon, jetzt: opts.jetzt });
      if (!p.mails.length && p.uebersprungen && !probe) {
        App.hideLoading();
        if (!(await App.confirm(`Alle ${p.uebersprungen} E-Mails dieses Termins sind schon über Outlook gesendet.\n\nAlle noch einmal in ein Versandpaket schreiben?`, { titel: 'Schon gesendet', ok: 'Alle noch einmal' }))) return null;
        App.showLoading('Versandpaket wird zusammengestellt …');
        p = this.paket({ entwurf, jetzt: opts.jetzt });
      }
      if (!p.mails.length) { App.toast('Kein Betrieb und kein Azubi mit E-Mail-Adresse', 'warning'); return null; }
      if (basis && ort && ort.length + 1 + this.laengsterPfad(p) > this.PFAD_MAX) {
        App.toast(`Der Arbeitsordner liegt zu tief im Netzlaufwerk: Pfade im Versandpaket wären ${ort.length + 1 + this.laengsterPfad(p)} Zeichen lang, Windows erlaubt ${this.PFAD_MAX}. Abhilfe: den Arbeitsordner weiter oben ablegen oder kürzer benennen.`, 'error', 20000);
        return null;
      }
      if (basis) {
        // Ältere offene Pakete derselben Art ersetzen – sonst gingen E-Mails doppelt hinaus
        for (const alt of stand.pakete) {
          if (alt.verworfen || alt.probe !== probe || !alt.offen) continue;
          try { await this._schreibe(alt.handle, 'verworfen.txt', this.utf8(`ersetzt durch ${p.name}\r\n`)); } catch(e) { console.warn('Altes Versandpaket nicht verworfen:', e); }
        }
        angefangen = true;
        const lauf = () => this.schreiben(p, basis, (i, n) => App.ladeText(`Versandpaket: E-Mail ${i} von ${n} …`));
        if (typeof BhkSpur !== 'undefined') await BhkSpur.messen('versand', 'Versandpaket schreiben', lauf, { info: `${p.mails.length} E-Mails` });
        else await lauf();
        inOrdner = true;
        try { await this._schreibe(basis, this.MAKRO_DATEI, this.utf8('﻿' + this.makroText())); await this._schreibe(basis, 'LIESMICH.txt', this.utf8('﻿' + this.liesmich())); } catch(e) {}
      } else {
        if (typeof PizZip === 'undefined') { App.toast('Ohne Arbeitsordner und ohne ZIP-Bibliothek lässt sich kein Versandpaket schreiben', 'error'); return null; }
        App.downloadBlob(this.zipBytes(p), `Versandpaket_${p.name}.zip`, 'application/zip');
      }
    } catch(e) {
      console.warn('Versandpaket:', e);
      // Das eigene, halb geschriebene Paket wieder wegräumen (das Makro sähe es ohnehin nicht)
      if (angefangen && !inOrdner && basis && p && basis.removeEntry) { try { await basis.removeEntry(p.name, { recursive: true }); } catch(e2) {} }
      const lang = e && e.name === 'NotFoundError' && e.datei
        ? ` Häufigste Ursache: der Pfad ist zu lang (Windows erlaubt 260 Zeichen${ort ? `, hier ${ort.length + 1 + e.datei.length}` : ''}).` : '';
      App.toast('Das Versandpaket wurde nicht vollständig geschrieben: ' + (e.message || e) + '.' + lang + ' Bitte noch einmal versuchen. Outlook sendet aus einem unvollständigen Paket nichts.', 'error', 20000);
      return null;
    } finally { this._laeuft = false; try { App.hideLoading(); } catch(e) {} }
    const was = probe ? `Probelauf: ${p.mails.length} E-Mail(s) an ${probeAn}` : `${p.mails.length} E-Mail(s)${p.uebersprungen ? ` (${p.uebersprungen} schon gesendete ausgelassen)` : ''}`;
    App.toast(inOrdner
      ? `Versandpaket geschrieben – ${was}. Jetzt in Outlook: Alt+F8 → „BerichtsheftVersand“ → Ausführen.`
      : `Versandpaket als ZIP – ${was}. In den Ordner „Versand“ des Arbeitsordners entpacken, dann in Outlook das Makro starten.`, 'success', 15000);
    if (p.fehlend.length) App.toast(`Bogen nicht erzeugt für: ${p.fehlend.join(', ')} – diese E-Mails gehen ohne den Bogen hinaus.`, 'warning', 15000);
    if (inOrdner) await this.aktualisieren(true);
    return p;
  },

  // ── Oberfläche ──
  boxHtml() {
    const d = Workflows._individualData; if (!d) return '';
    const n = this.offeneZahl();
    const stand = this._stand[d.terminId] || { pakete: [] };
    const ohneOrdner = App.demoMode || !App.dirHandle;
    const pakete = stand.pakete.slice().reverse().map(p => {
      const z = p.zahl, teile = [];
      if (z.ok) teile.push(`<span style="color:var(--clr-green);font-weight:600">${z.ok} gesendet</span>`);
      if (z.entwurf) teile.push(`<span style="color:var(--clr-green);font-weight:600">${z.entwurf} als Entwurf abgelegt</span>`);
      if (z.fehler) teile.push(`<span style="color:var(--clr-red);font-weight:600">${z.fehler} mit Fehler</span>`);
      if (z.wartet) teile.push(p.verworfen ? `${z.wartet} nicht gesendet` : `<span style="color:var(--clr-amber);font-weight:600">${z.wartet} warten auf Outlook</span>`);
      const fehler = p.mails.filter(m => m.status === 'FEHLER');
      // gelungen, aber mit Anmerkung des Makros (z. B. ohne Antwortadresse)
      const hinweise = p.mails.filter(m => (m.status === 'OK' || m.status === 'ENTWURF') && m.info);
      return `<div class="versand-paket">
        <span>${esc(this._zeitKurz(p.name.replace(/^(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2}).*$/, '$1 $2:$3')))}${p.probe ? ' · <strong>Probelauf</strong>' : ''}${p.modus === 'ENTWURF' ? ' · nur Entwürfe' : ''} · ${z.gesamt} E-Mail(s): ${teile.join(' · ') || '–'}${p.verworfen ? ' · <em>verworfen</em>' : ''}</span>
        ${p.offen ? `<button class="btn btn-sm btn-secondary" style="padding:1px 7px;font-size:12px" onclick="VersandPaket.verwerfen('${esc(p.name)}')" title="Die noch nicht gesendeten E-Mails dieses Pakets nicht mehr verschicken">Verwerfen</button>` : ''}
        ${fehler.length ? `<details style="flex-basis:100%"><summary>Fehler anzeigen (${fehler.length})</summary>${fehler.map(m => `<div>${esc(m.an)} – ${esc(m.info || 'Fehler')}</div>`).join('')}<div style="color:var(--clr-text-light)">Das Makro versucht diese E-Mails beim nächsten Start erneut.</div></details>` : ''}
        ${hinweise.length ? `<details style="flex-basis:100%"><summary>Hinweise anzeigen (${hinweise.length})</summary>${hinweise.map(m => `<div>${esc(m.an)} – ${esc(m.info)}</div>`).join('')}</details>` : ''}
      </div>`;
    }).join('');
    const wartet = stand.pakete.some(p => p.offen);
    // Fehler 287 = Outlook lässt ein fremdes Programm nicht zugreifen: das Makro
    // wurde aus Excel/Word gestartet (Feldfall Dez. 2026)
    const gesperrt = stand.pakete.some(p => !p.verworfen && p.mails.some(m => (m.status === 'FEHLER' && /Fehler 287/.test(m.info)) || /ohne Antwortadresse/.test(m.info || '')));
    return `<div class="versand-box">
      <div><strong>Alle auf einmal über Outlook senden</strong> – jede E-Mail einzeln an genau einen Empfänger, mit Tabellen und den eigenen Anhängen. Das Tool schreibt ein Versandpaket, ein Outlook-Makro verschickt es.</div>
      <div class="versand-knoepfe">
        <button class="btn btn-primary" onclick="VersandPaket.erzeugen()" ${n ? '' : 'title="Alle E-Mails dieses Termins sind schon gesendet – der Knopf fragt nach, ob alle noch einmal hinaus sollen"'}>⇉ Versandpaket schreiben (${n} E-Mail${n === 1 ? '' : 's'})</button>
        <button class="btn btn-secondary" onclick="VersandPaket.erzeugen({ probe: true })" title="Schreibt die ersten ${this.PROBE_MAX} E-Mails als Paket, das nur an Ihre eigene Adresse geht – zum Ansehen, bevor alle hinausgehen">Probelauf: ${this.PROBE_MAX} an mich</button>
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer" title="Outlook legt die E-Mails im Ordner „Entwürfe“ ab, statt sie zu senden – zum Durchsehen; gesendet wird dann von Hand"><input type="checkbox" ${this.nurEntwurf() ? 'checked' : ''} onchange="VersandPaket.nurEntwurfSetzen(this.checked)"> nur als Entwürfe ablegen</label>
        <button class="btn btn-sm btn-secondary" onclick="VersandPaket.einrichtung()" title="Das Makro einmal in Outlook einfügen – Anleitung und Text zum Kopieren">Einrichtung (einmalig)</button>
        ${ohneOrdner ? '' : '<button class="btn btn-sm btn-secondary" onclick="VersandPaket.aktualisieren()" title="Liest ein, was Outlook inzwischen gesendet hat">↻ Stand einlesen</button>'}
      </div>
      ${wartet ? '<div class="versand-hinweis">Jetzt in Outlook: <strong>Alt+F8 → „BerichtsheftVersand“ → Ausführen</strong>. Danach hier „↻ Stand einlesen“.</div>' : ''}
      ${gesperrt ? '<div class="versand-hinweis"><strong>Outlook lässt das Makro von außen nicht zugreifen (Fehler 287).</strong> Das passiert, wenn es aus Excel oder Word gestartet wird: Senden und Antwortadresse sind dann gesperrt, höchstens Entwürfe gelingen. Für den Versand muss das Makro in Outlook selbst laufen – „Einrichtung (einmalig)“ zeigt, wie es dort zugelassen wird.</div>' : ''}
      ${ohneOrdner ? '<div class="versand-hinweis">Ohne verbundenen Arbeitsordner entsteht das Paket als ZIP-Datei – sie muss in den Ordner „Versand“ des Arbeitsordners entpackt werden.</div>' : ''}
      ${pakete ? `<div class="versand-pakete">${pakete}</div>` : ''}
    </div>`;
  },
  // Status einer Zeile der E-Mail-Liste (Betrieb „B“ oder Azubi „A“), solange
  // sie noch nicht gesendet ist: wartet auf Outlook oder Fehler
  zeilenHinweis(art, schluessel) {
    const d = Workflows._individualData; const st = d && d.versand && d.versand[art + ':' + this._feld(schluessel)];
    if (!st) return '';
    if (st.status === 'WARTET') return '<span style="color:var(--clr-amber)">im Versandpaket – wartet auf das Outlook-Makro</span>';
    if (st.status === 'FEHLER') return `<span style="color:var(--clr-red)" title="${esc(st.info || '')}">Outlook meldet einen Fehler: ${esc(st.info || 'nicht gesendet')}</span>`;
    return '';
  },
  // Text für „✓ …“ einer erledigten Zeile
  statusText(st) {
    if (!st || !st.outlook) return '';
    return st.outlook === 'ENTWURF' ? 'als Entwurf in Outlook abgelegt' : 'über Outlook gesendet';
  },
  // Pfad des Ordners „Versand“, soweit der Browser ihn kennt (nur bei file://)
  pfadHinweis() {
    try {
      const erw = App._erwarteterOrdner ? App._erwarteterOrdner() : { pfad: '' };
      if (/^[A-Za-z]:/.test(erw.pfad || '')) return erw.pfad + '\\' + this.ORDNER;
      if (typeof location !== 'undefined' && location.protocol === 'file:' && location.host) {
        const teile = decodeURIComponent(location.pathname || '').split('/').filter(Boolean); teile.pop();
        return '\\\\' + location.host + '\\' + teile.join('\\') + '\\' + this.ORDNER;
      }
    } catch(e) {}
    return '';
  },
  makroText() { return this.MAKRO.replace(/\r?\n/g, '\r\n'); },
  liesmich() {
    return [
      'Berichtsheftkontrolle – Serienversand über Outlook',
      '',
      'In diesem Ordner liegen die Versandpakete: je Termin ein Unterordner, darin je Empfänger ein Ordner',
      'mit dem Text der E-Mail und nur seinen eigenen Anhängen (a1.pdf …; ihr Name in der E-Mail steht in anhang.txt).',
      'Bitte nichts umbenennen.',
      '',
      'Einmalig einrichten (klassisches Outlook):',
      '1. In Outlook Alt+F11 drücken (Makro-Editor).',
      '2. Menü Einfügen → Modul.',
      `3. Den Inhalt der Datei „${this.MAKRO_DATEI}“ vollständig hineinkopieren, speichern (Strg+S), Editor schließen.`,
      '',
      'Senden:',
      '1. In der Berichtsheftkontrolle: E-Mails an Betriebe → „Versandpaket schreiben“.',
      '2. In Outlook: Alt+F8 → „BerichtsheftVersand“ → Ausführen. Beim ersten Mal fragt das Makro nach diesem Ordner.',
      '3. Zurück im Tool: „Stand einlesen“ – der Versand steht dann an jeder Zeile und an den Wiedervorlagen.',
      '',
      'Meldet Outlook „Die Makros in diesem Projekt sind deaktiviert“:',
      'a) Datei → Optionen → Trust Center → Einstellungen für das Trust Center → Makroeinstellungen →',
      '   „Benachrichtigungen für alle Makros“, Outlook ganz beenden und neu starten, „Makros aktivieren“ wählen.',
      'b) Ist das gesperrt: das Makro selbst signieren. Startmenü → „Digitales Zertifikat für VBA-Projekte“ (SELFCERT.EXE),',
      '   Namen vergeben; in Outlook Alt+F11 → Extras → Digitale Signatur → Wählen; speichern, Outlook neu starten,',
      '   „Allen Dokumenten dieses Herausgebers vertrauen“.',
      'c) Geht beides nicht, kann nur die IT Makros in Outlook freigeben.',
      '',
      'Das Makro läuft auch in Excel oder Word. Von dort lässt Outlook aber meist weder das Senden noch die',
      'Antwortadresse zu (Fehler 287) – es gelingen höchstens Entwürfe. Für den Versand muss es in Outlook laufen.',
    ].join('\r\n');
  },
  einrichtung() {
    const d = Workflows._individualData;
    const pfad = this.pfadHinweis();
    App.openModal('Serienversand über Outlook einrichten', `
      <div style="font-size:13px;line-height:1.5">
        <p style="margin:0 0 8px 0">Einmal je Rechner: Das Makro unten kommt in Outlook. Danach verschickt ein Start alle offenen Versandpakete – jede E-Mail einzeln an genau einen Empfänger, mit ihren eigenen Anhängen.</p>
        <ol style="margin:0 0 10px 18px;padding:0">
          <li>Das Makro kopieren: <button class="btn btn-sm btn-primary" onclick="VersandPaket.makroKopieren()">▤ Makro kopieren</button></li>
          <li>Im <strong>klassischen Outlook</strong> <kbd>Alt</kbd>+<kbd>F11</kbd> drücken, dann Menü <strong>Einfügen → Modul</strong>.</li>
          <li>In das leere Fenster einfügen (<kbd>Strg</kbd>+<kbd>V</kbd>), speichern (<kbd>Strg</kbd>+<kbd>S</kbd>), den Editor schließen.</li>
          <li>Starten: <kbd>Alt</kbd>+<kbd>F8</kbd> → <strong>BerichtsheftVersand</strong> → Ausführen. Beim ersten Mal fragt das Makro, wo der Ordner „Versand“ liegt${pfad ? `:<br><code id="versandPfad" style="user-select:all">${esc(pfad)}</code> <button class="btn btn-sm btn-secondary" style="padding:1px 7px;font-size:12px" onclick="App.kopieren(VersandPaket.pfadHinweis(), 'Pfad kopiert')">kopieren</button>` : ' – das ist der Ordner „Versand“ in Ihrem Arbeitsordner (den Pfad aus der Adresszeile des Explorers kopieren).'}</li>
        </ol>
        <p style="margin:0 0 8px 0"><strong>Zuerst den Probelauf nehmen</strong> („Probelauf: ${this.PROBE_MAX} an mich“): Er schickt die ersten ${this.PROBE_MAX} E-Mails nur an Ihre eigene Adresse. Vor jedem Versand fragt das Makro nach und nennt die Zahl der E-Mails.</p>
        <details style="margin-bottom:8px"><summary>Outlook meldet „Die Makros in diesem Projekt sind deaktiviert“</summary>
          <div style="padding:6px 0">
            <strong>1. Makros zulassen:</strong> Datei → Optionen → Trust Center → Einstellungen für das Trust Center → Makroeinstellungen → „Benachrichtigungen für alle Makros“. Outlook ganz beenden, neu starten und bei der Nachfrage „Makros aktivieren“ wählen.<br>
            <strong>2. Ist die Einstellung ausgegraut: das Makro selbst signieren.</strong> Im Startmenü „Digitales Zertifikat für VBA-Projekte“ suchen (SELFCERT.EXE) und einen Namen vergeben. In Outlook <kbd>Alt</kbd>+<kbd>F11</kbd> → Extras → Digitale Signatur → Wählen → das Zertifikat nehmen, speichern. Outlook neu starten und „Allen Dokumenten dieses Herausgebers vertrauen“ wählen.<br>
            <strong>3. Geht beides nicht,</strong> hat die IT Makros in Outlook abgeschaltet – nur sie kann sie freigeben. Bis dahin bleibt der Weg über die Outlook-Entwürfe (ZIP).
          </div></details>
        <details style="margin-bottom:8px"><summary>Das Makro in Excel statt in Outlook – Fehler 287</summary>
          <div style="padding:6px 0">Das Makro lässt sich auch in Excel einfügen (Alt+F11 → Einfügen → Modul, als „Excel-Arbeitsmappe mit Makros (.xlsm)“ lokal speichern). Für Outlook ist es dann aber ein fremdes Programm: Auf den Dienstrechnern sperrt Outlook dafür das <strong>Senden</strong> und die <strong>Antwortadresse</strong> („Fehler 287“). Aus Excel gelingen deshalb höchstens <strong>Entwürfe</strong> (Häkchen „nur als Entwürfe ablegen“) – ohne Antwortadresse, und senden müssen Sie jeden Entwurf von Hand. Für den Versand mit einem Start muss das Makro in Outlook selbst laufen.</div></details>
        <details style="margin-bottom:8px"><summary>Was das Makro tut</summary>
          <div style="padding:6px 0">Es liest nur die Versandpakete aus dem Ordner „Versand“, legt je Empfänger eine E-Mail mit Text und Anhängen an, sendet sie (oder legt sie als Entwurf ab) und schreibt in das Paket zurück, was gesendet wurde. Antworten gehen an das Funktionspostfach (Antwortadresse). Anhänge liegen im Paket unter kurzen Namen (a1.pdf …); das Makro kopiert sie für einen Augenblick in den TEMP-Ordner des Rechners, um ihnen den richtigen Dateinamen zu geben, und löscht die Kopie sofort wieder. Es ändert nichts an vorhandenen E-Mails. Die Datei „${esc(this.MAKRO_DATEI)}“ mit demselben Text liegt nach dem ersten Paket auch im Ordner „Versand“.</div></details>
        <textarea id="versandMakro" class="form-control" readonly rows="8" style="font-family:Consolas,monospace;font-size:12px;white-space:pre" aria-label="Text des Makros">${esc(this.makroText())}</textarea>
      </div>`,
      `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
       ${d ? `<button class="btn btn-primary" onclick="Workflows.emailBetriebIndividuell(${d.terminId})">← Zurück zur E-Mail-Liste</button>` : ''}`);
  },
  makroKopieren() { return App.kopieren(this.makroText(), 'Makro kopiert – in Outlook: Alt+F11 → Einfügen → Modul → Strg+V'); },

  // ── Das Makro (VBA). Läuft in Outlook, ersatzweise in Excel oder Word. ──
  // Ohne Konstanten auf Modulebene und ohne „Option Explicit“: der Text lässt
  // sich so in jedes Modul einfügen, auch unter vorhandenen Code. Nur
  // Bordmittel von VBA (keine Verweise, kein FileSystemObject).
  MAKRO: String.raw`' ================================================================
'  Berichtsheftkontrolle - Serienversand ueber Outlook (Fassung 3)
'
'  Start:  Alt+F8  ->  BerichtsheftVersand  ->  Ausfuehren
'
'  Liest die Versandpakete, die die Berichtsheftkontrolle in den
'  Ordner "Versand" des Arbeitsordners schreibt, und legt je
'  Empfaenger eine eigene E-Mail mit den eigenen Anhaengen an.
'  Laeuft in Outlook, ersatzweise in Excel oder Word.
' ================================================================

Public Sub BerichtsheftVersand()
    Dim basis As String, namen() As String, anzahl As Long
    Dim pPfad() As String, pTitel() As String, pOffen() As Long, pz As Long
    Dim i As Long, k As Long, summe As Long, zuNeu As Long
    Dim liste As String, einTitel As String, pfad As String
    Dim wahl As Long, einzeln As Boolean
    Dim gesendet As Long, fehler As Long, grund As String, hinweise As Long
    Dim ol As Object

    On Error GoTo Abbruch
    basis = BhkBasisOrdner()
    If basis = "" Then Exit Sub

    anzahl = BhkUnterordner(basis, namen)
    ReDim pPfad(0 To anzahl)
    ReDim pTitel(0 To anzahl)
    ReDim pOffen(0 To anzahl)
    For i = 0 To anzahl - 1
        pfad = basis & namen(i) & "\"
        k = BhkOffen(pfad, einTitel, zuNeu)
        If k > 0 Then
            pPfad(pz) = pfad
            pTitel(pz) = einTitel
            pOffen(pz) = k
            pz = pz + 1
            summe = summe + k
        End If
    Next i

    If zuNeu > 0 Then
        MsgBox CStr(zuNeu) & " Versandpaket(e) brauchen eine neuere Fassung dieses Makros." & vbCrLf & _
            "In der Berichtsheftkontrolle unter ""Einrichtung"" das Makro neu kopieren und dieses hier ersetzen.", vbExclamation, BhkTitel()
    End If
    If pz = 0 Then
        MsgBox "Kein offenes Versandpaket gefunden in" & vbCrLf & basis & vbCrLf & vbCrLf & _
            "In der Berichtsheftkontrolle zuerst ""Versandpaket schreiben"" wählen." & vbCrLf & _
            "Liegt der Ordner woanders: Makro ""BerichtsheftVersandOrdner"" starten.", vbInformation, BhkTitel()
        Exit Sub
    End If

    For i = 0 To pz - 1
        If i < 10 Then liste = liste & "- " & pTitel(i) & ": " & CStr(pOffen(i)) & vbCrLf
    Next i
    If pz > 10 Then liste = liste & "- ... und " & CStr(pz - 10) & " weitere" & vbCrLf

    If pz = 1 Then
        wahl = MsgBox(CStr(summe) & " E-Mail(s) jetzt an Outlook übergeben?" & vbCrLf & vbCrLf & liste & vbCrLf & _
            "Jede E-Mail geht einzeln an genau einen Empfänger.", vbOKCancel + vbQuestion, BhkTitel())
        If wahl <> vbOK Then Exit Sub
    Else
        wahl = MsgBox(CStr(pz) & " Versandpakete mit zusammen " & CStr(summe) & " E-Mail(s):" & vbCrLf & vbCrLf & liste & vbCrLf & _
            "Ja = alle Pakete jetzt" & vbCrLf & "Nein = je Paket einzeln fragen" & vbCrLf & "Abbrechen = nichts tun", _
            vbYesNoCancel + vbQuestion, BhkTitel())
        If wahl = vbCancel Then Exit Sub
        einzeln = (wahl = vbNo)
    End If

    Set ol = CreateObject("Outlook.Application")
    For i = 0 To pz - 1
        wahl = vbYes
        If einzeln Then
            wahl = MsgBox(pTitel(i) & vbCrLf & CStr(pOffen(i)) & " E-Mail(s) - dieses Paket jetzt?", vbYesNoCancel + vbQuestion, BhkTitel())
        End If
        If wahl = vbCancel Then Exit For
        If wahl = vbYes Then gesendet = gesendet + BhkPaketSenden(ol, pPfad(i), fehler, grund, hinweise)
    Next i

    liste = CStr(gesendet) & " E-Mail(s) an Outlook übergeben."
    If fehler > 0 Then
        liste = liste & vbCrLf & CStr(fehler) & " mit Fehler - sie bleiben offen; ein neuer Start versucht sie erneut." & vbCrLf & "Erster Grund: " & grund
    End If
    If hinweise > 0 Then
        liste = liste & vbCrLf & CStr(hinweise) & " ohne Antwortadresse - Outlook lässt sie von hier nicht zu (das Makro läuft nicht in Outlook selbst)."
    End If
    liste = liste & vbCrLf & vbCrLf & "In der Berichtsheftkontrolle jetzt ""Stand einlesen"" wählen."
    If fehler > 0 Then
        MsgBox liste, vbExclamation, BhkTitel()
    Else
        MsgBox liste, vbInformation, BhkTitel()
    End If
    Exit Sub
Abbruch:
    MsgBox "Der Versand wurde abgebrochen:" & vbCrLf & Err.Description & vbCrLf & vbCrLf & _
        "Schon übergebene E-Mails sind im Paket vermerkt; ein neuer Start setzt dort fort.", vbExclamation, BhkTitel()
End Sub

' Anderen Ordner "Versand" waehlen (z. B. nach einem Umzug des Arbeitsordners)
Public Sub BerichtsheftVersandOrdner()
    On Error Resume Next
    DeleteSetting "Berichtsheftkontrolle", "Versand", "Ordner"
    On Error GoTo 0
    If BhkBasisOrdner() <> "" Then
        MsgBox "Der Ordner ist gemerkt. Versand starten: Makro ""BerichtsheftVersand"".", vbInformation, BhkTitel()
    End If
End Sub

Private Function BhkFassung() As Long
    BhkFassung = 3
End Function

Private Function BhkTitel() As String
    BhkTitel = "Berichtsheftkontrolle - Versand"
End Function

' Ordner "Versand": beim ersten Mal erfragen, dann merken
Private Function BhkBasisOrdner() As String
    Dim p As String, gemerkt As String
    gemerkt = GetSetting("Berichtsheftkontrolle", "Versand", "Ordner", "")
    If gemerkt <> "" Then
        If BhkIstOrdner(gemerkt) Then
            BhkBasisOrdner = gemerkt
            Exit Function
        End If
    End If
    p = InputBox("Wo liegt der Ordner ""Versand"" der Berichtsheftkontrolle?" & vbCrLf & vbCrLf & _
        "Den Pfad zeigt das Tool unter ""Einrichtung"" (kopieren und hier einfügen). Er wird gemerkt.", BhkTitel(), gemerkt)
    p = Trim$(p)
    If Len(p) >= 2 Then
        If Left$(p, 1) = """" And Right$(p, 1) = """" Then p = Mid$(p, 2, Len(p) - 2)
    End If
    If p = "" Then Exit Function
    If Right$(p, 1) <> "\" Then p = p & "\"
    If Not BhkIstOrdner(p) Then
        MsgBox "Der Ordner wurde nicht gefunden:" & vbCrLf & p, vbExclamation, BhkTitel()
        Exit Function
    End If
    If BhkDateiDa(p & "versand.txt") Then
        p = Left$(p, InStrRev(p, "\", Len(p) - 1))
    ElseIf BhkIstOrdner(p & "Versand") Then
        p = p & "Versand\"
    End If
    SaveSetting "Berichtsheftkontrolle", "Versand", "Ordner", p
    BhkBasisOrdner = p
End Function

Private Function BhkIstOrdner(ByVal p As String) As Boolean
    Dim a As Long
    If Len(p) > 3 And Right$(p, 1) = "\" Then p = Left$(p, Len(p) - 1)
    On Error Resume Next
    a = GetAttr(p)
    If Err.Number = 0 Then BhkIstOrdner = ((a And vbDirectory) = vbDirectory)
    Err.Clear
    On Error GoTo 0
End Function

Private Function BhkDateiDa(ByVal p As String) As Boolean
    Dim a As Long
    On Error Resume Next
    a = GetAttr(p)
    If Err.Number = 0 Then BhkDateiDa = ((a And vbDirectory) = 0)
    Err.Clear
    On Error GoTo 0
End Function

' Unterordner eines Ordners, aufsteigend sortiert (aeltestes Paket zuerst)
Private Function BhkUnterordner(ByVal basis As String, ByRef namen() As String) As Long
    Dim d As String, n As Long, i As Long, j As Long, t As String
    ReDim namen(0 To 0)
    d = Dir$(basis & "*", vbDirectory)
    Do While d <> ""
        If d <> "." And d <> ".." Then
            If BhkIstOrdner(basis & d) Then
                ReDim Preserve namen(0 To n)
                namen(n) = d
                n = n + 1
            End If
        End If
        d = Dir$
    Loop
    For i = 0 To n - 2
        For j = i + 1 To n - 1
            If namen(j) < namen(i) Then
                t = namen(i)
                namen(i) = namen(j)
                namen(j) = t
            End If
        Next j
    Next i
    BhkUnterordner = n
End Function

' Textdatei in UTF-16 (so schreibt sie die Berichtsheftkontrolle) lesen
Private Function BhkLiesText(ByVal pfad As String) As String
    Dim f As Integer, b() As Byte, n As Long, s As String
    If Not BhkDateiDa(pfad) Then Err.Raise vbObjectError + 3, , "Datei fehlt: " & pfad
    f = FreeFile
    Open pfad For Binary Access Read As #f
    n = LOF(f)
    If n >= 2 Then
        ReDim b(0 To n - 1)
        Get #f, , b
        s = b
    End If
    Close #f
    If Len(s) > 0 Then
        ' -257 = Byte-Reihenfolge-Marke am Dateianfang
        If AscW(Left$(s, 1)) = -257 Then s = Mid$(s, 2)
    End If
    BhkLiesText = s
End Function

' Eine Zeile an das Protokoll gesendet.txt anhaengen (UTF-16). Falsch = nicht gelungen.
Private Function BhkAnhaengen(ByVal pfad As String, ByVal zeile As String) As Boolean
    Dim f As Integer, b() As Byte, marke(0 To 1) As Byte, n As Long
    On Error GoTo Schief
    marke(0) = 255
    marke(1) = 254
    f = FreeFile
    Open pfad For Binary Access Read Write As #f
    n = LOF(f)
    If n = 0 Then
        Put #f, 1, marke
        n = 2
    End If
    b = zeile
    Put #f, n + 1, b
    Close #f
    BhkAnhaengen = True
    Exit Function
Fertig:
    On Error Resume Next
    Close #f
    Err.Clear
    On Error GoTo 0
    Exit Function
Schief:
    BhkAnhaengen = False
    Resume Fertig
End Function

' Wie BhkAnhaengen, mit Wiederholung (Netzlaufwerk kurz nicht erreichbar)
Private Function BhkVermerken(ByVal pfad As String, ByVal zeile As String) As Boolean
    Dim versuch As Long
    For versuch = 1 To 5
        If BhkAnhaengen(pfad, zeile) Then
            BhkVermerken = True
            Exit Function
        End If
        BhkPause 1.5
    Next versuch
End Function

Private Function BhkEinzeilig(ByVal s As String) As String
    s = Replace(s, vbCr, " ")
    s = Replace(s, vbLf, " ")
    s = Replace(s, vbTab, " ")
    BhkEinzeilig = s
End Function

Private Sub BhkPause(ByVal sekunden As Single)
    Dim beginn As Single
    beginn = Timer
    Do While Timer >= beginn And Timer - beginn < sekunden
        DoEvents
    Loop
End Sub

' Liste versand.txt eines Pakets lesen; Rueckgabe = Zahl der E-Mails
Private Function BhkPaketLesen(ByVal pfad As String, ByRef titel As String, ByRef modus As String, ByRef antwortAn As String, ByRef mindest As Long, _
        ByRef nr() As String, ByRef ordner() As String, ByRef an() As String, ByRef betreff() As String, ByRef soll() As Long) As Long
    Dim inhalt As String, zeilen() As String, t() As String, i As Long, n As Long
    titel = ""
    modus = "SENDEN"
    antwortAn = ""
    mindest = 1
    ReDim nr(0 To 0)
    ReDim ordner(0 To 0)
    ReDim an(0 To 0)
    ReDim betreff(0 To 0)
    ReDim soll(0 To 0)
    inhalt = BhkLiesText(pfad & "versand.txt")
    If Left$(inhalt, 11) <> "BHK-VERSAND" Then Exit Function
    zeilen = Split(inhalt, vbCrLf)
    ReDim nr(0 To UBound(zeilen))
    ReDim ordner(0 To UBound(zeilen))
    ReDim an(0 To UBound(zeilen))
    ReDim betreff(0 To UBound(zeilen))
    ReDim soll(0 To UBound(zeilen))
    For i = 0 To UBound(zeilen)
        t = Split(zeilen(i), vbTab)
        If UBound(t) >= 1 Then
            Select Case t(0)
                Case "TITEL"
                    titel = t(1)
                Case "MODUS"
                    modus = t(1)
                Case "ANTWORT"
                    antwortAn = t(1)
                Case "MAKRO"
                    mindest = CLng(Val(t(1)))
                Case "MAIL"
                    If UBound(t) >= 4 Then
                        nr(n) = t(1)
                        ordner(n) = t(2)
                        an(n) = t(3)
                        betreff(n) = t(4)
                        soll(n) = -1
                        If UBound(t) >= 5 Then soll(n) = CLng(Val(t(5)))
                        n = n + 1
                    End If
            End Select
        End If
    Next i
    BhkPaketLesen = n
End Function

' Schon erledigte Nummern eines Pakets ("|001|002|")
Private Function BhkErledigt(ByVal pfad As String) As String
    Dim inhalt As String, zeilen() As String, t() As String, i As Long, e As String
    e = "|"
    If BhkDateiDa(pfad & "gesendet.txt") Then
        inhalt = BhkLiesText(pfad & "gesendet.txt")
        zeilen = Split(inhalt, vbCrLf)
        For i = 0 To UBound(zeilen)
            t = Split(zeilen(i), vbTab)
            If UBound(t) >= 1 Then
                If t(1) = "OK" Or t(1) = "ENTWURF" Then e = e & t(0) & "|"
            End If
        Next i
    End If
    BhkErledigt = e
End Function

' Zahl der noch offenen E-Mails eines Pakets (0 = nichts zu tun)
Private Function BhkOffen(ByVal pfad As String, ByRef einTitel As String, ByRef zuNeu As Long) As Long
    Dim titel As String, modus As String, antwortAn As String, mindest As Long
    Dim nr() As String, ordner() As String, an() As String, betreff() As String, soll() As Long
    Dim n As Long, i As Long, k As Long, erledigt As String

    einTitel = ""
    If Not BhkDateiDa(pfad & "versand.txt") Then Exit Function
    If BhkDateiDa(pfad & "verworfen.txt") Then Exit Function
    n = BhkPaketLesen(pfad, titel, modus, antwortAn, mindest, nr, ordner, an, betreff, soll)
    If n = 0 Then Exit Function
    If mindest > BhkFassung() Then
        zuNeu = zuNeu + 1
        Exit Function
    End If
    erledigt = BhkErledigt(pfad)
    For i = 0 To n - 1
        If InStr(1, erledigt, "|" & nr(i) & "|", vbBinaryCompare) = 0 Then k = k + 1
    Next i
    einTitel = titel
    If modus = "ENTWURF" Then einTitel = einTitel & " (nur als Entwürfe)"
    BhkOffen = k
End Function

' Alle offenen E-Mails eines Pakets anlegen; Rueckgabe = Zahl der gelungenen
Private Function BhkPaketSenden(ByVal ol As Object, ByVal pfad As String, ByRef fehler As Long, ByRef grund As String, ByRef hinweise As Long) As Long
    Dim titel As String, modus As String, antwortAn As String, mindest As Long
    Dim nr() As String, ordner() As String, an() As String, betreff() As String, soll() As Long
    Dim n As Long, i As Long, gut As Long, sperre As Long
    Dim erledigt As String, meldung As String, ergebnis As String, zeile As String

    n = BhkPaketLesen(pfad, titel, modus, antwortAn, mindest, nr, ordner, an, betreff, soll)
    erledigt = BhkErledigt(pfad)
    For i = 0 To n - 1
        If InStr(1, erledigt, "|" & nr(i) & "|", vbBinaryCompare) = 0 Then
            meldung = BhkEineMail(ol, pfad & ordner(i) & "\", an(i), betreff(i), antwortAn, soll(i), (modus <> "ENTWURF"))
            If meldung = "" Or Left$(meldung, 3) = "OK:" Then
                ' gelungen, gegebenenfalls mit Hinweis ("OK:...")
                If meldung <> "" Then
                    meldung = Mid$(meldung, 4)
                    hinweise = hinweise + 1
                End If
                If modus = "ENTWURF" Then
                    ergebnis = "ENTWURF"
                Else
                    ergebnis = "OK"
                End If
                gut = gut + 1
                sperre = 0
            Else
                ergebnis = "FEHLER"
                fehler = fehler + 1
                If grund = "" Then grund = meldung
                If InStr(meldung, "Fehler 287") > 0 Then
                    sperre = sperre + 1
                Else
                    sperre = 0
                End If
            End If
            zeile = nr(i) & vbTab & ergebnis & vbTab & Format$(Now, "yyyy-mm-dd hh:nn:ss") & vbTab & BhkEinzeilig(meldung) & vbCrLf
            If Not BhkVermerken(pfad & "gesendet.txt", zeile) Then
                Err.Raise vbObjectError + 4, , "Das Protokoll gesendet.txt ließ sich nicht schreiben (" & pfad & "). " & _
                    "Die E-Mail an " & an(i) & " ist nicht vermerkt - bitte vor einem neuen Start unter ""Gesendete Elemente"" nachsehen, sonst geht sie doppelt hinaus."
            End If
            ' Drei Sperren in Folge: Outlook laesst es von hier nicht zu - nicht alle durchprobieren
            If sperre >= 3 Then
                Err.Raise vbObjectError + 6, , "Outlook lässt den Zugriff von hier nicht zu (" & grund & "). " & _
                    "Das Makro muss in Outlook selbst laufen - siehe ""Einrichtung"" in der Berichtsheftkontrolle."
            End If
            BhkPause 1
        End If
    Next i
    BhkPaketSenden = gut
End Function

' Ordner fuer Zwischendateien: die Anhaenge liegen im Paket unter kurzen Namen
' (a1.pdf ...) und bekommen hier fuer die E-Mail ihren richtigen Namen.
Private Function BhkZwischenOrdner() As String
    Dim p As String
    p = Environ$("TEMP")
    If p = "" Then p = Environ$("TMP")
    If p = "" Then Err.Raise vbObjectError + 5, , "Kein Ordner für Zwischendateien (TEMP) gefunden"
    If Right$(p, 1) <> "\" Then p = p & "\"
    p = p & "Berichtsheft-Versand\"
    If Not BhkIstOrdner(p) Then MkDir Left$(p, Len(p) - 1)
    BhkZwischenOrdner = p
End Function

Private Sub BhkLoeschen(ByVal pfad As String)
    On Error Resume Next
    Kill pfad
    Err.Clear
    On Error GoTo 0
End Sub

Private Function BhkNameGueltig(ByVal n As String) As Boolean
    BhkNameGueltig = (n <> "" And n <> "." And n <> ".." And InStr(n, "\") = 0 And InStr(n, "/") = 0 And InStr(n, ":") = 0)
End Function

' Antwortadresse setzen. Falsch = Outlook laesst es nicht zu (das Makro laeuft
' nicht in Outlook selbst; die E-Mail geht dann ohne Antwortadresse).
Private Function BhkAntwortSetzen(ByVal m As Object, ByVal adresse As String) As Boolean
    On Error Resume Next
    m.ReplyRecipients.Add adresse
    BhkAntwortSetzen = (Err.Number = 0)
    Err.Clear
    On Error GoTo 0
End Function

' Eine E-Mail: Text, Anhaenge laut anhang.txt, senden oder ablegen.
' Rueckgabe "" = gelungen, "OK:..." = gelungen mit Hinweis, sonst der Grund.
Private Function BhkEineMail(ByVal ol As Object, ByVal ordner As String, ByVal an As String, ByVal betreff As String, _
        ByVal antwortAn As String, ByVal soll As Long, ByVal senden As Boolean) As String
    Dim m As Object, inhalt As String, zeilen() As String, t() As String
    Dim quelle() As String, ziel() As String, k As Long, j As Long, zwischen As String
    Dim schritt As String, anmerkung As String

    Set m = Nothing
    schritt = "Paket lesen"
    On Error GoTo Schief
    If Trim$(an) = "" Then Err.Raise vbObjectError + 1, , "kein Empfänger"
    If Not BhkIstOrdner(ordner) Then Err.Raise vbObjectError + 2, , "Ordner fehlt: " & ordner

    ' anhang.txt: je Zeile  Datei im Paket <Tab> Name in der E-Mail
    ReDim quelle(0 To 0)
    ReDim ziel(0 To 0)
    If BhkDateiDa(ordner & "anhang.txt") Then
        inhalt = BhkLiesText(ordner & "anhang.txt")
        zeilen = Split(inhalt, vbCrLf)
        ReDim quelle(0 To UBound(zeilen) + 1)
        ReDim ziel(0 To UBound(zeilen) + 1)
        For j = 0 To UBound(zeilen)
            t = Split(zeilen(j), vbTab)
            If UBound(t) >= 1 Then
                If Not BhkNameGueltig(t(0)) Or Not BhkNameGueltig(t(1)) Then Err.Raise vbObjectError + 2, , "Ungültiger Dateiname in anhang.txt"
                quelle(k) = t(0)
                ziel(k) = t(1)
                k = k + 1
            End If
        Next j
    End If
    If soll >= 0 And k <> soll Then Err.Raise vbObjectError + 2, , "Paket unvollständig: " & CStr(k) & " statt " & CStr(soll) & " Anhänge in der Liste"
    For j = 0 To k - 1
        If Not BhkDateiDa(ordner & quelle(j)) Then Err.Raise vbObjectError + 2, , "Paket unvollständig: Anhang " & quelle(j) & " fehlt"
    Next j
    If k > 0 Then zwischen = BhkZwischenOrdner()

    schritt = "E-Mail anlegen"
    Set m = ol.CreateItem(0)
    schritt = "Empfänger"
    m.To = an
    m.Subject = betreff
    schritt = "Text"
    If BhkDateiDa(ordner & "mail.htm") Then
        m.HTMLBody = BhkLiesText(ordner & "mail.htm")
    Else
        m.Body = BhkLiesText(ordner & "mail.txt")
    End If
    schritt = "Anhang"
    For j = 0 To k - 1
        FileCopy ordner & quelle(j), zwischen & ziel(j)
        m.Attachments.Add zwischen & ziel(j)
        BhkLoeschen zwischen & ziel(j)
    Next j
    If antwortAn <> "" Then
        If Not BhkAntwortSetzen(m, antwortAn) Then anmerkung = "ohne Antwortadresse (Outlook lässt sie von hier nicht zu)"
    End If
    If senden Then
        schritt = "Senden"
        m.Send
    Else
        schritt = "Speichern"
        m.Save
    End If
    If anmerkung <> "" Then
        BhkEineMail = "OK:" & anmerkung
    Else
        BhkEineMail = ""
    End If
    Exit Function
Verwerfen:
    On Error Resume Next
    If Not m Is Nothing Then m.Close 1
    For j = 0 To k - 1
        If zwischen <> "" Then Kill zwischen & ziel(j)
    Next j
    Err.Clear
    On Error GoTo 0
    Exit Function
Schief:
    BhkEineMail = "Fehler " & CStr(Err.Number) & " (" & schritt & "): " & Err.Description
    If Err.Number = 287 Then BhkEineMail = BhkEineMail & " - Outlook lässt das von hier nicht zu (das Makro läuft nicht in Outlook selbst)"
    Resume Verwerfen
End Function
`,
};
