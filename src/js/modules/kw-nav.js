const KWNav = {
  CODES: ['A','B','C','D','E','F','G','H','I'],
  CODE_LABELS: {A:'Unterschr. Azubi',B:'Unterschr. Ausbilder',C:'BS-/ÜBA-Themen',D:'Wetter',E:'Lückenhaft',F:'Berichte fehlen',G:'Datum/KW',H:'Fehltage',I:'Sonstiges'},
  activePopover: null,
  _selectedCells: new Set(),
  _anchorCell: null,

  focusCell(cell, e) {
    if (e && e.shiftKey && this._anchorCell) {
      e.preventDefault();
      this._selectRange(this._anchorCell, cell);
      cell.focus();
      return;
    }
    this.clearSelection();
    this._anchorCell = cell;
    cell.focus();
  },

  _selectRange(fromCell, toCell) {
    const cells = this.getAllCells();
    const fromIdx = cells.indexOf(fromCell);
    const toIdx = cells.indexOf(toCell);
    if (fromIdx < 0 || toIdx < 0) return;
    const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx);
    this.clearSelection();
    for (let i = lo; i <= hi; i++) {
      if (!cells[i].classList.contains('kw-inactive')) {
        this._selectedCells.add(cells[i]);
        cells[i].classList.add('kw-selected');
      }
    }
    this._updateSelectionCount();
  },

  _extendSelection(cell) {
    if (!cell || cell.classList.contains('kw-inactive')) return;
    this._selectedCells.add(cell);
    cell.classList.add('kw-selected');
    this._updateSelectionCount();
  },

  clearSelection() {
    this._selectedCells.forEach(c => c.classList.remove('kw-selected'));
    this._selectedCells.clear();
    const badge = document.getElementById('kwSelCount');
    if (badge) badge.style.display = 'none';
  },

  _updateSelectionCount() {
    let badge = document.getElementById('kwSelCount');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'kwSelCount';
      badge.style.cssText = 'position:fixed;bottom:20px;right:20px;background:var(--clr-forest);color:var(--clr-white);padding:8px 16px;border-radius:var(--radius);font-size:13px;font-weight:700;z-index:999;box-shadow:0 4px 12px rgba(0,0,0,0.2)';
      document.body.appendChild(badge);
    }
    const n = this._selectedCells.size;
    if (n > 0) {
      badge.innerHTML = `${n} KW${n > 1 ? 's' : ''} ausgewählt <span style="opacity:0.7;font-weight:400;margin-left:8px">Taste drücken zum Bearbeiten · Esc = Abwählen</span>`;
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  },

  _getSelectedOrFocused() {
    if (this._selectedCells.size > 0) return [...this._selectedCells];
    const cell = document.activeElement;
    if (cell && cell.classList.contains('kw-cell') && cell.dataset.ke) return [cell];
    return [];
  },

  _bulkToggleCode(cells, code) {
    if (!cells.length) return;
    const addToAll = !cells.every(c => (c.dataset.codes || '').split(',').includes(code));
    // Vorher- UND Nachher-Zustand JETZT einfrieren (nicht erst im Redo-Closure lesen —
    // nach Re-Render sind die Zell-Referenzen detached mit veralteten dataset-Werten)
    const undoData = cells.map(c => {
      const oldCodes = c.dataset.codes || '';
      let codes = oldCodes.split(',').filter(Boolean);
      if (addToAll) { if (!codes.includes(code)) { codes.push(code); codes.sort(); } }
      else { codes = codes.filter(x => x !== code); }
      return { keId: +c.dataset.ke, aj: +c.dataset.aj, kw: +c.dataset.kw, sid: +c.dataset.sid,
               oldCodes, newCodes: codes.join(','), fehltage: +c.dataset.fehltage || 0 };
    });
    cells.forEach((c, i) => {
      const d = undoData[i];
      this.persistCodes(d.keId, d.aj, d.kw, d.newCodes, d.fehltage, d.sid);
      this.updateCellVisual(c, d.newCodes, d.fehltage);
    });
    UndoManager.push(`${cells.length} KWs ${addToAll ? '+' : '−'}${code}`,
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.oldCodes, d.fehltage, d.sid)); KontrolleHandler.renderSchueler(); },
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.newCodes, d.fehltage, d.sid)); KontrolleHandler.renderSchueler(); }
    );
    this.showFeedback(cells[0], `${cells.length}× ${addToAll ? '+' : '−'}${code}`);
  },

  _bulkSetFehltage(cells, val) {
    const undoData = cells.map(c => {
      let codes = (c.dataset.codes || '').split(',').filter(Boolean);
      if (val > 0 && !codes.includes('H')) { codes.push('H'); codes.sort(); }
      if (val === 0) codes = codes.filter(x => x !== 'H');
      return { keId: +c.dataset.ke, aj: +c.dataset.aj, kw: +c.dataset.kw, sid: +c.dataset.sid,
               oldCodes: c.dataset.codes || '', oldFehl: +c.dataset.fehltage || 0, newCodes: codes.join(',') };
    });
    cells.forEach((c, i) => {
      const d = undoData[i];
      this.persistCodes(d.keId, d.aj, d.kw, d.newCodes, val, d.sid);
      this.updateCellVisual(c, d.newCodes, val);
    });
    UndoManager.push(`${cells.length} KWs H:${val}`,
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.oldCodes, d.oldFehl, d.sid)); KontrolleHandler.renderSchueler(); },
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.newCodes, val, d.sid)); KontrolleHandler.renderSchueler(); }
    );
    this.showFeedback(cells[0], `${cells.length}× H:${val}`);
  },

  _bulkClear(cells) {
    // Ein aggregierter Undo-Eintrag statt N einzelne
    const undoData = cells.map(c => ({ keId: +c.dataset.ke, aj: +c.dataset.aj, kw: +c.dataset.kw, sid: +c.dataset.sid,
      oldCodes: c.dataset.codes || '', oldFehl: +c.dataset.fehltage || 0 }));
    cells.forEach(c => this.clearCell(c, true)); // skipUndo=true
    UndoManager.push(`${cells.length} KWs geleert`,
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.oldCodes, d.oldFehl, d.sid)); KontrolleHandler.renderSchueler(); },
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, '', 0, d.sid)); KontrolleHandler.renderSchueler(); }
    );
    this.showFeedback(cells[0], `${cells.length}× gelöscht`);
  },

  _bulkOk(cells) {
    const undoData = cells.map(c => ({ keId: +c.dataset.ke, aj: +c.dataset.aj, kw: +c.dataset.kw, sid: +c.dataset.sid,
      oldCodes: c.dataset.codes || '', oldFehl: +c.dataset.fehltage || 0 }));
    cells.forEach(c => {
      // keepGeprueft=true: geprueft=1 setzen statt Zeile löschen
      this.persistCodes(+c.dataset.ke, +c.dataset.aj, +c.dataset.kw, '', 0, +c.dataset.sid, true);
      this.updateCellVisual(c, '', 0);
      c.classList.add('kw-ok', 'kw-session');
      c.classList.remove('kw-issue');
    });
    UndoManager.push(`${cells.length} KWs ✓ OK`,
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, d.oldCodes, d.oldFehl, d.sid)); KontrolleHandler.renderSchueler(); },
      () => { undoData.forEach(d => this.persistCodes(d.keId, d.aj, d.kw, '', 0, d.sid, true)); KontrolleHandler.renderSchueler(); }
    );
    this.showFeedback(cells[0], `${cells.length}× ✓ OK`);
  },

  // Einzelzelle mit Undo-Eintrag schreiben (für O / 1-5 / 0 / Fehltage-Popover)
  _setCellMitUndo(cell, codesStr, fehltage, label, keepGeprueft) {
    const keId = parseInt(cell.dataset.ke);
    const aj = parseInt(cell.dataset.aj);
    const kw = parseInt(cell.dataset.kw);
    const sid = parseInt(cell.dataset.sid);
    const oldCodes = cell.dataset.codes || '';
    const oldFehl = parseInt(cell.dataset.fehltage) || 0;
    if (oldCodes !== codesStr || oldFehl !== fehltage || keepGeprueft) {
      UndoManager.push(`KW ${kw} ${label}${this._azubiKurz(sid)}`,
        () => { this.persistCodes(keId, aj, kw, oldCodes, oldFehl, sid); KontrolleHandler.renderSchueler(); },
        () => { this.persistCodes(keId, aj, kw, codesStr, fehltage, sid, !!keepGeprueft); KontrolleHandler.renderSchueler(); }
      );
    }
    this.persistCodes(keId, aj, kw, codesStr, fehltage, sid, !!keepGeprueft);
    this.updateCellVisual(cell, codesStr, fehltage);
  },

  // Get all navigable cells in order
  getAllCells() {
    return Array.from(document.querySelectorAll('.kw-cell[tabindex="0"]'));
  },

  // Find neighbor cell for arrow nav. Das Raster besteht aus Zeilen mit je
  // 13 Wochen (.kw-grid); eine Zeile eines Ausbildungsjahres beginnt mit der KW
  // des Ausbildungsbeginns, die letzte kann kürzer sein. Links/rechts laufen
  // in Rasterreihenfolge über Zeilen- und Jahresgrenzen (inaktive Wochen
  // werden übersprungen), hoch/runter bleiben in der Spalte.
  navigate(cell, direction) {
    let target = null;
    if (direction === 'left' || direction === 'right') {
      const alle = this.getAllCells();
      const idx = alle.indexOf(cell);
      if (idx >= 0) target = alle[idx + (direction === 'right' ? 1 : -1)] || null;
    } else {
      const zeilen = Array.from(document.querySelectorAll('.kw-grid'));
      const col = parseInt(cell.dataset.col) || 0;
      const schritt = direction === 'down' ? 1 : -1;
      for (let i = zeilen.indexOf(cell.parentElement) + schritt; i >= 0 && i < zeilen.length && !target; i += schritt) {
        const aktive = Array.from(zeilen[i].querySelectorAll('.kw-cell[tabindex="0"]'));
        if (!aktive.length) continue;
        // dieselbe Spalte, sonst die nächstgelegene aktive Woche der Zeile
        target = aktive.reduce((best, c) => Math.abs((parseInt(c.dataset.col) || 0) - col) < Math.abs((parseInt(best.dataset.col) || 0) - col) ? c : best, aktive[0]);
      }
    }
    if (target) target.focus();
    return target || null;
  },

  // Toggle a code on the focused cell (A-G, I)
  toggleCode(cell, code) {
    const keId = parseInt(cell.dataset.ke);
    const aj = parseInt(cell.dataset.aj);
    const kw = parseInt(cell.dataset.kw);
    const sid = parseInt(cell.dataset.sid); // im Closure einfrieren — currentIndex kann sich ändern!
    const oldCodes = cell.dataset.codes || '';
    const fehltage = parseInt(cell.dataset.fehltage) || 0;
    let currentCodes = oldCodes.split(',').filter(Boolean);

    const idx = currentCodes.indexOf(code);
    let action;
    if (idx >= 0) {
      currentCodes.splice(idx, 1);
      action = `−${code}`;
    } else {
      currentCodes.push(code);
      currentCodes.sort();
      action = `+${code}`;
    }

    const codesStr = currentCodes.join(',');

    // Push undo
    UndoManager.push(`KW ${kw} ${action}${this._azubiKurz(sid)}`,
      () => { this.persistCodes(keId, aj, kw, oldCodes, fehltage, sid); KontrolleHandler.renderSchueler(); },
      () => { this.persistCodes(keId, aj, kw, codesStr, fehltage, sid); KontrolleHandler.renderSchueler(); }
    );

    this.persistCodes(keId, aj, kw, codesStr, fehltage, sid);
    this.updateCellVisual(cell, codesStr, fehltage);
    this.showFeedback(cell, action);
  },

  // Handle H key: show inline number input for Fehltage – bei Mehrfachauswahl
  // gilt der eingegebene Wert für alle markierten Wochen (wie 1–5 / 0)
  promptFehltage(cell) {
    this.closePopover();
    const kw = parseInt(cell.dataset.kw);
    const currentFehltage = parseInt(cell.dataset.fehltage) || 0;
    const sel = this._getSelectedOrFocused();
    const ziele = sel.length > 1 && sel.includes(cell) ? sel : [cell];
    const mehrere = ziele.length > 1;

    const pop = document.createElement('div');
    pop.className = 'kw-inline-popover';
    pop.innerHTML = `
      <label>Fehltage ${mehrere ? `für ${ziele.length} KWs` : `KW ${kw}`} <span style="font-weight:400;color:var(--clr-text-light)">(ohne Urlaub/Berufsschule)</span>:</label>
      <div style="display:flex;align-items:center;gap:6px;">
        <input type="number" id="kwInlineFehltage" value="${mehrere ? 0 : currentFehltage}" min="0" max="5" autofocus>
        <span style="font-size:12px;color:var(--clr-text-light)">(0–5, Enter bestätigt${mehrere ? ', gilt für alle markierten' : ''})</span>
      </div>
      ${(() => { if (mehrere) return ''; const w = App.wocheArbeitstage(+cell.dataset.sid, +cell.dataset.aj, kw); return w.feiertage.length ? `<div style="font-size:12px;color:var(--clr-amber);margin-top:4px">Diese Woche hat ${w.tage} Arbeitstage – ${esc(App.feiertageText(w.feiertage))}</div>` : ''; })()}
    `;
    cell.appendChild(pop);
    this.activePopover = { element: pop, cell };

    const input = pop.querySelector('input');
    requestAnimationFrame(() => { input.focus(); input.select(); });

    const confirm = () => {
      const val = Math.min(5, Math.max(0, parseInt(input.value) || 0));
      this.closePopover();
      this._fehltageUebernehmen(cell, ziele, val);
      cell.focus();
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); confirm(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.closePopover(); cell.focus(); }
      // Allow number keys, backspace, delete, arrows
      else if (!'0123456789'.includes(e.key) && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab'].includes(e.key)) {
        e.preventDefault();
      }
      e.stopPropagation();
    });
    // Fokusverlust (Klick woanders hin) verwirft die Eingabe — übernommen wird nur mit Enter
    input.addEventListener('blur', () => {
      setTimeout(() => { if (this.activePopover && this.activePopover.element === pop) this.closePopover(); }, 150);
    });
  },

  // Fehltage aus dem H-Popover übernehmen: eine Zelle mit Einzel-Undo oder
  // alle markierten mit einem gesammelten Undo-Eintrag
  // Hinweis bei mehr Fehltagen, als die Woche Arbeitstage hat (Feiertage in Baden-Württemberg).
  // Es wird nichts gekürzt – der Prüfer entscheidet; die Meldung nennt die Feiertage.
  feiertagHinweis(zellen, val) {
    if (!(val > 0)) return '';
    const zuViel = [];
    (zellen || []).forEach(c => {
      const sid = +c.dataset.sid, aj = +c.dataset.aj, kw = +c.dataset.kw;
      if (!sid) return;
      const w = App.wocheArbeitstage(sid, aj, kw);
      if (val > w.tage) zuViel.push(`KW ${App.kwText ? App.kwText(sid, aj, kw) : kw}: ${w.tage} Arbeitstage (${App.feiertageText(w.feiertage)})`);
    });
    if (!zuViel.length) return '';
    const text = `${val} Fehltage eingetragen, aber ${zuViel.length === 1 ? 'die Woche hat' : zuViel.length + ' Wochen haben'} wegen Feiertagen weniger Arbeitstage – ${zuViel.slice(0, 4).join(' · ')}${zuViel.length > 4 ? ' …' : ''}. Bitte prüfen.`;
    try { App.toast(text, 'warning', 9000); } catch(e) {}
    return text;
  },
  _fehltageUebernehmen(cell, ziele, val) {
    this.feiertagHinweis(ziele.length > 1 ? ziele : [cell], val);
    if (ziele.length > 1) { this._bulkSetFehltage(ziele, val); this.clearSelection(); return; }
    let codes = (cell.dataset.codes || '').split(',').filter(Boolean);
    if (val > 0 && !codes.includes('H')) { codes.push('H'); codes.sort(); }
    else if (val === 0) codes = codes.filter(c => c !== 'H');
    this._setCellMitUndo(cell, codes.join(','), val, val > 0 ? `H:${val}` : '−H');
    if (val > 0) this.showFeedback(cell, `H:${val}`);
  },

  closePopover() {
    if (this.activePopover) {
      this.activePopover.element.remove();
      this.activePopover = null;
    }
  },

  // Clear all codes from a cell (skipUndo: bei Bulk-Operationen wird ein aggregierter Eintrag gepusht)
  clearCell(cell, skipUndo) {
    const sid = parseInt(cell.dataset.sid);
    const keId = parseInt(cell.dataset.ke);
    const aj = parseInt(cell.dataset.aj);
    const kw = parseInt(cell.dataset.kw);
    const oldCodes = cell.dataset.codes || '';
    const oldFehltage = parseInt(cell.dataset.fehltage) || 0;

    // Push undo (restore old state)
    if (!skipUndo && (oldCodes || oldFehltage)) {
      // behobene_codes des Vorzustands mit einfrieren – sonst bleibt nach dem
      // Undo derselbe Code gleichzeitig als "offen" UND "behoben" stehen.
      const vorBehoben = (App.query('SELECT behobene_codes FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?',
        [sid, aj, kw])[0]?.behobene_codes) || '';
      UndoManager.push(`KW ${kw} geleert`,
        () => { this.persistCodes(keId, aj, kw, oldCodes, oldFehltage, sid, false, vorBehoben); KontrolleHandler.renderSchueler(); },
        () => { this.persistCodes(keId, aj, kw, '', 0, sid); KontrolleHandler.renderSchueler(); }
      );
    }

    // Clear in kw_status: move current codes to behobene
    const existing = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw]);
    if (existing.length && existing[0].maengel_codes) {
      const oldCodes = existing[0].maengel_codes;
      const prevBehoben = existing[0].behobene_codes ? existing[0].behobene_codes.split(',').filter(Boolean) : [];
      const merged = [...new Set([...prevBehoben, ...oldCodes.split(',').filter(Boolean)])].join(',');
      App.run('UPDATE kw_status SET maengel_codes="", behobene_codes=?, fehltage=0, behoben_bei=? WHERE id=?', [merged, keId, existing[0].id]);
    } else if (existing.length) {
      App.run('DELETE FROM kw_status WHERE id=?', [existing[0].id]);
    }
    // Backward compat: also update kw_maengel
    App.run('DELETE FROM kw_maengel WHERE kontrollergebnis_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [keId, aj, kw]);
    this.updateCellVisual(cell, '', 0);
    this.showFeedback(cell, '✓ Geleert');
  },

  // Persist codes to DB (kw_status = cumulative, kw_maengel = per-session backward compat)
  // sidOpt: Azubi-ID explizit übergeben (aus cell.dataset.sid)! Der Fallback über
  // currentIndex schreibt nach "Nächster Azubi" + Undo auf den FALSCHEN Azubi.
  // keepGeprueft: bei leeren Codes Zeile mit geprueft=1 behalten statt löschen (O-Taste)
  // behobenOverride: setzt behobene_codes exakt auf diesen Wert (für Undo, das
  // den eingefrorenen Vorzustand wiederherstellt). Ohne Angabe werden entfernte
  // Mängel automatisch als "behoben" protokolliert.
  // ── Zustand einer Woche für Undo/Redo (Modal, Sonstiges, „Keine
  //    Beanstandungen") – die Inline-Tasten haben ihr eigenes Undo ──
  kwZustand(sid, aj, kw) {
    const r = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw])[0];
    return r ? { codes: r.maengel_codes || '', fehltage: r.fehltage || 0, behoben: r.behobene_codes || '', geprueft: !!r.geprueft, bemerkung: r.bemerkung || '' }
             : { codes: '', fehltage: 0, behoben: '', geprueft: false, bemerkung: '' };
  },
  kwZustandSetzen(keId, aj, kw, sid, z) {
    this.persistCodes(keId, aj, kw, z.codes, z.fehltage, sid, z.geprueft, z.behoben);
    const da = App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw]);
    if (da) App.run('UPDATE kw_status SET bemerkung=? WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [z.bemerkung || '', sid, aj, kw]);
    else if (z.bemerkung) App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,bemerkung,geprueft,erstellt_bei) VALUES (?,?,?,?,?,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET bemerkung=excluded.bemerkung',
      [sid, aj, kw, z.bemerkung, z.geprueft ? 1 : 0, keId]);
  },
  _azubiKurz(sid) {
    const r = sid ? App.query('SELECT nachname FROM schueler WHERE id=?', [sid])[0] : null;
    return r ? ` – ${r.nachname}` : '';
  },
  pushKWUndo(label, keId, aj, kw, sid, vorher, nachher) {
    UndoManager.push(label + this._azubiKurz(sid),
      () => { this.kwZustandSetzen(keId, aj, kw, sid, vorher); KontrolleHandler.renderSchueler(); },
      () => { this.kwZustandSetzen(keId, aj, kw, sid, nachher); KontrolleHandler.renderSchueler(); });
  },

  persistCodes(keId, aj, kw, codesStr, fehltage, sidOpt, keepGeprueft, behobenOverride) {
    let sid = sidOpt ? parseInt(sidOpt) : null;
    if (!sid) {
      const s = KontrolleHandler.currentSchuelerList[KontrolleHandler.currentIndex];
      sid = s ? s.id : null;
    }

    // ── kw_status (cumulative per student) ──
    if (sid) {
      const existing = App.query('SELECT * FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [sid, aj, kw]);
      const alteCodes = existing.length ? (existing[0].maengel_codes || '').split(',').filter(Boolean) : [];
      if (existing.length) {
        // Entfernte Mängel IMMER als behoben protokollieren – unabhängig davon,
        // ob sie über Entf, "Leeren", das Modal oder die O-Taste verschwinden.
        // Sonst ging die Mängelhistorie je nach Bedienweg verloren.
        const vorher = (existing[0].maengel_codes || '').split(',').filter(Boolean);
        const neu = (codesStr || '').split(',').filter(Boolean);
        const entfernt = vorher.filter(c => !neu.includes(c));
        const prevBehoben = (existing[0].behobene_codes || '').split(',').filter(Boolean);
        const behoben = behobenOverride !== undefined
          ? behobenOverride
          : [...new Set([...prevBehoben, ...entfernt])].join(',');

        if (!codesStr && !fehltage) {
          if (keepGeprueft || behoben) {
            // "Keine Beanstandungen" (O) bzw. behobene Codes: Zeile erhalten
            App.run('UPDATE kw_status SET maengel_codes="", fehltage=0, geprueft=1, behobene_codes=?, behoben_bei=COALESCE(behoben_bei,?) WHERE id=?',
              [behoben, entfernt.length ? keId : null, existing[0].id]);
          } else {
            App.run('DELETE FROM kw_status WHERE id=?', [existing[0].id]);
          }
        } else {
          App.run('UPDATE kw_status SET maengel_codes=?, fehltage=?, geprueft=1, behobene_codes=?, erstellt_bei=COALESCE(erstellt_bei,?) WHERE id=?',
            [codesStr, fehltage, behoben, keId, existing[0].id]);
        }
      } else if (codesStr || fehltage || keepGeprueft) {
        App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft,erstellt_bei) VALUES (?,?,?,?,?,1,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET maengel_codes=excluded.maengel_codes, fehltage=excluded.fehltage, geprueft=1',
          [sid, aj, kw, codesStr, fehltage, keId]);
      }

      // Track this KW as checked in this session
      this.trackSessionKW(keId, aj, kw, sid);
      // Gesamt-Fehltage nachziehen: lief bisher NUR über die Inline-Tasten,
      // nicht über Modal/O-Taste/Leeren -> fehltage_gesamt (und damit das PDF)
      // blieb auf dem alten Wert stehen.
      try { KontrolleHandler.autoUpdateFehltage(sid, keId); } catch(e) {}
      // Automatische Hinweise in der Bemerkung: nur die Codes, die sich in
      // dieser Woche geändert haben (hinzu oder weg)
      const neueCodes = (codesStr || '').split(',').filter(Boolean);
      const betroffen = [...new Set([...alteCodes, ...neueCodes])].filter(c => alteCodes.includes(c) !== neueCodes.includes(c));
      if (betroffen.length) { try { KontrolleHandler.autoHinweiseCodesNachziehen(keId, sid, betroffen); } catch(e) {} }
    }
    // Anzeige „geprüft bis …“ im Azubi-Kopf nachführen
    try { if (KontrolleHandler._geprueftChipAuffrischen) KontrolleHandler._geprueftChipAuffrischen(); } catch(e) {}

    // ── kw_maengel (backward compat per kontrollergebnis) ──
    const exM = App.query('SELECT * FROM kw_maengel WHERE kontrollergebnis_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [keId, aj, kw]);
    if (exM.length) {
      if (!codesStr && !fehltage) App.run('DELETE FROM kw_maengel WHERE id=?', [exM[0].id]);
      else App.run('UPDATE kw_maengel SET maengel_codes=?, fehltage=? WHERE id=?', [codesStr, fehltage, exM[0].id]);
    } else if (codesStr || fehltage) {
      App.run('INSERT INTO kw_maengel (kontrollergebnis_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage) VALUES (?,?,?,?,?) ON CONFLICT(kontrollergebnis_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET maengel_codes=excluded.maengel_codes, fehltage=excluded.fehltage',
        [keId, aj, kw, codesStr, fehltage]);
    }
  },

  // Track session KWs in kontrollergebnisse.geprueft_kws
  // sidOpt optional – ohne Angabe wird der Azubi aus dem Kontrollergebnis
  // abgeleitet. NIEMALS aus currentSchuelerList[currentIndex]: das ist der
  // gerade ANGEZEIGTE Azubi, nicht der bearbeitete (Undo nach Blättern
  // markierte sonst dutzende Wochen beim falschen Azubi als geprüft).
  trackSessionKW(keId, aj, kw, sidOpt) {
    const ke = App.query('SELECT geprueft_kws, schueler_id FROM kontrollergebnisse WHERE id=?', [keId])[0];
    if (!ke) return;
    let data = {};
    try { data = JSON.parse(ke.geprueft_kws || '{}'); } catch(e) {}
    if (!data[aj]) data[aj] = [];

    // School-year KW order: 36-52, then 1-35 (Sortierung je gespeichertem Raster)
    const kwOrder = [];
    for (let i = 36; i <= 53; i++) kwOrder.push(i);   // KW 53 (nur in Jahren mit 53 Wochen) liegt zwischen 52 und 1
    for (let i = 1; i <= 35; i++) kwOrder.push(i);
    if (kwOrder.indexOf(kw) < 0) return;

    const sid = sidOpt ?? ke.schueler_id;
    const s = sid ? { id: sid } : null;
    const newlyFilled = [];

    // Auto-fill: ALLE aktiven Wochen vom Ausbildungsbeginn bis einschließlich
    // der angeklickten Woche als geprüft markieren – in Rasterreihenfolge
    // (Zeilen = Ausbildungsjahre ab dem Beginn laut Stammdaten). Inaktive
    // Wochen (nach dem Ende, Unterbrechung) werden nicht gefüllt.
    let ziele = [{ aj, kw, aktiv: true }];
    if (s) {
      try {
        const info = App.rasterInfo(s.id);
        const zelle = info.map.get(aj + '_' + kw);
        if (zelle) ziele = info.wochen.filter(w => w.pos <= zelle.pos && (w.aktiv || w.pos === zelle.pos));
      } catch(e) {}
    }
    ziele.forEach(z => {
      if (!data[z.aj]) data[z.aj] = [];
      if (data[z.aj].includes(z.kw)) return;
      data[z.aj].push(z.kw);
      newlyFilled.push({ aj: z.aj, kw: z.kw });
      if (!s) return;
      const exists = App.scalar('SELECT COUNT(*) FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [s.id, z.aj, z.kw]);
      if (!exists) {
        App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,maengel_codes,fehltage,geprueft,erstellt_bei) VALUES (?,?,?,"",0,1,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET geprueft=1',
          [s.id, z.aj, z.kw, keId]);
      } else {
        App.run('UPDATE kw_status SET geprueft=1 WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [s.id, z.aj, z.kw]);
      }
    });

    if (newlyFilled.length) {
      // Sort all AJ data
      Object.keys(data).forEach(k => { data[k].sort((a,b) => kwOrder.indexOf(a) - kwOrder.indexOf(b)); });
      App.run('UPDATE kontrollergebnisse SET geprueft_kws=? WHERE id=?', [JSON.stringify(data), keId]);

      // Live visual update: turn newly filled cells green
      newlyFilled.forEach(({aj: fillAJ, kw: fillKW}) => {
        const cell = document.querySelector(`.kw-cell[data-aj="${fillAJ}"][data-kw="${fillKW}"]`);
        if (cell && !cell.classList.contains('kw-issue') && !cell.classList.contains('kw-behoben')) {
          cell.classList.add('kw-session');
          if (!cell.dataset.codes) cell.classList.add('kw-ok');
        }
      });
      if (typeof KontrolleHandler !== 'undefined' && KontrolleHandler._geprueftChipAuffrischen) KontrolleHandler._geprueftChipAuffrischen();
      // Bei größeren Sprüngen kurz sagen, was passiert ist (nur einmal pro Sitzung/Azubi nötig)
      if (newlyFilled.length >= 8 && typeof App !== 'undefined' && App.toast) {
        const ajs = [...new Set(newlyFilled.map(x => s ? App.jahrNr(s.id, x.aj, x.kw) : x.aj))].sort();
        App.toast(`${newlyFilled.length} Wochen bis KW ${kw} automatisch als geprüft markiert` + (ajs.length > 1 ? ` (${ajs.length} Ausbildungsjahre)` : ''), 'info');
      }
    }
  },

  // KW-Liste für Beschriftungen: je Ausbildungsjahr (Zeile im Raster, ab dem
  // Ausbildungsbeginn), zusammenhängende Wochen in Rasterreihenfolge als
  // Bereich – „AJ2/KW40–45 · AJ3/KW3“
  _kwListe(ziele) {
    const proJahr = new Map();
    ziele.forEach(z => {
      // ohne Raster des Azubis: Schuljahres-Reihenfolge (KW 53 zwischen 52 und 1)
      let nr = z.aj, pos = z.aj * 52 + App._kwSI(z.kw);
      if (z.sid) {
        try {
          const zelle = App.rasterInfo(z.sid).map.get(z.aj + '_' + z.kw);
          if (zelle) { nr = zelle.jahr; pos = zelle.pos; } else nr = App.jahrNr(z.sid, z.aj, z.kw);
        } catch(e) {}
      }
      if (!proJahr.has(nr)) proJahr.set(nr, new Map());
      proJahr.get(nr).set(pos, z.sid ? App.kwText(z.sid, z.aj, z.kw) : z.kw);
    });
    return [...proJahr.keys()].sort((a, b) => a - b).map(nr => {
      const wochen = [...proJahr.get(nr).entries()].sort((a, b) => a[0] - b[0]);
      const teile = [];
      let start = null, ende = null, prev = null;
      wochen.forEach(([pos, kw]) => {
        if (start === null) { start = ende = kw; prev = pos; return; }
        if (pos - prev <= 1) { ende = kw; prev = pos; return; }
        teile.push(start === ende ? `${start}` : `${start}–${ende}`);
        start = ende = kw; prev = pos;
      });
      if (start !== null) teile.push(start === ende ? `${start}` : `${start}–${ende}`);
      return `AJ${nr}/KW${teile.join(', ')}`;
    }).join(' · ');
  },

  // Sonstiges (I) mit Bemerkung + Textbausteinen – für die fokussierte Zelle
  // oder, bei Mehrfachauswahl (Shift+Klick / Shift+Pfeil), für ALLE markierten
  // Wochen gleichzeitig: gleiche Bemerkung je Woche, ein Undo-Eintrag, ein
  // Eintrag in der Bemerkung des Ergebnisses (vorher galt die Taste I nur
  // für die eine Zelle, die Auswahl wurde übergangen)
  openSonstigesModal(cell) {
    this.closePopover();
    const sel = this._getSelectedOrFocused();
    const cells = sel.length > 1 && sel.includes(cell) ? sel : [cell];
    const ziele = cells.map(c => ({ keId: parseInt(c.dataset.ke), aj: parseInt(c.dataset.aj), kw: parseInt(c.dataset.kw), sid: parseInt(c.dataset.sid), codes: c.dataset.codes || '' }));
    const { keId, aj, kw, sid } = ziele[0];
    const hasI = ziele.every(z => z.codes.split(',').includes('I'));
    this._sonstigesZiele = ziele;

    // Bestehende Bemerkung: bei mehreren Wochen nur, wenn alle dieselbe tragen
    const bems = ziele.map(z => App.scalar('SELECT bemerkung FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [z.sid, z.aj, z.kw]) || '');
    const existingBem = bems.every(b => b === bems[0]) ? bems[0] : '';
    const mehrere = ziele.length > 1;
    const liste = this._kwListe(ziele);

    // Load Textbausteine from settings
    const bausteine = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');

    App.openModal(mehrere ? `${ziele.length} KWs – Sonstiges (I)` : `KW ${kw} – Sonstiges (I)`, `
      ${mehrere ? `<div style="margin-bottom:10px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px">Gilt für <strong>${ziele.length} markierte Wochen</strong>: ${esc(liste)}${bems.some(b => b && b !== existingBem) ? ' – <span style="color:var(--clr-amber)">vorhandene, unterschiedliche Bemerkungen werden ersetzt</span>' : ''}</div>` : ''}
      <div style="margin-bottom:10px">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="sonstI" ${hasI ? 'checked' : ''} style="accent-color:var(--clr-forest)">
          <strong>I – Sonstiges</strong> als Beanstandung markieren <span style="font-size:12px;color:var(--clr-text-light)">(Hinweis – keine Zulassungsvoraussetzung; sperrt die Zulassung nicht)</span>
        </label>
      </div>
      <div class="form-group">
        <label>Bemerkung zu ${mehrere ? 'allen markierten Wochen' : 'KW ' + kw}</label>
        <textarea class="form-control" id="sonstBem" rows="3" style="font-size:12px" placeholder="Freitext-Bemerkung zur KW…">${esc(existingBem)}</textarea>
      </div>
      ${bausteine.length ? `<div style="margin-bottom:10px">
        <label style="font-size:12px;font-weight:600;color:var(--clr-forest);margin-bottom:4px;display:block">Textbausteine (Klick = einfügen)</label>
        <div style="display:flex;flex-wrap:wrap;gap:4px">
          ${bausteine.map((b, bi) => `<button class="btn btn-sm btn-secondary" style="font-size:12px;padding:3px 8px" onclick="bausteinInsert('sonstBem',${bi})" title="${esc(b)}">${esc(b.length > 30 ? b.substring(0, 28) + '…' : b)}</button>`).join('')}
        </div>
      </div>` : `<div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
        Keine Textbausteine definiert – <a href="#" onclick="App.closeModal();App.uSet('einst_tab','regeln');App.navigate('einstellungen');return false" style="color:var(--clr-forest)">In Einstellungen anlegen</a>
      </div>`}
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-primary" onclick="KWNav.saveSonstiges(${keId},${aj},${kw},${sid})">Speichern</button>`);
    setTimeout(() => document.getElementById('sonstBem')?.focus(), 100);
  },

  // Speichern des Sonstiges-Dialogs: eine Woche oder alle beim Öffnen
  // markierten (`_sonstigesZiele`, nur wenn die erste Woche zum Aufruf passt)
  saveSonstiges(keId, aj, kw, sid) {
    const checked = document.getElementById('sonstI')?.checked;
    const bem = document.getElementById('sonstBem')?.value?.trim() || '';
    const merk = this._sonstigesZiele;
    const ziele = merk && merk.length > 1 && merk[0].keId === keId && merk[0].aj === aj && merk[0].kw === kw
      ? merk.map(z => ({ keId: z.keId, aj: z.aj, kw: z.kw, sid: z.sid })) : [{ keId, aj, kw, sid }];
    this._sonstigesZiele = null;
    const vorher = ziele.map(z => this.kwZustand(z.sid, z.aj, z.kw));
    ziele.forEach(z => this._sonstigesAnwenden(z, checked, bem));
    const nachher = ziele.map(z => this.kwZustand(z.sid, z.aj, z.kw));

    if (ziele.length === 1) this.pushKWUndo(`KW ${kw} Sonstiges`, keId, aj, kw, sid, vorher[0], nachher[0]);
    else UndoManager.push(`${ziele.length} KWs Sonstiges${this._azubiKurz(sid)}`,
      () => { ziele.forEach((z, i) => this.kwZustandSetzen(z.keId, z.aj, z.kw, z.sid, vorher[i])); KontrolleHandler.renderSchueler(); },
      () => { ziele.forEach((z, i) => this.kwZustandSetzen(z.keId, z.aj, z.kw, z.sid, nachher[i])); KontrolleHandler.renderSchueler(); });

    // Einmal in die Bemerkung des Ergebnisses – bei mehreren Wochen mit der
    // Wochenliste als Vorsatz („[AJ2/KW40–45] …“) statt je Woche eine Zeile
    if (bem) {
      const ke = App.query('SELECT bemerkung FROM kontrollergebnisse WHERE id=?', [keId])[0];
      if (ke) {
        const prefix = `[${this._kwListe(ziele)}] `;
        const existingGlobal = ke.bemerkung || '';
        // Don't duplicate if already present
        if (!existingGlobal.includes(prefix + bem)) {
          const newBem = existingGlobal ? existingGlobal + '\n' + prefix + bem : prefix + bem;
          App.run('UPDATE kontrollergebnisse SET bemerkung=? WHERE id=?', [newBem, keId]);
          // Update visible Bemerkung field if present
          const bemField = document.getElementById('keBemerkung');
          if (bemField) bemField.value = newBem;
        }
      }
    }

    App.closeModal();
    const cell = document.querySelector(`.kw-cell[data-ke="${keId}"][data-aj="${aj}"][data-kw="${kw}"]`);
    if (ziele.length > 1) { this.clearSelection(); if (cell) this.showFeedback(cell, `${ziele.length}× ${checked ? '+' : '−'}I`); }
    if (cell) cell.focus();
  },

  // Eine Woche: I-Code setzen/entfernen, Bemerkung in kw_status schreiben
  _sonstigesAnwenden(z, checked, bem) {
    const cell = document.querySelector(`.kw-cell[data-ke="${z.keId}"][data-aj="${z.aj}"][data-kw="${z.kw}"]`);
    const stand = this.kwZustand(z.sid, z.aj, z.kw);
    let codes = (cell ? cell.dataset.codes || '' : stand.codes).split(',').filter(Boolean);
    const hadI = codes.includes('I');
    if (checked && !hadI) codes.push('I');
    else if (!checked && hadI) codes = codes.filter(c => c !== 'I');
    codes.sort();
    const codesStr = codes.join(',');
    const fehltage = cell ? (parseInt(cell.dataset.fehltage) || 0) : stand.fehltage;
    if (cell || checked !== hadI) {
      this.persistCodes(z.keId, z.aj, z.kw, codesStr, fehltage, z.sid);
      if (cell) this.updateCellVisual(cell, codesStr, fehltage);
    }
    const existing = App.query('SELECT id FROM kw_status WHERE schueler_id=? AND ausbildungsjahr=? AND kalenderwoche=?', [z.sid, z.aj, z.kw]);
    if (existing.length) {
      App.run('UPDATE kw_status SET bemerkung=? WHERE id=?', [bem, existing[0].id]);
    } else if (bem) {
      App.run('INSERT INTO kw_status (schueler_id,ausbildungsjahr,kalenderwoche,bemerkung,geprueft,erstellt_bei) VALUES (?,?,?,?,1,?) ON CONFLICT(schueler_id,ausbildungsjahr,kalenderwoche) DO UPDATE SET bemerkung=excluded.bemerkung, geprueft=1',
        [z.sid, z.aj, z.kw, bem, z.keId]);
    }
  },

  // Update cell appearance without full re-render
  updateCellVisual(cell, codesStr, fehltage) {
    cell.dataset.codes = codesStr;
    cell.dataset.fehltage = fehltage || '';
    const kw = cell.dataset.kw;
    const hasCodes = !!codesStr;
    const fehl = parseInt(fehltage) || 0;
    const hasBehoben = cell.dataset.behoben && !hasCodes;
    // Zulassungsmangel rot (auch Wetter D – für alle Pflicht), Hinweis-Code I gelb,
    // H allein kein Mangel – dieselbe Einteilung wie beim Zeichnen des Rasters
    const ke = typeof KontrolleHandler !== 'undefined' && KontrolleHandler._aktuellesKE ? KontrolleHandler._aktuellesKE : null;
    const hasRealMaengel = hasCodes && codesStr.split(',').some(c => c.trim() && c.trim() !== 'H');
    const hasZulMangel = hasCodes && typeof App.istZulassungsMangel === 'function' && App.istZulassungsMangel(codesStr, ke);
    let cls = 'kw-cell';
    if (hasZulMangel) cls += ' kw-issue';
    else if (hasRealMaengel) cls += ' kw-hinweis';
    else if (hasCodes) cls += ' kw-ok';
    else if (hasBehoben) cls += ' kw-behoben';
    if (fehl > 0 && !hasCodes) cls += ' kw-fehltage-only';
    cls += ' kw-session'; // currently being edited = in session
    if (this._selectedCells.has(cell)) cls += ' kw-selected'; // Selektion nicht verlieren
    // Halbes Feld (KW 52 und 53 teilen sich eins) bleibt halb – sonst bräche die Zeile um
    const halb = !!(cell.classList && cell.classList.contains && cell.classList.contains('kw-halb'));
    if (halb) cls += ' kw-halb';
    // Feiertags-Marke der Woche behalten (ging beim Neuzeichnen der Zelle verloren)
    const ft = typeof cell.querySelector === 'function' ? cell.querySelector('.kw-ft') : null;
    const ftHtml = ft ? ft.outerHTML : '';
    cell.className = cls;
    const fehlHtml = fehl > 0 ? `<span class="kw-fehltage">${fehl}</span>` : '';
    // im halben Feld ohne Leerzeichen („ACE“, „FH2“), wie beim Zeichnen des Rasters
    // … und Fehltage stehen dort beim H („H2“) statt als eigene Marke
    const hMitTagen = halb && fehl > 0 && /\bH\b/.test(codesStr);
    const codesRoh = hMitTagen ? codesStr.replace(/\bH\b/, `H${fehl}`) : codesStr;
    const codesText = halb ? codesRoh.replace(/,/g, '') : codesRoh.replace(/,/g, ' ');
    cell.innerHTML = `${ftHtml}<span class="kw-num">${kw}</span>${hasCodes ? `<span class="kw-codes">${codesText}</span>` : ''}${hMitTagen ? '' : fehlHtml}`;
    // Auto-update Fehltage sums
    const sid = parseInt(cell.dataset.sid);
    const keId = parseInt(cell.dataset.ke);
    KontrolleHandler.autoUpdateFehltage(sid, keId);
  },

  // Brief visual feedback on the cell
  showFeedback(cell, text) {
    const fb = document.createElement('div');
    fb.className = 'kw-feedback';
    fb.textContent = text;
    cell.appendChild(fb);
    setTimeout(() => fb.remove(), 800);
  },

  // Global keyboard handler (attached to document)
  handleKeyDown(e) {
    const cell = document.activeElement;
    if (!cell || !cell.classList.contains('kw-cell') || !cell.dataset.ke) return;
    if (typeof KontrolleHandler !== 'undefined' && KontrolleHandler.currentLock) return; // Kollegen-Sperre gilt auch für die Tastatur
    // Don't capture if popover input is focused
    if (this.activePopover && document.activeElement.tagName === 'INPUT') return;

    const key = e.key.toUpperCase();

    // Shift+Arrow: extend selection; Arrow: navigate
    if (['ArrowRight','ArrowLeft','ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const dir = e.key.replace('Arrow','').toLowerCase();
      if (e.shiftKey) {
        if (!this._anchorCell) this._anchorCell = cell;
        if (this._selectedCells.size === 0) { this._selectedCells.add(cell); cell.classList.add('kw-selected'); }
        const next = this.navigate(cell, dir);
        if (next) { this._extendSelection(next); next.focus(); }
      } else {
        this.clearSelection();
        this._anchorCell = null;
        this.navigate(cell, dir);
      }
      return;
    }

    // Tab: move to next cell (default browser behavior + across grids)
    if (e.key === 'Tab') {
      // Let default behavior work for Tab; cells have tabindex
      return;
    }

    // Delete / Backspace: clear cell(s)
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const targets = this._getSelectedOrFocused();
      if (targets.length > 1) { this._bulkClear(targets); this.clearSelection(); }
      else { this.clearCell(cell); }
      return;
    }

    // Space or Enter: open full modal
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      const keId = parseInt(cell.dataset.ke);
      const aj = parseInt(cell.dataset.aj);
      const kw = parseInt(cell.dataset.kw);
      KontrolleHandler.editKW(keId, aj, kw, cell);
      return;
    }

    // Escape: close popover or clear selection
    if (e.key === 'Escape') {
      if (this.activePopover) { this.closePopover(); cell.focus(); e.preventDefault(); }
      else if (this._selectedCells.size > 0) { this.clearSelection(); e.preventDefault(); }
      return;
    }

    // Letter codes A-G: toggle (bulk if selected)
    if ('ABCDEFG'.includes(key)) {
      e.preventDefault();
      const targets = this._getSelectedOrFocused();
      if (targets.length > 1) { this._bulkToggleCode(targets, key); }
      else { this.toggleCode(cell, key); }
      return;
    }

    // I: open Sonstiges modal with Bemerkung + Textbausteine
    if (key === 'I') {
      e.preventDefault();
      this.openSonstigesModal(cell);
      return;
    }

    // H: open Fehltage input
    if (key === 'H') {
      e.preventDefault();
      this.promptFehltage(cell);
      return;
    }

    // O: "Keine Beanstandungen" (bulk if selected)
    if (key === 'O') {
      e.preventDefault();
      const targets = this._getSelectedOrFocused();
      if (targets.length > 1) { this._bulkOk(targets); this.clearSelection(); }
      else {
        // keepGeprueft=true: geprueft-Zeile bleibt erhalten (kein DELETE)
        this._setCellMitUndo(cell, '', 0, '✓ OK', true);
        cell.classList.add('kw-ok', 'kw-session');
        cell.classList.remove('kw-issue');
        this.showFeedback(cell, '✓ OK');
      }
      return;
    }

    // Number keys 1-5 as shortcut for H (Fehltage) — bulk if selected
    if ('12345'.includes(e.key) && !this.activePopover) {
      e.preventDefault();
      const val = parseInt(e.key);
      const targets = this._getSelectedOrFocused();
      this.feiertagHinweis(targets.length > 1 ? targets : [cell], val);
      if (targets.length > 1) { this._bulkSetFehltage(targets, val); this.clearSelection(); }
      else {
        let currentCodes = (cell.dataset.codes || '').split(',').filter(Boolean);
        if (!currentCodes.includes('H')) { currentCodes.push('H'); currentCodes.sort(); }
        this._setCellMitUndo(cell, currentCodes.join(','), val, `H:${val}`);
        this.showFeedback(cell, `H:${val}`);
      }
      return;
    }

    // 0: remove Fehltage — bulk if selected
    if (e.key === '0' && !this.activePopover) {
      e.preventDefault();
      const targets = this._getSelectedOrFocused();
      if (targets.length > 1) { this._bulkSetFehltage(targets, 0); this.clearSelection(); }
      else {
        const currentCodes = (cell.dataset.codes || '').split(',').filter(c => c && c !== 'H');
        this._setCellMitUndo(cell, currentCodes.join(','), 0, '−H');
        this.showFeedback(cell, '−H');
      }
      return;
    }
  }
};
