// ═══════════════════════════════════════════════════════════════════
//  Wiederholer: wer einmal zur Abschlussprüfung zugelassen war, legt sein
//  Berichtsheft nicht mehr vor (Vorgabe der Sachbearbeitung, Dez. 2026).
//  Die Regel steht im Kern (App.heftStand); hier ist der Dialog, in dem
//  vermutete Wiederholer mit einem Klick bestätigt werden.
// ═══════════════════════════════════════════════════════════════════
const Wiederholer = {
  // Zeilen des Dialogs: vermutete zuerst, dann die sicher erkannten
  zeilen() {
    const alle = App.query(`SELECT s.*, j.bezeichnung AS jahrgang FROM schueler s
      LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id WHERE s.aktiv=1 ORDER BY s.nachname, s.vorname`);
    const stand = App.heftStand(alle);
    const wv = new Map(App.query("SELECT schueler_id, COUNT(*) AS n FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig') AND COALESCE(art,'')!='beratung_betrieb' GROUP BY schueler_id").map(r => [r.schueler_id, r.n]));
    const mit = alle.map(s => ({ s, st: stand.get(s.id), wv: wv.get(s.id) || 0 }));
    return {
      vermutet: mit.filter(x => x.st.art === 'vermutet'),
      frei: mit.filter(x => x.st.frei),
      pflicht: mit.filter(x => x.st.art === 'hand' && !x.st.frei),
    };
  },
  dialog() {
    const z = this.zeilen();
    const zeile = (x, an) => `<tr>
        <td><input type="checkbox" class="chk-wh" value="${x.s.id}" ${an ? 'checked' : ''} aria-label="${esc(x.s.nachname)}, ${esc(x.s.vorname)} auswählen"></td>
        <td><a href="#" onclick="App.closeModal();AzubiSeite.oeffnen(${x.s.id});return false"><strong>${esc(x.s.nachname)}</strong>, ${esc(x.s.vorname)}</a><div class="wh-leise">${esc(x.s.ausbildungsstaette || '')}</div></td>
        <td>${esc(x.s.jahrgang || '–')}</td>
        <td>${x.s.ausbildungsbeginn ? formatDate(x.s.ausbildungsbeginn) : '–'} – ${x.s.ausbildungsende ? formatDate(x.s.ausbildungsende) : '–'}</td>
        <td>${esc(x.st.grund)}</td>
        <td>${x.wv || '–'}</td></tr>`;
    const tabelle = (liste, an, id) => `<div class="wh-tabelle"><table class="data-table" id="${id}" data-kein-export><thead><tr>
        <th><input type="checkbox" ${an ? 'checked' : ''} aria-label="Alle dieser Liste auswählen" onchange="document.querySelectorAll('#${id} .chk-wh').forEach(c=>{c.checked=this.checked})"></th>
        <th>Azubi</th><th>Jahrgang</th><th>Ausbildung</th><th>Warum</th><th title="Offene Wiedervorlagen zum Berichtsheft">Offene WV</th></tr></thead><tbody>
        ${liste.map(x => zeile(x, an)).join('')}</tbody></table></div>`;
    App.openModal('Wiederholer – Berichtsheft nicht mehr nötig', `
      <p style="font-size:13px;margin-bottom:10px">Wer schon einmal zur Abschlussprüfung zugelassen war und die Ausbildung verlängert, muss sein Berichtsheft nicht mehr vorlegen. Diese Azubis fallen aus geplanten Terminen, Kampagnen, Ankündigungen und Sammel-Erinnerungen heraus.</p>
      <h4>Vermutlich Wiederholer – bitte bestätigen (${z.vermutet.length})</h4>
      ${z.vermutet.length ? `<p class="wh-leise">Der Vertrag läuft länger als die reguläre Ausbildungszeit, eine Teilzeit oder Unterbrechung ist nicht eingetragen. Das kann auch eine Verlängerung ohne frühere Zulassung oder eine nicht erfasste Teilzeit sein. Bis zur Bestätigung werden diese Azubis weiter eingeladen.</p>${tabelle(z.vermutet, true, 'whVermutet')}`
        : '<p class="wh-leise">Zurzeit niemand.</p>'}
      <h4 style="margin-top:14px">Kein Berichtsheft mehr nötig (${z.frei.length})</h4>
      ${z.frei.length ? tabelle(z.frei, false, 'whFrei') : '<p class="wh-leise">Zurzeit niemand.</p>'}
      ${z.pflicht.length ? `<h4 style="margin-top:14px">Von Hand: legt weiter vor (${z.pflicht.length})</h4>${tabelle(z.pflicht, false, 'whPflicht')}` : ''}
      <label style="display:flex;gap:6px;align-items:center;margin-top:12px;font-size:13px;cursor:pointer"><input type="checkbox" id="whWv" checked> Bei „Kein Heft mehr nötig“: offene Wiedervorlagen zum Berichtsheft als erledigt vermerken</label>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
        <button class="btn btn-secondary" onclick="Wiederholer.setzen('pflicht')" title="Die Angehakten legen ihr Heft weiter vor (z.B. Teilzeit oder noch nie zugelassen)">Muss weiter vorlegen</button>
        <button class="btn btn-primary" onclick="Wiederholer.setzen('frei')">✓ Kein Heft mehr nötig</button>`);
    if (typeof _makeModalWide === 'function') _makeModalWide();
  },
  setzen(wert) {
    const ids = [...document.querySelectorAll('.chk-wh')].filter(c => c.checked).map(c => parseInt(c.value));
    if (!ids.length) return App.toast('Bitte mindestens einen Azubi anhaken', 'warning');
    const wvZu = wert === 'frei' && !!document.getElementById('whWv')?.checked;
    const r = this.anwenden(ids, wert, wvZu);
    App.closeModal();
    App.toast(wert === 'frei'
      ? `${ids.length} Azubi${ids.length === 1 ? '' : 's'}: kein Berichtsheft mehr nötig${r.wv ? ` · ${r.wv} Wiedervorlage${r.wv === 1 ? '' : 'n'} erledigt` : ''}`
      : `${ids.length} Azubi${ids.length === 1 ? '' : 's'}: Heft wird weiter vorgelegt`, 'success');
    try { App.renderCurrentView(); } catch(e) {}
  },
  anwenden(ids, wert, wvErledigen) {
    const n = App.heftPflichtSetzen(ids, wert);
    let wv = 0;
    if (wert === 'frei' && wvErledigen) {
      ids.forEach(sid => {
        App.query("SELECT id FROM wiedervorlagen WHERE schueler_id=? AND status IN ('offen','ueberfaellig') AND COALESCE(art,'')!='beratung_betrieb'", [sid]).forEach(w => {
          this._wvErledigen(w.id);
          wv++;
        });
      });
    }
    return { n, wv };
  },
  // ── Bereinigen: Wiederholer, die noch in geplanten Terminen oder offenen
  //    Wiedervorlagen stehen (z.B. weil IBYKUS „nicht bestanden“ erst jetzt meldet) ──
  bereinigenStand() { return { termine: App.wiederholerTermine(), wvs: App.wiederholerWv() }; },
  bereinigenDialog() {
    const b = this.bereinigenStand();
    const plaetze = b.termine.flatMap(t => t.schueler.map(s => ({ t, s })));
    const name = (id, n, v) => `<a href="#" onclick="App.closeModal();AzubiSeite.oeffnen(${id});return false"><strong>${esc(n)}</strong>, ${esc(v)}</a>`;
    const kopf = (id, spalten) => `<div class="wh-tabelle"><table class="data-table" id="${id}" data-kein-export><thead><tr>
      <th><input type="checkbox" checked aria-label="Alle dieser Liste auswählen" onchange="document.querySelectorAll('#${id} tbody input').forEach(c=>{c.checked=this.checked})"></th>${spalten.map(s => `<th>${s}</th>`).join('')}</tr></thead><tbody>`;
    App.openModal('Wiederholer in Terminen und Wiedervorlagen', `
      <p style="font-size:13px;margin-bottom:10px">Diese Azubis waren schon zur Abschlussprüfung zugelassen und legen kein Berichtsheft mehr vor. Wer trotzdem vorlegen soll: Haken entfernen.</p>
      <h4>Einzeln zugeordnet in geplanten Terminen (${plaetze.length})</h4>
      ${plaetze.length ? kopf('whTermine', ['Azubi', 'Termin', 'Warum']) + plaetze.map(({ t, s }) => `<tr>
        <td><input type="checkbox" class="chk-wh-t" value="${t.terminId}_${s.id}" checked aria-label="${esc(s.nachname)}, ${esc(s.vorname)} aus dem Termin nehmen"></td>
        <td>${name(s.id, s.nachname, s.vorname)}</td><td>${esc(formatDate(t.datum))}${t.ort ? `<div class="wh-leise">${esc(t.ort)}</div>` : ''}</td><td>${esc(s.grund)}</td></tr>`).join('') + '</tbody></table></div>' : '<p class="wh-leise">Niemand. Wer nur über seine Klasse dazugehört, wird ohnehin nicht eingeladen.</p>'}
      <h4 style="margin-top:14px">Offene Wiedervorlagen zum Berichtsheft (${b.wvs.length})</h4>
      ${b.wvs.length ? kopf('whWvs', ['Azubi', 'Art', 'Frist', 'Warum']) + b.wvs.map(w => `<tr>
        <td><input type="checkbox" class="chk-wh-w" value="${w.id}" checked aria-label="Wiedervorlage von ${esc(w.nachname)}, ${esc(w.vorname)} erledigen"></td>
        <td>${name(w.schueler_id, w.nachname, w.vorname)}<div class="wh-leise">${esc(w.ausbildungsstaette || '')}</div></td><td>${esc(wvArtLabel(w.art))}</td><td>${esc(App.wvFristText(w, true))}</td><td>${esc(w.grund)}</td></tr>`).join('') + '</tbody></table></div>' : '<p class="wh-leise">Keine.</p>'}
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
        ${plaetze.length || b.wvs.length ? `<button class="btn btn-primary" onclick="Wiederholer.bereinigenAusDialog()">✓ ${[plaetze.length ? 'Aus Terminen nehmen' : '', b.wvs.length ? 'Wiedervorlagen erledigen' : ''].filter(Boolean).join(', ')}</button>` : ''}`);
    if (typeof _makeModalWide === 'function') _makeModalWide();
  },
  bereinigenAusDialog() {
    const an = (k) => [...document.querySelectorAll(k)].filter(c => c.checked).map(c => c.value);
    const t = an('.chk-wh-t').map(v => v.split('_').map(Number)), w = an('.chk-wh-w').map(Number);
    if (!t.length && !w.length) return App.toast('Nichts ausgewählt', 'warning');
    const r = this.bereinigen(t, w);
    App.closeModal();
    App.toast([r.termine ? `${r.termine} aus geplanten Terminen genommen` : '', r.wv ? `${r.wv} Wiedervorlage${r.wv === 1 ? '' : 'n'} erledigt` : ''].filter(Boolean).join(' · ') || 'Nichts zu ändern', 'success');
    try { App.updateBadges(); } catch(e) {}
    try { App.renderCurrentView(); } catch(e) {}
  },
  // paare: [[terminId, schuelerId]]; geprüft wird noch einmal am aktuellen Stand
  // (ein Kollege kann inzwischen etwas eingetragen haben)
  bereinigen(paare, wvIds) {
    let termine = 0;
    paare.forEach(([tid, sid]) => {
      if (!App.terminWiederholer(tid).drin.some(s => s.id === sid)) return;
      App.deleteKontrollergebnisKaskade(tid, sid);
      App.invalidateTerminCache();
      termine++;
    });
    const offen = new Set(App.wiederholerWv().map(w => w.id));
    const wv = wvIds.filter(id => offen.has(id));
    wv.forEach(id => this._wvErledigen(id));
    return { termine, wv: wv.length };
  },
  _wvErledigen(id) {
    App.run("UPDATE wiedervorlagen SET status='erledigt', erledigt_datum=?, erledigt_bemerkung=?, geaendert_am=datetime('now','localtime') WHERE id=?",
      [App._heuteIso(), 'Wiederholer – bereits zur Abschlussprüfung zugelassen, Berichtsheft nicht mehr nötig', id]);
  },
  // Marke mit Grund für Listen
  marke(grund) { return `<span class="wh-marke" title="${esc(grund)} – Berichtsheft nicht mehr nötig">Wiederholer</span>`; },

  // Einzeln zugeordnete Wiederholer aus einem geplanten Termin nehmen
  ausTerminNehmen(terminId) {
    const r = App.terminWiederholer(terminId);
    r.drin.forEach(s => App.deleteKontrollergebnisKaskade(terminId, s.id));
    App.invalidateTerminCache();
    App.toast(`${r.drin.length} Wiederholer aus dem Termin genommen`, 'success');
    try { App.renderCurrentView(); } catch(e) {}
  },
};
