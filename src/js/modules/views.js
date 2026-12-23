// ╔══════════════════════════════════════════════════════════════╗
// ║  VIEWS                                                       ║
// ╚══════════════════════════════════════════════════════════════╝

const Views = {

  // ════════════════════════════════════════════
  //  DASHBOARD
  // ════════════════════════════════════════════
  _updateKontrollstatus() {
    const slider = document.getElementById('kontrollMonateSlider');
    const label = document.getElementById('kontrollMonateLabel');
    const countEl = document.getElementById('kontrollStatusCount');
    const tableEl = document.getElementById('kontrollStatusTable');
    if (!slider || !tableEl) return;
    const monate = parseInt(slider.value);
    const gf = App.gf('schueler');
    const _ak = App._extraFilterSql().overrideAktiv ? '1=1' : 's.aktiv=1';

    if (monate === 0) {
      // Noch NIE kontrolliert
      label.textContent = 'noch nie';
      const rows = App.query(`SELECT s.id, s.nachname, s.vorname, COALESCE(b.name, s.ausbildungsstaette) as betrieb,
        CASE WHEN f.typ='Fachwerker' THEN 'FW: ' ELSE '' END || COALESCE(f.bezeichnung,'') as fachrichtung,
        j.bezeichnung as jahrgang
        FROM schueler s LEFT JOIN betriebe b ON s.betrieb_id=b.id LEFT JOIN fachrichtungen f ON s.fachrichtung_id=f.id
        LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
        WHERE ${_ak} AND ${App._heftIdsSql('pflicht')} AND s.id NOT IN (SELECT DISTINCT schueler_id FROM kontrollergebnisse WHERE ergebnis != '') ${gf}
        ORDER BY s.nachname LIMIT 30`);
      const total = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE ${_ak} AND ${App._heftIdsSql('pflicht')} AND s.id NOT IN (SELECT DISTINCT schueler_id FROM kontrollergebnisse WHERE ergebnis != '') ${gf}`) || 0;
      countEl.textContent = total + ' Azubi noch nie kontrolliert';
      this._renderKontrollstatusTable(tableEl, rows, total);
    } else {
      // Letzte Kontrolle > X Monate her
      label.textContent = monate + (monate === 1 ? ' Monat' : ' Monaten');
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - monate);
      const cutoffStr = dateStr(cutoff);
      const rows = App.query(`SELECT s.id, s.nachname, s.vorname, COALESCE(b.name, s.ausbildungsstaette) as betrieb,
        CASE WHEN f.typ='Fachwerker' THEN 'FW: ' ELSE '' END || COALESCE(f.bezeichnung,'') as fachrichtung,
        j.bezeichnung as jahrgang,
        (SELECT MAX(kt.geplant_datum) FROM kontrollergebnisse ke2 JOIN kontrolltermine kt ON ke2.kontrolltermin_id=kt.id WHERE ke2.schueler_id=s.id AND ke2.ergebnis != '') as letzte_kontrolle
        FROM schueler s LEFT JOIN betriebe b ON s.betrieb_id=b.id LEFT JOIN fachrichtungen f ON s.fachrichtung_id=f.id
        LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
        WHERE ${_ak} ${gf} AND ${App._heftIdsSql('pflicht')}
        AND (s.id NOT IN (SELECT DISTINCT schueler_id FROM kontrollergebnisse WHERE ergebnis != '')
          OR s.id IN (SELECT ke3.schueler_id FROM kontrollergebnisse ke3 JOIN kontrolltermine kt3 ON ke3.kontrolltermin_id=kt3.id
            WHERE ke3.ergebnis != '' GROUP BY ke3.schueler_id HAVING MAX(kt3.geplant_datum) < ?))
        ORDER BY letzte_kontrolle ASC, s.nachname LIMIT 30`, [cutoffStr]);
      const total = rows.length >= 30 ? '30+' : rows.length;
      countEl.textContent = total + ' Azubi';
      this._renderKontrollstatusTable(tableEl, rows, typeof total === 'number' ? total : 30, true);
    }
  },

  _renderKontrollstatusTable(el, rows, total, showDate) {
    if (!rows.length) {
      el.innerHTML = '<div style="padding:12px;text-align:center;color:var(--clr-green);font-size:13px">✓ Alle Azubis im Zeitraum kontrolliert!</div>';
      return;
    }
    el.innerHTML = `<table class="data-table"><thead><tr>
      <th>Name</th><th>Betrieb</th><th>FR</th><th>Jahrgang</th>${showDate ? '<th>Letzte Kontrolle</th>' : ''}
    </tr></thead><tbody>
      ${rows.map(s => `<tr>
        <td><strong>${esc(s.nachname)}</strong>, ${esc(s.vorname)}</td>
        <td>${esc(s.betrieb || '–')}</td>
        <td><small>${esc(s.fachrichtung || '–')}</small></td>
        <td>${esc(s.jahrgang || '–')}</td>
        ${showDate ? `<td>${s.letzte_kontrolle ? formatDate(s.letzte_kontrolle) : '<span style="color:var(--clr-red)">nie</span>'}</td>` : ''}
      </tr>`).join('')}
    </tbody></table>
    ${total > 30 ? `<div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Zeigt max. 30 von ${total}</div>` : ''}`;
  },

  dashboard() {
    const today = todayStr();
    const jf = App.jgWhere('s.jahrgang_id');
    const jfkt = App.jgWhere('kt.jahrgang_id');
    const aktivClause = App._extraFilterSql().overrideAktiv ? '1=1' : 's.aktiv=1';

    // kontrolliert: gleicher aktiv-Filter wie totalSchueler (sonst "Abdeckung" > 100% möglich)
    const totalSchueler = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE ${aktivClause}${jf.where}`, jf.params) || 0;
    const kontrolliertIds = App.query(`SELECT DISTINCT ke.schueler_id FROM kontrollergebnisse ke JOIN schueler s ON ke.schueler_id=s.id WHERE ke.ergebnis != '' AND ${aktivClause}${jf.where}`, jf.params);
    const kontrolliert = kontrolliertIds.length;
    const offeneWV = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id WHERE w.status IN ('offen','ueberfaellig')${jf.where}`, jf.params) || 0;
    // 'ueberfaellig' mitzählen — der Status-Flip passiert erst beim Öffnen der WV-View
    // Wiedervorlagen ohne Datum („bei nächster Durchsicht“) sind nie überfällig
    const ueberfaellig = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id WHERE (w.status='ueberfaellig' OR (w.status='offen' AND w.frist_datum != '' AND w.frist_datum < ?))${jf.where}`, [today, ...jf.params]) || 0;


    const naechsteTermine = App.query(`SELECT kt.*, kt.id as termin_id
      FROM kontrolltermine kt
      WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND kt.geplant_datum >= ?${jfkt.where}
      ORDER BY kt.geplant_datum LIMIT 5`, [today, ...jfkt.params]);
    App.preloadTerminKlassen(naechsteTermine.map(t => t.id));

    const ueberfaelligeWV = App.query(`SELECT w.*, s.nachname, s.vorname, s.ausbildungsstaette
      FROM wiedervorlagen w
      JOIN schueler s ON w.schueler_id=s.id
      WHERE (w.status='ueberfaellig' OR (w.status='offen' AND w.frist_datum != '' AND w.frist_datum < ?))${jf.where}
      ORDER BY w.frist_datum LIMIT 10`, [today, ...jf.params]);

    // Betrieb-Ranking: Betriebe mit den meisten Mängeln
    const betriebRanking = App.query(`SELECT COALESCE(b.name, s.ausbildungsstaette) as betrieb, s.betrieb_id,
      COUNT(DISTINCT s.id) as azubi_count,
      COUNT(DISTINCT CASE WHEN ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung' THEN ke.id END) as maengel_count,
      COUNT(DISTINCT CASE WHEN w.status IN ('offen','ueberfaellig') THEN w.id END) as offene_wv
      FROM schueler s
      LEFT JOIN betriebe b ON s.betrieb_id=b.id
      LEFT JOIN kontrollergebnisse ke ON ke.schueler_id=s.id
      LEFT JOIN wiedervorlagen w ON w.schueler_id=s.id
      WHERE ${aktivClause}${jf.where}
      GROUP BY COALESCE(b.id, s.ausbildungsstaette)
      HAVING maengel_count > 0
      ORDER BY maengel_count DESC, offene_wv DESC
      LIMIT 15`, jf.params);

    // Datenpflege
    const ohneBetrieb = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE s.betrieb_id IS NULL AND s.ausbildungsstaette != '' AND ${aktivClause}${jf.where}`, jf.params) || 0;
    const gfSch = App.gf('schulen');
    const ohneEmail = App.scalar(`SELECT COUNT(*) FROM berufsschulen bs WHERE (bs.email = '' OR bs.email IS NULL)${gfSch}`) || 0;
    const gfBet = App.gf('betriebe');
    const betriebOhneEmail = App.scalar(`SELECT COUNT(*) FROM betriebe b WHERE NOT ${App.betriebHatEmailSql('b')} AND (SELECT COUNT(*) FROM schueler sq WHERE sq.betrieb_id=b.id AND ${aktivClause.replace(/\bs\./g,'sq.')}) > 0${gfBet}`) || 0;

    // ── Arbeitsliste „Heute / diese Woche" ──
    const in7 = addDaysStr(7), in21 = addDaysStr(21);
    const wvHeute = App.query(`SELECT w.id, w.frist_datum, s.nachname, s.vorname FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id WHERE w.status IN ('offen','ueberfaellig') AND w.frist_datum BETWEEN ? AND ?${jf.where} ORDER BY w.frist_datum`, [today, in7, ...jf.params]);
    const wvOhneVersand = App.scalar(`SELECT COUNT(*) FROM wiedervorlagen w JOIN schueler s ON w.schueler_id=s.id WHERE w.status IN ('offen','ueberfaellig') AND COALESCE(w.versand_datum,'')='' AND w.art != 'nachholung_naechste_durchsicht'${jf.where}`, jf.params) || 0;
    const termineOhnePruefer = App.query(`SELECT kt.id, kt.geplant_datum FROM kontrolltermine kt WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND kt.geplant_datum >= ? AND COALESCE(kt.pruefer,'')=''${jfkt.where} ORDER BY kt.geplant_datum`, [today, ...jfkt.params]);
    const termineNichtAngefragt = App.query(`SELECT kt.id, kt.geplant_datum FROM kontrolltermine kt WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND kt.typ='schulkontrolle' AND kt.geplant_datum BETWEEN ? AND ? AND COALESCE(kt.angefragt_am,'')=''${jfkt.where} ORDER BY kt.geplant_datum`, [today, in21, ...jfkt.params]);
    const termineOhneAbschluss = App.query(`SELECT kt.id, kt.geplant_datum FROM kontrolltermine kt WHERE kt.status='geplant' AND COALESCE(kt.archiviert_am,'')='' AND kt.geplant_datum < ? AND EXISTS (SELECT 1 FROM kontrollergebnisse ke WHERE ke.kontrolltermin_id=kt.id AND ke.ergebnis != '')${jfkt.where} ORDER BY kt.geplant_datum`, [today, ...jfkt.params]);
    const termineOhneNachbereitung = App.query(`SELECT kt.id, kt.geplant_datum FROM kontrolltermine kt WHERE kt.status='durchgefuehrt' AND COALESCE(kt.archiviert_am,'')='' AND COALESCE(kt.nachbereitet_am,'')='' AND kt.geplant_datum >= date(?, '-60 days')${jfkt.where} ORDER BY kt.geplant_datum DESC`, [today, ...jfkt.params]);
    const arbeitsliste = [
      ueberfaellig ? { n: ueberfaellig, text: `Wiedervorlage${ueberfaellig > 1 ? 'n' : ''} überfällig`, farbe: 'var(--clr-red)', view: 'wiedervorlagen', filter: 'ueberfaellig' } : null,
      wvHeute.length ? { n: wvHeute.length, text: `Wiedervorlage${wvHeute.length > 1 ? 'n' : ''} fällig bis ${formatDate(in7)}`, farbe: 'var(--clr-amber)', view: 'wiedervorlagen', filter: 'unerledigt' } : null,
      wvOhneVersand ? { n: wvOhneVersand, text: `offene Wiedervorlage${wvOhneVersand > 1 ? 'n' : ''} ohne Anschreiben (Versandnachweis fehlt)`, farbe: 'var(--clr-amber)', view: 'wiedervorlagen', filter: 'ohne_versand' } : null,
      termineOhneAbschluss.length ? { n: termineOhneAbschluss.length, text: `Termin${termineOhneAbschluss.length > 1 ? 'e' : ''} mit Ergebnissen, aber ohne Abschluss (${termineOhneAbschluss.map(t => formatDate(t.geplant_datum)).slice(0, 3).join(', ')})`, farbe: 'var(--clr-red)', view: 'kontrolle', terminId: termineOhneAbschluss[0].id } : null,
      termineOhneNachbereitung.length ? { n: termineOhneNachbereitung.length, text: `durchgeführte${termineOhneNachbereitung.length > 1 ? '' : 'r'} Termin${termineOhneNachbereitung.length > 1 ? 'e' : ''} mit offener Nachbereitung (Schule, Betriebe)`, farbe: 'var(--clr-amber)', ...(termineOhneNachbereitung.length === 1 ? { aktion: `TerminSeite.oeffnen(${termineOhneNachbereitung[0].id},'nachbereitung')` } : { view: 'planung' }) } : null,
      termineNichtAngefragt.length ? { n: termineNichtAngefragt.length, text: `Schultermin${termineNichtAngefragt.length > 1 ? 'e' : ''} in den nächsten 3 Wochen noch nicht bei der Schule angefragt`, farbe: 'var(--clr-blue)', view: 'planung' } : null,
      termineOhnePruefer.length ? { n: termineOhnePruefer.length, text: `Termin${termineOhnePruefer.length > 1 ? 'e' : ''} ohne Prüfer`, farbe: 'var(--clr-amber)', view: 'planung' } : null,
      (() => { const wb = App.wiederholungsbetriebe().length; return wb ? { n: wb, text: `Wiederholungsbetrieb${wb > 1 ? 'e' : ''} (mehrere Azubis mit Mängeln in 24 Monaten) – Ampel in den Stammdaten`, farbe: 'var(--clr-red)', view: 'stammdaten', tab: 'betriebe' } : null; })(),
      (() => { const n = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE s.aktiv=1 AND ${App._heftIdsSql('vermutet')}`) || 0; return n ? { n, text: `vermutlich Wiederholer – bestätigen, dass ${n > 1 ? 'sie' : 'er oder sie'} kein Berichtsheft mehr vorlegen ${n > 1 ? 'müssen' : 'muss'}`, farbe: 'var(--clr-blue)', aktion: 'Wiederholer.dialog()' } : null; })(),
      (() => { let t = 0, w = 0; try { t = App.wiederholerTermine().reduce((n, x) => n + x.schueler.length, 0); w = App.wiederholerWv().length; } catch(e) {}
        return t + w ? { n: t + w, text: `Wiederholer noch erfasst (kein Berichtsheft mehr nötig): ${[t ? `${t} in geplanten Terminen` : '', w ? `${w} offene Wiedervorlage${w > 1 ? 'n' : ''}` : ''].filter(Boolean).join(', ')}`, farbe: 'var(--clr-amber)', aktion: 'Wiederholer.bereinigenDialog()' } : null; })(),
      (() => { let l = []; try { l = typeof DbTools !== 'undefined' ? DbTools.loeschfristHinweis() : []; } catch(e) {} return l.length ? { n: l.length, text: `${l.length > 1 ? 'Jahrgänge haben' : 'Jahrgang hat'} die Löschfrist erreicht: ${l.slice(0, 4).map(j => esc(j.bezeichnung)).join(', ')}${l.length > 4 ? ' …' : ''}`, farbe: 'var(--clr-blue)', aktion: 'DbTools.loeschfristDialog()' } : null; })(),
    ].filter(Boolean);

    // ── Jahresablauf: Wo stehen wir? / Schnellstart ──
    const st = App.jahresstand();
    const ns = App.naechsterSchritt(st);
    const schrittAktion = (s) => ({
      pruefer: "App.navigate('stammdaten');setTimeout(()=>StammdatenTab.show('pruefer'),100)",
      import: "App.navigate('import')",
      abschluss: "App.navigate('kontrolle')",
      wv: "App.navigate('wiedervorlagen')",
      nachbereitung: "App.navigate('planung')",
      anfrage: "App.navigate('planung')",
      kampagne: "App.navigate('planung');setTimeout(()=>PlanungHandler.jahresplanAssistent(),150)",
      ok: "App.navigate('berichte')",
    })[s] || "App.navigate('dashboard')";
    const stufe = (ok, label, detail) => `<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:var(--radius);background:${ok ? 'var(--clr-green-light)' : 'var(--clr-warm)'};font-size:12px;min-width:150px"><span style="font-size:15px">${ok ? '●' : '○'}</span><div><div style="font-weight:600">${label}</div><div style="color:var(--clr-text-light)">${detail}</div></div></div>`;
    const startseiteHtml = st.azubis === 0 ? `
      <div class="card" style="margin-bottom:20px;padding:16px 20px;border-left:4px solid var(--clr-forest)">
        <strong style="font-size:15px;color:var(--clr-forest-dark)">Schnellstart – in drei Schritten arbeitsfähig</strong>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px;align-items:stretch">
          ${stufe(st.pruefer > 0, '1. Prüfer anlegen', st.pruefer ? `${st.pruefer} Prüfer vorhanden` : 'Stammdaten → Prüfer')}
          ${stufe(false, '2. IBYKUS-Export importieren', 'CSV aus IBYKUS, Spalten werden erkannt')}
          ${stufe(false, '3. Kampagne planen', 'Termine → Neuer Termin ▾ → Kampagne')}
        </div>
        <div style="margin-top:10px"><button class="btn btn-primary" onclick="${schrittAktion(ns.schritt)}">▸ Nächster Schritt: ${esc(ns.text)}</button></div>
      </div>` : `
      <div class="card" style="margin-bottom:20px;padding:14px 18px;border-left:4px solid var(--clr-forest)">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <strong style="font-size:14px;color:var(--clr-forest-dark)">Wo stehen wir?</strong>
          <span style="font-size:12px;color:var(--clr-text-light)">Jahresablauf: Import → Kampagne → je Termin: Vorbereitung → Durchsicht → Nachbereitung → Bögen & Export</span>
          <button class="btn btn-sm btn-primary" style="margin-left:auto" onclick="${schrittAktion(ns.schritt)}">▸ Nächster Schritt: ${esc(ns.text)}</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          ${stufe(st.importAlterTage !== null && st.importAlterTage <= 90, 'Import', st.letzterImport ? `zuletzt ${formatDate(st.letzterImport)} (vor ${st.importAlterTage} Tagen)` : 'noch kein Import protokolliert')}
          ${stufe(!!(st.kampagne && st.kampagne.termine), 'Kampagne', st.kampagne ? `${esc(st.kampagne.titel)}: ${formatDate(st.kampagne.vonIso)}–${formatDate(st.kampagne.bisIso)} · ${st.kampagne.termine} Termin(e)` : '–')}
          ${stufe(st.termineOffen > 0 && !st.nichtAngefragt, 'Vorbereitung', `${st.termineOffen} Termin(e) geplant${st.nichtAngefragt ? `, ${st.nichtAngefragt} nicht angefragt` : ''}`)}
          ${stufe(!st.ohneAbschluss, 'Durchsicht', st.ohneAbschluss ? `${st.ohneAbschluss} Termin(e) ohne Abschluss` : 'keine offenen Abschlüsse')}
          ${stufe(!st.ohneNachbereitung && !st.wvUeberfaellig, 'Nachbereitung', `${st.ohneNachbereitung} ohne Nachbereitung · ${st.wvUeberfaellig} WV überfällig`)}
          ${stufe(!st.ohneNachbereitung, 'Bögen & Export', st.ohneNachbereitung ? 'nach der Nachbereitung' : 'Berichte & Export')}
        </div>
      </div>`;

    const mc = document.getElementById('mainContent');
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Dashboard</h2>
        <p>Was heute ansteht, und wo das Jahr steht</p>
      </div>
      ${App.filterBadgeHtml()}
      ${startseiteHtml}

      <!-- Arbeitsliste: was heute / diese Woche zu tun ist -->
      ${arbeitsliste.length ? `
      <div class="card" style="margin-bottom:20px;padding:14px 18px;border-left:4px solid var(--clr-amber)">
        <strong style="font-size:14px;color:var(--clr-forest-dark)">☑ Arbeitsliste – heute / diese Woche</strong>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:4px;font-size:13px">
          ${arbeitsliste.map(a => `<div role="button" tabindex="0" style="display:flex;align-items:center;gap:10px;padding:4px 8px;border-radius:var(--radius);cursor:pointer;background:var(--clr-warm)"
              onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}" onclick="${a.aktion ? a.aktion : a.terminId ? `App.navigate('kontrolle');setTimeout(()=>KontrolleHandler.startKontrolle(${a.terminId}),100)` : a.tab ? `App.navigate('${a.view}');setTimeout(()=>StammdatenTab.show('${a.tab}'),100)` : a.filter ? `App.navigate('${a.view}');setTimeout(()=>{const f=document.getElementById('wvFilter');if(f){f.value='${a.filter}';WiedervorlagenHandler.filter('${a.filter}')}},150)` : `App.navigate('${a.view}')`}">
            <strong style="min-width:28px;text-align:right;color:${a.farbe}">${a.n}</strong><span>${a.text}</span><span style="margin-left:auto;color:var(--clr-text-light)">→</span>
          </div>`).join('')}
        </div>
      </div>` : ''}

      <!-- Stat Cards (immer sichtbar) -->
      <div class="grid-4" style="margin-bottom:20px">
        <div class="stat-card stat-info" style="cursor:pointer" onclick="App.navigate('stammdaten')" title="Klick → Azubi-Import / Stammdaten">
          <div class="stat-label">Azubis gesamt</div>
          <div class="stat-value">${totalSchueler}</div>
          <div class="stat-sub">Aktive Auszubildende →</div>
        </div>
        <div class="stat-card stat-success" style="cursor:pointer" onclick="App.navigate('berichte')" title="Klick → Berichte & Export">
          <div class="stat-label">Kontrolliert</div>
          <div class="stat-value">${kontrolliert}</div>
          <div class="stat-sub">${totalSchueler ? Math.round(kontrolliert/totalSchueler*100) : 0}% Abdeckung → Berichte</div>
        </div>
        <div class="stat-card stat-warning" style="cursor:pointer" onclick="App.navigate('wiedervorlagen')" title="Klick → Wiedervorlagen anzeigen">
          <div class="stat-label">Offene Wiedervorlagen</div>
          <div class="stat-value">${offeneWV}</div>
          <div class="stat-sub">Ausstehend →</div>
        </div>
        <div class="stat-card stat-danger" style="cursor:pointer" onclick="App.navigate('wiedervorlagen')" title="Klick → Überfällige Wiedervorlagen anzeigen">
          <div class="stat-label">Überfällig</div>
          <div class="stat-value">${ueberfaellig}</div>
          <div class="stat-sub">Frist abgelaufen →</div>
        </div>
      </div>

      <!-- Datenpflege-Hinweise -->
      ${(ohneBetrieb || ohneEmail || betriebOhneEmail) ? `
      <div style="display:flex;gap:8px;margin-bottom:20px;flex-wrap:wrap;font-size:12px">
        ${ohneBetrieb ? `<span style="padding:4px 10px;background:var(--clr-amber-light);border-radius:10px;cursor:pointer" onclick="App.navigate('stammdaten');setTimeout(()=>StammdatenTab.show('betriebe'),100)">${ohneBetrieb} Azubis ohne Betrieb-Verknüpfung</span>` : ''}
        ${ohneEmail ? `<span style="padding:4px 10px;background:var(--clr-amber-light);border-radius:10px;cursor:pointer" onclick="App.navigate('stammdaten');setTimeout(()=>StammdatenTab.show('schulen'),100)">✉︎ ${ohneEmail} Schulen ohne E-Mail</span>` : ''}
        ${betriebOhneEmail ? `<span style="padding:4px 10px;background:var(--clr-amber-light);border-radius:10px;cursor:pointer" onclick="App.navigate('stammdaten');setTimeout(()=>StammdatenTab.show('betriebe'),100)">✉︎ ${betriebOhneEmail} Betriebe ohne E-Mail</span>` : ''}
      </div>` : ''}

      <!-- Termine + Wiedervorlagen Side-by-Side -->
      <div class="grid-2" style="margin-bottom:20px">
        <div class="card">
          <div class="card-header">
            Nächste Termine
            <button class="btn btn-sm btn-secondary" onclick="App.navigate('planung')">Alle anzeigen</button>
          </div>
          ${naechsteTermine.length ? `<table class="data-table"><thead><tr><th>Datum</th><th>Schule</th><th>Fachrichtung / AJ</th><th>Prüfer</th><th></th></tr></thead><tbody>
            ${naechsteTermine.map(t => {
              const klassen = App.getTerminKlassen(t.id);
              // Ort des Termins (auch bei Kampagnen-Terminen ohne Klassen) –
              // nicht die Stammschule der ersten Klasse
              const ortBs = App.getTerminSchule(t.id);
              const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '');
              const ort = ortBs ? (ortBs.ort || '') : (klassen.length ? klassen[0].schule_ort : '');
              const frAj = App.formatTerminFrAj(t.id);
              const schuelerCount = App.getTerminSchueler(t.id).length;
              return `<tr>
              <td data-sort="${t.geplant_datum}">${t.typ === 'einsendung' ? '✉︎' : ''} ${formatDate(t.geplant_datum)} <span style="font-size:12px;color:var(--clr-sage)">KW${getKW(t.geplant_datum)}</span></td>              <td>${schule ? esc(schule) + (ort ? ` <span style="color:var(--clr-text-light)">(${esc(ort)})</span>` : '') : (t.typ === 'einsendung' ? '<em style="color:var(--clr-text-light)">Einsendung</em>' : '<em style="color:var(--clr-amber)">ohne Ort</em>')}</td>
              <td>${esc(frAj)}</td>
              <td>${esc(t.pruefer)}</td>
              <td style="white-space:nowrap">
                <button class="btn btn-sm btn-secondary" onclick="TerminSeite.oeffnen(${t.id})" title="Termin-Seite: Vorbereitung, Durchsicht, Nachbereitung, Bögen" style="font-size:12px;padding:2px 8px">Öffnen</button>
                <button class="btn btn-sm btn-primary" onclick="App.navigate('kontrolle');setTimeout(()=>{document.getElementById('selKontrolltermin').value='${t.id}';KontrolleHandler.loadTermin(${t.id})},100)" title="Durchsicht starten (${schuelerCount} Azubis)" style="font-size:12px;padding:2px 8px">▸ Starten</button>
              </td>
            </tr>`;}).join('')}
          </tbody></table>` : '<div class="empty-state"><p>Keine anstehenden Termine</p></div>'}
        </div>

        <div class="card">
          <div class="card-header">
            Überfällige Wiedervorlagen
            <button class="btn btn-sm btn-secondary" onclick="App.navigate('wiedervorlagen')">Alle anzeigen</button>
          </div>
          ${ueberfaelligeWV.length ? `<table class="data-table"><thead><tr><th>Azubi</th><th>Betrieb</th><th>Frist</th><th>Tage über</th></tr></thead><tbody>
            ${ueberfaelligeWV.map(w => {
              const diff = Math.floor((new Date(today) - new Date(w.frist_datum)) / 86400000);
              return `<tr>
                <td><strong>${esc(w.nachname)}</strong>, ${esc(w.vorname)}</td>
                <td>${esc(w.ausbildungsstaette)}</td>
                <td data-sort="${w.frist_datum}">${formatDate(w.frist_datum)}</td>
                <td data-sort="${diff}"><span class="badge-status badge-overdue">${diff} Tage</span></td>
              </tr>`;
            }).join('')}
          </tbody></table>` : '<div class="empty-state"><p>Keine überfälligen Wiedervorlagen</p></div>'}
        </div>
      </div>

      <!-- Kontrollstatus + Charts (Easter Egg) -->
      <div id="dashStatSection" style="${App.statsEnabled()?'':'display:none'}">
      <div class="grid-2" style="margin-bottom:20px">
        <!-- Kontrollstatus-Übersicht -->
        <div class="card" style="border-left:3px solid var(--clr-amber)">
          <div class="card-header">▤ Kontrollstatus</div>
          <div style="display:flex;gap:12px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
            <label style="font-size:12px;white-space:nowrap">Nicht kontrolliert seit:
              <strong id="kontrollMonateLabel">–</strong>
            </label>
            <input type="range" id="kontrollMonateSlider" min="0" max="18" step="1" value="0" style="flex:1;min-width:100px;accent-color:var(--clr-amber)" oninput="Views._updateKontrollstatus()">
            <span id="kontrollStatusCount" style="font-size:12px;font-weight:600;color:var(--clr-amber)"></span>
          </div>
          <div id="kontrollStatusTable" class="scroll-subtle" style="max-height:50vh;overflow-y:auto"></div>
        </div>

        <!-- Betrieb-Ranking (erweitert) -->
        ${betriebRanking.length ? `<div class="card">
          <div class="card-header">Betriebe mit Mängeln</div>
          <table class="data-table"><thead><tr><th>Betrieb</th><th>Azubis</th><th>Beanstandungen</th><th>Offene WV</th></tr></thead><tbody>
            ${betriebRanking.map(b => '<tr>'
              + '<td><strong>' + esc(b.betrieb) + '</strong></td>'
              + '<td>' + (b.betrieb_id ? '<a href="#" onclick="StammdatenTab.showBetriebAzubis('+b.betrieb_id+');return false" style="color:var(--clr-forest);text-decoration:underline">' + b.azubi_count + '</a>' : b.azubi_count) + '</td>'
              + '<td>' + (b.maengel_count > 0 ? '<span class="badge-status badge-overdue">' + b.maengel_count + '</span>' : b.maengel_count) + '</td>'
              + '<td>' + (b.offene_wv ? '<span class="badge-status badge-open">' + b.offene_wv + '</span>' : '–') + '</td>'
              + '</tr>').join('')}
          </tbody></table>
        </div>` : '<div class="card"><div class="card-header">Betriebe</div><div class="empty-state"><p>Keine Beanstandungen</p></div></div>'}
      </div>

      <!-- ═══════ STATISTIKEN ═══════ -->
      ${(() => {
        const gf = App.gf('schueler');
        const _ak = App._extraFilterSql().overrideAktiv ? '1=1' : 's.aktiv=1';
        const total = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE ${_ak}${gf}`) || 0;
        if (!total) return '';

        // ── Helper: CSS bar ──
        const bar = (val, max, total, color, label, onclick) => {
          const pct = total > 0 ? Math.round(val/total*100) : 0;
          const w = max > 0 ? Math.max(2, Math.round(val/max*100)) : 0;
          return `<div class="dash-bar" style="display:grid;grid-template-columns:200px 1fr 44px 36px;align-items:center;gap:6px;margin-bottom:3px;font-size:12px;cursor:${onclick?'pointer':'default'}" ${onclick?'onclick="'+onclick+'"':''}>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(label)}">${esc(label)}</span>
            <div style="background:var(--clr-sand);border-radius:3px;height:16px;overflow:hidden">
              <div style="width:${w}%;background:${color};height:100%;border-radius:3px;min-width:${val?'2px':'0'}"></div>
            </div>
            <span style="text-align:right;font-weight:600">${val}</span>
            <span style="text-align:right;color:var(--clr-text-light);font-size:12px">${pct}%</span>
          </div>`;
        };

        // ── 1) Azubis je Schule ──
        const schulen = App.query(`SELECT bs.id, bs.name, bs.ort, COUNT(s.id) as cnt
          FROM schueler s JOIN klassen k ON s.klasse_id=k.id JOIN berufsschulen bs ON k.berufsschule_id=bs.id
          WHERE ${_ak}${gf} GROUP BY bs.id ORDER BY cnt DESC`);
        const maxSchule = schulen.length ? schulen[0].cnt : 0;

        // ── 2) Azubis je Fachrichtung + Geschlecht ──
        const frs = App.query(`SELECT fr.id, fr.bezeichnung, fr.typ, COUNT(s.id) as cnt
          FROM schueler s JOIN fachrichtungen fr ON s.fachrichtung_id=fr.id
          WHERE ${_ak}${gf} GROUP BY fr.id ORDER BY cnt DESC`);
        const maxFR = frs.length ? frs[0].cnt : 0;

        // ── 3) Azubis je Amt ──
        const aemter = App.query(`SELECT s.zustaendiges_amt as code, COUNT(s.id) as cnt
          FROM schueler s WHERE ${_ak} AND s.zustaendiges_amt != ''${gf}
          GROUP BY s.zustaendiges_amt ORDER BY cnt DESC`);
        const maxAmt = aemter.length ? aemter[0].cnt : 0;

        // ── 4) Azubis je Jahrgang (with kontrollergebnis summary) ──
        const jgs = App.query(`SELECT j.id, j.bezeichnung, j.pruefungstermin, j.typ,
          COUNT(DISTINCT s.id) as cnt,
          -- Mangel hat Vorrang: ohne diesen Ausschluss zählt ein Azubi mit
          -- OK- UND Mangel-Kontrolle in beiden Spalten, die Balkenanteile
          -- summieren sich über 100 % und der rote Teil wird abgeschnitten.
          COUNT(DISTINCT CASE WHEN ke.ergebnis='in_ordnung'
            AND s.id NOT IN (SELECT schueler_id FROM kontrollergebnisse WHERE ergebnis!='' AND ergebnis!='in_ordnung')
            THEN s.id END) as ok_cnt,
          COUNT(DISTINCT CASE WHEN ke.ergebnis != '' AND ke.ergebnis != 'in_ordnung' THEN s.id END) as issue_cnt
          FROM schueler s JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
          LEFT JOIN kontrollergebnisse ke ON ke.schueler_id=s.id AND ke.ergebnis != ''
          WHERE ${_ak}${gf} GROUP BY j.id ORDER BY j.jahr DESC, j.typ`);
        const maxJG = jgs.length ? Math.max(...jgs.map(j=>j.cnt)) : 0;

        // ── 5) Verkürzer ──
        const verkuerzer = App.scalar(`SELECT COUNT(*) FROM schueler s WHERE ${_ak}${gf}
          AND (julianday(s.ausbildungsende) - julianday(s.ausbildungsbeginn)) < 365*2.8
          AND s.ausbildungsbeginn != '' AND s.ausbildungsende != ''`) || 0;

        // ── 6) Mängel-Codes ──
        const codeLabels = {A:'Unterschr. Azubi',B:'Unterschr. Ausb.',C:'BS-/ÜBA-Themen',D:'Wetter',E:'Inhaltl. lückenhaft',F:'Berichte fehlen',G:'Datum/KW',H:'Fehltage',I:'Sonstiges'};
        const maengelCodes = App.query(`SELECT maengel_codes FROM kw_status ks JOIN schueler s ON ks.schueler_id=s.id WHERE ks.maengel_codes != '' AND ks.maengel_codes != 'H' AND ${_ak}${gf}`);
        const codeCounts = {};
        maengelCodes.forEach(r => r.maengel_codes.split(',').forEach(c => { c = c.trim(); if (c && c !== 'H') codeCounts[c] = (codeCounts[c]||0) + 1; }));
        const codeEntries = Object.entries(codeCounts).sort((a,b) => b[1]-a[1]);
        const maxCode = codeEntries.length ? codeEntries[0][1] : 0;
        const totalCodes = codeEntries.reduce((s, [, c]) => s + c, 0);

        // ── 7) Top Betriebe (meiste Azubis) ──
        const topBetriebe = App.query(`SELECT COALESCE(b.name, s.ausbildungsstaette) as name, b.ort, b.id as bid, COUNT(s.id) as cnt
          FROM schueler s LEFT JOIN betriebe b ON s.betrieb_id=b.id
          WHERE ${_ak}${gf} GROUP BY COALESCE(b.id, s.ausbildungsstaette) ORDER BY cnt DESC LIMIT 10`);
        const maxBetrieb = topBetriebe.length ? topBetriebe[0].cnt : 0;
        const totalBetriebe = App.scalar(`SELECT COUNT(DISTINCT COALESCE(betrieb_id, ausbildungsstaette)) FROM schueler s WHERE ${_ak}${gf}`) || 0;

        // ── 8) Nächste Prüfungstermine ──
        const pruefTermine = App.query(`SELECT j.bezeichnung, j.pruefungstermin, j.typ, COUNT(s.id) as cnt
          FROM schueler s JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
          WHERE ${_ak} AND j.pruefungstermin >= ?${gf}
          GROUP BY j.id ORDER BY j.pruefungstermin`, [today]);

        return `
      <div style="margin-bottom:20px">
        <h3 style="font-size:16px;color:var(--clr-forest-dark);margin-bottom:12px;border-bottom:2px solid var(--clr-forest);padding-bottom:6px">Statistiken</h3>

        <div class="grid-2" style="margin-bottom:16px">
          <!-- Azubis je Schule -->
          <div class="card">
            <div class="card-header">Azubis je Berufsschule</div>
            ${schulen.map(s => bar(s.cnt, maxSchule, total, 'var(--clr-leaf)', s.name + (s.ort?' ('+s.ort+')':''), `StammdatenTab.showSchuleKlassen(${s.id})`)).join('')}
            ${!schulen.length ? '<div style="padding:8px;color:var(--clr-text-light);font-size:12px">Keine Daten</div>' : ''}
          </div>

          <!-- Azubis je Fachrichtung -->
          <div class="card">
            <div class="card-header">Azubis je Fachrichtung</div>
            ${frs.map(f => {
              const color = f.typ === 'Fachwerker' ? 'var(--clr-amber)' : 'var(--clr-forest)';
              return bar(f.cnt, maxFR, total, color, (f.typ==='Fachwerker'?'FW ':'') + f.bezeichnung, '');
            }).join('')}
            ${!frs.length ? '<div style="padding:8px;color:var(--clr-text-light);font-size:12px">Keine Daten</div>' : ''}
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:16px">
          <!-- Azubis je Amt -->
          <div class="card">
            <div class="card-header">§ Azubis je zuständiges Amt</div>
            ${aemter.map(a => {
              const color = a.code === '93' ? 'var(--clr-forest)' : 'var(--clr-sage)';
              return bar(a.cnt, maxAmt, total, color, App.amtLabel(a.code), '');
            }).join('')}
            ${!aemter.length ? '<div style="padding:8px;color:var(--clr-text-light);font-size:12px">Keine Daten (Amt noch nicht importiert?)</div>' : ''}
          </div>

          <!-- Azubis je Jahrgang -->
          <div class="card">
            <div class="card-header">Azubis je Jahrgang</div>
            ${jgs.map(j => {
              const pruef = j.pruefungstermin ? formatDate(j.pruefungstermin) : '';
              return `<div class="dash-jg-row" style="display:flex;align-items:center;gap:8px;margin-bottom:4px;font-size:12px">
                <span style="min-width:60px;font-weight:600">${esc(j.bezeichnung)}</span>
                <div style="flex:1;background:var(--clr-sand);border-radius:3px;height:16px;overflow:hidden;display:flex">
                  <div style="width:${j.cnt?Math.round((j.ok_cnt||0)/j.cnt*100):0}%;background:var(--clr-green);height:100%" title="${j.ok_cnt||0} in Ordnung"></div>
                  <div style="width:${j.cnt?Math.round((j.issue_cnt||0)/j.cnt*100):0}%;background:var(--clr-red);height:100%" title="${j.issue_cnt||0} mit Mängeln"></div>
                </div>
                <span style="min-width:30px;text-align:right;font-weight:600">${j.cnt}</span>
                <span style="min-width:50px;font-size:12px;color:var(--clr-text-light)">${pruef?'AP '+pruef:''}</span>
              </div>`;
            }).join('')}
            <div style="margin-top:6px;font-size:12px;color:var(--clr-text-light)">
              <span style="display:inline-block;width:10px;height:10px;background:var(--clr-green);border-radius:2px;vertical-align:middle"></span> In Ordnung
              <span style="display:inline-block;width:10px;height:10px;background:var(--clr-red);border-radius:2px;vertical-align:middle;margin-left:8px"></span> Mängel
              <span style="display:inline-block;width:10px;height:10px;background:var(--clr-sand);border-radius:2px;vertical-align:middle;margin-left:8px"></span> Noch nicht kontrolliert
            </div>
          </div>
        </div>

        <div class="grid-3" style="margin-bottom:16px">
          <!-- Kennzahlen -->
          <div class="card" style="text-align:center">
            <div class="card-header">∑ Kennzahlen</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;text-align:center">
              <div style="padding:8px;background:var(--clr-warm);border-radius:var(--radius)">
                <div style="font-size:24px;font-weight:700;color:var(--clr-forest)">${total}</div>
                <div style="font-size:12px;color:var(--clr-text-light)">Azubis gesamt</div>
              </div>
              <div style="padding:8px;background:var(--clr-warm);border-radius:var(--radius)">
                <div style="font-size:24px;font-weight:700;color:var(--clr-sage)">${verkuerzer}</div>
                <div style="font-size:12px;color:var(--clr-text-light)">Verkürzer (${total?Math.round(verkuerzer/total*100):0}%)</div>
              </div>
              <div style="padding:8px;background:var(--clr-warm);border-radius:var(--radius)">
                <div style="font-size:24px;font-weight:700;color:var(--clr-forest)">${schulen.length}</div>
                <div style="font-size:12px;color:var(--clr-text-light)">Berufsschulen</div>
              </div>
              <div style="padding:8px;background:var(--clr-warm);border-radius:var(--radius)">
                <div style="font-size:24px;font-weight:700;color:var(--clr-sage)">${totalBetriebe}</div>
                <div style="font-size:12px;color:var(--clr-text-light)">Betriebe</div>
              </div>
            </div>
          </div>

          <!-- Mängel-Verteilung -->
          <div class="card">
            <div class="card-header">⚠︎ Häufigste Mängel-Codes</div>
            ${codeEntries.length ? codeEntries.map(([code, cnt]) => {
              const color = 'ABFG'.includes(code) ? 'var(--clr-red)' : 'CDEH'.includes(code) ? 'var(--clr-amber)' : 'var(--clr-sage)';
              return bar(cnt, maxCode, totalCodes, color, code + ' ' + (codeLabels[code]||''), '');
            }).join('') : '<div style="padding:8px;color:var(--clr-text-light);font-size:12px">Keine Mängel erfasst</div>'}
          </div>

          <!-- Nächste Prüfungstermine -->
          <div class="card">
            <div class="card-header">${svgIcon('abschluss', 15)} Anstehende Prüfungen</div>
            ${pruefTermine.length ? pruefTermine.map(p => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid var(--clr-sand);font-size:12px">
                <span><strong>${esc(p.bezeichnung)}</strong> <span style="color:var(--clr-text-light)">(${p.typ})</span></span>
                <span style="font-weight:600">${formatDate(p.pruefungstermin)}</span>
                <span style="color:var(--clr-sage);font-size:12px">${p.cnt} Azubis</span>
              </div>
            `).join('') : '<div style="padding:8px;color:var(--clr-text-light);font-size:12px">Keine anstehenden Prüfungen</div>'}
          </div>
        </div>

        <!-- Top Betriebe -->
        <div class="card" style="margin-bottom:16px">
          <div class="card-header">Betriebe mit den meisten Azubis (Top 10)</div>
          <div class="dash-betriebe-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:0 24px">
            ${topBetriebe.map(b => bar(b.cnt, maxBetrieb, total, 'var(--clr-leaf)', b.name + (b.ort?' ('+b.ort+')':''), b.bid ? 'StammdatenTab.showBetriebAzubis('+b.bid+')' : '')).join('')}
          </div>
        </div>

        <!-- ═══ CHART.JS VISUALISIERUNGEN ═══ -->
        <h3 style="font-size:16px;color:var(--clr-forest-dark);margin:20px 0 12px;border-bottom:2px solid var(--clr-forest);padding-bottom:6px">◔ Diagramme</h3>

        <div class="grid-3" style="margin-bottom:16px">
          <div class="card dash-chart-card" style="text-align:center">
            <div class="card-header">Kontrollfortschritt</div>
            <div class="dash-chart-wrap dash-chart-wrap-sm"><canvas id="chartKontrollfortschritt" style="cursor:pointer"></canvas></div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick → Berichte / Durchsicht</div>
          </div>
          <div class="card dash-chart-card" style="text-align:center">
            <div class="card-header">Geschlechterquote</div>
            <div class="dash-chart-wrap dash-chart-wrap-sm"><canvas id="chartGeschlecht" style="cursor:pointer"></canvas></div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick → Azubi-Liste filtern</div>
          </div>
          <div class="card dash-chart-card" style="text-align:center">
            <div class="card-header">Regionale Verteilung</div>
            <div class="dash-chart-wrap dash-chart-wrap-sm"><canvas id="chartRegionen" style="cursor:pointer"></canvas></div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick → Amt-Filter setzen</div>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:16px">
          <div class="card dash-chart-card" style="text-align:center">
            <div class="card-header">${svgIcon('abschluss', 15)} Schulabschlüsse</div>
            <div class="dash-chart-wrap dash-chart-wrap-sm"><canvas id="chartSchulabschluss" style="cursor:pointer"></canvas></div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick → Azubi-Liste filtern</div>
          </div>
          <div class="card dash-chart-card" style="text-align:center">
            <div class="card-header">▤ Prüfungserfolg</div>
            <div class="dash-chart-wrap dash-chart-wrap-sm"><canvas id="chartPruefungserfolg" style="cursor:pointer"></canvas></div>
            <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick → Azubi-Liste filtern</div>
          </div>
        </div>

        <div class="grid-2" style="margin-bottom:16px">
          <div class="card dash-chart-card">
            <div class="card-header">Mängelverteilung</div>
            <div class="dash-chart-wrap dash-chart-wrap-md"><canvas id="chartMaengelRadar"></canvas></div>
          </div>
        </div>

        <div class="card dash-chart-card" style="margin-bottom:16px">
          <div class="card-header">Fachrichtungen: Gärtner vs. Fachwerker</div>
          <div class="dash-chart-wrap" style="height:${Math.max(140, Math.min(400, frs.length * 30))}px"><canvas id="chartFachrichtungen" style="cursor:pointer"></canvas></div>
          <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Klick auf Balken → Fachrichtung filtern</div>
        </div>

      </div>`;
      })()}
      </div>
    </div>`;
    // Init kontrollstatus slider + charts (can't use <script> in innerHTML)
    setTimeout(() => {
      this._updateKontrollstatus();
      this._renderDashboardCharts();
    }, 80);
  },

  // ── Chart.js Dashboard Rendering ──
  _chartInstances: {},

  _destroyCharts() {
    Object.values(this._chartInstances).forEach(c => { try { c.destroy(); } catch(e) {} });
    this._chartInstances = {};
  },

  _renderDashboardCharts() {
    if (typeof Chart === 'undefined') return;
    this._destroyCharts();

    const gf = App.gf('schueler');
    const _ak = App._extraFilterSql().overrideAktiv ? '1=1' : 's.aktiv=1';
    const total = App.scalar('SELECT COUNT(*) FROM schueler s WHERE ' + _ak + gf) || 0;
    if (!total) return;

    // Color palette
    const C = {
      forest: '#2d5016', leaf: '#4a7c1f', sage: '#7a9a5a', amber: '#d4a017',
      red: '#c0392b', green: '#27ae60', blue: '#2980b9', sand: '#e8e0d0',
      warm: '#faf6f0', purple: '#8e44ad', teal: '#16a085', pink: '#e74c8c',
      orange: '#e67e22', navy: '#2c3e50',
      palette: ['#2d5016','#4a7c1f','#7a9a5a','#d4a017','#c0392b','#2980b9','#8e44ad','#16a085','#e67e22','#e74c8c','#2c3e50','#95a5a6']
    };
    // Dark Mode: Segmentränder, Achsen- und Legendenschrift auf die dunkle Fläche abstimmen
    const darkMode = document.body.classList.contains('dark-mode');
    if (darkMode) { C.warm = '#1F1D1B'; C.sand = '#3F3B36'; C.forest = '#9CC46A'; }
    try { Chart.defaults.color = darkMode ? '#E8E4DF' : '#2A2623'; Chart.defaults.borderColor = darkMode ? '#36322E' : '#E4E1DE'; } catch(e) {}

    const isMobile = window.innerWidth < 768;
    const chartOpts = {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 800, easing: 'easeOutQuart' },
      plugins: { legend: { position: isMobile ? 'bottom' : 'bottom', labels: { font: { size: isMobile ? 10 : 11, family: "'BaWue Sans'" }, padding: isMobile ? 4 : 8, boxWidth: isMobile ? 10 : 12 } } }
    };

    // ── 1) Kontrollfortschritt Donut ──
    try {
      // Azubis mit Mangel zählen als "Mangel", auch wenn sie zusätzlich eine
      // OK-Kontrolle haben. Ohne diesen Vorrang lag derselbe Azubi in BEIDEN
      // Mengen und der Rest ("offen") wurde zu klein bis negativ.
      const issueCnt = App.scalar('SELECT COUNT(DISTINCT s.id) FROM schueler s JOIN kontrollergebnisse ke ON ke.schueler_id=s.id WHERE ke.ergebnis != "" AND ke.ergebnis != "in_ordnung" AND ' + _ak + gf) || 0;
      const okCnt = App.scalar('SELECT COUNT(DISTINCT s.id) FROM schueler s JOIN kontrollergebnisse ke ON ke.schueler_id=s.id WHERE ke.ergebnis="in_ordnung" AND s.id NOT IN (SELECT schueler_id FROM kontrollergebnisse WHERE ergebnis!="" AND ergebnis!="in_ordnung") AND ' + _ak + gf) || 0;
      const openCnt = Math.max(0, total - okCnt - issueCnt);
      const ctx1 = document.getElementById('chartKontrollfortschritt');
      if (ctx1) {
        this._chartInstances.kontroll = new Chart(ctx1, {
          type: 'doughnut',
          data: {
            labels: ['In Ordnung (' + okCnt + ')', 'Mit Mängeln (' + issueCnt + ')', 'Noch offen (' + openCnt + ')'],
            datasets: [{ data: [okCnt, issueCnt, openCnt], backgroundColor: [C.green, C.red, C.sand], borderWidth: 2, borderColor: C.warm }]
          },
          options: { ...chartOpts, cutout: '55%',
            plugins: { ...chartOpts.plugins, tooltip: { callbacks: { label: function(ctx) { return ctx.label + ' (' + Math.round(ctx.parsed/total*100) + '%)'; } } } },
            onClick: (evt, elems) => {
              if (!elems.length) return;
              const idx = elems[0].index;
              if (idx === 0) App.drillDown("s.id IN (SELECT ke2.schueler_id FROM kontrollergebnisse ke2 WHERE ke2.ergebnis='in_ordnung')", '✓ In Ordnung');
              else if (idx === 1) App.drillDown("s.id IN (SELECT ke2.schueler_id FROM kontrollergebnisse ke2 WHERE ke2.ergebnis!='' AND ke2.ergebnis!='in_ordnung')", '✕ Mit Mängeln');
              else App.drillDown("s.id NOT IN (SELECT ke2.schueler_id FROM kontrollergebnisse ke2 WHERE ke2.ergebnis!='')", 'Noch offen');
            }
          }
        });
      }
    } catch(e) { console.warn('Chart kontroll:', e); }

    // ── 2) Geschlechterquote Donut ──
    try {
      const mCnt = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.geschlecht='m'" + gf) || 0;
      const wCnt = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.geschlecht='w'" + gf) || 0;
      const dCnt = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.geschlecht='d'" + gf) || 0;
      const unkn = total - mCnt - wCnt - dCnt;
      const ctx2 = document.getElementById('chartGeschlecht');
      if (ctx2) {
        const labels = [], data = [], colors = [];
        if (mCnt) { labels.push('Männlich (' + mCnt + ')'); data.push(mCnt); colors.push(C.blue); }
        if (wCnt) { labels.push('Weiblich (' + wCnt + ')'); data.push(wCnt); colors.push(C.pink); }
        if (dCnt) { labels.push('Divers (' + dCnt + ')'); data.push(dCnt); colors.push(C.purple); }
        if (unkn) { labels.push('Unbekannt (' + unkn + ')'); data.push(unkn); colors.push(C.sand); }
        const gLabels = labels; // capture for onClick
        const gValues = [mCnt ? 'm' : null, wCnt ? 'w' : null, dCnt ? 'd' : null, unkn ? '' : null].filter(v => v !== null);
        this._chartInstances.geschlecht = new Chart(ctx2, {
          type: 'doughnut',
          data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: C.warm }] },
          options: { ...chartOpts, cutout: '55%', onClick: (evt, elems) => {
            if (!elems.length) return;
            const val = gValues[elems[0].index];
            const lbl = val === 'm' ? '♂ Männlich' : val === 'w' ? '♀ Weiblich' : val === 'd' ? '⚧ Divers' : '? Unbekannt';
            if (val === '') App.drillDown("s.geschlecht='' OR s.geschlecht IS NULL", lbl);
            else App.drillDown("s.geschlecht='" + val + "'", lbl);
          } }
        });
      }
    } catch(e) { console.warn('Chart geschlecht:', e); }

    // ── 3) Regionale Verteilung Donut ──
    try {
      const aemter = App.query("SELECT s.zustaendiges_amt as code, COUNT(s.id) as cnt FROM schueler s WHERE " + _ak + " AND s.zustaendiges_amt != ''" + gf + " GROUP BY s.zustaendiges_amt ORDER BY cnt DESC");
      const ctx3 = document.getElementById('chartRegionen');
      if (ctx3 && aemter.length) {
        const top6 = aemter.slice(0, 6);
        const rest = aemter.slice(6).reduce((s, a) => s + a.cnt, 0);
        const labels = top6.map(a => App.amtLabel(a.code) + ' (' + a.cnt + ')');
        const data = top6.map(a => a.cnt);
        if (rest > 0) { labels.push('Übrige (' + rest + ')'); data.push(rest); }
        this._chartInstances.regionen = new Chart(ctx3, {
          type: 'doughnut',
          data: { labels, datasets: [{ data, backgroundColor: C.palette.slice(0, data.length), borderWidth: 2, borderColor: C.warm }] },
          options: { ...chartOpts, cutout: '50%', onClick: (evt, elems) => {
            if (!elems.length) return;
            const idx = elems[0].index;
            if (idx < top6.length) {
              App.drillDown("s.zustaendiges_amt='" + top6[idx].code + "'", '§ ' + App.amtLabel(top6[idx].code));
            }
          } }
        });
      } else if (ctx3) {
        ctx3.parentElement.querySelector('.card-header').insertAdjacentHTML('afterend', '<p style="color:var(--clr-text-light);font-size:12px;padding:20px">Keine Amt-Daten vorhanden</p>');
      }
    } catch(e) { console.warn('Chart regionen:', e); }

    // ── 4) Mängel-Radar (Polar Area) ──
    try {
      const codeLabels = {A:'Unterschr. Azubi',B:'Unterschr. Ausb.',C:'BS-/ÜBA-Themen',D:'Wetter',E:'Inhaltl. lückenhaft',F:'Berichte fehlen',G:'Datum/KW',H:'Fehltage',I:'Sonstiges'};
      const mRows = App.query("SELECT maengel_codes FROM kw_status ks JOIN schueler s ON ks.schueler_id=s.id WHERE ks.maengel_codes != '' AND ks.maengel_codes != 'H' AND " + _ak + gf);
      const counts = {};
      mRows.forEach(r => r.maengel_codes.split(',').forEach(c => { c = c.trim(); if (c && c !== 'H') counts[c] = (counts[c]||0) + 1; }));
      const codes = 'ABCDEFGI'.split(''); // H excluded (Fehltage = kein Mangel)
      const ctx4 = document.getElementById('chartMaengelRadar');
      if (ctx4 && Object.keys(counts).length) {
        this._chartInstances.maengel = new Chart(ctx4, {
          type: 'polarArea',
          data: {
            labels: codes.map(c => c + ' ' + (codeLabels[c]||'')),
            datasets: [{ data: codes.map(c => counts[c] || 0),
              backgroundColor: ['rgba(192,57,43,0.6)','rgba(192,57,43,0.5)','rgba(212,160,23,0.5)','rgba(212,160,23,0.4)','rgba(192,57,43,0.4)','rgba(192,57,43,0.7)','rgba(212,160,23,0.5)','rgba(122,154,90,0.5)','rgba(122,154,90,0.4)'],
              borderWidth: 1, borderColor: C.warm }]
          },
          options: { ...chartOpts, scales: { r: { ticks: { font: { size: 10 } }, grid: { color: 'rgba(0,0,0,0.05)' } } },
            plugins: { ...chartOpts.plugins, legend: { display: false } } }
        });
      }
    } catch(e) { console.warn('Chart maengel:', e); }

    // ── 5) Schulabschlüsse Donut ──
    try {
      const saLabels = {'1':'ohne Hauptschulabschluss','2':'Hauptschulabschluss','3':'Realschulabschluss','4':'Hochschul-/Fachhochschulreife','5':'Ausland (nicht zuordenbar)'};
      const saColors = {'1':C.red,'2':C.amber,'3':C.blue,'4':C.forest,'5':C.purple};
      const saData = App.query("SELECT s.schulabschluss as sa, COUNT(*) as cnt FROM schueler s WHERE " + _ak + " AND s.schulabschluss != ''" + gf + " GROUP BY s.schulabschluss ORDER BY s.schulabschluss");
      const ctxSA = document.getElementById('chartSchulabschluss');
      if (ctxSA && saData.length) {
        const labels = [], data = [], colors = [];
        saData.forEach(r => {
          labels.push((saLabels[r.sa]||'Sonstige') + ' (' + r.cnt + ')');
          data.push(r.cnt);
          colors.push(saColors[r.sa] || C.sand);
        });
        const saKeys = saData.map(r => r.sa);
        this._chartInstances.schulabschluss = new Chart(ctxSA, {
          type: 'doughnut',
          data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: C.warm }] },
          options: { ...chartOpts, cutout: '55%', onClick: (evt, elems) => {
            if (!elems.length) return;
            const sa = saKeys[elems[0].index];
            App.drillDown("s.schulabschluss='" + sa + "'", 'Abschluss: ' + (saLabels[sa] || 'Code ' + sa));
          } }
        });
      }
    } catch(e) { console.warn('Chart schulabschluss:', e); }

    // ── 5b) Prüfungserfolg Donut ──
    try {
      const bestanden = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.pruefungserfolg='bestanden'" + gf) || 0;
      const nichtBest = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.pruefungserfolg='nicht_bestanden'" + gf) || 0;
      const wdh1Best = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.pruefungserfolg_wdh1='bestanden'" + gf) || 0;
      const wdh1Fail = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.pruefungserfolg_wdh1='nicht_bestanden'" + gf) || 0;
      const wdh2Best = App.scalar("SELECT COUNT(*) FROM schueler s WHERE " + _ak + " AND s.pruefungserfolg_wdh2='bestanden'" + gf) || 0;
      const nochOffen = total - bestanden - nichtBest - wdh1Best - wdh1Fail - wdh2Best;
      const ctxPE = document.getElementById('chartPruefungserfolg');
      if (ctxPE && (bestanden + nichtBest + wdh1Best + wdh1Fail + wdh2Best > 0)) {
        const labels = [], data = [], colors = [];
        if (bestanden) { labels.push('Bestanden (' + bestanden + ')'); data.push(bestanden); colors.push(C.green); }
        if (wdh1Best) { labels.push('WDH1 bestanden (' + wdh1Best + ')'); data.push(wdh1Best); colors.push(C.teal); }
        if (wdh2Best) { labels.push('WDH2 bestanden (' + wdh2Best + ')'); data.push(wdh2Best); colors.push(C.blue); }
        if (nichtBest) { labels.push('Nicht bestanden (' + nichtBest + ')'); data.push(nichtBest); colors.push(C.red); }
        if (wdh1Fail) { labels.push('WDH1 nicht best. (' + wdh1Fail + ')'); data.push(wdh1Fail); colors.push(C.orange); }
        if (nochOffen > 0) { labels.push('Noch offen (' + nochOffen + ')'); data.push(nochOffen); colors.push(C.sand); }
        const peFilters = [];
        if (bestanden) peFilters.push({ where: "s.pruefungserfolg='bestanden'", label: '✓ Prüfung bestanden' });
        if (wdh1Best) peFilters.push({ where: "s.pruefungserfolg_wdh1='bestanden'", label: '✓ WDH1 bestanden' });
        if (wdh2Best) peFilters.push({ where: "s.pruefungserfolg_wdh2='bestanden'", label: '✓ WDH2 bestanden' });
        if (nichtBest) peFilters.push({ where: "s.pruefungserfolg='nicht_bestanden'", label: '✕ Prüfung nicht bestanden' });
        if (wdh1Fail) peFilters.push({ where: "s.pruefungserfolg_wdh1='nicht_bestanden'", label: '✕ WDH1 nicht bestanden' });
        if (nochOffen > 0) peFilters.push({ where: "s.pruefungserfolg='' OR s.pruefungserfolg IS NULL", label: 'Prüfung noch offen' });
        this._chartInstances.pruefungserfolg = new Chart(ctxPE, {
          type: 'doughnut',
          data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: C.warm }] },
          options: { ...chartOpts, cutout: '55%', onClick: (evt, elems) => {
            if (!elems.length) return;
            const f = peFilters[elems[0].index];
            if (f) App.drillDown(f.where, f.label);
          } }
        });
      } else if (ctxPE) {
        ctxPE.parentElement.innerHTML = '<div style="padding:20px;color:var(--clr-text-light);font-size:12px;text-align:center">Noch keine Prüfungsergebnisse vorhanden.<br>Daten werden beim nächsten IBYKUS-Import übernommen.</div>';
      }
    } catch(e) { console.warn('Chart pruefungserfolg:', e); }

    // ── 6) Fachrichtungen Horizontal Bar ──
    try {
      const frs = App.query("SELECT fr.id, fr.bezeichnung, fr.typ, COUNT(s.id) as cnt FROM schueler s JOIN fachrichtungen fr ON s.fachrichtung_id=fr.id WHERE " + _ak + gf + " GROUP BY fr.id ORDER BY cnt DESC");
      const ctx6 = document.getElementById('chartFachrichtungen');
      if (ctx6 && frs.length) {
        this._chartInstances.fachrichtungen = new Chart(ctx6, {
          type: 'bar',
          data: {
            labels: frs.map(f => (f.typ === 'Fachwerker' ? 'FW ' : '') + f.bezeichnung),
            datasets: [{
              label: 'Azubis',
              data: frs.map(f => f.cnt),
              backgroundColor: frs.map(f => f.typ === 'Fachwerker' ? 'rgba(212,160,23,0.7)' : 'rgba(45,80,22,0.7)'),
              borderColor: frs.map(f => f.typ === 'Fachwerker' ? C.amber : C.forest),
              borderWidth: 1, borderRadius: 3
            }]
          },
          options: { ...chartOpts, indexAxis: 'y',
            scales: {
              x: { beginAtZero: true, grid: { color: 'rgba(0,0,0,0.05)' }, ticks: { font: { size: 10 } } },
              y: { grid: { display: false }, ticks: { font: { size: 11, family: "'BaWue Sans'" } } }
            },
            plugins: { ...chartOpts.plugins, legend: { display: false } },
            onClick: (evt, elems) => {
              if (!elems.length) return;
              const fr = frs[elems[0].index];
              if (fr) {
                App.drillDown("s.fachrichtung_id=" + fr.id, '' + (fr.typ === 'Fachwerker' ? 'FW: ' : '') + fr.bezeichnung);
              }
            }
          }
        });
      }
    } catch(e) { console.warn('Chart fachrichtungen:', e); }
  },

  // ════════════════════════════════════════════
  //  STAMMDATEN
  // ════════════════════════════════════════════
  stammdaten() {
    const mc = document.getElementById('mainContent');
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Stammdaten</h2>
        <p>Azubis, Betriebe, Berufsschulen, Klassen und Prüfer verwalten</p>
      </div>
      ${App.filterBadgeHtml()}
      ${this._stammdatenTabsHtml('azubis')}
      <div id="stammdatenContent"></div>
    </div>`;
    StammdatenTab.show('azubis', document.querySelector('.tab-btn.active'));
  },
  // Reiter der Stammdaten; „Import“ ist die eigene Ansicht `import` (kein Menüpunkt mehr)
  STAMMDATEN_TABS: [['azubis', 'Azubis'], ['jahrgaenge', 'Jahrgänge'], ['schulen', 'Berufsschulen'], ['klassen', 'Klassen'], ['betriebe', 'Betriebe'], ['blockplan', 'Blockpläne'], ['pruefer', 'Prüfer']],
  _stammdatenTabsHtml(aktiv) {
    return `<div class="tabs">
        ${this.STAMMDATEN_TABS.map(([k, l]) => `<button class="tab-btn${aktiv === k ? ' active' : ''}" onclick="${App.currentView === 'stammdaten' ? `StammdatenTab.show('${k}',this)` : `App.navigate('stammdaten');setTimeout(()=>StammdatenTab.show('${k}'),0)`}">${l}</button>`).join('')}
        <button class="tab-btn${aktiv === 'import' ? ' active' : ''}" onclick="App.navigate('import')" title="IBYKUS-Export, Landesfachklassen und Ausbilder einlesen">Import</button>
      </div>`;
  },

  // ════════════════════════════════════════════
  //  IMPORT
  // ════════════════════════════════════════════
  importView() {
    const mc = document.getElementById('mainContent');

    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Stammdaten</h2>
        <p>IBYKUS-Export einlesen, Landesfachklassen und Ausbilder nachladen</p>
      </div>
      ${this._stammdatenTabsHtml('import')}
      ${ImportHandler.historieHtml()}

      <div class="card" style="margin-bottom:16px">
        <div class="card-header" style="cursor:pointer" onclick="document.getElementById('csvSection').style.display=document.getElementById('csvSection').style.display==='none'?'':'none'">
          IBYKUS-Import (CSV / Excel) ▾
        </div>
        <div id="csvSection">

          <!-- IBYKUS Anleitung -->
          <div style="background:var(--clr-warm);border:1px solid var(--clr-sand);border-radius:var(--radius);padding:14px 18px;margin-bottom:16px">
            <div style="display:flex;align-items:start;gap:10px">
              <span style="font-size:20px;line-height:1">▤</span>
              <div style="font-size:13px;color:var(--clr-text)">
                <strong style="color:var(--clr-forest-dark)">Anleitung: Daten aus IBYKUS exportieren</strong>
                <ol style="margin:8px 0 0 0;padding-left:20px;line-height:1.7">
                  <li>In <strong>IBYKUS Azubi</strong> unter <em>Auswertungen → Berufsbildungsstatistik</em> die Suchmaske öffnen</li>
                  <li>Filter setzen: die gewünschten Fachrichtungen auswählen – <strong>ohne</strong> Status-Filter, damit auch beendete Verträge (Status ENDE) mitkommen und hier automatisch beendet werden. Wird doch gefiltert, meldet der Import anschließend „nicht im Export enthalten"</li>
                  <li>Suchergebnisse <strong>mit Kopfzeile</strong> in Excel überführen und als <code>.xlsx</code> speichern</li>
                  <li>Die gespeicherte Excel-Datei hier importieren (Drag & Drop oder Klick)</li>
                </ol>
                <div style="margin-top:8px;padding:8px 12px;background:rgba(45,80,22,0.08);border-radius:6px;font-size:12px;color:var(--clr-sage)">
                  <strong>Gut zu wissen:</strong> Der Import in eine bestehende Datenbank aktualisiert bestehende Ausbildungsverhältnisse automatisch (anhand BAV-Ident oder Name+Jahrgang) und fügt neue BAVs hinzu. Kontrolldaten und Wiedervorlagen werden dabei <strong>nicht</strong> zurückgesetzt oder verändert.
                </div>
              </div>
            </div>
          </div>

          <div class="drop-zone" id="dropZone" onclick="document.getElementById('csvFileInput').click()"
               ondragover="event.preventDefault();this.classList.add('dragover')"
               ondragleave="this.classList.remove('dragover')"
               ondrop="event.preventDefault();this.classList.remove('dragover');ImportHandler.handleFile(event.dataTransfer.files[0])">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <p>CSV- oder Excel-Datei hierher ziehen oder klicken (.csv, .xlsx, .xls)</p>
            <input type="file" id="csvFileInput" accept=".csv,.txt,.xlsx,.xls" style="display:none" onchange="ImportHandler.handleFile(this.files[0])">
          </div>
          <details style="margin-top:8px">
            <summary style="cursor:pointer;font-size:12px;color:var(--clr-forest);font-weight:600;padding:4px 0">▤ Alternativ: Daten aus Zwischenablage einfügen (Copy & Paste)</summary>
            <div style="margin-top:6px">
              <textarea id="csvPasteArea" class="form-control" rows="6" maxlength="500000" placeholder="Tabelle aus IBYKUS/Excel kopieren und hier einfügen (Ctrl+V)&#10;&#10;Erste Zeile = Spaltenüberschriften" style="font-size:12px;font-family:monospace;white-space:pre;resize:vertical"></textarea>
              <button class="btn btn-primary btn-sm" style="margin-top:6px" onclick="ImportHandler.handlePaste('csvPasteArea')">Eingefügte Daten importieren</button>
            </div>
          </details>
          <div id="importPreview"></div>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="card-header" style="cursor:pointer" onclick="document.getElementById('lfkSection').style.display=document.getElementById('lfkSection').style.display==='none'?'':'none'">
          Landesfachklasse-Import ▾
        </div>
        <div id="lfkSection" style="display:none">
          <div style="background:var(--clr-warm);border:1px solid var(--clr-sand);border-radius:var(--radius);padding:14px 18px;margin-bottom:16px">
            <div style="display:flex;align-items:start;gap:10px">
              <span style="font-size:20px;line-height:1"></span>
              <div style="font-size:13px;color:var(--clr-text)">
                <strong style="color:var(--clr-forest-dark)">Landesfachklassen aus IBYKUS importieren</strong>
                <p style="margin:8px 0 0;line-height:1.7">
                  Bestimmte Fachrichtungen besuchen in höheren Ausbildungsjahren eine andere Berufsschule (Landesfachklasse).
                  Dieser Import ordnet die Landesfachklassen den Azubis zu.
                </p>
                <div style="margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;font-size:12px">
                  <span><strong>Gemüsebau:</strong> 3. AJ → Heidelberg</span>
                  <span><strong>Obstbau:</strong> 2.+3. AJ → Heilbronn</span>
                  <span><strong>Baumschule:</strong> 3. AJ → OG / Freiburg</span>
                  <span><strong>Stauden:</strong> 3. AJ → Freiburg</span>
                </div>
                <div style="margin-top:8px;padding:8px 12px;background:rgba(45,80,22,0.08);border-radius:6px;font-size:12px;color:var(--clr-sage)">
                  <strong>IBYKUS-Export:</strong> Unter <em>Berichtsheftkontrolle-Export</em> die Spalten
                  <code>Nr.</code>, <code>Besch-Person</code>, <code>Nummer der Klasse</code>, <code>Beschreibung Klasse</code>, <code>Landesfachklasse</code> exportieren.
                </div>
              </div>
            </div>
          </div>
          <div class="drop-zone" id="lfkDropZone" onclick="document.getElementById('lfkFileInput').click()"
               ondragover="event.preventDefault();this.classList.add('dragover')"
               ondragleave="this.classList.remove('dragover')"
               ondrop="event.preventDefault();this.classList.remove('dragover');ImportHandler.handleLFKFile(event.dataTransfer.files[0])">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <p>Landesfachklasse-Export hierher ziehen oder klicken (.csv, .xlsx)</p>
            <input type="file" id="lfkFileInput" accept=".csv,.txt,.xlsx,.xls" style="display:none" onchange="ImportHandler.handleLFKFile(this.files[0])">
          </div>
          <details style="margin-top:8px">
            <summary style="cursor:pointer;font-size:12px;color:var(--clr-forest);font-weight:600;padding:4px 0">▤ Alternativ: Daten aus Zwischenablage einfügen (Copy & Paste)</summary>
            <div style="margin-top:6px">
              <textarea id="lfkPasteArea" class="form-control" rows="6" maxlength="500000" placeholder="Tabelle aus IBYKUS kopieren und hier einfügen (Ctrl+V)&#10;&#10;Spalten: Nr. | Besch-Person | Nummer der Klasse | Beschreibung Klasse | Landesfachklasse" style="font-size:12px;font-family:monospace;white-space:pre;resize:vertical"></textarea>
              <button class="btn btn-primary btn-sm" style="margin-top:6px" onclick="ImportHandler.handlePaste('lfkPasteArea','lfk')">Eingefügte Daten importieren</button>
            </div>
          </details>
          <div id="lfkImportPreview"></div>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="card-header" style="cursor:pointer" onclick="document.getElementById('ausbilderSection').style.display=document.getElementById('ausbilderSection').style.display==='none'?'':'none'">
          Ausbilder-Import ▾
        </div>
        <div id="ausbilderSection" style="display:none">
          <div style="background:var(--clr-warm);border:1px solid var(--clr-sand);border-radius:var(--radius);padding:14px 18px;margin-bottom:16px">
            <div style="display:flex;align-items:start;gap:10px">
              <div style="font-size:13px;color:var(--clr-text)">
                <strong style="color:var(--clr-forest-dark)">Ausbilder aus IBYKUS importieren</strong>
                <p style="margin:8px 0 0;line-height:1.7">
                  Importiert Ausbilder-Daten und ordnet sie automatisch den bestehenden Betrieben zu
                  (über Betriebsnummer oder Betriebsname).
                </p>
                <div style="margin-top:8px;padding:8px 12px;background:rgba(45,80,22,0.08);border-radius:6px;font-size:12px;color:var(--clr-sage)">
                  <strong>Spalten:</strong> Betriebsnummer, Betriebsname, Nachname, Vorname, Telefon, E-Mail, Mobil, Funktion
                </div>
              </div>
            </div>
          </div>
          <div class="drop-zone" id="ausbilderDropZone" onclick="document.getElementById('ausbilderFileInput').click()"
               ondragover="event.preventDefault();this.classList.add('dragover')"
               ondragleave="this.classList.remove('dragover')"
               ondrop="event.preventDefault();this.classList.remove('dragover');ImportHandler.handleAusbilderFile(event.dataTransfer.files[0])">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <p>Ausbilder-Export hierher ziehen oder klicken (.csv, .xlsx)</p>
            <input type="file" id="ausbilderFileInput" accept=".csv,.txt,.xlsx,.xls" style="display:none" onchange="ImportHandler.handleAusbilderFile(this.files[0])">
          </div>
          <div id="ausbilderImportPreview"></div>
        </div>
      </div>

    </div>`;
  },
  // ════════════════════════════════════════════
  //  KONTROLLPLANUNG
  // ════════════════════════════════════════════
  planung() {
    // Gewählten Filter über ein Neuzeichnen behalten (z. B. nach „Aus dem Archiv holen“)
    const planFilterAlt = document.getElementById('planFilter');
    const planFilterVorher = planFilterAlt ? planFilterAlt.value : '';
    const jfkt = App.jgWhere('kt.jahrgang_id');
    let termine = App.query(`SELECT kt.*
      FROM kontrolltermine kt
      WHERE 1=1${jfkt.where}
      ORDER BY kt.geplant_datum DESC`, jfkt.params);
    App.preloadTerminKlassen(termine.map(t => t.id));

    const mc = document.getElementById('mainContent');
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Termine</h2>
        <p>Durchsichten planen – an der Berufsschule, im Büro oder im Betrieb</p>
      </div>
      ${App.filterBadgeHtml()}
      ${PlanungHandler._vorlagenHinweisHtml()}
      <div class="toolbar">
        <div class="toolbar-left">
          <select class="form-control" style="width:auto" onchange="PlanungHandler.filterStatus(this.value)" id="planFilter">
            <option value="geplant" selected>Geplante Termine</option>
            <option value="nachbereitung">Durchgeführt, Nachbereitung offen</option>
            <option value="durchgefuehrt">Durchgeführt (letzte 90 Tage)</option>
            <option value="alt">Archiv (archiviert oder älter als 90 Tage)</option>
            <option value="all">Alle anzeigen</option>
          </select>
          <span class="split">
            <button class="btn btn-primary" onclick="PlanungHandler.addTermin()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              Neuer Termin
            </button>
            ${App.menue('▾', [
              { label: 'Kampagne: je Schule einen Termin anlegen …', onclick: 'PlanungHandler.jahresplanAssistent()', title: 'Je Schule einen Termin mit genau den dort anwesenden Azubis anlegen (inkl. LFK und fremder Ämter)' },
              { trenner: true },
              ...PlanungHandler._kontrollVorlagen().map(v => ({ label: `★ ${v.titel} · ${v.termin}`, onclick: `PlanungHandler._applyVorlage('${v.key}')`, title: `Kontroll-Vorlage: stellt die Kohorten-Filter ein${v.fehlt.length ? ' – fehlt: ' + v.fehlt.join(', ') : ''}` })),
            ], 'Neuer Termin: Kampagne oder Kontroll-Vorlage', 'klein')}
          </span>
        </div>
        <div class="toolbar-right">
          <div class="seg" role="group" aria-label="Ansicht der Termine">
            <button class="seg-btn active" id="planViewTbl" onclick="Views.planAnsicht('tabelle', this)">Tabelle</button>
            <button class="seg-btn" id="planViewCal" onclick="Views.planAnsicht('kalender', this)">Kalender</button>
            <button class="seg-btn" id="planViewJahr" onclick="Views.planAnsicht('jahr', this)" title="Jahreskalender mit Kampagnenfenstern, Blockwochen und Ferien">Jahr</button>
          </div>
          ${App.menue('⋯', [
            { label: '▤ ICS-Export (Kalenderdatei)', onclick: 'PlanungHandler.exportICS()', title: 'Geplante Termine als Kalenderdatei für Outlook' },
          ], 'Weitere Aktionen', 'klein')}
        </div>
      </div>

      <!-- Kalender-Ansicht -->
      <div id="planCalendar" style="display:none;margin-bottom:16px">
        ${(() => {
          // Build 6 months from now
          const now = new Date();
          const months = [];
          for (let i = -1; i < 5; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
            months.push(d);
          }
          return months.map(month => {
            const year = month.getFullYear(), m = month.getMonth();
            const daysInMonth = new Date(year, m + 1, 0).getDate();
            const firstDay = (new Date(year, m, 1).getDay() + 6) % 7; // Mon=0
            const monthName = month.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
            // Find termine in this month
            const mStart = `${year}-${String(m+1).padStart(2,'0')}-01`;
            const mEnd = `${year}-${String(m+1).padStart(2,'0')}-${daysInMonth}`;
            const mTermine = termine.filter(t => t.geplant_datum >= mStart && t.geplant_datum <= mEnd);
            // Mehrere Termine je Tag (zwei Prüfer an zwei Schulen) – vorher
            // überschrieb der zweite den ersten
            const terminDays = {};
            mTermine.forEach(t => {
              const day = parseInt(t.geplant_datum.split('-')[2]);
              const kl = App.getTerminKlassen(t.id);
              const frAj = App.formatTerminFrAj(t.id);
              const ortBs = App.getTerminSchule(t.id);
              const schule = ortBs ? ortBs.name : (kl.length ? kl[0].schule : '');
              const calLabel = t.typ === 'einsendung' ? '✉︎ Einsendung' : (schule || kl.map(k => k.klassenbezeichnung).join('+') || 'ohne Ort');
              (terminDays[day] = terminDays[day] || []).push({ t, label: calLabel, detail: frAj, status: t.status, pruefer: t.pruefer });
            });

            let cells = '';
            for (let i = 0; i < firstDay; i++) cells += '<div></div>';
            for (let d = 1; d <= daysInMonth; d++) {
              const tds = terminDays[d] || [];
              const td = tds[0];
              const isToday = d === now.getDate() && m === now.getMonth() && year === now.getFullYear();
              const bg = td ? (tds.every(x => x.status === 'durchgefuehrt') ? 'var(--clr-green-light)' : 'var(--clr-blue-light)') : '';
              const border = isToday ? '2px solid var(--clr-forest)' : td ? '1px solid var(--clr-sage-light)' : '';
              const tip = tds.map(x => `${x.label} – ${x.detail} – ${x.pruefer}`).join(' | ');
              cells += `<div style="min-height:32px;padding:2px 4px;border-radius:4px;font-size:12px;cursor:${td?'pointer':'default'};background:${bg};border:${border}" ${td ? `onclick="${tds.length > 1 ? `App.navigate('planung')` : `PlanungHandler.editTermin(${td.t.id})`}" title="${esc(tip)}"` : ''}>
                <div style="font-weight:${isToday?'700':'400'};color:${td?'var(--clr-forest-dark)':'var(--clr-text-light)'}">${d}${tds.length > 1 ? ` <span style="font-size:12px;color:var(--clr-sage)">×${tds.length}</span>` : ''}</div>
                ${tds.map(x => `<div style="font-size:12px;color:var(--clr-forest);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.label)}</div><div style="font-size:12px;color:var(--clr-sage);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.detail)}</div>`).join('')}
              </div>`;
            }
            return `<div class="card" style="margin-bottom:8px">
              <div class="card-header" style="padding:8px 12px;font-size:13px">${monthName}</div>
              <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:2px;padding:4px 8px 8px">
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Mo</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Di</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Mi</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Do</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Fr</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">Sa</div>
                <div style="font-size:12px;text-align:center;color:var(--clr-text-light);font-weight:600">So</div>
                ${cells}
              </div>
            </div>`;
          }).join('');
        })()}
      </div>

      <div id="planJahreskalender" style="display:none;margin-bottom:16px"></div>
      <div id="planTable" class="card">
        ${termine.length ? `<table class="data-table" data-export="termine"><thead><tr><th class="sl-th"><input type="checkbox" id="planAlle" aria-label="Alle sichtbaren Termine für eine gemeinsame Auswertung wählen" title="Alle sichtbaren Termine wählen" onchange="Sammel.alle(this.checked)"></th><th>Datum</th><th>Ort</th><th>Klasse(n)</th><th>Jahrgang</th><th>Azubis</th><th>Prüfer</th><th>Status</th><th>Aktionen</th></tr></thead><tbody id="planTableBody">
          ${termine.map(t => {
            const klassen = App.getTerminKlassen(t.id);
            const ortBs = App.getTerminSchule(t.id);
            const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '–');
            const ort = ortBs ? (ortBs.ort || '') : (klassen.length ? klassen[0].schule_ort : '');
            const klassenStr = klassen.map(k => k.klassenbezeichnung).join(' + ') || '–';
            const frStr = [...new Set(klassen.map(k => k.fachrichtung).filter(Boolean))].join(', ') || '–';
            const jgStr = [...new Set(klassen.map(k => k.jg_bez).filter(Boolean))].join(', ') || '–';
            const schuelerCount = App.getTerminSchuelerCount(t.id);
            const wh = t.status === 'geplant' && !t.archiviert_am ? App.terminWiederholer(t.id) : { weg: [], drin: [] };
            return `<tr data-id="${t.id}" data-status="${t.status}" data-alt="${App.terminAktuell(t) === 'alt' ? 1 : 0}" data-archiv="${t.archiviert_am ? 1 : 0}" data-nachbereitet="${t.nachbereitet_am ? 1 : 0}">
            <td class="sl-td"><input type="checkbox" class="chk-termin" value="${t.id}" aria-label="Termin ${formatDate(t.geplant_datum)} für eine gemeinsame Auswertung wählen" ${Sammel.hat(t.id) ? 'checked' : ''} onchange="Sammel.toggle(${t.id}, this.checked)"></td>
            <td data-sort="${t.geplant_datum}"><strong>${formatDate(t.geplant_datum)}</strong> <span style="font-size:12px;color:var(--clr-sage)">KW${getKW(t.geplant_datum)}</span>${t.typ==='einsendung'?' <span style="font-size:12px;padding:1px 5px;background:var(--clr-blue-light);color:var(--clr-blue);border-radius:8px">✉︎</span>':''}${t.bemerkung ? `<div style="font-size:12px;color:var(--clr-text-light);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(t.bemerkung)}">${esc(t.bemerkung)}</div>` : ''}</td>
            <td>${esc(schule)}${ort ? `<div style="font-size:12px;color:var(--clr-text-light)">${esc(ort)}</div>` : ''}</td>
            <td>${esc(klassenStr)}${frStr !== '–' ? `<div style="font-size:12px;color:var(--clr-text-light)">${esc(frStr)}</div>` : ''}</td>
            <td data-sort="${esc(jgStr)}"><span class="badge-status badge-planned">${esc(jgStr)}</span></td>
            <td data-sort="${schuelerCount}">${schuelerCount}${wh.drin.length ? `<div><a href="#" class="wh-marke wh-marke--warn" onclick="Wiederholer.bereinigenDialog();return false" title="${esc(wh.drin.map(s => s.nachname + ', ' + s.vorname).join(' · '))} – Berichtsheft nicht mehr nötig, aber einzeln zugeordnet">⚠ ${wh.drin.length} Wiederholer</a></div>` : ''}${wh.weg.length ? `<div class="wh-leise" style="margin:0" title="${esc(wh.weg.map(s => s.nachname + ', ' + s.vorname).join(' · '))} – Berichtsheft nicht mehr nötig">${wh.weg.length} Wiederholer nicht eingeladen</div>` : ''}</td>
            <td>${esc(t.pruefer)}</td>
            <td data-sort="${t.status}">${statusBadge(t.status)}${t.archiviert_am ? ` <span class="badge-status badge-archiv" title="Archiviert am ${formatDate(t.archiviert_am)} – steht nur noch unter „Archiv“">Archiviert</span>` : ''}${(() => { const k = App.terminKette(t); return k.label ? `<div style="font-size:12px;color:${k.farbe};white-space:nowrap">${esc(k.label)}${k.schritt === 'angefragt' ? ` <a href="#" onclick="PlanungHandler.terminBestaetigen(${t.id});return false" style="color:var(--clr-forest)" title="Zusage der Schule vermerken">✓ bestätigt?</a>` : ''}${k.schritt === 'bestaetigt' || k.schritt === 'angefragt' ? ` <a href="#" onclick="PlanungHandler.terminAnfrageZuruecksetzen(${t.id});return false" style="color:var(--clr-text-light)" title="Anfrage-Vermerk zurücksetzen">↺</a>` : ''}</div>` : ''; })()}</td>
            <td style="white-space:nowrap">
              ${(() => {
                // Ein Hauptknopf je Termin: „Öffnen“ führt auf die Termin-Seite
                // (Vorbereitung → Durchsicht → Nachbereitung → Bögen & Export);
                // der Hinweis nennt die Phase, die dran ist. Alles Weitere im ⋯-Menü.
                const oeffnen = `App.navigate('kontrolle');setTimeout(()=>KontrolleHandler.startKontrolle(${t.id}),100)`;
                const abg = t.status === 'durchgefuehrt';
                const phase = t.nachbereitet_am ? 'Bögen & Export' : abg ? 'Nachbereitung' : t.geplant_datum <= App._heuteIso() ? 'Durchsicht' : 'Vorbereitung';
                const haupt = `<button class="btn btn-sm ${abg && !t.nachbereitet_am ? 'btn-primary' : t.status === 'geplant' ? 'btn-success' : 'btn-secondary'}" onclick="TerminSeite.oeffnen(${t.id})" title="Termin-Seite: ${phase} ist dran">Öffnen</button>`;
                return haupt + ' ' + App.menue('⋯', [
                  { label: '▸ Durchsicht öffnen', onclick: oeffnen, title: 'Direkt in die Übersicht der Durchsicht' },
                  { label: '✎ Termin bearbeiten', onclick: `PlanungHandler.editTermin(${t.id})` },
                  { label: abg ? '✉︎ Ergebnisse an die Schule' : '✉︎ Termin bei der Schule anfragen', onclick: `Workflows.emailSchule(${t.id})` },
                  { label: '▤ Betriebe anschreiben', onclick: `Workflows.seriendruckBetriebe(${t.id})`, title: 'Brief oder CSV je Betrieb' },
                  abg ? null : { label: '✉︎ Azubis anschreiben (BCC)', onclick: `Workflows.emailAzubisBCC(${t.id})`, title: 'Eine E-Mail an alle Azubis des Termins – alle Empfänger im BCC' },
                  { label: '▤ Alle Durchsichtsbögen als PDF', onclick: `PlanungHandler.exportTerminPDF(${t.id})` },
                  { label: '§ Fremde Ämter', onclick: `PlanungHandler.fremdeAemter(${t.id})`, title: 'Ergebnisse der Azubis fremder Ämter je Amt bündeln (PDF + Excel)' },
                  { label: '⎙ Übersichtsliste drucken', onclick: `KontrolleHandler.printUebersicht(${t.id})` },
                  abg ? { label: '↻ Nachholtermin anlegen', onclick: `PlanungHandler.nachholterminAnlegen(${t.id})`, title: 'Für die am Kontrolltag abwesenden Azubis' } : null,
                  { trenner: true },
                  t.archiviert_am
                    ? { label: '↺ Aus dem Archiv holen', onclick: `PlanungHandler.terminArchivieren(${t.id}, false)`, title: 'Termin wieder in den laufenden Listen zeigen' }
                    : { label: '▣ Archivieren', onclick: `PlanungHandler.terminArchivieren(${t.id}, true)`, title: 'Termin ablegen: verschwindet aus den laufenden Listen, bleibt mit allen Ergebnissen erhalten (Filter „Archiv“)' },
                  { label: '✕ Termin löschen', onclick: `PlanungHandler.deleteTermin(${t.id})` },
                ].filter(Boolean), 'Weitere Aktionen zu diesem Termin', 'klein');
              })()}
            </td>
          </tr>`;}).join('')}
        </tbody></table>` : '<div class="empty-state"><h3>Keine Termine geplant</h3><p>Legen Sie einen neuen Kontrolltermin an.</p></div>'}
        <div id="sammelLeiste" class="sammel-leiste" style="display:none" role="region" aria-label="Gewählte Termine"></div>
      </div>
    </div>`;
    // Apply default filter
    const planFilterNeu = document.getElementById('planFilter');
    if (planFilterNeu && planFilterVorher) planFilterNeu.value = planFilterVorher;
    PlanungHandler.filterStatus(planFilterNeu?.value || 'geplant');
    if (typeof Sammel !== 'undefined') Sammel._leiste();
  },

  // ════════════════════════════════════════════
  //  KONTROLLE DURCHFÜHREN
  // ════════════════════════════════════════════
  kontrolle() {
    const mc = document.getElementById('mainContent');
    const jfkt = App.jgWhere('kt.jahrgang_id');
    const termine = App.query(`SELECT kt.*
      FROM kontrolltermine kt
      WHERE 1=1${jfkt.where}
      ORDER BY kt.geplant_datum DESC`, jfkt.params);
    App.preloadTerminKlassen(termine.map(t => t.id));

    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Durchsicht</h2>
        <p>Berichtshefte am Termin durchsehen und die Ergebnisse festhalten</p>
      </div>
      ${App.filterBadgeHtml()}
      <div class="card" id="terminWahlCard">
        <div id="terminWahlKurz" style="display:none"></div>
        <div id="terminWahlVoll">
        <div class="card-header">Termin auswählen</div>
        <div class="form-group">
          ${(() => {
            // Abgeschlossene und alte Termine nicht dauerhaft anbieten: Gruppen
            // „Anstehend" / „Kürzlich" – ältere (auch Nacherfassungen) nur auf Wunsch
            const grp = { anstehend: [], kuerzlich: [], alt: [] };
            termine.forEach(t => { const k = /^Nacherfassung/.test(t.bemerkung || '') ? 'alt' : App.terminAktuell(t); grp[k].push(t); });
            // Gibt es nur ältere Termine, werden sie gezeigt – ein leeres Dropdown hilft niemandem
            const alteZeigen = App.uGet('kontrolle_alte') === '1' || (!grp.anstehend.length && !grp.kuerzlich.length);
            const opt = t => `<option value="${t.id}">${esc(App.formatTerminLabel(t))}</option>`;
            return `<select class="form-control" id="selKontrolltermin" onchange="KontrolleHandler.loadTermin(this.value)">
              <option value="">– Bitte wählen –</option>
              ${grp.anstehend.length ? `<optgroup label="Anstehend / offen (${grp.anstehend.length})">${grp.anstehend.map(opt).join('')}</optgroup>` : ''}
              ${grp.kuerzlich.length ? `<optgroup label="Durchgeführt, letzte ${App.TERMIN_KUERZLICH_TAGE} Tage (${grp.kuerzlich.length})">${grp.kuerzlich.map(opt).join('')}</optgroup>` : ''}
              ${alteZeigen && grp.alt.length ? `<optgroup label="Ältere Termine und Nacherfassungen (${grp.alt.length})">${grp.alt.map(opt).join('')}</optgroup>` : ''}
            </select>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;margin-top:6px;cursor:pointer;color:var(--clr-text-light)">
              <input type="checkbox" ${alteZeigen ? 'checked' : ''} onchange="App.uSet('kontrolle_alte', this.checked ? '1' : '0');Views.kontrolle()" style="accent-color:var(--clr-forest)"> ältere Termine anzeigen${!alteZeigen && grp.alt.length ? ` (${grp.alt.length} ausgeblendet)` : ''}
            </label>`;
          })()}
        </div>
        </div>
      </div>
      <div id="kontrolleContent"></div>
    </div>`;
    // Zuletzt geöffneten Termin wieder aufrufen – ein Wechsel in eine andere
    // Ansicht (Wiedervorlagen, Stammdaten) warf die laufende Kontrolle sonst weg
    const letzter = KontrolleHandler.currentTerminId;
    if (letzter && termine.some(t => t.id === letzter)) {
      document.getElementById('selKontrolltermin').value = letzter;
      KontrolleHandler.loadTermin(letzter);
    }
  },

  // ── Jahreskalender: Kampagnenfenster, Blockwochen je Schule, Ferien BW, Termine ──
  // Ein Umschalter statt drei Knöpfe: Tabelle | Kalender | Jahr
  planAnsicht(art, btn) {
    const z = { tabelle: 'planTable', kalender: 'planCalendar', jahr: 'planJahreskalender' };
    Object.entries(z).forEach(([k, id]) => { const el = document.getElementById(id); if (el) el.style.display = k === art ? '' : 'none'; });
    ['planViewTbl', 'planViewCal', 'planViewJahr'].forEach(id => { const b = document.getElementById(id); if (b) b.classList.toggle('active', b === btn || (!btn && id === { tabelle: 'planViewTbl', kalender: 'planViewCal', jahr: 'planViewJahr' }[art])); });
    if (art === 'jahr') {
      if (!this._jkSj) { const d = new Date(); this._jkSj = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; }
      this.jahreskalender(this._jkSj, this._jkBs || 0);
    }
  },
  jahreskalenderToggle() {
    const box = document.getElementById('planJahreskalender');
    if (!box) return;
    this.planAnsicht(box.style.display !== 'none' ? 'tabelle' : 'jahr');
  },
  jahreskalender(sjStart, bsId) {
    const box = document.getElementById('planJahreskalender');
    if (!box) return;
    this._jkSj = sjStart; this._jkBs = bsId || 0;
    const sj = `${sjStart}/${sjStart + 1}`;
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const heute = todayStr();
    // Kampagnenfenster des Schuljahres (Bezugspunkt 1. September)
    const ref = new Date(sjStart, 8, 1);
    const farben = { kontrolle23: 'var(--clr-amber-light)', zpF: 'var(--clr-blue-light)', zpH: 'var(--clr-blue-light)', apS: 'var(--clr-green-light)', apW: 'var(--clr-green-light)' };
    const vorlagen = PlanungHandler._kontrollVorlagen(ref);
    const fenster = ['zpH', 'apW', 'kontrolle23', 'zpF', 'apS'].map(k => { const f = PlanungHandler._kampFensterRoh(k, ref); return { key: k, von: iso(f.von), bis: iso(f.bis), titel: (vorlagen.find(v => v.key === k) || {}).titel || k }; });
    const ferien = App.ferienBW();
    const termine = App.query("SELECT id, geplant_datum, status, typ, berufsschule_id, bemerkung, pruefer FROM kontrolltermine WHERE geplant_datum BETWEEN ? AND ? AND status != 'abgesagt'", [`${sjStart}-08-01`, `${sjStart + 1}-07-31`]);
    const terminTage = {}; termine.forEach(t => (terminTage[t.geplant_datum] = terminTage[t.geplant_datum] || []).push(t));
    const schulen = App.query('SELECT DISTINCT bs.id, bs.name FROM berufsschulen bs JOIN blockplan b ON b.berufsschule_id=bs.id WHERE b.schuljahr=? ORDER BY bs.name', [sj]);
    const blockKws = {}; // kw → Set(lehrjahre) für die gewählte Schule
    if (bsId) App.query('SELECT kalenderwoche, lehrjahr FROM blockplan WHERE berufsschule_id=? AND schuljahr=?', [bsId, sj]).forEach(r => (blockKws[r.kalenderwoche] = blockKws[r.kalenderwoche] || new Set()).add(r.lehrjahr));
    // „Diese Woche"
    const jetzt = new Date(); const kwJetzt = App._isoKW(jetzt);
    const mo = new Date(jetzt); mo.setDate(mo.getDate() - ((mo.getDay() + 6) % 7)); const so = new Date(mo); so.setDate(so.getDate() + 6);
    const wocheTermine = App.query("SELECT id, geplant_datum, bemerkung FROM kontrolltermine WHERE geplant_datum BETWEEN ? AND ? AND status != 'abgesagt' ORDER BY geplant_datum", [iso(mo), iso(so)]);
    const wocheWV = App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status IN ('offen','ueberfaellig') AND frist_datum BETWEEN ? AND ?", [iso(mo), iso(so)]) || 0;
    const wocheBlock = App.query('SELECT DISTINCT bs.name FROM blockplan b JOIN berufsschulen bs ON bs.id=b.berufsschule_id WHERE b.schuljahr=? AND b.kalenderwoche=? ORDER BY bs.name', [App.schuljahrZu(jetzt), kwJetzt]).map(r => r.name);
    const monate = [];
    for (let i = 0; i < 12; i++) monate.push(new Date(sjStart, 7 + i, 1));
    const monatHtml = (m) => {
      const y = m.getFullYear(), mi = m.getMonth();
      const tage = new Date(y, mi + 1, 0).getDate();
      const first = (new Date(y, mi, 1).getDay() + 6) % 7;
      let cells = '';
      for (let i = 0; i < first; i++) cells += '<div></div>';
      for (let d = 1; d <= tage; d++) {
        const dt = new Date(y, mi, d); const s = iso(dt);
        const fer = ferien.find(f => f.von <= s && s <= f.bis);
        const feier = App.feiertagAm(dt);
        const kamp = fenster.find(f => f.von <= s && s <= f.bis);
        const kw = App._isoKW(dt); const block = bsId && blockKws[kw];
        const tt = terminTage[s] || [];
        const we = dt.getDay() === 0 || dt.getDay() === 6;
        const bg = fer ? 'var(--clr-sand)' : kamp ? farben[kamp.key] : we ? 'transparent' : 'var(--clr-white)';
        const title = [kw ? `KW ${kw}` : '', feier ? 'Feiertag: ' + feier : '', fer ? fer.name : '', kamp ? kamp.titel : '', block ? `Blockwoche LJ ${[...block].sort().join('+')}` : '', ...tt.map(t => `Termin: ${t.bemerkung || ''} (${t.pruefer || '–'})`)].filter(Boolean).join(' · ');
        cells += `<div title="${esc(title)}" style="height:20px;font-size:12px;display:flex;align-items:center;justify-content:center;border-radius:3px;background:${bg};${s === heute ? 'outline:2px solid var(--clr-forest);' : ''}${block ? 'border-bottom:2px solid var(--clr-purple);' : ''}color:${feier ? 'var(--clr-red)' : we && !fer && !kamp ? 'var(--clr-text-light)' : 'var(--clr-text)'};${feier ? 'font-weight:700;' : ''}cursor:${tt.length ? 'pointer' : 'default'}" ${tt.length ? `onclick="PlanungHandler.editTermin(${tt[0].id})"` : ''}>${tt.length ? `<strong style="color:${tt.every(t => t.status === 'durchgefuehrt') ? 'var(--clr-green)' : 'var(--clr-red)'}">●</strong>` : d}</div>`;
      }
      return `<div style="min-width:150px;flex:1"><div style="font-size:12px;font-weight:600;color:var(--clr-forest);margin-bottom:3px">${m.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}</div><div style="display:grid;grid-template-columns:repeat(7,1fr);gap:1px">${cells}</div></div>`;
    };
    box.innerHTML = `<div class="card">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <strong style="font-size:14px;color:var(--clr-forest-dark)">▦ Jahreskalender ${sj}</strong>
        <button class="btn btn-sm btn-secondary" onclick="Views.jahreskalender(${sjStart - 1}, ${bsId || 0})">‹</button>
        <button class="btn btn-sm btn-secondary" onclick="Views.jahreskalender(${sjStart + 1}, ${bsId || 0})">›</button>
        <select class="form-control" style="width:auto;font-size:12px;padding:2px 6px" onchange="Views.jahreskalender(${sjStart}, parseInt(this.value)||0)" title="Blockwochen dieser Schule anzeigen">
          <option value="0">Blockwochen: Schule wählen…</option>
          ${schulen.map(sc => `<option value="${sc.id}" ${sc.id === bsId ? 'selected' : ''}>${esc(sc.name)}</option>`).join('')}
        </select>
        <span style="font-size:12px;color:var(--clr-text-light);display:flex;gap:10px;flex-wrap:wrap;margin-left:auto">
          <span><span style="display:inline-block;width:10px;height:10px;background:var(--clr-amber-light);vertical-align:middle;border-radius:2px"></span> Kontrolle 2.+3. AJ</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:var(--clr-blue-light);vertical-align:middle;border-radius:2px"></span> ZP</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:var(--clr-green-light);vertical-align:middle;border-radius:2px"></span> AP-Zulassung</span>
          <span><span style="display:inline-block;width:10px;height:10px;background:var(--clr-sand);vertical-align:middle;border-radius:2px"></span> Ferien BW</span>
          <span><span style="display:inline-block;width:10px;height:3px;background:var(--clr-purple);vertical-align:middle"></span> Blockwoche</span>
          <span>● Termin</span>
        </span>
      </div>
      <div style="padding:8px 12px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;margin-bottom:10px">
        <strong>Diese Woche (KW ${kwJetzt}):</strong>
        ${wocheTermine.length ? wocheTermine.map(t => `<a href="#" onclick="PlanungHandler.editTermin(${t.id});return false" style="color:var(--clr-forest)">${formatDate(t.geplant_datum)} ${esc(t.bemerkung || 'Termin')}</a>`).join(' · ') : 'keine Termine'}
        · ${wocheWV} Wiedervorlage(n) fällig
        · Blockwochen: ${wocheBlock.length ? esc(wocheBlock.join(', ')) : 'keine Schule mit Blockplan-Eintrag'}
        ${App.istFerien(heute) ? ` · <span style="color:var(--clr-amber)">${esc(App.istFerien(heute))}</span>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:12px">${monate.map(monatHtml).join('')}</div>
      <div style="font-size:12px;color:var(--clr-text-light);margin-top:8px">Rote, fette Zahl = Feiertag (Baden-Württemberg). Ferientermine sind Richtwerte (Einstellungen → Schulferien anpassen). Kampagnenfenster wie in den Kontroll-Vorlagen.</div>
    </div>`;
  },

  // ════════════════════════════════════════════
  //  WIEDERVORLAGEN
  // ════════════════════════════════════════════
  wiedervorlagen() {
    const today = todayStr();
    // Gewählten Filter über ein Neuzeichnen behalten; beim Betreten der Ansicht
    // gilt der Standard, und „eben geändert“ ist vergessen
    const filterAlt = document.getElementById('wvFilter');
    const filterVorher = filterAlt ? filterAlt.value : '';
    // … ebenso der Suchbegriff; nach Gruppieren/Sortieren bleiben Häkchen und Fokus im Suchfeld
    if (!filterAlt) { try { WiedervorlagenHandler._soeben.clear(); WiedervorlagenHandler._suchText = ''; } catch(e) {} }
    const sucheAlt = document.getElementById('wvSuche');
    const sucheFokus = sucheAlt && document.activeElement === sucheAlt ? { a: sucheAlt.selectionStart, e: sucheAlt.selectionEnd } : null;
    const auswahlVorher = WiedervorlagenHandler._auswahlMerken || null; WiedervorlagenHandler._auswahlMerken = null;

    // Update overdue status – must use App.run() so the change is persisted via dirty-tracking
    // Nur schreiben, wenn es etwas zu ändern gibt – sonst hängt jedes Anzeigen der Liste eine Op ans Protokoll
    // Ohne Datum („bei nächster Durchsicht“) nie überfällig – ein leerer Text wäre in SQLite kleiner als jedes Datum
    try { if (App.scalar("SELECT COUNT(*) FROM wiedervorlagen WHERE status='offen' AND frist_datum != '' AND frist_datum < ?", [today])) App.run("UPDATE wiedervorlagen SET status='ueberfaellig' WHERE status='offen' AND frist_datum != '' AND frist_datum < ?", [today]); } catch(e) {}

    const jf = App.jgWhere('s.jahrgang_id');
    const wvs = App.query(`SELECT w.*, s.nachname, s.vorname, s.ausbildungsstaette, s.schulklasse,
      ke.ergebnis as ke_ergebnis, ke.kontrolltermin_id, j.bezeichnung as jahrgang,
      b.name AS b_name, k.klassenbezeichnung AS klasse, kt.geplant_datum AS kt_datum
      FROM wiedervorlagen w
      JOIN schueler s ON w.schueler_id=s.id
      LEFT JOIN kontrollergebnisse ke ON w.kontrollergebnis_id=ke.id
      LEFT JOIN kontrolltermine kt ON ke.kontrolltermin_id=kt.id
      LEFT JOIN betriebe b ON s.betrieb_id=b.id
      LEFT JOIN klassen k ON s.klasse_id=k.id
      LEFT JOIN abschlussjahrgaenge j ON s.jahrgang_id=j.id
      WHERE 1=1${jf.where}
      ORDER BY CASE w.status WHEN 'ueberfaellig' THEN 0 WHEN 'offen' THEN 1 ELSE 2 END, CASE WHEN w.frist_datum='' THEN 1 ELSE 0 END, w.frist_datum`, jf.params);

    // Gruppen und Reihenfolge je Person (WiedervorlagenHandler.ordnung); Suchtext je Zeile
    const ordnung = WiedervorlagenHandler.ordnung();
    // Wiederholer legen kein Heft mehr vor: ihre offenen Wiedervorlagen kennzeichnen
    const whWv = new Map(App.wiederholerWv().map(w => [w.id, w.grund]));
    const whHier = wvs.filter(w => whWv.has(w.id)).length;
    const gruppen = WiedervorlagenHandler._gruppen(wvs, ordnung);
    WiedervorlagenHandler._suchHeu = {};
    wvs.forEach(w => { WiedervorlagenHandler._suchHeu[w.id] = WiedervorlagenHandler._suchHeuVon(w); });

    const mc = document.getElementById('mainContent');
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Wiedervorlagen</h2>
        <p>Nachverfolgung mangelhafter Berichtshefte</p>
      </div>
      ${App.filterBadgeHtml()}
      <div class="toolbar">
        <div class="toolbar-left">
          <select class="form-control" style="width:auto" onchange="WiedervorlagenHandler.filter(this.value, true)" id="wvFilter">
            <option value="unerledigt" selected>Unerledigt (offen + überfällig)</option>
            <option value="ueberfaellig">Nur überfällige</option>
            <option value="offen">Nur offene (Frist läuft)</option>
            <option value="ohne_versand">Unerledigt ohne Anschreiben</option>
            <option value="wiederholer">Unerledigt von Wiederholern</option>
            <option value="erledigt">Nur erledigte</option>
            <option value="all">Alle anzeigen</option>
          </select>
        </div>
        <div class="toolbar-right">
          <button class="btn btn-secondary" onclick="Workflows.sammelErinnerung(false)" title="Je Betrieb eine E-Mail mit allen offenen Nachweisen">✉︎ Sammel-Erinnerung je Betrieb</button>
          <button class="btn btn-secondary" onclick="WiedervorlagenHandler.exportICS()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/></svg>
            ICS-Export
          </button>
        </div>
      </div>
      ${whHier ? `<div class="wh-hinweis" id="wvWiederholer"><span><strong>${whHier} offene Wiedervorlage${whHier > 1 ? 'n' : ''} von Wiederholern</strong> – schon einmal zugelassen, Berichtsheft nicht mehr nötig.</span>
        <button class="btn btn-sm btn-secondary" onclick="const f=document.getElementById('wvFilter');f.value='wiederholer';WiedervorlagenHandler.filter('wiederholer', true)">Anzeigen</button>
        <button class="btn btn-sm btn-primary" onclick="Wiederholer.bereinigenDialog()">Erledigen …</button></div>` : ''}
      <div class="card">
        ${wvs.length ? WiedervorlagenHandler._leisteHtml(ordnung) : ''}
        ${wvs.length ? `<table class="data-table wv-tabelle" data-export="wiedervorlagen" data-sort-eigen="1"><thead><tr>
          <th style="width:30px"><input type="checkbox" id="chkAllWV" onchange="BulkWV.toggleAll(this.checked)" aria-label="Alle angezeigten Wiedervorlagen auswählen" title="Alle angezeigten auswählen"></th>
          <th>${WiedervorlagenHandler._sortKopf('name', 'Azubi', ordnung)}</th><th>${WiedervorlagenHandler._sortKopf('betrieb', 'Betrieb', ordnung)}</th><th>${WiedervorlagenHandler._sortKopf('art', 'Art', ordnung)}</th><th>${WiedervorlagenHandler._sortKopf('frist', 'Frist', ordnung)}</th><th>${WiedervorlagenHandler._sortKopf('status', 'Status', ordnung)}</th><th>Aktionen</th>
        </tr></thead><tbody id="wvTableBody">
          ${gruppen.map(g => (g.label == null ? '' : WiedervorlagenHandler._gruppenKopf(g)) + g.zeilen.map(w => `<tr data-id="${w.id}" data-status="${w.status}" data-versand="${w.versand_datum ? 1 : 0}" data-wh="${whWv.has(w.id) ? 1 : 0}" data-gruppe="${esc(g.key)}">
            <td><input type="checkbox" class="chk-wv" value="${w.id}" onclick="BulkWV.klick(event, this)" onchange="BulkWV.updateBar()" aria-label="Wiedervorlage von ${esc(w.nachname)}, ${esc(w.vorname)} auswählen"></td>
            <td><strong><span class="wv-sn" data-roh="${esc(w.nachname)}">${esc(w.nachname)}</span></strong>, <span class="wv-sv" data-roh="${esc(w.vorname)}">${esc(w.vorname)}</span>${whWv.has(w.id) ? ' ' + Wiederholer.marke(whWv.get(w.id)) : ''}${WiedervorlagenHandler._klasseVon(w) ? `<div class="wv-klasse">Klasse <span class="wv-sk" data-roh="${esc(WiedervorlagenHandler._klasseVon(w))}">${esc(WiedervorlagenHandler._klasseVon(w))}</span></div>` : ''}</td>
            <td><span class="wv-sb" data-roh="${esc(w.ausbildungsstaette)}">${esc(w.ausbildungsstaette)}</span></td>
            <td data-sort="${w.art}"><small>${wvArtLabel(w.art)}</small></td>
            <td data-sort="${w.frist_datum || '9999'}">${w.frist_datum ? esc(App.wvFristText(w, true)) : `<span title="${App.wvFristArt(w) === 'naechste' ? 'Nachholung bei der nächsten Durchsicht – ohne festes Datum' : 'Kein Termin eingetragen – die Wiedervorlage bleibt offen, wird aber nicht überfällig'}">${App.wvFristText(w)}</span>`}${w.versand_datum ? `<div style="font-size:12px;color:var(--clr-text-light)" title="Versandnachweis">✉︎ ${formatDate(w.versand_datum)}${(w.mahnstufe || 0) > 1 ? ` · ${w.mahnstufe}. Anschreiben` : ''}</div>` : (w.status !== 'erledigt' ? '<div style="font-size:12px;color:var(--clr-amber)" title="Noch kein Anschreiben vermerkt">ohne Versand</div>' : '')}</td>
            <td data-sort="${w.status}">${WiedervorlagenHandler.statusWahlHtml(w)}</td>
            <td style="white-space:nowrap">
              ${(() => {
                const offen = w.status !== 'erledigt';
                const haupt = offen
                  ? `<button class="btn btn-sm btn-success" onclick="WiedervorlagenHandler.erledigenDirekt(${w.id})" title="Nachweis eingegangen – Wiedervorlage als erledigt markieren">✓ Erledigt</button>`
                  : `<button class="btn btn-sm btn-secondary" onclick="WiedervorlagenHandler.details(${w.id})" title="Details und Verlauf">Details</button>`;
                return haupt + ' ' + App.menue('⋯', [
                  offen ? { label: '→ Durchsicht öffnen', onclick: `WiedervorlagenHandler.erledigen(${w.id})`, title: 'Berichtsheft erneut durchsehen und als in Ordnung markieren' } : null,
                  offen ? { label: '✉︎ E-Mail an den Betrieb', onclick: `Workflows.emailBetriebWV(${w.id})` }
                    : w.art !== 'beratung_betrieb' ? { label: '✉︎ Bestätigung an den Betrieb', onclick: `Workflows.emailBetriebWV(${w.id})`, title: 'Wiedervorlage erledigt – Entwurf mit dem aktuellen Durchsichtsbogen' } : null,
                  w.kontrolltermin_id ? { label: '▤ Durchsichtsbogen (PDF)', onclick: `PDFExport.generateSingle(${w.kontrolltermin_id},${w.schueler_id})` } : null,
                  offen ? { label: 'ⓘ Details und Verlauf', onclick: `WiedervorlagenHandler.details(${w.id})` } : null,
                  offen ? null : { label: '↺ Wieder öffnen', onclick: `WiedervorlagenHandler.wiederOeffnen(${w.id})`, title: 'Versehentlich erledigt? Wiedervorlage wieder auf offen stellen' },
                ].filter(Boolean), 'Weitere Aktionen', 'klein');
              })()}
            </td>
          </tr>`).join('')).join('')}
        </tbody></table>` : '<div class="empty-state"><h3>Keine Wiedervorlagen</h3><p>Wiedervorlagen werden automatisch bei mangelhaften Kontrollergebnissen erstellt.</p></div>'}
        <!-- Sammelleiste: Aktionen für die angehakten Wiedervorlagen -->
        <div id="bulkBarWV" class="sammel-leiste" style="display:none">
          <span class="sl-text"><strong><span id="bulkCountWV">0</span></strong> ausgewählt</span>
          <button class="btn btn-sm btn-primary" onclick="BulkWV.erledigtSelected()">✓ Als erledigt markieren</button>
          <button class="btn btn-sm btn-secondary" onclick="BulkWV.wiederOeffnenSelected()" title="Erledigte Wiedervorlagen der Auswahl wieder auf offen stellen">↺ Wieder öffnen</button>
          <button class="btn btn-sm btn-secondary" onclick="BulkWV.extendFrist()" title="Neue Frist für die Auswahl setzen – oder die Frist entfernen (ohne Termin)">Frist ändern</button>
          <button class="btn btn-sm btn-secondary" onclick="BulkWV.erinnerungSelected()" title="Je Betrieb eine E-Mail mit den offenen Nachweisen – nur für die angehakten Wiedervorlagen">✉︎ Erinnerung an Betriebe</button>
          <button class="btn btn-sm btn-secondary" onclick="TabellenExport.fuer('wiedervorlagen','xlsx')" title="Die angehakten Wiedervorlagen als Excel-Datei">⬇ Excel</button>
          <button class="btn btn-sm btn-secondary wv-sl-loeschen" onclick="BulkWV.deleteSelected()">Löschen</button>
          <button class="btn btn-sm btn-secondary sl-x" onclick="BulkWV.deselectAll()">Auswahl aufheben</button>
        </div>
      </div>
    </div>`;
    // Apply initial filter
    const filterNeu = document.getElementById('wvFilter');
    if (filterNeu && filterVorher) filterNeu.value = filterVorher;
    // Häkchen nach Gruppieren/Sortieren wieder setzen (vor dem Filter – er nimmt sie ausgeblendeten Zeilen)
    if (auswahlVorher && auswahlVorher.length) {
      const wahl = new Set(auswahlVorher.map(Number));
      document.querySelectorAll('.chk-wv').forEach(c => { if (wahl.has(parseInt(c.value))) c.checked = true; });
    }
    WiedervorlagenHandler.filter(filterNeu?.value || 'unerledigt');
    if (sucheFokus) { const f = document.getElementById('wvSuche'); if (f) { try { f.focus({ preventScroll: true }); f.setSelectionRange(sucheFokus.a, sucheFokus.e); } catch(e) {} } }
  },

  // ════════════════════════════════════════════
  //  BERICHTE
  // ════════════════════════════════════════════
  berichte() {
    const mc = document.getElementById('mainContent');
    const jfkt = App.jgWhere('kt.jahrgang_id');
    // Export-Liste: nur das gewählte Schuljahr (Standard: laufendes) – die
    // Liste wuchs sonst über alle Jahre
    const berSj = this._berExportSj || App.schuljahrZu(new Date());
    const berVon = berSj.slice(0, 4) + '-08-01', berBis = (parseInt(berSj) + 1) + '-07-31';
    const termine = App.query(`SELECT kt.*,
      (SELECT COUNT(*) FROM kontrollergebnisse WHERE kontrolltermin_id=kt.id AND ergebnis != '') as kontrolliert
      FROM kontrolltermine kt
      WHERE kt.status='durchgefuehrt'${jfkt.where} AND kt.geplant_datum BETWEEN '${berVon}' AND '${berBis}'
      ORDER BY kt.geplant_datum DESC`, jfkt.params);
    const berSjListe = App.query("SELECT DISTINCT substr(geplant_datum,1,4) AS j FROM kontrolltermine ORDER BY j DESC").map(r => parseInt(r.j)).filter(Boolean);
    const berSjOptionen = [...new Set([...berSjListe, ...berSjListe.map(j => j - 1), parseInt(berSj)])].sort((a, b) => b - a).map(j => `${j}/${j + 1}`);
    App.preloadTerminKlassen(termine.map(t => t.id));

    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Berichte & Export</h2>
        <p>Durchsichtsbögen, Klassenübersichten und Statistiken exportieren</p>
      </div>
      ${App.filterBadgeHtml()}
      <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:10px">
        Hinweis: Terminliste und Zulassungsliste folgen den aktiven Filtern.
        Klassenübersicht, Excel-Dashboard und Jahresbericht werten immer den
        <strong>gesamten aktiven Bestand</strong> aus.
      </div>

      <div class="card" style="margin-bottom:16px">
        <div class="card-header" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">▤ Durchsichtsbögen exportieren (pro Kontrolltermin)
          <select class="form-control" style="width:auto;margin-left:auto;font-size:12px;padding:2px 6px" onchange="Views._berExportSj=this.value;Views.berichte()" title="Schuljahr der Termine">
            ${berSjOptionen.map(o => `<option value="${o}" ${o === berSj ? 'selected' : ''}>Schuljahr ${o}</option>`).join('')}
          </select></div>
        ${termine.length ? `<table class="data-table"><thead><tr><th>Datum</th><th>Schule</th><th>Klasse(n)</th><th>Kontrolliert</th><th>Export</th></tr></thead><tbody>
          ${termine.map(t => {
            const klassen = App.getTerminKlassen(t.id);
            const ortBs = App.getTerminSchule(t.id);
            const schule = ortBs ? ortBs.name : (klassen.length ? klassen[0].schule : '–');
            const klassenStr = klassen.map(k => k.klassenbezeichnung).join(' + ') || '–';
            return `<tr>
            <td>${formatDate(t.geplant_datum)} <span style="font-size:12px;color:var(--clr-sage)">KW${getKW(t.geplant_datum)}</span></td>
            <td>${esc(schule)}</td>
            <td>${esc(klassenStr)}</td>
            <td>${t.kontrolliert} Azubis</td>
            <td>
              <button class="btn btn-sm btn-secondary" onclick="KontrolleHandler.printUebersicht(${t.id})" title="Übersichtsliste drucken">⎙</button>
              <button class="btn btn-sm btn-primary" onclick="PlanungHandler.exportTerminPDF(${t.id})">▤ Alle Bögen (PDF)</button>
              <button class="btn btn-sm btn-secondary" onclick="BerichteHandler.exportTerminExcel(${t.id})" title="Ergebnisliste aller Azubis dieses Termins als Excel">▤ Excel</button>
              <button class="btn btn-sm btn-secondary" onclick="BerichteHandler.gesamtpaket(${t.id})" title="PDFs + Seriendruck + E-Mail in einem Schritt">Gesamtpaket</button>
            </td>
          </tr>`;}).join('')}
        </tbody></table>` : '<p style="font-size:13px;color:var(--clr-text-light);padding:8px">Keine durchgeführten Kontrolltermine im aktuellen Jahrgang.</p>'}
      </div>

      <div class="grid-3" style="margin-bottom:16px">
        <div class="card" style="cursor:pointer" onclick="BerichteHandler.exportKlasse()">
          <div class="card-header">Klassenübersicht (PDF)</div>
          <p style="font-size:13px;color:var(--clr-text-light)">Ergebnisse einer Klasse als Tabellen-PDF.</p>
        </div>
        <div class="card" style="cursor:pointer" onclick="BerichteHandler.exportEinzel()">
          <div class="card-header">Einzelner Durchsichtsbogen</div>
          <p style="font-size:13px;color:var(--clr-text-light)">Einen einzelnen Azubi-Bogen als PDF.</p>
        </div>
        <div class="card" style="cursor:pointer" onclick="BerichteHandler.exportStatistik()">
          <div class="card-header">Excel-Dashboard</div>
          <p style="font-size:13px;color:var(--clr-text-light)">Rohdaten + Schul-/Betriebs-/Fachrichtungs-/Amt-Statistik als Excel.</p>
        </div>
        <div class="card" style="cursor:pointer;border-left:4px solid var(--clr-green)" onclick="BerichteHandler.zulassungsliste()">
          <div class="card-header">${svgIcon('abschluss', 15)} Zulassungsliste AP</div>
          <p style="font-size:13px;color:var(--clr-text-light)">Zur AP zugelassene Azubis filtern und als PDF/Excel exportieren.</p>
        </div>
        <div class="card" style="cursor:pointer;border-left:4px solid var(--clr-amber)" onclick="BerichteHandler.datenqualitaet()">
          <div class="card-header">Datenqualität IBYKUS</div>
          <p style="font-size:13px;color:var(--clr-text-light)">Datenbestand auf Fehler, Lücken und Duplikate prüfen – sortierbar, filterbar, als Excel-Abarbeitungsliste exportierbar.</p>
        </div>
      </div>
      ${App.statsEnabled() ? `<div class="card" style="cursor:pointer;border-left:4px solid var(--clr-forest)" onclick="BerichteHandler.jahresbericht()">
        <div class="card-header">Jahresbericht generieren</div>
        <p style="font-size:13px;color:var(--clr-text-light)">Gesamtstatistik als PDF: Anzahl kontrolliert, Mängelquote, Top-Codes, Betrieb-Ranking, Vergleich pro Schule.</p>
      </div>` : ''}
    </div>`;
  },

  // ════════════════════════════════════════════
  //  EINSTELLUNGEN
  // ════════════════════════════════════════════
  // Bausteine der Einstellungen und der Wartung (ein Rechenvorspann, zwei Ansichten)
  _einstellungenTeile() {
    // Settings
    const emailFreisprechung = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='email_freisprechung'") || '';
    const rpAdresseP = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_adresse_persoenlich'") || '';
    const rpAdressePost = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_adresse_post'") || '';
    const rpEmail = App.scalar("SELECT wert FROM einstellungen WHERE schluessel='rp_email'") || '';
    const brief = (k) => App.briefEinstellung ? App.briefEinstellung(k) : '';
    const isDark = document.body.classList.contains('dark-mode');

    return {
      darstellung: `        <!-- Darstellung -->
        <div class="card" style="margin-top:16px">
          <div class="card-header">◑ Darstellung</div>
          <div style="padding:8px 0">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;margin-bottom:12px">
              <input type="checkbox" ${isDark?'checked':''} onchange="document.body.classList.toggle('dark-mode',this.checked);try{App.uSet('dark',this.checked?'1':'0')}catch(e){}" style="width:20px;height:20px;accent-color:var(--clr-forest)">
              ☾ Dark Mode
            </label>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;margin-bottom:12px" title="Ganze Oberfläche um 20 % vergrößert – gilt auf diesem Rechner für alle Personen. Zusätzlich lässt sich der Browser mit Strg und + weiter vergrößern; ab einer kleinen Fensterhöhe scrollen die festen Leisten mit.">
              <input type="checkbox" ${App.grosseSchrift ? 'checked' : ''} onchange="App.setGrosseSchrift(this.checked)" style="width:20px;height:20px;accent-color:var(--clr-forest)">
              Große Schrift (dieser Rechner)
            </label>
            <p style="font-size:12px;color:var(--clr-text-light)">Tastenkürzel: <strong>F1</strong> oder <strong>?</strong> für Hilfe, <strong>Ctrl+K</strong> für Suche</p>
          </div>
        </div>
`,
      menue: `      <!-- Sichtbare Menüpunkte -->
      <div class="card" style="margin-top:16px">
        <div class="card-header"><span><span onclick="Views._pinClicked()" style="cursor:default">⌖</span> Sichtbare Menüpunkte</span></div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
          Menüpunkte ein-/ausblenden. Weniger genutzte Funktionen können ausgeblendet werden, um die Sidebar übersichtlich zu halten.
        </p>
        <div class="form-group"><label>Rollenprofil (setzt die Schalter unten)</label>
          <select class="form-control" style="width:auto" onchange="if(this.value){App.setRolle(this.value);Views.einstellungen()}">
            <option value="">– wählen –</option>
            ${Object.entries(App.ROLLEN).map(([k, r]) => `<option value="${k}" ${App.uGet('rolle') === k ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${Object.entries(App.SIDEBAR_FEATURES).map(([key, cfg]) => {
            const vis = App._getSidebarVisibility();
            const isOn = vis[key] !== undefined ? vis[key] : cfg.default;
            return `<label style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);cursor:pointer;font-size:13px">
              <input type="checkbox" ${isOn ? 'checked' : ''} onchange="App._toggleSidebarFeature('${key}',this.checked)" style="accent-color:var(--clr-forest);width:18px;height:18px">
              ${esc(cfg.label)}
            </label>`;
          }).join('')}
        </div>
        <div id="dashboardToggle" style="display:${App.lsGet('bhk_stats_unlocked')==='1'?'':'none'};margin-top:10px;padding:10px 12px;background:var(--clr-warm);border-radius:var(--radius);border:1px solid var(--clr-sand)">
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
            <input type="checkbox" id="togDashboard" ${App.scalar("SELECT wert FROM einstellungen WHERE schluessel='azubi_dashboard_enabled'")==='1'?'checked':''} onchange="Views._toggleDashboard(this.checked)" style="width:18px;height:18px;accent-color:var(--clr-forest)">
            Statistiken &amp; Jahresbericht einblenden
          </label>
        </div>
      </div>

`,
      verbindung: `      <!-- Verbindung: Feldmodus für mobil / VPN -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">⇅ Verbindung (Büro, VPN, Mobilfunk)</div>
        <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);font-size:13px;flex-wrap:wrap">
          <label for="setVerbindung">Diese Leitung ist</label>
          <select id="setVerbindung" class="form-control" style="width:auto" onchange="App.setVerbindung(this.value)">
            <option value="auto" ${App.verbindungsStufe === 'auto' ? 'selected' : ''}>Automatisch (Büro-LAN, misst selbst)</option>
            <option value="langsam" ${App.verbindungsStufe === 'langsam' ? 'selected' : ''}>Langsame Leitung (VPN, Homeoffice)</option>
            <option value="getaktet" ${App.verbindungsStufe === 'getaktet' ? 'selected' : ''}>Getaktete Verbindung (Mobilfunk, SIM)</option>
          </select>
          <span style="color:var(--clr-text-light)">${App.verbindungsStufe === 'getaktet' ? 'Abgleich und Speichern alle 60 s, keine Sicherung und keine Kompaktierung von diesem Rechner, Positionsanzeige je Minute' : App.verbindungsStufe === 'langsam' ? 'Abgleich alle 30 s, Speichern gebündelt (10 s), keine Kompaktierung von diesem Rechner' : 'Takt aus der gemessenen Netzqualität (3 s / 10 s / 30 s)'}</span>
        </div>
        <label style="display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);cursor:pointer;font-size:13px;margin-top:6px">
          <input type="checkbox" ${App.offlineStandAn ? 'checked' : ''} onchange="App.setOfflineStand(this.checked)" style="accent-color:var(--clr-forest);width:18px;height:18px">
          Lokalen Stand für den Offline-Start vorhalten (stündlich, ganze Datenbank in den Browser-Speicher) – nur auf diesem Rechner
        </label>
        <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;font-size:13px;margin-top:6px">
          <label for="setBackupIntervall">Sicherung alle</label>
          <input type="number" class="form-control" id="setBackupIntervall" min="5" max="1440" step="5" value="${Math.round(App.backupIntervallMs() / 60000)}" style="width:80px" onchange="Views.backupIntervallSpeichern(this.value)">
          <span>Minuten (gemeinsam je Datenbank, komprimiert, eine Datei je Intervall). Bei Dateiversionierung auf dem Server reichen 120 bis 240.</span>
        </div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:6px;line-height:1.6">
          Das Tool wartet nie auf das Netzlaufwerk – Abgleich und Speichern laufen im Hintergrund und drosseln sich selbst
          (aktuell: Netzqualität <strong>${esc(App._networkQuality)}</strong>, letzter Abgleich ${App._lastPollMs ? Math.round(App._lastPollMs) + ' ms' : '–'}, letztes Speichern ${App._lastSaveDurationMs ? Math.round(App._lastSaveDurationMs) + ' ms' : '–'}).
          Der Abgleich liest je Takt nur den <strong>Änderungszeiger</strong> (eine winzige Datei) und holt die Protokolle der Kollegen nur, wenn sich dort etwas getan hat – ein voller Rundgang läuft als Sicherheitsnetz alle ${Math.round(App.rundgangIntervallMs() / 60000)} min. Über Mobilfunk/VPN wird jede Dateioperation langsam; die Stufen „Langsame Leitung“ und „Getaktete Verbindung“ nehmen den Takt heraus. Für längere Termine ohne Netz: <strong>Offline-Modus</strong> (Schaltfläche in der Kopfzeile).
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;align-items:center">
          <button class="btn btn-secondary" onclick="App.offlineUmschalten()">${App.offlineModus ? '↻ Wiederverbinden & zusammenführen' : '⇅ Offline-Modus einschalten'}</button>
          <button class="btn btn-secondary" onclick="App._offlineCacheSchreiben().then(ok=>App.toast(ok?'Lokaler Stand gesichert':'Sichern fehlgeschlagen',ok?'success':'error'))" title="Aktuellen Stand im Browser sichern (für „Offline weiterarbeiten" auf dem Startbildschirm)">Lokalen Stand jetzt sichern</button>
          <button class="btn btn-secondary" onclick="App.exportOpPuffer()" title="Lokale, noch nicht übertragene Änderungen als Datei">Änderungen als Datei</button>
          <label class="btn btn-secondary" style="cursor:pointer" title="Änderungsdatei eines anderen Rechners einspielen">Änderungsdatei einspielen <input type="file" accept=".jsonl,.txt" style="display:none" onchange="App.importOpPufferDatei(this.files[0]);this.value=''"></label>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;align-items:center">
          <button class="btn btn-secondary" onclick="Konsole.testDialog()" title="Auflisten, Lesen, Schreibprobe, Uhrversatz und Lebenszeichen messen – mit Befunden in Klartext">⚙ Verbindungstest</button>
          <button class="btn btn-secondary" onclick="Konsole.kopieren()" title="Zustandsbild, Ereignisspur und Konsolenprotokoll in die Zwischenablage (Namen geschwärzt)">▤ Zustandsbild kopieren</button>
          <button class="btn btn-secondary" onclick="Konsole.vollabgleichDialog()" title="Alle Protokolle der Kollegen ab dem Snapshot-Stand neu einlesen – wenn ein Rechner Änderungen der anderen nicht zeigt. Neuere eigene Werte bleiben erhalten.">⟳ Vollabgleich</button>
          <button class="btn btn-secondary" onclick="Konsole.protokolleDialog()" title="Welche Rechner schreiben Protokolle für diese Datenbank, wie groß und wie alt sind sie, was ist hier noch ungelesen – zum Vergleich mit dem anderen Rechner">▤ Protokolle im Ordner</button>          <span style="font-size:12px;color:var(--clr-text-light)">Für die Fehlersuche je Zugangsweg (Büro, VPN, Mobilfunk): Test dort ausführen und Ergebnisse vergleichen. Mehr in der Browser-Konsole (F12): <code>bhk.hilfe()</code>, je Azubi <code>bhk.pruefen(id)</code>. Programmstand: <code>${esc(App.BUILD)}</code>${App._uhrVersatzMs ? ` · Uhrversatz zum Dateiserver ${Math.round(App._uhrVersatzMs / 1000)} s` : ''}</span>
        </div>
        <div style="margin-top:8px;padding:8px 10px;border-left:4px solid ${App.istLeitDb() === false ? 'var(--clr-amber)' : 'var(--clr-green)'};background:${App.istLeitDb() === false ? 'var(--clr-amber-light, #fff7ed)' : 'var(--clr-green-light)'};font-size:13px;line-height:1.6">
          <strong>Gemeinsame Datenbank dieses Ordners:</strong> ${App._leitDb ? `„${esc(App._leitDb.name)}“${App._leitDb.gesetztVon ? ` (festgelegt von ${esc(App._leitDb.gesetztVon)}${App._leitDb.am ? ' am ' + esc(new Date(App._leitDb.am).toLocaleDateString('de-DE')) : ''})` : ''}` : 'noch nicht festgelegt'}.
          ${App.istLeitDb() === false ? `<strong style="color:var(--clr-amber)">Hier ist aber „${esc(App.autoLoadedDbName || '?')}“ geöffnet – Kollegen sehen Änderungen hier nicht.</strong>` : App.istLeitDb() === true ? 'Diese Datenbank ist hier geöffnet – alle Kollegen öffnen sie beim Start automatisch.' : 'Jeder Rechner öffnet die gemeinsame Datei beim Start automatisch, sobald sie festgelegt ist.'}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            <button class="btn btn-secondary btn-sm" onclick="App.switchDB()" title="Verbindung trennen und einen anderen Arbeitsordner oder eine andere Datenbank öffnen">↻ Datenbank wechseln</button>
            ${App.istLeitDb() === false ? `<button class="btn btn-primary btn-sm" onclick="App.zurLeitDb()" title="Änderungen schreiben und mit der gemeinsamen Datenbank neu starten">→ Zur gemeinsamen Datenbank wechseln</button>` : ''}
            ${App.istLeitDb() !== true && App.autoLoadedDbName ? `<button class="btn btn-secondary btn-sm" onclick="App.dieseAlsLeitDb()" title="Die hier geöffnete Datei wird für alle Kollegen die gemeinsame">Diese Datenbank als gemeinsame festlegen</button>` : ''}
          </div>
        </div>
        <div style="font-size:13px;line-height:1.6;margin-top:8px"><strong>Programmstand:</strong> ${esc(App.buildText(App.BUILD))}${App._programmStand ? (App._programmStand.neuer ? ` – <strong style="color:var(--clr-red)">veraltet</strong>, ${esc(App._programmStand.neuer.wer || 'ein Kollege')} nutzt ${esc(App.buildText(App._programmStand.neuer.build))}` : App._programmStand.aelter.length ? ` – ältere Programmdatei bei: ${App._programmStand.aelter.map(a => esc(a.wer) + (a.build ? ' (' + esc(App.buildText(a.build)) + ')' : '')).join(', ')}` : ' – kein Kollege nutzt eine andere') : ''}</div>
        <div style="font-size:13px;line-height:1.6;margin-top:8px"><strong>Arbeitsordner:</strong> „${esc(App.dirHandle ? (App.dirHandle.name || '?') : '–')}“ · Datenbank „${esc(App.autoLoadedDbName || '–')}“${App._ordnerKennung ? ` · Ordner-Kennung <code>${esc(App._ordnerKennung.id)}</code>` : ''}. Alle Kollegen müssen denselben Ordner und dieselbe Datei öffnen – jeder andere Ordner ist eine eigene Welt.</div>
        ${App._ordnerGewechselt ? `<div style="margin-top:8px;padding:8px 10px;border-left:4px solid var(--clr-amber);background:var(--clr-amber-light, #fff7ed);font-size:13px;line-height:1.6"><strong>⚠ Anderer Arbeitsordner als zuletzt:</strong> jetzt „${esc(App._ordnerGewechselt.nach)}“, zuletzt „${esc(App._ordnerGewechselt.von)}“. Wenn das nicht beabsichtigt ist: „Datenbank wechseln“ → Verbindung trennen und den gemeinsamen Ordner wählen.</div>` : ''}
        ${(App._unterordnerMitDb || []).length ? `<div style="margin-top:8px;padding:8px 10px;border-left:4px solid var(--clr-amber);background:var(--clr-amber-light, #fff7ed);font-size:13px;line-height:1.6"><strong>⚠ Unterordner mit eigener Datenbank:</strong> ${App._unterordnerMitDb.map(f => `„${esc(f.ordner)}“ (${[f.datenbanken ? 'Datenbanken/' : '', f.bhk ? '_bhk/' : '', f.sqlite ? f.sqlite + ' × .sqlite' : ''].filter(Boolean).join(', ')})`).join(', ')}. Wählt ein Kollege beim Start diesen Ordner, arbeitet er getrennt von allen anderen. Alte Kopien bitte aus dem Arbeitsordner heraus verschieben.</div>` : ''}
        ${App._bhkFehlt ? `<div style="margin-top:8px;padding:8px 10px;border-left:4px solid var(--clr-red, #b00020);background:#fdecea;font-size:13px;line-height:1.6"><strong>⚠ Unterordner „_bhk“ nicht zugänglich</strong> (${esc(App._bhkFehlt)}). Dieser Rechner schreibt seine Protokolle in den Hauptordner – die Kollegen lesen dort nicht. Ordnerrechte prüfen, Verbindung trennen und neu verbinden.</div>` : ''}
        ${(App._protokolleAusserhalb || []).length ? `<div style="margin-top:8px;padding:8px 10px;border-left:4px solid var(--clr-amber);background:var(--clr-amber-light, #fff7ed);font-size:13px;line-height:1.6"><strong>⚠ Protokolle außerhalb von „_bhk“:</strong> Im Hauptordner liegen ${App._protokolleAusserhalb.length} aktuelle Protokoll-Datei(en) (zuletzt ${esc(new Date(App._protokolleAusserhalb[0].juengste).toLocaleString('de-DE'))}). Ein anderer Rechner konnte „_bhk“ offenbar nicht öffnen und schreibt daneben – seine Änderungen kommen hier nicht an. Dort Ordnerrechte prüfen und neu verbinden; danach die Dateien nach „_bhk“ verschieben.</div>` : ''}
        ${(App._fremdeDatenbanken || []).length ? `<div style="margin-top:8px;padding:8px 10px;border-left:4px solid var(--clr-amber);background:var(--clr-amber-light, #fff7ed);font-size:13px;line-height:1.6">
          <strong>⚠ Andere Datenbank im selben Ordner:</strong> Hier ist „${esc(App.autoLoadedDbName || '?')}“ geöffnet, im Ordner werden aber auch Protokolle für ${App._fremdeDatenbanken.map(e => `„${esc(e.slug)}“ (${e.dateien} Protokolle, zuletzt ${esc(new Date(e.juengste).toLocaleString('de-DE'))})`).join(', ')} geschrieben. Dort arbeitet vermutlich ein Kollege – und keiner sieht die Änderungen des anderen. Alle müssen dieselbe Datei öffnen (Name rechts in der Kopfzeile; beim Start die Datenbank auswählen).
        </div>` : ''}
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:8px;line-height:1.6">
          <strong>Zwei Rechner zeigen für einen Azubi verschiedene Stände?</strong> Erst prüfen, ob beide dieselbe Datenbankdatei geöffnet haben (Name rechts in der Kopfzeile; <code>bhk.pruefen(id)</code> nennt Datenbank, Ordner und Protokolle anderer Datenbanken). Dann auf dem Rechner, dem etwas fehlt, „⟳ Vollabgleich“. Hilft das nicht, hat dieser Rechner die Änderungen des Kollegen <em>verworfen</em>, weil er für dieselben Felder eigene, neuere Werte hatte (Last-Write-Wins; <code>bhk.pruefen(id)</code> zeigt „verworfen“).
          Dann auf dem Rechner mit dem <strong>richtigen</strong> Stand in der Durchsicht ⋯ → <strong>„Stand dieses Rechners für alle übernehmen“</strong> (je Azubi oder für den ganzen Termin über „Weitere Aktionen“): Ergebnis, Wochen, Mängel und Wiedervorlagen werden als neueste Änderung ins Protokoll geschrieben, alle anderen Rechner übernehmen sie. „Änderungen als Datei“ enthält dagegen nur, was dieser Rechner noch <em>nicht</em> ins Protokoll schreiben konnte – nach erfolgreichem Speichern ist die Liste leer.
        </div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:6px">Ablauf für den Kontrolltag ohne Netz: vorher Termin öffnen und „Mein Bereich" je Prüfer festlegen (steht in der Datenbank), Offline-Modus einschalten, am Kontrollort arbeiten, danach „Wiederverbinden &amp; zusammenführen". Doppelt geänderte Felder werden nach der Zusammenführung aufgelistet.</div>
      </div>

`,
      zulassung: `      <!-- Zulassungsregeln (§ 43 BBiG) -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">§ Zulassung zur Abschlussprüfung (§ 43 Abs. 1 Nr. 2 BBiG)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px;line-height:1.6">
          Zulassungsrelevant sind Mängel an den <strong>Tagesberichten und Unterschriften</strong> (Codes A, B, C, E, F, G), an den <strong>Wetterbeobachtungen</strong> (D – für alle Auszubildenden Pflicht), der <strong>Ausbildungsplan</strong> (1.1) und der <strong>ÜBA-Nachweis</strong> (1.5). Sonstiges (I) ist ein Hinweis. Zwischenprüfung, Verzeichnis-Eintrag und Vertragsende (§ 43 Abs. 1 Nr. 1 und 3) prüft die Prüfungsverwaltung.
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px">
          <label for="setFehlzeitenProzent">Fehlzeiten-Schwelle</label>
          <input type="number" id="setFehlzeitenProzent" class="form-control" min="1" max="100" step="0.5" value="${App.fehlzeitenSchwelle()}" style="width:80px;padding:4px 6px" onchange="App.run(&quot;INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('fehlzeiten_prozent',?)&quot;,[this.value]);App.toast('Fehlzeiten-Schwelle gespeichert','success')">
          <span style="font-size:12px;color:var(--clr-text-light)">% der <strong>zurückgelegten</strong> Ausbildungszeit (Praxis der zuständigen Stellen in BW: i.d.R. 10 %, Einzelfallentscheidung). Fehltage sind Krankheit und unentschuldigtes Fehlen – ohne Urlaub und Berufsschule. Ab der Schwelle: Verlängerung nach § 8 Abs. 2 BBiG ansprechen.</span>
        </div>
      </div>
`,
      loeschfrist: typeof DbTools === 'undefined' ? '' : `      <!-- Löschfristen (nur Erinnerung) -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">⌫ Löschfristen</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px;line-height:1.6">Das Tool erinnert auf der Startseite an Jahrgänge, deren Frist abgelaufen ist. Es löscht nie von selbst. Die Frist beginnt mit Ablauf des Kalenderjahres, in dem zuletzt ein Vertrag des Jahrgangs endete oder eine Durchsicht war. <strong>${DbTools.LOESCHFRIST_STANDARD} Jahre sind ein Vorschlag des Programms</strong> – bitte die Frist Ihrer Aktenordnung eintragen.</div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px">
          <label for="setLoeschfrist">Erinnern nach</label>
          <input type="number" id="setLoeschfrist" class="form-control" min="0" max="30" step="1" value="${DbTools.loeschfristJahre()}" style="width:80px;padding:4px 6px" onchange="const n=DbTools.loeschfristSetzen(this.value);this.value=n;App.toast(n?'Löschfrist: '+n+(n===1?' Jahr':' Jahre'):'Erinnerung ausgeschaltet','success')">
          <span>Jahren (0 = nicht erinnern)</span>
          <button class="btn btn-sm btn-secondary" onclick="DbTools.loeschfristDialog()">Jetzt prüfen</button>
        </div>
      </div>
`,
      uba: `      <!-- ÜBA-Sollzahlen je Fachrichtung -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">▣ ÜBA-Bescheinigungen: Sollzahl je Fachrichtung (Pflichtteil 1.5)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Je Zeile <code>Fachrichtungs-Code;Anzahl</code> (IBYKUS-Code, z.B. <code>036;6</code> = GaLaBau sechs Bescheinigungen). Leer = Standard des Programms (GaLaBau 6, Fachwerker 1, übrige 2). Die Zahl ist Praxis des RP, keine Rechtsvorgabe – die ÜBA selbst ist Vertragsanlage (AuGaLa/DEULA).</div>
        <textarea class="form-control" id="setUbaSoll" rows="4" style="font-size:12px;font-family:monospace">${esc(Object.entries(App.ubaSoll()).map(([c, n]) => `${c};${n}`).join('\n'))}</textarea>
        <div style="margin-top:6px"><button class="btn btn-secondary" onclick="const o=App.ubaSollSetzen(document.getElementById('setUbaSoll').value);App.toast(Object.keys(o).length+' Sollzahlen gespeichert','success')">Sollzahlen speichern</button></div>
      </div>

`,
      fristen: `      <!-- Wiedervorlage-Fristen -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">◷ Wiedervorlage-Fristen (Tage)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Standardfristen der Wiedervorlagen je Nachweisweg und für Erinnerung, Nachholung und Beratungsgespräch – Praxis, keine Rechtsvorgabe. Je Zeile <code>Art;Tage</code>; leer = Standard.</div>
        <textarea class="form-control" id="setWvFristen" rows="8" style="font-size:12px;font-family:monospace">${esc(Object.entries(App.wvFristen()).map(([k, v]) => `${k};${v}`).join('\n'))}</textarea>
        <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">${Object.entries(App.WV_FRISTEN_LABELS).map(([k, l]) => `<code>${k}</code> = ${esc(l)}`).join(' · ')}</div>
        <div style="margin-top:6px"><button class="btn btn-secondary" onclick="const o=App.wvFristenSetzen(document.getElementById('setWvFristen').value);App.toast(Object.keys(o).length+' Fristen gespeichert','success')">Fristen speichern</button></div>
      </div>

`,
      kampagnen: `      <!-- Kampagnen-Hinweise -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">★ Kampagnen-Hinweise (Checkliste der Kontroll-Vorlagen)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Hersendungs-Schulen, Fachrichtungs-Ausnahmen und die Zuordnung der Zwischenprüfungen ändern sich jährlich. Eine Zeile je Hinweis; leer = Standard des Programms.</div>
        ${Object.keys(App.KAMPAGNE_HINWEISE_STANDARD).map(k => `<div class="form-group" style="margin-bottom:8px"><label style="font-size:12px">${esc(App.KAMPAGNE_TITEL[k] || k)}</label>
          <textarea class="form-control" id="setKampagne_${k}" rows="3" style="font-size:12px">${esc(App.kampagneHinweise(k).join('\n'))}</textarea></div>`).join('')}
        <div style="margin-top:6px"><button class="btn btn-secondary" onclick="Object.keys(App.KAMPAGNE_HINWEISE_STANDARD).forEach(k=>App.kampagneHinweiseSetzen(k,document.getElementById('setKampagne_'+k).value));App.toast('Kampagnen-Hinweise gespeichert','success')">Hinweise speichern</button>
          <button class="btn btn-secondary" onclick="App.run(&quot;DELETE FROM einstellungen WHERE schluessel='kampagne_hinweise'&quot;);App.toast('Standard wiederhergestellt','success');Views.einstellungen()">Standard</button></div>
      </div>

`,
      lfk: `      <!-- Landesfachklassen-Regeln -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">⇄ Landesfachklassen-Regeln (Fachrichtung → ab Ausbildungsjahr → Schule)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Je Zeile <code>Fachrichtungs-Code;ab AJ</code> oder <code>Fachrichtungs-Code;ab AJ;Schule</code> (IBYKUS-Code, z.B. <code>034;2</code> = Obstbau ab dem 2. Jahr an der Landesfachklasse). Ohne Schule gilt die Landesfachklasse, die IBYKUS beim Azubi nennt. Mit Schule gehen alle Azubis dieser Fachrichtung, die einer Landesfachklasse zugeordnet sind, ab diesem Jahr an die genannte Schule – z.B. <code>033;3;Edith-Stein-Schule Freiburg</code>. Den Namen so schreiben, wie die Schule unter Stammdaten → Berufsschulen heißt. Leer = Standard des Programms.</div>
        <textarea class="form-control" id="setLfkRegeln" rows="8" aria-label="Landesfachklassen-Regeln" style="font-size:12px;font-family:monospace">${esc(App.lfkRegelnText())}</textarea>
        <div style="margin-top:6px"><button class="btn btn-secondary" onclick="Views.saveLfkRegeln()">Regeln speichern</button></div>
        <div id="lfkRegelnStand" style="margin-top:8px">${Views._lfkStandHtml()}</div>
      </div>

`,
      feiertage: (() => {
        const jahr = new Date().getFullYear(), WT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
        const spalte = (j) => `<div class="ft-jahr"><strong>${j}</strong>${App.feiertageImJahr(j).map(f => `<div class="${f.wochentag === 0 || f.wochentag === 6 ? 'ft-we' : ''}" title="${f.wochentag === 0 || f.wochentag === 6 ? 'fällt auf das Wochenende – kein ausfallender Arbeitstag' : ''}">${WT[f.wochentag]} ${f.datum.slice(8, 10)}.${f.datum.slice(5, 7)}. ${esc(f.name)}${f.gesetzlich ? '' : ' <span class="ft-zusatz">(zusätzlich)</span>'}</div>`).join('')}</div>`;
        return `      <!-- Feiertage BW (Fehlzeiten, KW-Raster, Berichtsheft-PDF) -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">▦ Feiertage Baden-Württemberg</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px;line-height:1.5">Die gesetzlichen Feiertage rechnet das Programm selbst (bewegliche aus dem Osterdatum). Sie zählen nicht als Arbeitstage: die <strong>Fehlzeiten-Quote</strong> rechnet Montag bis Freitag ohne Feiertage, das <strong>KW-Raster</strong> markiert Wochen mit Feiertag und warnt bei mehr Fehltagen als Arbeitstagen, die <strong>Berichtsheft-PDF-Prüfung</strong> erwartet an diesen Tagen keinen Tagesbericht.</div>
        <div class="ft-liste">${spalte(jahr)}${spalte(jahr + 1)}</div>
        <label for="setFeiertageZusatz" style="display:block;font-size:13px;font-weight:600;margin:12px 0 4px">Zusätzliche arbeitsfreie Tage</label>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Eine Zeile je Tag: <code>24.12. Heiligabend</code> gilt jedes Jahr, <code>15.05.2026 Brückentag</code> nur in diesem Jahr. Leer = nur die gesetzlichen Feiertage. Gilt für alle Azubis – betriebliche Regelungen einzelner Betriebe gehören nicht hierher.</div>
        <textarea class="form-control" id="setFeiertageZusatz" rows="3" style="font-size:12px;font-family:monospace" placeholder="24.12. Heiligabend">${esc(App.feiertageZusatzRoh())}</textarea>
        <div style="margin-top:6px"><button class="btn btn-secondary" onclick="Views.saveFeiertage()">Speichern</button></div>
      </div>

`; })(),
      ferien: `      <!-- Schulferien BW (für den Jahreskalender) -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">▦ Schulferien Baden-Württemberg (Jahreskalender)</div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:6px">Eine Zeile je Ferienabschnitt: <code>Name;JJJJ-MM-TT;JJJJ-MM-TT</code>. Leer = Richtwerte des Programms. <strong>Jedes Jahr im August prüfen</strong>, ob das neue Schuljahr eingetragen ist (Richtwerte reichen bis Sommer 2028).</div>
        <textarea class="form-control" id="setFerienBW" rows="6" style="font-size:12px;font-family:monospace">${esc(App.ferienBW().map(f => `${f.name};${f.von};${f.bis}`).join('\n'))}</textarea>
        <div style="margin-top:6px;display:flex;gap:6px"><button class="btn btn-secondary" onclick="Views.saveFerien()">Ferien speichern</button>
          <button class="btn btn-secondary" onclick="App.run(&quot;DELETE FROM einstellungen WHERE schluessel='ferien_bw'&quot;);App.toast('Richtwerte wiederhergestellt','success');Views.einstellungen()">Richtwerte</button></div>
      </div>

`,
      kontakt: `      <!-- Kontaktdaten für E-Mails und PDFs -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">✉︎ Kontaktdaten (für E-Mails & PDFs)</div>
        <div class="form-group"><label>E-Mail Freisprechung</label>
          <input class="form-control" id="setEmailFreispr" value="${esc(emailFreisprechung)}" placeholder="Freisprechung.GB@rpf.bwl.de">
        </div>
        <div class="form-group"><label>RP-Adresse (persönlich, für Wiedervorlagen)</label>
          <textarea class="form-control" id="setRPPers" rows="2" style="font-size:12px">${esc(rpAdresseP)}</textarea>
        </div>
        <div class="form-group"><label>RP-Adresse (Post, für Serienbriefe)</label>
          <textarea class="form-control" id="setRPPost" rows="2" style="font-size:12px">${esc(rpAdressePost)}</textarea>
        </div>
        <div class="form-group"><label>Funktions-E-Mail Berichtsheftkontrolle (Absender/Kopie bei allen E-Mails)</label>
          <input class="form-control" id="setRPEmail" value="${esc(rpEmail)}" placeholder="berichtsheft.GB@rpf.bwl.de">
          <div style="font-size:12px;color:var(--clr-text-light);margin-top:3px">Wird bei Sammel-E-Mails an Betriebe als Empfänger („An") eingesetzt und in Vorlagen als {rp_email}. Prüfer-E-Mails werden unter Stammdaten → Prüfer gepflegt.</div>
        </div>
        <button class="btn btn-primary" onclick="Views.saveEinstellungen()">Einstellungen speichern</button>
      </div>

`,
      briefkopf: `      <!-- Briefbogen für PDF-Briefe an Betriebe -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">▤ Briefbogen für Briefe an Betriebe</div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">Die Briefe (Planung → „Briefe“, Nachbereitung → „Brief“ je Betrieb) öffnen im Brief-Editor: Vorschau des Briefs, jedes Feld direkt änderbar, Ausgabe als PDF, Word oder E-Mail-Entwurf mit dem Brief als Anhang. Sie folgen dem Briefbogen des Regierungspräsidiums: Logo, Rücksendeangabe, Anschrift im Fensterfeld, rechts Abteilung, Ansprechperson (Name, Telefon und E-Mail aus Stammdaten → Prüfer), Geschäftszeichen, Datum und Kontrolltermin; nach der Kontrolle eine Übersicht je Azubi mit Ergebnis, Wiedervorlage und Fehltagen; Platz für die Unterschrift, Anlagen, Fußzeile mit Datenschutzhinweis und Dienstgebäude. Vorbelegt sind die Angaben des RP Freiburg, Abteilung 3.</p>
        <div class="form-group"><label>Antwortadresse für Betriebe und Azubis (E-Mail im Briefkopf, „Antwort an“ der E-Mail-Entwürfe, E-Mail in den Texten an Betriebe)</label><input class="form-control" id="setBriefAntwort" value="${esc(brief('antwort'))}" placeholder="leer = E-Mail der Sachbearbeitung"></div>
        <div class="form-group"><label>Name zur Antwortadresse</label><input class="form-control" id="setBriefAntwortName" value="${esc(brief('antwort_name'))}"></div>
        <div class="form-group"><label>Abteilung (Kopf rechts)</label><input class="form-control" id="setBriefAbteilung" value="${esc(brief('abteilung'))}"></div>
        <div class="form-group"><label>Rücksendeangabe (Zeile über der Anschrift)</label><input class="form-control" id="setBriefRuecksende" value="${esc(brief('ruecksende'))}"></div>
        <div class="form-group"><label>Geschäftszeichen</label><input class="form-control" id="setBriefGz" value="${esc(brief('geschaeftszeichen'))}" placeholder="leer = ohne Geschäftszeichen"></div>
        <div class="form-group"><label>Fußzeile: Dienstgebäude, Paketadresse, E-Mail, Telefon, Homepage, Serviceportal (Einträge mit | trennen, drei Spalten à zwei Zeilen)</label><textarea class="form-control" id="setBriefFuss" rows="2" style="font-size:12px">${esc(brief('fusszeile'))}</textarea></div>
        <div class="form-group"><label>Datenschutzhinweis (über der Fußzeile)</label><textarea class="form-control" id="setBriefDatenschutz" rows="2" style="font-size:12px">${esc(brief('datenschutz'))}</textarea></div>
        <div class="form-group"><label>Anlagen nach der Kontrolle (eine je Zeile; vor der Kontrolle gibt es keine Anlagen)</label><textarea class="form-control" id="setBriefAnlagen" rows="2" style="font-size:12px">${esc(brief('anlagen'))}</textarea></div>
        <button class="btn btn-primary" onclick="Views.saveEinstellungen()">Einstellungen speichern</button>
      </div>

`,
      aemter: `      <!-- E-Mail-Adressen fremder Ämter -->
      ${(() => {
        const aemter = App.query(`SELECT DISTINCT zustaendiges_amt AS amt FROM schueler WHERE zustaendiges_amt IS NOT NULL AND zustaendiges_amt != '' AND zustaendiges_amt != ? ORDER BY 1`, [App.EIGENES_AMT]).map(r => r.amt);
        const gespeichert = App.aemterEmails();
        Object.keys(gespeichert).forEach(a => { if (!aemter.includes(a)) aemter.push(a); });
        if (!aemter.length) return '';
        return `<div class="card" style="margin-top:16px">
          <div class="card-header">§ E-Mail-Adressen der zuständigen Ämter</div>
          <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
            Azubis anderer Zuständigkeitsbereiche werden an unseren Schulen mitkontrolliert. Für das Übergabeschreiben
            (Termin → „§ Ämter") wird hier die Adresse des jeweiligen Ausbildungsberaters hinterlegt.
          </p>
          <div style="display:grid;grid-template-columns:auto 1fr;gap:6px 12px;align-items:center;max-width:640px">
            ${aemter.map(a => `<label style="font-size:13px;white-space:nowrap">${esc(App.amtLabel(a))}</label>
              <input class="form-control amt-email" data-amt="${esc(a)}" value="${esc(gespeichert[a] || '')}" placeholder="ausbildungsberatung@rp….bwl.de" style="font-size:12px">`).join('')}
          </div>
          <button class="btn btn-primary btn-sm" style="margin-top:10px" onclick="Views.saveAemterEmails()">Ämter-Adressen speichern</button>
        </div>`;
      })()}

`,
      vorlagen: `      <!-- Vorlagen für E-Mails & Briefe -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">✉︎ Vorlagen für E-Mails &amp; Briefe</div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
          Alle automatisch erzeugten Schreiben (Schule, Betriebe, Wiedervorlagen, Nachholung, Übergabe an andere Ämter)
          basieren auf diesen Vorlagen. Platzhalter in geschweiften Klammern werden beim Öffnen automatisch gefüllt;
          geänderte Vorlagen gelten für alle Nutzer dieser Datenbank.
        </p>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
          <select class="form-control" id="vorlTyp" style="max-width:420px" onchange="Views._vorlageLaden()">
            ${Object.entries(App.VORLAGEN).map(([k, v]) => `<option value="${k}">${esc(v.titel)}${App.getVorlage(k).angepasst ? ' ✎' : ''}</option>`).join('')}
          </select>
          <span id="vorlStatus" style="font-size:12px;color:var(--clr-text-light)"></span>
        </div>
        <div class="form-group"><label>Betreff</label><input class="form-control" id="vorlBetreff" style="font-size:12px"></div>
        <div class="form-group"><label>Text</label><textarea class="form-control" id="vorlBody" rows="14" style="font-size:12px;font-family:inherit;line-height:1.45"></textarea></div>
        <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:4px">Platzhalter (Klick fügt an der Cursorposition ein):</div>
        <div id="vorlPlatzhalter" style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" onclick="Views.saveVorlage()">Vorlage speichern</button>
          <button class="btn btn-secondary btn-sm" onclick="Views.resetVorlage()">Standardtext wiederherstellen</button>
          <button class="btn btn-secondary btn-sm" onclick="Views.vorschauVorlage()">Vorschau mit Beispieldaten</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;margin-top:10px;padding-top:8px;border-top:1px solid var(--clr-sand)" title="Datenminimierung: Die Schule braucht Zahlen und die Abwesenden; Mängeldetails je Azubi gehen an die Betriebe">
          <input type="checkbox" id="setSchuleErgebnisNamen" ${App.schuleErgebnisMitNamen() ? 'checked' : ''} style="accent-color:var(--clr-forest)" onchange="App.run(&quot;INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('schule_ergebnis_namen',?)&quot;,[this.checked?'1':'0']);App.toast(this.checked?'Ergebnis-Mail mit Namensliste':'Ergebnis-Mail nur mit Zahlen (Namen nur der Abwesenden)','success')">
          Ergebnis-Mail an die Schule <strong>mit Namensliste je Ergebnis</strong> (Standard: nur Zahlen, Namen nur der Abwesenden)
        </label>
        <div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--clr-sand)">
          <label for="setDigitalHinweis" style="font-size:13px;font-weight:600;display:block;margin-bottom:4px">Hinweis „Berichtsheft digital vorlegen“ in den Terminankündigungen <span style="font-weight:400;color:var(--clr-text-light)">(Platzhalter {digital_hinweis})</span></label>
          <textarea class="form-control" id="setDigitalHinweis" rows="3" style="font-size:12px;font-family:inherit;line-height:1.45" onchange="App.digitalHinweisSetzen(this.value);App.toast(this.value.trim() ? 'Hinweis zur digitalen Vorlage gespeichert' : 'Die Ankündigungen enthalten keinen Hinweis zur digitalen Vorlage mehr','success')">${esc(App.digitalHinweisRoh())}</textarea>
          <div style="font-size:12px;color:var(--clr-text-light);margin-top:4px">Steht in den Ankündigungen an Betriebe und Azubis (E-Mail, BCC, Brief). Leer = kein Hinweis. {antwort_email} = Antwortadresse aus Kontakt → Briefbogen. <a href="#" onclick="event.preventDefault();App.digitalHinweisSetzen(App.DIGITAL_HINWEIS_STANDARD);document.getElementById('setDigitalHinweis').value=App.DIGITAL_HINWEIS_STANDARD;App.toast('Standardtext wiederhergestellt','success')">Standardtext wiederherstellen</a></div>
        </div>
      </div>

`,
      backups: `      <!-- Backups & Papierkorb -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">⟲ Backups &amp; Papierkorb</div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
          <strong>Papierkorb:</strong> Gelöschte Azubis und Kontrolltermine bleiben 90 Tage samt aller Ergebnisse,
          Wiedervorlagen und Bemerkungen wiederherstellbar. <strong>Backups:</strong> Sicherungen der gesamten
          Datenbank aus <code>_bhk/backups/</code>; eine Wiederherstellung ersetzt den gemeinsamen Datenstand
          <em>für alle Nutzer</em> – der aktuelle Stand wird vorher automatisch gesichert.
        </p>
        <div id="papierkorbBox">${Views._papierkorbHtml()}</div>
        <div id="backupBox" style="margin-top:12px"><div style="font-size:12px;color:var(--clr-text-light)">Backups werden geladen…</div></div>
      </div>

`,
      dbtools: `      <!-- Datenbank-Tools: Bestand, Verdichten, Jahrgänge mit Archiv löschen, Aufräumen/Neuaufbau -->
      ${typeof DbTools !== 'undefined' ? DbTools.cardHtml() : ''}

`,
      textbausteine: `      <!-- Textbausteine für Bemerkungen + Sonstiges -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">✎ Textbausteine für Bemerkungen</div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
          Diese Textbausteine erscheinen als klickbare Auswahl im Bemerkungsfeld und im „I – Sonstiges"-Modal.
        </p>
        <div id="textbausteineList"></div>
        <div style="display:flex;gap:6px;margin-top:8px">
          <input class="form-control" id="newTextbaustein" placeholder="Neuen Textbaustein eingeben…" style="flex:1;font-size:12px"
            onkeydown="if(event.key==='Enter'){Views.addTextbaustein();event.preventDefault()}">
          <button class="btn btn-sm btn-primary" onclick="Views.addTextbaustein()">+ Hinzufügen</button>
        </div>
      </div>

`,
      word: `      <!-- Word-Vorlage für Serienbriefe -->
      <div class="card" style="margin-top:16px">
        <div class="card-header">✎ Word-Vorlage für Serienbriefe an Betriebe</div>
        <p style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">
          Laden Sie eine .docx-Datei hoch, die als Vorlage für Serienbriefe an Betriebe verwendet wird. Verwenden Sie geschweifte Klammern für Platzhalter.
        </p>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
          <input type="file" id="wordTemplateUpload" accept=".docx" style="display:none" onchange="Views.uploadWordTemplate(this.files[0])">
          <button class="btn btn-sm btn-secondary" onclick="document.getElementById('wordTemplateUpload').click()">Vorlage hochladen (.docx)</button>
          ${App.scalar("SELECT wert FROM einstellungen WHERE schluessel='word_template_name'") ? `<span style="font-size:12px;color:var(--clr-green)">✓ ${esc(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='word_template_name'") || '')}</span>
          <button class="btn btn-sm" style="font-size:12px;padding:2px 6px;background:var(--clr-red-light);color:var(--clr-red);border:1px solid var(--clr-red)" onclick="App.confirm('Word-Vorlage wirklich entfernen? Serienbriefe werden dann wieder als Standard-PDF erzeugt.',{titel:'Word-Vorlage entfernen',ok:'Entfernen',gefaehrlich:true}).then(ok=>{if(ok){App.run(&quot;DELETE FROM einstellungen WHERE schluessel IN ('word_template','word_template_name')&quot;);Views.einstellungen();App.toast('Word-Vorlage entfernt','success')}})">✕ Entfernen</button>` : '<span style="font-size:12px;color:var(--clr-text-light)">Keine Vorlage hinterlegt (Standard-PDF wird verwendet)</span>'}
        </div>
        <details>
          <summary style="cursor:pointer;font-size:12px;color:var(--clr-forest);font-weight:600">Verfügbare Platzhalter anzeigen</summary>
          <div style="padding:8px;background:var(--clr-warm);border-radius:var(--radius);margin-top:6px;font-size:12px;font-family:monospace;line-height:2">
            <div><code>{betrieb_name}</code> – Betriebsname (Nachname)</div>
            <div><code>{betrieb_vorname}</code> – Betriebsvorname</div>
            <div><code>{betrieb_zusatzbezeichnung}</code> – Zusatzbezeichnung</div>
            <div><code>{betrieb_firma}</code> – Firmenbezeichnung (= Zusatz falls vorhanden)</div>
            <div><code>{betrieb_ansprechpartner}</code> – Ansprechpartner</div>
            <div><code>{betrieb_strasse}</code> – Straße</div>
            <div><code>{betrieb_plz}</code> – PLZ</div>
            <div><code>{betrieb_ort}</code> – Ort</div>
            <div><code>{azubi_namen}</code> – Alle Azubi-Namen (kommagetrennt)</div>
            <div><code>{azubi_anzahl}</code> – Anzahl Azubis</div>
            <div><code>{kontrolldatum}</code> – Datum der Kontrolle</div>
            <div><code>{schule}</code> – Name der Berufsschule</div>
            <div><code>{klassen}</code> – Klassenbezeichnungen</div>
            <div><code>{fachrichtung}</code> – Fachrichtung(en)</div>
            <div><code>{pruefer}</code> – Prüfer-Name(n)</div>
            <div><code>{rp_adresse}</code> – RP-Postadresse</div>
            <div><code>{datum_heute}</code> – Heutiges Datum</div>
            <div><code>{maengel_liste}</code> – Auflistung der Mängel pro Azubi (KW + Codes)</div>
            <div><code>{ergebnis_details}</code> – Ergebnis pro Azubi (Name + Ergebnis)</div>
            <div><code>{betrieb_email}</code> – E-Mail-Adresse des Betriebs</div>
            <div><code>{frist_datum}</code> – Wiedervorlage-Frist</div>
          </div>
        </details>
        <button class="btn btn-sm btn-secondary" style="margin-top:8px" onclick="Views.downloadSampleTemplate()">▤ Beispiel-Vorlage herunterladen</button>
      </div>

`,
      logbuch: `      <!-- Änderungs-Logbuch -->
      ${(() => {
        const logCount = App.scalar("SELECT COUNT(*) FROM aenderungslog WHERE ibykus_relevant=1 AND exportiert=0") || 0;
        const logAll = App.scalar("SELECT COUNT(*) FROM aenderungslog") || 0;
        return `<div class="card" style="margin-top:16px">
          <div class="card-header">▤ Änderungs-Logbuch ${logCount > 0 ? `<span style="background:var(--clr-red);color:white;padding:2px 8px;border-radius:10px;font-size:12px;margin-left:8px">${logCount} offen</span>` : ''}</div>
          <p style="font-size:13px;color:var(--clr-text-light);padding:0 12px">Datenänderungen an Azubi-Stammdaten für den Nachtrag in IBYKUS. ${logAll} Einträge gesamt, davon ${logCount} noch nicht exportiert.</p>
          <div style="padding:8px 12px 12px;display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm" onclick="Views.showLogbuch()">Logbuch anzeigen</button>
            <button class="btn btn-secondary btn-sm" onclick="Views.exportLogbuch()">▤ Als CSV exportieren</button>
            ${logCount > 0 ? `<button class="btn btn-sm" style="background:var(--clr-green);color:white;border:none" onclick="App.run('UPDATE aenderungslog SET exportiert=1 WHERE exportiert=0');Views.einstellungen();App.toast(${logCount}+' Einträge als exportiert markiert','success')">✓ Alle als exportiert markieren</button>` : ''}
          </div>
        </div>`;
      })()}

`,
      historie: `      <!-- Import-Historie (aus der Datenbank, mit Detail-Ansicht) -->
      <div style="margin-top:16px">${ImportHandler.historieHtml(20)}</div>

`,
      dupes: `      <!-- Betrieb-Duplikate -->
      ${(() => {
        const dupes = App.query(`SELECT b1.id as id1, b1.name as name1, b2.id as id2, b2.name as name2
          FROM betriebe b1, betriebe b2
          WHERE b1.id < b2.id AND (
            b1.name = b2.name
            OR (length(b1.name) > 5 AND b2.name LIKE '%' || b1.name || '%')
            OR (length(b2.name) > 5 AND b1.name LIKE '%' || b2.name || '%')
          ) LIMIT 10`);
        if (!dupes.length) return '';
        return `<div class="card" style="margin-top:16px;border-left:4px solid var(--clr-amber)">
          <div class="card-header">Mögliche Betrieb-Duplikate (${dupes.length})</div>
          <div style="font-size:12px;color:var(--clr-text-light);margin-bottom:8px">Diese Betriebe könnten identisch sein. Prüfen und ggf. unter Stammdaten → Betriebe zusammenführen.</div>
          <table class="data-table"><thead><tr><th>Betrieb A</th><th>Betrieb B</th><th>Aktion</th></tr></thead><tbody>
            ${dupes.map(d => `<tr>
              <td>${esc(d.name1)} <span style="color:var(--clr-text-light);font-size:12px">#${d.id1}</span></td>
              <td>${esc(d.name2)} <span style="color:var(--clr-text-light);font-size:12px">#${d.id2}</span></td>
              <td><button class="btn btn-sm btn-secondary" onclick="Views.mergeBetriebe(${d.id1},${d.id2})" style="font-size:12px">Zusammenführen</button></td>
            </tr>`).join('')}
          </tbody></table>
        </div>`;
      })()}
`,
    };
  },
  EINST_TABS: [['persoenlich', 'Persönlich'], ['kontakt', 'Kontakt & Vorlagen'], ['regeln', 'Regeln & Textbausteine']],
  einstellungen() {
    const mc = document.getElementById('mainContent');
    const t = this._einstellungenTeile();
    const tab = this.EINST_TABS.some(x => x[0] === App.uGet('einst_tab')) ? App.uGet('einst_tab') : 'persoenlich';
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Einstellungen</h2>
        <p>Darstellung und Menü, Kontaktdaten und Vorlagen, Regeln und Textbausteine – Verbindung, Sicherungen, Papierkorb, Datenbank-Tools und Logbuch im Reiter „Wartung“</p>
      </div>
      ${this._einstTabsHtml(tab)}
      <div id="einstTab_persoenlich" class="einst-tab" style="${tab === 'persoenlich' ? '' : 'display:none'}">${t.darstellung}${t.menue}</div>
      <div id="einstTab_kontakt" class="einst-tab" style="${tab === 'kontakt' ? '' : 'display:none'}">${t.kontakt}${t.briefkopf}${t.aemter}${t.vorlagen}${t.word}</div>
      <div id="einstTab_regeln" class="einst-tab" style="${tab === 'regeln' ? '' : 'display:none'}">${t.zulassung}${t.uba}${t.fristen}${t.kampagnen}${t.lfk}${t.feiertage}${t.ferien}${t.textbausteine}${t.loeschfrist}</div>
    </div>`;
    setTimeout(() => { this.renderTextbausteine(); this._vorlageLaden(); }, 0);
  },
  // Reiter der Einstellungen; „Wartung“ ist die eigene Ansicht `wartung` (kein Menüpunkt mehr)
  _einstTabsHtml(aktiv) {
    return `<div class="tabs">${this.EINST_TABS.map(([k, l]) => `<button class="tab-btn${aktiv === k ? ' active' : ''}" onclick="${App.currentView === 'einstellungen' ? `Views.einstTab('${k}', this)` : `App.uSet('einst_tab','${k}');App.navigate('einstellungen')`}">${l}</button>`).join('')}<button class="tab-btn${aktiv === 'wartung' ? ' active' : ''}" onclick="App.navigate('wartung')" title="Verbindung, Sicherungen und Papierkorb, Datenbank-Tools, Logbuch, Import-Historie">Wartung</button></div>`;
  },
  einstTab(k, btn) {
    try { App.uSet('einst_tab', k); } catch(e) {}
    document.querySelectorAll('.einst-tab').forEach(e => { e.style.display = e.id === 'einstTab_' + k ? '' : 'none'; });
    document.querySelectorAll('.tabs .tab-btn').forEach(b => b.classList.toggle('active', b === btn));
  },
  // Wartung: alles, was die Datenbank und die Verbindung betrifft – getrennt von den persönlichen Einstellungen
  wartung() {
    const mc = document.getElementById('mainContent');
    const t = this._einstellungenTeile();
    mc.innerHTML = `<div class="fade-in">
      <div class="page-header">
        <h2>Einstellungen</h2>
        <p>Wartung: Verbindung, Sicherungen und Papierkorb, Datenbank-Tools, Logbuch und Import-Historie</p>
      </div>
      ${this._einstTabsHtml('wartung')}
      ${t.verbindung}${t.backups}${t.dbtools}${t.logbuch}${t.historie}${t.dupes}
    </div>`;
    setTimeout(() => { this._backupsLaden(); if (typeof DbTools !== 'undefined') { try { DbTools.renderCard(); } catch(e) {} } }, 0);
  },

  // ── Vorlagen-Editor ──
  _vorlageLaden() {
    const typ = document.getElementById('vorlTyp')?.value;
    if (!typ) return;
    const v = App.getVorlage(typ);
    document.getElementById('vorlBetreff').value = v.betreff;
    document.getElementById('vorlBody').value = v.body;
    document.getElementById('vorlStatus').textContent = v.angepasst ? '✎ angepasst (weicht vom Standardtext ab)' : 'Standardtext';
    const ph = [...new Set([...(v.platzhalter || []), 'rp_email', 'datum_heute'])];
    document.getElementById('vorlPlatzhalter').innerHTML = ph.map(p =>
      `<button class="btn btn-sm btn-secondary" style="font-size:12px;padding:2px 6px;font-family:monospace" onclick="Views._vorlagePlatzhalterEinfuegen('${p}')">{${p}}</button>`).join('');
  },
  _vorlagePlatzhalterEinfuegen(p) {
    const ta = document.getElementById('vorlBody');
    if (!ta) return;
    const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
    ta.value = ta.value.slice(0, a) + '{' + p + '}' + ta.value.slice(b);
    ta.focus(); ta.selectionStart = ta.selectionEnd = a + p.length + 2;
  },
  saveVorlage() {
    const typ = document.getElementById('vorlTyp')?.value;
    if (!typ) return;
    App.saveVorlage(typ, document.getElementById('vorlBetreff').value, document.getElementById('vorlBody').value);
    App.toast('Vorlage gespeichert', 'success');
    Views.einstellungen();
    setTimeout(() => { const sel = document.getElementById('vorlTyp'); if (sel) { sel.value = typ; Views._vorlageLaden(); } }, 80);
  },
  async resetVorlage() {
    const typ = document.getElementById('vorlTyp')?.value;
    if (!typ) return;
    if (!App.getVorlage(typ).angepasst) return App.toast('Diese Vorlage ist bereits der Standardtext', 'info');
    if (!(await App.confirm('Eigene Änderungen an dieser Vorlage verwerfen und den Standardtext wiederherstellen?', { titel: 'Vorlage zurücksetzen', ok: 'Standardtext wiederherstellen' }))) return;
    App.resetVorlage(typ);
    App.toast('Standardtext wiederhergestellt', 'success');
    Views.einstellungen();
    setTimeout(() => { const sel = document.getElementById('vorlTyp'); if (sel) { sel.value = typ; Views._vorlageLaden(); } }, 80);
  },
  vorschauVorlage() {
    const typ = document.getElementById('vorlTyp')?.value;
    if (!typ) return;
    const beispiel = {
      schule: 'Gewerbliche Schule Musterstadt', schule_ort: ' in Musterstadt', datum: '15.11.2026', wochentag: 'Dienstag',
      gruppen: 'GaLaBau 2. AJ (12), Zierpflanzenbau 3. AJ (5)', gruppen_kurz: 'GaLaBau/ZPB 2.+3. AJ', azubi_liste: '– Muster, Anna (Gärtnerei Beispiel)\n– Beispiel, Ben (GaLaBau Muster GmbH)',
      anzahl: 17, dauer: '3 Std.', anzahl_pruefer: 2, raumhinweis: 'einen Raum mit zwei Tischen', klassen: 'G2a, G3b', fachrichtung: 'GaLaBau',
      ergebnisse: '– Muster, Anna: In Ordnung\n– Beispiel, Ben: Nachholung bis nächste Durchsicht',
      betrieb: 'Gärtnerei Beispiel', betrieb_anrede: 'Sehr geehrte Damen und Herren', ausbilder: 'Herr Beispiel',
      azubi: 'Anna Muster', azubi_name: 'Muster, Anna', ergebnis: 'Nachholung bis nächste Durchsicht', maengel: '– KW 40–43: Berichte fehlen komplett (F)\n– KW 45: Unterschrift Ausbilder fehlt (B)',
      frist: '15.12.2026', frist_alt: '01.12.2026', fehltage: 3, bemerkung: 'Berichte teilweise ohne Datum.',
      amt: '94 RP Stuttgart', amt_name: 'Regierungspräsidium Stuttgart', anlagen: 'Durchsichtsbögen (PDF), Übergabeliste (Excel)',
      azubi_liste_amt: '– Muster, Anna (Gärtnerei Beispiel) – In Ordnung', pruefer: App.currentUser || 'Max Mustermann',
    };
    const ctx = { ...App.absenderCtx(beispiel.pruefer), digital_hinweis: App.digitalHinweis(), ...beispiel };
    const betreff = App.fuellePlatzhalter(document.getElementById('vorlBetreff').value, ctx);
    const body = App.fuellePlatzhalter(document.getElementById('vorlBody').value, ctx);
    const offen = [...new Set((betreff + body).match(/\{[a-z_]+\}/g) || [])];
    App.openModal('Vorschau – ' + App.VORLAGEN[typ].titel, `
      <div style="font-size:12px;margin-bottom:6px"><strong>Betreff:</strong> ${esc(betreff)}</div>
      <pre style="white-space:pre-wrap;font-family:inherit;font-size:12px;line-height:1.45;background:var(--clr-warm);padding:10px;border-radius:var(--radius);max-height:60vh;overflow:auto">${esc(body)}</pre>
      ${offen.length ? `<div style="font-size:12px;color:var(--clr-amber);margin-top:6px">Unbekannte Platzhalter bleiben im Schreiben stehen: ${esc(offen.join(' '))}</div>` : ''}
    `, '<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>');
  },
  saveAemterEmails() {
    const map = {};
    document.querySelectorAll('.amt-email').forEach(i => { const v = i.value.trim(); if (v) map[i.dataset.amt] = v; });
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('aemter_email',?)", [JSON.stringify(map)]);
    App.toast('Ämter-Adressen gespeichert', 'success');
  },

  // ── Papierkorb & Backups ──
  _papierkorbHtml() {
    const liste = App.papierkorbListe();
    if (!liste.length) return '<div style="font-size:12px;color:var(--clr-text-light)">Papierkorb ist leer.</div>';
    return `<table class="data-table" style="font-size:12px"><thead><tr><th>Gelöscht am</th><th>Art</th><th>Bezeichnung</th><th>Von</th><th style="text-align:right">Aktion</th></tr></thead><tbody>
      ${liste.map(e => `<tr>
        <td style="white-space:nowrap">${esc(formatDateTime(e.geloescht_am))}</td>
        <td>${e.art === 'schueler' ? 'Azubi' : 'Kontrolltermin'}</td>
        <td>${esc(e.label)}</td>
        <td>${esc(e.geloescht_von || '–')}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn btn-sm btn-primary" onclick="Views.papierkorbRestore(${e.id})">⟲ Wiederherstellen</button>
          <button class="btn btn-sm" style="background:var(--clr-red-light);color:var(--clr-red);border:1px solid var(--clr-red)" onclick="App.confirm('Diesen Papierkorb-Eintrag endgültig löschen?',{titel:'Endgültig löschen',ok:'Löschen',gefaehrlich:true}).then(ok=>{if(ok){App.papierkorbEintragLoeschen(${e.id});Views._papierkorbRefresh()}})">✕</button>
        </td></tr>`).join('')}
    </tbody></table>
    <div style="margin-top:6px"><button class="btn btn-sm btn-secondary" onclick="App.confirm('Papierkorb komplett leeren? Die Einträge sind danach nicht mehr wiederherstellbar.',{titel:'Papierkorb leeren',ok:'Leeren',gefaehrlich:true}).then(ok=>{if(ok){App.papierkorbLeeren();Views._papierkorbRefresh();App.toast('Papierkorb geleert','success')}})">Papierkorb leeren (${liste.length})</button></div>`;
  },
  _papierkorbRefresh() { const b = document.getElementById('papierkorbBox'); if (b) b.innerHTML = this._papierkorbHtml(); },
  papierkorbRestore(pkId) {
    const r = App.papierkorbWiederherstellen(pkId);
    if (r.ok) App.toast(`Wiederhergestellt (${r.zeilen} Zeilen)`, 'success');
    // Existiert der Datensatz wieder, nur den Papierkorb-Eintrag entfernen – NICHT
    // die Akten-Dateien des lebenden Azubis (papierkorbEintragLoeschen löscht sie mit)
    else { App.toast(r.grund, r.vorhanden ? 'warning' : 'error'); if (r.vorhanden) { try { App.run('DELETE FROM bhk_papierkorb WHERE id=?', [pkId]); } catch(e) {} } }
    this._papierkorbRefresh();
  },
  async _backupsLaden() {
    const box = document.getElementById('backupBox');
    if (!box) return;
    if (!App.backupsDirHandle) { box.innerHTML = '<div style="font-size:12px;color:var(--clr-text-light)">Backups sind nur bei verbundenem Datenbank-Ordner verfügbar.</div>'; return; }
    const backups = await App.listBackups();
    if (!document.getElementById('backupBox')) return;
    if (!backups.length) { box.innerHTML = '<div style="font-size:12px;color:var(--clr-text-light)">Noch keine Backups vorhanden (werden beim Speichern automatisch angelegt).</div>'; return; }
    const fmt = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
    const lesbar = (name) => {
      const m = name.match(/^backup_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})_([^_.]+)(?:_([^.]+))?\.sqlite(\.gz)?$/);
      if (!m) return name;
      const d = new Date(m[1] + 'T' + m[2] + ':' + m[3] + ':' + m[4] + 'Z');
      return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + (m[6] ? ` · ${m[6].replace(/-/g, ' ')}` : '') + (m[7] ? ' · komprimiert' : '');
    };
    box.innerHTML = `<div style="font-size:12px;font-weight:600;margin-bottom:4px">Backups (${backups.length}, neueste zuerst)</div>
      <div style="max-height:220px;overflow:auto"><table class="data-table" style="font-size:12px"><thead><tr><th>Zeitpunkt</th><th>Datei</th><th style="text-align:right">Größe</th><th style="text-align:right">Aktion</th></tr></thead><tbody>
      ${backups.map(b => `<tr><td style="white-space:nowrap">${esc(lesbar(b.name))}</td><td style="font-family:monospace;font-size:12px;color:var(--clr-text-light)">${esc(b.name)}</td>
        <td style="text-align:right">${fmt(b.size)}</td>
        <td style="text-align:right"><button class="btn btn-sm btn-secondary" onclick="Views.backupRestore('${esc(b.name)}')">⟲ Wiederherstellen</button></td></tr>`).join('')}
      </tbody></table></div>`;
  },
  async backupRestore(name) {
    const text = `Backup „${name}" wiederherstellen?\n\nDer gemeinsame Datenstand wird FÜR ALLE NUTZER auf diesen Zeitpunkt zurückgesetzt. Alles, was seitdem erfasst wurde (Kontrollen, Wiedervorlagen, Importe), geht verloren.\n\nDer aktuelle Stand wird vorher als Backup „vor-wiederherstellung" gesichert.`;
    if (!(await App.confirm(text, { titel: 'Sicherung wiederherstellen', ok: 'Weiter', gefaehrlich: true }))) return;
    if ((await App.prompt('Zur Sicherheit bitte WIEDERHERSTELLEN eingeben:', { titel: 'Sicherung wiederherstellen', ok: 'Wiederherstellen', platzhalter: 'WIEDERHERSTELLEN' })) !== 'WIEDERHERSTELLEN') return App.toast('Abgebrochen', 'info');
    await App.restoreBackup(name);
  },

  async _pinClicked() {
    if (App.lsGet('bhk_stats_unlocked') === '1') {
      document.getElementById('dashboardToggle').style.display = '';
      return;
    }
    const pw = await App.prompt('Passwort:', { titel: 'Statistik freischalten' });
    if (pw === 'dienstweg') {
      App.lsSet('bhk_stats_unlocked', '1');
      document.getElementById('dashboardToggle').style.display = '';
    }
  },

  _toggleDashboard(enabled) {
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('azubi_dashboard_enabled',?)", [enabled ? '1' : '0']);
    if (!enabled) {
      App.lsRemove('bhk_stats_unlocked');
      document.getElementById('dashboardToggle').style.display = 'none';
    }
    App.toast(enabled ? 'Statistiken & Jahresbericht aktiviert — Seite neu laden' : 'Statistiken & Jahresbericht deaktiviert', 'success');
  },

  // Landesfachklassen-Regeln: so wirken sie zurzeit (Schule aus den Stammdaten)
  _lfkStandHtml() {
    let stand = [];
    try { stand = App.lfkRegelnStand(); } catch(e) {}
    if (!stand.length) return '';
    return `<table class="data-table" data-kein-export style="font-size:12px"><thead><tr><th>Code</th><th>Fachrichtung</th><th>ab</th><th>Schule der Landesfachklasse</th></tr></thead><tbody>
      ${stand.map(r => `<tr><td>${esc(r.code)}</td><td>${esc(r.fachrichtung || '–')}</td><td>${r.ab}. Jahr</td><td>${
        !r.schule ? '<span style="color:var(--clr-text-light)">wie in IBYKUS beim Azubi angegeben</span>'
        : r.schule.id ? `<strong>${esc(r.schule.name)}</strong>${r.schule.ort ? ' · ' + esc(r.schule.ort) : ''}`
        : `<strong>${esc(r.schule.name)}</strong> <span style="color:var(--clr-red)">⚠ nicht unter Stammdaten → Berufsschulen gefunden – dort anlegen oder den Namen hier angleichen</span>`
      }</td></tr>`).join('')}
    </tbody></table>`;
  },
  saveLfkRegeln() {
    const o = App.lfkRegelnSetzen(document.getElementById('setLfkRegeln')?.value || '');
    const n = Object.keys(o).length;
    const feld = document.getElementById('setLfkRegeln'); if (feld) feld.value = App.lfkRegelnText();
    const stand = document.getElementById('lfkRegelnStand'); if (stand) stand.innerHTML = this._lfkStandHtml();
    App.toast(n ? n + ' Regeln gespeichert' : 'Standard des Programms wiederhergestellt', 'success');
  },
  saveFeiertage() {
    const r = App.feiertageZusatzSetzen(document.getElementById('setFeiertageZusatz')?.value || '');
    if (r.fehler.length) App.toast(`Nicht lesbar und nicht gespeichert: „${r.fehler[0]}“${r.fehler.length > 1 ? ' und ' + (r.fehler.length - 1) + ' weitere' : ''} – bitte als „TT.MM. Name“ oder „TT.MM.JJJJ Name“ schreiben.`, 'warning', 9000);
    else App.toast(r.anzahl ? `${r.anzahl} zusätzliche${r.anzahl === 1 ? 'r' : ''} arbeitsfreie${r.anzahl === 1 ? 'r' : ''} Tag${r.anzahl === 1 ? '' : 'e'} gespeichert` : 'Es gelten nur die gesetzlichen Feiertage', 'success');
    this.einstellungen();
  },
  saveFerien() {
    const zeilen = (document.getElementById('setFerienBW')?.value || '').split('\n').map(z => z.trim()).filter(Boolean);
    const liste = [];
    for (const z of zeilen) {
      const [name, von, bis] = z.split(';').map(x => (x || '').trim());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(von) || !/^\d{4}-\d{2}-\d{2}$/.test(bis) || von > bis) return App.toast(`Zeile nicht lesbar: „${z}" (Name;JJJJ-MM-TT;JJJJ-MM-TT)`, 'warning');
      liste.push({ name: name || 'Ferien', von, bis });
    }
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('ferien_bw',?)", [JSON.stringify(liste)]);
    App.toast(`${liste.length} Ferienabschnitte gespeichert`, 'success');
  },
  backupIntervallSpeichern(wert) {
    let min = parseInt(wert, 10);
    if (isNaN(min) || min < 5) min = 5;
    if (min > 1440) min = 1440;
    App.run("INSERT INTO einstellungen (schluessel,wert) VALUES ('backup_intervall_min',?) ON CONFLICT(schluessel) DO UPDATE SET wert=excluded.wert", [String(min)]);
    App.toast(`Sicherung alle ${min} Minuten – gilt für alle Rechner dieser Datenbank`, 'success');
  },
  saveEinstellungen() {
    const sets = [
      ['email_freisprechung', document.getElementById('setEmailFreispr').value.trim()],
      ['rp_adresse_persoenlich', document.getElementById('setRPPers').value.trim()],
      ['rp_adresse_post', document.getElementById('setRPPost').value.trim()],
      ['rp_email', document.getElementById('setRPEmail').value.trim()],
    ];
    // Briefbogen der PDF-Briefe (leer = Standardtext des RP Freiburg)
    [['brief_abteilung', 'setBriefAbteilung'], ['brief_ruecksende', 'setBriefRuecksende'], ['brief_geschaeftszeichen', 'setBriefGz'],
     ['brief_fusszeile', 'setBriefFuss'], ['brief_datenschutz', 'setBriefDatenschutz'], ['brief_anlagen', 'setBriefAnlagen'],
     ['brief_antwort', 'setBriefAntwort'], ['brief_antwort_name', 'setBriefAntwortName']].forEach(([k, id]) => {
      const el = document.getElementById(id);
      if (el) sets.push([k, String(el.value || '').trim()]);
    });
    sets.forEach(([k,v]) => {
      App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES (?,?)", [k,v]);
    });
    App.toast('Einstellungen gespeichert', 'success');
  },

  // ── Textbausteine CRUD ──
  renderTextbausteine() {
    const el = document.getElementById('textbausteineList');
    if (!el) return;
    const items = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
    if (!items.length) {
      el.innerHTML = '<div style="font-size:12px;color:var(--clr-text-light);padding:6px">Noch keine Textbausteine definiert.</div>';
      return;
    }
    el.innerHTML = items.map((text, i) => `
      <div style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid var(--clr-sand)">
        <span style="flex:1;font-size:12px">${esc(text)}</span>
        <button class="btn btn-sm" style="font-size:12px;padding:2px 6px" onclick="Views.editTextbaustein(${i})">✎</button>
        <button class="btn btn-sm" style="font-size:12px;padding:2px 6px;color:var(--clr-red)" onclick="Views.removeTextbaustein(${i})">✕</button>
      </div>
    `).join('');
  },

  addTextbaustein() {
    const input = document.getElementById('newTextbaustein');
    const text = input?.value?.trim();
    if (!text) return;
    const items = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
    items.push(text);
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(items)]);
    input.value = '';
    this.renderTextbausteine();
    App.toast('Textbaustein hinzugefügt', 'success');
  },

  async editTextbaustein(idx) {
    const items = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
    const newText = await App.prompt('Textbaustein bearbeiten:', { titel: 'Textbaustein', wert: items[idx] || '', ok: 'Speichern' });
    if (newText === null) return;
    if (!newText.trim()) { this.removeTextbaustein(idx); return; }
    items[idx] = newText.trim();
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(items)]);
    this.renderTextbausteine();
  },

  removeTextbaustein(idx) {
    const items = JSON.parse(App.scalar("SELECT wert FROM einstellungen WHERE schluessel='textbausteine_bemerkung'") || '[]');
    items.splice(idx, 1);
    App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('textbausteine_bemerkung',?)", [JSON.stringify(items)]);
    this.renderTextbausteine();
    App.toast('Textbaustein entfernt', 'success');
  },

  uploadWordTemplate(file) {
    if (!file || !file.name.endsWith('.docx')) return App.toast('Bitte eine .docx-Datei auswählen', 'error');
    if (file.size > 10 * 1024 * 1024) return App.toast('Vorlage zu groß (max 10 MB)', 'error');
    const reader = new FileReader();
    reader.onload = (e) => {
      const base64 = e.target.result.split(',')[1];
      App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('word_template',?)", [base64]);
      App.run("INSERT OR REPLACE INTO einstellungen (schluessel,wert) VALUES ('word_template_name',?)", [file.name]);
      App.toast(`Vorlage "${file.name}" gespeichert`, 'success');
      Views.einstellungen();
    };
    reader.readAsDataURL(file);
  },

  downloadSampleTemplate() {
    try {
      // Build minimal valid .docx via OOXML
      const CT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
      const R1 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
      const R2 = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';

      const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const par = (t, b, s, j) => {
        let pp = '';
        if (j) pp += '<w:jc w:val="' + j + '"/>';
        if (s) pp += '<w:rPr><w:sz w:val="' + s + '"/><w:szCs w:val="' + s + '"/></w:rPr>';
        const ppr = pp ? '<w:pPr>' + pp + '</w:pPr>' : '';
        let rpr = '';
        if (b) rpr = '<w:rPr><w:b/><w:bCs/></w:rPr>';
        else if (s) rpr = '<w:rPr><w:sz w:val="' + s + '"/><w:szCs w:val="' + s + '"/></w:rPr>';
        const txt = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return '<w:p>' + ppr + '<w:r>' + rpr + '<w:t xml:space="preserve">' + txt + '</w:t></w:r></w:p>';
      };

      const lines = [
        par('{rp_adresse}', false, '16'),
        par(''),
        par('{betrieb_zusatzbezeichnung}'),
        par('{betrieb_vorname} {betrieb_name}'),
        par('{betrieb_strasse}'),
        par('{betrieb_plz} {betrieb_ort}'),
        par(''),
        par('Freiburg, {datum_heute}', false, null, 'right'),
        par(''),
        par('Berichtsheftkontrolle am {kontrolldatum}', true),
        par(''),
        par('Sehr geehrte Damen und Herren,'),
        par(''),
        par('am {kontrolldatum} findet an der {schule} die Berichtsheftkontrolle statt.'),
        par('Klasse(n): {klassen} ({fachrichtung})'),
        par(''),
        par('Folgende Ihrer Auszubildenden sind betroffen:'),
        par('{azubi_namen}'),
        par(''),
        par('Ergebnis (nach Kontrolle):'),
        par('{ergebnis_details}'),
        par(''),
        par('Bitte stellen Sie sicher, dass die Berichtshefte vollstaendig gefuehrt und unterschrieben vorliegen.'),
        par(''),
        par('Mit freundlichen Gruessen'),
        par(''),
        par('{pruefer}'),
        par('Regierungspraesidium Freiburg'),
      ];

      const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="' + W + '"><w:body>' + lines.join('\n') + '</w:body></w:document>';

      const z = new PizZip();
      z.file('[Content_Types].xml', CT);
      z.file('_rels/.rels', R1);
      z.file('word/_rels/document.xml.rels', R2);
      z.file('word/document.xml', doc);
      const blob = z.generate({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      saveAs(blob, 'BHK_Seriendruck_Vorlage.docx');
      App.toast('Word-Vorlage heruntergeladen', 'success');
    } catch(e) {
      console.error('Template:', e);
      // Fallback: download as plain text
      const text = 'Regierungspräsidium Freiburg\n{rp_adresse}\n\n{betrieb_zusatzbezeichnung}\n{betrieb_vorname} {betrieb_name}\n{betrieb_strasse}\n{betrieb_plz} {betrieb_ort}\n\nFreiburg, {datum_heute}\n\nBerichtsheftkontrolle am {kontrolldatum}\n\nSehr geehrte Damen und Herren,\n\nam {kontrolldatum} findet an der {schule} die Berichtsheftkontrolle statt.\nKlasse(n): {klassen} ({fachrichtung})\n\nFolgende Ihrer Auszubildenden sind betroffen:\n{azubi_namen}\n\nErgebnis:\n{ergebnis_details}\n\nMit freundlichen Grüßen\n{pruefer}';
      const blob = new Blob([text], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'BHK_Seriendruck_Vorlage.docx';
      a.click();
      App.toast('Vorlage heruntergeladen (Fallback) – bitte in Word öffnen und Formatierung anpassen', 'info');
    }
  },

  // Namen werden aus der Datenbank geholt statt durchs onclick-Attribut
  // gereicht: esc() wandelt Apostrophe in &#39; um, was der HTML-Parser
  // zurückverwandelte – das JS-Literal brach auf und der Knopf tat nichts.
  async mergeBetriebe(keepId, removeId) {
    const keepName = App.scalar('SELECT name FROM betriebe WHERE id=?', [keepId]) || ('#' + keepId);
    const removeName = App.scalar('SELECT name FROM betriebe WHERE id=?', [removeId]) || ('#' + removeId);
    if (!(await App.confirm(`Betriebe zusammenführen?\n\nBehalten: "${keepName}" (#${keepId})\nLöschen: "${removeName}" (#${removeId})\n\nAzubis, Termine und Ausbilder von #${removeId} werden auf #${keepId} umgehängt, der alte Name bleibt als Alias.`, { titel: 'Betriebe zusammenführen', ok: 'Zusammenführen' }))) return;
    // Eine Logik für alle Wege (Stammdaten, Datenqualität, Import-Wächter)
    let r;
    try { r = App.mergeBetriebe(keepId, [removeId]); } catch(e) { return App.toast('Zusammenführen: ' + e.message, 'error'); }
    App.toast(`Betriebe zusammengeführt → ${keepName} (${r.azubis} Azubis, ${r.ausbilder} Ausbilder)`, 'success');
    Views.einstellungen();
  },

  // ════════════════════════════════════════════
  //  NACHERFASSUNG (Schnellerfassung vergangener Kontrollen)
  // ════════════════════════════════════════════
  nacherfassung() {
    const mc = document.getElementById('mainContent');
    // Ungefiltert: Nacherfassung hat eigene Filter; der globale Amt-Filter
    // würde sonst Schulen mit Azubis fremder Ämter ausblenden
    const schulen = App.query("SELECT bs.* FROM berufsschulen bs ORDER BY bs.name");
    const jahrgaenge = App.query("SELECT * FROM abschlussjahrgaenge ORDER BY jahr DESC, CASE typ WHEN 'Sommer' THEN 1 WHEN 'Winter' THEN 2 WHEN 'Frühjahr' THEN 3 WHEN 'Herbst' THEN 4 ELSE 5 END");
    const aemter = App.query("SELECT DISTINCT zustaendiges_amt FROM schueler WHERE aktiv=1 AND zustaendiges_amt != '' ORDER BY zustaendiges_amt");

    mc.innerHTML = `<div class="fade-in" style="padding-top:28px">
      <div class="page-header">
        <h2>Nacherfassung</h2>
        <p>Vergangene Berichtsheftdurchsichten schnell nacherfassen</p>
      </div>
      ${App.filterBadgeHtml()}

      <div style="padding:10px 14px;background:var(--clr-green-light);border-radius:var(--radius);font-size:12px;line-height:1.7;margin-bottom:12px">
        <strong>Nacherfassung</strong> übernimmt vergangene Durchsichten (z.B. vom Papierbogen) mit denselben Datenregeln wie die Live-Kontrolle. Der globale <strong>Berufs-Filter</strong> ist als Fachrichtung vorbelegt (unten umschaltbar auf „alle"), der globale <strong>Amt-Filter</strong> gilt hier bewusst nicht – mitkontrollierte Azubis fremder Ämter bleiben wählbar:
        Datum der Durchsicht und Schule wählen → je Azubi <strong>geprüft bis KW</strong>, <strong>Fehltage gesamt</strong>, <strong>Ergebnis</strong> (und ggf. Codes/Wiedervorlage) eintragen → „Alle speichern".
        Das Ergebnis erscheint danach im KW-Raster, in der Ampel, in den Statistiken und im Archiv – als eigener Nacherfassungs-Termin je Schule und Datum.
      </div>
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">1. Termin & Filter wählen</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:end">
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Datum der Durchsicht</label>
            <input type="date" class="form-control" id="neTerminDatum" value="${todayStr()}" style="width:160px" onchange="NacherfassungHandler._datumGeaendert()">
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Prüfer</label>
            <select class="form-control" id="neTerminPruefer" style="width:auto">
              ${App.query('SELECT name FROM pruefer WHERE aktiv=1').map(p => `<option>${esc(p.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Schule</label>
            <select class="form-control" id="neSchule" style="width:auto" onchange="NacherfassungHandler.loadKlassen()">
              <option value="">– Schule wählen –</option>
              ${schulen.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Klasse</label>
            <select class="form-control" id="neKlasse" style="width:auto" onchange="NacherfassungHandler.loadSchueler()">
              <option value="">– alle Klassen –</option>
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Jahrgang</label>
            <select class="form-control" id="neJahrgang" style="width:auto" onchange="NacherfassungHandler.loadSchueler()">
              <option value="">– optional –</option>
              ${(() => {
                const ap = jahrgaenge.filter(j => j.typ === 'Sommer' || j.typ === 'Winter');
                const zp = jahrgaenge.filter(j => j.typ === 'Frühjahr' || j.typ === 'Herbst');
                const other = jahrgaenge.filter(j => !['Sommer','Winter','Frühjahr','Herbst'].includes(j.typ));
                let opts = '';
                if (ap.length) {
                  opts += '<optgroup label="AP (Abschlussprüfung)">';
                  opts += ap.map(j => `<option value="${j.id}">${esc(j.bezeichnung)} (${j.typ} ${j.jahr})</option>`).join('');
                  opts += '</optgroup>';
                }
                if (zp.length) {
                  opts += '<optgroup label="ZP (Zwischenprüfung)">';
                  opts += zp.map(j => `<option value="${j.id}">${esc(j.bezeichnung)} (${j.typ} ${j.jahr})</option>`).join('');
                  opts += '</optgroup>';
                }
                if (other.length) {
                  opts += '<optgroup label="Sonstige">';
                  opts += other.map(j => `<option value="${j.id}">${esc(j.bezeichnung)}</option>`).join('');
                  opts += '</optgroup>';
                }
                return opts;
              })()}
            </select>
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Fachrichtung</label>
            ${(() => {
              const globalIds = (App.filterFachrichtungen || []).map(Number).filter(n => n > 0);
              const frs = App.query('SELECT id, bezeichnung, typ FROM fachrichtungen ORDER BY typ, bezeichnung');
              const globalNamen = frs.filter(f => globalIds.includes(f.id)).map(f => f.bezeichnung);
              return `<select class="form-control" id="neFachrichtung" style="width:auto" onchange="NacherfassungHandler.loadSchueler()" title="Vorbelegt aus dem globalen Berufs-Filter; „alle" nimmt auch andere Berufe der Schule auf">
                ${globalIds.length ? `<option value="global" selected>wie globaler Filter (${esc(globalNamen.length <= 3 ? globalNamen.join(', ') : globalNamen.length + ' Berufe')})</option>` : ''}
                <option value="">alle Fachrichtungen</option>
                ${frs.map(f => `<option value="${f.id}">${f.typ === 'Fachwerker' ? 'FW: ' : ''}${esc(f.bezeichnung)}</option>`).join('')}
              </select>`;
            })()}
          </div>
          <div class="form-group" style="margin:0">
            <label style="font-size:12px">Amt</label>
            <select class="form-control" id="neAmt" style="width:auto" onchange="NacherfassungHandler.loadSchueler()">
              <option value="">Alle</option>
              ${aemter.map(a => `<option value="${esc(a.zustaendiges_amt)}">${App.amtLabel(a.zustaendiges_amt)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <div id="neSchuelerArea"></div>

      <!-- Nicht erfasste Azubi -->
      <div class="card" style="margin-top:16px" id="neNichtErfasst">
        <div class="card-header" style="cursor:pointer" onclick="document.getElementById('neNichtErfasstBody').style.display=document.getElementById('neNichtErfasstBody').style.display==='none'?'':'none'">
          ▤ Noch nicht kontrollierte Azubis <span id="neNichtErfasstCount" style="font-size:12px;color:var(--clr-amber)"></span>
          <span style="float:right;color:var(--clr-text-light)">▾</span>
        </div>
        <div id="neNichtErfasstBody" style="display:none"></div>
      </div>
    </div>`;
    NacherfassungHandler._updateNichtErfasst();
  },

  // ════════════════════════════════════════════
  //  HILFE
  // ════════════════════════════════════════════
  hilfe() {
    const c = document.getElementById('mainContent');
    const version = '2.0';
    const buildDate = '27.04.2026';
    const helpSections = ['Start und Anmeldung','Startseite (Dashboard)','Azubis und Stammdaten','Import und Nacherfassung','Termine planen','Kontrolltag: Durchsicht, Raster, Tastenkürzel, Undo','Wiedervorlagen','Berichte und Export','Filter und Suche','Zusammenarbeit und Sicherung','Einstellungen und Wartung','Datenschutz und FAQ'];
    c.innerHTML = `
    <div class="fade-in">
      <div class="page-header" style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <h2>Hilfe</h2>
          <p>Version ${version} · Stand: ${buildDate}</p>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn btn-sm" style="font-size:12px;background:var(--clr-red-light);color:var(--clr-red);border:1px solid var(--clr-red)" onclick="Views.exportWarnungPDF()" title="Wichtige Hinweise als PDF (Aushang)">⚠︎ Hinweise PDF</button>
          <button class="btn btn-sm btn-secondary" onclick="Views.exportHilfePDF()" style="font-size:12px">▤ Komplett-PDF</button>
        </div>
      </div>

      <div style="display:flex;gap:16px;align-items:flex-start">
        <!-- Navigation (links, sticky) -->
        <div id="helpNav" style="position:sticky;top:0;min-width:200px;max-width:200px;max-height:calc(100vh - 20px);overflow-y:auto;padding:8px 0;font-size:12px;background:var(--clr-warm);border-radius:var(--radius);border:1px solid var(--clr-sand);flex-shrink:0">
          <div style="padding:4px 12px;font-weight:700;color:var(--clr-forest-dark);font-size:12px;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Inhalt</div>
          ${helpSections.map((t,i) => `<a href="#" class="help-nav-link" data-section="${i}" onclick="document.getElementById('help_${i}').scrollIntoView({behavior:'smooth',block:'start'});return false" style="display:block;padding:3px 12px;color:var(--clr-text);text-decoration:none;border-left:3px solid transparent;font-size:12px;line-height:1.4;transition:background 0.15s,border-color 0.15s">${i+1}. ${t}</a>`).join('')}
        </div>

        <!-- Content (rechts, feste Breite) -->
        <div style="flex:1;min-width:0;font-size:13px;line-height:1.7">

          <div id="help_0" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-forest)">
            <div class="card-header" style="font-size:15px">Start und Anmeldung</div>
            <p>Die Berichtsheftkontrolle ist ein lokales Arbeitsinstrument zur Planung, Durchführung und Dokumentation von Berichtsheft-Durchsichten in den Ausbildungsberufen des Gartenbaus. Die Anwendung läuft vollständig im Browser (Chrome/Edge) – sämtliche Daten verbleiben auf dem lokalen Rechner bzw. dem Netzlaufwerk des Regierungspräsidiums.</p>
            <p style="margin-top:8px"><strong>Typischer Arbeitsablauf:</strong></p>
            <p>1. <strong>IBYKUS-Import</strong> → Stammdaten der Auszubildenden aus dem BAV-System übernehmen</p>
            <p>2. <strong>Termine</strong> → Durchsichtstermine anlegen (Schule, Büro oder Betrieb) und Berufsschulklassen zuweisen</p>
            <p>3. <strong>Kontrolldurchführung</strong> → Ausbildungsnachweise prüfen, Ergebnisse im KW-Raster dokumentieren</p>
            <p>4. <strong>Nachverfolgung</strong> → Wiedervorlagen bearbeiten, Durchsichtsbögen und Berichte exportieren</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Ordnerstruktur</h4>
            <p>Die Anwendung erstellt beim ersten Start automatisch folgende Verzeichnisstruktur im gewählten Arbeitsordner:</p>
            <div style="background:var(--clr-sand-light);padding:12px;border-radius:var(--radius);font-family:monospace;font-size:12px;margin:8px 0">
              Berichtsheftkontrolle/<br>
              ├── berichtsheftkontrolle.html &nbsp;&nbsp;← <em>Die App</em><br>
              ├── <strong>Datenbanken/</strong> &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;← <em>Alle .sqlite-Dateien</em><br>
              │&nbsp;&nbsp; └── berichtsheftkontrolle.sqlite<br>
              └── <strong>_bhk/</strong> &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;← <em>App-Daten (nicht anfassen!)</em><br>
              &nbsp;&nbsp;&nbsp;&nbsp;├── sync_berichtsheftkontrolle &nbsp;← <em>Sync-Marker</em><br>
              &nbsp;&nbsp;&nbsp;&nbsp;├── pos-Hannes_Pix.json &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;← <em>Prüfer-Positionen</em><br>
              &nbsp;&nbsp;&nbsp;&nbsp;└── backups/ &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;← <em>Automatische Backups</em>
            </div>
            <p><strong>Datenbanken/</strong> kann mehrere .sqlite-Dateien enthalten (z.B. für verschiedene Jahre). Bei Start wird die zuletzt geöffnete automatisch geladen.</p>
          </div>

          <div class="help-abschnitt">
            <h4 class="help-untertitel">⌂ Startbildschirm</h4>
            <p>Beim Öffnen der HTML-Datei zeigt der Startbildschirm <strong>einen Knopf</strong>:</p>
            <p>• <strong>Weiter mit „Ordner“</strong> – der zuletzt benutzte Arbeitsordner (Chrome fragt einmal nach der Berechtigung); beim ersten Mal <strong>Arbeitsordner öffnen</strong> – bitte den Ordner wählen, in dem die Programmdatei liegt. Die gemeinsame Datenbank öffnet sich dann von selbst.</p>
            <p>• Unter <strong>Weitere Möglichkeiten</strong>: anderen Arbeitsordner wählen, neue Datenbank erstellen, offline weiterarbeiten (wenn ein lokaler Stand vorliegt), Demo-Modus mit Testdaten ohne Speicherung.</p>
            <p>• Ein falscher Ordner (Unterordner, Kopie, Nachbarordner) wird abgewiesen – der Hinweis nennt den richtigen Ordner.</p>
            <p style="margin-top:8px;color:var(--clr-amber)">⚠︎ Nur <strong>Google Chrome</strong> und <strong>Microsoft Edge</strong> werden unterstützt (File System Access API).</p>
          </div>

          </div>

          <div id="help_neu" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-blue)">
            <div class="card-header" style="font-size:15px">Was ist neu (Version ${App.VERSION})</div>
            <p>• <strong>Dashboard:</strong> „Wo stehen wir?" mit nächstem Schritt, Arbeitsliste (überfällig, ohne Anschreiben, ohne Abschluss, nicht angefragt), Schnellstart bei leerer Datenbank.</p>
            <p>• <strong>Planung:</strong> Termin-Statuskette (angefragt → bestätigt → durchgeführt → nachbereitet), Jahreskalender mit Kampagnenfenstern, Blockwochen und Ferien, Doppeltermin-Prüfung, Kohortenjahre passend zum Kampagnenfenster, Nachholtermine aus Abwesenden, Ausschluss bereits kontrollierter Azubis.</p>
            <p>• <strong>Kontrolltag:</strong> Prüferaufteilung („Mein Bereich"), Vorrang statt gegenseitiger Sperre, Tastenkürzel ⇧1/⇧2 für den Befund und ⇧3–6 für den Nachweisweg, J für die heutige KW, „In Ordnung" markiert die Wochen bis zur Vorwoche, Undo für alle Wege im Raster, Prüfer-Pflicht.</p>
            <p>• <strong>Import:</strong> Vorschau (neu / geändert je Feld / fehlend / Neuverträge) vor dem Schreiben; ein Status-Modell für Azubis mit „Ausbildung beenden".</p>
            <p>• <strong>Nachbereitung:</strong> Vorlage je Betrieb (auch Nachhol-Aufforderung für Abwesende), Versandnachweis und Mahnstufe je Wiedervorlage, Nachweis-Dialog mit Datei in die Akte, Sammel-Erinnerung je Betrieb, fremde Ämter über die Übergabe.</p>
            <p>• <strong>Berichte &amp; Stammdaten:</strong> Vorjahresvergleich im Jahresbericht, Betriebs- und Schul-Ampel, Datenqualitäts-Regeln für Status und Amt.</p>
            <p>• <strong>Bedienung:</strong> F1 = Hilfe zur Ansicht, ?-Link im Seitentitel, Glossar, Rollenprofile, ICS mit stabilen Terminen und Wiedervorlagen als Aufgaben.</p>
          </div>

          <div id="help_warning" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-red)">
            <div class="card-header" style="font-size:15px;color:var(--clr-red)">⚠︎ Wichtige Hinweise für neue Mitarbeiter</div>
            <p><strong>Datenfluss:</strong> Die Datenstruktur ist eine <strong>Einbahnstraße</strong>: IBYKUS → Export (CSV) → Import in dieses Tool. Es gibt <strong>keine Rücksynchronisation</strong> zum IBYKUS-System!</p>
            <p style="margin-top:6px"><strong>Gefahrenquellen:</strong></p>
            <p>• <strong>Vor jeder neuen Kontrolle</strong> immer einen frischen IBYKUS-Export importieren → stellt sicher, dass Stammdaten (Status, Betrieb, etc.) aktuell sind</p>
            <p>• <strong>Änderungen in diesem Tool</strong> (z.B. Inaktiv-Setzung, Betriebswechsel, AP-Zulassung) werden NICHT automatisch in IBYKUS übertragen. Solche Änderungen müssen über das <strong>Änderungs-Logbuch</strong> (Einstellungen) an die Assistenz weitergegeben werden, die sie in IBYKUS nachträgt.</p>
            <p>• <strong>Niemals</strong> die SQLite-Datei manuell bearbeiten oder kopieren während die App geöffnet ist</p>
            <p>• <strong>Regelmäßig Backups</strong> erstellen (passiert automatisch, aber prüfen unter _bhk/backups/)</p>
            <p>• <strong>Multi-User:</strong> Maximal 2–3 Personen gleichzeitig. Vor dem Bearbeiten den eigenen Prüfernamen auswählen!</p>
            <p style="margin-top:8px;padding:6px 10px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px"><strong>Merke:</strong> Dieses Tool ersetzt IBYKUS nicht — es ist ein Arbeitsinstrument für die Durchsicht. IBYKUS bleibt das führende System.</p>
          </div>

          <div id="help_glossar" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-sage)">
            <div class="card-header" style="font-size:15px">Begriffe – so heißen die Dinge in diesem Werkzeug</div>
            <p>• <strong>Azubi</strong> – Auszubildende/r (in IBYKUS „Schüler"). Die Listen zählen Azubis, nicht Berichtshefte.</p>
            <p>• <strong>Ausbildungsberater / Prüfer</strong> – wer die Durchsicht macht und den Bogen unterschreibt; oben rechts wählen.</p>
            <p>• <strong>Durchsicht</strong> – die Berichtsheftkontrolle EINES Azubis (Ergebnis, Mängel-Codes, Pflichtteile). Im Tool auch „Kontrollergebnis".</p>
            <p>• <strong>Termin / Kontrolltermin</strong> – ein Tag an einer Schule (oder eine Einsendung) mit vielen Durchsichten; Statuskette angefragt → bestätigt → durchgeführt → nachbereitet. Menü „Termine“ plant ihn, „Durchsicht“ führt ihn durch, „Termin abschließen“ beendet den Tag.</p>
            <p>• <strong>Kampagne</strong> – die Terminserie einer Kontrollrunde (z.B. 2.+3. Ausbildungsjahr im Nov./Dez., Zulassungskontrolle AP Sommer).</p>
            <p>• <strong>Kohorte / Jahrgang</strong> – Abschlussjahrgang (S2027, W2028) bzw. Zwischenprüfung (F2027, H2026); Lehrjahr wird aus dem Ausbildungsbeginn berechnet.</p>
            <p>• <strong>LFK</strong> – Landesfachklasse: Azubi besucht in höheren Jahren eine andere Schule (Standort für Termin und Anschreiben). Ab welchem Jahr und an welcher Schule, steht unter Einstellungen → Regeln → Landesfachklassen-Regeln: ohne Schule gilt die Angabe aus IBYKUS beim Azubi, mit Schule die dort eingetragene – Baumschule geht ab dem 3. Jahr an die Edith-Stein-Schule Freiburg.</p>
            <p>• <strong>Wiedervorlage (WV)</strong> – offener Vorgang nach einem Mangel mit Frist, Anschreiben (Versandnachweis, Mahnstufe) und Nachweis/Erledigung.</p>
            <p>• <strong>Fremdes Amt</strong> – Azubi eines anderen Regierungspräsidiums, der bei uns mitkontrolliert wird; Ergebnisse gehen per Übergabe an das zuständige Amt.</p>
          </div>

          <div id="help_1" class="card" style="margin-bottom:12px">
            <div class="card-header" style="font-size:15px">Startseite (Dashboard)</div>
            <p>Das Dashboard zeigt eine Übersicht der wichtigsten Kennzahlen des aktuellen Datenbestands:</p>
            <p>• <strong>Kontrollstatus-Regler</strong> – Zeigt Auszubildende an, deren letzte Durchsicht länger als X Monate zurückliegt. Regler auf 0 = noch nie kontrollierte Auszubildende.</p>
            <p>• <strong>Anstehende Prüfungstermine</strong> – Auflistung der nächsten Abschlussprüfungen mit Anzahl der betroffenen Auszubildenden.</p>
            <p>• <strong>Betriebsranking</strong> – Ausbildungsbetriebe mit den meisten Auszubildenden (Top 10).</p>
            <p>• <strong>Diagramme</strong>:</p>
            <p>&nbsp;&nbsp;Kontrollfortschritt – OK / Beanstandet / Offen</p>
            <p>&nbsp;&nbsp;Geschlechterquote – Männlich / Weiblich / Divers</p>
            <p>&nbsp;&nbsp;Regionale Verteilung – Nach zuständigem Amt</p>
            <p>&nbsp;&nbsp;${svgIcon('abschluss', 12)} Schulabschlüsse – Vor der Ausbildung (Codes 1-5)</p>
            <p>&nbsp;&nbsp;▤ Prüfungserfolg – Bestanden / Nicht bestanden / WDH</p>
            <p>&nbsp;&nbsp;Fachrichtungen – Gärtner vs. Fachwerker (Balkendiagramm)</p>
            <p>&nbsp;&nbsp;Mängelverteilung – Häufigkeit der Mängelcodes A-I</p>
            <p style="margin-top:6px">Alle Diagramme reagieren auf die <strong>globalen Filter</strong> (Jahrgang, Berufsgruppe, Amt, BAV-Status).</p>
          </div>

          <div id="help_2" class="card" style="margin-bottom:12px">
            <div class="card-header" style="font-size:15px">Azubis und Stammdaten</div>
            <p>Die Stammdatenverwaltung gliedert sich in folgende Bereiche:</p>
            <p><strong>Auszubildende</strong> – Durchsuchbare Liste aller Auszubildenden mit Ampelstatus (Kontrollstand), Ausbildungsbetrieb und Kontrollenhistorie. Über Checkboxen können mehrere Azubis für <strong>Bulk-Aktionen</strong> ausgewählt werden: Klasse/Jahrgang/Fachrichtung zuweisen, als inaktiv setzen, oder löschen (mit Sicherheitsabfrage). Export als Excel oder in die Zwischenablage möglich.</p>
            <p><strong>Jahrgänge</strong> – Abschlussjahrgänge verwalten. Die Bezeichnung entspricht dem Prüfungszeitraum der Abschlussprüfung: <strong>S</strong> = Sommer, <strong>W</strong> = Winter. Beispiel: S2027 = Sommerprüfung 2027, W2027 = Winterprüfung 2027.</p>
            <p><strong>Berufsschulen</strong> – Schulen mit Kontaktdaten, E-Mail-CC-Adressen und Ansprechpartnern. Im Bearbeiten-Dialog lassen sich <em>weitere Schreibweisen (Aliase)</em> hinterlegen, die der Import automatisch dieser Schule zuordnet.</p>
            <p><strong>Dubletten prüfen</strong> (Schulen, Betriebe, Jahrgänge) – findet Einträge, die sich nur in der Schreibweise unterscheiden (Groß/Klein, Umlaute, „Berufsschule“/„BS“, „GmbH“, Leerzeichen, Tippfehler) und führt sie per Klick zusammen: Azubis, Klassen, Termine und Blockpläne wandern zum Ziel, gleiche Klassen werden verschmolzen, der alte Name bleibt als Alias erhalten.</p>
            <p><strong>Ausbildungsbetriebe</strong> – Betriebe mit Anschrift, Kontaktdaten und zugeordneten Auszubildenden.</p>
            <p><strong>Fachrichtungen</strong> – Fachrichtungen im Gartenbau (z.B. GaLaBau, Baumschule, Zierpflanzenbau) sowie Fachwerkerberufe.</p>
            <p><strong>Klassen</strong> – Automatisch generierte Berufsschulklassen (Schule + Jahrgang + Fachrichtung + Ausbildungsjahr).</p>
            <p><strong>Ausbildungsberater</strong> – Liste der Sachbearbeiter/Ausbildungsberater, die Durchsichten durchführen.</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Vom Azubi aus zum Termin</h4>
            <p>Auf der Azubi-Seite (Stammdaten → Azubi → „Öffnen“) steht oben das Menü <strong>Termin</strong>:</p>
            <p>• <strong>Einzeltermin jetzt starten</strong> – legt einen Einzeltermin für heute nur mit diesem Azubi an und öffnet gleich seine Durchsicht (z. B. wenn ein Berichtsheft eingesandt wurde oder jemand spontan vorbeikommt).</p>
            <p>• <strong>Einem Termin zuweisen</strong> – fügt den Azubi einem bestehenden geplanten Termin hinzu oder plant einen neuen Termin für ihn (Datum, Art, Ort). Termine, in denen er schon steht, sind in der Auswahl gekennzeichnet. Danach lässt sich die Durchsicht direkt öffnen.</p>
            <p>• Unter <strong>Kontrollen</strong> stehen jetzt auch die geplanten Termine, in denen der Azubi steht, aber noch kein Bogen angelegt ist („einzeln zugeordnet“ oder „über die Klasse“). Je Zeile gibt es über ⋯ <strong>Einem anderen Termin zuweisen</strong>: der Azubi kommt zusätzlich in den anderen Termin. Ist er nur einzeln zugeordnet und noch ohne Ergebnis, lässt er sich dabei <em>herausnehmen</em> – also verschieben. Azubis, die über ihre Klasse zum Termin gehören oder schon ein Ergebnis haben, bleiben im bisherigen Termin stehen.</p>
            <p>• Dasselbe geht aus der Azubi-Liste (⋯ je Zeile, „→ Termin zuweisen“ für mehrere angehakte Azubis) und in der Durchsicht eines Azubis (⋯ unten rechts).</p>
          </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Ansprechpartner je Betrieb – mehrere E-Mail-Adressen</h4>
            <p>Ein Betrieb hat oft mehr als eine Adresse: das Büro und die Ausbilderin getrennt, oder mehrere Ausbilder. Unter <strong>Stammdaten → Betriebe → Bearbeiten → Reiter „Ansprechpartner“</strong> lassen sich beliebig viele Ansprechpartner eintragen – Vorname, Nachname, Funktion (Ausbilder/in, Büro, Inhaber/in …), E-Mail, Telefon, Mobil. Ein Name ist nicht nötig: „Büro“ mit einer Adresse genügt.</p>
            <p style="margin-top:6px"><strong>Erhält E-Mails:</strong> Mit diesem Haken geht jedes Schreiben an den Betrieb auch an diese Adresse – Ankündigung, Ergebnis nach der Durchsicht, Mängelmitteilung und Erinnerung zur Wiedervorlage, Sammel-Erinnerung, Nachhol-Aufforderung, E-Mail-Entwurf aus dem Brief-Editor und die BCC-Rundmail. Alle Empfänger stehen gemeinsam im Feld „An“. Unter der Liste zeigt der Dialog, an wen die Schreiben gehen. Ansprechpartner ohne Haken stehen nur zur Auskunft da (Telefon, Rückfragen).</p>
            <p style="margin-top:6px">Im Feld <strong>E-Mail</strong> des Betriebs (Reiter „Adresse & Kontakt“) dürfen ebenfalls mehrere Adressen stehen, mit Semikolon getrennt. Dieses Feld folgt dem IBYKUS-Import: steht die IBYKUS-Adresse schon darin, bleibt es unverändert, sonst ersetzt der Import den Inhalt. Zusätzliche Adressen sind deshalb als Ansprechpartner besser aufgehoben – die fasst der Import nicht an. Aus IBYKUS importierte Ausbilder erscheinen in derselben Liste, zunächst ohne Haken.</p>
            <p style="margin-top:6px">Die Betriebsliste zeigt die erste Adresse und „+n“ für weitere Empfänger; „✉︎ E-Mail-Adressen“ und die Excel-Adressliste (Spalte „E-Mail-Empfänger (alle)“, Blatt „Ansprechpartner“) nehmen alle mit. Ein Azubi, dessen eigene Adresse schon unter den Empfängern des Betriebs steht, bekommt keinen zweiten Entwurf.</p>
          </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Listen exportieren (Excel, Kopieren)</h4>
            <p>Unter jeder Liste steht rechts eine schmale Leiste: <strong>⬇ Excel</strong> speichert die Liste als Excel-Datei, <strong>▤ Kopieren</strong> legt sie in die Zwischenablage (in Excel, Word oder einer E-Mail mit Strg+V einfügen). Exportiert wird immer die <strong>aktuelle Auswahl</strong>: die angehakten Zeilen – und ohne Häkchen alles, was gerade angezeigt wird (Filter, Suche und Sortierung gelten).</p>
            <p>• <strong>Betriebe</strong> – „Excel-Adressliste“ mit Ansprechpartner, Straße, PLZ und Ort in eigenen Spalten (so taugt die Datei als Datenquelle für einen Serienbrief), dazu Telefon, E-Mail und die Zahl der aktiven Azubis; weitere Blätter nennen die Ausbilder und die Azubis je Betrieb. <strong>✉︎ E-Mail-Adressen</strong> kopiert die Adressen der Auswahl für das Bcc-Feld einer Rundmail.</p>
            <p>• <strong>Berufsschulen</strong> mit Ansprechpartnern und Klassen, <strong>Klassen</strong>, <strong>Jahrgänge</strong>, <strong>Prüfer</strong> – jeweils als eigene Liste.</p>
            <p>• <strong>Azubis</strong> – ohne Häkchen die ganze gefilterte Liste (nicht nur die angezeigte Seite), mit Häkchen nur die Auswahl.</p>
            <p>• <strong>Termine</strong> und <strong>Wiedervorlagen</strong> – die Liste mit allen Angaben (Ort, Klassen, Stand, Fristen, Versandnachweis …). In der Übersicht einer Durchsicht exportiert „⬇ Excel“ in der Auswahl-Leiste die Ergebnisliste nur der angehakten Azubis.</p>
            <p>• Alle anderen Listen ab drei Zeilen (auch in Dialogen, etwa „Azubis einer Schule“) werden so exportiert, wie sie am Bildschirm stehen. Die Startseite zeigt nur Auszüge und hat deshalb keine Export-Leiste.</p>
          </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">${svgIcon('dashboard', 15)} Ausbildungsverlauf (Phasen)</h4>
            <p>Pro Azubi lassen sich Phasen der Ausbildung hinterlegen: Vollzeit, Teilzeit, Betriebswechsel, Unterbrechungen (Elternzeit, lange Krankheit). Erreichbar über das ${svgIcon('dashboard', 12)}-Symbol in Stammdaten, Azubi-Ansicht und Kontrolle sowie aus dem Bearbeiten-Fenster.</p>
            <p>• Aus den Phasen folgen Ausbildungsjahr, Vertragsende und die grau markierten Wochen im KW-Raster; pauschale Fehltage je Phase zählen bei der Zulassung mit</p>
            <p>• Ohne Phasen gilt Ausbildungsbeginn und -ende aus den Stammdaten</p>
            <p style="margin-top:8px"><strong>Phasentypen:</strong> <strong>Ausbildung</strong> (Betrieb, Teilzeit 25–100 %, pauschale Fehltage) und <strong>Unterbrechung</strong> (Mutterschutz, Elternzeit, Krankheit …, verschiebt das Vertragsende)</p>
            <p>• „Standard-Phase aus Stammdaten erzeugen" legt eine Phase aus Ausbildungsbeginn und -ende an</p>
            <p>• Überlappungen und Lücken werden erkannt; eine neue, überlappende Phase fragt, ob gekürzt, geteilt oder so übernommen wird</p>
            <p>• Das Lehrjahr rechnet mit dem Vollzeit-Äquivalent, nicht mit der Kalenderzeit; Unterbrechungen erscheinen im KW-Raster als graue Wochen</p>
            <p>• <strong>Import-Schutz:</strong> Würde ein IBYKUS-Re-Import Beginn oder Ende ändern, obwohl Phasen bestehen, bleiben die Datumsfelder stehen und ein Konflikt-Dialog fragt nach</p>
            <p>• Tarife, Vergütung und Urlaub werden nicht mehr geführt – sie gehören nicht zur Berichtsheftkontrolle</p>
          </div>

          <div class="help-abschnitt">
            <h4 class="help-untertitel">${svgIcon('akte', 15)} Azubi-Akte</h4>
            <p>Pro Azubi können Bemerkungen hinterlegt werden. Erreichbar über den ${svgIcon('akte', 12)}-Button in Stammdaten und SchuelerView.</p>
            <p>• <strong>Bemerkungen</strong> – Freitext-Notizen mit Zeitstempel und Prüfer-Zuordnung</p>
            <p>• <strong>Aktenvermerk-Export</strong> – Als PDF exportierbar</p>
          </div>

          </div>

          <div id="help_3" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-amber)">
            <div class="card-header" style="font-size:15px">Import und Nacherfassung</div>
            <p>Der Import bildet die zentrale Schnittstelle zur Datenpflege. CSV-Exportdateien aus dem BAV-System IBYKUS werden eingelesen und mit dem lokalen Datenbestand abgeglichen.</p>
            <p style="margin-top:8px"><strong>Ablauf:</strong></p>
            <p>1. In IBYKUS: Datenexport als CSV-Datei (Semikolon-getrennt, Zeichenkodierung UTF-8)</p>
            <p>2. In der Anwendung: <em>Import → Datei auswählen</em></p>
            <p>3. Die Spaltenzuordnung erfolgt automatisch (27 Felder werden erkannt)</p>
            <p>4. Vorschau prüfen → <em>Import starten</em></p>
            <p style="margin-top:8px"><strong>Importierte Datenkategorien:</strong></p>
            <p>• <strong>Stammdaten</strong> – Vor-/Nachname, Ausbildungsbetrieb, Fachrichtung, Ausbildungsbeginn/-ende</p>
            <p>• <strong>Kontaktdaten</strong> – Telefonnummer, E-Mail-Adresse</p>
            <p>• <strong>Geschlecht</strong> – Codiert: 1 = männlich, 2 = weiblich, 3 = divers</p>
            <p>• <strong>Schulische Vorbildung</strong> – Codiert: 1 = ohne Hauptschulabschluss, 2 = Hauptschulabschluss, 3 = Mittlere Reife, 4 = Hochschulreife, 5 = im Ausland erworben</p>
            <p>• <strong>Prüfungsergebnisse</strong> – Abschlussprüfung inkl. 1./2. Wiederholung (1 = bestanden, 2 = nicht bestanden)</p>
            <p>• <strong>BAV-Status</strong> – Vertragsstatus (z.B. BESTAET = bestätigt, ENDE = beendet)</p>
            <p>• <strong>Prüfungstermine</strong> – Abschlussprüfung (z.B. S2027), Zwischenprüfung (z.B. H2026)</p>
            <p>• <strong>Verwaltungsdaten</strong> – Zuständiges Amt, Betriebsnummer, BAV-Identnummer</p>
            <p style="margin-top:8px"><strong>Automatische Verarbeitung:</strong></p>
            <p>• Berufsschulen, Klassen und Jahrgänge werden beim Import <strong>automatisch angelegt</strong>, sofern sie noch nicht existieren</p>
            <p>• <strong>Import-Wächter:</strong> Würde eine neue Schule, ein neuer Betrieb oder Jahrgang angelegt, der einem vorhandenen ähnelt (Namensänderung in IBYKUS), zeigt die Vorschau eine Auswahl „zuordnen statt neu anlegen“. Die Zuordnung wird als Alias gemerkt und gilt für alle künftigen Importe; bekannte Aliase werden ohne Nachfrage angewendet</p>
            <p>• Bei erneutem Import (Re-Import) werden bestehende Datensätze anhand der BAV-Identnummer <strong>aktualisiert</strong>, nicht dupliziert</p>
            <p>• Die Fachrichtung wird aus dem IBYKUS-Berufscode abgeleitet (z.B. 010 = Garten- und Landschaftsbau, 036 = Baumschule)</p>
                      <p style="margin-top:8px">• <strong>Datumsformat:</strong> Der Import erkennt automatisch, ob die Datei deutsche (01.09.2024) oder US-Daten (9/1/07, häufig nach Excel-Bearbeitung) enthält, und zeigt die Erkennung im Dialog an. Bei mehrdeutigen Dateien bitte anhand der Beispielwerte prüfen – eine falsche Wahl vertauscht Tag und Monat.</p>
            <p>• <strong>Import-Historie:</strong> Jeder Lauf wird mit Datei, Bearbeiter, Zahlen und Fehlerliste protokolliert (oben in der Import-Ansicht). Die Fehlerliste lässt sich als Excel exportieren.</p>
</div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Nacherfassung (Übernahme von Altdaten)</h4>
            <p>Beim Umstieg von der bisherigen papiergestützten Dokumentation auf die Berichtsheftkontrolle müssen vergangene Durchsichten nicht vollständig nacherfasst werden. Empfohlen wird folgender pragmatischer Ansatz:</p>

            <p style="margin-top:10px;font-weight:700;color:var(--clr-forest-dark)">⌖ Was lohnt sich nachzuerfassen?</p>
            <div style="margin-top:4px;padding:10px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><span style="color:var(--clr-red)">◆</span> <strong>Priorität 1 – Pflicht (~15 Min.):</strong> Offene Wiedervorlagen übernehmen – andernfalls gehen laufende Fristen verloren. Nur die aktuell offenen Wiedervorlagen eintragen (Auszubildender, Frist, Art der Wiedervorlage).</p>
              <p><span style="color:var(--clr-amber)">◐</span> <strong>Priorität 2 – Empfohlen (~30 Min.):</strong> Letztes Durchsichtsergebnis je Auszubildendem erfassen. Damit arbeitet das Ampelsystem korrekt und das Dashboard zeigt zutreffende Kennzahlen.</p>
              <p><span style="color:var(--clr-green)">●</span> <strong>Priorität 3 – Optional (~60 Min.):</strong> KW-Mängelcodes der letzten Durchsicht übernehmen, sofern der Mängelverlauf bei der nächsten Kontrolle sichtbar sein soll.</p>
              <p><span style="color:var(--clr-sage-light)">○</span> <strong>Weglassen:</strong> Ältere Durchsichten und Detail-KWs. Der Aufwand übersteigt den Nutzen – diese Daten sind auf den archivierten Papierbögen vorhanden.</p>
            </div>

            <p style="margin-top:10px;font-weight:700;color:var(--clr-forest-dark)">Vorgehen mit der Schnellerfassung</p>
            <div style="margin-top:4px;padding:10px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><strong>Voraussetzung:</strong> In <em>Einstellungen → Sichtbare Menüpunkte</em> die <strong>Nacherfassung</strong> aktivieren.</p>
              <p style="margin-top:6px"><strong>Schritt 1:</strong> Sidebar → <em>Nacherfassung</em> öffnen</p>
              <p><strong>Schritt 2:</strong> Datum der letzten Durchsicht eintragen, Ausbildungsberater wählen, Berufsschule auswählen</p>
              <p><strong>Schritt 3:</strong> In der Tabelle je Auszubildendem eintragen:</p>
              <p style="margin-left:16px">• <strong>Geprüft bis KW:</strong> Bis einschließlich dieser Kalenderwoche gilt das Berichtsheft als kontrolliert – alle Wochen davor (auch in früheren Ausbildungsjahren) werden im KW-Raster als geprüft markiert. Vorschlag: die Woche vor dem Durchsichtsdatum. Eine KW-Nummer, die in der Schuljahresreihenfolge hinter der Durchsichtswoche liegt, wird dem Vorjahr zugeordnet (z.B. „bis KW 30" bei einer Durchsicht im September).</p>
              <p style="margin-left:16px">• <strong>Fehltage gesamt:</strong> Stand laut Berichtsheft, pauschal ohne Wochenzuordnung (kein Maximum). Das Tool merkt sich diesen Pauschalanteil am Kontrollergebnis; wochengenau erfasste Fehltage kommen später obendrauf. Leer lassen = unverändert. In der Live-Kontrolle ist der Pauschalwert im Feld „pauschal" korrigierbar.</p>
              <p style="margin-left:16px">• <strong>Ergebnis:</strong> "In Ordnung" oder entsprechendes Mängel-Ergebnis („Alle offenen → In Ordnung" füllt leere Zeilen)</p>
              <p style="margin-left:16px">• <strong>WV-Frist:</strong> Erscheint automatisch bei Mängeln (+4 Wochen, anpassbar)</p>
              <p style="margin-left:16px">• <strong>Codes:</strong> Optional, z.B. A,F für fehlende Unterschriften + fehlende Berichte – sie werden der zuletzt geprüften KW zugeordnet</p>
              <p style="margin-left:16px">• <strong>Bemerkung:</strong> Optional, Freitext</p>
              <p><strong>Schritt 4:</strong> "Alle speichern" → ein Nacherfassungs-Termin je Schule und Datum (mehrfaches Speichern ergänzt ihn), Kontrollergebnisse mit Durchsichtsnummer und Archiv-Snapshot, KW-Markierungen, Wiedervorlagen. Auch Azubis fremder Ämter sind wählbar (§-Kennzeichen).</p>
              <p style="margin-top:6px"><strong>Tipp:</strong> Die aufklappbare Liste <em>„Noch nicht kontrollierte Auszubildende"</em> zeigt, welche Auszubildenden noch keine Durchsicht im Datenbestand haben – gruppiert nach Berufsschule.</p>
            </div>

            <p style="margin-top:10px;font-weight:700;color:var(--clr-forest-dark)">Zeitschätzung für die Erstbefüllung</p>
            <div style="margin-top:4px;display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px">
              <div style="padding:8px;background:var(--clr-amber-light);border-radius:var(--radius)">
                <div style="font-weight:700">Ohne Schnellerfassung</div>
                <p>20 Auszubildende: ~45 Min. (Einzelansicht)</p>
                <p>200 Auszubildende: ~6 Stunden</p>
                <p>600 Auszubildende: ~2 Tage</p>
              </div>
              <div style="padding:8px;background:var(--clr-green-light);border-radius:var(--radius)">
                <div style="font-weight:700">Mit Schnellerfassung</div>
                <p>20 Auszubildende: ~10 Min. (Tabelle)</p>
                <p>200 Auszubildende: ~1,5 Stunden</p>
                <p>600 Auszubildende: ~4 Stunden</p>
              </div>
            </div>

            <p style="margin-top:10px;font-weight:700;color:var(--clr-forest-dark)">Wichtig: AP und ZP sind zwei getrennte Felder</p>
            <div style="margin-top:4px;padding:10px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;line-height:1.7">
              <p>Für jeden Auszubildenden werden sowohl der Termin der <strong>Abschlussprüfung (AP)</strong> als auch der Termin der <strong>Zwischenprüfung (ZP)</strong> geführt. Beide Werte stammen aus dem IBYKUS-Export und werden als getrennte Felder gespeichert:</p>
              <p style="margin-top:4px">• <strong>AP</strong> (S2027, W2027): Bestimmt den Abschlussjahrgang → Klassen- und Termin-Zuordnung</p>
              <p>• <strong>ZP</strong> (H2026, F2027): Wird im ZP-Filter und in der Anzeige verwendet</p>
              <p style="margin-top:4px">Im Jahrgänge-Filter sind AP und ZP <strong>kombinierbar</strong>: Es können mehrere AP-Jahrgänge und mehrere ZP-Kohorten gleichzeitig gewählt werden (z.B. ZP 2026 + ZP 2027 + AP Sommer 2027 + AP Winter 2028). Die Auswahl wirkt als <strong>Vereinigung</strong> – angezeigt werden Azubis, die zu <em>irgendeiner</em> der gewählten Kohorten gehören. Dieselbe Mehrfachauswahl gibt es auch im Filter des Kontrolltermin-Dialogs (Planung).</p>
              <p style="margin-top:4px">Die drei wiederkehrenden Kampagnen (Kontrolle 2.+3. AJ im Nov./Dez. · ZP-Kontrollen Frühjahr/Herbst · Zulassungskontrollen AP Sommer/Winter) gibt es in der <strong>Kontrollplanung</strong> als <strong>★ Kontroll-Vorlagen</strong>: Ein Klick stellt die passenden Kohorten-Filter mit automatisch berechneten Jahren ein und blendet die organisatorische Checkliste (Hersendung-Schulen, Fachrichtungs-Ausnahmen) ein.</p>
              <p style="margin-top:4px">Der <strong>Kampagnen-Assistent</strong> legt daraus mit wenigen Klicks die Schultermine an: je Berufsschule <strong>ein</strong> Termin mit genau den dort anwesenden Azubis – inklusive Landesfachklassen-Gästen und Azubis <strong>fremder Ämter</strong> (der Amt-Filter greift hier bewusst nicht). Nach der Kontrolle bündelt <strong>„§ Ämter"</strong> am Termin die Ergebnisse der Azubis fremder Zuständigkeitsbereiche je Amt als PDF-Bögen + Excel-Übergabeliste für den Versand an den zuständigen Ausbildungsberater.</p>
              <p style="margin-top:4px">Beim IBYKUS-Import werden AP und ZP <strong>nie vermischt</strong>. Wenn sich Werte in IBYKUS ändern (z.B. Verschiebung der AP), werden sie beim nächsten Import automatisch aktualisiert.</p>
            </div>
          </div>


          <div id="help_4" class="card" style="margin-bottom:12px">
            <div class="card-header" style="font-size:15px">Termine planen</div>
            <p>Unter <em>Planung</em> werden Durchsichtstermine (Kontrolltermine) angelegt und Berufsschulklassen zugewiesen.</p>
            <p>• <strong>Neuer Termin</strong> → Datum, Durchführungsort, zuständiger Ausbildungsberater, Durchsichtsart (Vor-Ort-Durchsicht / Einsendung) festlegen</p>
            <p>• <strong>Klassen zuweisen</strong> → Einem Termin können mehrere Berufsschulklassen zugeordnet werden</p>
            <p>• <strong>Terminstatus</strong> → Geplant → Durchgeführt (nach dem Abschluss-Assistenten: Archiv-Bögen, Wiedervorlagen) → Nachbereitet (wenn Schule, Betriebe und andere Ämter angeschrieben sind); „Wieder öffnen" setzt zurück</p>
            <p>• <strong>Termine archivieren</strong> – ⋯ → „▣ Archivieren“ in der Termine-Liste (oder für mehrere: Häkchen setzen, in der Leiste unten ⋯ → „Archivieren“; ebenso auf der Termin-Seite) legt einen Termin ab. Er verschwindet aus „Geplante Termine“, „Nachbereitung offen“, der Startseite und der Terminwahl der Durchsicht und steht nur noch unter dem Filter <em>Archiv</em> (dort stehen auch durchgeführte Termine, die älter als 90 Tage sind) und unter „Alle anzeigen“. Es wird nichts gelöscht: Status, Ergebnisse, Wiedervorlagen und Bögen bleiben, beim Azubi sind die Durchsichten weiter zu sehen. „↺ Aus dem Archiv holen“ macht es rückgängig.</p>
            <p>• <strong>Blockplan</strong> → Übersicht der Berufsschulblöcke (welche Klassen befinden sich wann in der Schule) zur Terminkoordination</p>
            <p style="margin-top:8px"><strong>Termin-Seite – ein Ort je Termin:</strong> „Öffnen“ in der Termine-Liste (und auf dem Dashboard) führt auf die Seite des Termins. Oben stehen Datum, Ort, Klassen, Azubis und Prüfer, darunter die vier Phasen als Abschnitte – die Phase, die dran ist, ist aufgeklappt, die anderen zeigen nur ihren Stand:</p>
            <p>1. <strong>Vorbereitung</strong> → Termin bei der Schule anfragen und die Zusage vermerken, Betriebe anschreiben (Ankündigung), Teilnehmer prüfen, Termin bearbeiten.</p>
            <p style="margin-left:14px">• <strong>Betriebe anschreiben</strong> → „✉︎ BCC“: eine E-Mail an alle Betriebe des Termins, alle Empfänger im Bcc. <strong>Azubis anschreiben (BCC)</strong> macht dasselbe für die Azubis mit eigener E-Mail-Adresse: Betreff und Text lassen sich im Dialog anpassen (Vorlage unter Einstellungen → Vorlagen), wer keine Adresse hat, wird genannt, Azubis fremder Ämter kommen per Häkchen dazu. „⬇ Outlook-Entwurf“ speichert die E-Mail als Datei, die Outlook per Doppelklick als Entwurf öffnet – der sichere Weg bei vielen Empfängern, weil der E-Mail-Link nur eine begrenzte Länge fasst. Niemand sieht die Adressen der anderen.</p>
            <p>2. <strong>Durchsicht</strong> → Fortschritt (bewertet, in Ordnung, beanstandet, offen) und „Durchsicht öffnen“ – die Arbeit am Kontrolltag läuft wie bisher in der Übersicht und Einzelansicht; „Termin abschließen“ dort wechselt zur Nachbereitung.</p>
            <p>3. <strong>Nachbereitung</strong> → eine Schrittliste: Ergebnisse an die Schule, Mitteilungen an die Betriebe, Übergabe an andere Ämter. Jeder Versand hakt sich selbst ab, mit Datum und Namen – für alle Kollegen sichtbar und auch nach dem Neuladen. Offene Betriebe stehen mit Namen da. Ändert sich ein Ergebnis nach dem Versand, ist der Betrieb wieder offen („Ergebnis geändert“). ⋯ → „Anderweitig erledigt“ oder „Nicht nötig“ hakt von Hand ab, „Wieder als offen führen“ nimmt es zurück. Sind alle Schritte erledigt, gilt der Termin von selbst als nachbereitet. Das Tool sieht nur, dass ein Entwurf erzeugt oder geöffnet wurde – ob er in Outlook gesendet ist, wissen nur Sie. Darunter: Nachholtermin und Wiedervorlagen dieses Termins.</p>
            <p>4. <strong>Bögen &amp; Export</strong> → alle Durchsichtsbögen als PDF, Übersichtstabelle, Ergebnisliste (Excel), Gesamtpaket, Seriendruck.</p>
            <p>Das Menü „Termin ▾“ in der Durchsicht bleibt für den Kontrolltag erhalten und führt über „Termin-Seite“ zurück auf die Seite.</p>
            <p style="margin-top:8px"><strong>Mehrere Termine gemeinsam auswerten:</strong> In der Termine-Liste Termine anhaken (das Häkchen im Tabellenkopf wählt alle sichtbaren, also z. B. alle Termine des gefilterten Jahrgangs). Darunter erscheint eine Leiste mit Auswertungen über die Auswahl – die Termine bleiben dabei, wie sie sind:</p>
            <p>• <strong>Gemeinsame Übersicht</strong> → eine Zeile je Azubi über alle gewählten Termine (Betrieb, Klasse, Durchsicht, Ergebnis, Fehltage, Pflichtteile, Zulassung, PA), zum Drucken. Steht ein Azubi in mehreren Terminen (Nachholtermin, Einzelprüfung), zählt die jüngste Durchsicht mit Ergebnis.</p>
            <p>• <strong>Zulassungsliste</strong> → dieselbe Auswahl, reduziert auf Azubis im letzten Lehrjahr oder mit gesetzter Zulassung/PA; die Spalte „Was fehlt“ nennt die fehlenden Voraussetzungen (§ 43 Abs. 1 Nr. 2 BBiG). Das ist die Liste für die Prüfungsverwaltung über mehrere Prüfungstage oder Einzelprüfungen.</p>
            <p>• <strong>Excel</strong> → Ergebnisliste aller gewählten Termine in einer Datei (Spalte „Termin“), <strong>Alle Bögen (PDF)</strong> → Durchsichtsbögen je Termin.</p>
            <p>• <strong>Zu einem Termin zusammenführen</strong> (⋯-Menü der Leiste, auch im ⋯-Menü der Termin-Seite) → nur für echte Doppelanlagen: ein Termin bleibt mit Datum, Ort, Prüfer und Status, die anderen geben Klassen, Azubis und Ergebnisse ab und werden gelöscht; bei doppelten Azubis bleibt das Ergebnis mit Inhalt. Die Bezeichnung lässt sich dabei neu setzen. Das lässt sich nicht rückgängig machen – für Listen über mehrere Termine deshalb die Auswertungen nutzen, nicht das Zusammenführen.</p>
          </div>

          <div id="help_5" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-forest)">
            <div class="card-header" style="font-size:15px">Kontrolltag: Durchsicht, Raster, Tastenkürzel, Undo</div>
            <p>Das Kernmodul der Anwendung. Unter <em>Durchsicht</em> wird die eigentliche Durchsicht der Ausbildungsnachweise (Berichtshefte) dokumentiert.</p>
            <p style="margin-top:8px"><strong>Ablauf je Auszubildendem:</strong></p>
            <p>1. Durchsichtstermin auswählen → Liste der zugeordneten Auszubildenden wird angezeigt</p>
            <p>2. Auszubildenden anklicken → Einzelansicht mit KW-Raster öffnet sich</p>
            <p style="margin-left:16px"><strong>Suchen in der Liste:</strong> Links über der Liste steht das Feld <em>Azubi suchen</em> (Taste <kbd>/</kbd> springt hinein). Schon beim Tippen zeigt die Liste nur noch die passenden Azubis – gesucht wird in Name, Betrieb, Klasse und Fachrichtung, mehrere Wörter grenzen weiter ein („müller g2a“), Groß-/Kleinschreibung und Umlaute spielen keine Rolle („mueller“ findet „Müller“, „weiss“ findet „Weiß“). Die Treffer sind gelb markiert, daneben steht die Anzahl. <kbd>Enter</kbd> öffnet den hervorgehobenen Treffer in der Einzelansicht (<kbd>↓</kbd>/<kbd>↑</kbd> wechseln ihn), <kbd>Esc</kbd> oder ✕ leert die Suche. Nach „Fertig“ steht die Schreibmarke wieder im Suchfeld – so lässt sich ein Stapel Hefte in beliebiger Reihenfolge abarbeiten: Name tippen, Enter, prüfen, Fertig, nächster Name. Nummern, Reihenfolge und „Mein Bereich“ bleiben unverändert; das Häkchen im Tabellenkopf wählt bei aktiver Suche nur die angezeigten Azubis.</p>
            <p style="margin-left:16px"><strong>Gruppieren und Sortieren:</strong> Über der Liste stehen <em>Gruppieren</em> (Klasse, Fachrichtung, Lehrjahr, Jahrgang · Fachrichtung, Betrieb, zuständiges Amt – das eigene Amt zuerst –, Stand der Durchsicht) und <em>Sortieren</em>; ein Klick auf einen Spaltenkopf sortiert ebenfalls, ein zweiter kehrt die Richtung um. Die Wahl gilt je Person, auch für die Druckliste und für „Weiter“ in der Einzelansicht. Die Nummer (#) bleibt die feste Reihenfolge der Liste – „Mein Bereich #von–bis“ meint deshalb bei allen Kollegen dieselben Azubis.</p>
            <p style="margin-left:16px"><strong>Klasse an der Berufsschule:</strong> In der Spalte <em>Klasse</em> lässt sich je Azubi frei eintragen, in welcher Klasse er an der Schule sitzt (z. B. G2a, G2b, P2) – unabhängig von Fachrichtung und Jahrgang. So lassen sich drei GaLaBau-Klassen ebenso abbilden wie eine gemischte Klasse der Produktionsgärtner. Enter springt in die nächste Zeile, bereits verwendete Klassen der Schule werden vorgeschlagen. Der Eintrag wird beim Azubi gespeichert und steht bei jeder weiteren Durchsicht wieder da (auch unter Azubi bearbeiten änderbar).</p>
            <p style="margin-left:16px"><strong>Sammelaktionen:</strong> Häkchen vorne in der Zeile, am Gruppenkopf (ganze Gruppe) oder im Tabellenkopf (alle) wählen Azubis aus; Umschalt+Klick wählt einen Bereich. Für die Auswahl: Klasse setzen, anwesend/abwesend, „In Ordnung“ und <strong>„→ Termin zuweisen“</strong> – die ausgewählten Azubis kommen zusätzlich in einen bestehenden geplanten Termin oder in einen neuen (Datum, Art, Ort, Prüfer; z. B. Nachholtermin oder Einzeltermin). In diesem Termin bleiben sie mit ihren Ergebnissen stehen; auf Wunsch werden die ohne Ergebnis hier als abwesend markiert. Beispiel: nach Fachrichtung gruppieren, die acht Azubis der Klasse anhaken, „G2a“ eintragen, danach nach Klasse gruppieren.</p>
            <p>3. <strong>KW-Raster</strong> ausfüllen – je Kalenderwoche Mängelcodes (A–I) vergeben</p>
            <p>4. <strong>Teil 1 des Berichtshefts</strong> prüfen – die Teile stehen aufsteigend nach Nummern, so wie sie im Register des Hefts liegen: 1.1 · 1.2 · 1.4 · 1.5 · 1.6. Die Marke davor zeigt den Rang: <strong>Pflicht</strong> (dunkel) muss im Heft sein; trägt sie zusätzlich <strong>§ 43</strong>, zählt der Teil für die Berichtsheft-Voraussetzung der Zulassung (1.1 Ausbildungsplan, 1.5 ÜBA). <strong>1.4 „Der/die Auszubildende“ ist Pflicht, aber nicht zulassungsrelevant.</strong> <strong>Hinweis</strong> (gestrichelt) ist informativ: 1.2 Zusatzvereinbarung (zwischen Azubi und Betrieb) und 1.6 Ausbildungsbetrieb / Skizze.</p>
            <p style="margin-top:6px"><strong>Auswahlen:</strong> 1.1 <em>vorhanden / nicht vorhanden</em>, darunter <em>geführt / nicht geführt</em> (Inhalte laufend angekreuzt) und <em>unterschrieben / Unterschrift fehlt</em> – fehlt der Plan, sind die beiden Unterpunkte gesperrt. 1.4 <em>geführt / nicht geführt / Unterschrift fehlt / nicht vorhanden</em>. 1.5 nur die <strong>Anzahl der Bescheinigungen</strong> gegen das Soll über die ganze Ausbildung (GaLaBau 6, Produktionsgartenbau 2, Fachwerker 1 – einstellbar unter Einstellungen → Regeln) und die <em>Zusammenstellung: geführt / nicht geführt / nicht vorhanden</em> (auch: Blanko-Seite hinten im Heft). 1.6 <em>geführt / nicht geführt / Skizze nicht vorhanden / alles nicht vorhanden</em>. „✓ Alle OK“ und das Ergebnis „In Ordnung“ setzen leere Felder auf vorhanden bzw. geführt; ein bewusst gesetzter Mangel bleibt stehen.</p>
            <p style="margin-top:6px"><strong>Automatische Sätze:</strong> Jeder Mangel setzt einen kurzen Satz in die Bemerkung („1.1 Ausbildungsplan: Unterschrift fehlt.“), die Auswahl „geführt“ bzw. „vorhanden“ nimmt ihn wieder heraus. In E-Mails und Briefen an Betrieb und Azubi steht stattdessen eine ausformulierte Bitte („Im individuellen Ausbildungsplan (Teil 1.1) fehlen Unterschriften. Bitte unterschreiben Sie ihn …“). <strong>Wetterbeobachtungen sind für alle Auszubildenden Pflicht</strong> – Code D zählt immer als Mangel; fehlendes Wetter wird nachgetragen, Sonderforderungen stehen in der Bemerkung. Die Anzahl der Erfahrungs- und Pflanzenberichte unter den Fehltagen ist freiwillig.</p>
            <p><strong>Automatische Bemerkung:</strong> Jedes „nein“ oder „nicht vorhanden“ bei 1.1, 1.4, 1.5 und 1.6 schreibt einen fertigen Satz in die Bemerkung („Individueller Ausbildungsplan (1.1) fehlt …“), „ja“ nimmt ihn wieder heraus. Ebenso jeder Mängel-Code im Raster: A → „Unterschriften des/der Auszubildenden nachholen“, B → „Unterschriften des Ausbilders / der Ausbilderin nachholen“, C → Berufsschulthemen, D → Wetterangaben, E → lückenhafte Tagesberichte, F → „Fehlende Tagesberichte nachholen“, G → Datum/KW – jeweils mit den betroffenen Wochen in Klammern, die bei jeder Änderung im Raster nachgeführt werden; verschwindet der letzte Code, verschwindet die Zeile. Beim Ergebnis „Mängel“ werden alle offenen Codes noch einmal in die Bemerkung übernommen. Die automatischen Zeilen stehen hinter Ihrem eigenen Text; was Sie selbst schreiben oder abändern, bleibt unangetastet, eine gelöschte Zeile kommt erst zurück, wenn sich ihr Code wieder ändert.</p>
            <p><strong>Wiedervorlage ohne Datum:</strong> Beim Nachweisweg „nächste Durchsicht“ (geringe Mängel) bekommt die Wiedervorlage kein Datum – die Frist ist die nächste Kontrolle selbst. Sie erscheint in der Liste als „nächste Durchsicht“, wird nie überfällig und schließt sich, wenn das Berichtsheft bei der nächsten Durchsicht in Ordnung ist. Jeder andere Nachweisweg (E-Mail, Post, persönlich) bekommt wie bisher eine Frist aus den Einstellungen.</p>
            <p>5. <strong>Ergebnis</strong> festlegen – zwei Fragen: <strong>Befund</strong> (✓ In Ordnung / ✗ Mängel, ⇧1/⇧2) und bei Mängeln der <strong>Nachweisweg</strong> (bis zur nächsten Durchsicht ⇧3 · per E-Mail ⇧4 · per Post ⇧5 · persönliche Vorlage im RP ⇧6). Aus beidem folgen Wiedervorlage, Betriebsanschreiben und Ampel. <strong>Der Termin der Wiedervorlage ist freiwillig:</strong> bei E-Mail und Post schlägt das Tool eine Frist vor (Einstellungen → Regeln → Fristen), bei „persönliche Vorlage im RP“ bleibt das Feld leer, bis der vereinbarte <em>Termin</em> eingetragen wird. Das Datum lässt sich jederzeit ändern oder mit ✕ entfernen – <em>leer = ohne Termin</em>: die Wiedervorlage bleibt offen, wird aber nicht überfällig und steht in Listen, Bogen und Schreiben als „ohne Termin“. Gespeichert wird weiterhin der bisherige Ergebniswert, Berichte und Bögen bleiben unverändert.</p>
            <p>6. <strong>✓ Fertig</strong> schreibt sofort auf das Netzlaufwerk, gibt den Azubi frei und führt <strong>zurück zur Übersicht</strong> – dort das nächste vorliegende Heft wählen (die Hefte liegen am Kontrolltag selten in Listenreihenfolge). Im ⋯-Menü der Leiste lässt sich das umstellen: zum nächsten offenen Azubi springen (frühere Vorgabe) oder in der Ansicht bleiben; dieselbe Einstellung gilt für das automatische Weitergehen nach „In Ordnung“. Blättern ohne Ergebnis: ‹ Zurück / Weiter › oder Strg+←/→.</p>
            <p><strong>Höhe der Ergebnisleiste:</strong> Das Bemerkungsfeld zeigt immer den ganzen Text, bis etwa sechs Zeilen. Braucht es mehr Platz, den <strong>Griff an der Oberkante der Leiste</strong> nach oben ziehen (oder den Griff mit Tab anwählen und ↑/↓ drücken) – die gewählte Höhe bleibt für Sie bei jedem Azubi erhalten. Doppelklick auf den Griff (oder Esc darauf) setzt zurück auf automatisch. Höchstens die halbe Fensterhöhe, damit das Raster sichtbar bleibt; bei kleinen Fenstern scrollt die Leiste ohnehin mit und hat keinen Griff.</p>
            <p style="margin-top:8px"><strong>Übersichtsliste:</strong></p>
            <p>Zeigt alle Auszubildenden eines Durchsichtstermins mit Ampelstatus (Kontrollstand), Fortschrittsbalken und der Spalte <strong>Zul.</strong> = Berichtsheft-Voraussetzung für die Zulassung erfüllt (§ 43 Abs. 1 Nr. 2 BBiG). Die Ergebnisse können als <strong>Snapshot archiviert</strong> werden (unveränderliche Momentaufnahme der Durchsicht).</p>
            <p style="margin-top:8px"><strong>Zulassung (§ 43 BBiG):</strong> Das Häkchen „Zul.“ wird im letzten Ausbildungsjahr (oder bei vorzeitiger Zulassung nach § 45 Abs. 1) automatisch vorgeschlagen, wenn das Berichtsheft in Ordnung ist, keine Woche einen zulassungsrelevanten Mangel trägt (A, B, C, E, F, G – Tagesberichte und Unterschriften), die Pflichtteile 1.1 und 1.5 vorhanden und geführt sind, keine Wiedervorlage offen ist und die Fehlzeiten unter der Schwelle liegen (Einstellungen → Regeln, Standard 10 % der zurückgelegten Ausbildungszeit). Fehlt etwas, zeigt ⚠︎ die Gründe. <strong>Trotzdem zulassen</strong> ist immer möglich (Einzelfallentscheidung, z. B. des Prüfungsausschusses nach § 46 Abs. 1 BBiG): Das Tool meldet die fehlenden Voraussetzungen und verlangt eine Begründung, die als Zeile <code>[Zulassung trotz Abweichung]</code> in die Bemerkung und in den Bogen geht; in der Übersicht erscheint <strong>✓!</strong>. „PA“ (dem Prüfungsausschuss vorgelegt) und „Zul.“ schließen sich nicht aus. Zwischenprüfungs-Teilnahme, Verzeichnis-Eintrag und Vertragsende relativ zum Prüfungstermin (§ 43 Abs. 1 Nr. 1 und 3) prüft die Prüfungsverwaltung – die Datenqualität warnt, wenn das Vertragsende mehr als zwei Monate nach dem Prüfungszeitraum des Jahrgangs liegt.</p>
            <p style="margin-top:8px"><strong>Nach Fachrichtung gruppieren:</strong></p>
            <p>Über den Button <em>Nach FR gruppieren</em> können die Azubis in der Übersicht nach Fachrichtung sortiert mit Gruppenüberschriften dargestellt werden.</p>
            <p style="margin-top:8px"><strong>Bulk-Aktionen:</strong></p>
            <p>Über Checkboxen können mehrere Azubis gleichzeitig ausgewählt und als <em>In Ordnung</em> markiert werden. Einzelne Azubis können per ✕-Button aus dem Termin entfernt werden.</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Berichtsheft digital vorgelegt oder nachgereicht</h4>
            <p>Berichtshefte müssen nicht auf Papier vorliegen. In der Übersicht der Durchsicht hat jede Zeile die Spalte <strong>Heft · Notiz</strong>: Auswahl <em>Papier</em> (Vorgabe), <em>digital</em> (am Termin auf einem eigenen Gerät gezeigt oder als PDF per E-Mail geschickt) oder <em>wird digital nachgereicht</em> – darunter ein kurzes Notizfeld, z. B. „schickt PDF bis Freitag“ oder „Heft im Betrieb vergessen“. Die Notiz ist intern: Sie steht nicht auf dem Durchsichtsbogen und geht nicht an den Betrieb. Enter springt wie bei der Klasse zur nächsten Zeile. Dieselben beiden Felder stehen in der Einzelansicht über den Pflichtteilen; für mehrere Azubis auf einmal: Häkchen setzen und in der Leiste unten „Heft …“ wählen. Gruppieren und Sortieren nach „Vorlage des Hefts“ zeigt, wer noch aussteht.</p>
            <p style="margin-top:6px"><strong>Wird digital nachgereicht:</strong> Die Zeile ist blau hinterlegt und zählt als offen („davon n werden digital nachgereicht“). Beim <em>Abschließen des Termins</em> legt der Assistent dazu je Azubi eine Wiedervorlage „Berichtsheft wird digital nachgereicht“ mit Frist an (Vorgabe 14 Tage, Einstellungen → Regeln → Fristen: <code>digital_nachreichen</code>). Die Bitte um die PDF geht über die E-Mails an Betriebe und Azubis hinaus (Vorlage „Berichtsheft digital nachreichen“, je Azubi ein eigener Entwurf) oder von der Termin-Seite → Nachbereitung → „Digital nachzureichen“. Kommt das Heft, öffnen Sie die Durchsicht des Azubis, sehen es durch und tragen das Ergebnis ein: Die Vorlage springt von selbst auf „digital“, die Wiedervorlage folgt dem Ergebnis (In Ordnung = erledigt).</p>
            <p style="margin-top:6px"><strong>Ankündigung:</strong> Die Terminankündigungen an Betriebe und Azubis enthalten einen Satz, dass elektronisch geführte Hefte digital vorgelegt werden können (Gerät am Termin oder vorab als PDF an die Antwortadresse). Text ändern oder abschalten: Einstellungen → Kontakt → Vorlagen → „Hinweis ‚Berichtsheft digital vorlegen‘“. Von Hand angepasste Ankündigungen bekommen den Satz über den Platzhalter <code>{digital_hinweis}</code>.</p>
            <p style="margin-top:6px"><strong>Ablage:</strong> Das Tool speichert keine Berichtshefte. Die PDF bleibt in Ihrem Postfach bzw. in der Ablage des Referats; im Tool stehen nur die Angabe „digital“, die Notiz und das Ergebnis der Durchsicht. Wer sein Heft einmal digital vorgelegt hat, steht bei der nächsten Durchsicht gleich auf „digital“.</p>
          </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Berichtsheft-PDF automatisch prüfen</h4>
            <p>Ein per E-Mail eingesandtes Berichtsheft (Export des <strong>AuGaLa-Berichtshefts</strong> als PDF) prüft das Tool selbst: die Datei einfach <strong>ins Fenster ziehen</strong> – an jeder Stelle des Tools – oder in der Einzelansicht der Durchsicht auf <em>▤ Berichtsheft-PDF prüfen …</em> klicken. Das Tool liest den Namen aus dem Heft und ordnet es dem Azubi zu. Ist dessen Durchsicht schon offen, folgt gleich die Vorschau; sonst fragt es nach dem Termin und bietet <em>Neuer Einzeltermin heute</em> an.</p>
            <p style="margin-top:6px"><strong>Was geprüft wird</strong> – je Kalenderwoche, Montag bis Freitag:</p>
            <ul style="margin:4px 0 0 18px;line-height:1.55">
              <li><strong>E</strong> – an einzelnen Tagen fehlt der Tagesbericht; <strong>F</strong> – in der Woche steht kein einziger Bericht oder die Woche fehlt im Heft</li>
              <li><strong>D</strong> – zu einem Arbeitstag im Betrieb fehlt das Wetter</li>
              <li><strong>C</strong> – „Berufsschule“ oder „ÜBA“ / „Lehrgang“ ohne Themen</li>
              <li><strong>G</strong> – Kalenderwoche oder Datum fehlen oder passen nicht zusammen</li>
              <li><strong>H</strong> – Tage mit dem Eintrag „Krank“ zählen als Fehltage</li>
            </ul>
            <p style="margin-top:6px">„Urlaub“, „Feiertag“, „Frei“ und Ähnliches gelten als Eintrag; an gesetzlichen Feiertagen (Baden-Württemberg) wird kein Bericht erwartet. Tage vor dem Ausbildungsbeginn und die <strong>laufende Woche</strong> werden nicht gewertet (Stichtag = Tag, an dem die PDF erzeugt wurde; änderbar). <strong>Unterschriften werden nicht geprüft</strong> – der Betrieb sendet die PDF und steht damit für die Richtigkeit ein. Ob ein Tagesbericht inhaltlich taugt, beurteilt die Auswertung nicht.</p>
            <p style="margin-top:6px"><strong>Vorschau:</strong> Vor dem Übernehmen zeigt eine Liste jede Woche mit Befund – die Tage als Kästchen (✓ Betrieb, S Schule, Ü überbetrieblich, U Urlaub/frei, K krank, F Feiertag, – kein Eintrag; mit der Maus darüber steht der Eintrag), daneben die Codes zum An- und Abwählen und die Fehltage. Zwei Schalter: <em>Wetter auch an Berufsschul- und Lehrgangstagen verlangen</em> und <em>unvollständiges Wetter als fehlend werten</em> (beide zunächst aus, die Wahl wird gemerkt). „Werten ab“ steht auf der ersten Woche im Heft; wer ab dem Ausbildungsbeginn werten will, stellt das Datum um – die Wochen davor zählen dann als fehlend.</p>
            <p style="margin-top:6px"><strong>Übernehmen</strong> trägt alles so ins KW-Raster ein wie die Eingabe von Hand: geprüfte Wochen werden grün, Codes und Fehltage stehen in den Zellen, die automatische Bemerkung folgt. Von Hand gesetzte Codes (A, B, I) bleiben stehen. Kommt später ein <strong>nachgebessertes Heft</strong>, einfach die neue PDF ablegen: was jetzt vorhanden ist, wird als behoben vermerkt. Das Heft steht danach auf „digital“, die Zählfelder „Pflanzen der Woche“ und „Erfahrungsberichte“ kommen auf Wunsch aus dem Inhaltsverzeichnis des Hefts. Das <strong>Ergebnis</strong> (In Ordnung / Mängel) wählen Sie wie gewohnt selbst – oder setzen in der Vorschau den Haken „Ergebnis ‚In Ordnung‘ gleich mit setzen“, wenn nichts zu beanstanden ist. Die ganze Übernahme lässt sich mit Strg+Z zurücknehmen.</p>
            <p style="margin-top:6px"><strong>Grenzen:</strong> Erkannt wird der Aufbau des AuGaLa-Vordrucks. Eingescannte oder fotografierte Hefte enthalten keinen lesbaren Text und lassen sich nur von Hand durchsehen; andere Programme brauchen eine eigene Anpassung (Beispieldatei an die Entwicklung). Die PDF wird nur gelesen, nicht gespeichert und nirgendwohin übertragen.</p>
          </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">KW-Raster & Bulk-Editing</h4>
            <p>Das KW-Raster bildet alle Kalenderwochen der Ausbildung ab. <strong>Jeder Block ist ein Lehrjahr. Das erste beginnt mit der Kalenderwoche des Ausbildungsbeginns aus den Stammdaten</strong> (Beginn 1.9. = KW 36; fällt der Beginn auf ein Wochenende, zählt die folgende Woche). Beginnt der Vertrag früher, etwa am 1.8., stehen diese Wochen (KW 31–35) als kurze Zeile <em>vor</em> dem ersten Schuljahr und zählen zum 1. Lehrjahr; beginnt er später, ist das 1. Lehrjahr entsprechend kürzer. <strong>Jedes weitere Lehrjahr beginnt mit dem Schuljahr in KW 36</strong>, das letzte endet mit der Woche des Ausbildungsendes laut Stammdaten bzw. Ausbildungsverlauf – so stimmt die Zahl der Wochen insgesamt. Kommt eine Kalenderwoche in einem Lehrjahr zweimal vor (KW 31–35 bei Beginn 1.8.), nennen Bemerkung und Anschreiben das Jahr dazu („KW 33/2025“). Unterbrechungen sind grau. Stimmt der Anfang des Rasters nicht, bitte den Ausbildungsbeginn in den Stammdaten prüfen.</p>
            <p><strong>Jahre mit 53 Kalenderwochen</strong> (2026, danach erst 2032): Die KW 53 – 28.12.2026 bis 03.01.2027 – hat ein eigenes Feld. Sie teilt sich den Platz mit der KW 52, beide Felder sind dort halb so breit; alle anderen Wochen bleiben in ihrer Spalte. In Jahren ohne KW 53 sieht das Raster aus wie immer. Kürzel, Fehltage, „geprüft bis“ und der Durchsichtsbogen behandeln die KW 53 wie jede andere Woche.</p>
            <p><strong>Grün = geprüft.</strong> Jede geprüfte Woche bleibt grün – auch nach dem Verlassen und Wiederöffnen der Durchsicht. Ein goldener Rahmen zeigt zusätzlich die Wochen, die in <em>dieser</em> Durchsicht geprüft wurden. Im Azubi-Kopf steht, wie weit das Heft lückenlos kontrolliert ist: „geprüft bis KW 12 (2. Lj.) · 3 Wochen bis zum Termin ungeprüft“ (orange) bzw. „✓ lückenlos geprüft bis …“ (grün). Gezählt werden die Wochen vom Ausbildungsbeginn bis zum Termin (bei künftigen Terminen bis heute); eine Woche mit Mangel oder Fehltagen gilt als kontrolliert. Vollständig geprüfte frühere Lehrjahre sind eingeklappt – ein Klick auf den Kopf zeigt sie wieder.</p>
            <p>Je Kalenderwoche können folgende Mängelcodes vergeben werden:</p>
            <div style="display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:12px;margin:8px 0">
              <strong>A</strong><span>Unterschrift des Auszubildenden fehlt</span>
              <strong>B</strong><span>Unterschrift des Ausbildenden/Ausbilders fehlt</span>
              <strong>C</strong><span>Berufsschulthemen oder Themen der überbetrieblichen Ausbildung (ÜBA) fehlen oder sind unvollständig</span>
              <strong>D</strong><span>Witterungsangaben fehlen oder sind unvollständig – für alle Auszubildenden Pflicht (Zulassungsmangel)</span>
              <strong>E</strong><span>Inhaltlich lückenhaft (Tätigkeitsbeschreibungen unzureichend)</span>
              <strong>F</strong><span>Ausbildungsnachweise fehlen vollständig</span>
              <strong>G</strong><span>Datum- oder KW-Angabe fehlt</span>
              <strong>H</strong><span>Fehltage (1–5 Tage pro KW: Krankheit, unentschuldigt – <em>ohne</em> Urlaub und Berufsschule; kein Mangel)</span>
              <strong>I</strong><span>Sonstiges (Bemerkung erforderlich) – <em>Hinweis</em>, keine Zulassungsvoraussetzung</span>
            </div>
            <p style="font-size:12px;color:var(--clr-text-light)">Zulassungsrelevant (rot) sind A, B, C, E, F, G – Mängel an Tagesberichten und Unterschriften nach § 43 Abs. 1 Nr. 2 BBiG, § 14 Abs. 2 BBiG und dem Merkblatt zum Gärtner-Berichtsheft. Hinweise (gelb) werden beanstandet und angeschrieben, sperren die Zulassung aber nicht.</p>
            <p style="margin-top:8px"><strong>Tastaturkürzel im KW-Raster:</strong></p>
            <div style="display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:12px;margin:8px 0">
              <code>A–G</code><span>Mängelcode direkt togglen (an/aus)</span>
              <code>H</code><span>Fehltage-Eingabe öffnen (Popover)</span>
              <code>1–5</code><span>Fehltage-Schnelleingabe (setzt H + Anzahl)</span>
              <code>0</code><span>Fehltage entfernen</span>
              <code>I</code><span>Sonstiges-Dialog mit Bemerkung + Textbausteinen</span>
              <code>O</code><span>Keine Beanstandungen (als geprüft markieren)</span>
              <code>Entf / Backspace</code><span>Alle Codes entfernen (→ behoben)</span>
              <code>Leertaste / Enter</code><span>Vollständiges Bearbeitungs-Modal öffnen</span>
              <code>Pfeiltasten</code><span>Zwischen KW-Zellen navigieren</span>
            </div>
            <p style="margin-top:8px"><strong>Mehrfachauswahl (Bulk-Editing):</strong></p>
            <p>• <strong>Shift+Klick</strong> – Alle KWs von der zuletzt fokussierten bis zur geklickten Zelle markieren (blauer Rahmen)</p>
            <p>• <strong>Shift+Pfeiltaste</strong> – Selektion Zelle für Zelle erweitern</p>
            <p>• <strong>Escape</strong> – Selektion aufheben</p>
            <p>• Nach Auswahl: Jede Taste (A–G, O, 1–5, 0, Entf) wirkt auf <strong>alle markierten KWs</strong> gleichzeitig</p>
            <p>• <strong>H</strong> bei Auswahl: die eingegebene Fehltagezahl gilt für alle markierten Wochen</p>
            <p>• <strong>I</strong> bei Auswahl: ein Sonstiges-Dialog für alle markierten Wochen – dieselbe Bemerkung in jeder Woche, in der Ergebnis-Bemerkung ein Eintrag mit dem Wochenbereich (z. B. „[AJ2/KW40–45] …“), ein Undo-Schritt</p>
            <p>• <strong>Leertaste/Enter</strong> bei Auswahl: das KW-Fenster gilt für alle markierten Wochen (vorbelegt ist nur, was allen gemeinsam ist); Speichern, „Keine Beanstandungen“ und Leeren wirken auf alle, ein Undo-Schritt</p>
            <p>• Ein Badge unten rechts zeigt die Anzahl der ausgewählten KWs</p>
            <p style="margin-top:8px">• <strong>Grau hinterlegte KWs</strong> = Zeitraum außerhalb des Ausbildungsverhältnisses oder Unterbrechungsphase</p>
            <p>• <strong>Fehltage</strong> (ohne Urlaub und Berufsschule) werden als Anteil der Arbeitstage der <strong>bisherigen</strong> Ausbildungszeit gezeigt (Warnung ab der Schwelle, Standard 10 %) – daneben der Anteil an der Gesamtdauer. Summen je Jahr, Gesamtzahl, Anteil und Warnung unter dem Raster laufen bei jeder Eingabe sofort mit. Ab der Schwelle: Verlängerung nach § 8 Abs. 2 BBiG ansprechen; über die Zulassung entscheidet dann der Einzelfall (§ 46 BBiG).</p>
          </div>

          <div class="help-abschnitt">
            <h4 class="help-untertitel">Feiertage (Baden-Württemberg)</h4>
            <p>Das Programm kennt die <strong>zwölf gesetzlichen Feiertage in Baden-Württemberg</strong> und rechnet die beweglichen (Karfreitag, Ostermontag, Christi Himmelfahrt, Pfingstmontag, Fronleichnam) für jedes Jahr selbst aus. Es ist nichts einzutragen und nichts jährlich zu pflegen.</p>
            <p>• <strong>Fehlzeiten-Quote:</strong> Die Arbeitstage sind Montag bis Freitag der Ausbildungswochen <em>ohne</em> die Feiertage, die auf einen dieser Tage fallen (vorher: Schätzung mit elf Feiertagen im Jahr). Die Zeile unter den Fehltagen nennt, wie viele Feiertage abgezogen sind.</p>
            <p>• <strong>KW-Raster:</strong> Wochen mit Feiertag tragen unten links einen kleinen blauen Punkt; der Tooltip nennt Tag und Namen und die Zahl der Arbeitstage („Fr 03.04. Karfreitag (4 Arbeitstage)“). Werden mehr Fehltage eingetragen, als die Woche Arbeitstage hat, erscheint ein Hinweis – eingetragen wird trotzdem, was Sie eingeben.</p>
            <p>• <strong>Berichtsheft-PDF:</strong> An einem Feiertag wird kein Tagesbericht erwartet, und „krank“ an einem Feiertag zählt nicht als Fehltag.</p>
            <p>• <strong>Termine:</strong> Der Jahreskalender zeigt Feiertage als rote, fette Zahl; der Termin-Dialog nennt einen Feiertag am gewählten Datum.</p>
            <p>• <strong>Zusätzliche arbeitsfreie Tage</strong> (Heiligabend, Silvester, ein Brückentag) lassen sich unter Einstellungen → Regeln → „Feiertage Baden-Württemberg“ eintragen: <code>24.12. Heiligabend</code> gilt jedes Jahr, <code>15.05.2026 Brückentag</code> nur in diesem Jahr. Sie gelten für alle Azubis und wirken wie ein Feiertag. Betriebsurlaub einzelner Betriebe gehört nicht hierher.</p>
            <p style="font-size:12px;color:var(--clr-text-light)">Die Schulferien (für den Jahreskalender der Termine) stehen getrennt unter Einstellungen → Regeln → „Schulferien Baden-Württemberg“; sie ändern die Zahl der Arbeitstage nicht.</p>
          </div>

          <div class="help-abschnitt">
            <h4 class="help-untertitel">⌨︎ Tastenkürzel (vollständig)</h4>
            <p><strong>Allgemein:</strong></p>
            <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 16px;font-size:12px;margin-bottom:10px">
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Strg+K</kbd><span>Globale Suche öffnen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">F11</kbd><span>Vollbild (Browserleisten weg) – auch über den ⛶-Knopf in der Kopfzeile; Esc oder erneut F11 beendet es</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Strg+Z</kbd><span>Rückgängig (Undo)</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Strg+Y</kbd><span>Wiederherstellen (Redo)</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Strg+S</kbd><span>Sofort speichern</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">F1 / ?</kbd><span>Tastenkürzel-Übersicht</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Escape</kbd><span>Dialog schließen / Selektion aufheben</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Alt+1–8</kbd><span>Schnellnavigation (Dashboard, Stammdaten, Import, Planung, Kontrolle, WV, Berichte, Einstellungen)</span>
            </div>
            <p><strong>In der Kontrolle:</strong></p>
            <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 16px;font-size:12px;margin-bottom:10px">
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Strg+→ / ←</kbd><span>Nächster / vorheriger Azubi</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">/</kbd><span>Azubi-Suche fokussieren</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">F5</kbd><span>Von Datenträger neu laden</span>
            </div>
            <p><strong>Im KW-Raster:</strong></p>
            <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 16px;font-size:12px">
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">A–G</kbd><span>Mängelcode togglen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">H</kbd><span>Fehltage-Popover öffnen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">1–5</kbd><span>Fehltage-Schnelleingabe</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">0</kbd><span>Fehltage entfernen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">I</kbd><span>Sonstiges-Dialog (Bemerkung)</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">O</kbd><span>Keine Beanstandungen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Entf / Backspace</kbd><span>Zelle leeren (→ behoben)</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Leertaste / Enter</kbd><span>Bearbeitungs-Modal öffnen</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Pfeiltasten</kbd><span>Zwischen Zellen navigieren</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Shift+Klick</kbd><span>Bereich auswählen (Bulk)</span>
              <kbd style="padding:2px 6px;background:var(--clr-sand);border-radius:3px;font-size:12px">Shift+Pfeiltaste</kbd><span>Selektion erweitern</span>
            </div>
          </div>

          <div class="help-abschnitt">
            <h4 class="help-untertitel">↩︎ Undo / Redo</h4>
            <p>Im KW-Raster können Änderungen rückgängig gemacht werden:</p>
            <p>• <strong>Strg+Z</strong> – Letzte Aktion rückgängig machen (Undo)</p>
            <p>• <strong>Strg+Y</strong> oder <strong>Strg+Shift+Z</strong> – Wiederherstellen (Redo)</p>
            <p>• Der Undo-Verlauf ist session-lokal und wird beim Verlassen der Kontrolle zurückgesetzt</p>
            <p>• Unterstützt: Code-Toggles, Fehltage-Änderungen, Zellen leeren</p>
          </div>

          </div>

          <div id="help_6" class="card" style="margin-bottom:12px">
            <div class="card-header" style="font-size:15px">Wiedervorlagen</div>
            <p>Wiedervorlagen dienen der Nachverfolgung offener Beanstandungen aus einer Berichtsheft-Durchsicht.</p>
            <p>• <strong>Automatische Anlage</strong> – Bei einem Durchsichtsergebnis mit Beanstandung (Ergebnis ≠ „In Ordnung") wird automatisch eine Wiedervorlage mit Fristdatum erzeugt</p>
            <p>• <strong>Manuelle Anlage</strong> – Zusätzliche Wiedervorlagen können je Auszubildendem manuell erstellt werden</p>
            <p>• <strong>Statusverlauf:</strong> Offen → Überfällig (nach Ablauf der Frist) → Erledigt</p>
            <p>• <strong>Anrede in Schreiben an Betriebe:</strong> Alle E-Mails und Briefe beginnen mit „Sehr geehrte Damen und Herren“. Die namentliche Anrede („sehr geehrte/r …“) ist ausgeschaltet, weil der Import als Ansprechpartner oft nur den Vornamen hinterlegt hat. Wer sie braucht, setzt in der E-Mail-Liste der Nachbereitung das Häkchen „Ansprechpartner namentlich ansprechen“ – es gilt dann für alle Schreiben dieser Person an Betriebe (auch zur Wiedervorlage, Nachholung, Sammel-Erinnerung und im Brief). Vorher die Ansprechpartner unter Stammdaten → Betriebe prüfen.</p>
            <p>• <strong>Liste der Wiedervorlagen – suchen, gruppieren, mehrere auf einmal:</strong> Über der Tabelle steht ein <strong>Suchfeld</strong> (Taste <kbd>/</kbd>): es filtert nach Azubi, Betrieb oder Klasse – mehrere Wörter in beliebiger Reihenfolge, Umlaute und Groß-/Kleinschreibung egal („weiss“ findet „Weiß“) – und markiert die Treffer. Esc leert; findet sich im gewählten Status nichts, führt „in allen suchen“ weiter. <strong>Gruppieren</strong> nach Betrieb, Azubi, Art, Status, Fälligkeit, Durchsicht (Termin), Klasse oder Jahrgang; <strong>Sortieren</strong> über die Auswahl oder per Klick auf den Spaltenkopf (noch ein Klick kehrt um). Beides merkt sich das Tool je Person. <strong>Mehrere bearbeiten:</strong> Häkchen je Zeile (Umschalt+Klick für einen Bereich), am Gruppenkopf für die ganze Gruppe oder im Tabellenkopf für alle angezeigten – unten erscheint die Leiste mit „Als erledigt markieren“, „Wieder öffnen“, „Frist ändern“ (neue Frist oder Frist entfernen; erledigte bleiben unverändert), „Erinnerung an Betriebe“ (je Betrieb eine E-Mail nur mit den angehakten), Excel und Löschen. Die Aktionen treffen nur angezeigte Zeilen: was Filter oder Suche ausblenden, verliert sein Häkchen.</p>
            <p>• <strong>Bögen und E-Mails direkt aus der Durchsicht:</strong> Sie müssen nicht über die Nachbereitung gehen. <em>Übersicht:</em> Azubis anhaken – in der Leiste unten erzeugt <strong>▤ Bögen (PDF)</strong> die Durchsichtsbögen nur der markierten Azubis, <strong>✉︎ E-Mail an Betriebe</strong> öffnet die Liste der E-Mails nur für sie: je Betrieb eine E-Mail mit Ergebnis und Bögen genau der markierten Azubis (die übrigen Azubis desselben Betriebs kommen nicht vor), als Outlook-Entwurf mit Anhang, als ZIP für alle oder zum Öffnen. <em>Einzelansicht:</em> ⋯ → „✉︎ E-Mail an den Betrieb (mit Bogen)“ für den geöffneten Azubi. Das geht auch, bevor der Termin abgeschlossen ist; Azubis ohne Ergebnis bleiben dann draußen. Der Termin gilt dadurch nicht als nachbereitet – das bleibt der ganzen Liste der Nachbereitung vorbehalten.</p>
            <p>• <strong>Erledigt – und der Betrieb bekommt den aktuellen Bogen:</strong> Der Durchsichtsbogen nennt nur noch eine <em>offene</em> Wiedervorlage. Ist sie erledigt, verschwindet „Wiedervorlage bis …“ vom Bogen; lautet das Ergebnis weiter auf Mängel, steht dort stattdessen grün „Erledigt am … – Nachweis erbracht“. Im Dialog „Wiedervorlage erledigen“ ist das Häkchen <em>Danach die E-Mail an den Betrieb vorbereiten</em> vorgewählt: Nach dem Erledigen öffnet sich die Bestätigung an den Betrieb – ohne Frist und ohne das Wort Wiedervorlage. <strong>⬇ Outlook-Entwurf mit Bogen</strong> speichert einen Entwurf mit dem aktuellen Durchsichtsbogen als Anhang (Datei doppelklicken, senden); „In Outlook öffnen“ bleibt als Weg ohne Anhang. Dasselbe Fenster erscheint, wenn Sie ein Heft <em>nachträglich</em> durchsehen (Termin schon abgeschlossen) und auf „In Ordnung“ stellen. Später erreichen Sie es an der erledigten Wiedervorlage über ⋯ → „✉︎ Bestätigung an den Betrieb“. Den Entwurf mit Bogen gibt es jetzt auch für Mängelmitteilung und Erinnerung. Text: Einstellungen → Kontakt → Vorlagen → „Wiedervorlage: Bestätigung nach dem Erledigen“.</p>
            <p>• <strong>Status ändern / versehentlich erledigt:</strong> Die Spalte „Status“ der Liste ist eine Auswahl. „Erledigt“ öffnet den Nachweis-Dialog; bei einer erledigten Wiedervorlage stellt „Wieder öffnen“ sie zurück (ebenso ⋯ → „↺ Wieder öffnen“, der Knopf im Details-Dialog oder für mehrere die Sammelleiste). Dabei lässt sich die Frist neu setzen – ist sie abgelaufen, steht die Wiedervorlage sonst sofort auf „Überfällig“ – und die beim Erledigen als behoben markierten Wochen werden auf Wunsch wieder als offener Mangel geführt. Erledigungsdatum und -bemerkung bleiben als Notiz im Verlauf. Eine eben geänderte Zeile bleibt in der Liste stehen („eben geändert“), bis Sie den Filter wechseln oder die Ansicht verlassen.</p>
            <p>• <strong>Bearbeitungsnotizen</strong> können je Wiedervorlage hinterlegt werden (z.B. Rückmeldungen des Betriebs)</p>
            <p>• <strong>Filteroptionen:</strong> Alle / Offen / Überfällig / Erledigt</p>
            <div class="help-abschnitt">
              <h4 class="help-untertitel">E-Mails an die Betriebe nach der Kontrolle</h4>
              <p>Über „Betriebe anschreiben“ (Termin-Menü oder Abschluss-Assistent) → „✉︎ Individuelle E-Mails“ öffnet sich <strong>eine Liste aller Betriebe des Termins</strong>: je Betrieb die passende Vorlage (Mängelmitteilung, Nachhol-Aufforderung bei Abwesenheit, Bestätigung ohne Beanstandung), die Azubis mit Ergebnis und darunter, <strong>was nachzuholen ist</strong> – dieselben Sätze wie in der Bemerkung und auf dem Bogen („Fehlende Tagesberichte nachholen (2 Wochen: AJ 2: KW 40, 41)“, „Individueller Ausbildungsplan (1.1) fehlt …“).</p>
              <p>• <strong>Optionen</strong> über der Liste, je Person gemerkt: <em>Ansprechpartner namentlich ansprechen</em> (Standard aus – „Sehr geehrte Damen und Herren“ reicht meist), <em>Signatur</em> (Standard: die angemeldete Person; jeder andere Prüfer wählbar; oder „keine“ – dann endet der Text vor der Grußformel und Outlook hängt beim Senden die eigene Signatur an) und <em>Durchsichtsbögen anhängen</em>. Die Vorschau in der Liste zeigt sofort den geänderten Text.</p>
              <p>• <strong>Signatur mit Verweisen, Logo und Linien:</strong> Im Signaturtext machen fünf Zeichen aus dem Text eine gestaltete Signatur: <code>[Text](https://…)</code> wird ein Verweis, <code>**Text**</code> fett, eine Zeile <code>---</code> eine Trennlinie, eine Zeile <code>[Logo]</code> das Landeslogo, <code>klein: Text</code> kleine Schrift (Datenschutzhinweis). E-Mail-Adressen, www-Adressen und die Nummer hinter „Telefon:“ werden von selbst zu Verweisen. Der Prüfer-Dialog zeigt darunter, wie die Signatur im Entwurf aussieht. Gestaltet erscheint sie in allen <strong>Outlook-Entwürfen</strong> (⬇ Entwurf, ZIP, Rundmail, Wiedervorlage, Brief-Editor) – das Logo steckt als Bild im Entwurf, es wird nichts aus dem Netz geladen. „In Outlook öffnen“ (E-Mail-Link) und „Text kopieren“ können nur Text übergeben; dort stehen die Wörter ohne Verweise.</p>
              <p>• <strong>E-Mail-Signatur:</strong> Unter Stammdaten → Prüfer → „Bearbeiten“ lässt sich je Person eine eigene E-Mail-Signatur hinterlegen (reiner Text, am besten mit Grußformel). Sie ersetzt in allen E-Mail-Entwürfen – an Betriebe, Azubis, Schulen und Ämter – den Schluss der Vorlage (Grußformel, Name, Adresse), sobald diese Person unterschreibt; die Auswahl <em>Signatur</em> kennzeichnet solche Personen mit „eigene Signatur“. Ohne hinterlegte Signatur bleibt der Schluss der Vorlage. Briefe tragen weiter Absender und Unterschrift des Briefbogens.</p>
              <p>• <strong>Art der E-Mails wählen:</strong> Nach der Durchsicht stehen über der Liste vier Häkchen – <em>Alle</em>, <em>Mängel</em>, <em>In Ordnung</em>, <em>Nachholung</em> –, jeweils mit der Zahl der Betriebe. Nur die angehakten Arten stehen in der Liste; die Outlook-Entwürfe (ZIP) nehmen ebenfalls nur sie (die LIESMICH-Datei im ZIP nennt die Auswahl). So lassen sich zum Beispiel zuerst die Mängelmitteilungen und die Nachhol-Aufforderungen versenden und die Bestätigungen „ohne Beanstandung“ später. Die Art folgt der Vorlage der E-Mail; ein Betrieb mit einem am Kontrolltag abwesenden Azubi zählt zusätzlich zur <em>Nachholung</em>, auch wenn seine E-Mail zugleich Ergebnisse anderer Azubis nennt. Eigene E-Mails der Azubis richten sich nach ihrem eigenen Ergebnis. Als „nachbereitet“ gilt der Termin erst, wenn die Schule, alle Betriebe und die anderen Ämter erledigt sind – nicht nur die Auswahl.</p>
              <p>• <strong>Nachholung für Abwesende – Datum, Form und Ort:</strong> Nach der Durchsicht steht unter den Optionen die Zeile <em>Nachholung</em>. Dort tragen Sie ein, was in den Nachhol-Aufforderungen stehen soll: das <strong>Datum</strong>, die <strong>Form</strong> der Nachreichung (per E-Mail als PDF, per Post, persönlich – mehrere sind möglich) und für die persönliche Vorlage auf Wunsch <strong>Ort und Uhrzeit</strong> (wer dort etwas einträgt, bekommt „persönlich“ mit angehakt). Ist nur „persönlich“ angehakt, gilt das Datum als Nachholtermin („Der Nachholtermin ist am Dienstag, 12.01.2027 …“), sonst als Frist („bis spätestens …“). Unter der Zeile steht der Satz so, wie er in der E-Mail erscheint. Haben Sie über „Nachholtermin anlegen“ schon einen Termin angelegt, sind Datum und Ort von dort übernommen; umgekehrt legt „als Nachholtermin anlegen“ den Termin aus dem eingetragenen Datum an. Die Angaben gelten je Termin für alle Kollegen – in der E-Mail an den Betrieb, in der eigenen E-Mail an den Azubi, im Brief und in der Liste „Was ist noch zu erledigen?“; die offenen Wiedervorlagen der Abwesenden bekommen dasselbe Datum. Wer die Vorlage „Nachhol-Aufforderung“ selbst angepasst hat, fügt dort den Platzhalter <code>{nachreich_satz}</code> ein (der bisherige Satz wurde automatisch ersetzt; <code>{frist}</code> nennt weiter nur das Datum).</p>
              <p>• <strong>Vorlage von Hand wählen:</strong> Normalerweise bestimmt das Ergebnis die Vorlage. Bei Bedarf legen Sie sie selbst fest – oben unter <em>Vorlage</em> für alle E-Mails des Termins, in der Zeile je Betrieb und bei jedem Azubi mit eigener E-Mail noch einmal einzeln (die Wahl in der Zeile hat Vorrang, „Standard“ stellt zurück). Zur Wahl stehen Terminankündigung, Mängelmitteilung bzw. Ergebnis mit Nacharbeit, Bestätigung „ohne Beanstandung“ und Nachhol-Aufforderung; die Texte selbst ändern Sie unter Einstellungen → Kontakt → Vorlagen. Vorschau, „Öffnen“ und die ZIP-Entwürfe nehmen sofort die gewählte Vorlage; war schon ein Entwurf erzeugt, meldet die Zeile „Vorlage seither geändert“. Die Wahl gilt, bis die Seite neu geladen wird.</p>
              <p>• <strong>⬇ Alle als Outlook-Entwürfe (ZIP)</strong> ist der Hauptweg, ohne Längengrenze. Ist ein Teil schon erledigt, nimmt der Knopf nur die noch offenen („Noch offene als Outlook-Entwürfe“); ⋯ daneben erzeugt alle noch einmal. Je Empfänger entsteht eine eigene .eml-Datei: der <strong>Betrieb</strong> bekommt Empfänger, Betreff, Text und – nach der Kontrolle – die Durchsichtsbögen seiner Azubis als PDF-Anhang; <strong>jeder Azubi mit hinterlegter E-Mail-Adresse</strong> bekommt einen eigenen Entwurf nur mit seinem Ergebnis, seiner Nacharbeit, seinem Bogen und dem Hinweis, dass der Betrieb ebenfalls informiert wurde. Niemand steht in Kopie – kein Azubi sieht die Ergebnisse der anderen. Die Zeile zeigt je Azubi „eigene E-Mail an …“ mit eigenem Entwurf, unter ⋯ Vorschau und E-Mail-Link; die Option <em>Eigene E-Mail je Azubi</em> schaltet das ab. Alles zusammen in einer ZIP-Datei (mit LIESMICH, Dateinamen „01_Betrieb_…“ und „01_Azubi_…“). ZIP entpacken, .eml doppelklicken: das klassische Outlook öffnet sie als neuen Entwurf mit „Senden“ (das neue Outlook zeigt solche Dateien nur zum Lesen – dann den E-Mail-Link unter ⋯ nutzen).</p>
              <p>• <strong>Lehrjahr in allen Schreiben an Betriebe:</strong> Weil viele Betriebe Azubis in mehreren Lehrjahren haben, steht bei jedem Azubi das Lehrjahr zum Termin – im Text „Name (2. Lehrjahr)“, in den Tabellen als eigene Spalte, im Betreff kurz „(2. Lj.)“ und auf der Checkliste. Die Rundmails im BCC (Betriebe und Azubis) nennen keine Namen, aber im Betreff und in einem Satz das Lehrjahr und die Klasse („Betroffen sind die Auszubildenden im 2. Lehrjahr (Klasse …).“). Angepasste Rundmail-Vorlagen ohne diesen Platzhalter bekommen Betreffzusatz und Satz automatisch; in eigenen Vorlagen stehen dafür <code>{lehrjahr}</code>, <code>{lehrjahr_satz}</code>, <code>{lehrjahr_betreff}</code> und <code>{lehrjahr_klammer}</code> bereit.</p>
              <p>• <strong>Azubis getrennt nach Klasse oder Fachrichtung:</strong> Über der Liste legen Sie unter <em>Azubis</em> fest, wie die Auszubildenden eines Betriebs in seiner E-Mail stehen: <em>alle zusammen (alphabetisch)</em> wie bisher, <em>getrennt nach Klasse</em> oder <em>getrennt nach Fachrichtung</em>. Getrennt bekommt jede Klasse bzw. Fachrichtung eine eigene Überschrift mit eigener Tabelle (Ergebnis und „Was ist noch zu erledigen?“), der Text und die Checkliste sind ebenso gegliedert, und die Durchsichtsbögen hängen in derselben Reihenfolge an. „Klasse“ ist die Klasse an der Berufsschule aus der Übersicht der Durchsicht; ist keine eingetragen, gilt die Klasse aus den Stammdaten. Betriebe, deren Azubis alle in derselben Klasse bzw. Fachrichtung sind, bekommen die E-Mail wie bisher ohne Zwischenüberschriften. Die Auswahl gilt für „⬇ Entwurf“, das ZIP, „Öffnen“ und „▤ Text“, wird je Person gemerkt und ist in der Vorschau der Zeile sofort zu sehen. Die eigene E-Mail je Azubi und die Briefe bleiben davon unberührt.</p>
              <p>• <strong>Aussehen der Entwürfe:</strong> Nach der Kontrolle steht in der E-Mail an den Betrieb eine Tabelle <em>Ergebnis je Auszubildender/Auszubildendem</em> (Ergebnis „In Ordnung“ / „Mängel“ / „Offen“, Nachweis bis, Fehltage, Bemerkung) und darunter <em>Was ist noch zu erledigen?</em> – je Azubi eine Zeile, die offenen Punkte untereinander in derselben Zelle, dazu Frist und eine leere Spalte „Erledigt am“. Betriebe mit vielen Azubis markieren die Tabelle in Outlook, kopieren sie und fügen sie in Excel ein: jede Zelle bleibt eine Zelle. Dazu hängt eine <strong>Checkliste zum Abhaken</strong> als PDF an (Option <em>Checkliste zum Abhaken (PDF)</em>): je Azubi die offenen Punkte mit Kästchen und Feld „erledigt am“, darunter die regelmäßigen Prüfpunkte je Azubi. Die Kästchen lassen sich am Bildschirm oder ausgedruckt ankreuzen; die Checkliste dient nur der Unterstützung und muss nicht zurückgesendet werden – das steht auch in der E-Mail und auf jeder Seite. Alle Durchsichtsbögen der bewerteten Azubis hängen an; der Dateiname sagt das Ergebnis („BH-Durchsicht_OK_…“ bzw. „BH-Durchsicht_Maengel_…“), die Anlagen stehen am Ende der E-Mail. <strong>⬇ Entwurf</strong> in der Zeile erzeugt denselben Entwurf nur für diesen Betrieb. Der Weg „Öffnen“ (E-Mail-Link) kann nur den Text übergeben – ohne Tabellen und ohne Bögen. Lässt sich ein Bogen nicht erzeugen, nennt eine Meldung die Azubis.</p>
              <p>• <strong>✎ Brief</strong> (je Betrieb ohne E-Mail) und <strong>✎ Briefe</strong> (Planung → Betriebe anschreiben) öffnen den <strong>Brief-Editor</strong>: der Brief steht als Vorschau im Briefbogen, ein Klick in ein Feld macht es änderbar – Anschrift, Infoblock (Zeilen hinzufügen oder entfernen), Betreff, Text, Übersicht je Azubi (Zellen, Zeilen), Grußformel, Name, Anlagen und Fußzeile. Mit ‹ › oder der Auswahl blättern Sie durch die Briefe; geänderte tragen ✎, „Zurücksetzen“ holt den automatischen Text. Ausgabe je Brief oder für alle: <strong>PDF</strong>, <strong>Word</strong> (.docx, je Brief ein Abschnitt mit eigener Seitenzählung) oder <strong>E-Mail-Entwurf</strong> (.eml mit Brieftext, dem Brief als PDF und/oder Word und auf Wunsch den Durchsichtsbögen als Anhang; mehrere als ZIP). Antworten der Betriebe und Azubis gehen an das Funktionspostfach <strong>Freisprechung.GB@rpf.bwl.de</strong> („Antwort an“ in jedem E-Mail-Entwurf, E-Mail im Briefkopf und in den Texten an Betriebe; änderbar unter Einstellungen → Kontakt → Briefbogen). Änderungen bleiben bis zum Neuladen der Seite erhalten. Die Briefe stehen im Briefbogen des Regierungspräsidiums: Logo, Rücksendeangabe, Anschrift im Fensterfeld, rechts Abteilung, Ansprechperson mit Telefon und E-Mail, Geschäftszeichen, Datum und Kontrolltermin; nach der Kontrolle eine Übersicht je Azubi (Ergebnis, Wiedervorlage, Fehltage), Platz für die Unterschrift, Anlagen (Durchsichtsbogen, Berichtsheft), Fußzeile mit Datenschutzhinweis und Dienstgebäude, Falzmarken. Texte des Briefbogens unter Einstellungen → Kontakt → „Briefbogen“, Telefon der Prüfer unter Stammdaten → Prüfer.</p>
              <p>• <strong>Je Betrieb</strong> stehen „⬇ Entwurf“ und „Vorschau“ in der Zeile. Alles andere liegt unter <strong>⋯</strong>: E-Mail-Link öffnen, Text kopieren, als Brief, „✓ Als erledigt vermerken“ (zum Beispiel nach einem Telefonat) oder „↺ Wieder als offen führen“. Der E-Mail-Link kennt keine Anhänge und fasst nur etwa 2000 Zeichen: passt der Text nicht, startet Outlook mit Empfänger und Betreff, der Text liegt in der Zwischenablage und wird mit <strong>Strg+V</strong> eingefügt.</p>
              <p>• <strong>Versandnachweis:</strong> Das erste Öffnen einer Mängelmitteilung oder Nachhol-Aufforderung (oder das Erzeugen des Entwurfs) wird an den Wiedervorlagen der genannten Azubis vermerkt (Datum, per E-Mail, Mahnstufe 1) – die Liste zeigt dann kein „ohne Versand“ mehr. Sind alle Betriebe mit E-Mail erledigt, gilt der Termin als nachbereitet.</p>
            </div>
          </div>

          <div id="help_7" class="card" style="margin-bottom:12px">
            <div class="card-header" style="font-size:15px">Berichte und Export</div>
            <p>Folgende Exportfunktionen stehen zur Verfügung:</p>
            <p>• <strong>Jahresbericht (PDF)</strong> – Zusammenfassende Statistik mit Mängelverteilung, Berufsschulübersicht, Fachrichtungsauswertung, Betriebsranking und detaillierter Aufschlüsselung nach Fachrichtung und zuständigem Amt</p>
            <p>• <strong>Durchsichtsbogen (PDF)</strong> – Einzeldokument je Auszubildendem mit allen Prüfergebnissen, KW-Mängeln und Pflichtbestandteilen</p>
            <p>• <strong>Serienbrief (Word)</strong> – Automatisierte Brieferzeugung über eigene .docx-Vorlage mit Platzhaltern (z.B. Aufforderungsschreiben an Ausbildungsbetriebe)</p>
            <p>• <strong>CSV-Export</strong> – Tabellarischer Export für die Weiterverarbeitung in Microsoft Excel</p>
            <p>• <strong>Snapshot-Archiv</strong> – Unveränderliche Momentaufnahme der Durchsichtsergebnisse eines Termins zur Dokumentation und Archivierung</p>
            <p>• <strong>Datenqualität IBYKUS</strong> – Prüft den Datenbestand auf Fehler (fehlende IBYKUS-ID, unplausible Daten, Ende vor Beginn), Lücken (Klasse/Jahrgang/Kontakt fehlt) und Duplikate. Ergebnis sortier- und filterbar nach Schweregrad/Kategorie; Zeilen-Klick öffnet den Datensatz. Excel-Export als Abarbeitungsliste – Korrekturen an IBYKUS-Stammdaten immer <strong>in IBYKUS</strong> vornehmen (Einbahn-Datenfluss).</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Jahresbericht (PDF)</h4>
            <p>Der Jahresbericht wird unter <em>Berichte → Jahresbericht generieren</em> erstellt und enthält:</p>
            <p><strong>Seite 1 – Zusammenfassung:</strong></p>
            <p>• Kennzahlen (Azubis, Kontrolliert, In Ordnung, Beanstandungen, Termine, Wiedervorlagen)</p>
            <p>• Häufigste Mängelcodes als Balkendiagramm</p>
            <p>• Ergebnisse pro Berufsschule (Tabelle)</p>
            <p>• Ergebnisse pro Fachrichtung (Tabelle)</p>
            <p>• Betriebe mit häufigsten Beanstandungen (Top 10)</p>
            <p><strong>Seite 2+ – Berufsschul-Detail:</strong></p>
            <p>• Pro Berufsschule: Zwei-Spalten-Aufschlüsselung</p>
            <p>&nbsp;&nbsp;Links: Fachrichtungen mit Anzahl und %-Anteil</p>
            <p>&nbsp;&nbsp;Rechts: Zuständige Ämter mit Anzahl und %-Anteil</p>
            <p>• Gesamtübersicht nach Amt (alle Schulen zusammengefasst)</p>
          </div>

          </div>

          <div id="help_8" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-blue)">
            <div class="card-header" style="font-size:15px">Filter und Suche</div>
            <p>Die Filter in der Topbar wirken auf <strong>alle Ansichten</strong> gleichzeitig (Dashboard, Stammdaten, Kontrolle etc.):</p>
            <p>• <strong>Jahrgang</strong> (Mehrfachauswahl) – Abschlussprüfungstermin (z.B. S2027, W2027)</p>
            <p>• <strong>Berufsgruppe</strong> (Mehrfachauswahl) – z.B. nur GaLaBau + Baumschule</p>
            <p>• <strong>§ Zuständiges Amt</strong> (Mehrfachauswahl) – z.B. nur 93 RP Freiburg</p>
            <p>• <strong>✎ Zwischenprüfung</strong> (Mehrfachauswahl) – Zwischenprüfungstermin (z.B. H2026, F2027)</p>
            <p>• <strong>▤ BAV-Status</strong> – Aktive BAV / Alle BAV / Beendete BAV</p>
            <p style="margin-top:6px">Ein aktiver Filter wird als <strong>Badge</strong> unter der Topbar angezeigt. Klick auf ✕ entfernt einzelne Filter, "Alle zurücksetzen" setzt alles zurück.</p>
            <p style="margin-top:8px;font-weight:600;color:var(--clr-forest-dark)">Bezeichnungen Prüfungstermine:</p>
            <div style="margin-top:4px;padding:10px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px">
              <p><strong>Abschlussprüfung (AP)</strong> – Termin des Abschlussjahrgangs:</p>
              <p style="margin-left:12px"><strong>S</strong> = <strong>S</strong>ommer (z.B. <strong>S2027</strong> = Sommerprüfung 2027, ca. Juni)</p>
              <p style="margin-left:12px"><strong>W</strong> = <strong>W</strong>inter (z.B. <strong>W2027</strong> = Winterprüfung 2027, ca. Januar)</p>
              <p style="margin-top:6px"><strong>Zwischenprüfung (ZP)</strong> – Termin der Zwischenprüfung:</p>
              <p style="margin-left:12px"><strong>H</strong> = <strong>H</strong>erbst (z.B. <strong>H2026</strong> = Herbstprüfung 2026, ca. September/Oktober)</p>
              <p style="margin-left:12px"><strong>F</strong> = <strong>F</strong>rühjahr (z.B. <strong>F2027</strong> = Frühjahrsprüfung 2027, ca. März/April)</p>
              <p style="margin-top:6px;color:var(--clr-text-light)">AP und ZP nutzen unterschiedliche Bezeichner (S/W vs. H/F), weil die Prüfungszeiträume verschieden sind. Die Werte stammen aus dem IBYKUS-Export.</p>
            </div>
            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">Erweiterte Filter (+ Filter):</p>
            <p>Über den <strong>+ Filter</strong>-Button können zusätzliche dynamische Filter hinzugefügt werden. Diese sind in 5 Kategorien organisiert:</p>
            <div style="margin-top:6px;padding:10px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px">
              <p><strong>Ausbildung</strong> – Verkürzer, Landesfachklasse, Geschlecht, Schulabschluss, Lehrjahr, Ausbildungsbeginn/-ende</p>
              <p><strong>Prüfungen</strong> – AP-Zulassung, AP bestanden, Prüfungserfolg, Zwischenprüfung</p>
              <p><strong>Standort</strong> – Berufsschule, Klasse, PLZ-Bereich, Betrieb Ort, Betrieb</p>
              <p><strong>Kontrolle</strong> – Offene Mängel, Offene Wiedervorlage, BAV-Status, Inaktive Azubi, Inaktiv-Grund</p>
              <p><strong>Datenqualität</strong> – Ohne Betrieb, Ohne Klasse, Ohne E-Mail</p>
            </div>
            <p style="margin-top:6px">Jeder Extra-Filter erscheint als <strong>Chip</strong> unter der Topbar und kann einzeln per ✕ entfernt werden. Mehrere Extra-Filter werden mit UND verknüpft.</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Globale Suche (Strg+K)</h4>
            <p>Die Suche durchsucht den <strong>gesamten Datenbestand in allen Feldern</strong> – Azubis (auch inaktive), Betriebe, Ausbilder, Schulen (inkl. Lehrer/Ansprechpartner) und Klassen: Namen, Adressen, Telefon, E-Mail, IBYKUS-ID, Betriebsnummer, Bemerkungen u.v.m.</p>
            <p>• <strong>Mehrere Begriffe kombinierbar</strong> (UND-Suche): „müller radolfzell" findet den Müller mit Betrieb/Schule in Radolfzell – jeder Begriff darf in einem anderen Feld treffen</p>
            <p>• <strong>Tippfehler-tolerant (fuzzy)</strong>: „maier" findet auch „Mayer", „muler" den „Müller"; Umlaute sind egal (mueller = müller = muller)</p>
            <p>• Treffer sind nach Relevanz sortiert (exakter Name vor Teilstring vor Tippfehler-Treffer); inaktive Azubis erscheinen markiert weiter hinten</p>
            <p>• Ein Klick auf einen Treffer springt zum jeweiligen Datensatz – ein <strong>Azubi</strong> öffnet direkt seine Azubi-Seite, unabhängig von den Filtern der Azubi-Liste (auch inaktive und beendete)</p>
            <p>• <strong>Tastatur:</strong> Strg+K = Suche öffnen, Escape = schließen, ↑↓ = navigieren, Enter = auswählen</p>
          </div>

          </div>

          <div id="help_9" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-amber)">
            <div class="card-header" style="font-size:15px">Zusammenarbeit und Sicherung</div>
            <p>Mehrere Ausbildungsberater (2–3) können <strong>gleichzeitig</strong> mit derselben Datenbank arbeiten (gemeinsames Netzlaufwerk).</p>
            <p><strong>Funktionsweise:</strong></p>
            <p>1. Alle Sachbearbeiter öffnen dieselbe HTML-Datei und wählen denselben Arbeitsordner</p>
            <p>2. Jeder Sachbearbeiter wählt seinen Namen in der Benutzerauswahl (Topbar, rechts oben)</p>
            <p>3. Jeder Rechner schreibt seine Änderungen NUR in sein eigenes Protokoll (<code>_bhk/oplog_*</code>) und liest alle 3 Sekunden die Protokolle der anderen – niemand überschreibt die Datenbankdatei im laufenden Betrieb</p>
            <p>4. Die Datenbankdatei ist der gemeinsame „Schnappschuss“ und wird nur gelegentlich (gesperrt) zusammengefasst. Änderungen der Kollegen erscheinen nach 3–13 Sekunden – das ist normal</p>
            <p>5. Ändern zwei Personen dieselbe Zeile, gewinnt die zeitlich spätere Änderung je Feld („Last Write Wins“) – auf allen Rechnern gleich</p>
            <p><strong>Voraussetzungen am Netzlaufwerk (wichtig!):</strong></p>
            <p>• Der Arbeitsordner liegt auf <strong>einem</strong> Dateiserver – keine DFS-Replikation, kein OneDrive-/SharePoint-Sync, keine Windows-<strong>Offlinedateien</strong> („Immer offline verfügbar“) für diese Freigabe. Sonst arbeiten die Rechner auf Kopien</p>
            <p>• Virenscanner: Ausnahme für den Unterordner <code>_bhk/</code> (der Browser schreibt dort kurzlebige <code>.crswap</code>-Dateien)</p>
            <p>• Rechneruhren per Domäne synchron; pro Datenbank nur <strong>ein</strong> Browser-Tab je Person</p>
            <p>• Bei „Verbindung getrennt“: Änderungen bleiben lokal gepuffert (bis 7 Tage), „Erneut verbinden“ holt den Ordnerzugriff zurück. Nach einem IBYKUS-Import das Fenster offen lassen, bis der Status wieder grün ist</p>
            <p><strong>Bearbeitungshinweis in der Kontrolle (kein hartes Sperren):</strong></p>
            <p>• Öffnen zwei Prüfer denselben Azubi, sieht der später Hinzugekommene ein ⊘ mit Hinweis; Vorrang hat, wer zuerst da war (bei gleichzeitigem Einstieg entscheidet der Name – beide Seiten entscheiden gleich)</p>
            <p>• Beim Öffnen eines Termins startet jeder Prüfer beim ersten offenen Azubi, an dem noch niemand arbeitet; „Nächster freier Azubi" springt weiter</p>
            <p>• „Sperre aufheben" erlaubt das Bearbeiten trotzdem und bleibt für diesen Azubi gemerkt – gleichzeitige Änderungen löst dann „die spätere gewinnt" je Feld auf</p>
            <p>• Der Hinweis verschwindet, sobald der Kollege weiterblättert oder „Speichern &amp; Freigeben" klickt; Positionen älter als 15 Minuten werden ignoriert, beim Schließen des Browsers wird die eigene Position gelöscht</p>
            <p><strong>Netzlaufwerk weggebrochen (VPN getrennt, Laufwerk P: nicht mehr da):</strong></p>
            <p>• Das Tool erkennt das nach dem zweiten Fehlversuch, pausiert Abgleich, Backups und Positionsdateien und prüft nur noch alle 30 Sekunden leicht, ob die Datenbankdatei wieder erreichbar ist. Änderungen bleiben lokal im Puffer (Zähler im roten Banner) und werden nach „Erneut verbinden" angehängt</p>
            <p>• Dauert die Trennung länger: „Offline weiterarbeiten" im Banner – danach „Wiederverbinden &amp; zusammenführen"</p>
            <p>• <strong>Safe-Browsing-Abbruch:</strong> Chrome/Edge prüfen jede geschriebene Datei online bei Google/Microsoft. Fehlt die Internet-Ausleitung (VPN ohne Internet), bricht der Browser den Schreibvorgang ab („Failed to perform Safe Browsing check"). Das Tool pausiert dann 30 Minuten die Backups und meldet es einmal. Abhilfe durch die IT: Richtlinie <code>SafeBrowsingProtectionLevel = 0</code> bzw. <code>SafeBrowsingEnabled = false</code> für diesen Browser oder eine Internet-Ausleitung im VPN</p>
            <p><strong>Große Bestände (mehrere tausend Azubis):</strong></p>
            <p>• Die Anwendung rechnet auch mit 5000 Azubis schnell; teuer sind allein Vorgänge mit der ganzen Datenbankdatei. Deshalb: <strong>eine</strong> komprimierte Sicherung je Datenbank und Intervall (Einstellung, Standard 60 Minuten) statt alle 5 Minuten je Rechner; Kompaktierung erst ab 10 % der Dateigröße an Änderungen, frühestens alle 30 Minuten und nie von selbst über eine sehr langsame, langsame oder getaktete Leitung; Sicherungen nie über eine getaktete oder sehr langsame Leitung; kein Nachladen des Schnappschusses, wenn der eigene Stand ihn schon enthält; lokaler Offline-Stand nur auf Wunsch; große Änderungsschübe der Kollegen in einer Transaktion</p>
            <p>• <strong>Dateiversionierung auf dem Server</strong> (Schattenkopien, Sicherungsagent): Jede geschriebene Sicherung und jeder Schnappschuss wird dort als eigene Version aufgehoben, und während der Versionsbildung stocken Schreibzugriffe kurz. Deshalb das Sicherungsintervall auf 120 bis 240 Minuten setzen und den Ordner <code>_bhk/</code> mit seinen <code>.crswap</code>-Tauschdateien vom Sicherungsagenten ausnehmen lassen</p>
            <p>• Bestand klein halten: Einstellungen → Datenbank-Tools → alte Jahrgänge löschen, Aufräumen, Neuaufbau</p>
            <p><strong>Fehlersuche je Zugangsweg (Büro, VPN, Mobilfunk):</strong></p>
            <p>• <strong>Verbindungstest</strong> unter Einstellungen → Verbindung: misst Auflisten, Lesen, eine Schreibprobe, den Uhrversatz zum Dateiserver und das Lebenszeichen und nennt Befunde in Klartext (z.B. „Schreiben blockiert durch Browser-Richtlinie“, „Uhrversatz 4 min“, „langsame Leitung“). Den Test auf jedem Zugangsweg ausführen und die Ergebnisse vergleichen</p>
            <p>• <strong>Ereignisspur:</strong> Jeder Zugriff aufs Netzlaufwerk (Anhängen, Abgleich, Kompaktierung, Sperre, Sicherung) wird mit Dauer, Ergebnis und Fehlerart festgehalten, ebenso jeder ausgesetzte Abgleich-Takt mit Grund (verdecktes Fenster, laufendes Anhängen) und jeder Wechsel der Fenstersichtbarkeit. Die Spur steckt im Zustandsbild („▤ Zustandsbild kopieren“ unter Einstellungen → Verbindung, oder <code>bhk.kopieren()</code> in der Konsole) – das ist der Weg, ein Problem an die Entwicklung zu geben</p>
            <p>• <strong>Browser-Konsole</strong> (Taste <strong>F12</strong>, Reiter „Konsole“): <code>bhk.hilfe()</code> zeigt die Diagnosebefehle – <code>bhk.status()</code> (Zustand als Tabelle), <code>bhk.spur()</code> (Ereignisspur), <code>bhk.dateien()</code> (Inhalt von <code>_bhk/</code> mit Alter), <code>bhk.test()</code> (Verbindungstest), <code>bhk.debug(true)</code> (jeden Vorgang sofort ausgeben), <code>bhk.kopieren()</code> (Zustandsbild in die Zwischenablage). Tipps: In den Konsolen-Einstellungen „Protokoll beibehalten“ einschalten, damit Meldungen ein Neuladen überleben; das Filterfeld mit <code>Spur</code> oder <code>SyncV3</code> füllen; Rechtsklick in die Konsole → „Speichern unter…“ sichert alles als Datei</p>
            <p><strong>Verlustschutz – wo eine Änderung wann liegt:</strong></p>
            <p>• Jede Eingabe steht sofort im <strong>Absturzpuffer</strong> dieses Rechners (Browser-Speicher, übersteht Tab-Absturz und Neustart, wird beim nächsten Start desselben Rechners eingespielt, 30 Tage lang) und wird gebündelt nach 1,5 s (langsame Leitung 10 s, getaktete Verbindung 60 s) an das <strong>Protokoll auf dem Netzlaufwerk</strong> angehängt – spätestens eine Sammelpause nach der ersten wartenden Änderung, auch wenn laufend weiter getippt wird. Beim Abschluss eines Berichtshefts („Freigeben“), beim Azubi-Wechsel, beim Terminwechsel und beim Verlassen der Kontrolle wird <strong>sofort</strong> angehängt</p>
            <p>• Die Schnellnavigation zeigt Azubis mit noch nicht angehängten Änderungen mit einer orangen Unterkante; neben „Freigeben“ steht „✓ auf dem Netzlaufwerk“ oder „⏳ wird geschrieben…“. Ein Klick auf den Speicherstatus in der Kopfzeile (oder auf diese Anzeige) öffnet die Liste der wartenden Änderungen mit „Jetzt schreiben“ und „Änderungen als Datei“ als Notausgang</p>
            <p>• Ein <strong>Wächter</strong> notiert, wenn die Oberfläche länger als 4 Sekunden stillstand, samt der letzten Bedienaktion – auch nach einem Abschuss des Tabs steht das im nächsten Zustandsbild. Steht das Tool, bitte nicht sofort den Tab schließen: Meist läuft es nach Sekunden weiter und schreibt dann alles</p>
            <p>• <strong>Ein Fenster, das vollständig hinter einem anderen liegt</strong> (z.B. maximiertes Outlook), gilt für Chrome als verdeckt: Der Abgleich setzt dann aus, bis es wieder sichtbar ist. Die Spur zeigt das als „Fenster verdeckt“</p>
            <p><strong>Positionsanzeige:</strong></p>
            <p>• In der Kontrollansicht wird angezeigt, welcher Sachbearbeiter aktuell welchen Auszubildenden bearbeitet</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">Datensicherung</h4>
            <p><strong>Automatisches Speichern:</strong> Jede Änderung wird nach 1,5 Sekunden automatisch in die Datenbankdatei geschrieben (verzögertes Speichern). Ein manuelles Speichern ist nicht erforderlich.</p>
            <p><strong>Automatische Backups:</strong> Sicherungskopien der Datenbank werden regelmäßig in <code>_bhk/backups/</code> erstellt. Ältere Sicherungen werden automatisch bereinigt.</p>
            <p><strong>Empfehlung:</strong> Der Arbeitsordner sollte auf einem regelmäßig gesicherten Netzlaufwerk liegen. Die SQLite-Datei im Unterordner <code>Datenbanken/</code> enthält den gesamten Datenbestand und kann zusätzlich manuell gesichert werden.</p>
          </div>

          </div>

          <div id="help_10" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-amber)">
            <div class="card-header" style="font-size:15px">Einstellungen und Wartung</div>
            <p>Unter <strong>Sidebar → Einstellungen</strong> können folgende Optionen konfiguriert werden:</p>
            <p>• <strong>Textbausteine</strong> – Vorgefertigte Bemerkungstexte für KW-Raster (I-Code) und Ergebnis-Kommentare</p>
            <p>• <strong>Word-Vorlage</strong> – DOCX-Vorlage für Serienbriefe an Betriebe/Schulen hochladen</p>
            <p>• <strong>RP-Adressen</strong> – Adresse für persönliche Vorlage und Post-Versand</p>
            <p>• <strong>E-Mail-Vorlage Freisprechung</strong> – Text für Freisprechungseinladungen</p>
            <p>• <strong>Vorlagen für E-Mails &amp; Briefe</strong> – Alle automatischen Schreiben (Terminanfrage/Ergebnis an die Schule, Betriebe einzeln oder als Sammel-Mail, Wiedervorlage/Mahnung, Nachholung, Übergabe an andere Ämter) lassen sich mit Platzhaltern anpassen; „Vorschau mit Beispieldaten" zeigt das Ergebnis</p>
            <p>• <strong>Briefbogen für PDF-Briefe an Betriebe</strong> – Antwortadresse für Betriebe und Azubis (Standard Freisprechung.GB@rpf.bwl.de), Abteilung, Rücksendeangabe, Geschäftszeichen, Fußzeile (Dienstgebäude, Paketadresse, E-Mail, Telefon, Homepage, Serviceportal), Datenschutzhinweis und Anlagen; vorbelegt mit den Angaben des RP Freiburg, Abteilung 3. Name, Telefon und E-Mail der Ansprechperson kommen aus Stammdaten → Prüfer</p>
            <p>• <strong>Ämter-E-Mails</strong> – Adressen der zuständigen Ausbildungsberater anderer Regierungspräsidien für das Übergabeschreiben</p>
            <p>• <strong>Papierkorb</strong> – Gelöschte Azubis und Termine 90 Tage lang samt Ergebnissen wiederherstellbar</p>
            <p>• <strong>Datenbank-Tools</strong> – Bestandsübersicht (Dateigröße, Zeilen je Tabelle, Jahrgänge), <em>Verdichten</em> (Wochendaten lange inaktiver Azubis entfernen, Ergebnisse und Statistik bleiben), <em>Jahrgänge mit Archiv löschen</em> (vorher SQLite + Excel nach <code>_bhk/archiv/</code>, gegengelesen, einzelne Azubis später zurückholbar), <em>Aufräumen</em> (verwaiste Zeilen, alte Logs, Blockpläne, Sync-Stempel) und <em>Datei neu aufbauen</em> (VACUUM – erst das macht die Datei kleiner). Jede Aktion: Vorschau mit Zahlen, automatisches Backup, neuer Snapshot für alle Nutzer. Läuft gerade eine Kompaktierung (z.B. nach dem Start), wartet das Werkzeug bis zu 3 Minuten, bevor es etwas ändert; kann der Snapshot danach nicht sofort geschrieben werden, bleibt der Stand im Speicher und wird automatisch nachgeholt (Fenster offen lassen); der Grund steht im Klartext in der Karte (auch „Safe Browsing“ als Schreibhindernis), „Sperre prüfen“ zeigt, wer die Kompaktierungs-Sperre hält, und gibt sie notfalls frei; eine eigene Sperre, deren Freigabe an einem Schreibfehler scheiterte, wird automatisch wieder übernommen und später freigegeben. Nicht im Offline-Modus, nicht bei Netzabriss und nicht in einer <strong>zweiten Registerkarte</strong> derselben Datenbank – die kann grundsätzlich keinen Snapshot schreiben (auch Import ist dort gesperrt)</p>
            <p>• <strong>Backups wiederherstellen</strong> – Gesamten Datenstand auf einen Sicherungszeitpunkt zurücksetzen (gilt für alle Nutzer, aktueller Stand wird vorher gesichert)</p>
            <p>• <strong>Import-Verlauf</strong> – Letzte IBYKUS-Imports mit Datum, Anzahl und Status</p>
            <p>• <strong>Betrieb-Duplikate</strong> – Doppelte Betriebe erkennen und zusammenführen</p>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">⚙︎ Wartung & Administration</h4>
            <p><strong>Architektur:</strong> Die gesamte Anwendung besteht aus einer einzigen HTML-Datei (~7 MB). Es wird kein Webserver und keine Installation benötigt. Sämtliche Abhängigkeiten – JavaScript-Bibliotheken (sql.js, Chart.js, jsPDF, PapaParse, SheetJS, PizZip, docxtemplater, FileSaver, pdf.js) und Schriftarten (BaWue Sans, BaWue Serif – Landes-CI) – sind direkt in die HTML-Datei eingebettet. Es werden keine externen Ressourcen nachgeladen.</p>
            <p style="margin-top:8px"><strong>Aktualisierung:</strong></p>
            <p>1. Neue Version der HTML-Datei in den Arbeitsordner kopieren (bestehende Datei überschreiben)</p>
            <p>2. Browser-Tab mit F5 neu laden – die aktualisierte Version ist sofort verfügbar</p>
            <p>3. Datenbank und benutzerspezifische Einstellungen bleiben erhalten (getrennte Speicherung in <code>Datenbanken/</code> und <code>_bhk/</code>)</p>
            <p style="margin-top:8px"><strong>Backups:</strong></p>
            <p>• Automatische Backups in <code>_bhk/backups/</code> (werden regelmäßig bereinigt)</p>
            <p>• Manuelle Sicherung: Die .sqlite-Datei aus <code>Datenbanken/</code> kopieren</p>
            <p>• Für Disaster Recovery: gesamten Arbeitsordner sichern</p>
            <p style="margin-top:8px"><strong>Netzlaufwerk-Betrieb:</strong></p>
            <p>• Arbeitsordner auf einem gemeinsamen Netzlaufwerk ablegen (z.B. <code>Z:\\Berichtsheftkontrolle\\</code>)</p>
            <p>• Jeder Sachbearbeiter öffnet dieselbe HTML-Datei im Browser und wählt denselben Arbeitsordner</p>
            <p>• <strong>Eine gemeinsame Datenbank je Ordner:</strong> In <code>_bhk/datenbank.json</code> steht, welche Datei unter <code>Datenbanken/</code> die gemeinsame ist. Jeder Rechner öffnet sie beim Start automatisch – auch wenn der Browser sich an eine andere erinnert. Liegen mehrere Dateien im Ordner und ist noch keine festgelegt, wählt der erste Rechner einmal; die Wahl gilt für alle. Wer eine andere Datei öffnet, wird gefragt und sieht in der Kopfzeile „⚠ nicht die gemeinsame Datenbank“ (Wechsel unter <em>Wartung → Verbindung</em>)</p>
            <p>• Der Synchronisationsmarker in <code>_bhk/sync_*</code> darf im laufenden Betrieb nicht gelöscht werden</p>
            <p>• Bei Synchronisationsproblemen: Alle Browser-Instanzen schließen, <code>_bhk/sync_*</code> löschen, Anwendung neu starten</p>
            <p>• <strong>Zwei Rechner zeigen für einen Azubi verschiedene Stände:</strong> erst auf dem Rechner, dem etwas fehlt, <em>Wartung → Verbindung → Vollabgleich</em>. Hilft das nicht, gilt dort ein eigener, neuerer Wert (Last-Write-Wins). Dann auf dem Rechner mit dem <em>richtigen</em> Stand in der Durchsicht ⋯ → <em>„Stand dieses Rechners für alle übernehmen“</em> (je Azubi oder über „Weitere Aktionen“ für den ganzen Termin) – Ergebnis, Wochen, Mängel und Wiedervorlagen gehen als neueste Änderung ins Protokoll, alle übernehmen sie. „Änderungen als Datei“ enthält nur noch nicht geschriebene Änderungen und ist nach erfolgreichem Speichern leer</p>
            <p style="margin-top:8px"><strong>Datenbank-Wartung:</strong></p>
            <p>• <em>Einstellungen → Betriebe zusammenführen</em>: Zusammenführung von Betriebsduplikaten (unterschiedliche Schreibweisen desselben Betriebs)</p>
            <p>• <em>IBYKUS Re-Import</em>: Bestehende Datensätze werden anhand der BAV-Identnummer aktualisiert, nicht dupliziert</p>
            <p>• Auszubildende mit BAV-Status „ENDE" (beendetes Ausbildungsverhältnis) verbleiben im Datenbestand, werden jedoch über den BAV-Status-Filter standardmäßig ausgeblendet</p>
          </div>

          </div>

          <div id="help_11" class="card" style="margin-bottom:12px;border-left:4px solid var(--clr-red)">
            <div class="card-header" style="font-size:15px">Datenschutz und FAQ</div>
            <p style="font-weight:600;color:var(--clr-forest-dark)">Datenschutzrechtliche Einordnung für Führungskräfte, Datenschutzbeauftragte und behördliche Prüfungen</p>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">⌖ Zweck und Rechtsgrundlage</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-green-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p>Die Berichtsheftkontrolle dient der Durchführung und Dokumentation der Berichtsheft-Durchsichten gemäß den Aufgaben der zuständigen Stelle nach dem <strong>Berufsbildungsgesetz (BBiG)</strong>.</p>
              <p style="margin-top:6px"><strong>Rechtsgrundlage der Datenverarbeitung:</strong></p>
              <p>• <strong>Art. 6 Abs. 1 lit. e DSGVO</strong> i.V.m. <strong>§ 3 LDSG BW</strong> – Die Verarbeitung ist zur Wahrnehmung einer Aufgabe erforderlich, die im öffentlichen Interesse liegt bzw. in Ausübung öffentlicher Gewalt erfolgt.</p>
              <p>• <strong>§ 43 Abs. 1 Nr. 2 BBiG</strong> – Die ordnungsgemäße Führung des Berichtshefts (Ausbildungsnachweis nach § 13 Satz 2 Nr. 7 BBiG) ist Zulassungsvoraussetzung zur Abschlussprüfung. Die zuständige Stelle ist verpflichtet, dies zu überwachen.</p>
              <p>• <strong>§ 14 Abs. 2 BBiG</strong> – Ausbildende haben Auszubildende zum Führen des Ausbildungsnachweises anzuhalten und diesen regelmäßig durchzusehen (Adressat der Mängelmitteilung ist deshalb der Betrieb).</p>
              <p>• <strong>§ 46 Abs. 1 BBiG</strong> – Über die Zulassung entscheidet die zuständige Stelle; hält sie die Voraussetzungen nicht für gegeben, entscheidet der Prüfungsausschuss („PA“ in der Übersicht).</p>
              <p>• <strong>§ 8 Abs. 2 BBiG</strong> – Verlängerung der Ausbildungszeit auf Antrag, wenn das Ausbildungsziel sonst nicht erreicht wird (Hinweis bei hohen Fehlzeiten).</p>
              <p>• <strong>§ 76 BBiG</strong> – Aufgaben der zuständigen Stelle, insbesondere die Überwachung der Berufsausbildung und die Förderung durch Beratung.</p>
              <p style="margin-top:6px">Die Anwendung verarbeitet ausschließlich Daten, die zur Erfüllung dieser gesetzlichen Aufgabe erforderlich sind. Eine Einwilligung der Betroffenen ist nicht erforderlich, da die Verarbeitung auf einer gesetzlichen Grundlage beruht.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">▤ Verarbeitete Datenkategorien</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p style="font-weight:700">Personenbezogene Daten der Auszubildenden:</p>
              <div style="display:grid;grid-template-columns:200px 1fr;gap:2px 12px;margin:4px 0 8px 0">
                <span><strong>Stammdaten</strong></span><span>Vor- und Nachname, Geschlecht</span>
                <span><strong>Kontaktdaten</strong></span><span>Telefonnummer, E-Mail-Adresse</span>
                <span><strong>Ausbildungsdaten</strong></span><span>Ausbildungsbetrieb, Fachrichtung, Berufsschulklasse, Ausbildungsbeginn/-ende, BAV-Status, BAV-Identnummer</span>
                <span><strong>Prüfungsdaten</strong></span><span>Abschlussprüfungstermin, Zwischenprüfungstermin, Prüfungsergebnis (bestanden/nicht bestanden/WDH), Zulassungsstatus</span>
                <span><strong>Schulische Vorbildung</strong></span><span>Schulabschluss vor Ausbildungsbeginn (codiert: 1–5)</span>
                <span><strong>Kontrolldaten</strong></span><span>Durchsichtsergebnisse, Mängelcodes (A–I) je Kalenderwoche, Fehltage, Bemerkungen, Prüfername und Zeitstempel</span>
                <span><strong>Verwaltungsdaten</strong></span><span>Zuständiges Amt, Wiedervorlagen (Frist, Art, Status)</span>
              </div>
              <p style="font-weight:700;margin-top:6px">Daten der Ausbildungsbetriebe:</p>
              <div style="display:grid;grid-template-columns:200px 1fr;gap:2px 12px;margin:4px 0 8px 0">
                <span><strong>Betriebsdaten</strong></span><span>Name, Firma, Zusatzbezeichnung, Betriebsnummer</span>
                <span><strong>Anschrift</strong></span><span>Straße, PLZ, Ort</span>
                <span><strong>Kontaktdaten</strong></span><span>Telefon, Fax, E-Mail, Ansprechpartner</span>
              </div>
              <p style="font-weight:700;margin-top:6px">Nicht verarbeitete Daten:</p>
              <p>Es werden <strong>keine</strong> Sozialversicherungsnummern, Bankverbindungen, Gesundheitsdaten, biometrischen Daten oder besondere Kategorien personenbezogener Daten i.S.d. Art. 9 DSGVO verarbeitet.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">↻ Datenherkunft und Datenfluss</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><strong>Datenquelle:</strong> Sämtliche personenbezogenen Stammdaten werden ausschließlich aus dem <strong>BAV-System IBYKUS</strong> importiert (CSV-Export). Es erfolgt keine eigenständige Datenerhebung bei den Betroffenen.</p>
              <p style="margin-top:6px"><strong>IBYKUS bleibt das führende System.</strong> Die Berichtsheftkontrolle ist ein nachgelagertes Arbeitsinstrument. Änderungen an Stammdaten erfolgen ausschließlich in IBYKUS. Beim Re-Import werden bestehende Datensätze anhand der BAV-Identnummer aktualisiert, nicht dupliziert.</p>
              <p style="margin-top:6px"><strong>In der Anwendung ergänzte Daten:</strong> Ausschließlich dienstliche Kontrolldaten (Durchsichtsergebnisse, Mängelcodes, Fehltage, Wiedervorlagen, Bemerkungen). Diese entstehen im Rahmen der hoheitlichen Aufgabenwahrnehmung und werden nicht an IBYKUS zurückübermittelt.</p>
              <p style="margin-top:6px"><strong>Datenausgabe:</strong> PDF-Durchsichtsbögen und Berichte werden lokal erzeugt und vom Sachbearbeiter in den Verwaltungsvorgang (E-Akte/Papierakte) überführt. Es erfolgt kein automatisierter Datenversand.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">▣ Technische Architektur und Datensicherheit</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><strong>Lokale Verarbeitung:</strong> Die gesamte Anwendung läuft als einzelne HTML-Datei (~7 MB) im Browser des Dienstrechners. Es existiert kein externer Server, kein Backend, keine Cloud-Komponente. Die Datenverarbeitung erfolgt vollständig im Arbeitsspeicher des Browsers (Chromium-basierte JavaScript-Engine).</p>
              <p style="margin-top:6px"><strong>Datenspeicherung:</strong> Die Datenbank (SQLite-Format, ca. 1–30 MB) liegt als einzelne Datei auf dem Netzlaufwerk des Regierungspräsidiums Freiburg. Der Speicherort unterliegt den bestehenden Zugriffs- und Berechtigungskonzepten der Windows-Domäne (Active Directory).</p>
              <p style="margin-top:6px"><strong>Datensicherung:</strong> Automatische Backups werden im Unterordner <code>_bhk/backups/</code> des Arbeitsordners erstellt. Die reguläre Netzlaufwerk-Sicherung durch die IT-Abteilung bleibt davon unberührt und ergänzt den lokalen Backup-Mechanismus.</p>
              <p style="margin-top:6px"><strong>Zugriffsschutz:</strong> Der Zugriff auf die Datenbankdatei wird durch die NTFS-Berechtigungen des Netzlaufwerks gesteuert. Innerhalb der Anwendung identifizieren sich die Sachbearbeiter über ein Prüfer-Dropdown (Hannes Pix, Christoph Zilz, Eva Dronia). Diese Kennung dient der Nachvollziehbarkeit (wer hat wann welche Kontrolle durchgeführt), nicht der Authentifizierung im IT-Sicherheitssinne.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">⇅ Netzwerkverkehr und externe Verbindungen</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-green-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><strong>Es findet keinerlei Netzwerkverkehr statt.</strong></p>
              <p style="margin-top:6px">Sämtliche Abhängigkeiten – JavaScript-Bibliotheken (sql.js, Chart.js, jsPDF, PapaParse, SheetJS, PizZip, docxtemplater, FileSaver, pdf.js) und Schriftarten (BaWue Sans, BaWue Serif – Landes-CI) – sind als Base64-codierte Daten direkt in die HTML-Datei eingebettet.</p>
              <p style="margin-top:6px">Die Anwendung lädt <strong>keine externen Ressourcen</strong>: kein Content Delivery Network (CDN), keine Web-Schriftarten (Google Fonts o.ä.), keine Analytics- oder Tracking-Dienste, keine Telemetrie. Eine Überprüfung mittels Browser-Entwicklertools (F12 → Netzwerk-Tab) bestätigt: null ausgehende HTTP-Anfragen.</p>
              <p style="margin-top:6px">Zu keinem Zeitpunkt werden personenbezogene Daten – weder Azubi-Stammdaten noch Kontrollergebnisse noch Metadaten – an Dritte, externe Server oder den Hersteller übermittelt.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">Aufbewahrung und Löschung</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p><strong>Aufbewahrungsdauer:</strong> Die Aufbewahrungsfristen richten sich nach den für die Berufsbildung geltenden Fristen der Aktenordnung des Regierungspräsidiums. Die Anwendung enthält keinen automatischen Löschmechanismus.</p>
              <p style="margin-top:6px"><strong>Löschung:</strong> Die vollständige Datenlöschung erfolgt durch Löschen der SQLite-Datenbankdatei auf dem Netzlaufwerk. Einzelne Auszubildende können über den BAV-Status „Ende" gefiltert und anschließend manuell gelöscht werden. Eine Archivierung abgeschlossener Jahrgänge ist durch Anlage einer separaten Datenbank möglich.</p>
              <p style="margin-top:6px"><strong>Backup-Bereinigung:</strong> Automatische Backups in <code>_bhk/backups/</code> werden regelmäßig bereinigt. Bei endgültiger Löschung sollten auch Backup-Dateien geprüft und ggf. entfernt werden.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">⊞ Keine Softwareinstallation – Einordnung als Arbeitsmittel</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-warm);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p>Die Anwendung erfordert <strong>keine Installation, keine Administratorrechte und keine Konfiguration durch die IT-Abteilung</strong>. Sie wird als einzelne HTML-Datei im Browser geöffnet – funktional vergleichbar mit einer Excel-Arbeitsmappe mit erweiterter Funktionalität.</p>
              <p style="margin-top:6px"><strong>Technische Einordnung:</strong> Es handelt sich nicht um eine Fachanwendung im Sinne der IT-Strategie, sondern um ein lokales Arbeitsinstrument der Sachbearbeitung. Die Datei nutzt ausschließlich Standardfunktionalitäten des Browsers (File System Access API, Web SQL via sql.js). Es werden keine Browser-Erweiterungen, Plugins oder Systemressourcen außerhalb der Browser-Sandbox beansprucht.</p>
              <p style="margin-top:6px"><strong>Kompatibilität:</strong> Lauffähig auf den vorhandenen Dienstrechnern (Windows 10/11, Zero-Trust-Umgebung) mit Google Chrome oder Microsoft Edge. Keine Abhängigkeit von bestimmten Betriebssystemversionen oder zusätzlicher Software.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">§ Datenschutz-Folgenabschätzung (DSFA)</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-blue-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <p>Eine Datenschutz-Folgenabschätzung nach Art. 35 DSGVO ist nach Einschätzung des Verantwortlichen <strong>nicht erforderlich</strong>, da:</p>
              <p style="margin-top:4px">• keine systematische und umfassende Bewertung persönlicher Aspekte natürlicher Personen stattfindet (kein Profiling, kein Scoring),</p>
              <p>• keine besonderen Kategorien personenbezogener Daten i.S.d. Art. 9 DSGVO verarbeitet werden,</p>
              <p>• keine umfangreiche Überwachung öffentlich zugänglicher Bereiche erfolgt,</p>
              <p>• der Kreis der Betroffenen auf Auszubildende im Zuständigkeitsbereich des RP Freiburg begrenzt ist (~600 Personen),</p>
              <p>• die verarbeiteten Datenkategorien und Speicherorte identisch mit den bisherigen Excel-basierten Verfahren sind,</p>
              <p>• keine Datenübermittlung an Dritte oder ins Ausland stattfindet.</p>
              <p style="margin-top:6px"><strong>Risikobewertung: niedrig.</strong> Die Anwendung ändert weder Art noch Umfang der Datenverarbeitung gegenüber dem bestehenden Verfahren. Sie strukturiert lediglich die bereits vorhandene dienstliche Datenverarbeitung in einem effizienteren Format.</p>
            </div>

            <p style="margin-top:12px;font-weight:600;color:var(--clr-forest-dark)">Verzeichnis der Verarbeitungstätigkeiten (Kurzfassung)</p>
            <div style="margin-top:6px;padding:12px;background:var(--clr-sand-light);border-radius:var(--radius);font-size:12px;line-height:1.8">
              <div style="display:grid;grid-template-columns:220px 1fr;gap:4px 12px">
                <span><strong>Bezeichnung:</strong></span><span>Berichtsheftkontrolle – Durchsichten Gärtner</span>
                <span><strong>Verantwortlicher:</strong></span><span>Regierungspräsidium Freiburg, Abt. 3, Ref. 31</span>
                <span><strong>Zweck:</strong></span><span>Planung, Durchführung und Dokumentation der Berichtsheft-Durchsichten gemäß § 76 BBiG</span>
                <span><strong>Rechtsgrundlage:</strong></span><span>Art. 6 Abs. 1 lit. e DSGVO i.V.m. § 3 LDSG BW, § 43, § 76 BBiG</span>
                <span><strong>Betroffene:</strong></span><span>Auszubildende in Gärtner-Berufen im RP-Bezirk Freiburg</span>
                <span><strong>Datenkategorien:</strong></span><span>Stammdaten, Kontaktdaten, Ausbildungs- und Prüfungsdaten, Kontrollergebnisse (s.o.)</span>
                <span><strong>Empfänger:</strong></span><span>Keine Übermittlung an Dritte. Interne Nutzung durch die Ausbildungsberater des Ref. 31</span>
                <span><strong>Drittlandtransfer:</strong></span><span>Keiner. Ausschließlich lokale Verarbeitung auf Dienstrechnern/Netzlaufwerk</span>
                <span><strong>Löschfristen:</strong></span><span>Nach Maßgabe der Aktenordnung des RP Freiburg; Erinnerung auf der Startseite (Einstellungen → Regeln → Löschfristen)</span>
                <span><strong>TOM:</strong></span><span>Zugriffskontrolle über NTFS-Berechtigungen, Browser-Sandbox, verschlüsseltes Netzlaufwerk (Behördennetz), keine externe Datenübermittlung</span>
              </div>
            </div>
          <div class="help-abschnitt">
            <h4 class="help-untertitel">❓ Häufig gestellte Fragen (FAQ)</h4>
            <p><strong>Die Diagramme im Dashboard werden unscharf dargestellt.</strong><br>
            Stellen Sie sicher, dass Sie die aktuelle Version der Anwendung verwenden. Die Anwendung erkennt hochauflösende Bildschirme (HiDPI/Retina) automatisch und passt die Rendering-Qualität der Diagramme entsprechend an.</p>
            <p style="margin-top:8px"><strong>Auszubildende sind nach dem Import nicht mehr sichtbar.</strong><br>
            Prüfen Sie den BAV-Status-Filter in der Topbar (▤-Schaltfläche). Ist der Filter auf „Aktive BAV" eingestellt, werden Auszubildende mit dem BAV-Status „ENDE" (beendetes Ausbildungsverhältnis) ausgeblendet. Setzen Sie den Filter auf „Alle BAV", um sämtliche Datensätze anzuzeigen.</p>
            <p style="margin-top:8px"><strong>Unten steht „Diese Programmdatei ist veraltet“ – was tun?</strong><br>
            Auf „Neu laden“ klicken; offene Eingaben werden vorher gesichert. Kommt der Hinweis danach wieder, ist eine alte Kopie geöffnet: das Programm aus dem gemeinsamen Arbeitsordner starten. Welche Stände im Einsatz sind, steht unter Wartung → Verbindung.</p>
            <p style="margin-top:8px"><strong>Muss jemand, der die Abschlussprüfung wiederholt, sein Berichtsheft noch vorlegen?</strong><br>
            Nein. Wer schon zugelassen war, fällt automatisch aus geplanten Terminen, Kampagnen, Ankündigungen und Sammel-Erinnerungen heraus. Wer einem geplanten Termin <em>einzeln</em> zugeordnet ist oder noch eine offene Wiedervorlage hat, bleibt zunächst stehen und trägt die Marke „Wiederholer“ (Termine-Liste, Durchsicht, Wiedervorlagen); die Startseite nennt die Zahl, ein Klick nimmt alle auf einmal heraus und vermerkt die Wiedervorlagen als erledigt. Das Beratungsgespräch (§ 76) bleibt offen. Das Tool erkennt das am Prüfungserfolg „nicht bestanden“ aus IBYKUS oder an einer früheren Zulassung im Tool. Läuft ein Vertrag nur länger als üblich, fragt es nach (Startseite „vermutlich Wiederholer“ oder Stammdaten → Azubis → Liste → „Wiederholer prüfen“), weil auch eine nicht erfasste Teilzeit oder eine Verlängerung ohne frühere Zulassung dahinterstecken kann. Von Hand festlegen: Azubi-Seite → „Berichtsheft“.</p>
            <p style="margin-top:8px"><strong>Ein Azubi hat sein Berichtsheft nicht dabei und will es als PDF schicken – wie halte ich das fest?</strong><br>
            In der Übersicht der Durchsicht in der Spalte „Heft · Notiz“ „wird digital nachgereicht“ wählen und bei Bedarf eine Notiz eintragen. Beim Abschließen des Termins entsteht daraus eine Wiedervorlage mit Frist; kommt die PDF, die Durchsicht des Azubis öffnen und das Ergebnis eintragen. Einzelheiten: Hilfe → Durchsicht → „Berichtsheft digital vorgelegt oder nachgereicht“.</p>
            <p style="margin-top:8px"><strong>Ein Betrieb hat mehrere E-Mail-Adressen (Büro und Ausbilder) – wie bekommen alle die Schreiben?</strong><br>
            Stammdaten → Betriebe → Bearbeiten → Reiter „Ansprechpartner“: je Adresse eine Zeile anlegen und „erhält E-Mails“ anhaken. Danach stehen alle angehakten Adressen zusammen mit der Adresse des Betriebs im Feld „An“ jeder E-Mail an diesen Betrieb. Einzelheiten: Hilfe → Stammdaten → „Ansprechpartner je Betrieb“.</p>
            <p style="margin-top:8px"><strong>Zählen Feiertage bei den Fehlzeiten als Arbeitstage?</strong><br>
            Nein. Die gesetzlichen Feiertage in Baden-Württemberg, die auf Montag bis Freitag fallen, sind abgezogen; weitere arbeitsfreie Tage (Heiligabend, Silvester) lassen sich unter Einstellungen → Regeln eintragen. Einzelheiten: Hilfe → Kontrolltag → „Feiertage (Baden-Württemberg)“.</p>
            <p style="margin-top:8px"><strong>Ein Betrieb schickt das Berichtsheft als PDF – muss ich es Seite für Seite durchsehen?</strong><br>
            Nein, wenn es der Export des AuGaLa-Berichtshefts ist: die PDF ins Fenster ziehen. Das Tool ordnet sie dem Azubi zu, prüft je Woche Tagesberichte, Wetter, Berufsschul-/ÜBA-Themen und Krankheitstage und zeigt eine Vorschau; „Übernehmen“ trägt das Ergebnis ins KW-Raster ein. Einzelheiten: Hilfe → Durchsicht → „Berichtsheft-PDF automatisch prüfen“.</p>
            <p style="margin-top:8px"><strong>Ein Azubi wird beim Hinzufügen zu einem Termin nicht gefunden.</strong><br>
            Die Namenssuche (Termin-Dialog „Einzelne Azubis hinzufügen“, Durchsicht „+ Azubi hinzufügen“, Azubi-Liste) ist tolerant gegen Groß- und Kleinschreibung, Umlaute und ß: „weiss“ findet „Weiß“, „aermel“ und „ärmel“ finden „Ärmel“. Mehrere Wörter grenzen ein („weiß jonas“); der Nachname zählt zuerst. Steht dort „Keine Treffer“, nennt der Hinweis den Grund: der Azubi ist schon im Termin bzw. schon ausgewählt, oder er ist <em>inaktiv</em> (dann in den Stammdaten wieder aktiv setzen). Schneller geht es von der Azubi-Seite aus: Menü „Termin“ → „Einem Termin zuweisen“.</p>
            <p style="margin-top:8px"><strong>Die Suche (Strg+K) findet eine Azubi, die Azubi-Liste zeigt sie nicht.</strong><br>
            Die Suche durchsucht immer den ganzen Bestand, die Azubi-Liste in den Stammdaten dagegen nur, was die Filter durchlassen: standardmäßig nur aktive Azubis, nur „Aktive BAV“ (ohne beendete Verträge) und nur die gewählten Jahrgänge, Berufe und Ämter. Eine inaktive oder beendete Azubi (z. B. vor einer Externenprüfung) ist deshalb in der Suche da, in der Liste aber unsichtbar – die Daten sind nicht weg. Ein Klick auf den Suchtreffer öffnet ihre Azubi-Seite direkt. In der Liste zeigt eine Zeile über der Tabelle, wie viele Treffer zum Suchbegriff ausgeblendet sind, mit „Alle Treffer anzeigen“ setzen Sie die Filter für diese Suche aus. Der Zusatzfilter „Inaktive Azubi: Aktive + Inaktive“ hebt auch die Vorgabe „Aktive BAV“ auf.</p>
            <p style="margin-top:8px"><strong>Können mehrere Sachbearbeiter gleichzeitig mit der Anwendung arbeiten?</strong><br>
            Ja. Der Arbeitsordner wird auf einem gemeinsamen Netzlaufwerk abgelegt. Alle Sachbearbeiter öffnen dieselbe HTML-Datei im Browser und wählen denselben Arbeitsordner. Jeder Rechner schreibt in sein eigenes Protokoll und liest die der anderen alle 3 Sekunden; Änderungen der Kollegen erscheinen nach wenigen Sekunden. Ändern zwei Personen dasselbe Feld, gilt die spätere Änderung. In der Kontrolle sehen Sie, welchen Azubi ein Kollege gerade bearbeitet, und starten automatisch bei einem freien.</p>
            <p style="margin-top:8px"><strong>Welche Browser werden unterstützt?</strong><br>
            Ausschließlich <strong>Google Chrome</strong> und <strong>Microsoft Edge</strong> (Chromium-basiert). Mozilla Firefox und Apple Safari werden nicht unterstützt, da diese Browser die erforderliche File System Access API nicht implementieren.</p>
            <p style="margin-top:8px"><strong>Wie viele Datensätze kann die Datenbank verarbeiten?</strong><br>
            Die Anwendung wurde für den Einsatz mit bis zu 20.000 Auszubildenden getestet (~30 MB Datenbankgröße). Die zugrundeliegende Datenbank-Engine (SQLite via sql.js) unterstützt Datenbankdateien bis 2 GB.</p>
            <p style="margin-top:8px"><strong>Was geschieht bei einem unerwarteten Schließen des Browsers?</strong><br>
            Die automatische Speicherung schreibt Änderungen nach 1,5 Sekunden in die Datenbankdatei. Im ungünstigsten Fall gehen lediglich die Eingaben der letzten Sekunden verloren. Zusätzlich werden regelmäßig automatische Sicherungskopien in <code>_bhk/backups/</code> erstellt.</p>
            <p style="margin-top:8px"><strong>Eine Durchsicht oder ein archivierter Bogen soll beim Azubi verschwinden – wie?</strong><br>
            Auf der Azubi-Seite unter <em>Kontrollen</em> steht je Durchsicht ein ⋯-Menü mit „Durchsicht löschen“: Das entfernt Ergebnis, Wiedervorlagen, Mängel und die archivierten Bögen dieser Durchsicht. Die Spalte <em>Archiv</em> zeigt, wie viele Bögen beim Abschluss des Termins archiviert wurden; ein Klick öffnet sie, dort lässt sich jeder Bogen einzeln ansehen, als PDF ausgeben oder löschen. Zwei Dinge sind kein Fehler: (1) Gehört der Azubi über seine <strong>Klasse</strong> zum Termin, legt das Öffnen des Termins wieder einen leeren Bogen an („offen“ bzw. „abwesend“) – ohne Ergebnis, ohne Archiv. Soll der Azubi an diesem Termin gar nicht erscheinen, nehmen Sie die Klasse aus dem Termin oder löschen den Termin. (2) „Termin wieder öffnen“ löscht die archivierten Bögen nicht; dafür gibt es den Weg über die Azubi-Seite. Bögen, deren Termin oder Ergebnis inzwischen gelöscht wurde, meldet die Azubi-Seite als „ohne zugehörige Durchsicht“; Wartung → Datenbank-Tools → Aufräumen entfernt solche verwaisten Zeilen auch gesammelt.</p>
            <p style="margin-top:8px"><strong>Können abgeschlossene Jahrgänge archiviert werden?</strong><br>
            Ja. Erstellen Sie über den Startbildschirm eine neue Datenbank und importieren Sie ausschließlich die aktuellen Jahrgänge. Die bisherige Datenbank verbleibt im Ordner <code>Datenbanken/</code> und kann jederzeit erneut geöffnet werden.</p>
          </div>
          </div>


      </div>
      </div>
    </div>`;
    // Scroll-spy: highlight active link in nav
    setTimeout(() => {
      const mc = document.getElementById('mainContent');
      const sections = mc.querySelectorAll('[id^="help_"]');
      const links = mc.querySelectorAll('.help-nav-link');
      if (!sections.length || !links.length) return;
      const observer = new IntersectionObserver((entries) => {
        entries.forEach(e => {
          if (e.isIntersecting) {
            const id = e.target.id.replace('help_','');
            if (id === 'warning') return; // Warnbox hat keinen Nav-Eintrag — Highlight nicht löschen
            links.forEach(l => {
              const isActive = l.dataset.section === id;
              l.style.background = isActive ? 'var(--clr-green-light)' : '';
              l.style.borderLeftColor = isActive ? 'var(--clr-forest)' : 'transparent';
              l.style.fontWeight = isActive ? '700' : '';
            });
          }
        });
      }, { root: mc, rootMargin: '-5% 0px -85% 0px', threshold: 0 });
      sections.forEach(s => { if (s.id !== 'help_warning') observer.observe(s); });
    }, 200);
  },

  exportWarnungPDF() {
    if (!window.jspdf) return App.toast('jsPDF-Bibliothek nicht geladen', 'error');
    try {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pw = 170, lm = 20;
      let y = 30;

      // Roter Banner ganz oben
      doc.setFillColor(220, 53, 69); doc.rect(0, 0, 210, 22, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(255, 255, 255);
      doc.text('WICHTIGE HINWEISE', lm, 14);
      doc.setFontSize(11); doc.setFont('helvetica', 'normal');
      doc.text('Berichtsheftkontrolle - Fuer alle neuen Mitarbeiter', lm, 19);
      y = 35;

      // Untertitel
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(120, 30, 30);
      doc.text('Fuer alle Mitarbeiter im Ausbildungsberatungsdienst', lm, y); y += 10;

      // Datenfluss
      doc.setFillColor(255, 243, 205); doc.rect(lm - 4, y - 5, pw + 8, 26, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(120, 30, 30);
      doc.text('Datenfluss: EINBAHNSTRASSE!', lm, y + 2); y += 8;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(50, 50, 50);
      const dfLines = doc.splitTextToSize('IBYKUS  ->  CSV-Export  ->  Import in dieses Tool. KEINE Rueck-Synchronisation zum IBYKUS-System! Datenaenderungen muessen nachgetragen werden.', pw);
      doc.text(dfLines, lm, y + 2); y += dfLines.length * 5 + 12;

      // Gefahrenquellen
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(120, 30, 30);
      doc.text('Gefahrenquellen', lm, y); y += 8;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(50, 50, 50);
      const gefahren = [
        ['Vor jeder neuen Kontrolle:', 'Frischen IBYKUS-Export importieren! Stellt sicher, dass Stammdaten (Status, Betrieb, etc.) aktuell sind.'],
        ['Aenderungen im Tool:', 'Inaktiv-Setzung, Betriebswechsel, AP-Zulassung etc. werden NICHT automatisch in IBYKUS uebertragen. Solche Aenderungen werden ueber das Aenderungs-Logbuch (Einstellungen) an die Assistenz weitergegeben, die sie in IBYKUS nachtraegt.'],
        ['SQLite-Datei:', 'Niemals manuell bearbeiten oder kopieren, waehrend die App geoeffnet ist!'],
        ['Backups:', 'Werden automatisch unter _bhk/backups/ erstellt - regelmaessig pruefen.'],
        ['Multi-User:', 'Maximal 2-3 Personen gleichzeitig. Vor dem Bearbeiten den eigenen Pruefernamen auswaehlen!'],
      ];
      gefahren.forEach(([title, text]) => {
        if (y > 240) { doc.addPage(); y = 30; }
        doc.setFont('helvetica', 'bold'); doc.setTextColor(120, 30, 30); doc.setFontSize(11);
        doc.text('• ' + title, lm, y); y += 6;
        doc.setFont('helvetica', 'normal'); doc.setTextColor(50, 50, 50); doc.setFontSize(11);
        const lines = doc.splitTextToSize(text, pw - 6);
        doc.text(lines, lm + 6, y); y += lines.length * 5 + 4;
      });

      y += 4;
      if (y > 240) { doc.addPage(); y = 30; }

      // Merke-Kasten
      doc.setFillColor(232, 245, 233); doc.rect(lm - 4, y - 4, pw + 8, 24, 'F');
      doc.setDrawColor(45, 80, 22); doc.setLineWidth(0.6); doc.rect(lm - 4, y - 4, pw + 8, 24);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(45, 80, 22);
      doc.text('MERKE:', lm, y + 2);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(40, 40, 40);
      const merke = doc.splitTextToSize('Dieses Tool ersetzt IBYKUS nicht - es ist ein Arbeitsinstrument fuer die Berichtsheft-Durchsicht. IBYKUS bleibt das fuehrende System fuer alle Stammdaten.', pw - 18);
      doc.text(merke, lm + 18, y + 2); y += merke.length * 5 + 16;

      // Fußzeile
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
      doc.text(`Berichtsheftkontrolle v${App.VERSION} - Regierungspraesidium Freiburg, Abt. 3, Ref. 31`, lm, 285);
      doc.text('Stand: 27.04.2026', lm, 290);

      doc.save(`Wichtige_Hinweise_Berichtsheftkontrolle_${todayStr()}.pdf`);
      App.toast('Hinweise als PDF erstellt', 'success');
    } catch(e) { App.toast('PDF-Fehler: ' + e.message, 'error'); console.error('PDF:', e); }
  },

  exportHilfePDF() {
    const content = document.querySelector('#mainContent .fade-in');
    if (!content) return App.toast('Hilfe-Seite nicht gefunden', 'error');
    // help_warning ausschließen — wird als eigene rote Warnseite gerendert, nicht als Kapitel
    const cards = [...content.querySelectorAll('.card[id^="help_"]')].filter(c => c.style.display !== 'none' && c.id !== 'help_warning');
    if (!cards.length) return App.toast('Keine Hilfe-Sektionen gefunden', 'error');

    if (!window.jspdf) return App.toast('jsPDF-Bibliothek nicht geladen', 'error');
    App.showLoading('Erstelle PDF…');
    try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pw = 170, lm = 20, rm = 190, tm = 25;
    let y = tm;
    const green = [45, 80, 22];
    const gray = [120, 120, 120];

    const addPage = () => { doc.addPage(); y = tm; };
    const checkSpace = (need) => { if (y + need > 272) addPage(); };
    // Emojis, Variation-Selectors (U+FE0F!) und nicht-druckbare Zeichen entfernen
    const clean = (s) => (s||'').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}←-⇿\u{2200}-\u{23FF}\u{25A0}-\u{25FF}\u{2B00}-\u{2BFF}\u{1F100}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{20E3}]/gu, '').replace(/[​-‏﻿]/g, '').replace(/\s+/g, ' ').trim();
    const splitText = (text, maxW) => doc.splitTextToSize(clean(text), maxW || pw);

    // Titel-Seite
    doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(...green);
    doc.text('Hilfe – Berichtsheftkontrolle', lm, 50);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...gray);
    doc.text(`Version ${App.VERSION} · Stand: ${formatDate(todayStr())}`, lm, 60);
    doc.text('Regierungspräsidium Freiburg, Abt. 3, Ref. 31', lm, 67);
    doc.text('Ausbildungsberater Gärtner', lm, 74);

    // Inhaltsverzeichnis
    y = 95;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...green);
    doc.text('Inhaltsverzeichnis', lm, y); y += 10;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(50, 50, 50);

    const chapters = cards.map((c, i) => {
      const hdr = c.querySelector('.card-header');
      return hdr ? hdr.textContent.trim() : 'Abschnitt ' + (i + 1);
    });
    // TOC-Einträge: Position + Klickfläche merken, Seitenzahl wird später nachgetragen
    const tocEntries = [];
    chapters.forEach((title, i) => {
      if (y > 270) addPage();
      const cleanTitle = clean(title);
      doc.setTextColor(45, 80, 22);
      // Nur Text — der echte Link wird NACH dem Kapitel-Render via doc.link() gesetzt.
      // (textWithLink mit Platzhalter würde eine zweite, konkurrierende Annotation zu Seite 1 erzeugen)
      doc.text(`${i + 1}.  ${cleanTitle}`, lm + 4, y);
      tocEntries.push({ x: lm + 4, y: y - 4, w: pw - 30, h: 6, page: doc.getCurrentPageInfo().pageNumber, ySlot: y });
      y += 6;
    });
    doc.setTextColor(50, 50, 50);
    const pageRefs = []; // Index → Seitenzahl im PDF

    // ── Warnseite: Wichtige Hinweise für neue Mitarbeiter ──
    const warningCard = document.getElementById('help_warning');
    if (warningCard) {
      addPage();
      // Roter Rahmen + roter Banner
      doc.setFillColor(220, 53, 69); doc.rect(lm, tm, pw, 14, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(255, 255, 255);
      doc.text('WICHTIGE HINWEISE FUER NEUE MITARBEITER', lm + 4, tm + 9);
      y = tm + 22;

      // Rote Box mit Inhalt
      doc.setDrawColor(220, 53, 69); doc.setLineWidth(0.6);
      const boxStart = y - 3;

      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(120, 30, 30);
      doc.text('Datenfluss: Einbahnstrasse', lm + 4, y); y += 6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(50, 50, 50);
      const dfText = doc.splitTextToSize('IBYKUS -> CSV-Export -> Import in dieses Tool. KEINE Rueck-Synchronisation zum IBYKUS-System!', pw - 8);
      doc.text(dfText, lm + 4, y); y += dfText.length * 5 + 6;

      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(120, 30, 30);
      doc.text('Gefahrenquellen', lm + 4, y); y += 6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(50, 50, 50);
      const gefahren = [
        'Vor jeder neuen Kontrolle frischen IBYKUS-Export importieren - stellt sicher, dass Stammdaten aktuell sind.',
        'Aenderungen in diesem Tool (Inaktiv-Setzung, Betriebswechsel, AP-Zulassung) werden NICHT automatisch in IBYKUS uebertragen. Solche Aenderungen muessen ueber das Aenderungs-Logbuch (Einstellungen) an die Assistenz weitergegeben werden, die sie in IBYKUS nachtraegt.',
        'Niemals die SQLite-Datei manuell bearbeiten oder kopieren waehrend die App geoeffnet ist.',
        'Regelmaessig Backups pruefen (passiert automatisch unter _bhk/backups/).',
        'Multi-User: Maximal 2-3 Personen gleichzeitig. Vor dem Bearbeiten den eigenen Pruefernamen auswaehlen!',
      ];
      gefahren.forEach(g => {
        const lines = doc.splitTextToSize('• ' + g, pw - 12);
        if (y + lines.length * 5 > 260) addPage();
        doc.text(lines, lm + 6, y); y += lines.length * 5 + 3;
      });

      y += 4;
      if (y > 250) addPage();
      doc.setFillColor(255, 243, 205); doc.rect(lm, y - 3, pw, 16, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(80, 60, 0);
      doc.text('Merke:', lm + 4, y + 4);
      doc.setFont('helvetica', 'normal');
      const merke = doc.splitTextToSize('Dieses Tool ersetzt IBYKUS nicht - es ist ein Arbeitsinstrument fuer die Durchsicht. IBYKUS bleibt das fuehrende System.', pw - 24);
      doc.text(merke, lm + 18, y + 4);
      y += 20;

      doc.setDrawColor(220, 53, 69); doc.setLineWidth(0.6);
      doc.rect(lm - 2, boxStart - 5, pw + 4, y - boxStart + 5);
    }

    // Kapitel
    cards.forEach((card, idx) => {
      addPage();
      pageRefs[idx] = doc.getCurrentPageInfo().pageNumber;
      const hdr = card.querySelector('.card-header');
      const title = hdr ? hdr.textContent.trim() : '';

      // Kapitel-Header
      doc.setDrawColor(...green); doc.setLineWidth(0.8);
      doc.line(lm, y - 2, rm, y - 2);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...green);
      doc.text(`${idx + 1}. ${clean(title)}`, lm, y + 5); y += 12;

      // Inhaltstext extrahieren
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = card.innerHTML;
      const headerEl = tempDiv.querySelector('.card-header');
      if (headerEl) headerEl.remove();

      // Alle <p>, <div>, <strong>, Listen etc. als Text
      const blocks = tempDiv.querySelectorAll('p, div[style], li');
      const seen = new Set();
      const printed = new Set(); // bereits gedruckte Container — Kinder überspringen (sonst doppelt!)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(50, 50, 50);

      blocks.forEach(block => {
        // Kind eines schon gedruckten Containers? → Inhalt wurde bereits ausgegeben
        for (let anc = block.parentElement; anc && anc !== tempDiv; anc = anc.parentElement) {
          if (printed.has(anc)) return;
        }
        // Container mit Block-Kindern nicht als Ganzes drucken — nur seine Kinder einzeln
        if (block.tagName === 'DIV' && block.querySelector('p, li, div[style]')) return;
        const rawText = block.textContent.trim();
        const text = clean(rawText);
        if (!text || seen.has(text)) return;
        seen.add(text);
        printed.add(block);
        const lines = splitText(rawText);
        const blockH = lines.length * 5;
        checkSpace(blockH + 3);

        if (block.querySelector('strong') && text.length < 80) {
          doc.setFont('helvetica', 'bold');
          doc.text(lines, lm, y); y += blockH + 2;
          doc.setFont('helvetica', 'normal');
        } else if (text.startsWith('•') || text.startsWith('-')) {
          doc.text(lines, lm + 4, y); y += blockH + 1;
        } else {
          doc.text(lines, lm, y); y += blockH + 2;
        }
      });

      // Tabellen
      const tables = card.querySelectorAll('table');
      tables.forEach(table => {
        const rows = [...table.querySelectorAll('tr')].map(tr =>
          [...tr.querySelectorAll('th, td')].map(cell => clean(cell.textContent))
        );
        if (rows.length) {
          checkSpace(rows.length * 7 + 10);
          try {
            doc.autoTable({
              startY: y, margin: { left: lm, right: 20 },
              head: [rows[0]], body: rows.slice(1),
              styles: { fontSize: 8, cellPadding: 2, lineWidth: 0.2 },
              headStyles: { fillColor: [240, 238, 230], textColor: [45, 80, 22], fontStyle: 'bold' },
              theme: 'grid',
            });
            y = doc.lastAutoTable.finalY + 6;
          } catch(e) { y += 5; }
        }
      });
    });

    // TOC-Hyperlinks nachträglich setzen + Seitenzahlen ergänzen
    tocEntries.forEach((entry, i) => {
      const targetPage = pageRefs[i];
      if (!targetPage) return;
      doc.setPage(entry.page);
      // Klickfläche für Sprung zur Kapitelseite
      doc.link(entry.x - 2, entry.y, entry.w, entry.h, { pageNumber: targetPage });
      // Seitenzahl rechts neben TOC-Eintrag (in dezenter Farbe)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(150, 150, 150);
      doc.text(`S. ${targetPage}`, lm + pw - 10, entry.ySlot, { align: 'right' });
    });

    // Fußzeile auf jeder Seite
    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...gray);
      doc.text(`Berichtsheftkontrolle v${App.VERSION} · RP Freiburg`, lm, 290);
      doc.text(`Seite ${i} / ${totalPages}`, rm - 20, 290);
    }

    App.hideLoading();
    doc.save(`Hilfe_Berichtsheftkontrolle_${todayStr()}.pdf`);
    App.toast('PDF erstellt', 'success');
    } catch(e) { App.hideLoading(); App.toast('PDF-Fehler: ' + e.message, 'error'); console.error('PDF:', e); }
  },

  showLogbuch() {
    const logs = App.query("SELECT * FROM aenderungslog ORDER BY zeitpunkt DESC LIMIT 200");
    const feldLabel = {nachname:'Nachname',vorname:'Vorname',ausbildungsbeginn:'AV-Beginn',ausbildungsende:'AV-Ende',ausbildungsstaette:'Betrieb',status:'Status',aktiv:'Aktiv',ap_zugelassen:'AP-Zulassung',ap_bestanden:'AP-Bestanden',jahrgang_id:'Jahrgang',klasse_id:'Klasse',fachrichtung_id:'Fachrichtung',betrieb_id:'Betrieb-ID',zwischenpruefung:'ZP',zustaendiges_amt:'Amt',landesfachklasse:'LFK',inaktiv_datum:'Inaktiv-Datum',inaktiv_grund:'Inaktiv-Grund',beruf_id:'Beruf',geburtsdatum:'Geburtsdatum',regulaer_dauer_monate:'Dauer (Mon.)',verkuerzung_monate:'Verkürzung',vorzeitige_zulassung:'§45 Vorz.',brutto_lohn:'Bruttolohn',zp_termin:'ZP-Termin',ap_termin:'AP-Termin'};
    App.openModal('▤ Änderungs-Logbuch', `
      <div style="overflow-x:auto;max-height:500px;overflow-y:auto">
        <table class="data-table" style="font-size:12px">
          <thead><tr><th>Zeitpunkt</th><th>Azubi</th><th>Feld</th><th>Alt</th><th>Neu</th><th>Aktion</th><th>Bearbeiter</th><th>IBYKUS</th></tr></thead>
          <tbody>${logs.map(l => `<tr style="${l.exportiert ? 'opacity:0.5' : l.ibykus_relevant ? 'background:var(--clr-amber-light)' : ''}">
            <td style="white-space:nowrap">${esc(l.zeitpunkt||'')}</td>
            <td><strong>${esc(l.schueler_name||'')}</strong></td>
            <td>${esc(feldLabel[l.feld] || l.feld)}</td>
            <td style="color:var(--clr-red)">${esc(l.alter_wert||'–')}</td>
            <td style="color:var(--clr-green);font-weight:600">${esc(l.neuer_wert||'–')}</td>
            <td style="font-size:12px">${esc(l.aktion||'')}</td>
            <td style="font-size:12px">${esc(l.bearbeiter||'')}</td>
            <td style="text-align:center">${l.ibykus_relevant ? (l.exportiert ? '✓' : '⚠︎') : '–'}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    `, `<button class="btn btn-secondary" onclick="App.closeModal()">Schließen</button>
        <button class="btn btn-primary" onclick="Views.exportLogbuch();App.closeModal()">▤ CSV exportieren</button>`);
    _makeModalWide();
  },

  exportLogbuch() {
    const logs = App.query("SELECT * FROM aenderungslog WHERE ibykus_relevant=1 ORDER BY zeitpunkt DESC");
    if (!logs.length) return App.toast('Keine IBYKUS-relevanten Änderungen vorhanden', 'warning');
    const header = 'Zeitpunkt;Azubi;Feld;Alter Wert;Neuer Wert;Aktion;Bearbeiter;Exportiert';
    const rows = logs.map(l => [l.zeitpunkt, l.schueler_name, l.feld, l.alter_wert, l.neuer_wert, l.aktion, l.bearbeiter, l.exportiert ? 'Ja' : 'Nein'].map(v => `"${(v||'').replace(/"/g,'""')}"`).join(';'));
    const csv = '﻿' + header + '\n' + rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `IBYKUS-Aenderungen_${todayStr()}.csv`;
    a.click();
    App.toast(`${logs.length} Einträge exportiert`, 'success');
  },

};
