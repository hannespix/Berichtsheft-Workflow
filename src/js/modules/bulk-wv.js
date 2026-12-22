const BulkWV = {
  getSelected() { return [...document.querySelectorAll('.chk-wv:checked')].map(c => parseInt(c.value)); },
  // angezeigte Zeilen in Anzeige-Reihenfolge (Filter und Suche blenden per style.display aus)
  _sichtbar() { return [...document.querySelectorAll('#wvTableBody tr[data-id]')].filter(tr => tr.style.display !== 'none'); },
  toggleAll(checked) { this._sichtbar().forEach(tr => { const c = tr.querySelector('.chk-wv'); if (c) c.checked = checked; }); this._letzte = null; this.updateBar(); },
  deselectAll() { document.querySelectorAll('.chk-wv').forEach(c => c.checked = false); this._letzte = null; this.updateBar(); },
  // Häkchen am Gruppenkopf: alle angezeigten Zeilen der Gruppe
  gruppeWaehlen(key, an) {
    this._sichtbar().filter(tr => (tr.dataset.gruppe || '') === String(key || '')).forEach(tr => { const c = tr.querySelector('.chk-wv'); if (c) c.checked = !!an; });
    this._letzte = null; this.updateBar();
  },
  // Umschalt+Klick: Bereich zwischen dem zuletzt angeklickten und diesem Häkchen (nur angezeigte Zeilen)
  _letzte: null,
  klick(ev, chk) {
    const id = parseInt(chk.value);
    if (ev && ev.shiftKey && this._letzte != null && this._letzte !== id) {
      const zeilen = this._sichtbar();
      const a = zeilen.findIndex(tr => Number(tr.dataset.id) === this._letzte), b = zeilen.findIndex(tr => Number(tr.dataset.id) === id);
      if (a >= 0 && b >= 0) zeilen.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(tr => { const c = tr.querySelector('.chk-wv'); if (c) c.checked = chk.checked; });
    }
    this._letzte = id;
  },
  // Leiste, Zeilenmarkierung, Kopf- und Gruppen-Häkchen nachführen
  updateBar() {
    const ids = this.getSelected();
    const bar = document.getElementById('bulkBarWV');
    const zahl = document.getElementById('bulkCountWV');
    if (zahl) zahl.textContent = ids.length;
    if (bar) bar.style.display = ids.length > 0 ? 'flex' : 'none';
    const sicht = this._sichtbar();
    const an = (tr) => { const c = tr.querySelector('.chk-wv'); return !!(c && c.checked); };
    document.querySelectorAll('#wvTableBody tr[data-id]').forEach(tr => tr.classList.toggle('wv-gewaehlt', an(tr)));
    const alle = document.getElementById('chkAllWV');
    if (alle) { const n = sicht.filter(an).length; alle.checked = n > 0 && n === sicht.length; alle.indeterminate = n > 0 && n < sicht.length; }
    document.querySelectorAll('.wv-gruppe-chk').forEach(g => {
      const zeilen = sicht.filter(tr => (tr.dataset.gruppe || '') === (g.dataset.gruppe || ''));
      const n = zeilen.filter(an).length;
      g.checked = n > 0 && n === zeilen.length; g.indeterminate = n > 0 && n < zeilen.length;
    });
  },
  // Sammel-Erinnerung je Betrieb – nur für die angehakten (noch offenen) Wiedervorlagen
  erinnerungSelected() {
    const ids = this.getSelected();
    if (!ids.length) return;
    Workflows.sammelErinnerung(false, ids);
  },
  erledigtSelected() {
    const ids = this.getSelected();
    if (!ids.length) return;
    App.openModal(`${ids.length} Wiedervorlagen als erledigt markieren`, `
      <div class="form-group"><label>Erledigungsdatum</label><input type="date" class="form-control" id="mBulkWVDatum" value="${todayStr()}"></div>
      <div class="form-group"><label>Bemerkung (optional)</label><textarea class="form-control" id="mBulkWVBem" rows="2"></textarea></div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-success" onclick="BulkWV.doErledigt()">Erledigt (${ids.length})</button>`);
  },
  doErledigt() {
    const ids = this.getSelected();
    const datum = document.getElementById('mBulkWVDatum').value;
    if (!datum) return App.toast('Bitte ein Erledigt-Datum angeben', 'warning');
    const bem = document.getElementById('mBulkWVBem').value.trim();
    // Schon erledigte behalten ihr Datum und ihren Nachweis
    const ph = ids.map(() => '?').join(',');
    const offen = App.query(`SELECT id FROM wiedervorlagen WHERE id IN (${ph}) AND status != 'erledigt'`, ids).map(r => r.id);
    offen.forEach(id => App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung=?, geaendert_am=datetime('now','localtime') WHERE id=?", [datum, bem, id]));
    App.closeModal();
    App.toast(`${offen.length} Wiedervorlage${offen.length === 1 ? '' : 'n'} erledigt${ids.length > offen.length ? ` · ${ids.length - offen.length} waren es schon und bleiben unverändert` : ''}`, 'success');
    ids.forEach(id => WiedervorlagenHandler._soeben.add(Number(id)));
    Views.wiedervorlagen();
  },
  // Erledigte der Auswahl wieder öffnen (versehentlich erledigt) – Frist
  // bleibt, als behoben markierte Wochen werden wieder offene Mängel
  async wiederOeffnenSelected() {
    const ids = this.getSelected();
    if (!ids.length) return;
    const ph = ids.map(() => '?').join(',');
    const erledigt = App.query(`SELECT id FROM wiedervorlagen WHERE id IN (${ph}) AND status='erledigt'`, ids).map(r => r.id);
    if (!erledigt.length) return App.toast('In der Auswahl ist keine erledigte Wiedervorlage', 'info');
    if (!(await App.confirm(`${erledigt.length} erledigte Wiedervorlage${erledigt.length === 1 ? '' : 'n'} wieder öffnen?${ids.length > erledigt.length ? `\n• ${ids.length - erledigt.length} der Auswahl sind bereits offen und bleiben unverändert` : ''}\n\nDie Frist bleibt – abgelaufene stehen sofort auf „Überfällig“. Wochen, die beim Erledigen als behoben markiert wurden, werden wieder als offener Mangel geführt.`, { titel: 'Wiedervorlagen wieder öffnen', ok: 'Wieder öffnen' }))) return;
    let n = 0;
    erledigt.forEach(id => { if (WiedervorlagenHandler.doWiederOeffnen(id, { wochen: true, grund: 'Sammelaktion', still: true })) n++; });
    WiedervorlagenHandler._auffrischen(erledigt);
    App.toast(`${n} Wiedervorlage${n === 1 ? '' : 'n'} wieder geöffnet`, 'success');
  },
  extendFrist() {
    const ids = this.getSelected();
    if (!ids.length) return;
    const in2w = addDaysStr(14);
    App.openModal(`${ids.length} Wiedervorlagen – Frist ändern`, `
      <div class="form-group"><label for="mBulkWVFrist">Neue Frist</label><input type="date" class="form-control" id="mBulkWVFrist" value="${in2w}"></div>
      <div style="font-size:12px;color:var(--clr-text-light)">Erledigte Wiedervorlagen der Auswahl bleiben unverändert. „Frist entfernen“ stellt auf „ohne Termin“: die Wiedervorlage bleibt offen, wird aber nicht überfällig.</div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Abbrechen</button>
        <button class="btn btn-secondary" onclick="BulkWV.doExtendFrist(true)">Frist entfernen</button>
        <button class="btn btn-primary" onclick="BulkWV.doExtendFrist()">Frist setzen (${ids.length})</button>`);
  },
  // ohne = true: Frist entfernen (ohne Termin). Erledigte bleiben, wie sie sind –
  // vorher stellte „Frist verlängern“ auch erledigte wieder auf offen.
  doExtendFrist(ohne) {
    const alle = this.getSelected();
    const frist = ohne ? '' : document.getElementById('mBulkWVFrist').value;
    if (!ohne && !frist) return App.toast('Bitte eine neue Frist angeben', 'warning');
    const ph = alle.map(() => '?').join(',');
    const ids = alle.length ? App.query(`SELECT id FROM wiedervorlagen WHERE id IN (${ph}) AND status!='erledigt'`, alle).map(r => r.id) : [];
    const status = frist && frist < todayStr() ? 'ueberfaellig' : 'offen';
    ids.forEach(id => App.run(`UPDATE wiedervorlagen SET frist_datum=?, status='${status}', geaendert_am=datetime('now','localtime') WHERE id=?`, [frist, id]));
    App.closeModal();
    const rest = alle.length - ids.length;
    App.toast(`${ohne ? 'Frist entfernt' : 'Frist gesetzt'} für ${ids.length} Wiedervorlage${ids.length === 1 ? '' : 'n'}${rest ? ` · ${rest} erledigte unverändert` : ''}`, ids.length ? 'success' : 'info');
    ids.forEach(id => WiedervorlagenHandler._soeben.add(Number(id)));
    Views.wiedervorlagen();
  },
  async deleteSelected() {
    const ids = this.getSelected();
    if (!ids.length) return;
    const ph = ids.map(() => '?').join(',');
    const nNot = App.scalar(`SELECT COUNT(*) FROM wiedervorlage_notizen WHERE wiedervorlage_id IN (${ph})`, ids) || 0;
    const nOffen = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen WHERE id IN (${ph}) AND status!='erledigt'`, ids) || 0;
    if (!(await App.confirm(`Wirklich ${ids.length} Wiedervorlage(n) löschen?${nOffen ? `\n• davon ${nOffen} noch offen` : ''}${nNot ? `\n• inkl. ${nNot} Notiz(en)` : ''}\n\nDie Mängel im KW-Raster bleiben bestehen. Erledigte Wiedervorlagen dienen als Nachweis – im Zweifel lieber behalten.`, { titel: 'Wiedervorlagen löschen', ok: 'Löschen', gefaehrlich: true }))) return;
    ids.forEach(id => { App.run('DELETE FROM wiedervorlage_notizen WHERE wiedervorlage_id=?', [id]); App.run('DELETE FROM wiedervorlagen WHERE id=?', [id]); });
    App.toast(`${ids.length} Wiedervorlage(n) gelöscht${nNot ? ` (inkl. ${nNot} Notizen)` : ''}`, 'success');
    Views.wiedervorlagen();
  },
};
