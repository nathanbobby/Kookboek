/* Weekmenu-tabblad: weergave, instellingen, kiezer, boodschappenlijst en export.
 * Gebruikt de globale helpers uit app.js (S, $, esc, opslag, toast, vind, getal, fmt, kaart, SNEL, bewaarLijst, dataUrl …)
 * en de pure logica uit weekmenu.js (window.Weekmenu).
 */
'use strict';
S.weekmenu = opslag.get('weekmenu', null);

const WM_STATUS = { kookdag: 'Kookdag', diepvries: 'Uit de diepvries – de avond ervoor ontdooien' };
const wmKcalDoel = () => getal(S.instellingen.kcalDoel) || null;
function wmInstellingen() {
  const basis = Object.assign({}, Weekmenu.STANDAARD, { start: Weekmenu.vandaag() }, opslag.get('wmInstellingen', {}), S.weekmenu ? S.weekmenu.instellingen : {});
  basis.maaltijden = Object.assign({}, Weekmenu.STANDAARD.maaltijden, basis.maaltijden);
  if (S.weekmenu) basis.start = S.weekmenu.start;
  return basis;
}

// Menu bewaren op dit toestel en (via de wachtrij) in de Google Sheet
function bewaarWeekmenu(menu) {
  menu.bewaard = new Date().toISOString();
  S.weekmenu = menu;
  opslag.set('weekmenu', menu);
  opslag.set('wmInstellingen', Object.assign({}, menu.instellingen, { start: menu.start }));
  if (dataUrl() && S.instellingen.sleutel) {
    S.wachtrij = S.wachtrij.filter(w => w.actie !== 'weekmenu').concat([{ actie: 'weekmenu', menu }]);
    opslag.set('wachtrij', S.wachtrij);
    verstuurWachtrij().then(() => typeof renderStatus === 'function' && renderStatus());
  }
}
function wmMeldingen(lijst) { if (lijst && lijst.length) toast(lijst.join(' ')); }

function wmGenereer() {
  const inst = wmInstellingen();
  const vast = S.weekmenu ? S.weekmenu.blokken.filter(b => b.vast) : [];
  const { menu, meldingen } = Weekmenu.genereerMenu(S.data.recepten, inst, { vast, seed: Date.now() % 4294967296, kcalDoel: wmKcalDoel(), start: !inst.start || inst.start < Weekmenu.vandaag() ? Weekmenu.vandaag() : inst.start });
  bewaarWeekmenu(menu);
  wmMeldingen(meldingen);
}

function wmStatusTekst(i) {
  if (i.status === 'restje') return `Restje ${i.volgnr}/${i.aantal}`;
  return WM_STATUS[i.status] + (i.status === 'kookdag' && i.aantal > 1 ? ` · ${i.aantal} keer` : '');
}

