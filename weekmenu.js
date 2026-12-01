/* Weekmenu: stelt uit de eigen recepten een menu met mealprepblokken samen (koelkast + diepvries).
 * Puur en testbaar (geen DOM). Een blok = één recept, gekookt op dagen[0] en gegeten op `dagen`
 * (vers deel: aaneengesloten, max. 3 dagen; diepvriesDagen: later, alleen recepten met tag Vriezer).
 */
(function (root) {
  'use strict';

  const STANDAARD = {
    dagen: 7, personen: 2,
    maaltijden: { ontbijt: true, lunch: true, avond: true, dessert: false },
    soep: 'geen', voorkeurVlees: '', maxVleessoorten: 2, lunchRestjes: false
  };
  const LABELS = { ontbijt: 'Ontbijt', lunch: 'Lunch', avond: 'Avondeten', dessert: 'Dessert', soep: 'Soep' };
  const POOLS = {
    ontbijt: ['Ontbijt'], lunch: ['Lunch en middageten', 'Mealprep-gerechten'],
    avond: ['Avondmaaltijden', 'Mealprep-gerechten'], dessert: ['Desserts en zoete snacks'], soep: ['Soepen']
  };
  const VLEES = ['kip', 'rund', 'varken'];
  const MAX_VERS = 3, MAX_BLOK = 6, MAX_FACTOR = 2;
  const DAG = ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za'];
  const MAAND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

  const norm = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const isVriezer = r => /vriezer|diepvries/i.test(r && r.tags || '');
  const isMealprep = r => /mealprep/i.test((r && r.tags || '') + ' ' + (r && r.categorie || ''));
  const porties = r => Number(r && r.porties) > 0 ? Number(r.porties) : 4;
  const kloon = o => JSON.parse(JSON.stringify(o));
  const metStandaard = I => Object.assign({}, STANDAARD, I || {}, { maaltijden: Object.assign({}, STANDAARD.maaltijden, (I || {}).maaltijden) });

  // ------------------------------------------------------------ eiwitsoort
  const PATRONEN = [
    ['vis', /\b(vis|zalm|tonijn|kabeljauw|kibbeling|kibling|garnaal|garnalen|scampi|mossel|mosselen|pangasius|schelvis|koolvis|forel|makreel|ansjovis)/],
    ['kip', /(\bkip|kippen(?!bouillon)|kippendij|kalkoen)/],
    ['varken', /(varken|\bspek|bacon|\bham\b|chorizo|worst|pancetta|procureur|spareribs|\bribs\b|pulled pork)/],
    ['rund', /(rund|biefstuk|steak|stoofvlees|sukade|riblap|gehakt|kalfs|\blam\b|lamsvlees|beef)/]
  ];
  function eiwitsoort(r) {
    if (!r) return 'vegetarisch';
    const kop = norm(r.naam + ' ' + (r.tags || ''));
    if (/vegetarisch|vegan/.test(kop)) return 'vegetarisch';
    for (const [soort, re] of PATRONEN) if (re.test(kop)) return soort;
    const ingr = norm(r.ingredienten).split('\n').filter(l => !/bouillon|fond|jus\b/.test(l)).join('\n');
    for (const [soort, re] of PATRONEN) if (re.test(ingr)) return soort;
    return 'vegetarisch';
  }

  function pool(recepten, maaltijd) {
    const cats = POOLS[maaltijd] || [];
    return (recepten || []).filter(r => r && (r.soort || 'recept') === 'recept' && cats.includes(r.categorie) && r.id);
  }
  function factor(r, maaltijden, personen) { return personen * maaltijden / porties(r); }

  // ------------------------------------------------------------ datums
  function vandaag() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function datumPlus(start, n) {
    const [y, m, d] = start.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, d + n));
    return { iso: x.toISOString().slice(0, 10), label: `${DAG[x.getUTCDay()]} ${x.getUTCDate()} ${MAAND[x.getUTCMonth()]}` };
  }
  function dagVerschil(a, b) { const t = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((t(b) - t(a)) / 86400000); }

  // ------------------------------------------------------------ willekeur
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function kiesGewogen(lijst, gewicht, rng) {
    const g = lijst.map(gewicht), som = g.reduce((a, b) => a + b, 0);
    if (!lijst.length || som <= 0) return null;
    let x = rng() * som;
    for (let i = 0; i < lijst.length; i++) { x -= g[i]; if (x <= 0) return lijst[i]; }
    return lijst[lijst.length - 1];
  }

  // ------------------------------------------------------------ één kandidaatmenu bouwen
  function bouwKandidaat(recepten, I, vast, rng) {
    const D = I.dagen, P = I.personen;
    const st = {
      blokken: [], bezet: { ontbijt: new Set(), lunch: new Set(), avond: new Set(), dessert: new Set(), soep: new Set() },
      gebruikt: new Set(), vlees: new Set(), overtredingen: [], n: 0
    };
    const bezet = (m, d) => st.bezet[m].has(d);
    const nieuwId = m => `${m}-${(st.n++).toString(36)}-${Math.floor(rng() * 1e6).toString(36)}`;
    // vastgezette blokken eerst
    for (const b0 of vast) {
      const b = kloon(b0); b.dagen = b.dagen.filter(d => d < D); b.diepvriesDagen = (b.diepvriesDagen || []).filter(d => d < D);
      if (b.lunchDagen) b.lunchDagen = b.lunchDagen.filter(d => d < D);
      if (!b.dagen.length || !I.maaltijden[b.maaltijd] && b.maaltijd !== 'soep') continue;
      if (b.dagen.some(d => bezet(b.maaltijd, d))) continue;
      b.dagen.forEach(d => st.bezet[b.maaltijd].add(d));
      (b.lunchDagen || []).forEach(d => st.bezet.lunch.add(d));
      st.blokken.push(b);
      const r = recepten.find(x => x.id === b.receptId);
      if (r && (b.maaltijd === 'lunch' || b.maaltijd === 'avond')) { st.gebruikt.add(r.id); const e = eiwitsoort(r); if (VLEES.includes(e)) st.vlees.add(e); }
    }

    function vulMaaltijd(m) {
      const kandidaten = pool(recepten, m);
      if (!kandidaten.length) return;
      const metRestjes = m === 'avond' && I.lunchRestjes && I.maaltijden.lunch;
      const maxVers = metRestjes ? 2 : MAX_VERS;
      const eigenGebruikt = new Set();
      let vorige = null, vorigeEiwit = null, ontbijtKeuze = null, eersteAvond = true;
      if (m === 'ontbijt') {
        const geschikt = kandidaten.filter(r => factor(r, 1, P) <= MAX_FACTOR);
        const a = kiesGewogen(geschikt.length ? geschikt : kandidaten, () => 1, rng);
        const b = kiesGewogen((geschikt.length ? geschikt : kandidaten).filter(r => r !== a), () => 1, rng);
        ontbijtKeuze = [a, b || a];
      }
      let blokNr = 0;
      for (let dag = 0; dag < D; dag++) {
        if (bezet(m, dag)) continue;
        let vrij = 0; while (dag + vrij < D && !bezet(m, dag + vrij) && vrij < maxVers) vrij++;
        // recept kiezen
        let r = null;
        if (m === 'ontbijt') r = ontbijtKeuze[blokNr % 2];
        else {
          const hoofd = m === 'lunch' || m === 'avond';
          const past = (x, streng) => {
            if (factor(x, 1, P) > MAX_FACTOR && streng) return false;
            if (hoofd && st.gebruikt.has(x.id) && streng) return false;
            if (!hoofd && eigenGebruikt.has(x.id) && streng) return false;
            if (x.id === vorige) return false;
            if (hoofd && streng >= 2) { const e = eiwitsoort(x); if (VLEES.includes(e) && !st.vlees.has(e) && st.vlees.size >= I.maxVleessoorten) return false; }
            return true;
          };
          let lijst = kandidaten.filter(x => past(x, 2));
          if (m === 'avond' && eersteAvond && I.voorkeurVlees) {
            const voorkeur = lijst.filter(x => eiwitsoort(x) === I.voorkeurVlees);
            if (voorkeur.length && ![...st.blokken].some(b => b.maaltijd === 'avond' && eiwitsoort(recepten.find(y => y.id === b.receptId)) === I.voorkeurVlees)) lijst = voorkeur;
          }
          if (!lijst.length) {
            lijst = kandidaten.filter(x => past(x, 1));
            if (lijst.length) st.overtredingen.push(hoofd ? 'vlees' : 'herhaling-' + m);
          }
          if (!lijst.length) {
            lijst = kandidaten.filter(x => factor(x, 1, P) <= MAX_FACTOR && x.id !== vorige);
            if (!lijst.length) lijst = kandidaten.slice();
            st.overtredingen.push('herhaling-' + m);
          }
          r = kiesGewogen(lijst, x => (hoofd && isMealprep(x) ? 2 : 1) * (m === 'avond' && vorigeEiwit && eiwitsoort(x) !== vorigeEiwit ? 1.5 : 1)
            * (I.voorkeurVlees && eiwitsoort(x) === I.voorkeurVlees ? 1.3 : 1), rng);
          eersteAvond = false;
        }
        // vers deel en diepvries
        let L = rng() < 0.75 ? vrij : 1 + Math.floor(rng() * vrij);
        const lunchVan = dagen => metRestjes ? dagen.map(d => d + 1).filter(d => d < D && !st.bezet.lunch.has(d)) : [];
        let dagen = Array.from({ length: L }, (_, i) => dag + i);
        while (L > 1 && factor(r, L + lunchVan(dagen).length, P) > MAX_FACTOR) { L--; dagen = dagen.slice(0, L); }
        let diepvries = [];
        if (isVriezer(r) && rng() < 0.65) {
          const kand = []; for (let d = dag + L + 1; d < D; d++) if (!bezet(m, d)) kand.push(d);
          // afwisseling: een lunch- of avondgerecht hoogstens 3 dagen per 7 dagen op het menu
          const maxDagen = (m === 'lunch' || m === 'avond') ? Math.min(MAX_BLOK, 3 * Math.ceil(D / 7)) : MAX_BLOK;
          let k = Math.min(kand.length, maxDagen - L, 1 + Math.floor(rng() * 2));
          while (k > 0) {
            const kies = []; const pool2 = kand.slice();
            for (let i = 0; i < k; i++) kies.push(pool2.splice(Math.floor(rng() * pool2.length), 1)[0]);
            if (factor(r, L + kies.length + lunchVan(dagen).length, P) <= MAX_FACTOR) { diepvries = kies.sort((a, b) => a - b); break; }
            k--;
          }
        }
        const alle = dagen.concat(diepvries).sort((a, b) => a - b);
        const lunchDagen = lunchVan(dagen);
        const f = factor(r, alle.length + lunchDagen.length, P);
        const blok = { id: nieuwId(m), maaltijd: m, receptId: r.id, dagen: alle, diepvriesDagen: diepvries, factor: Math.min(MAX_FACTOR, f), vast: false };
        if (m === 'soep') blok.bij = I.soep;
        if (metRestjes) blok.lunchDagen = lunchDagen;
        if (f > MAX_FACTOR + 1e-9) st.overtredingen.push('te-klein');
        st.blokken.push(blok);
        alle.forEach(d => st.bezet[m].add(d)); lunchDagen.forEach(d => st.bezet.lunch.add(d));
        if (m === 'lunch' || m === 'avond') { st.gebruikt.add(r.id); const e = eiwitsoort(r); if (VLEES.includes(e)) st.vlees.add(e); vorigeEiwit = eiwitsoort(r); }
        eigenGebruikt.add(r.id); vorige = r.id; blokNr++;
      }
    }

    for (const m of ['avond', 'lunch', 'ontbijt', 'dessert']) if (I.maaltijden[m]) vulMaaltijd(m);
    if (I.soep && I.soep !== 'geen') vulMaaltijd('soep');
    st.blokken.sort((a, b) => a.dagen[0] - b.dagen[0] || a.maaltijd.localeCompare(b.maaltijd));
    return st;
  }

  function score(st, recepten, I, kcalDoel, rng) {
    const byId = id => recepten.find(r => r.id === id);
    let s = st.overtredingen.length * 100;
    const avond = st.blokken.filter(b => b.maaltijd === 'avond');
    s += st.blokken.filter(b => b.maaltijd === 'avond' || b.maaltijd === 'lunch').length * 1.5; // minder kookbeurten
    s += st.blokken.filter(b => b.maaltijd !== 'avond' && b.maaltijd !== 'lunch').length * 0.5;
    const minVerschil = Math.min(3, Math.ceil(I.dagen * 3 / 7));
    if (I.maaltijden.avond && new Set(avond.map(b => b.receptId)).size < minVerschil && pool(recepten, 'avond').length >= minVerschil) s += 50;
    for (let i = 1; i < avond.length; i++) if (eiwitsoort(byId(avond[i].receptId)) === eiwitsoort(byId(avond[i - 1].receptId))) s += 2;
    for (const b of st.blokken) {
      s += Math.abs(b.factor - 1) * 0.5;
      if ((b.maaltijd === 'avond' || b.maaltijd === 'lunch') && !isMealprep(byId(b.receptId))) s += 0.5;
      // zelfde gerecht direct na het verse deel = weinig afwisseling
      const vers = b.dagen.filter(d => !b.diepvriesDagen.includes(d));
      if (b.diepvriesDagen.some(d => d === vers[vers.length - 1] + 1)) s += 3;
    }
    if (kcalDoel) {
      const menu = { start: '2000-01-03', instellingen: I, blokken: st.blokken };
      for (const d of dagOverzicht(menu, recepten, kcalDoel)) if (d.kcal) s += Math.abs(d.kcal - kcalDoel) / kcalDoel * 3;
    }
    return s + rng() * 0.3;
  }

  // ------------------------------------------------------------ generator
  function genereerMenu(recepten, instellingen, opties = {}) {
    const I = metStandaard(instellingen);
    I.dagen = Math.max(1, Math.min(14, Math.round(I.dagen))); I.personen = Math.max(1, Math.min(8, Math.round(I.personen)));
    const start = opties.start || vandaag();
    const rng = mulberry32((opties.seed ?? Date.now()) >>> 0);
    const vast = (opties.vast || []).filter(b => b && b.vast);
    const meldingen = [];
    const leeg = Object.keys(LABELS).filter(m => (m === 'soep' ? I.soep !== 'geen' : I.maaltijden[m]) && !pool(recepten, m).length);
    if (leeg.length) meldingen.push('Geen recepten gevonden voor: ' + leeg.map(m => LABELS[m]).join(', ') + '.');
    let beste = null, besteScore = Infinity;
    const t0 = Date.now();
    for (let i = 0; i < 300 && Date.now() - t0 < 220; i++) {
      const st = bouwKandidaat(recepten || [], I, vast, mulberry32(Math.floor(rng() * 4294967296)));
      const s = score(st, recepten || [], I, opties.kcalDoel, rng);
      if (s < besteScore) { beste = st; besteScore = s; }
    }
    const ov = new Set(beste ? beste.overtredingen : []);
    if (ov.has('vlees')) meldingen.push(`Niet genoeg recepten binnen ${I.maxVleessoorten} vleessoort(en): er zitten er meer in.`);
    for (const m of ['soep', 'dessert', 'lunch', 'avond']) if (ov.has('herhaling-' + m)) meldingen.push(`Te weinig ${LABELS[m].toLowerCase()}recepten: een gerecht komt meerdere keren terug.`);
    if (ov.has('te-klein')) meldingen.push('Een recept is te klein voor het aantal personen: hoeveelheden begrensd op 2×.');
    if (I.voorkeurVlees && I.maaltijden.avond && beste && !beste.blokken.some(b => b.maaltijd === 'avond' && eiwitsoort((recepten || []).find(r => r.id === b.receptId)) === I.voorkeurVlees))
      meldingen.push('Geen avondgerecht gevonden met je voorkeur (' + I.voorkeurVlees + ').');
    const menu = { versie: 1, bewaard: new Date().toISOString(), start, instellingen: I, blokken: beste ? beste.blokken : [] };
    return { menu, meldingen };
  }

  // ------------------------------------------------------------ weergave
  function dagOverzicht(menu, recepten, kcalDoel) {
    const I = metStandaard(menu.instellingen);
    const byId = id => (recepten || []).find(r => r.id === id) || null;
    const volgorde = ['ontbijt', 'lunch', 'soep:lunch', 'avond', 'soep:avond', 'dessert'];
    const dagen = [];
    for (let d = 0; d < I.dagen; d++) {
      const items = [];
      for (const b of menu.blokken) {
        const eet = b.dagen.concat(b.lunchDagen || []).sort((a, c) => a - c);
        const voeg = (maaltijd, status) => items.push({
          maaltijd, bij: b.bij, blokId: b.id, recept: byId(b.receptId), status,
          volgnr: eet.indexOf(d) + 1, aantal: eet.length, kcal: kcalVan(byId(b.receptId))
        });
        if (b.dagen.includes(d)) voeg(b.maaltijd, d === b.dagen[0] ? 'kookdag' : (b.diepvriesDagen || []).includes(d) ? 'diepvries' : 'restje');
        if ((b.lunchDagen || []).includes(d)) voeg('lunch', 'restje');
      }
      items.sort((a, c) => volgorde.indexOf(a.maaltijd === 'soep' ? 'soep:' + a.bij : a.maaltijd) - volgorde.indexOf(c.maaltijd === 'soep' ? 'soep:' + c.bij : c.maaltijd));
      const kcal = Math.round(items.reduce((s, i) => s + (i.kcal || 0), 0));
      const onvolledig = items.some(i => i.kcal == null);
      const doelStatus = kcalDoel ? (Math.abs(kcal - kcalDoel) / kcalDoel <= 0.1 ? 'groen' : 'oranje') : null;
      const dt = datumPlus(menu.start, d);
      dagen.push({ index: d, datum: dt.iso, label: dt.label, items, kcal, kcalOnvolledig: onvolledig, doelStatus });
    }
    return dagen;
  }
  function kcalVan(r) {
    if (!r || r.kcal == null || r.kcal === '' || isNaN(r.kcal)) return null;
    if (r.voedingswaarden_basis && !/portie/i.test(r.voedingswaarden_basis)) return null;
    return Number(r.kcal);
  }

  // ------------------------------------------------------------ aanpassen
  function vervangRecept(menu, blokId, receptId, recepten) {
    const m = kloon(menu), meldingen = [];
    const b = m.blokken.find(x => x.id === blokId), r = (recepten || []).find(x => x.id === receptId);
    if (!b || !r) return { menu: m, meldingen: ['Gerecht niet gevonden.'] };
    const P = metStandaard(m.instellingen).personen, n = b.dagen.length + (b.lunchDagen || []).length;
    const f = factor(r, n, P);
    b.receptId = r.id; b.factor = Math.min(MAX_FACTOR, f);
    if (f > MAX_FACTOR) meldingen.push(`"${r.naam}" is te klein voor ${n} maaltijden voor ${P} personen: hoeveelheden begrensd op 2×.`);
    if ((b.diepvriesDagen || []).length && !isVriezer(r)) meldingen.push(`"${r.naam}" staat niet als vriesbestendig: eet de diepvriesdagen liever vers of kies een ander gerecht.`);
    m.bewaard = new Date().toISOString();
    return { menu: m, meldingen };
  }

  function pasInstellingenAan(menu, nieuw, recepten) {
    const m = kloon(menu), meldingen = [];
    const oud = metStandaard(m.instellingen), I = metStandaard(nieuw);
    const verschuif = I.start && I.start !== m.start ? dagVerschil(I.start, m.start) : 0;
    if (I.start) { m.start = I.start; }
    delete I.start;
    const byId = id => (recepten || []).find(r => r.id === id);
    const blokken = [];
    for (const b of m.blokken) {
      const map = d => d + verschuif, binnen = d => d >= 0 && d < I.dagen;
      const dagen = b.dagen.map(map).filter(binnen);
      const actief = b.maaltijd === 'soep' ? I.soep !== 'geen' : I.maaltijden[b.maaltijd];
      if (!dagen.length || !actief) { if (b.vast) meldingen.push(`Vastgezet gerecht vervallen: valt buiten de nieuwe periode of maaltijden.`); continue; }
      const nb = Object.assign({}, b, { dagen, diepvriesDagen: (b.diepvriesDagen || []).map(map).filter(binnen) });
      if (b.lunchDagen) nb.lunchDagen = b.lunchDagen.map(map).filter(binnen);
      if (b.maaltijd === 'soep') nb.bij = I.soep;
      // herberekenen vanuit het recept (een eerder begrensde factor zou anders blijven doorwerken)
      const rec = byId(b.receptId);
      const f = rec ? factor(rec, nb.dagen.length + (nb.lunchDagen || []).length, I.personen) : b.factor * I.personen / oud.personen;
      if (f > MAX_FACTOR + 1e-9) meldingen.push(`"${(byId(b.receptId) || {}).naam || 'Gerecht'}": hoeveelheden begrensd op 2×.`);
      nb.factor = Math.min(MAX_FACTOR, f);
      blokken.push(nb);
    }
    m.blokken = blokken; m.instellingen = I; m.bewaard = new Date().toISOString();
    return { menu: m, meldingen };
  }

  // ------------------------------------------------------------ export
  const STATUS = { kookdag: 'kookdag', restje: 'restje', diepvries: 'uit de diepvries' };
  function menuNaarTekst(menu, recepten) {
    const I = metStandaard(menu.instellingen);
    const regels = [`Weekmenu – ${I.personen} pers., vanaf ${datumPlus(menu.start, 0).label}`];
    for (const d of dagOverzicht(menu, recepten, null)) {
      regels.push('', d.label);
      for (const i of d.items) {
        const naam = i.recept ? i.recept.naam : 'recept niet meer gevonden';
        const st = i.status === 'restje' ? `restje ${i.volgnr}/${i.aantal}` : STATUS[i.status];
        regels.push(`- ${LABELS[i.maaltijd]}${i.maaltijd === 'soep' ? ' (bij ' + (i.bij === 'avond' ? 'avondeten' : 'lunch') + ')' : ''}: ${naam} – ${st}`);
      }
    }
    return regels.join('\n');
  }

  const api = { STANDAARD, LABELS, POOLS, eiwitsoort, pool, factor, genereerMenu, dagOverzicht, vervangRecept, pasInstellingenAan, menuNaarTekst, datumPlus, vandaag };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Weekmenu = api;
})(typeof window !== 'undefined' ? window : this);
