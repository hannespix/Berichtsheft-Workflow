// File validation helper
function _validateFile(file, opts = {}) {
  const maxSize = opts.maxSize || 50 * 1024 * 1024;
  if (file.size > maxSize) {
    App.toast(`Datei zu groß (${(file.size/1024/1024).toFixed(1)} MB, max ${(maxSize/1024/1024).toFixed(0)} MB)`, 'error');
    return false;
  }
  if (opts.extensions) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!opts.extensions.includes(ext)) {
      App.toast(`Dateityp .${ext} nicht unterstützt`, 'error');
      return false;
    }
  }
  return true;
}

const ImportHandler = {
  // ── Copy & Paste Import: Tab-separierte Daten aus Zwischenablage ──
  handlePaste(textareaId, mode) {
    const ta = document.getElementById(textareaId);
    if (!ta) return;
    const raw = ta.value.trim();
    if (!raw) return App.toast('Bitte zuerst Daten einfügen (Ctrl+V)', 'warning');

    // Parse: Zeilen splitten, dann Tab oder Semikolon als Trennzeichen erkennen
    const lines = raw.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return App.toast('Mindestens 2 Zeilen nötig (Kopfzeile + Daten)', 'error');

    // Trennzeichen erkennen: Tab > Semikolon > Komma
    const firstLine = lines[0];
    let sep = '\t';
    if (firstLine.split('\t').length < 2) {
      sep = firstLine.split(';').length >= firstLine.split(',').length ? ';' : ',';
    }

    const headers = lines[0].split(sep).map(h => h.trim().replace(/^["']|["']$/g, '').replace(/^\uFEFF/, ''));
    const data = [];
    for (let i = 1; i < lines.length; i++) {
      const vals = lines[i].split(sep).map(v => v.trim().replace(/^["']|["']$/g, ''));
      if (vals.every(v => !v)) continue; // Leere Zeile
      const row = {};
      headers.forEach((h, j) => { row[h] = vals[j] || ''; });
      data.push(row);
    }

    if (!data.length) return App.toast('Keine Daten erkannt', 'error');
    App.toast(`${data.length} Zeilen aus Zwischenablage erkannt (${headers.length} Spalten)`, 'success');

    if (mode === 'lfk') {
      this.showLFKMapping(data, headers);
    } else {
      this.showMapping(data, headers, 'Zwischenablage');
    }
  },

  handleFile(file) {
    if (!file) return;
    if (!_validateFile(file, { extensions: ['csv','txt','xlsx','xls'], maxSize: 50*1024*1024 })) return;
    const ext = file.name.split('.').pop().toLowerCase();

    if (ext === 'xlsx' || ext === 'xls') {
      // ── XLSX/XLS via SheetJS ──
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'array', cellDates: true });
          const sheetName = wb.SheetNames[0];
          const sheet = wb.Sheets[sheetName];
          const data = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
          if (!data.length) return App.toast('Excel-Datei ist leer', 'error');
          // Get field names from first row keys
          const fields = Object.keys(data[0]).map(f => f.replace(/^\uFEFF/, ''));
          App.toast(`${data.length} Zeilen aus "${file.name}" (Blatt: ${sheetName})`, 'success');
          this.showMapping(data, fields, file.name);
        } catch (err) {
          console.warn('Excel:', err); App.toast('Excel-Datei konnte nicht gelesen werden', 'error');
          console.error(err);
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      // ── CSV/TXT via PapaParse ──
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        dynamicTyping: false,
        delimitersToGuess: [';', ',', '\t', '|'],
        complete: (results) => {
          if (!results.data.length) return App.toast('CSV ist leer', 'error');
          if (results.meta.fields?.length) {
            results.meta.fields[0] = results.meta.fields[0].replace(/^\uFEFF/, '');
          }
          App.toast(`${results.data.length} Zeilen erkannt (Trennzeichen: "${results.meta.delimiter}")`, 'success');
          this.showMapping(results.data, results.meta.fields, file.name);
        },
        error: (err) => { console.warn('CSV:', err); App.toast('CSV-Datei konnte nicht gelesen werden', 'error'); }
      });
    }
  },

  showMapping(data, fields, quelle) {
    this._importQuelle = quelle || '';
    // Field mapping: internal key → [Label, [IBYKUS column patterns]]
    const fieldDefs = {
      nachname:          ['Nachname *',         ['name','nachname','familienname']],
      vorname:           ['Vorname *',           ['vorname','vname']],
      ausbildungsstaette:['Betrieb (Name) *',    ['betriebsname','betrieb','firma']],
      zusatzbezeichnung: ['Betrieb (Firma)',      ['zusatzbezeichnung','zusatz','firmenname']],
      beruf_code:        ['Beruf (Code) *',      ['beruf','berufscode','fachrichtung']],
      ausbildungsbeginn: ['Ausbildungsbeginn',   ['av-beginn','avbeginn','ausbildungsbeginn','beginn','vertragsbeginn']],
      ausbildungsende:   ['Ausbildungsende',     ['av-ende','avende','ausbildungsende','ende']],
      telefon:           ['Telefon',             ['telefon','tel','phone','mobiltelefon','mobil','handy']],
      email:             ['E-Mail',              ['email','e-mail','mail','emailadresse']],
      ibykus_id:         ['BAV-Ident (ID)',      ['bav-ident','bavident','ibykus','ibykus-id','identnr','bav_ident']],
      pruefungstermin:   ['Abschlussprüfung *',  ['abschlussprüfung','abschlusspruefung','prüfungstermin','pruefung','ap-termin','abschluss']],
      berufsschule:      ['Klassebeschreibung (=Schule) *', ['klassebeschreibung','schulklasse','berufsschule','schule','schulname']],
      betrieb_ort:       ['Betrieb-Ort',         ['betrieb-ort','betriebsort']],
      betrieb_strasse:   ['Betrieb-Straße',      ['betrieb-straße','betrieb-strasse','betriebsstrasse']],
      betrieb_plz:       ['Betrieb-PLZ',         ['betrieb-plz','betriebsplz']],
      betrieb_tel:       ['Betrieb-Tel.',        ['betrieb-tel.','betrieb-tel','betriebstel','telefon betrieb']],
      betrieb_fax:       ['Betrieb-Fax',         ['betrieb-fax','betriebsfax']],
      betrieb_email:     ['Betrieb-E-Mail',      ['betrieb-e-mail','betrieb-email','betriebsemail']],
      betriebsnummer:    ['Betriebsnummer',      ['betriebsnummer','betriebsnr','betriebs-nr']],
      betrieb_vorname:   ['Betriebsvorname (AP)',['betriebsvorname','betriebvorname']],
      zustaendiges_amt:  ['Zuständiges Amt',     ['zuständiges amt','zustaendiges amt','zuständiges_amt','amt','zustaendig']],
      geschlecht:        ['Geschlecht',          ['geschlecht','sex','gender','m/w','m/w/d']],
      schulabschluss:    ['Schulabschluss',      ['schulabschluss','schulabschluß','school']],
      pruefungserfolg:   ['Prüfungserfolg',      ['prüfungserfolg','pruefungserfolg']],
      pruefungserfolg_wdh1: ['Prüfungserfolg WDH1', ['prüfungserfolg wdh1','pruefungserfolg_wdh1','wdh1']],
      pruefungserfolg_wdh2: ['Prüfungserfolg WDH2', ['prüfungserfolg wdh2','pruefungserfolg_wdh2','wdh2']],
      bav_status:         ['BAV-Status',           ['bav-status','bavstatus','bav_status','vertragsstatus']],
      zwischenpruefung:   ['Zwischenprüfung',      ['zwischenprüfung','zwischenpruefung','zwischenpr']],
    };
    const fieldKeys = Object.keys(fieldDefs);

    // Jede CSV-Spalte darf nur EINEM Feld zugeordnet werden. Ohne diese Sperre
    // beanspruchte z.B. eine Spalte "Nr" gleichzeitig Betriebsnummer und
    // BAV-Ident – jeder Azubi bekam dann einen eigenen Betrieb.
    const vergeben = new Set();
    function bestMatch(fieldKey, columns) {
      const patterns = fieldDefs[fieldKey]?.[1] || [];
      const frei = columns.filter(c => !vergeben.has(c));
      // Runde 1: exakter Treffer
      for (const col of frei) { const cl = col.toLowerCase().trim(); if (patterns.includes(cl)) { vergeben.add(col); return col; } }
      // Runde 2: Spaltenname enthält das Muster (Mindestlänge 4, damit kurze
      // Kürzel wie "nr" nicht wahllos greifen). Die Rückrichtung
      // (Muster enthält Spaltenname) entfällt – sie erzeugte Fehlzuordnungen
      // wie Azubi-Nachname -> Ausbildungsstätte.
      for (const col of frei) {
        const cl = col.toLowerCase().trim();
        for (const p of patterns) { if (p.length >= 4 && cl.includes(p)) { vergeben.add(col); return col; } }
      }
      return '';
    }

    // Zuordnung einmal vorab berechnen (bestMatch ist durch die Sperre
    // zustandsbehaftet und darf pro Feld nur einmal laufen)
    const autoMap = {};
    fieldKeys.forEach(f => { autoMap[f] = bestMatch(f, fields); });
    const matchCount = fieldKeys.filter(f => autoMap[f]).length;

    // ── Datumsformat über ALLE Datumsspalten erkennen ──
    // Der echte IBYKUS-Export kommt teils durch Excel gedreht ("9/1/07",
    // US-Reihenfolge, zweistelliges Jahr). Ein einzelner Wert ist mehrdeutig,
    // die ganze Spalte fast nie: irgendwo steht ein Tag > 12.
    const datumsSpalten = ['ausbildungsbeginn', 'ausbildungsende', 'geburtsdatum', 'pruefungstermin']
      .map(f => autoMap[f]).filter(Boolean);
    const datumsWerte = [];
    data.forEach(row => datumsSpalten.forEach(c => { if (row[c]) datumsWerte.push(row[c]); }));
    const erkannteFolge = this._datumsfolgeErkennen(datumsWerte);
    this._datumsFormat = erkannteFolge || 'TMJ';
    const datumsBeispiele = [...new Set(datumsWerte.map(w => String(w).trim()).filter(Boolean))].slice(0, 4);
    const folgeText = erkannteFolge === 'MTJ' ? 'Monat/Tag/Jahr (US/Excel)'
      : erkannteFolge === 'TMJ' ? 'Tag.Monat.Jahr (deutsch)' : null;

    const preview = document.getElementById('importPreview');
    preview.innerHTML = `
      <div style="margin-top:16px">
        <h4 style="font-family:var(--font-display);margin-bottom:4px">${data.length} Datensätze erkannt – Spalten zuordnen:</h4>
        <p style="font-size:12px;margin-bottom:12px;color:${matchCount >= 8 ? 'var(--clr-green)' : 'var(--clr-amber)'}">
          <strong>${matchCount} von ${fieldKeys.length}</strong> Spalten automatisch erkannt
          ${matchCount >= fieldKeys.length ? ' – alle Felder zugeordnet ✓' : ' – bitte restliche prüfen'}
        </p>
        ${datumsWerte.length ? `<div class="card" style="margin-bottom:12px;padding:10px 14px;${folgeText ? '' : 'background:var(--clr-amber-light);border-color:#ffc107'}">
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
            <strong style="font-size:13px">Datumsformat:</strong>
            <select class="form-control" id="map_datumsformat" style="width:auto;font-size:12px;padding:4px 8px" onchange="ImportHandler._datumsFormat=this.value">
              <option value="TMJ" ${this._datumsFormat === 'TMJ' ? 'selected' : ''}>Tag.Monat.Jahr (deutsch, z.B. 01.09.2024)</option>
              <option value="MTJ" ${this._datumsFormat === 'MTJ' ? 'selected' : ''}>Monat/Tag/Jahr (US/Excel, z.B. 9/1/07)</option>
            </select>
            <span style="font-size:12px;color:var(--clr-text-light)">Beispiele aus der Datei: ${datumsBeispiele.map(b => `<code>${esc(b)}</code>`).join(' · ')}</span>
          </div>
          <div style="font-size:12px;margin-top:6px;color:${folgeText ? 'var(--clr-green)' : 'var(--clr-amber)'}">
            ${folgeText
              ? `✓ Automatisch erkannt: ${folgeText} – bei Bedarf oben ändern.`
              : `⚠︎ Reihenfolge nicht eindeutig erkennbar (kein Tageswert über 12 gefunden). Bitte anhand der Beispiele prüfen! Falsche Wahl vertauscht Tag und Monat.`}
          </div>
        </div>` : ''}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">
          ${fieldKeys.map(f => {
            const matched = autoMap[f];
            const label = fieldDefs[f][0];
            return `<div class="form-group" style="margin:0">
              <label>${label} ${matched ? '✓' : ''}</label>
              <select class="form-control" id="map_${f}" ${matched ? 'style="border-color:var(--clr-green);background:var(--clr-green-light)"' : ''}>
                <option value="">– nicht zuordnen –</option>
                ${fields.map(col => `<option value="${esc(col)}" ${col === matched ? 'selected' : ''}>${esc(col)}</option>`).join('')}
              </select>
            </div>`;
          }).join('')}
        </div>
        <div class="card" style="margin-bottom:12px;padding:12px 16px;background:var(--clr-leaf-light);border-color:var(--clr-sage-light)">
          <strong style="font-size:13px;color:var(--clr-forest-dark)">⚙︎ Vollautomatische Zuordnung:</strong>
          <ul style="font-size:12px;color:var(--clr-text);margin:6px 0 0 16px;line-height:1.8">
            <li><strong>Beruf-Code</strong> (31–37 Gärtner, 171–177 Fachwerker) → Fachrichtung</li>
            <li><strong>Abschlussprüfung</strong> ("S2028", "W2027") → Abschlussjahrgang</li>
            <li><strong>Klassebeschreibung</strong> → Berufsschule automatisch anlegen</li>
            <li><strong>AV-beginn</strong> → Lehrjahr berechnen (1/2/3)</li>
            <li><strong>Klasse</strong> = Schule + Jahrgang + Fachrichtung + Lehrjahr → automatisch erstellt</li>
            <li><strong>Betriebsname + Zusatzbezeichnung</strong> → kombiniert als Ausbildungsstätte</li>
          </ul>
        </div>
        <div style="overflow:auto;max-height:200px;border:1px solid var(--clr-sand);border-radius:var(--radius);margin-bottom:8px">
          <table class="data-table"><thead><tr><th style="font-size:12px;color:var(--clr-text-light)">Roh-Daten (erste ${Math.min(5,data.length)} Zeilen)</th>${fields.slice(0,12).map(f => `<th style="font-size:12px">${esc(f)}</th>`).join('')}</tr></thead><tbody>
            ${data.slice(0,5).map((row,i) => `<tr><td style="font-size:12px;color:var(--clr-text-light)">${i+1}</td>${fields.slice(0,12).map(f => `<td style="font-size:12px">${esc((row[f]||'').substring(0,25))}</td>`).join('')}</tr>`).join('')}
          </tbody></table>
          ${data.length > 5 ? `<p style="padding:4px 8px;font-size:12px;color:var(--clr-text-light)">… und ${data.length - 5} weitere Zeilen</p>` : ''}
        </div>
        <details style="margin-bottom:12px" onmouseover="if(!this._loaded){this._loaded=true;ImportHandler._renderMappedPreview()}">
          <summary style="cursor:pointer;font-size:12px;color:var(--clr-forest);font-weight:600;padding:4px 0">Vorschau: So werden die Daten interpretiert (erste 3)</summary>
          <div id="mappedPreview" style="padding:8px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;margin-top:4px;max-height:200px;overflow-y:auto">
            <em style="color:var(--clr-text-light)">Aufklappen um Vorschau zu laden…</em>
          </div>
        </details>
        <button class="btn btn-primary" onclick="ImportHandler.doImportVorschau(window._importData)" title="Zeigt erst, was neu, geändert oder fehlend ist – geschrieben wird erst nach Bestätigung">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          ${data.length} Zeilen prüfen &amp; importieren (Vorschau)
        </button>
        <button class="btn btn-secondary" onclick="document.getElementById('importPreview').innerHTML=''">Abbrechen</button>
      </div>`;
    window._importData = data;
  },

  _renderMappedPreview() {
    try {
      const gm = f => document.getElementById('map_'+f)?.value||'';
      const data = window._importData;
      if (!data) return;
      let h = '<table class="data-table"><thead><tr><th>Name</th><th>Betrieb</th><th>Beruf-Code</th><th>Schule</th><th>AV-Beginn</th><th>AV-Ende</th><th>BAV-Status</th></tr></thead><tbody>';
      data.slice(0,3).forEach(r => {
        const bavRaw = (r[gm('bav_status')]||'').trim().toUpperCase();
        const bavColor = bavRaw === 'ENDE' ? 'var(--clr-red)' : 'var(--clr-green)';
        const z = (k) => esc(r[gm(k)] || '–');
        h += '<tr><td><strong>'+esc(r[gm('nachname')]||'?')+'</strong>, '+esc(r[gm('vorname')]||'?')+'</td>';
        h += '<td>'+z('ausbildungsstaette')+'</td>';
        h += '<td>'+z('beruf_code')+'</td>';
        h += '<td>'+z('berufsschule')+'</td>';
        h += '<td>'+z('ausbildungsbeginn')+'</td>';
        h += '<td>'+z('ausbildungsende')+'</td>';
        h += '<td style="color:'+bavColor+';font-weight:600">'+esc(bavRaw||'–')+'</td></tr>';
      });
      h += '</tbody></table>';
      document.getElementById('mappedPreview').innerHTML = h;
    } catch(e) { console.warn('Preview:', e); }
  },

  // ── Import-Historie: Anzeige ──
  historieHtml(limit = 12) {
    let rows = [];
    try { rows = App.query('SELECT * FROM import_historie ORDER BY zeitpunkt DESC, id DESC LIMIT ?', [limit]); } catch(e) {}
    if (!rows.length) return '';
    const typLabel = { azubis: 'Azubis', lfk: 'LFK', ausbilder: 'Ausbilder' };
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-header">Import-Historie</div>
      <div style="overflow-x:auto"><table class="data-table" style="font-size:12px"><thead><tr>
        <th>Zeitpunkt</th><th>Typ</th><th>Datei</th><th>Bearbeiter</th><th style="text-align:right">Zeilen</th><th style="text-align:right">Neu</th><th style="text-align:right">Aktualisiert</th><th style="text-align:right">Übersprungen</th><th style="text-align:right">Probleme</th><th></th>
      </tr></thead><tbody>
        ${rows.map(h => {
          const probleme = (h.fehler || 0) + (h.datums_fehler || 0);
          return `<tr>
            <td style="white-space:nowrap">${esc((h.zeitpunkt || '').substring(0, 16))}</td>
            <td>${esc(typLabel[h.typ] || h.typ)}</td>
            <td title="${esc(h.datei)}">${esc((h.datei || '–').substring(0, 28))}</td>
            <td>${esc(h.bearbeiter || '–')}</td>
            <td style="text-align:right">${h.zeilen}</td>
            <td style="text-align:right"><strong>${h.neu}</strong></td>
            <td style="text-align:right">${h.aktualisiert}</td>
            <td style="text-align:right">${h.uebersprungen}</td>
            <td style="text-align:right">${probleme ? `<span class="badge-status ${h.fehler ? 'badge-overdue' : 'badge-open'}">${probleme}</span>` : '<span style="color:var(--clr-green)">0</span>'}</td>
            <td>${probleme ? `<button class="btn btn-sm btn-secondary" style="font-size:12px;padding:2px 8px" onclick="ImportHandler.zeigeImportDetails(${h.id})">Details</button>` : ''}</td>
          </tr>`;
        }).join('')}
      </tbody></table></div>
    </div>`;
  },
  zeigeImportDetails(id) {
    const h = App.query('SELECT * FROM import_historie WHERE id=?', [id])[0];
    if (!h) return;
    let details = [];
    try { details = JSON.parse(h.details_json || '[]'); } catch(e) {}
    const datum = details.filter(d => d.art === 'datum');
    const fehler = details.filter(d => d.art !== 'datum');
    App.openModal(`Import vom ${esc((h.zeitpunkt || '').substring(0, 16))}`, `
      <div style="font-size:13px;line-height:1.9">
        <div><strong>${esc(h.datei || 'Unbekannte Quelle')}</strong> · ${esc(h.bearbeiter || '–')} · Format: ${h.datumsformat === 'MTJ' ? 'Monat/Tag/Jahr (US)' : 'Tag.Monat.Jahr'}</div>
        <div>${h.zeilen} Zeilen · ${h.neu} neu · ${h.aktualisiert} aktualisiert · ${h.uebersprungen} übersprungen</div>
      </div>
      ${datum.length ? `<div style="margin-top:10px;padding:8px 12px;background:var(--clr-amber-light);border-radius:var(--radius);font-size:12px">
        <strong>Unlesbare Datumswerte (${h.datums_fehler}):</strong>
        <div style="max-height:160px;overflow-y:auto;margin-top:4px">${datum.map(e => `<div>Zeile ${e.zeile}: ${esc(e.name || '')} – ${esc(e.fehler)}</div>`).join('')}</div>
        ${h.datums_fehler > datum.length ? `<div style="color:var(--clr-text-light)">…${h.datums_fehler - datum.length} weitere nicht protokolliert</div>` : ''}
      </div>` : ''}
      ${fehler.length ? `<div style="margin-top:10px;padding:8px 12px;background:var(--clr-red-light);border-radius:var(--radius);font-size:12px">
        <strong>Übersprungene Zeilen (${h.fehler}):</strong>
        <div style="max-height:160px;overflow-y:auto;margin-top:4px">${fehler.map(e => `<div>${e.zeile ? 'Zeile ' + e.zeile + ': ' : ''}${esc(e.name || '')} – <span style="color:var(--clr-red)">${esc(e.fehler)}</span></div>`).join('')}</div>
        ${h.fehler > fehler.length ? `<div style="color:var(--clr-text-light)">…${h.fehler - fehler.length} weitere nicht protokolliert</div>` : ''}
      </div>` : ''}
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
        ${details.length ? `<button class="btn btn-primary" onclick="ImportHandler.exportImportFehler(${h.id})">Fehlerliste als Excel</button>` : ''}`);
  },
  exportImportFehler(id) {
    if (typeof XLSX === 'undefined') return App.toast('Excel-Bibliothek nicht geladen', 'error');
    const h = App.query('SELECT * FROM import_historie WHERE id=?', [id])[0];
    if (!h) return;
    let details = [];
    try { details = JSON.parse(h.details_json || '[]'); } catch(e) {}
    if (!details.length) return App.toast('Keine Details protokolliert', 'info');
    const ws = XLSX.utils.json_to_sheet(details.map(d => ({
      Zeile: d.zeile || '', Name: d.name || '', Art: d.art === 'datum' ? 'Datum unlesbar' : 'Übersprungen', Problem: d.fehler || '',
    })));
    ws['!cols'] = [{ wch: 7 }, { wch: 28 }, { wch: 15 }, { wch: 60 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Importfehler');
    XLSX.writeFile(wb, `Importfehler_${(h.zeitpunkt || '').substring(0, 10)}.xlsx`);
  },

  // ── Import-Historie: jeder Lauf wird dauerhaft protokolliert ──
  _logImportHistorie(eintrag) {
    try {
      const details = JSON.stringify((eintrag.details || []).slice(0, 200));
      App.run(`INSERT INTO import_historie (zeitpunkt, typ, datei, bearbeiter, zeilen, neu, aktualisiert, uebersprungen, fehler, datums_fehler, datumsformat, details_json)
               VALUES (datetime('now','localtime'),?,?,?,?,?,?,?,?,?,?,?)`,
        [eintrag.typ || 'azubis', eintrag.datei || this._importQuelle || '',
         (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.activePruefer) || '',
         eintrag.zeilen || 0, eintrag.neu || 0, eintrag.aktualisiert || 0,
         eintrag.uebersprungen || 0, eintrag.fehler || 0, eintrag.datumsFehler || 0,
         eintrag.datumsformat || this._datumsFormat || '', details]);
      // Bestand begrenzen (die letzten 100 Läufe reichen). DETERMINISTISCH über
      // eine feste Zeitschwelle: ein "NOT IN (… LIMIT 100)" würde beim Replay
      // gegen den Bestand des EMPFÄNGERS ausgewertet und löschte dort andere
      // Zeilen – die Historie liefe zwischen den Clients auseinander.
      const schwelle = App.scalar(`SELECT zeitpunkt FROM import_historie ORDER BY zeitpunkt DESC, id DESC LIMIT 1 OFFSET 100`);
      if (schwelle) App.run(`DELETE FROM import_historie WHERE zeitpunkt < ?`, [schwelle]);
    } catch(e) { console.warn('Import-Historie:', e.message); }
  },

  // ── Datumsparser für alle real vorkommenden Export-Formate ──
  //   TT.MM.JJJJ · JJJJ-MM-TT · T/M/JJ(JJ) · T.M.JJ · M/T/JJ (Excel-US)
  // Bei Schrägstrich/zweistelligem Jahr ist die Reihenfolge mehrdeutig
  // ("9/1/07") – sie kommt aus der Spaltenanalyse bzw. der Auswahl im Dialog.
  _datumsFormat: 'TMJ',
  _jahr4(j) { return j >= 100 ? j : (j <= 49 ? 2000 + j : 1900 + j); },
  _parseD(t, fmtOverride) {
    if (!t) return null;
    const fmt = fmtOverride || this._datumsFormat || 'TMJ';
    const bau = (j, mo, tg) => {
      const d = new Date(j, mo - 1, tg);
      if (d.getFullYear() !== j || d.getMonth() !== mo - 1 || d.getDate() !== tg) return null;
      return d;
    };
    const str = String(t).trim();
    let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return bau(+m[1], +m[2], +m[3]);
    m = str.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2}|\d{4})$/);
    if (!m) return null;
    const a = +m[1], b = +m[2];
    const jahr = this._jahr4(+m[3]);
    if (a > 12 && b <= 12) return bau(jahr, b, a);       // a muss der Tag sein
    if (b > 12 && a <= 12) return bau(jahr, a, b);       // b muss der Tag sein
    return fmt === 'MTJ' ? bau(jahr, a, b) : bau(jahr, b, a);
  },
  // Reihenfolge aus einer ganzen Spalte ableiten: Werte mit einer Zahl > 12
  // verraten die Position des Tages. Rückgabe: 'TMJ' | 'MTJ' | null (unklar).
  _datumsfolgeErkennen(werte) {
    let tagVorn = 0, tagHinten = 0;
    for (const w of werte) {
      const m = String(w || '').trim().match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2}|\d{4})$/);
      if (!m) continue;
      const a = +m[1], b = +m[2];
      if (a > 12 && b <= 12) tagVorn++;
      else if (b > 12 && a <= 12) tagHinten++;
    }
    if (tagVorn && !tagHinten) return 'TMJ';
    if (tagHinten && !tagVorn) return 'MTJ';
    if (tagVorn > tagHinten * 10) return 'TMJ';
    if (tagHinten > tagVorn * 10) return 'MTJ';
    return null;
  },

  // Vorschau: derselbe Import auf einem SAVEPOINT, danach zurückgerollt –
  // zeigt Neu / Geändert (mit Feldern) / Fehlend / Konflikte, bevor etwas
  // geschrieben wird. „Jetzt importieren" führt dann den echten Lauf aus.
  doImportVorschau(data) { return this.doImport(data, { vorschau: true }); },
  // IBYKUS liefert 1/2; der Klartext („bestanden“, „nicht_bestanden“) gilt ebenso
  _pruefungserfolg(roh) {
    const w = String(roh || '').trim().toLowerCase().replace(/[\s_-]+/g, '_');
    return w === '1' || w === 'bestanden' ? 'bestanden' : w === '2' || w === 'nicht_bestanden' ? 'nicht_bestanden' : '';
  },
  _feldLabel: { nachname: 'Nachname', vorname: 'Vorname', ibykus_id: 'BAV-Ident', ausbildungsende: 'AV-Ende', ausbildungsbeginn: 'AV-Beginn', ausbildungsstaette: 'Betrieb', telefon: 'Telefon', email: 'E-Mail', betrieb_id: 'Betrieb (Stammdaten)', klasse_id: 'Klasse', jahrgang_id: 'Jahrgang', fachrichtung_id: 'Fachrichtung', zustaendiges_amt: 'Amt', geschlecht: 'Geschlecht', schulabschluss: 'Schulabschluss', pruefungserfolg: 'Prüfungserfolg', pruefungserfolg_wdh1: 'Prüfungserfolg Wdh. 1', pruefungserfolg_wdh2: 'Prüfungserfolg Wdh. 2', bav_status: 'BAV-Status', zwischenpruefung: 'ZP', aktiv: 'aktiv', status: 'Status', ap_bestanden: 'AP bestanden', inaktiv_datum: 'inaktiv seit', inaktiv_grund: 'Grund' },
  // Import-Wächter: neue Schulen/Betriebe/Jahrgänge der Vorschau gegen vorhandene prüfen
  _stammdatenWaechter(stats) {
    const out = [];
    const pruefen = (art, namen) => (namen ? [...namen] : []).forEach(name => {
      const kandidaten = App.aehnlicheStammdaten(art, name);
      if (kandidaten.length) out.push({ art, name, kandidaten });
    });
    pruefen('schule', stats.schulen); pruefen('jahrgang', stats.jahrgaenge); pruefen('betrieb', stats.betriebe);
    return out;
  },
  _zuordnungAusVorschau() {
    const z = {};
    document.querySelectorAll('.imp-zuord').forEach(sel => {
      const id = parseInt(sel.value);
      if (id > 0) { const art = sel.dataset.art; (z[art] = z[art] || {})[sel.dataset.name] = id; }
    });
    return z;
  },
  _zeigeVorschau(v) {
    const lbl = f => this._feldLabel[f] || f;
    const wert = (f, x) => {
      if (x === null || x === undefined || x === '') return '–';
      if (f === 'klasse_id') return App.scalar('SELECT klassenbezeichnung FROM klassen WHERE id=?', [x]) || `#${x}`;
      if (f === 'jahrgang_id') return App.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [x]) || `#${x}`;
      if (f === 'fachrichtung_id') return App.scalar('SELECT bezeichnung FROM fachrichtungen WHERE id=?', [x]) || `#${x}`;
      if (f === 'betrieb_id') return App.scalar('SELECT name FROM betriebe WHERE id=?', [x]) || `#${x}`;
      return String(x);
    };
    const unveraendert = Math.max(0, v.skipped - (v.stats.updated || 0) - v.errorRows.length);
    const block = (titel, farbe, inhalt) => `<div style="margin-top:10px;padding:8px 12px;border-left:4px solid ${farbe};background:var(--clr-warm);border-radius:var(--radius);font-size:12px"><strong>${titel}</strong>${inhalt}</div>`;
    const liste = (arr, f, max = 40) => `<div style="max-height:160px;overflow-y:auto;margin-top:4px">${arr.slice(0, max).map(f).join('')}${arr.length > max ? `<div style="color:var(--clr-text-light)">… und ${arr.length - max} weitere</div>` : ''}</div>`;
    App.openModal('Import-Vorschau – noch nichts geschrieben', `
      <div style="font-size:13px;line-height:1.7">
        <div>✚ <strong>${v.diff.neu.length}</strong> neu · ✎ <strong>${v.diff.geaendert.length}</strong> geändert · <strong>${unveraendert}</strong> unverändert
          ${v.fehlende.length ? ` · ⚠︎ <strong>${v.fehlende.length}</strong> fehlen im Export` : ''}${v.stats.neuvertraege?.length ? ` · ⚠︎ <strong>${v.stats.neuvertraege.length}</strong> Neuverträge` : ''}${v.errorRows.length ? ` · <span style="color:var(--clr-red)">${v.errorRows.length} fehlerhafte Zeilen</span>` : ''}</div>
        ${v.stats.schulen.size || v.stats.jahrgaenge.size || v.stats.klassen.size ? `<div style="font-size:12px;color:var(--clr-text-light)">Würde anlegen: ${v.stats.schulen.size} Schule(n)${v.stats.schulen.size ? ' (' + [...v.stats.schulen].join(', ') + ')' : ''}, ${v.stats.jahrgaenge.size} Jahrgang/Jahrgänge${v.stats.jahrgaenge.size ? ' (' + [...v.stats.jahrgaenge].join(', ') + ')' : ''}, ${v.stats.klassen.size} Klasse(n)</div>` : ''}
        ${v.datumsFehler.length ? `<div style="color:var(--clr-amber)">⚠︎ ${v.datumsFehler.length} Zeilen mit unlesbarem Datum – Datumsformat im Dialog prüfen</div>` : ''}
      </div>
      ${v.diff.neu.length ? block(`✚ Neu (${v.diff.neu.length})`, 'var(--clr-green)', liste(v.diff.neu, n => `<div>• ${esc(n.name)} <span style="color:var(--clr-text-light)">${esc(n.ident || '')}${n.jahrgang ? ' · ' + esc(n.jahrgang) : ''}${n.schule ? ' · ' + esc(n.schule) : ''}${n.betrieb ? ' · ' + esc(n.betrieb) : ''}</span></div>`)) : ''}
      ${v.diff.geaendert.length ? block(`✎ Geändert (${v.diff.geaendert.length})`, 'var(--clr-blue)', liste(v.diff.geaendert, g => `<div>• <strong>${esc(g.name)}</strong>: ${g.felder.map(x => `${esc(lbl(x.f))} ${esc(wert(x.f, x.alt))} → ${esc(wert(x.f, x.neu))}`).join('; ')}</div>`)) : ''}
      ${v.fehlende.length ? block(`⚠︎ Nicht im Export (${v.fehlende.length})`, 'var(--clr-amber)', `<div style="font-size:12px">Aktive Azubis mit BAV-Ident (gleiche Fachrichtungen/Ämter), die in der Datei nicht vorkommen – in IBYKUS beendet oder aus dem Export-Filter gefallen.</div>` + liste(v.fehlende, k => `<div>• ${esc(k.nachname)}, ${esc(k.vorname)} <span style="color:var(--clr-text-light)">(${esc(k.ibykus_id)}${k.ausbildungsende ? ', Ende ' + formatDate(k.ausbildungsende) : ''})</span></div>`) + `<div style="margin-top:6px"><button class="btn btn-sm btn-secondary" onclick="ImportHandler.ausbildungBeenden(ImportHandler._pendingFehlende, { nachher: () => ImportHandler._zeigeVorschau(ImportHandler._vorschau) })">Ausbildung beenden (Auswahl)…</button></div>`) : ''}
      ${v.stats.neuvertraege?.length ? block(`⚠︎ Namenstreffer mit anderer BAV-Ident (${v.stats.neuvertraege.length})`, 'var(--clr-amber)', `<div style="font-size:12px">Betriebswechsel = Neuvertrag mit neuer Ident. Der alte Vertrag bleibt bestehen – hier bei Bedarf beenden.</div>` + liste(v.stats.neuvertraege, k => `<div>• ${esc(k.name)}: neu ${esc(k.ident)}, bisher ${esc(k.alt || '–')} <button class="btn btn-sm btn-secondary" style="padding:0 6px;font-size:12px" onclick="ImportHandler.ausbildungBeenden([${k.altId}], { nachher: () => ImportHandler._zeigeVorschau(ImportHandler._vorschau) })">alten Vertrag beenden…</button></div>`)) : ''}
      ${v.stats.phasenKonflikte?.length ? block(`⚠︎ Phasen-Konflikte (${v.stats.phasenKonflikte.length})`, 'var(--clr-amber)', liste(v.stats.phasenKonflikte, k => `<div>• ${esc(k.name)}: ${k.changes.map(([f, n, o]) => `${esc(lbl(f))} ${esc(o || '–')} → ${esc(n)}`).join(', ')} – Datumsfelder werden nicht überschrieben</div>`)) : ''}
      ${(() => { const w = ImportHandler._stammdatenWaechter(v.stats); return w.length ? block(`⚠︎ Neue Stammdaten ähneln vorhandenen (${w.length})`, 'var(--clr-amber)', `<div style="font-size:12px">Namensänderung in IBYKUS? Zuordnen statt neu anlegen – die alte Schreibweise wird als Alias gemerkt und künftig automatisch erkannt.</div>` + liste(w, x => `<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">• Neu: <strong>${esc(x.name)}</strong> <span style="color:var(--clr-text-light)">(${esc(App.ALIAS_ARTEN[x.art].label)})</span> → <select class="form-control imp-zuord" data-art="${x.art}" data-name="${esc(x.name)}" style="width:auto;font-size:12px;padding:2px 4px"><option value="">neu anlegen</option>${x.kandidaten.map((k, i) => `<option value="${k.id}" ${i === 0 && k.grund.startsWith('gleicher') ? 'selected' : ''}>${esc(k.name)} – ${esc(k.grund)}</option>`).join('')}</select></div>`)) : ''; })()}
      ${v.errorRows.length ? block(`⚠︎ Fehlerhafte Zeilen (${v.errorRows.length})`, 'var(--clr-red)', liste(v.errorRows, e => `<div>Zeile ${e.zeile}: ${esc(e.name)} – ${esc(e.fehler)}</div>`, 20)) : ''}
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-primary" onclick="const z=ImportHandler._zuordnungAusVorschau();App.closeModal();ImportHandler.doImport(ImportHandler._vorschau.data, { zuordnung: z })">✓ Jetzt importieren (${v.diff.neu.length} neu, ${v.diff.geaendert.length} geändert)</button>`);
  },

  async doImport(data, opts = {}) {
    if (!data || !data.length) return App.toast('Keine Daten zum Importieren', 'warning');
    const vorschau = !!(opts && opts.vorschau);
    const diff = { neu: [], geaendert: [] };

    // Validierung: Pflichtfelder müssen zugeordnet sein
    const getMap = f => document.getElementById('map_' + f)?.value || '';
    const nachCol = getMap('nachname');
    const vorCol = getMap('vorname');
    if (!nachCol || !vorCol) {
      return App.toast('Pflichtfelder "Nachname" und "Vorname" müssen zugeordnet sein!', 'error');
    }
    const firstRow = data[0];
    if (firstRow && (firstRow[nachCol] === undefined || firstRow[vorCol] === undefined)) {
      return App.toast(`Spalte "${nachCol}" oder "${vorCol}" existiert nicht in den Daten. Bitte Zuordnung prüfen.`, 'error');
    }

    // Zweit-Registerkarte kann den Snapshot nie schreiben – der Import bliebe
    // dauerhaft „nicht gespeichert“ und ginge beim Schließen verloren.
    if (!vorschau && App._tabIsPrimary === false) return App.toast('Diese Registerkarte ist eine Zweit-Registerkarte dieser Datenbank und kann nicht speichern. Bitte den Import in der zuerst geöffneten Registerkarte ausführen (oder alle anderen Tabs schließen und neu laden).', 'error');
    App.showLoading(vorschau ? 'Import wird geprüft…' : 'Importiere Azubi-Daten…');
    const savedAutoSaveTimer = App.autoSaveTimer;
    App._bulkImport = true;
    if (App.autoSaveTimer) clearTimeout(App.autoSaveTimer);
    const bulkOpsVorher = (App._bulkOps || []).length;
    if (vorschau) App.db.run('SAVEPOINT bhk_vorschau');
   try { // Sicherstellen dass _bulkImport IMMER zurückgesetzt wird (sonst Dirty-Tracking dauerhaft aus!)
    const frs = App.query('SELECT * FROM fachrichtungen');
    let jahrgaenge = App.query('SELECT * FROM abschlussjahrgaenge');
    let schulen = App.query('SELECT * FROM berufsschulen');
    let klassen = App.query('SELECT k.*, bs.name as schule_name FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id');
    const today = new Date();
    let imported = 0, skipped = 0;
    const gesehen = new Set(), exportFr = new Set(), exportAemter = new Set(); // Audit 7 B3: Abgleich Bestand ↔ Export
    let stats = { schulen: new Set(), jahrgaenge: new Set(), klassen: new Set(), betriebe: new Set(), frNotFound: new Set() };
    const zuordnung = (opts && opts.zuordnung) || {};
    // Wächter: vom Nutzer in der Vorschau gewählte Zuordnung → Alias merken, Ziel zurückgeben
    const zugeordnet = (art, name) => { const id = parseInt((zuordnung[art] || {})[name]); if (id > 0) { App.aliasSetzen(art, name, id); return id; } return null; };

    // ── Match Fachrichtung by IBYKUS code (31-37, 171-177) ──
    function matchFR(codeStr) {
      if (!codeStr) return null;
      const code = codeStr.toString().trim();
      // Try exact match first
      let fr = frs.find(f => f.code === code);
      // Try with leading zero (31 → 031)
      if (!fr && code.length <= 2) fr = frs.find(f => f.code === code.padStart(3, '0'));
      // Try without leading zero (031 → 31)
      if (!fr) fr = frs.find(f => f.code === code.replace(/^0+/, ''));
      return fr ? fr.id : null;
    }

    // ── FR short name for Klassen-Bezeichnung ──
    function frShort(frId) {
      const fr = frs.find(f => f.id === frId);
      if (!fr) return '?';
      const typ = fr.typ === 'Fachwerker' ? 'FW ' : '';
      return typ + fr.bezeichnung;
    }

    // ── Parse date (DD.MM.YYYY) ──
    // Format aus dem Dialog übernehmen (Fallback: zuletzt erkanntes)
    const fmtSel = document.getElementById('map_datumsformat');
    if (fmtSel && fmtSel.value) this._datumsFormat = fmtSel.value;
    const parseD = (t, fmt) => ImportHandler._parseD(t, fmt);

    // ── Lehrjahr from Ausbildungsbeginn ──
    function calcLJ(beg) {
      const d = parseD(beg);
      if (!d) return null;
      let lj = today.getFullYear() - d.getFullYear();
      if (today.getMonth() < d.getMonth() || (today.getMonth()===d.getMonth() && today.getDate() < d.getDate())) lj--;
      return Math.max(1, Math.min(3, lj + 1));
    }

    // ── Jahrgang from "S2028" / "W2027" code (AP only, NOT ZP!) ──

    function getJG(code) {
      if (!code) return null;
      code = code.toString().trim();
      // Direkt den IBYKUS-Wert übernehmen - keine Anpassungen!
      const bez = code;
      // Versuche Prefix und Jahr zu extrahieren für Sortierung
      const m = code.toUpperCase().match(/^([SWHF])(\d{4})$/);
      const typMap = { S: 'Sommer', W: 'Winter', F: 'Frühjahr', H: 'Herbst' };
      const typ = m ? (typMap[m[1]] || m[1]) : '';
      const year = m ? parseInt(m[2]) : (parseInt(code.match(/\d{4}/)?.[0]) || 0);
      let jg = jahrgaenge.find(j => j.bezeichnung === bez);
      if (jg) return jg.id;
      const jgAlias = App.aliasZiel('jahrgang', bez) || zugeordnet('jahrgang', bez);
      if (jgAlias) return jgAlias;
      // Create new Jahrgang with original IBYKUS value as bezeichnung
      App.run('INSERT OR IGNORE INTO abschlussjahrgaenge (bezeichnung,typ,jahr) VALUES (?,?,?)', [bez,typ,year]);
      const n = App.query('SELECT * FROM abschlussjahrgaenge WHERE bezeichnung=?', [bez]);
      if (n.length) { jahrgaenge.push(n[0]); stats.jahrgaenge.add(bez); return n[0].id; }
      return null;
    }

    // ── Get/create Berufsschule from Klassebeschreibung ──
    function getSchule(name) {
      if (!name) return null;
      name = name.trim();
      if (!name) return null;
      let s = schulen.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!s) { const al = App.aliasZiel('schule', name) || zugeordnet('schule', name); if (al) return al; }
      if (!s) s = schulen.find(x => name.toLowerCase().includes(x.name.toLowerCase()) || x.name.toLowerCase().includes(name.toLowerCase()));
      if (s) return s.id;
      App.run('INSERT INTO berufsschulen (name) VALUES (?)', [name]);
      const n = App.query('SELECT * FROM berufsschulen WHERE name=?', [name]);
      if (n.length) { schulen.push(n[0]); stats.schulen.add(name); return n[0].id; }
      return null;
    }

    // ── Get/create Klasse ──
    function getKlasse(sid, jid, fid, lj) {
      if (!sid || !jid) return null;
      let k = klassen.find(x => x.berufsschule_id===sid && x.jahrgang_id===jid && x.fachrichtung_id===fid);
      if (k) return k.id;
      // Build class name: "FR S2028" format
      const jgBez = App.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [jid]) || '';
      const bez = `${frShort(fid)} ${jgBez}`.trim();
      App.run('INSERT OR IGNORE INTO klassen (berufsschule_id,jahrgang_id,lehrjahr,fachrichtung_id,klassenbezeichnung) VALUES (?,?,?,?,?)', [sid,jid,lj,fid,bez]);
      const n = App.query('SELECT k.*,bs.name as schule_name FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE k.berufsschule_id=? AND k.jahrgang_id=? AND k.fachrichtung_id IS ?', [sid,jid,fid]);
      if (n.length) {
        klassen.push(n[0]);
        const sc = schulen.find(s => s.id===sid);
        stats.klassen.add(`${sc?.name||'?'} → ${bez}`);
        return n[0].id;
      }
      return null;
    }

    // ── Build Betriebsname (combine name + zusatz) ──
    function buildBetrieb(row) {
      const name = (row[getMap('ausbildungsstaette')] || '').trim();
      const zusatz = (row[getMap('zusatzbezeichnung')] || '').trim();
      const ort = (row[getMap('betrieb_ort')] || '').trim();
      let result = zusatz || name;
      if (zusatz && name && !zusatz.toLowerCase().includes(name.toLowerCase())) {
        result = `${name}, ${zusatz}`;
      }
      if (ort) result += ` (${ort})`;
      return result;
    }

    // ── Get or create Betrieb with full contact data ──
    function getOrCreateBetrieb(row) {
      const name = (row[getMap('ausbildungsstaette')] || '').trim();
      if (!name) return null;
      const bnr = (row[getMap('betriebsnummer')] || '').trim();
      const bVorname = (row[getMap('betrieb_vorname')] || '').trim();
      const zusatz = (row[getMap('zusatzbezeichnung')] || '').trim();
      const strasse = (row[getMap('betrieb_strasse')] || '').trim();
      const plz = (row[getMap('betrieb_plz')] || '').trim();
      const ort = (row[getMap('betrieb_ort')] || '').trim();
      const tel = (row[getMap('betrieb_tel')] || '').trim();
      const fax = (row[getMap('betrieb_fax')] || '').trim();
      const email = (row[getMap('betrieb_email')] || '').trim();
      // Find by Betriebsnummer first, then by name
      let b = bnr ? App.query('SELECT * FROM betriebe WHERE betriebsnummer=?', [bnr])[0] : null;
      // Name + Ort nur, wenn die Betriebsnummer nicht widerspricht: „Müller“ in
      // Freiburg gibt es zweimal, und der Import überschrieb sonst Anschrift und
      // E-Mail des anderen – dessen Azubis hingen dann am falschen Betrieb
      const betrieb = id => id ? App.query('SELECT * FROM betriebe WHERE id=?', [id])[0] : null;
      if (!b) b = App.query("SELECT * FROM betriebe WHERE name=? AND ort=? ORDER BY COALESCE(betriebsnummer,'') DESC", [name, ort]).find(x => !bnr || !x.betriebsnummer || x.betriebsnummer === bnr);
      if (!b && bnr) b = betrieb(App.aliasZiel('betrieb', bnr));
      if (!b && ort) b = betrieb(App.aliasZiel('betrieb', `${name} (${ort})`));
      if (!b) { const al = betrieb(App.aliasZiel('betrieb', name)); if (al && App.gleicherOrt(ort, al.ort)) b = al; }
      if (!b) {
        const ziel = zugeordnet('betrieb', name);
        if (ziel) { b = betrieb(ziel); if (bnr) App.aliasSetzen('betrieb', bnr, ziel); if (ort) App.aliasSetzen('betrieb', `${name} (${ort})`, ziel); }
      }
      if (b && bnr && !b.betriebsnummer) App.run('UPDATE betriebe SET betriebsnummer=? WHERE id=?', [bnr, b.id]);
      if (b) {
        // Always overwrite with newest import data (unless import field is empty)
        // Steht die IBYKUS-Adresse schon im Feld (auch neben weiteren, von Hand ergänzten), bleibt es unverändert
        if (email && !App.emailListe(b.email).some(x => x.toLowerCase() === email.toLowerCase())) App.run('UPDATE betriebe SET email=? WHERE id=?', [email, b.id]);
        if (tel) App.run('UPDATE betriebe SET telefon=? WHERE id=?', [tel, b.id]);
        if (bVorname) App.run('UPDATE betriebe SET vorname=? WHERE id=?', [bVorname, b.id]);
        if (zusatz) App.run('UPDATE betriebe SET zusatzbezeichnung=?,firma=? WHERE id=?', [zusatz, zusatz, b.id]);
        if (strasse) App.run('UPDATE betriebe SET strasse=? WHERE id=?', [strasse, b.id]);
        if (plz) App.run('UPDATE betriebe SET plz=? WHERE id=?', [plz, b.id]);
        if (ort) App.run('UPDATE betriebe SET ort=? WHERE id=?', [ort, b.id]);
        if (fax) App.run('UPDATE betriebe SET fax=? WHERE id=?', [fax, b.id]);
        return b.id;
      }
      // Create new
      // Leere Betriebsnummer als NULL: betriebsnummer ist UNIQUE, und '' gilt in
      // SQLite als regulärer Wert – der zweite Betrieb ohne Nummer scheiterte,
      // wodurch der ganze Azubi-Datensatz verworfen wurde.
      stats.betriebe.add(name);
      App.run(`INSERT INTO betriebe (betriebsnummer,name,vorname,zusatzbezeichnung,firma,ansprechpartner,strasse,plz,ort,telefon,fax,email) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(betriebsnummer) DO UPDATE SET name=excluded.name, strasse=excluded.strasse, plz=excluded.plz, ort=excluded.ort, telefon=excluded.telefon, email=excluded.email`,
        [bnr || null, name, bVorname, zusatz, zusatz, bVorname, strasse, plz, ort, tel, fax, email]);
      const n = App.query('SELECT id FROM betriebe WHERE rowid=last_insert_rowid()');
      return n.length ? n[0].id : null;
    }

    // ═══ MAIN IMPORT LOOP ═══
    let jgCounter = {};
    let noKlasseCount = 0;
    let errorRows = [];      // echte Fehler – Zeile wurde übersprungen
    let datumsFehler = [];   // Datum unlesbar – Zeile wurde OHNE Datum importiert
   try {
    data.forEach((row, rowIdx) => {
     try {
      const nachname = (row[getMap('nachname')]||'').trim();
      const vorname = (row[getMap('vorname')]||'').trim();
      if (!nachname || !vorname) { skipped++; return; }

      const betrieb   = buildBetrieb(row);
      const betriebId = getOrCreateBetrieb(row);
      const berufCode = (row[getMap('beruf_code')]||'').trim();
      const abegRaw   = (row[getMap('ausbildungsbeginn')]||'').trim();
      const aendRaw   = (row[getMap('ausbildungsende')]||'').trim();
      // Convert DD.MM.YYYY to ISO YYYY-MM-DD. Unparsbares Datum → '' (NICHT den Rohtext
      // in eine Datums-Spalte schreiben — der zerstört KW-Mathematik + Phasen-Berechnung)
      const abeg = (() => { const d = parseD(abegRaw); return d ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` : ''; })();
      const aend = (() => { const d = parseD(aendRaw); return d ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` : ''; })();
      if ((abegRaw && !abeg) || (aendRaw && !aend)) {
        datumsFehler.push({ zeile: rowIdx + 2, fehler: `Unlesbares Datum: "${abegRaw && !abeg ? abegRaw : aendRaw}"`, name: nachname + ', ' + vorname });
      }
      const ibyk      = (row[getMap('ibykus_id')]||'').trim();
      const apCode    = (row[getMap('pruefungstermin')]||'').trim();
      const schulName = (row[getMap('berufsschule')]||'').trim();
      const tel       = (row[getMap('telefon')]||'').trim();
      const email     = (row[getMap('email')]||'').trim();
      const amt       = (row[getMap('zustaendiges_amt')]||'').trim();
      const geschRaw  = (row[getMap('geschlecht')]||'').trim().toLowerCase();
      const geschlecht = geschRaw === '1' || geschRaw.startsWith('m') ? 'm' : geschRaw === '2' || geschRaw.startsWith('w') || geschRaw.startsWith('f') ? 'w' : geschRaw === '3' || geschRaw.startsWith('d') ? 'd' : '';
      const schulabschluss = (row[getMap('schulabschluss')]||'').trim();
      const peRaw = (row[getMap('pruefungserfolg')]||'').trim();
      const pruefungserfolg = this._pruefungserfolg(peRaw);
      const peW1Raw = (row[getMap('pruefungserfolg_wdh1')]||'').trim();
      const pruefungserfolg_wdh1 = this._pruefungserfolg(peW1Raw);
      const peW2Raw = (row[getMap('pruefungserfolg_wdh2')]||'').trim();
      const pruefungserfolg_wdh2 = this._pruefungserfolg(peW2Raw);
      const bav_status = (row[getMap('bav_status')]||'').trim().toUpperCase();
      const zwischenpruefung = (row[getMap('zwischenpruefung')]||'').trim();

      // BAV-Status → aktiv/inaktiv ableiten:
      // BESTAET (Bestätigt) + BEARB (Bearbeitet) = aktives Ausbildungsverhältnis
      // ENDE = Ausbildungsverhältnis beendet → inaktiv setzen
      // ENDE + Prüfungserfolg "bestanden" ist der reguläre Abschluss, kein
      // Abbruch; erst ENDE ohne bestandene Prüfung ist eine Vertragslösung.
      const bavAktiv = bav_status === 'ENDE' ? 0 : 1;
      // Auch die bestandene Wiederholungsprüfung ist ein Abschluss
      const bestanden = [pruefungserfolg, pruefungserfolg_wdh1, pruefungserfolg_wdh2].includes('bestanden');
      const bavStatus = bav_status === 'ENDE' ? (bestanden ? 'ap_bestanden' : 'abgebrochen') : 'aktiv';
      const bavGrund = bav_status === 'ENDE' ? (bestanden ? 'AP bestanden (IBYKUS)' : 'BAV beendet (IBYKUS)') : '';

      // 1) Fachrichtung (by numeric code)
      const frId = matchFR(berufCode);
      if (!frId && berufCode) stats.frNotFound.add(berufCode);

      // 2) Jahrgang (from "S2028" code)
      const jgId = apCode ? getJG(apCode) : null;
      jgCounter[jgId] = (jgCounter[jgId] || 0) + 1;

      // 3) Berufsschule (from Klassebeschreibung)
      const sId = getSchule(schulName);

      // 4) Lehrjahr (from AV-beginn)
      const lj = calcLJ(abeg);

      // 5) Klasse (auto-create) – Verkürzer + Dreijährige in derselben Klasse
      const klId = (sId && frId) ? getKlasse(sId, jgId, frId, lj) : null;
      if (!klId) noKlasseCount++;

      // 6) Duplikatsprüfung: Update statt Skip bei Änderungen
      let existingId = null;
      if (ibyk) existingId = App.scalar('SELECT id FROM schueler WHERE ibykus_id=? AND ibykus_id != ""', [ibyk]);
      // "jahrgang_id IS ?" statt "=?": bei jgId=null matcht "= NULL" nie → Massenduplikate bei Re-Import
      if (!existingId && nachname && vorname) {
        // Namens-Fallback NUR auf Zeilen ohne (oder mit gleicher) BAV-Ident:
        // ein Namenstreffer mit ANDERER Ident ist ein Neuvertrag/Betriebs-
        // wechsel (IBYKUS vergibt eine neue Ident) oder eine echte Dublette –
        // beides darf den bestehenden Vertrag nicht überschreiben.
        const kand = App.query('SELECT id, ibykus_id FROM schueler WHERE nachname=? AND vorname=? AND jahrgang_id IS ?', [nachname, vorname, jgId]);
        const passend = kand.find(k => !k.ibykus_id || !ibyk || k.ibykus_id === ibyk);
        if (passend) existingId = passend.id;
        else if (kand.length && ibyk) {
          if (!stats.neuvertraege) stats.neuvertraege = [];
          stats.neuvertraege.push({ name: `${nachname}, ${vorname}`, ident: ibyk, alt: kand[0].ibykus_id, altId: kand[0].id });
        }
      }
      if (existingId) gesehen.add(existingId);
      if (frId) exportFr.add(frId);
      if (amt) exportAemter.add(amt);

      if (existingId) {
        // Check if data changed → update
        const ex = App.query('SELECT * FROM schueler WHERE id=?', [existingId])[0];
        const changes = [];
        // Namensänderungen (z.B. Heirat) kamen bisher nie im Tool an, und ein
        // über den Namen gefundener Datensatz behielt seine leere BAV-Ident –
        // beim nächsten Import entstand daraus eine Dublette.
        if (nachname && ex.nachname !== nachname) changes.push(['nachname', nachname, ex.nachname]);
        if (vorname && ex.vorname !== vorname) changes.push(['vorname', vorname, ex.vorname]);
        if (ibyk && !ex.ibykus_id) changes.push(['ibykus_id', ibyk, ex.ibykus_id]);
        if (aend && ex.ausbildungsende !== aend) changes.push(['ausbildungsende', aend, ex.ausbildungsende]);
        if (abeg && ex.ausbildungsbeginn !== abeg) changes.push(['ausbildungsbeginn', abeg, ex.ausbildungsbeginn]);
        if (betrieb && ex.ausbildungsstaette !== betrieb) changes.push(['ausbildungsstaette', betrieb, ex.ausbildungsstaette]);
        if (tel && ex.telefon !== tel) changes.push(['telefon', tel, ex.telefon]);
        if (email && ex.email !== email) changes.push(['email', email, ex.email]);
        if (betriebId && ex.betrieb_id !== betriebId) changes.push(['betrieb_id', betriebId, ex.betrieb_id]);
        if (klId && ex.klasse_id !== klId) changes.push(['klasse_id', klId, ex.klasse_id]);
        if (jgId && ex.jahrgang_id !== jgId) changes.push(['jahrgang_id', jgId, ex.jahrgang_id]);
        if (frId && ex.fachrichtung_id !== frId) changes.push(['fachrichtung_id', frId, ex.fachrichtung_id]);
        if (amt && ex.zustaendiges_amt !== amt) changes.push(['zustaendiges_amt', amt, ex.zustaendiges_amt]);
        if (geschlecht && ex.geschlecht !== geschlecht) changes.push(['geschlecht', geschlecht, ex.geschlecht]);
        if (schulabschluss && ex.schulabschluss !== schulabschluss) changes.push(['schulabschluss', schulabschluss, ex.schulabschluss]);
        if (pruefungserfolg && ex.pruefungserfolg !== pruefungserfolg) changes.push(['pruefungserfolg', pruefungserfolg, ex.pruefungserfolg]);
        if (pruefungserfolg_wdh1 && ex.pruefungserfolg_wdh1 !== pruefungserfolg_wdh1) changes.push(['pruefungserfolg_wdh1', pruefungserfolg_wdh1, ex.pruefungserfolg_wdh1]);
        if (pruefungserfolg_wdh2 && ex.pruefungserfolg_wdh2 !== pruefungserfolg_wdh2) changes.push(['pruefungserfolg_wdh2', pruefungserfolg_wdh2, ex.pruefungserfolg_wdh2]);
        if (bav_status && ex.bav_status !== bav_status) changes.push(['bav_status', bav_status, ex.bav_status]);
        if (zwischenpruefung && ex.zwischenpruefung !== zwischenpruefung) changes.push(['zwischenpruefung', zwischenpruefung, ex.zwischenpruefung]);

        // Prüfung bestanden (auch in der Wiederholung), aber vom Import selbst als
        // „abgebrochen“ geführt → berichtigen; von Hand Gesetztes bleibt
        if (bav_status === 'ENDE' && ex.bav_status === 'ENDE' && bestanden && ex.status === 'abgebrochen' && ex.inaktiv_grund === 'BAV beendet (IBYKUS)') {
          changes.push(['status', 'ap_bestanden', ex.status], ['inaktiv_grund', bavGrund, ex.inaktiv_grund]);
          if (!ex.ap_bestanden) changes.push(['ap_bestanden', 1, ex.ap_bestanden]);
        }
        // BAV-Status geändert → aktiv/status synchronisieren
        if (bav_status && ex.bav_status !== bav_status) {
          if (ex.aktiv !== bavAktiv) changes.push(['aktiv', bavAktiv, ex.aktiv]);
          // "ENDE" heißt in IBYKUS nur "Vertrag beendet" – auch bei regulärem,
          // bestandenem Abschluss. Ein bereits gepflegtes Ergebnis (bestanden,
          // verlängert) darf davon nicht zu "abgebrochen" überschrieben werden.
          const ergebnisGepflegt = ['ap_bestanden', 'verlaengert', 'abgebrochen'].includes(ex.status);
          if (ex.status !== bavStatus && !(bavAktiv === 0 && ergebnisGepflegt)) changes.push(['status', bavStatus, ex.status]);
          if (bavAktiv === 0 && bavStatus === 'ap_bestanden' && !ex.ap_bestanden) changes.push(['ap_bestanden', 1, ex.ap_bestanden]);
          if (bavAktiv === 0 && ex.aktiv === 1) {
            // Inaktiv ab Vertragsende, nicht ab Importtag
            if (!ex.inaktiv_datum) changes.push(['inaktiv_datum', aend || ex.ausbildungsende || todayStr(), ex.inaktiv_datum]);
            if (!ex.inaktiv_grund) changes.push(['inaktiv_grund', bavGrund, ex.inaktiv_grund]);
            stats.bavEnde = (stats.bavEnde || 0) + 1;
            if (!stats.beendetIds) stats.beendetIds = [];
            stats.beendetIds.push(existingId);
          }
          if (bavAktiv === 1 && ex.aktiv === 0) {
            // BAV wieder aktiv (z.B. BEARB nach ENDE) → reaktivieren
            changes.push(['inaktiv_datum', '', ex.inaktiv_datum]);
            changes.push(['inaktiv_grund', '', ex.inaktiv_grund]);
            stats.bavReaktiviert = (stats.bavReaktiviert || 0) + 1;
          }
        }

        if (changes.length) diff.geaendert.push({ id: existingId, name: `${ex.nachname}, ${ex.vorname}`, felder: changes.map(([f, n, o]) => ({ f, neu: n, alt: o })) });
        // Phasen-Schutz: Wenn Ausbildungsdaten sich ändern und Phasen existieren → Konflikt sammeln
        let hatPhasen = false;
        try { hatPhasen = typeof Phasen !== 'undefined' && Phasen.getPhasen(existingId).length > 0; } catch(e) {}
        const datumsAenderung = changes.some(([f]) => f === 'ausbildungsbeginn' || f === 'ausbildungsende');
        if (hatPhasen && datumsAenderung) {
          const konfliktChanges = changes.filter(([f]) => f === 'ausbildungsbeginn' || f === 'ausbildungsende');
          if (!stats.phasenKonflikte) stats.phasenKonflikte = [];
          stats.phasenKonflikte.push({ id: existingId, name: `${ex.nachname}, ${ex.vorname}`, changes: konfliktChanges, allChanges: changes });
          // Datums-Felder NICHT überschreiben, Rest schon
          const safeChanges = changes.filter(([f]) => f !== 'ausbildungsbeginn' && f !== 'ausbildungsende');
          if (safeChanges.length) {
            safeChanges.forEach(([field, newVal, oldVal]) => {
              App.run(`UPDATE schueler SET ${field}=? WHERE id=?`, [newVal, existingId]);
              ImportHandler._logUeberschrieben(existingId, field, oldVal, newVal);
            });
          }
        } else if (changes.length) {
          changes.forEach(([field, newVal, oldVal]) => {
            App.run(`UPDATE schueler SET ${field}=? WHERE id=?`, [newVal, existingId]);
            ImportHandler._logUeberschrieben(existingId, field, oldVal, newVal);
          });
        }
        if (changes.length) {
          if (!stats.updated) stats.updated = 0;
          stats.updated++;
        }
        skipped++;
        return;
      }

      // 7) Insert
      App.run('INSERT INTO schueler (nachname,vorname,ausbildungsstaette,fachrichtung_id,ausbildungsbeginn,ausbildungsende,ibykus_id,klasse_id,jahrgang_id,betrieb_id,telefon,email,zustaendiges_amt,geschlecht,schulabschluss,pruefungserfolg,pruefungserfolg_wdh1,pruefungserfolg_wdh2,bav_status,zwischenpruefung,aktiv,status,ap_bestanden,inaktiv_datum,inaktiv_grund) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [nachname,vorname,betrieb,frId,abeg,aend,ibyk,klId,jgId,betriebId,tel,email,amt,geschlecht,schulabschluss,pruefungserfolg,pruefungserfolg_wdh1,pruefungserfolg_wdh2,bav_status,zwischenpruefung,bavAktiv,bavStatus,
         bavStatus === 'ap_bestanden' ? 1 : 0, bavAktiv ? '' : (aend || todayStr()), bavGrund]);
      if (ibyk) { const neuId = App.scalar('SELECT id FROM schueler WHERE ibykus_id=?', [ibyk]); if (neuId) gesehen.add(neuId); }
      if (frId) exportFr.add(frId);
      if (amt) exportAemter.add(amt);
      diff.neu.push({ name: `${nachname}, ${vorname}`, ident: ibyk, betrieb, schule: schulName, jahrgang: apCode });
      imported++;
      if (bavAktiv === 0) stats.bavEnde = (stats.bavEnde || 0) + 1;
     } catch(rowErr) {
      console.warn(`Import Zeile ${rowIdx + 2}:`, rowErr.message);
      errorRows.push({ zeile: rowIdx + 2, fehler: rowErr.message, name: (row[getMap('nachname')]||'') + ', ' + (row[getMap('vorname')]||'') });
      skipped++;
     }
    });
   } catch(loopErr) {
    console.error('Import-Loop abgebrochen:', loopErr);
    App.toast('Import-Fehler: ' + loopErr.message, 'error');
   }

    // ── Azubis, die im Export FEHLEN (Audit 7 B3) ──
    // Der Export ist meist nach Fachrichtung/Status gefiltert – deshalb nur
    // aktive Azubis mit BAV-Ident vergleichen, die zu den Fachrichtungen und
    // Ämtern des Exports gehören. Fehlende sind in IBYKUS beendet oder aus
    // dem Filter gefallen; sie werden hier gemeldet, nicht automatisch beendet.
    if (imported + (stats.updated || 0) + skipped > 0 && (exportFr.size || exportAemter.size)) {
      const frList = [...exportFr].map(Number).filter(n => !isNaN(n));
      const amtList = [...exportAemter];
      const kand = App.query(`SELECT s.id, s.nachname, s.vorname, s.ibykus_id, s.ausbildungsende FROM schueler s
        WHERE s.aktiv=1 AND s.ibykus_id != '' AND s.ibykus_id IS NOT NULL
        ${frList.length ? `AND s.fachrichtung_id IN (${frList.join(',')})` : ''}
        ${amtList.length ? `AND s.zustaendiges_amt IN (${amtList.map(a => "'" + String(a).replace(/'/g, "''") + "'").join(',')})` : ''}
        ORDER BY s.nachname, s.vorname`);
      stats.fehlende = kand.filter(k => !gesehen.has(k.id));
      this._pendingFehlende = stats.fehlende.map(k => k.id);
    }

    // ── Vorschau: alles zurückrollen – nichts geschrieben, nichts gespeichert ──
    if (vorschau) {
      try { App.db.run('ROLLBACK TO bhk_vorschau'); App.db.run('RELEASE bhk_vorschau'); } catch(e) { console.warn('Vorschau-Rollback:', e.message); }
      if (App._bulkOps) App._bulkOps.length = bulkOpsVorher;
      App._bulkImport = false;
      App.hideLoading();
      this._vorschau = { data, diff, stats, imported, skipped, noKlasseCount, errorRows, datumsFehler, fehlende: stats.fehlende || [] };
      if (!opts.stumm) this._zeigeVorschau(this._vorschau);
      return this._vorschau;
    }

    // ── AUTO-SWITCH to the Jahrgang with most imported students ──
    if (imported > 0) {
      // Zeilen ohne Jahrgang landen unter dem String-Key "null" — der darf NICHT
      // gewinnen, sonst werden ALLE Jahrgänge deaktiviert und keiner wieder aktiviert
      const mostUsedJgId = Object.entries(jgCounter).filter(([k]) => k !== 'null' && k !== 'undefined').sort((a,b) => b[1]-a[1])[0]?.[0];
      const aktivJg = App.query('SELECT id, bezeichnung FROM abschlussjahrgaenge WHERE aktiv=1')[0];
      if (mostUsedJgId && (!aktivJg || aktivJg.id !== parseInt(mostUsedJgId))) {
        // Nicht mehr stillschweigend umschalten: Der aktive Jahrgang steuert
        // die Filter ALLER Nutzer – ein Nachimport eines älteren Jahrgangs
        // ließ die Kollegen sonst plötzlich in der falschen Kohorte arbeiten.
        const jgName = App.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [parseInt(mostUsedJgId)]);
        const nImp = jgCounter[mostUsedJgId];
        if (await App.confirm(`${nImp} der importierten Azubis gehören zum Jahrgang „${jgName}".\n\nDiesen Jahrgang jetzt als aktiven Jahrgang setzen (gilt für alle Nutzer)?` + (aktivJg ? `\nAktuell aktiv: „${aktivJg.bezeichnung}"` : ''), { titel: 'Aktiver Jahrgang', ok: 'Jahrgang setzen', abbrechen: 'Nicht ändern' })) {
          // Set as active (MUST use App.run for dirty-tracking + auto-save!)
          App.run('UPDATE abschlussjahrgaenge SET aktiv=0');
          App.run('UPDATE abschlussjahrgaenge SET aktiv=1 WHERE id=?', [parseInt(mostUsedJgId)]);
          stats.switchedTo = jgName;
        }
      }
    } else {
      // (jahrgang refresh no longer needed)
    }

    // ── Result Summary ──
    let parts = [`<strong>${imported}</strong> Azubi importiert`];
    if (stats.updated) parts.push(`<strong>${stats.updated}</strong> bestehende Azubis aktualisiert (geänderte Daten aus Ibykus)`);
    if (skipped) parts.push(`${skipped - (stats.updated||0)} übersprungen (unveränderte Duplikate)`);
    if (stats.schulen.size) parts.push(`<strong>${stats.schulen.size}</strong> Schulen angelegt: ${esc([...stats.schulen].join(', '))}`);
    if (stats.betriebe && stats.betriebe.size) parts.push(`<strong>${stats.betriebe.size}</strong> Betriebe angelegt`);
    if (stats.jahrgaenge.size) parts.push(`<strong>${stats.jahrgaenge.size}</strong> Jahrgänge angelegt: ${esc([...stats.jahrgaenge].join(', '))}`);
    if (stats.klassen.size) parts.push(`<strong>${stats.klassen.size}</strong> Klassen angelegt`);
    if (stats.switchedTo) parts.push(`Jahrgang <strong>${esc(stats.switchedTo)}</strong> aktiviert`);
    // H/F codes now stored as Frühjahr/Herbst directly
    if (stats.frNotFound.size) parts.push(`⚠︎ Unbekannte Beruf-Codes: ${[...stats.frNotFound].join(', ')}`);
    if (stats.bavEnde) parts.push(`⚠︎ <strong>${stats.bavEnde}</strong> Auszubildende als inaktiv markiert (BAV-Status: ENDE)`);
    if (stats.bavReaktiviert) parts.push(`✓ <strong>${stats.bavReaktiviert}</strong> Auszubildende reaktiviert (BAV-Status wieder aktiv)`);
    if (stats.fehlende && stats.fehlende.length) parts.push(`⚠︎ <strong>${stats.fehlende.length}</strong> aktive Azubis (mit BAV-Ident, gleiche Fachrichtungen/Ämter) fehlen in diesem Export – siehe unten`);
    if (stats.neuvertraege && stats.neuvertraege.length) parts.push(`⚠︎ <strong>${stats.neuvertraege.length}</strong> Namenstreffer mit ANDERER BAV-Ident als neue Verträge angelegt (Betriebswechsel/Dublette prüfen)`);
    if (noKlasseCount > 0) parts.push(`⚠︎ ${noKlasseCount} Azubis ohne Klassenzuordnung (fehlende Daten: Schule/Beruf/AV-Beginn)`);

    if (datumsFehler.length) parts.push(`⚠︎ <strong>${datumsFehler.length}</strong> Zeilen mit unlesbarem Datum – Datensätze wurden <strong>ohne Datum</strong> importiert (Datumsformat im Dialog prüfen!)`);
    if (errorRows.length) parts.push(`⚠︎ <strong>${errorRows.length}</strong> Zeilen übersprungen (Fehler)`);

    // Re-enable dirty-tracking (IMMER, auch bei Fehlern)
    App._bulkImport = false;
    // Die Import-Anweisungen gehen als normale Ops in den Puffer (Absturz-
    // puffer sofort) und werden im Hintergrund in Häppchen an das eigene
    // Protokoll angehängt – kein Snapshot, keine Sperre, kein Warten. Vorher
    // schrieb der Import die ganze Datenbank mit bis zu drei Versuchen à
    // 120 s Zeitlimit; über eine langsame Leitung wartete man Minuten, und
    // bis dahin standen die Daten nur im Speicher.
    this._importGespeichert = false;
    this._importOps = 0;
    try {
      if (!App.dbFileHandle) throw new Error('Keine Datenbankdatei verbunden');
      this._importOps = App.bulkAlsOps(bulkOpsVorher, 'Import');
      this._importGespeichert = true;
    } catch(e) {
      console.error('Import konnte nicht übernommen werden:', e);
      App.toast('ACHTUNG: Import wurde NICHT gespeichert (' + (e.message || e) + '). Bitte Netzlaufwerk prüfen und erneut speichern!', 'error');
    }
    App.hideLoading();
    // Log import in einstellungen
    this._logImportHistorie({
      typ: 'azubis', zeilen: data.length, neu: imported, aktualisiert: stats.updated || 0,
      uebersprungen: skipped - (stats.updated || 0), fehler: errorRows.length, datumsFehler: datumsFehler.length,
      details: [...datumsFehler.map(e => ({ ...e, art: 'datum' })), ...errorRows.map(e => ({ ...e, art: 'fehler' }))],
    });
    const history = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='import_history'") || '[]');
    history.unshift({ datum: new Date().toISOString(), importiert: imported, uebersprungen: skipped, zeilen: data.length });
    if (history.length > 20) history.length = 20;
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('import_history',?)", [JSON.stringify(history)]);

    const pKonf = stats.phasenKonflikte || [];
    // Konflikte NICHT als JSON ins onclick-Attribut serialisieren (Escaping-Falle bei
    // CSV-Werten mit Entities/Quotes) — stattdessen per Index referenzieren:
    this._pendingKonflikte = pKonf;
    App.openModal('Import abgeschlossen', `
      ${this._importGespeichert && this._importOps ? `<div style="margin-bottom:12px;padding:8px 12px;background:var(--clr-green-light);border-radius:var(--radius);font-size:12px">
        Der Import ist übernommen und liegt im Absturzpuffer dieses Rechners. <strong>${this._importOps} Änderung(en)</strong> werden jetzt im Hintergrund auf das Netzlaufwerk geschrieben – der Speicherstatus oben zeigt „Gespeichert“, sobald alles angehängt ist. Sie können sofort weiterarbeiten.</div>` : ''}
      ${this._importGespeichert === false ? `<div style="margin-bottom:12px;padding:10px 14px;background:var(--clr-red-light);border:1px solid var(--clr-red);border-radius:var(--radius);font-size:13px">
        <strong>Der Import wurde NICHT auf das Netzlaufwerk geschrieben.</strong> Die Daten stehen nur in dieser Sitzung.
        Bitte die Verbindung prüfen und über „Speichern" erneut sichern – sonst gehen sie verloren.</div>` : ''}
      <div style="font-size:14px;line-height:2">${parts.map(s => `<div>✓ ${s}</div>`).join('')}</div>
      ${stats.klassen.size ? `<div style="margin-top:12px;padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;max-height:200px;overflow-y:auto">
        <strong>Erstellte Klassen:</strong><br>${[...stats.klassen].map(k => `• ${esc(k)}`).join('<br>')}</div>` : ''}
      ${stats.fehlende && stats.fehlende.length ? `<div style="margin-top:12px;padding:10px 14px;background:var(--clr-amber-light);border:1px solid var(--clr-amber);border-radius:var(--radius);font-size:12px">
        <strong>⚠︎ Nicht im Export enthalten (${stats.fehlende.length}):</strong> Diese aktiven Azubis kamen in der Datei nicht vor. Entweder ist ihr Vertrag in IBYKUS beendet (Status ENDE nicht mit exportiert) oder sie fielen aus dem Export-Filter.
        <div style="max-height:130px;overflow-y:auto;margin-top:6px">${stats.fehlende.slice(0, 40).map(k => `<div>• ${esc(k.nachname)}, ${esc(k.vorname)} <span style="color:var(--clr-text-light)">(${esc(k.ibykus_id)}${k.ausbildungsende ? ', Ende ' + formatDate(k.ausbildungsende) : ''})</span></div>`).join('')}${stats.fehlende.length > 40 ? `<div>… und ${stats.fehlende.length - 40} weitere</div>` : ''}</div>
        <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-sm btn-secondary" onclick="ImportHandler.ausbildungBeenden(ImportHandler._pendingFehlende, { nachher: () => App.closeModal() })">Ausbildung beenden (Auswahl)…</button>
          <span style="font-size:12px;color:var(--clr-text-light);align-self:center">Tipp: In IBYKUS ohne Status-Filter exportieren, dann übernimmt der Import den Status ENDE automatisch.</span>
        </div>
      </div>` : ''}
      ${stats.neuvertraege && stats.neuvertraege.length ? `<div style="margin-top:12px;padding:10px 14px;background:var(--clr-amber-light);border:1px solid var(--clr-amber);border-radius:var(--radius);font-size:12px">
        <strong>⚠︎ Namenstreffer mit anderer BAV-Ident (${stats.neuvertraege.length}):</strong> als neue Verträge angelegt; der alte Datensatz bleibt bestehen.
        <div style="max-height:100px;overflow-y:auto;margin-top:4px">${stats.neuvertraege.slice(0, 20).map(k => `<div>• ${esc(k.name)}: neu ${esc(k.ident)}, bisher ${esc(k.alt || '–')}</div>`).join('')}</div>
      </div>` : ''}
      ${pKonf.length ? `<div style="margin-top:12px;padding:10px 14px;background:var(--clr-amber-light);border:1px solid var(--clr-amber);border-radius:var(--radius);font-size:13px">
        <strong>⚠︎ ${pKonf.length} Phasen-Konflikte:</strong> Ausbildungsdaten haben sich geändert, aber Phasen sind hinterlegt. Die Datums-Felder wurden <strong>nicht überschrieben</strong>.
        <div style="max-height:150px;overflow-y:auto;margin-top:6px;font-size:12px">
          ${pKonf.map((k, ki) => `<div style="padding:4px 0;border-bottom:1px solid #eee">
            <strong>${esc(k.name)}</strong>: ${k.changes.map(([f,neu,alt]) => `${esc(f)}: ${esc(alt||'–')} → ${esc(neu)}`).join(', ')}
            <button class="btn btn-sm" style="padding:1px 6px;font-size:12px;margin-left:4px" onclick="ImportHandler._resolveKonflikt(${k.id},'accept',ImportHandler._pendingKonflikte[${ki}].changes);this.parentElement.style.opacity=0.4;this.textContent='✓ Übernommen'">Neue Daten übernehmen</button>
          </div>`).join('')}
        </div>
      </div>` : ''}
      ${datumsFehler.length ? `<div style="margin-top:12px;padding:10px 14px;background:var(--clr-amber-light);border:1px solid var(--clr-amber);border-radius:var(--radius);font-size:12px">
        <strong>⚠︎ Unlesbare Datumswerte (${datumsFehler.length}) – Datensätze OHNE Datum importiert:</strong>
        <div style="font-size:12px;margin:4px 0">Häufigste Ursache: falsches Datumsformat gewählt. Format im Import-Dialog umstellen und erneut importieren – die Daten werden dann nachgetragen.</div>
        <div style="max-height:100px;overflow-y:auto;margin-top:4px">${datumsFehler.slice(0, 10).map(e => `<div>Zeile ${e.zeile}: ${esc(e.name)} – ${esc(e.fehler)}</div>`).join('')}${datumsFehler.length > 10 ? `<div style="color:var(--clr-text-light)">…und ${datumsFehler.length - 10} weitere</div>` : ''}</div>
      </div>` : ''}
      ${errorRows.length ? `<div style="margin-top:12px;padding:10px 14px;background:var(--clr-red-light);border:1px solid var(--clr-red);border-radius:var(--radius);font-size:12px">
        <strong>⚠︎ Übersprungene Zeilen (${errorRows.length}):</strong>
        <div style="max-height:120px;overflow-y:auto;margin-top:4px">${errorRows.slice(0, 20).map(e => `<div>Zeile ${e.zeile}: ${esc(e.name)} – <span style="color:var(--clr-red)">${esc(e.fehler)}</span></div>`).join('')}${errorRows.length > 20 ? `<div style="color:var(--clr-text-light)">...und ${errorRows.length - 20} weitere</div>` : ''}</div>
      </div>` : ''}
    `, `<button class="btn btn-primary" onclick="App.closeModal();Views.importView()">OK</button>`);
   } catch(importErr) {
    console.error('Import fehlgeschlagen:', importErr);
    App.toast('Import-Fehler: ' + importErr.message, 'error');
   } finally {
    App._bulkImport = false;
    // Vorschau-Savepoint auch nach einem Fehler schließen – sonst bliebe die
    // Transaktion offen und der nächste Import liefe hinein
    if (vorschau) { try { App.db.run('ROLLBACK TO bhk_vorschau'); App.db.run('RELEASE bhk_vorschau'); } catch(e) {} }
    // Der Import hat den Auto-Save-Timer gelöscht: wartende Änderungen wieder anstoßen
    try { if (App._dirtyOps && App._dirtyOps.length) App.scheduleAutoSave(); } catch(e) {}
    App.hideLoading();
   }
  },

  _resolveKonflikt(schuelerId, action, changes) {
    if (action === 'accept') {
      changes.forEach(([field, newVal]) => {
        App.run(`UPDATE schueler SET ${field}=? WHERE id=?`, [newVal, schuelerId]);
      });
      const phasen = typeof Phasen !== 'undefined' ? Phasen.getPhasen(schuelerId) : [];
      if (phasen.length) {
        const s = App.query('SELECT ausbildungsbeginn, ausbildungsende FROM schueler WHERE id=?', [schuelerId])[0];
        const first = phasen[0];
        const last = phasen[phasen.length - 1];
        if (s.ausbildungsbeginn && first.von !== s.ausbildungsbeginn) {
          App.run('UPDATE ausbildungsphasen SET von=? WHERE id=?', [s.ausbildungsbeginn, first.id]);
        }
        if (s.ausbildungsende && last.typ === 'ausbildung' && !last.bis) {
          // offene letzte Phase: nothing to adjust
        } else if (s.ausbildungsende && last.bis && last.bis !== s.ausbildungsende) {
          App.run('UPDATE ausbildungsphasen SET bis=? WHERE id=?', [s.ausbildungsende, last.id]);
        }
      }
      App.toast('Daten übernommen, Phasen angepasst', 'success');
    }
  },

  addManually() {
    const frs = App.query('SELECT * FROM fachrichtungen ORDER BY typ, bezeichnung');
    const klassen = App.query(`SELECT k.*, bs.name as schule FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id ORDER BY bs.name`);
    const betriebe = App.query('SELECT * FROM betriebe ORDER BY name');
    const jahrgaenge = App.query('SELECT * FROM abschlussjahrgaenge ORDER BY jahr DESC');
    App.openModal('Azubi hinzufügen', `
      <div class="form-row">
        <div class="form-group"><label>Nachname *</label><input class="form-control" id="mSNach"></div>
        <div class="form-group"><label>Vorname *</label><input class="form-control" id="mSVor"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Betrieb (verknüpft)</label><select class="form-control" id="mSBetriebId">
          <option value="">– Kein Betrieb –</option>${betriebe.map(b=>`<option value="${b.id}">${esc(b.name)}${b.ort?' ('+esc(b.ort)+')':''}</option>`).join('')}
        </select></div>
        <div class="form-group"><label>Ausb.stätte (Freitext)</label><input class="form-control" id="mSBetrieb" placeholder="Falls kein Betrieb verknüpft" style="font-size:12px"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Fachrichtung</label><select class="form-control" id="mSFR">
          <option value="">–</option>${frs.map(f=>`<option value="${f.id}">${esc(f.typ + ': ' + f.bezeichnung)} (${f.code})</option>`).join('')}
        </select></div>
        <div class="form-group"><label>Klasse → Schule</label><select class="form-control" id="mSKlasse">
          <option value="">–</option>${klassen.map(k=>`<option value="${k.id}">${esc(k.schule)} – ${esc(k.klassenbezeichnung)}</option>`).join('')}
        </select></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Jahrgang</label><select class="form-control" id="mSJG">
          <option value="">–</option>${jahrgaenge.map(j=>`<option value="${j.id}">${esc(j.bezeichnung)}</option>`).join('')}
        </select></div>
        <div class="form-group"><label>iBykus-Ident</label><input class="form-control" id="mSIbykus" placeholder="Optional" style="font-size:12px"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Ausbildungsbeginn</label><input type="date" class="form-control" id="mSBeginn"></div>
        <div class="form-group"><label>Ausbildungsende</label><input type="date" class="form-control" id="mSEnde"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>☎︎ Telefon</label><input class="form-control" id="mSTelefon" placeholder="Mobil/Festnetz"></div>
        <div class="form-group"><label>✉︎ E-Mail</label><input class="form-control" id="mSEmail" placeholder="azubi@email.de"></div>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-primary" onclick="ImportHandler.saveManual()">Speichern</button>`);
  },
  saveManual() {
    const n = document.getElementById('mSNach').value.trim();
    const v = document.getElementById('mSVor').value.trim();
    if (!n || !v) return App.toast('Name und Vorname sind Pflichtfelder', 'error');
    // Zuständiges Amt vorbelegen: ohne Amt blendete der Standardfilter „§ 93"
    // manuell angelegte Azubis überall aus
    App.run(`INSERT INTO schueler (nachname,vorname,ausbildungsstaette,fachrichtung_id,klasse_id,jahrgang_id,betrieb_id,ibykus_id,ausbildungsbeginn,ausbildungsende,telefon,email,zustaendiges_amt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [n, v, document.getElementById('mSBetrieb').value.trim(),
       document.getElementById('mSFR').value || null,
       document.getElementById('mSKlasse').value || null,
       document.getElementById('mSJG').value || null,
       document.getElementById('mSBetriebId').value || null,
       document.getElementById('mSIbykus').value.trim(),
       document.getElementById('mSBeginn').value,
       document.getElementById('mSEnde').value,
       document.getElementById('mSTelefon').value.trim(),
       document.getElementById('mSEmail').value.trim(),
       (document.getElementById('mSAmt') && document.getElementById('mSAmt').value) || App.EIGENES_AMT]);
    App.closeModal();
    Views.importView();
    App.toast('Azubi hinzugefügt', 'success');
  },
  editSchueler(id) {
    const s = App.query('SELECT * FROM schueler WHERE id=?', [id])[0];
    if (!s) return App.toast('Azubi nicht mehr vorhanden (gelöscht oder im Papierkorb)', 'warning');
    const frs = App.query('SELECT * FROM fachrichtungen ORDER BY typ, bezeichnung');
    const klassen = App.query(`SELECT k.*, bs.name as schule FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id ORDER BY bs.name`);
    const betriebe = App.query('SELECT * FROM betriebe ORDER BY name');
    const jahrgaenge = App.query('SELECT * FROM abschlussjahrgaenge ORDER BY jahr DESC');

    // Linked info
    const klasse = s.klasse_id ? App.query('SELECT k.*, bs.name as schule FROM klassen k JOIN berufsschulen bs ON k.berufsschule_id=bs.id WHERE k.id=?', [s.klasse_id])[0] : null;
    const betrieb = s.betrieb_id ? App.query('SELECT * FROM betriebe WHERE id=?', [s.betrieb_id])[0] : null;
    const keCount = App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=? AND ergebnis != ""', [id]) || 0;
    const wvCount = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig')", [id]) || 0;
    const fehlGesamt = App.getFehltageGesamt(id).gesamt;
    const ampel = App.getSchuelerAmpel(id);

    const statusLabels = App.STATUS_LABELS;
    const geschlechtLabels = {'':'– Nicht angegeben –', m:'Männlich', w:'Weiblich', d:'Divers'};
    const peLabels = {'':'– Keine Angabe –', bestanden:'Bestanden', nicht_bestanden:'Nicht bestanden'};

    // Lehrjahr: dieselbe Berechnung wie Liste, Planung und Raster (phasen-aware)
    let lehrjahrInfo = '–';
    if (s.ausbildungsbeginn) {
      const lj = App.getLehrjahr(s.id);
      if (lj) lehrjahrInfo = `${lj}. Lehrjahr`;
    }

    App.oeffneEditor('stammdaten', id, `${ampel.icon} ${s.nachname}, ${s.vorname}`, `
      <!-- Quick-Info Bar -->
      <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;font-size:12px">
        <span style="padding:3px 8px;background:var(--clr-blue-light);border-radius:10px">${keCount} Kontrollen</span>
        ${wvCount ? `<span style="padding:3px 8px;background:var(--clr-red-light);border-radius:10px;color:var(--clr-red)">${wvCount} offene WV</span>` : ''}
        <span style="padding:3px 8px;background:${fehlGesamt>=77?'var(--clr-red-light)':'var(--clr-warm)'};border-radius:10px">${fehlGesamt} Fehltage</span>
        ${klasse ? `<span style="padding:3px 8px;background:var(--clr-green-light);border-radius:10px">${esc(klasse.schule)}</span>` : ''}
        ${s.landesfachklasse ? `<span style="padding:3px 8px;background:var(--clr-purple-light);border-radius:10px;color:var(--clr-purple)">LFK: ${esc(App.lfkText(s))}</span>` : ''}
        ${betrieb?.email ? `<span style="padding:3px 8px;background:var(--clr-warm);border-radius:10px">${esc(betrieb.email)}</span>` : ''}
      </div>

      <!-- Ein Reiter: lokale Felder editierbar, IBYKUS-Felder nur lesend (auf Wunsch änderbar) -->
      <div class="form-row">
        <div class="form-group"><label>Telefon</label><input class="form-control" id="mSTelefon" value="${esc(s.telefon||'')}" placeholder="Mobil/Festnetz"></div>
        <div class="form-group"><label>E-Mail</label><input class="form-control" id="mSEmail" value="${esc(s.email||'')}" placeholder="azubi@email.de"></div>
        <div class="form-group"><label>Geburtsdatum</label><input type="date" class="form-control" id="mSGeburt" value="${s.geburtsdatum||''}"></div>
        <div class="form-group"><label title="Frei eintragbar, unabhängig von Fachrichtung und Jahrgang – auch direkt in der Übersicht der Durchsicht änderbar">Klasse an der Berufsschule</label><input class="form-control" id="mSSchulklasse" maxlength="${App.SCHULKLASSE_MAX}" value="${esc(s.schulklasse||'')}" placeholder="z. B. G2a"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Geschlecht</label><select class="form-control" id="mSGeschlecht">
          ${Object.entries(geschlechtLabels).map(([v,l])=>`<option value="${v}" ${(s.geschlecht||'')===v?'selected':''}>${l}</option>`).join('')}
        </select></div>
        <div class="form-group"><label>Schulabschluss</label><input class="form-control" id="mSSchulabschluss" value="${esc(s.schulabschluss||'')}"></div>
        <div class="form-group"><label>Reguläre Dauer (Monate)</label><input type="number" class="form-control" id="mSDauer" value="${s.regulaer_dauer_monate||36}" min="6" max="48"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Verkürzung (Monate)</label><input type="number" class="form-control" id="mSVerk" value="${s.verkuerzung_monate||0}" min="0" max="18"></div>
        <div class="form-group"><label style="display:flex;align-items:center;gap:6px;padding-top:20px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="mSVorzeitig" ${s.vorzeitige_zulassung?'checked':''} style="width:18px;height:18px;accent-color:var(--clr-forest)"> Vorzeitige Zulassung (§45)
        </label></div>
        <div class="form-group"><label>Lehrjahr (berechnet)</label><input class="form-control" value="${lehrjahrInfo}" disabled style="background:var(--clr-warm);font-weight:600"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label>Prüfungserfolg</label><select class="form-control" id="mSPE">
          ${Object.entries(peLabels).map(([v,l])=>`<option value="${v}" ${(s.pruefungserfolg||'')===v?'selected':''}>${l}</option>`).join('')}
        </select></div>
        <div class="form-group"><label>Wiederholung 1</label><select class="form-control" id="mSPEW1">
          ${Object.entries(peLabels).map(([v,l])=>`<option value="${v}" ${(s.pruefungserfolg_wdh1||'')===v?'selected':''}>${l}</option>`).join('')}
        </select></div>
        <div class="form-group"><label>Wiederholung 2</label><select class="form-control" id="mSPEW2">
          ${Object.entries(peLabels).map(([v,l])=>`<option value="${v}" ${(s.pruefungserfolg_wdh2||'')===v?'selected':''}>${l}</option>`).join('')}
        </select></div>
      </div>

      <div class="ibykus-block">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px">
          <strong style="font-size:13px;color:var(--clr-forest-dark)">Aus IBYKUS</strong>
          <span style="font-size:12px;color:var(--clr-text-light)">wird beim nächsten Import überschrieben${s.import_datum ? ` · zuletzt ${esc(s.import_datum)}` : ''}</span>
          <label style="margin-left:auto;display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;color:var(--clr-text-light)" title="Nur für Korrekturen oder Azubis, die nicht in IBYKUS stehen – der nächste Import setzt die Felder wieder">
            <input type="checkbox" id="mSIbykusAendern" onchange="this.closest('.ibykus-block').querySelectorAll('.ibykus-feld').forEach(e=>e.disabled=!this.checked);this.closest('.ibykus-block').classList.toggle('offen',this.checked)" style="accent-color:var(--clr-forest)"> trotzdem ändern
          </label>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Nachname *</label><input class="form-control ibykus-feld" id="mSNach" value="${esc(s.nachname)}" disabled></div>
          <div class="form-group"><label>Vorname *</label><input class="form-control ibykus-feld" id="mSVor" value="${esc(s.vorname)}" disabled></div>
          <div class="form-group"><label>BAV-Ident (IBYKUS)</label><input class="form-control ibykus-feld" id="mSIbykus" value="${esc(s.ibykus_id||'')}" disabled></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Betrieb (verknüpft)</label><select class="form-control ibykus-feld" id="mSBetriebId" disabled>
            <option value="">– Kein Betrieb –</option>${betriebe.map(b=>`<option value="${b.id}" ${b.id===s.betrieb_id?'selected':''}>${esc(b.name)}${b.ort?' ('+esc(b.ort)+')':''}</option>`).join('')}
          </select></div>
          <div class="form-group"><label>Ausbildungsstätte (Freitext)</label><input class="form-control ibykus-feld" id="mSBetrieb" value="${esc(s.ausbildungsstaette)}" disabled></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Fachrichtung</label><select class="form-control ibykus-feld" id="mSFR" disabled>
            <option value="">–</option>${frs.map(f=>`<option value="${f.id}" ${f.id===s.fachrichtung_id?'selected':''}>${esc(f.bezeichnung)} (${f.code})</option>`).join('')}
          </select></div>
          <div class="form-group"><label>Klasse / Schule</label><select class="form-control ibykus-feld" id="mSKlasse" disabled>
            <option value="">–</option>${klassen.map(k=>`<option value="${k.id}" ${k.id===s.klasse_id?'selected':''}>${esc(k.schule)} – ${esc(k.klassenbezeichnung)}</option>`).join('')}
          </select></div>
          <div class="form-group"><label>Jahrgang</label><select class="form-control ibykus-feld" id="mSJG" disabled>
            <option value="">–</option>${jahrgaenge.map(j=>`<option value="${j.id}" ${j.id===s.jahrgang_id?'selected':''}>${esc(j.bezeichnung)}</option>`).join('')}
          </select></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Ausbildungsbeginn</label><input type="date" class="form-control ibykus-feld" id="mSBeginn" value="${s.ausbildungsbeginn||''}" disabled></div>
          <div class="form-group"><label>Ausbildungsende</label><input type="date" class="form-control ibykus-feld" id="mSEnde" value="${s.ausbildungsende||''}" disabled></div>
          <div class="form-group"><label>Zwischenprüfung</label><input class="form-control ibykus-feld" id="mSZP" value="${esc(s.zwischenpruefung||'')}" placeholder="z.B. S2026" disabled></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Zuständiges Amt</label><select class="form-control ibykus-feld" id="mSAmt" disabled>
            <option value="">–</option>${Object.entries(App.AEMTER).map(([code,name])=>`<option value="${code}" ${s.zustaendiges_amt===code?'selected':''}>${code} ${esc(name)}</option>`).join('')}
          </select></div>
          <div class="form-group"><label>Landesfachklasse</label><input class="form-control ibykus-feld" id="mSLFK" value="${esc(s.landesfachklasse||'')}" placeholder="Gemüse, Obst, Baumschule, Stauden" disabled>${(() => { const t = App.lfkText(s); return t && t !== String(s.landesfachklasse || '').trim() ? `<div style="font-size:12px;color:var(--clr-text-light);margin-top:3px">Es gilt: ${esc(t)} – Regel unter Einstellungen → Regeln</div>` : ''; })()}</div>
          <div class="form-group"><label>BAV-Status</label><input class="form-control ibykus-feld" id="mSBAV" value="${esc(s.bav_status||'')}" placeholder="z.B. BESTAET, BEARB, ENDE" disabled></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label>Status</label><select class="form-control ibykus-feld" id="mSStatus" disabled>
            ${Object.entries(statusLabels).map(([v,l])=>`<option value="${v}" ${(s.status||'aktiv')===v?'selected':''}>${l}</option>`).join('')}
          </select></div>
          <div class="form-group" style="display:flex;flex-direction:column;gap:6px;padding-top:20px">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
              <input type="checkbox" class="ibykus-feld" id="mSAPZu" ${s.ap_zugelassen?'checked':''} style="width:18px;height:18px;accent-color:var(--clr-forest)" disabled> AP zugelassen
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
              <input type="checkbox" class="ibykus-feld" id="mSAPBe" ${s.ap_bestanden?'checked':''} style="width:18px;height:18px;accent-color:var(--clr-green)" disabled> AP bestanden
            </label>
          </div>
          <div class="form-group"><label>Inaktiv seit / Grund</label><input type="date" class="form-control ibykus-feld" id="mSInaktivDatum" value="${s.inaktiv_datum||''}" disabled><input class="form-control ibykus-feld" id="mSInaktivGrund" value="${esc(s.inaktiv_grund||'')}" placeholder="Grund" disabled style="margin-top:4px"></div>
        </div>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-sm btn-secondary" data-nur-dialog onclick="App.closeModal();SchuelerAkte.open(${id})" title="Bemerkungen">${svgIcon('akte')} Akte${(() => { const c = SchuelerAkte.getCount(id); return c ? ' (' + c + ')' : ''; })()}</button>
        ${typeof Phasen!=='undefined'?`<button class="btn btn-sm btn-secondary" data-nur-dialog onclick="App.closeModal();Phasen.editor(${id})" title="Phasen: Teilzeit, Unterbrechungen, Betriebswechsel">${svgIcon('dashboard')} Ausbildungsverlauf</button>`:''}
        ${s.aktiv ? `<button class="btn btn-danger btn-sm" onclick="ImportHandler.setInaktiv(${id})">Ausbildung beenden</button>` : `<button class="btn btn-success btn-sm" onclick="ImportHandler.setAktiv(${id})">Reaktivieren</button>`}
        <button class="btn btn-primary" onclick="ImportHandler.updateSchueler(${id})">Speichern</button>`);
  },
  updateSchueler(id) {
    const n = document.getElementById('mSNach').value.trim();
    const v = document.getElementById('mSVor').value.trim();
    if (!n || !v) return App.toast('Name und Vorname sind Pflichtfelder', 'error');
    const oldS = App.query('SELECT * FROM schueler WHERE id=?', [id])[0] || {};
    const status = document.getElementById('mSStatus').value;
    // aktiv folgt dem Status (Verlängerer bleiben in Ausbildung!)
    const aktiv = App.STATUS_AKTIV.has(status) ? 1 : 0;
    App.run(`UPDATE schueler SET nachname=?,vorname=?,ausbildungsstaette=?,fachrichtung_id=?,klasse_id=?,
      betrieb_id=?,jahrgang_id=?,ibykus_id=?,ausbildungsbeginn=?,ausbildungsende=?,
      telefon=?,email=?,zustaendiges_amt=?,landesfachklasse=?,
      status=?,aktiv=?,ap_zugelassen=?,ap_bestanden=?,inaktiv_grund=?,inaktiv_datum=?,
      geschlecht=?,schulabschluss=?,pruefungserfolg=?,pruefungserfolg_wdh1=?,pruefungserfolg_wdh2=?,
      bav_status=?,zwischenpruefung=?,
      geburtsdatum=?,regulaer_dauer_monate=?,verkuerzung_monate=?,vorzeitige_zulassung=? WHERE id=?`,
      [n, v, document.getElementById('mSBetrieb').value.trim(),
       document.getElementById('mSFR').value || null,
       document.getElementById('mSKlasse').value || null,
       document.getElementById('mSBetriebId').value || null,
       document.getElementById('mSJG').value || null,
       document.getElementById('mSIbykus').value.trim(),
       document.getElementById('mSBeginn').value,
       document.getElementById('mSEnde').value,
       document.getElementById('mSTelefon')?.value?.trim() || '',
       document.getElementById('mSEmail')?.value?.trim() || '',
       document.getElementById('mSAmt')?.value || '',
       document.getElementById('mSLFK')?.value?.trim() || '',
       status, aktiv,
       document.getElementById('mSAPZu').checked ? 1 : 0,
       document.getElementById('mSAPBe').checked ? 1 : 0,
       document.getElementById('mSInaktivGrund')?.value || '',
       document.getElementById('mSInaktivDatum')?.value || '',
       document.getElementById('mSGeschlecht')?.value || '',
       document.getElementById('mSSchulabschluss')?.value?.trim() || '',
       document.getElementById('mSPE')?.value || '',
       document.getElementById('mSPEW1')?.value || '',
       document.getElementById('mSPEW2')?.value || '',
       document.getElementById('mSBAV')?.value?.trim() || '',
       document.getElementById('mSZP')?.value?.trim() || '',
       document.getElementById('mSGeburt')?.value || '',
       parseInt(document.getElementById('mSDauer')?.value) || 36,
       parseInt(document.getElementById('mSVerk')?.value) || 0,
       document.getElementById('mSVorzeitig')?.checked ? 1 : 0,
       id]);
    // Klasse an der Berufsschule (freies Feld, kein IBYKUS-Feld)
    const klEl = document.getElementById('mSSchulklasse');
    if (klEl) App.setSchulklasse([id], klEl.value);
    // Statuswechsel sauber nachziehen (Datum/Grund, Wiedervorlagen, Log)
    if (status !== oldS.status || aktiv !== oldS.aktiv) App.setSchuelerStatus(id, status, { aktion: 'stammdaten_bearbeitet', datum: document.getElementById('mSInaktivDatum')?.value || '', grund: document.getElementById('mSInaktivGrund')?.value || null });
    // Änderungen loggen
    const newS = App.query('SELECT * FROM schueler WHERE id=?', [id])[0] || {};
    App.IBYKUS_FELDER.forEach(f => { if (String(oldS[f]||'') !== String(newS[f]||'')) App.logChange(id, f, oldS[f], newS[f], 'stammdaten_bearbeitet'); });
    App.closeModal();
    if (typeof AzubiSeite !== 'undefined' && AzubiSeite.istOffen(id)) { AzubiSeite.render(); App.toast('Azubi aktualisiert', 'success'); return; }
    try { SchuelerView.render(); } catch(e) {}
    const sc = document.getElementById('stammdatenContent');
    if (sc && sc.innerHTML.includes('data-table')) StammdatenTab.azubis(sc);
    App.toast('Azubi aktualisiert', 'success');
  },
  setInaktiv(id) {
    App.closeModal();
    this.ausbildungBeenden([id]);
  },
  // ── EIN Dialog "Ausbildung beenden" für Einzel-, Sammel- und Import-Nachlauf ──
  ausbildungBeenden(ids, opts = {}) {
    ids = (ids || []).map(Number).filter(Boolean);
    if (!ids.length) return App.toast('Keine Azubis ausgewählt', 'warning');
    const rows = App.query(`SELECT id, nachname, vorname, ausbildungsende, pruefungserfolg,
      (SELECT COUNT(*) FROM wiedervorlagen w WHERE w.schueler_id=schueler.id AND w.status IN ('offen','ueberfaellig')) AS wv
      FROM schueler WHERE id IN (${ids.join(',')}) ORDER BY nachname, vorname`);
    const offeneWv = rows.reduce((n, r) => n + r.wv, 0);
    const bestanden = rows.filter(r => r.pruefungserfolg === 'bestanden').length;
    this._beendenIds = rows.map(r => r.id);
    App.openModal(`Ausbildung beenden – ${rows.length} Azubi(s)`, `
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:10px">Setzt Status und Aktiv-Kennzeichen, trägt Datum und Grund ein und schreibt alles ins Änderungs-Logbuch. Der Datensatz bleibt für Statistiken erhalten.</div>
      <div class="form-row">
        <div class="form-group"><label>Ergebnis</label><select class="form-control" id="mBeStatus">
          <option value="ap_bestanden" ${bestanden === rows.length ? 'selected' : ''}>AP bestanden</option>
          <option value="abgebrochen" ${bestanden !== rows.length ? 'selected' : ''}>Vertrag gelöst / Ausbildung beendet</option>
        </select></div>
        <div class="form-group"><label>Beendet am</label><input type="date" class="form-control" id="mBeDatum" value="${rows.length === 1 && rows[0].ausbildungsende ? rows[0].ausbildungsende : todayStr()}"></div>
      </div>
      <div class="form-group"><label>Grund (frei)</label><input class="form-control" id="mBeGrund" placeholder="z.B. Kündigung durch Betrieb, Betriebswechsel, Abschluss"></div>
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" id="mBeWv" checked ${offeneWv ? '' : 'disabled'}> Offene Wiedervorlagen schließen (${offeneWv})</label>
      <div style="max-height:180px;overflow:auto;margin-top:10px;font-size:12px;border:1px solid var(--clr-sand);border-radius:var(--radius);padding:6px 10px">
        ${rows.map(r => `<label style="display:flex;gap:6px;align-items:center;padding:2px 0"><input type="checkbox" class="chk-beenden" value="${r.id}" checked>
          ${esc(r.nachname)}, ${esc(r.vorname)} <span style="color:var(--clr-text-light)">${r.ausbildungsende ? 'Ende ' + formatDate(r.ausbildungsende) : ''}${r.pruefungserfolg === 'bestanden' ? ' · bestanden' : r.pruefungserfolg === 'nicht_bestanden' ? ' · <span style="color:var(--clr-red)">nicht bestanden</span>' : ''}${r.wv ? ' · ' + r.wv + ' offene WV' : ''}</span></label>`).join('')}
      </div>`,
      `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
       <button class="btn btn-primary" onclick="ImportHandler._doAusbildungBeenden()">Beenden</button>`);
    this._beendenNachher = opts.nachher || null;
  },
  _doAusbildungBeenden() {
    const ids = [...document.querySelectorAll('.chk-beenden:checked')].map(c => parseInt(c.value));
    if (!ids.length) return App.toast('Keine Azubis angehakt', 'warning');
    const status = document.getElementById('mBeStatus').value;
    const datum = document.getElementById('mBeDatum').value || todayStr();
    const grund = document.getElementById('mBeGrund').value.trim() || (status === 'ap_bestanden' ? 'AP bestanden' : 'Ausbildung beendet');
    const wv = document.getElementById('mBeWv').checked;
    let wvN = 0;
    ids.forEach(id => { const r = App.setSchuelerStatus(id, status, { datum, grund, wvSchliessen: wv, aktion: 'ausbildung_beendet' }); if (r) wvN += r.wvGeschlossen; });
    App.closeModal();
    const nachher = this._beendenNachher; this._beendenNachher = null;
    try { if (typeof AzubiSeite !== 'undefined' && ids.some(i => AzubiSeite.istOffen(i))) AzubiSeite.render(); } catch(e) {}
    try { SchuelerView.render(); } catch(e) {}
    const sc = document.getElementById('stammdatenContent');
    if (sc && sc.innerHTML.includes('data-table')) StammdatenTab.azubis(sc);
    App.toast(`${ids.length} Ausbildung(en) beendet${wvN ? `, ${wvN} Wiedervorlage(n) geschlossen` : ''}`, 'success');
    if (typeof nachher === 'function') { try { nachher(); } catch(e) {} }
  },
  setAktiv(id) {
    App.setSchuelerStatus(id, 'aktiv', { aktion: 'reaktiviert' });
    App.closeModal();
    try { if (typeof AzubiSeite !== 'undefined' && AzubiSeite.istOffen(id)) AzubiSeite.render(); } catch(e) {}
    try { SchuelerView.render(); } catch(e) {}
    const sc = document.getElementById('stammdatenContent');
    if (sc && sc.innerHTML.includes('data-table')) StammdatenTab.azubis(sc);
    App.toast('Azubi reaktiviert', 'success');
  },
  async deleteSchueler(id) {
    const s = App.query('SELECT * FROM schueler WHERE id=?', [id])[0];
    if (!s) return;
    const nKe = App.scalar('SELECT COUNT(*) FROM kontrollergebnisse WHERE schueler_id=?', [id]) || 0;
    const nWv = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE schueler_id=? AND status!='erledigt'", [id]) || 0;
    const nKw = App.scalar("SELECT COUNT(*) FROM kw_status WHERE schueler_id=? AND maengel_codes!=''", [id]) || 0;
    let text = `${s.nachname}, ${s.vorname} wirklich löschen?`;
    text += `\n\nMit gelöscht werden: ${nKe} Kontrollergebnis(se), ${nKw} Wochen mit Mängeln, ${nWv} offene Wiedervorlage(n), Phasen, Bemerkungen und Dateien.`;
    text += `\n\nDer Datensatz landet 90 Tage im Papierkorb (Einstellungen) und kann von dort wiederhergestellt werden.`;
    if (s.aktiv) text += `\n\nHinweis: Für beendete Ausbildungen ist „Ausbildung beenden" (Status inaktiv) meist die bessere Wahl – der Verlauf bleibt dann auswertbar.`;
    if (!(await App.confirm(text, { titel: 'Azubi löschen', ok: 'Löschen', gefaehrlich: true }))) return;
    App.deleteSchuelerKaskade(id);
    App.toast(`${s.nachname}, ${s.vorname} gelöscht – wiederherstellbar unter Wartung → Papierkorb`, 'success');
    try { App.navigate('stammdaten'); } catch(e) {}
  },
  // Durch einen Re-Import überschriebene Felder ins Änderungs-Logbuch – aber
  // NUR, wenn der alte Wert von Hand gesetzt worden war (dann verschwände die
  // Korrektur sonst spurlos). Jede Überschreibung zu loggen füllte das
  // Logbuch mit zehntausenden Zeilen je Import (13 MB bei 4300 Azubis), ohne
  // dass jemand sie je brauchte: Die Werte kommen ja aus IBYKUS selbst.
  _logUeberschrieben(schuelerId, field, oldVal, newVal) {
    try {
      const vonHand = App.scalar("SELECT COUNT(*) FROM aenderungslog WHERE schueler_id=? AND feld=? AND aktion IN ('stammdaten_bearbeitet','dashboard_bearbeitet','status_gesetzt')", [schuelerId, field]);
      if (vonHand) App.logChange(schuelerId, field, oldVal, newVal, 'import_ueberschrieben');
    } catch(e) {}
  },
  // ═══════════════════════════════════════════
  //  LANDESFACHKLASSE-IMPORT
  // ═══════════════════════════════════════════
  handleLFKFile(file) {
    if (!file) return;
    if (!_validateFile(file, { extensions: ['csv','txt','xlsx','xls'], maxSize: 50*1024*1024 })) return;
    const ext = file.name.split('.').pop().toLowerCase();

    const process = (data, fields) => {
      if (!data.length) return App.toast('Datei ist leer', 'error');
      App.toast(`${data.length} Zeilen aus "${file.name}" erkannt`, 'success');
      this.showLFKMapping(data, fields);
    };

    if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'array', cellDates: true });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const data = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
          const fields = Object.keys(data[0] || {}).map(f => f.replace(/^\uFEFF/, ''));
          process(data, fields);
        } catch (err) { console.warn('Excel:', err); App.toast('Excel-Datei konnte nicht gelesen werden', 'error'); }
      };
      reader.readAsArrayBuffer(file);
    } else {
      Papa.parse(file, {
        header: true, skipEmptyLines: true, dynamicTyping: false,
        delimitersToGuess: [';', ',', '\t', '|'],
        complete: (results) => {
          if (results.meta.fields?.length) results.meta.fields[0] = results.meta.fields[0].replace(/^\uFEFF/, '');
          process(results.data, results.meta.fields);
        },
        error: (err) => { console.warn('CSV:', err); App.toast('CSV-Datei konnte nicht gelesen werden', 'error'); }
      });
    }
  },

  showLFKMapping(data, fields) {
    // Column patterns for auto-matching
    const lfkFieldDefs = {
      nr:               ['Nr. / BAV-Ident *',  ['nr','nr.','bav-ident','bavident','ident','ibykus','identnr','bav_ident','besch-person']],
      beschreibung:     ['Beschreibung Klasse', ['beschreibung klasse','beschreibung','klassebeschreibung','klasse']],
      landesfachklasse: ['Landesfachklasse *',  ['landesfachklasse','lfk','landesfachkl']],
    };
    const lfkKeys = Object.keys(lfkFieldDefs);

    function bestMatch(key, columns) {
      const patterns = lfkFieldDefs[key]?.[1] || [];
      for (const col of columns) { const cl = col.toLowerCase().trim(); if (patterns.includes(cl)) return col; }
      for (const col of columns) { const cl = col.toLowerCase().trim(); for (const p of patterns) { if (cl.includes(p) || p.includes(cl)) return col; } }
      return '';
    }

    const matchCount = lfkKeys.filter(f => bestMatch(f, fields)).length;
    const preview = document.getElementById('lfkImportPreview');
    preview.innerHTML = `
      <div style="margin-top:16px">
        <h4 style="font-family:var(--font-display);margin-bottom:4px">${data.length} Datensätze – Spalten zuordnen:</h4>
        <p style="font-size:12px;margin-bottom:12px;color:${matchCount >= 2 ? 'var(--clr-green)' : 'var(--clr-amber)'}">
          <strong>${matchCount} von ${lfkKeys.length}</strong> Spalten automatisch erkannt
        </p>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:12px">
          ${lfkKeys.map(f => {
            const matched = bestMatch(f, fields);
            const label = lfkFieldDefs[f][0];
            return `<div class="form-group" style="margin:0">
              <label>${label} ${matched ? '✓' : ''}</label>
              <select class="form-control" id="lfkmap_${f}" ${matched ? 'style="border-color:var(--clr-green);background:var(--clr-green-light)"' : ''}>
                <option value="">– nicht zuordnen –</option>
                ${fields.map(col => `<option value="${esc(col)}" ${col === matched ? 'selected' : ''}>${esc(col)}</option>`).join('')}
              </select>
            </div>`;
          }).join('')}
        </div>
        <div class="card" style="margin-bottom:12px;padding:12px 16px;background:var(--clr-leaf-light);border-color:var(--clr-sage-light)">
          <strong style="font-size:13px;color:var(--clr-forest-dark)">So funktioniert der LFK-Import:</strong>
          <ul style="font-size:12px;color:var(--clr-text);margin:6px 0 0 16px;line-height:1.8">
            <li>Azubi werden anhand <strong>Nr./BAV-Ident</strong> oder <strong>Name</strong> zugeordnet</li>
            <li>Wenn <strong>Landesfachklasse ≠ Beschreibung Klasse</strong> → wird als LFK gespeichert</li>
            <li>Betroffene Fachrichtungen: Gemüse (3. AJ), Obst (2.+3. AJ), Baumschule (3. AJ), Stauden (3. AJ)</li>
            <li>Die <strong>aktuelle Schule</strong> wird dann je nach Ausbildungsjahr automatisch angezeigt</li>
          </ul>
        </div>
        <div style="overflow:auto;max-height:180px;border:1px solid var(--clr-sand);border-radius:var(--radius);margin-bottom:8px">
          <table class="data-table"><thead><tr>${fields.slice(0,6).map(f => `<th style="font-size:12px">${esc(f)}</th>`).join('')}</tr></thead><tbody>
            ${data.slice(0,5).map(row => `<tr>${fields.slice(0,6).map(f => `<td style="font-size:12px">${esc((row[f]||'').substring(0,35))}</td>`).join('')}</tr>`).join('')}
          </tbody></table>
        </div>
        <button class="btn btn-primary" onclick="ImportHandler.doImportLFK(window._lfkImportData)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          Landesfachklassen importieren
        </button>
        <button class="btn btn-secondary" onclick="document.getElementById('lfkImportPreview').innerHTML=''">Abbrechen</button>
      </div>`;
    window._lfkImportData = data;
  },

  doImportLFK(data) {
    try {
    if (!data) return;
    const gm = f => document.getElementById('lfkmap_' + f)?.value || '';
    const nrCol = gm('nr');
    const beschCol = gm('beschreibung');
    const lfkCol = gm('landesfachklasse');
    if (!nrCol || !lfkCol) return App.toast('Bitte SOWOHL Nr./BAV-Ident ALS AUCH Landesfachklasse zuordnen', 'error');

    App.showLoading('Importiere Landesfachklassen…');
    let updated = 0, skipped = 0, notFound = 0, cleared = 0;

    data.forEach(row => {
      const nr = (row[nrCol] || '').toString().trim();
      const beschreibung = (row[beschCol] || '').trim();
      const lfk = (row[lfkCol] || '').trim();

      if (!nr) { skipped++; return; }

      // Landesfachklasse immer speichern wenn befüllt – das Feld in IBYKUS
      // bedeutet: Azubi ist einer Landesfachklasse zugeordnet (auch wenn
      // die Schule zufällig dieselbe ist wie die reguläre Berufsschulklasse)
      const lfkValue = lfk ? lfk.replace(/^Berufsschule\s+/i, '').trim() : '';

      // Finde Azubi: erst per ibykus_id, dann per Nr als allg. Match
      let schuelerId = App.scalar('SELECT id FROM schueler WHERE ibykus_id=? AND ibykus_id != "" AND aktiv=1', [nr]);
      if (!schuelerId && String(nr).length >= 5) {
        // Teilstring nur als Nachsatz und nur bei GENAU einem Treffer – „1234“
        // traf sonst jede Ident, die 1234 enthält, und hängte die LFK an den falschen Azubi
        const treffer = App.query('SELECT id FROM schueler WHERE ibykus_id LIKE ? AND aktiv=1 LIMIT 2', ['%' + nr]);
        if (treffer.length === 1) schuelerId = treffer[0].id;
      }

      if (!schuelerId) { notFound++; return; }

      const current = App.scalar('SELECT landesfachklasse FROM schueler WHERE id=?', [schuelerId]) || '';
      if (lfkValue && current !== lfkValue) {
        App.run('UPDATE schueler SET landesfachklasse=? WHERE id=?', [lfkValue, schuelerId]);
        updated++;
      } else if (!lfkValue && current) {
        // LFK wurde entfernt (Beschreibung = LFK → normal)
        App.run("UPDATE schueler SET landesfachklasse='' WHERE id=?", [schuelerId]);
        cleared++;
      } else {
        skipped++;
      }
    });

    App.hideLoading();

    let parts = [];
    if (updated) parts.push(`<strong>${updated}</strong> Azubi mit Landesfachklasse aktualisiert`);
    if (cleared) parts.push(`${cleared} Landesfachklassen entfernt (wieder normale Klasse)`);
    if (skipped) parts.push(`${skipped} unverändert/übersprungen`);
    if (notFound) parts.push(`⚠︎ ${notFound} Azubis nicht gefunden (Nr./BAV-Ident stimmt nicht überein)`);

    this._logImportHistorie({ typ: 'lfk', zeilen: data.length, aktualisiert: updated,
      uebersprungen: skipped + cleared, fehler: notFound,
      details: notFound ? [{ fehler: notFound + ' Azubi nicht gefunden (Nr./BAV-Ident)', art: 'fehler' }] : [] });
    App.openModal('LFK-Import abgeschlossen', `
      <div style="font-size:14px;line-height:2">${parts.map(s => `<div>✓ ${s}</div>`).join('')}</div>
    `, `<button class="btn btn-primary" onclick="App.closeModal();Views.importView()">OK</button>`);
    document.getElementById('lfkImportPreview').innerHTML = '';
    } catch(e) {
      console.error('doImportLFK:', e);
      App.toast('Import fehlgeschlagen: ' + (e.message || e), 'error');
    } finally {
      App.hideLoading();
    }
  },

  // ═══════════════════════════════════════════
  //  AUSBILDER-IMPORT
  // ═══════════════════════════════════════════
  handleAusbilderFile(file) {
    if (!file) return;
    if (!_validateFile(file, { extensions: ['csv','txt','xlsx','xls'], maxSize: 50*1024*1024 })) return;
    const ext = file.name.split('.').pop().toLowerCase();

    const process = (data, fields) => {
      if (!data.length) return App.toast('Datei ist leer', 'error');
      // Auto-map columns
      const patterns = {
        betriebsnummer: ['betriebsnummer','betriebsnr','betriebs-nr','bnr'],
        betriebsname: ['betriebsname','betrieb','firma','ausbildungsstaette','ausbildungsstätte','name betrieb'],
        betrieb_ort: ['betrieb-ort','betriebsort','ort'],
        nachname: ['nachname','name','familienname','ausbilder-nachname','ausbilder nachname'],
        vorname: ['vorname','vname','ausbilder-vorname','ausbilder vorname'],
        telefon: ['telefon','tel','phone','ausbilder-tel'],
        email: ['email','e-mail','mail','ausbilder-email'],
        mobil: ['mobil','handy','mobiltelefon','ausbilder-mobil'],
        funktion: ['funktion','rolle','position','tätigkeit','taetigkeit','ausbilder-funktion']
      };
      const bestMatch = (key) => {
        const pats = patterns[key] || [];
        for (const f of fields) {
          const fl = f.toLowerCase().trim();
          if (pats.includes(fl)) return f;
        }
        for (const f of fields) {
          const fl = f.toLowerCase().trim();
          for (const p of pats) { if (fl.includes(p) || p.includes(fl)) return f; }
        }
        return '';
      };
      const mapFields = ['betriebsnummer','betriebsname','betrieb_ort','nachname','vorname','telefon','email','mobil','funktion'];
      const autoMap = {};
      mapFields.forEach(k => autoMap[k] = bestMatch(k));

      const preview = document.getElementById('ausbilderImportPreview');
      if (!preview) return;
      preview.innerHTML = `<div class="card" style="margin-top:12px">
        <div class="card-header">Ausbilder-Import: Spaltenzuordnung</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">
          ${mapFields.map(k => `<div class="form-group" style="margin:0"><label style="font-size:12px">${k.replace(/_/g,' ')}</label><select class="form-control" id="aumap_${k}" style="font-size:12px"><option value="">– Nicht zuordnen –</option>${fields.map(f=>`<option value="${esc(f)}" ${autoMap[k]===f?'selected':''}>${esc(f)}</option>`).join('')}</select></div>`).join('')}
        </div>
        <div style="overflow:auto;max-height:160px;border:1px solid var(--clr-sand);border-radius:var(--radius);margin-bottom:8px">
          <table class="data-table"><thead><tr>${fields.slice(0,8).map(f=>`<th style="font-size:12px">${esc(f)}</th>`).join('')}</tr></thead><tbody>
          ${data.slice(0,5).map(row=>`<tr>${fields.slice(0,8).map(f=>`<td style="font-size:12px">${esc((row[f]||'').toString().substring(0,30))}</td>`).join('')}</tr>`).join('')}
          </tbody></table>
        </div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">${data.length} Zeilen erkannt</div>
        <button class="btn btn-primary" onclick="ImportHandler.doImportAusbilder(window._ausbilderImportData)">Ausbilder importieren</button>
        <button class="btn btn-secondary" onclick="document.getElementById('ausbilderImportPreview').innerHTML=''">Abbrechen</button>
      </div>`;
      window._ausbilderImportData = data;
    };

    if (ext === 'csv' || ext === 'txt') {
      const reader = new FileReader();
      reader.onload = e => {
        const result = Papa.parse(e.target.result, { header: true, skipEmptyLines: true, encoding: 'UTF-8' });
        process(result.data, result.meta.fields || []);
      };
      reader.readAsText(file, 'UTF-8');
    } else if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onload = e => {
        const wb = XLSX.read(e.target.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        // raw:false – Zahlen (Betriebsnummer, Telefon, PLZ) als Text, sonst wirft .trim()
        const data = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
        const fields = data.length ? Object.keys(data[0]) : [];
        process(data, fields);
      };
      reader.readAsArrayBuffer(file);
    }
  },

  doImportAusbilder(data) {
    try {
    if (!data) return;
    const gm = f => document.getElementById('aumap_' + f)?.value || '';
    const bnrCol = gm('betriebsnummer');
    const bnameCol = gm('betriebsname');
    const bortCol = gm('betrieb_ort');
    const nachCol = gm('nachname');
    const vorCol = gm('vorname');
    const telCol = gm('telefon');
    const emailCol = gm('email');
    const mobilCol = gm('mobil');
    const funkCol = gm('funktion');

    if (!nachCol && !vorCol) return App.toast('Mindestens Nachname oder Vorname muss zugeordnet sein', 'error');
    if (!bnrCol && !bnameCol) return App.toast('Betriebsnummer oder Betriebsname muss zugeordnet sein', 'error');

    App.showLoading('Importiere Ausbilder...');
    let imported = 0, updated = 0, skipped = 0, noMatch = 0;

    data.forEach(row => {
      const nachname = String(row[nachCol] ?? '').trim();
      const vorname = String(row[vorCol] ?? '').trim();
      if (!nachname && !vorname) { skipped++; return; }

      // Find Betrieb
      const bnr = String(row[bnrCol] ?? '').trim();
      const bname = String(row[bnameCol] ?? '').trim();
      const bort = String(row[bortCol] ?? '').trim();

      let betriebId = null;
      if (bnr) betriebId = App.scalar('SELECT id FROM betriebe WHERE betriebsnummer=?', [bnr]);
      if (!betriebId && bname) {
        if (bort) betriebId = App.scalar('SELECT id FROM betriebe WHERE name=? AND ort=?', [bname, bort]);
        if (!betriebId) betriebId = App.scalar('SELECT id FROM betriebe WHERE name=?', [bname]);
      }
      if (!betriebId) { noMatch++; return; }

      const telefon = String(row[telCol] ?? '').trim();
      const email = String(row[emailCol] ?? '').trim();
      const mobil = String(row[mobilCol] ?? '').trim();
      const funktion = String(row[funkCol] ?? '').trim();

      // Duplikat-Prüfung
      const existing = App.query('SELECT * FROM ausbilder WHERE betrieb_id=? AND nachname=? AND vorname=?', [betriebId, nachname, vorname])[0];
      if (existing) {
        // Update if new data
        const changes = [];
        if (telefon && telefon !== existing.telefon) changes.push(['telefon', telefon]);
        if (email && email !== existing.email) changes.push(['email', email]);
        if (mobil && mobil !== existing.mobil) changes.push(['mobil', mobil]);
        if (funktion && funktion !== existing.funktion) changes.push(['funktion', funktion]);
        if (changes.length) {
          changes.forEach(([f, v]) => App.run(`UPDATE ausbilder SET ${f}=? WHERE id=?`, [v, existing.id]));
          updated++;
        } else { skipped++; }
        return;
      }

      App.run('INSERT INTO ausbilder (betrieb_id,nachname,vorname,telefon,email,mobil,funktion) VALUES (?,?,?,?,?,?,?)',
        [betriebId, nachname, vorname, telefon, email, mobil, funktion]);
      imported++;
    });

    App.hideLoading();
    let parts = [];
    if (imported) parts.push(`<strong>${imported}</strong> Ausbilder importiert`);
    if (updated) parts.push(`<strong>${updated}</strong> Ausbilder aktualisiert`);
    if (skipped) parts.push(`${skipped} unverändert/übersprungen`);
    if (noMatch) parts.push(`${noMatch} Betriebe nicht gefunden`);

    this._logImportHistorie({ typ: 'ausbilder', zeilen: (data || []).length, neu: imported,
      aktualisiert: typeof updated !== 'undefined' ? updated : 0,
      uebersprungen: typeof skipped !== 'undefined' ? skipped : 0, fehler: 0, details: [] });
    App.openModal('Ausbilder-Import abgeschlossen', `
      <div style="font-size:14px;line-height:2">${parts.map(s => `<div>${s}</div>`).join('')}</div>
    `, `<button class="btn btn-primary" onclick="App.closeModal();Views.importView()">OK</button>`);
    const preview = document.getElementById('ausbilderImportPreview');
    if (preview) preview.innerHTML = '';
    } catch(e) {
      console.error('doImportAusbilder:', e);
      App.toast('Import fehlgeschlagen: ' + (e.message || e), 'error');
    } finally {
      App.hideLoading();
    }
  },

  deleteAllJahrgang() {
    const jahrgaenge = App.query('SELECT j.*, (SELECT COUNT(*) FROM schueler s WHERE s.jahrgang_id=j.id) AS n FROM abschlussjahrgaenge j ORDER BY j.jahr DESC');
    App.openModal('Jahrgang komplett löschen', `
      <p style="font-size:13px;margin-bottom:12px">Alle Azubis eines Jahrgangs samt Kontrollergebnissen, Wiedervorlagen, Kalenderwochen, Phasen und Bemerkungen <strong>endgültig</strong> löschen – z.B. vor einem Neu-Import. Termine bleiben bestehen. Für ein Archiv mit Rückholung: Wartung → Datenbank-Tools → „Jahrgang mit Archiv löschen“.</p>
      <div class="form-group"><label>Jahrgang</label><select class="form-control" id="mDelJG">
        ${jahrgaenge.map(j => `<option value="${j.id}">${esc(j.bezeichnung)} (${j.n} Azubis)</option>`).join('')}
      </select></div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-danger" onclick="ImportHandler.doDeleteAllJahrgang()">Endgültig löschen</button>`);
  },
  async doDeleteAllJahrgang() {
    const jg = parseInt(document.getElementById('mDelJG')?.value);
    if (!jg) return App.toast('Bitte einen Jahrgang wählen', 'warning');
    const jgName = App.scalar('SELECT bezeichnung FROM abschlussjahrgaenge WHERE id=?', [jg]);
    const count = App.scalar('SELECT COUNT(*) FROM schueler WHERE jahrgang_id=?', [jg]) || 0;
    if (!count) return App.toast('Keine Azubis zum Löschen', 'warning');
    if (!(await App.confirm(`Wirklich ALLE ${count} Azubis im Jahrgang "${jgName}" löschen?\n\nDies löscht auch zugehörige Kontrollergebnisse und Wiedervorlagen.\n\nDanach kann die CSV neu importiert werden.`, { titel: 'Jahrgang löschen', ok: 'Alle löschen', gefaehrlich: true }))) return;
    App.closeModal();
    // Über die zentralen Kaskaden löschen: die frühere Aufzählung ließ
    // kw_status, Snapshots, Phasen, Bemerkungen und Dateien verwaist zurück –
    // diese verfälschten anschließend die Mängelcode-Statistik im Jahresbericht.
    // Termine NICHT löschen: kontrolltermine.jahrgang_id ist nur der Jahrgang
    // der ersten Klasse – am Termin hängen Ergebnisse anderer Jahrgänge.
    // Die Azubi-Kaskade entfernt deren Ergebnisse und Einzel-Zuordnungen.
    App.query('SELECT id FROM schueler WHERE jahrgang_id=?', [jg]).forEach(x => App.deleteSchuelerKaskade(x.id));
    App.query('SELECT id FROM klassen WHERE jahrgang_id=?', [jg]).forEach(k => App.deleteKlasseKaskade(k.id));
    App.toast(`${count} Azubis + zugehörige Daten gelöscht. CSV kann neu importiert werden.`, 'success');
    try { SchuelerView.render(); } catch(e) {}
  },
};