function renderWeekmenu(el) {
  const inst = wmInstellingen(), menu = S.weekmenu;
  const opt = (v, t, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`;
  const vink = (m) => `<label class="wm-vink"><input type="checkbox" data-maaltijd-aan="${m}" ${inst.maaltijden[m] ? 'checked' : ''}> ${Weekmenu.LABELS[m]}</label>`;
  let dagenHtml = '';
  if (menu && menu.blokken.length) {
    const dagen = Weekmenu.dagOverzicht(menu, S.data.recepten, wmKcalDoel());
    const blokVan = id => menu.blokken.find(b => b.id === id);
    dagenHtml = dagen.map(d => {
      const items = d.items.map(i => {
        const b = blokVan(i.blokId), r = i.recept;
        const mc = r && Varianten.beschikbareVarianten(r).length > 1 ? ' <span title="Multicookervariant">🍲</span>' : '';
        const label = i.maaltijd === 'soep' ? `Soep <small>bij ${i.bij === 'avond' ? 'avondeten' : 'lunch'}</small>` : Weekmenu.LABELS[i.maaltijd];
        return `<div class="wm-item" data-maaltijd="${i.maaltijd}" data-blok="${esc(i.blokId)}">
          <div class="wm-label">${label}</div>
          <div class="wm-inhoud">
            ${r ? `<button class="wm-naam" data-open="${esc(i.blokId)}">${esc(r.naam)}${mc}</button>` : `<span class="wm-naam wm-weg">Recept niet meer gevonden</span>`}
            <div class="wm-meta"><span class="wm-status wm-${i.status}">${esc(wmStatusTekst(i))}</span><span>${inst.personen} pers.</span>${i.kcal != null ? `<span>${fmt(i.kcal)} kcal</span>` : ''}</div>
          </div>
          <div class="wm-acties">
            <button class="iconbtn wm-wijzig" data-wijzig="${esc(i.blokId)}" aria-label="Wijzig gerecht">${ICON.edit}</button>
            <button class="iconbtn wm-vast ${b && b.vast ? 'on' : ''}" data-vast="${esc(i.blokId)}" aria-pressed="${!!(b && b.vast)}" aria-label="Vastzetten">📌</button>
          </div></div>`;
      }).join('');
      const kcalKlasse = d.doelStatus ? 'kcal-' + d.doelStatus : '';
      const verschil = wmKcalDoel() ? ` · ${d.kcal >= wmKcalDoel() ? '+' : ''}${Math.round((d.kcal - wmKcalDoel()) / wmKcalDoel() * 100)}% t.o.v. doel` : '';
      const leeg = ['ontbijt', 'lunch', 'avond', 'dessert'].filter(m => inst.maaltijden[m] && !d.items.some(i => i.maaltijd === m));
      return `<section class="wm-dag" data-dag="${d.index}"><header><h3>${esc(d.label)}</h3>
          <span class="wm-kcal ${kcalKlasse}">${d.kcal ? fmt(d.kcal) + ' kcal' : ''}${d.kcalOnvolledig ? ' (onvolledig)' : ''}${d.kcal ? verschil : ''}</span></header>
        ${items}${leeg.length ? `<p class="note">Nog leeg: ${leeg.map(m => Weekmenu.LABELS[m]).join(', ')} – druk op Genereer.</p>` : ''}</section>`;
    }).join('');
  }
  el.innerHTML = `<div class="topbar"><h1>Weekmenu</h1>
      <div class="wm-knoppen"><button class="btn primary" id="wmGenereer">${ICON.sync} ${menu ? 'Opnieuw genereren' : 'Genereer weekmenu'}</button></div></div>
    <div class="pane-inner">
      <details class="section wm-inst" ${menu ? '' : 'open'}><summary><b>Instellingen</b> <small class="count">${inst.dagen} dagen · ${inst.personen} pers.</small></summary>
        <div class="grid3">
          <label class="field"><span>Dagen</span><input type="number" min="1" max="14" id="wmDagen" value="${inst.dagen}"></label>
          <label class="field"><span>Personen</span><input type="number" min="1" max="8" id="wmPersonen" value="${inst.personen}"></label>
          <label class="field"><span>Start</span><input type="date" id="wmStart" value="${esc(inst.start || '')}"></label>
        </div>
        <div class="wm-vinken">${['ontbijt', 'lunch', 'avond', 'dessert'].map(vink).join('')}</div>
        <div class="grid3">
          <label class="field"><span>Soep erbij</span><select class="input" id="wmSoep">${opt('geen', 'Geen', inst.soep)}${opt('lunch', 'Bij de lunch', inst.soep)}${opt('avond', 'Bij het avondeten', inst.soep)}</select></label>
          <label class="field"><span>Voorkeursvlees</span><select class="input" id="wmVoorkeur">${opt('', 'Geen', inst.voorkeurVlees)}${['kip', 'rund', 'varken', 'vis', 'vegetarisch'].map(v => opt(v, v[0].toUpperCase() + v.slice(1), inst.voorkeurVlees)).join('')}</select></label>
          <label class="field"><span>Max. vleessoorten</span><select class="input" id="wmMaxVlees">${[0, 1, 2, 3].map(n => opt(n, n, inst.maxVleessoorten)).join('')}</select></label>
        </div>
        <label class="wm-vink"><input type="checkbox" id="wmRestjes" ${inst.lunchRestjes ? 'checked' : ''}> Lunch = restjes van het avondeten</label>
        <p class="note">Mealprep: je kookt één keer voor 2–3 dagen (koelkast). Vriesbestendige gerechten kunnen extra porties krijgen voor later in de week. ${wmKcalDoel() ? `Kcal-doel: ${fmt(wmKcalDoel())} per dag.` : 'Een kcal-doel stel je in onder Meer.'}</p>
      </details>
      ${dagenHtml ? `<div class="wm-dagen">${dagenHtml}</div>
        <div class="actions wm-onder"><button class="btn warm" id="wmLijst">${ICON.cart} Alles op boodschappenlijst</button>
          <button class="btn" id="wmDeel">${ICON.share} Delen als tekst</button><button class="btn" id="wmPrint">Afdrukken / PDF</button></div>
        ${wmPrintHtml(menu)}`
      : `<div class="empty">Nog geen weekmenu.<br>Kies je instellingen en druk op <b>Genereer weekmenu</b>: de app stelt een menu samen uit je recepten, met mealprep voor meerdere dagen.</div>`}
      <div style="height:30px"></div>
    </div>`;
  wmBind(el);
}

function wmPrintHtml(menu) {
  const dagen = Weekmenu.dagOverzicht(menu, S.data.recepten, wmKcalDoel());
  const kols = ['ontbijt', 'lunch', 'avond', 'dessert'].filter(m => menu.instellingen.maaltijden[m]);
  const heeftSoep = menu.blokken.some(b => b.maaltijd === 'soep');
  const cel = (d, m) => d.items.filter(i => i.maaltijd === m).map(i => `${esc(i.recept ? i.recept.naam : 'Recept niet meer gevonden')}<br><small>${esc(wmStatusTekst(i))}</small>`).join('') || '–';
  return `<div class="wm-print"><h1>Weekmenu – ${menu.instellingen.personen} personen</h1>
    <table><thead><tr><th>Dag</th>${kols.map(m => `<th>${Weekmenu.LABELS[m]}</th>`).join('')}${heeftSoep ? '<th>Soep</th>' : ''}<th>kcal</th></tr></thead>
    <tbody>${dagen.map(d => `<tr><td><b>${esc(d.label)}</b></td>${kols.map(m => `<td>${cel(d, m)}</td>`).join('')}${heeftSoep ? `<td>${cel(d, 'soep')}</td>` : ''}<td>${d.kcal ? fmt(d.kcal) : ''}</td></tr>`).join('')}</tbody></table>
    <p>Sterk &amp; Smaakvol · bewaar mealprep max. 3 dagen in de koelkast; diepvriesporties de avond ervoor ontdooien in de koelkast.</p></div>`;
}

function wmBind(el) {
  $('#wmGenereer', el).onclick = () => { wmGenereer(); renderWeekmenu(el); };
  // instellingen
  const pasAan = () => {
    const nieuw = Object.assign(wmInstellingen(), {
      dagen: Math.max(1, Math.min(14, Number($('#wmDagen', el).value) || 7)),
      personen: Math.max(1, Math.min(8, Number($('#wmPersonen', el).value) || 2)),
      start: $('#wmStart', el).value || Weekmenu.vandaag(),
      soep: $('#wmSoep', el).value, voorkeurVlees: $('#wmVoorkeur', el).value,
      maxVleessoorten: Number($('#wmMaxVlees', el).value), lunchRestjes: $('#wmRestjes', el).checked,
      maaltijden: Object.fromEntries(['ontbijt', 'lunch', 'avond', 'dessert'].map(m => [m, $(`[data-maaltijd-aan="${m}"]`, el).checked]))
    });
    opslag.set('wmInstellingen', nieuw);
    if (S.weekmenu) { const r = Weekmenu.pasInstellingenAan(S.weekmenu, nieuw, S.data.recepten); bewaarWeekmenu(r.menu); wmMeldingen(r.meldingen); }
    renderWeekmenu(el); const d = $('.wm-inst', el); if (d) d.open = true;
  };
  el.querySelectorAll('.wm-inst input, .wm-inst select').forEach(i => i.onchange = pasAan);
  // per gerecht
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
    const blok = S.weekmenu.blokken.find(x => x.id === b.dataset.open), r = vind(blok.receptId);
    const maaltijden = blok.dagen.length + (blok.lunchDagen || []).length;
    S.porties[r.id] = getal(r.porties) ? S.weekmenu.instellingen.personen * maaltijden : blok.factor;
    location.hash = '#/r/' + encodeURIComponent(r.id);
  });
  el.querySelectorAll('[data-vast]').forEach(b => b.onclick = () => {
    const m = JSON.parse(JSON.stringify(S.weekmenu)), blok = m.blokken.find(x => x.id === b.dataset.vast);
    blok.vast = !blok.vast; bewaarWeekmenu(m); renderWeekmenu(el);
    toast(blok.vast ? 'Vastgezet: blijft staan bij opnieuw genereren' : 'Niet meer vastgezet');
  });
  el.querySelectorAll('[data-wijzig]').forEach(b => b.onclick = () => openKiezer(S.weekmenu.blokken.find(x => x.id === b.dataset.wijzig), el));
  // onderaan
  const lijstKnop = $('#wmLijst', el);
  if (lijstKnop) lijstKnop.onclick = () => {
    let n = 0;
    for (const blok of S.weekmenu.blokken) {
      if (!vind(blok.receptId)) continue;
      const bestaand = S.lijst.find(x => x.id === blok.receptId);
      if (bestaand) bestaand.factor += blok.factor; else S.lijst.push({ id: blok.receptId, factor: blok.factor, variant: null, mc: S.mcVoorkeur });
      n++;
    }
    bewaarLijst(); toast(`${n} gerechten van je weekmenu op de boodschappenlijst gezet`);
  };
  const deel = $('#wmDeel', el);
  if (deel) deel.onclick = async () => {
    const tekst = Weekmenu.menuNaarTekst(S.weekmenu, S.data.recepten);
    try { if (navigator.share) await navigator.share({ title: 'Weekmenu', text: tekst }); else { await navigator.clipboard.writeText(tekst); toast('Weekmenu gekopieerd'); } } catch (e) { }
  };
  const print = $('#wmPrint', el);
  if (print) print.onclick = () => window.print();
}

// Kiezer: ander gerecht kiezen voor een blok, met zoekveld en filters
function openKiezer(blok, el) {
  let box = $('#kiezer');
  if (!box) { box = document.createElement('div'); box.id = 'kiezer'; box.hidden = true; document.body.appendChild(box); }
  const cats = Weekmenu.POOLS[blok.maaltijd] || [];
  const st = { q: '', cat: '', snel: [] };
  const teken = () => {
    const q = norm(st.q).split(/\s+/).filter(Boolean);
    let lijst = S.data.recepten.filter(r => r.soort !== 'info' && (st.cat === '*' || (st.cat ? r.categorie === st.cat : cats.includes(r.categorie))));
    for (const s of st.snel) { const def = SNEL.find(x => x[0] === s); if (def) lijst = lijst.filter(def[2]); }
    if (q.length) lijst = lijst.filter(r => q.every(w => (r._zoek || norm(r.naam)).includes(w)));
    $('#kiezerLijst', box).innerHTML = lijst.length ? lijst.slice(0, 80).map(r => kaart(r).replace('<a class="card"', '<a class="card kiezer-item" data-kies="' + esc(r.id) + '"').replace(/href="[^"]*"/, 'href="javascript:void 0"')).join('') : '<div class="empty">Niets gevonden.</div>';
    box.querySelectorAll('[data-kies]').forEach(a => a.onclick = e => {
      e.preventDefault();
      const r = Weekmenu.vervangRecept(S.weekmenu, blok.id, a.dataset.kies, S.data.recepten);
      bewaarWeekmenu(r.menu); wmMeldingen(r.meldingen); sluit(); renderWeekmenu(el);
    });
  };
  box.innerHTML = `<div class="kiezer-paneel" role="dialog" aria-label="Kies een gerecht">
      <div class="cook-top"><button class="iconbtn" id="kiezerSluit" aria-label="Sluiten">${ICON.close}</button><div class="t">Kies ${esc(Weekmenu.LABELS[blok.maaltijd].toLowerCase())}</div></div>
      <div class="pane-inner"><label class="search">${ICON.search}<input id="kiezerZoek" type="search" placeholder="Zoek recept of ingrediënt" autocomplete="off"></label>
        <div class="chips"><button class="chip on" data-kcat="">Passend</button>${cats.map(c => `<button class="chip" data-kcat="${esc(c)}">${esc(c)}</button>`).join('')}<button class="chip" data-kcat="*">Alle recepten</button></div>
        <div class="chips">${SNEL.map(s => `<button class="chip warm" data-ksnel="${s[0]}">${s[1]}</button>`).join('')}</div>
        <div class="list" id="kiezerLijst"></div></div></div>`;
  const sluit = () => { box.hidden = true; box.innerHTML = ''; };
  $('#kiezerSluit', box).onclick = sluit;
  $('#kiezerZoek', box).oninput = e => { st.q = e.target.value; teken(); };
  box.querySelectorAll('[data-kcat]').forEach(c => c.onclick = () => { st.cat = c.dataset.kcat; box.querySelectorAll('[data-kcat]').forEach(x => x.classList.toggle('on', x === c)); teken(); });
  box.querySelectorAll('[data-ksnel]').forEach(c => c.onclick = () => { const k = c.dataset.ksnel; st.snel = st.snel.includes(k) ? st.snel.filter(x => x !== k) : [...st.snel, k]; c.classList.toggle('on'); teken(); });
  box.hidden = false; teken(); $('#kiezerZoek', box).focus();
}
