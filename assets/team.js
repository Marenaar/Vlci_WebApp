(() => {
  const C = window.VLCI || {};
  const configured = () => !!(C.supabaseUrl && C.supabaseKey);
  const boxes = { me: document.getElementById('mine'), cat: document.getElementById('catering'), att: document.getElementById('attendance'), prof: document.getElementById('profile'), stats: document.getElementById('stats'), tr: document.getElementById('training'), adm: document.getElementById('admin') };
  const E = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const dn = p => p.nickname || p.name;                 // zobrazované jméno: přezdívka, jinak jméno
  const MSG = {
    bad_login: 'Jméno a PIN k sobě nesedí.', locked: 'Příliš mnoho pokusů, zkus to za 15 minut.',
    bad_old: 'Dosavadní PIN nesedí.', same_pin: 'Nový PIN musí být jiný než ten dosavadní.',
    bad_pin_format: 'PIN musí mít přesně 6 číslic.', forbidden: 'Na tohle nemáš oprávnění.',
    taken: 'Občerstvení už zajišťuje někdo jiný.', self: 'Sám sobě tohle změnit nejde.', bad_nick: 'Přezdívka může mít nejvýše 24 znaků.',
    bad_name: 'Vyplň jméno.', must_change: 'Nejdřív si změň dočasný PIN.',
    bad_number: 'Číslo nesedí. Vlož odkaz ze sipky.org, nebo jen číslo z něj.', bad_league_name: 'Vyplň název ligy.',
    bad_season: 'Sezonu napiš ve tvaru 2026/27.', league_exists: 'Liga s tímto číslem už v seznamu je.',
    match_exists: 'Zápas s tímto číslem už v rozpisu je.', bad_opponent: 'Vyplň soupeře.', bad_time: 'Vyplň čas zápasu.',
    bad_date: 'Vyplň datum zápasu.', same_date: 'Nový termín je stejný jako ten dosavadní.', not_found: 'Tenhle záznam už mezitím někdo smazal. Zkus to znovu.',
    bad_practice: 'Zápas se nepovedlo uložit, údaje nejsou úplné.',
    bad_training_date: 'Trénink musí být dnes nebo později.', bad_training_time: 'Vyplň čas tréninku.', bad_place: 'Vyplň místo tréninku.',
    no_fn: 'Tahle část čeká na aktualizaci databáze. Správce musí v Supabase znovu spustit soubor setup.sql.'
  };
  // Jeden slovník stavů docházky všude (vlastní tlačítka jsou v 1. osobě).
  const ST = { yes: 'Hraje', no: 'Nehraje', maybe: 'Možná' }, MY = { yes: 'Hraju', no: 'Nehraju', maybe: 'Možná' }, NONE = 'Bez odpovědi';
  const HEAD = { att: '<h2 class="h">Docházka</h2>', prof: '<h2 class="h">Profil</h2>', stats: '<h2 class="h">Statistiky docházky</h2>', tr: '<h2 class="h">Trénink</h2>', adm: '<h2 class="h">Správa</h2>' };
  const HELP = '<p class="dim">Zapomněl jsi PIN? Napiš kapitánovi, vygeneruje ti nový.</p>';
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
  let S = JSON.parse(get('vlci_session') || 'null');
  let data, next, ov, adm, players = null, reveal = null, pend = null, open = null, ren = null, addOpen = false, loginPin = null;
  let sec = 'zapasy', edit = null, ask = null;            // Správa: část, otevřený formulář { kind, id }, potvrzení { a, id }
  let trs = [], trEdit = null, trAsk = null;              // Trénink: seznam, otevřený formulář ('new' nebo id), potvrzení smazání (id)
  let attEdit = null;                                     // Docházka: správce mění odpověď { match, p, s }, uloží se až tlačítkem Uložit
  let catEdit = null;                                     // Občerstvení: správce přiděluje { match, p }, uloží se až tlačítkem Uložit
  let view = 'main', note = { box: '', text: '', ok: false };
  let tab = (location.hash || '#zapas').slice(1);

  const save = () => put('vlci_session', S ? JSON.stringify(S) : null);
  const show = (box, html) => { boxes[box].innerHTML = html; };
  const say = (box, text, ok = false) => { note = { box, text, ok }; };
  const noteHtml = box => note.box === box && note.text
    ? (note.ok ? `<p class="ok" role="status">${E(note.text)}</p>` : `<p class="err" role="alert">${E(note.text)}</p>`) : '';
  const errText = e => MSG[e.message] || (e instanceof TypeError
    ? 'Nepodařilo se spojit se serverem. Zkontroluj připojení a zkus to znovu.' : 'Něco se nepovedlo. Zkus to prosím znovu.');
  const fail = (box, e) => { if (!MSG[e.message]) console.error(e); say(box, errText(e)); };
  const announce = t => { const l = document.getElementById('live'); if (l) { l.textContent = ''; setTimeout(() => { l.textContent = t; }, 50); } };
  const dateCz = iso => iso.split('-').reverse().map(Number).join('. ');

  async function rpc(fn, args = {}) {
    const r = await fetch(C.supabaseUrl + '/rest/v1/rpc/' + fn, {
      method: 'POST', headers: { apikey: C.supabaseKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.code === 'PGRST202' ? 'no_fn' : j.message || 'error');   // PGRST202 = funkce v databázi není
    return j;
  }

  async function authFail(e, box) {
    if (e.message === 'not_logged_in') {
      S = null; trEdit = trAsk = null; save();
      say(box === 'att' ? 'me' : 'prof', 'Přihlášení vypršelo, přihlas se znovu.');
      return renderAll();
    }
    fail(box, e);
    show(box, HEAD[box] + noteHtml(box) + '<button class="b" data-v="retry">Zkusit znovu</button>');
  }

  const isAdmin = () => !!(S && S.is_admin && !S.must_change);
  const syncNav = () => { document.querySelector('.nav [data-t=sprava]').hidden = !isAdmin(); };
  const renderAll = () => { syncNav(); return Promise.all([renderAtt(), renderProf(), tab === 'statistiky' ? renderStats() : null, tab === 'sprava' ? renderAdm() : null,
    tab === 'trenink' && !trEdit ? renderTr() : null]); };   // rozepsaný formulář tréninku se nepřekresluje

  /* ---------- přihlašovací formulář (v Profilu, v Tréninku i přímo u příštího zápasu) ---------- */
  async function loginForm(box) {
    players = players || await rpc('player_list');
    const last = get('vlci_last'), known = players.some(p => String(p.id) === last);
    return `<form data-f="login"><label>Jméno<select name="player" required><option value="" disabled ${known ? '' : 'selected'}>Vyber své jméno</option>${players.map(p => `<option value="${p.id}" ${String(p.id) === last ? 'selected' : ''}>${E(p.nickname ? `${p.nickname} (${p.name})` : p.name)}</option>`).join('')}</select></label>
      <label>PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="current-password" required></label>
      <button class="b">Přihlásit</button></form>${HELP}`;
  }

  /* ---------- karta Zápas: moje účast u příštího zápasu, pod ním občerstvení a docházka týmu ---------- */
  async function renderAtt() {
    const solo = html => { ov = attEdit = catEdit = null; boxes.att.hidden = boxes.cat.hidden = true; show('me', html); };   // bez přihlášení není v docházce co ukázat
    if (configured() && next && !S) {
      try {
        const form = await loginForm('me');
        if (S || (!note.text && boxes.me.querySelector('[data-f=login]'))) return;   // obnovení na pozadí nesmí smazat rozepsaný PIN
        return solo(`<h3 class="h sm">Tvoje účast</h3><p class="dim">Přihlas se a potvrď, jestli hraješ.</p>${noteHtml('me')}${form}`);
      } catch (e) { return solo(`<p class="err" role="alert">${E(errText(e))}</p><button class="b" data-v="retry">Zkusit znovu</button>`); }
    }
    if (configured() && next && S.must_change) return solo('<h3 class="h sm">Tvoje účast</h3><p class="dim">Nejdřív si změň dočasný PIN.</p><a class="b" href="#profil">Změnit PIN</a>');
    boxes.att.hidden = false;
    if (!configured() || !next) { show('me', ''); boxes.cat.hidden = true; }
    if (!configured()) return show('att', HEAD.att + '<p class="dim">Připravujeme: každý hráč si zde potvrdí účast.</p>');
    if (!next) return show('att', HEAD.att + '<p class="dim">Zatím není vypsaný další zápas.</p>');
    try {
      if (!ov) { meView(); catView(); }                                   // tlačítka drží místo, než přijde odpověď ze serveru
      ov = await rpc('overview', { p_token: S.token }); attView();
    } catch (e) {
      if (e.message !== 'not_logged_in' && ov && note.text) return attView();   // chyba akce je už vypsaná u tlačítek, seznam zůstane
      if (ov) meView(); else { show('me', ''); boxes.cat.hidden = true; }
      await authFail(e, 'att');
    }
  }

  function meView() {
    const st = ov && (ov.attendance.find(a => a.match === next.date && a.player === ov.me.id) || {}).status;
    if (ov && !ov.players.some(p => p.id === ov.me.id)) return show('me', noteHtml('me'));
    show('me', `<h3 class="h sm">Tvoje účast</h3>${noteHtml('me')}<div class="seg big">${['yes', 'no', 'maybe'].map(s =>
      `<button data-att="${s}" class="${st === s ? 'act' : ''}" aria-pressed="${st === s}" ${ov ? '' : 'disabled'}>${MY[s]}</button>`).join('')}</div>${st ? '<button class="lnk" data-att="">Zrušit odpověď</button>' : ''}`);
  }

  const tag = st => `<span class="tag ${st || 'none'}">${st ? ST[st] : NONE}</span>`;

  function attView() {
    const me = ov.me, key = next.date;
    const att = Object.fromEntries(ov.attendance.filter(a => a.match === key).map(a => [a.player, a.status]));
    const cnt = s => ov.players.filter(p => att[p.id] === s).length;
    const none = ov.players.length - cnt('yes') - cnt('no') - cnt('maybe');
    if (attEdit && (attEdit.match !== key || !me.is_admin)) attEdit = null;
    meView(); catView();
    const rows = ov.players.map(p => {
      const mine = p.id === me.id, isOpen = !!attEdit && attEdit.p === p.id;
      // Správce vidí stav jako ostatní. Změna je schválně na tři kroky (Změnit, vybrat, Uložit), aby nešla udělat omylem.
      const ctl = me.is_admin && !mine ? `<button class="lnk" data-ae="${isOpen ? 'close' : 'open'}" data-p="${p.id}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Zavřít' : 'Změnit účast'}: ${E(dn(p))}">${isOpen ? 'Zavřít' : 'Změnit'}</button>`
        : me.is_admin ? '<i class="lnk"></i>' : '';               // prázdné místo, ať stavy drží sloupec
      return `<div class="pr att"><span title="${E(p.name)}">${E(dn(p))}${mine ? ' <small class="dim">(ty)</small>' : ''}</span>${tag(att[p.id])}${ctl}</div>${isOpen ? attForm(p) : ''}`;
    }).join('');
    show('att', `${HEAD.att}${noteHtml('att')}<div class="top"><h3 class="h sm">Tým · ${dateCz(key)}</h3><button class="lnk" data-share>Sdílet sestavu</button></div>
      <p class="dim sum">Hraje ${cnt('yes')} · Nehraje ${cnt('no')} · Možná ${cnt('maybe')} · Bez odpovědi ${none}</p>${rows}`);
  }

  // Občerstvení má vlastní kartu hned pod příštím zápasem, jen u domácích zápasů.
  function catView() {
    boxes.cat.hidden = !next.at_home;
    if (catEdit && (!ov || catEdit.match !== next.date || !ov.me.is_admin)) catEdit = null;
    if (!next.at_home) return show('cat', '');
    const me = ov && ov.me, c = ov && ov.catering.find(x => x.match === next.date);
    const give = me && me.is_admin ? `<button class="lnk" data-ca="${catEdit ? 'close' : 'open'}" aria-expanded="${!!catEdit}" aria-label="${catEdit ? 'Zavřít přidělení občerstvení' : 'Přidělit občerstvení hráči'}">${catEdit ? 'Zavřít' : 'Přidělit'}</button>` : '';
    const btn = !me || catEdit ? '' : !c ? `<button class="b" data-cat="${me.id}">Beru to</button>` : c.player === me.id ? '<button class="b ghost" data-cat="">Zrušit</button>' : '';
    show('cat', `<div class="top"><h2 class="h">Občerstvení</h2>${give}</div>${noteHtml('cat')}
      <div class="pr"><span>Zajišťuje: <b>${!ov ? '…' : c ? E(c.name) : 'zatím nikdo'}</b></span>${btn}</div>${catEdit ? `<div class="rev" role="group" aria-label="Přidělení občerstvení">
        <label>Kdo občerstvení zajistí<select data-catsel><option value="">nikdo</option>${ov.players.map(p => `<option value="${p.id}" ${catEdit.p === p.id ? 'selected' : ''}>${E(dn(p))}</option>`).join('')}</select></label>
        <div class="seg end"><button class="b act" data-ca="save">Uložit</button><button class="b ghost" data-ca="close">Zrušit</button></div></div>` : ''}`);
  }

  // Stejně jako u účasti se změna promítne i do načteného přehledu.
  async function setCat(player) {
    const match = next.date, p = ov.players.find(x => x.id === player) || ov.me;
    await rpc('set_catering', { p_token: S.token, p_match: match, p_player: player });
    ov.catering = ov.catering.filter(c => c.match !== match).concat(player ? { match, player, name: dn(p) } : []);
  }

  async function catAction(b) {
    const a = b.dataset.ca, cur = (ov.catering.find(x => x.match === next.date) || {}).player || null;
    if (a === 'open') { catEdit = { match: next.date, p: ov.players.some(x => x.id === cur) ? cur : null }; return; }
    if (a === 'save' && catEdit.p !== cur) { await setCat(catEdit.p); announce(catEdit.p ? 'Občerstvení přiděleno.' : 'Občerstvení zrušeno.'); }
    catEdit = null;
  }

  const attForm = p => `<div class="rev ae" role="group" aria-label="Změna účasti: ${E(dn(p))}"><p>Účast hráče <b>${E(dn(p))}</b>:</p>
    <div class="seg opts">${['yes', 'no', 'maybe', ''].map(s => `<button data-ae="pick" data-p="${p.id}" data-s="${s}" class="${attEdit.s === s ? 'act' : ''}" aria-pressed="${attEdit.s === s}">${s ? ST[s] : NONE}</button>`).join('')}</div>
    <div class="seg end"><button class="b act" data-ae="save" data-p="${p.id}">Uložit</button><button class="b ghost" data-ae="close" data-p="${p.id}">Zrušit</button></div></div>`;

  // Uloží odpověď a promítne ji i do načteného přehledu, kdyby se ho hned potom nepovedlo obnovit.
  async function setAtt(player, status) {
    const match = next.date;
    await rpc('set_attendance', { p_token: S.token, p_match: match, p_status: status, p_player: player });
    ov.attendance = ov.attendance.filter(a => a.match !== match || a.player !== player).concat(status ? { match, player, status } : []);
  }

  async function attAction(b) {
    const a = b.dataset.ae, id = +b.dataset.p, p = ov.players.find(x => x.id === id);
    const cur = (ov.attendance.find(x => x.match === next.date && x.player === id) || {}).status || '';
    if (a === 'open') attEdit = { match: next.date, p: id, s: cur };
    else if (a === 'pick') attEdit.s = b.dataset.s;
    else if (a === 'close') attEdit = null;
    else {
      const s = attEdit.s;
      if (s !== cur) { await setAtt(id, s || null); announce(`Uloženo, ${dn(p)}: ${s ? ST[s] : NONE}.`); }
      attEdit = null;
    }
  }

  async function shareLineup() {
    const att = Object.fromEntries(ov.attendance.filter(a => a.match === next.date).map(a => [a.player, a.status]));
    const opp = next.at_home ? next.away.name : next.home.name;
    const who = s => ov.players.filter(p => (att[p.id] || null) === s).map(dn).join(', ') || '–';
    const text = `Vlci – ${opp}, ${dateCz(next.date)} v ${next.time}, ${next.place.name}\nHraje: ${who('yes')}\nMožná: ${who('maybe')}\nNehraje: ${who('no')}\nBez odpovědi: ${who(null)}`;
    if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    await navigator.clipboard.writeText(text);
    say('att', 'Sestava zkopírována, stačí ji vložit do WhatsAppu.', true);
  }

  /* ---------- karta Trénink: termíny zadává správce, každý vidí a mění jen svou účast, k tomu celkový počet ---------- */
  async function renderTr() {
    if (!configured()) return show('tr', HEAD.tr + '<p class="dim">Připravujeme.</p>');
    try {
      if (!S) {
        const form = await loginForm('tr');
        if (!note.text && boxes.tr.querySelector('[data-f=login]')) return;   // pozdě načtený rozpis nesmí smazat rozepsaný PIN
        return show('tr', `${HEAD.tr}<p class="dim">Tréninky vidí jen přihlášení hráči.</p>${noteHtml('tr')}${form}`);
      }
      if (S.must_change) return show('tr', `${HEAD.tr}<p class="dim">Nejdřív si změň dočasný PIN.</p><a class="b" href="#profil">Změnit PIN</a>`);
      trs = await rpc('training_list', { p_token: S.token }); trView();
    } catch (e) { await authFail(e, 'tr'); }
  }

  function trForm(t) {
    const last = trs[trs.length - 1];                      // nový trénink bývá na stejném místě a ve stejný čas jako ten poslední
    return `<form data-f="training" data-id="${t ? t.id : ''}" class="rev">
      <div class="two">${field('date', 'Datum', t && t.date, `type="date" min="${today()}" required`)}${field('time', 'Čas', t ? t.time : last ? last.time : '18:00', 'type="time" required')}</div>
      ${field('place', 'Místo', t ? t.place : last && last.place, 'maxlength="120" placeholder="např. název hospody, adresa" required')}
      ${t && t.count ? '<p class="dim">Když změníš datum, přihlášení se smažou a hráči se přihlásí znovu.</p>' : ''}
      <div class="seg"><button class="b act">${t ? 'Uložit trénink' : 'Přidat trénink'}</button><button type="button" class="b ghost" data-tr="close" data-id="${t ? t.id : ''}">Zrušit</button></div>
      ${t ? `<button type="button" class="lnk" data-tr="ask" data-id="${t.id}">Smazat trénink</button>` : ''}</form>`;
  }

  function trView() {
    const rows = trs.map(t => {
      const inIt = t.mine, n = t.count, name = term(t.date, t.time);
      const body = trEdit === t.id ? trForm(t) : trAsk === t.id
        ? `<div class="rev" role="alertdialog" aria-label="Potvrzení"><p>Smazat trénink ${E(name)}?${n ? ` Přihlášení (${n}) se smažou s ním.` : ''}</p><div class="seg">
            <button class="act" data-tr="del" data-id="${t.id}">Smazat</button><button data-tr="close" data-id="${t.id}">Zrušit</button></div></div>`
        : `<p>${inIt ? 'Jdeš na trénink' : 'Zatím nejdeš'} · Přihlášených: <b>${n}</b></p>
          <div class="seg"><button class="b ${inIt ? 'ghost' : 'act'}" data-tr="${inIt ? 'out' : 'in'}" data-id="${t.id}" aria-label="${inIt ? 'Odhlásit z tréninku' : 'Přihlásit na trénink'} ${E(name)}">${inIt ? 'Odhlásit z tréninku' : 'Přihlásit na trénink'}</button></div>`;
      return `<div class="tr"><div class="top"><span><b>${E(name)}</b><br><span class="dim">${place({ place: { name: t.place } })}</span></span>
        ${isAdmin() && trEdit !== t.id && trAsk !== t.id ? `<button class="lnk" data-tr="edit" data-id="${t.id}" aria-label="Upravit trénink ${E(name)}">Upravit</button>` : ''}</div>${body}</div>`;
    }).join('');
    const add = !isAdmin() ? '' : trEdit === 'new' ? trForm(null) : '<button class="b ghost" data-tr="new" data-id="">+ Přidat trénink</button>';
    show('tr', `${HEAD.tr}${noteHtml('tr')}${add}${rows || `<p class="dim">Zatím není vypsaný žádný trénink.${isAdmin() ? '' : ' Jakmile ho správce přidá, přihlásíš se tady.'}</p>`}`);
  }

  async function trAction(b) {
    const a = b.dataset.tr, id = +b.dataset.id || null;
    if (a === 'new' || a === 'edit') { trEdit = id || 'new'; trAsk = null; return; }
    if (a === 'ask') { trAsk = id; trEdit = null; return; }
    if (a === 'close') { trEdit = trAsk = null; return; }
    if (a === 'del') { trAsk = null; await rpc('admin_delete_training', { p_token: S.token, p_id: id }); say('tr', 'Trénink smazán.', true); return; }
    await rpc('set_training', { p_token: S.token, p_training: id, p_in: a === 'in' });
    announce(a === 'in' ? 'Přihlášeno na trénink.' : 'Odhlášeno z tréninku.');
  }

  /* ---------- karta Statistiky: docházka ---------- */
  async function renderStats() {
    if (!configured()) return show('stats', HEAD.stats + '<p class="dim">Připravujeme.</p>');
    if (!S) return show('stats', HEAD.stats + '<p class="dim">Statistiky docházky vidí přihlášení hráči.</p><a class="b" href="#profil">Přihlásit se</a>');
    if (S.must_change) return show('stats', HEAD.stats + '<p class="dim">Nejdřív si změň dočasný PIN.</p><a class="b" href="#profil">Změnit PIN</a>');
    try {
      const r = await rpc('attendance_stats', { p_token: S.token }), m = r.matches;
      if (!m) return show('stats', HEAD.stats + '<p class="dim">Statistiky se začnou počítat po prvním odehraném zápase, u kterého se vyplňovala docházka.</p>');
      const list = r.players.map(p => ({ ...p, none: m - p.yes - p.no - p.maybe, pct: Math.round(100 * p.yes / m) })).sort((a, b) => b.pct - a.pct || dn(a).localeCompare(dn(b), 'cs'));
      show('stats', `${HEAD.stats}<p class="dim">Počítá se potvrzená účast u ${m} odehraných zápasů, ne to, kdo skutečně nastoupil.</p>` +
        list.map(p => `<div class="st"><div class="top"><b>${E(dn(p))}</b><span>${p.yes}/${m} · ${p.pct} %</span></div>
          <div class="bar" role="img" aria-label="${p.pct} %"><i style="width:${p.pct}%"></i></div>
          <small class="dim">Nehraje ${p.no} · Možná ${p.maybe} · Bez odpovědi ${p.none}</small></div>`).join(''));
    } catch (e) { await authFail(e, 'stats'); }
  }

  /* ---------- karta Profil: přihlášení, přezdívka, PIN ---------- */
  async function renderProf() {
    if (!configured()) return show('prof', HEAD.prof + '<p class="dim">Připravujeme.</p>');
    try {
      if (!S) return show('prof', `${HEAD.prof}<p class="dim">Přihlas se svým jménem a PINem.</p>${noteHtml('prof')}${await loginForm('prof')}`);
      if (S.must_change || view === 'pin') return pinView();
      profileView();
    } catch (e) { await authFail(e, 'prof'); }
  }

  function profileView() {
    show('prof', `${HEAD.prof}<div class="top"><b>${E(S.name)}</b>${S.is_admin ? '<span class="chip">správce</span>' : ''}</div><p class="dim">Jméno jako na soupisce mění správce.</p>${noteHtml('prof')}
      <form data-f="nick"><label>Přezdívka (zobrazuje se v docházce)<input name="nick" maxlength="24" value="${E(S.nickname || '')}" placeholder="např. Vlk"></label>
      <button class="b">Uložit přezdívku</button></form>
      <div class="seg"><button class="b ghost" data-v="pin">Změnit PIN</button><button class="b ghost" data-v="out">Odhlásit</button></div>
      <p class="dim"><a href="#verze">Verze a změny</a></p>`);
  }

  function pinView() {
    const forced = S.must_change, f = (n, l, ac) => `<label>${l}<input name="${n}" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="${ac}" required></label>`;
    show('prof', `${HEAD.prof}<h3 class="h sm">Změna PINu</h3><p class="dim">${forced ? 'Přihlásil ses dočasným PINem od kapitána. Než budeš pokračovat, zvol si vlastní 6místný PIN.' : 'Zvol nový 6místný PIN.'}</p>${noteHtml('prof')}
      <form data-f="pin">${forced && loginPin ? '' : f('old', forced ? 'Dočasný PIN od kapitána' : 'Dosavadní PIN', 'current-password')}${f('n1', 'Nový PIN', 'new-password')}${f('n2', 'Nový PIN znovu', 'new-password')}
      <button class="b">Uložit PIN</button>${forced ? '<button type="button" class="b ghost" data-v="out">Odhlásit</button>' : '<button type="button" class="b ghost" data-v="back">Zpět</button>'}</form>`);
  }

  /* ---------- karta Správa (jen správci): zápasy, liga, hráči ---------- */
  async function renderAdm() {
    if (!configured()) return show('adm', HEAD.adm + '<p class="dim">Připravujeme.</p>');
    if (!isAdmin()) return show('adm', HEAD.adm + '<p class="dim">Tuhle část vidí jen správci týmu.</p><a class="b" href="#profil">Přejít na profil</a>');
    try {
      const body = sec === 'hraci' ? (adm = await rpc('admin_players', { p_token: S.token }), playersView()) : !data ? '<p class="dim">Načítám…</p>'
        : !data.managed ? '<p class="dim">Nastavení ligy a zápasů se nepodařilo načíst z databáze.</p><button class="b" data-v="retry">Zkusit znovu</button>'
        : sec === 'liga' ? leaguesView() : fixturesView();
      show('adm', `${HEAD.adm}<div class="seg big">${[['zapasy', 'Zápasy'], ['liga', 'Liga'], ['hraci', 'Hráči']].map(([k, l]) =>
        `<button data-sec="${k}" class="${sec === k ? 'act' : ''}" aria-pressed="${sec === k}">${l}</button>`).join('')}</div>${noteHtml('adm')}${body}`);
    } catch (e) { await authFail(e, 'adm'); }
  }

  const isOn = (o, kind, id) => o && o.kind === kind && o.id === id;
  const field = (name, label, value, attrs = '', hint = '') => `<label>${label}<input name="${name}" value="${E(value ?? '')}" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
  const confirmHtml = (q, yes, act, id) => `<div class="rev" role="alertdialog" aria-label="Potvrzení"><p>${E(q)}</p><div class="seg">
    <button class="act" data-do="${act}" data-id="${id}" data-ok="1">${yes}</button><button data-do="close" data-id="${id}">Zrušit</button></div></div>`;
  const formEnd = yes => `<div class="seg"><button class="b act">${yes}</button><button type="button" class="b ghost" data-do="close">Zrušit</button></div>`;
  // Přijme celý odkaz ze sipky.org i samotné číslo.
  const sipkyNum = (text, key) => {
    const t = text.trim(); if (!t) return null;
    const m = new RegExp(`[?&;]${key}=(\\d{1,9})(?!\\d)`).exec(t) || /^(\d{1,9})$/.exec(t);
    if (!m) throw new Error('bad_number');
    return +m[1];
  };

  /* zápasy: rozpis ze sipky.org, přes něj úpravy správce */
  const today = () => new Date().toLocaleDateString('sv-SE');
  const mid = m => m.fixture ? 'f' + m.fixture.id : `s${m.round}-${m.home.id}-${m.away.id}`;
  const opp = m => (m.at_home ? m.away : m.home).name;
  const allMatches = () => [...data.undated, ...data.next_matches];
  const DAY = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
  const term = (iso, time) => `${DAY[new Date(iso + 'T12:00').getDay()]} ${dateCz(iso)} · ${time}`;

  function matchForm(m) {
    const names = data.standings.map(t => t.name).filter(n => n !== data.team.name);
    return `<form data-f="match" data-id="${m ? mid(m) : ''}" class="rev">
      ${field('opponent', 'Soupeř', m && opp(m), 'maxlength="80" list="teams" autocomplete="off" required')}<datalist id="teams">${names.map(n => `<option value="${E(n)}">`).join('')}</datalist>
      <div class="two">${field('date', 'Datum', m && m.date, `type="date" ${m && !m.date ? '' : 'required'}`)}${field('time', 'Čas', m ? m.time : '15:00', 'type="time" required')}</div>
      <div class="two"><label>Hrajeme<select name="home"><option value="1">doma</option><option value="" ${m && !m.at_home ? 'selected' : ''}>venku</option></select></label>
      ${field('round', 'Kolo', m && m.round || '', 'type="number" min="1" max="99" inputmode="numeric"')}</div>
      ${field('place', 'Hrací místo', m && m.place.name, 'maxlength="120"')}
      ${field('match', 'Utkání na sipky.org (nepovinné)', m && m.match_id, 'autocomplete="off"', 'Vlož odkaz na utkání, nebo jen jeho číslo.')}
      ${m && m.date ? '<p class="dim">Když změníš datum, odpovědi v docházce na původní den se smažou.</p>' : ''}
      ${formEnd(m ? 'Uložit zápas' : 'Přidat zápas')}</form>`;
  }

  function moveForm(m) {
    return `<form data-f="move" data-id="${mid(m)}" class="rev">
      <div class="two">${field('date', 'Nový termín', '', 'type="date" required')}${field('time', 'Čas', m.time, 'type="time" required')}</div>
      ${m.date ? '<label class="chk"><input type="checkbox" name="unknown"> nový termín zatím není</label><p class="dim">Odpovědi v docházce na původní den se smažou, hráči se vyjádří znovu. Občerstvení se přesune na nový termín, bez termínu se zruší.</p>' : ''}
      ${formEnd(m.date ? 'Odložit zápas' : 'Uložit termín')}</form>`;
  }

  function fixturesView() {
    const row = m => {
      const id = mid(m), isOpen = open === id, f = m.fixture, src = m.src;
      const differs = src && m.date && (src.date !== m.date || src.time !== m.time);
      const info = [m.round ? `${m.round}. kolo` : '', m.at_home ? 'doma' : 'venku', f ? (src ? 'upraveno' : 'přidáno ručně') : ''].filter(Boolean).join(' · ');
      const notes = [m.moved ? `Odloženo z ${dateCz(m.moved)}` : '', differs ? `Na sipky.org: ${term(src.date, src.time)}` : '',
        m.date && m.date < today() ? 'Po termínu, výsledek na sipky.org zatím není.' : ''].filter(Boolean);
      return `<div class="pr col"><div class="top wide"><span><b>${m.date ? term(m.date, m.time) : 'Termín zatím není'}</b><br>${E(opp(m))}<br><small class="dim">${info}${notes.map(n => `<br>${E(n)}`).join('')}</small></span>
        <button class="lnk" data-do="open" data-id="${id}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Zavřít' : 'Upravit'}: ${E(opp(m))}">${isOpen ? 'Zavřít' : 'Upravit'}</button></div>
        ${isOpen && !edit && !ask ? `<div class="seg"><button data-do="move" data-id="${id}">${m.date ? 'Odložit' : 'Zadat nový termín'}</button><button data-do="match" data-id="${id}">Upravit údaje</button>
          ${f ? `<button data-do="drop" data-id="${id}">${src ? 'Vrátit podle sipky.org' : 'Smazat zápas'}</button>` : ''}</div>` : ''}
        ${isOn(edit, 'match', id) ? matchForm(m) : ''}${isOn(edit, 'move', id) ? moveForm(m) : ''}
        ${isOn(ask, 'drop', id) ? confirmHtml(src ? `Zahodit úpravy a vrátit zápas na ${term(src.date, src.time)}?${src.date !== m.date ? ' Docházka na upravený termín se smaže.' : ''}` : `Smazat zápas proti ${opp(m)} i s jeho docházkou?`, src ? 'Vrátit' : 'Smazat', 'drop', id) : ''}</div>`;
    };
    const list = allMatches(), played = data.history.filter(h => data.league && h.league === data.league.id);
    return `<p class="dim">${data.league ? `${E(data.league.name)} · ${E(data.league.season)}. ` : ''}Zápasy se načítají ze sipky.org samy. Co tu změníš, má přednost.</p>
      ${isOn(edit, 'match', null) ? matchForm(null) : '<button class="b ghost" data-do="match" data-id="">+ Přidat zápas</button>'}
      <h3 class="h sm">Neodehrané (${list.length})</h3>${list.map(row).join('') || '<p class="dim">Žádný neodehraný zápas v rozpisu.</p>'}
      ${played.length ? `<h3 class="h sm">Odehrané (${played.length})</h3>${played.map(h => `<div class="pr"><span>${E(h.home.name)} – ${E(h.away.name)}<br><small class="dim">${dateCz(h.date)} · ${h.round}. kolo · ${h.at_home ? 'doma' : 'venku'}</small></span><b>${h.score[0]} : ${h.score[1]}</b></div>`).join('')}` : ''}`;
  }

  /* liga a sezona */
  function leagueForm(l) {
    const cur = l || data.leagues.find(x => x.is_current) || {};
    return `<form data-f="league" data-id="${l ? l.league_id : ''}" class="rev">
      ${field('league', 'Liga na sipky.org', l && l.league_id, 'autocomplete="off" required', 'Vlož odkaz na rozpis ligy, nebo jen číslo za „league=“.')}
      <div class="two">${field('name', 'Název ligy', l && l.name, 'maxlength="60" placeholder="2. liga F" required')}${field('season', 'Sezona', l && l.season, 'maxlength="7" placeholder="2027/28" required')}</div>
      ${field('team', 'Družstvo Vlci na sipky.org', cur.team_id, 'autocomplete="off" required', 'Odkaz na družstvo, nebo číslo za „league_team=“. V nové sezoně ho zkontroluj, může být jiné.')}
      ${l && l.is_current ? '' : `<label class="chk"><input type="checkbox" name="current" ${l ? '' : 'checked'}> nastavit jako aktuální ligu</label>`}
      ${formEnd(l ? 'Uložit ligu' : 'Přidat ligu')}</form>`;
  }

  function leaguesView() {
    const rows = data.leagues.map(l => {
      const id = String(l.league_id);
      return `<div class="pr col"><div class="top wide"><span><b>${E(l.name)}</b> · ${E(l.season)}<br><small class="dim">liga ${id} · družstvo ${l.team_id}</small></span>${l.is_current ? '<span class="chip on">aktuální</span>' : ''}</div>
        ${isOn(edit, 'league', id) ? leagueForm(l) : isOn(ask, 'current', id) ? confirmHtml(`Přepnout appku na ${l.name} ${l.season}? Všem se začne zobrazovat rozpis a tabulka této ligy.`, 'Přepnout', 'current', id)
          : `<div class="seg"><button data-do="league" data-id="${id}">Upravit</button>${l.is_current ? '' : `<button data-do="current" data-id="${id}">Nastavit jako aktuální</button>`}</div>`}</div>`;
    }).join('');
    return `<p class="dim">Podle aktuální ligy se stahuje rozpis, tabulka i výsledky. Historie starších sezon zůstává.</p>
      ${data.pending ? '<p class="ok" role="status">Data nové ligy se stáhnou při nejbližší aktualizaci, do 3 hodin.</p>' : ''}
      ${isOn(edit, 'league', null) ? leagueForm(null) : '<button class="b ghost" data-do="league" data-id="">+ Přidat ligu nebo sezonu</button>'}${rows}`;
  }

  const saveLeague = (old, l) => rpc('admin_save_league', { p_token: S.token, p_old: old, p_league: l.league_id, p_name: l.name, p_season: l.season, p_team: l.team_id, p_current: l.is_current });
  const saveFixture = (m, v, postpone = false) => rpc('admin_save_fixture', { p_token: S.token, p_id: m && m.fixture ? m.fixture.id : null, p_league: data.league.id,
    p_match: v.match_id, p_round: v.round, p_date: v.date || null, p_time: v.time, p_home: v.home, p_opponent: v.opponent, p_place: v.place, p_from: m && !m.fixture ? m.date : null, p_postpone: postpone });

  // Vrací true, když se změnila data na serveru a je potřeba načíst rozpis znovu.
  async function manage(b) {
    const a = b.dataset.do, id = b.dataset.id || null;
    if (a === 'close') { edit = ask = null; return false; }
    if (a === 'open') { open = open === id ? null : id; edit = ask = null; return false; }
    if (a === 'match' || a === 'move' || a === 'league') { edit = { kind: a, id }; ask = null; return false; }
    if (!b.dataset.ok) { ask = { kind: a, id }; edit = null; return false; }
    ask = null;
    if (a === 'current') { const l = data.leagues.find(x => String(x.league_id) === id); await saveLeague(l.league_id, { ...l, is_current: true }); say('adm', `Aktuální liga: ${l.name} ${l.season}.`, true); return true; }
    const m = allMatches().find(x => mid(x) === id);
    await rpc('admin_delete_fixture', { p_token: S.token, p_id: m.fixture.id, p_back: m.src ? m.src.date : null });
    open = null; say('adm', m.src ? 'Úpravy zahozeny, platí termín ze sipky.org.' : 'Zápas smazán.', true);
    return true;
  }

  async function submitManage(kind, f, v) {
    const id = f.dataset.id || null;
    if (kind === 'league') {
      const l = { league_id: sipkyNum(v('league'), 'league'), name: v('name').trim(), season: v('season').trim(), team_id: sipkyNum(v('team'), 'league_team'), is_current: !!f.elements.current?.checked };
      await saveLeague(id ? +id : null, l);
      say('adm', id ? 'Liga uložena.' : 'Liga přidána.', true);
    } else {
      const m = id ? allMatches().find(x => mid(x) === id) : null;
      if (kind === 'move') {
        const date = f.elements.unknown?.checked ? null : v('date');
        if (date && date === m.date && v('time') === m.time) throw new Error('same_date');
        await saveFixture(m, { match_id: m.match_id, round: m.round, date, time: v('time'), home: m.at_home, opponent: opp(m), place: m.place.name }, true);
        say('adm', date ? `Zápas proti ${opp(m)} se hraje ${term(date, v('time'))}.` : `Zápas proti ${opp(m)} je odložený bez termínu.`, true);
      } else {
        await saveFixture(m, { match_id: sipkyNum(v('match'), 'league_match'), round: +v('round') || 0, date: v('date'), time: v('time'), home: !!v('home'), opponent: v('opponent').trim(), place: v('place').trim() });
        say('adm', m ? 'Zápas uložen.' : 'Zápas přidán.', true);
      }
      open = null;
    }
    edit = null;
  }

  /* hráči */
  function playersView() {
    // Dočasný PIN se ukáže přímo v řádku hráče (ne nahoře, kde ho na mobilu nikdo neuvidí) a jen do zavření.
    const rv = () => `<div class="rev pinbox" tabindex="-1" role="status"><p>Dočasný PIN pro <b>${E(reveal.name)}</b>:</p><b class="pin">${E(reveal.pin)}</b>
      <p class="dim">Zobrazí se jen teď, pak už ho nikdo neuvidí. Po přihlášení si hráč musí nastavit vlastní PIN.</p>
      <div class="seg"><button class="b" data-adm="copy">Zkopírovat zprávu</button><button class="b ghost" data-adm="done">Hotovo</button></div></div>`;
    const add = addOpen ? `<form data-f="add" class="rev"><label>Nový hráč<input name="name" maxlength="60" placeholder="Jméno a příjmení" required></label>
      <label class="chk"><input type="checkbox" name="plays" checked> hraje v zápasech</label><div class="seg"><button class="b">Přidat a vygenerovat PIN</button><button type="button" class="b ghost" data-adm="add">Zrušit</button></div></form>`
      : '<button class="b ghost" data-adm="add">+ Přidat hráče</button>';
    const rows = adm.map(x => {
      const meta = [x.is_admin ? 'správce' : '', x.plays ? '' : 'nehraje', x.active ? '' : 'vyřazen', x.must_change ? 'čeká na změnu PINu' : ''].filter(Boolean).join(' · ');
      const isOpen = open === x.id;
      return `<div class="pr col"><div class="top wide"><span>${E(x.name)}${x.nickname ? ` „${E(x.nickname)}“` : ''}${meta ? ` <small class="dim">${meta}</small>` : ''}</span>
        <button class="lnk" data-adm="open" data-id="${x.id}" aria-expanded="${isOpen}">${isOpen ? 'Zavřít' : 'Upravit'}</button></div>
        ${isOpen ? `<div class="seg"><button data-adm="rename" data-id="${x.id}">Přejmenovat</button><button data-adm="plays" data-id="${x.id}">${x.plays ? 'Nehraje v zápasech' : 'Hraje v zápasech'}</button>
        <button data-adm="pin" data-id="${x.id}">Nový PIN</button><button data-adm="admin" data-id="${x.id}">${x.is_admin ? 'Odebrat správce' : 'Udělat správcem'}</button>
        <button data-adm="active" data-id="${x.id}">${x.active ? 'Vyřadit' : 'Vrátit do týmu'}</button></div>` : ''}
        ${ren === x.id ? `<form data-f="ren" data-id="${x.id}" class="rev ren"><label>Nové jméno<input name="name" maxlength="60" value="${E(x.name)}" required></label>
        <button class="b">Uložit</button><button type="button" class="b ghost" data-adm="cancel" data-id="${x.id}">Zrušit</button></form>` : ''}
        ${pend && pend.id === x.id ? confirmBox(pend.a, x) : ''}${reveal && reveal.id === x.id ? rv() : ''}</div>`;
    }).join('');
    return add + rows;
  }

  // Akce, které nejdou snadno vrátit, se potvrzují přímo v řádku hráče.
  const RISKY = {
    pin: x => [`${x.name}: vygenerovat nový PIN? Současný přestane platit a hráč bude odhlášen.`, 'Vygenerovat PIN'],
    admin: x => x.is_admin ? [`${x.name}: odebrat práva správce?`, 'Odebrat práva'] : [`${x.name}: udělat správcem? Bude moct spravovat hráče a PINy.`, 'Udělat správcem'],
    active: x => x.active ? [`${x.name}: vyřadit z týmu? Zmizí z docházky a bude odhlášen.`, 'Vyřadit'] : null
  };
  function confirmBox(a, x) {
    const [q, yes] = RISKY[a](x);
    return `<div class="rev" role="alertdialog" aria-label="Potvrzení"><p>${E(q)}</p><div class="seg">
      <button class="act" data-adm="${a}" data-id="${x.id}" data-ok="1">${yes}</button><button data-adm="cancel" data-id="${x.id}">Zrušit</button></div></div>`;
  }

  const mk = (id, name, pin) => ({ id, name, pin, text: `Ahoj ${name}, tvůj dočasný PIN do appky Vlků je ${pin}. Otevři ${location.origin}${location.pathname}, klepni vpravo nahoře na Profil (ikona postavy), vyber své jméno a přihlas se. Appka tě hned vyzve, ať si nastavíš vlastní PIN.` });

  async function adminAction(b) {
    const a = b.dataset.adm, id = +b.dataset.id, pl = adm.find(x => x.id === id);
    if (a === 'copy') { await navigator.clipboard.writeText(reveal.text); say('adm', 'Zpráva zkopírována, stačí ji vložit do WhatsAppu nebo SMS.', true); return; }
    if (a === 'done') { reveal = null; return; }
    if (a === 'add') { addOpen = !addOpen; return; }
    if (a === 'open') { open = open === id ? null : id; pend = null; ren = null; reveal = null; return; }
    if (a === 'cancel') { pend = null; ren = null; return; }
    if (a === 'rename') { ren = id; pend = null; return; }
    if (RISKY[a] && RISKY[a](pl) && !b.dataset.ok) { pend = { a, id }; return; }
    pend = null; ren = null;
    if (a === 'pin') { const r = await rpc('admin_reset_pin', { p_token: S.token, p_player: id }); reveal = mk(id, pl.name, r.pin); return; }
    const patch = a === 'active' ? { p_active: !pl.active } : a === 'plays' ? { p_plays: !pl.plays } : { p_is_admin: !pl.is_admin };
    await rpc('admin_update_player', { p_token: S.token, p_player: id, p_name: pl.name, p_active: pl.active, p_is_admin: pl.is_admin, p_plays: pl.plays, ...patch });
    players = null;
    say('adm', 'Uloženo.', true);
  }

  /* ---------- fokus: po překreslení karty vrátit kurzor na stejné tlačítko ---------- */
  const KEYS = ['att', 'ae', 's', 'p', 'cat', 'ca', 'adm', 'do', 'sec', 'tr', 'id', 'v', 'share'];
  const sel = b => 'button' + KEYS.filter(k => k in b.dataset && k !== 'ok').map(k => `[data-${k}="${CSS.escape(b.dataset[k])}"]`).join('');
  function refocus(box, s) {
    const el = boxes[box] && (boxes[box].querySelector(s) || boxes[box].querySelector('[role=alertdialog] button, .err, .ok'));
    if (el) { if (!el.matches('button')) el.tabIndex = -1; el.focus({ preventScroll: true }); }
  }

  // Po vygenerování PINu (nebo chybě) odscrollovat k výsledku, aby ho správce opravdu viděl.
  function showPin(box) {
    const el = boxes[box].querySelector('.pinbox') || boxes[box].querySelector('.err');
    if (!el) return;
    el.tabIndex = -1; el.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  }

  // Hláška po uložení je nahoře v kartě, z dlouhého rozpisu by nebyla vidět.
  function toNote() {
    const el = boxes.adm.querySelector('.err, .ok');
    if (el) { el.tabIndex = -1; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); }
  }

  /* ---------- události ---------- */
  const main = document.querySelector('main');

  main.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b || b.disabled || (b.closest('form') && b.getAttribute('type') !== 'button')) return;   // odeslání formulářů řeší událost submit
    const box = b.closest('#mine') ? 'me' : b.closest('#catering') ? 'cat' : b.closest('#attendance') ? 'att' : b.closest('#profile') ? 'prof' : b.closest('#stats') ? 'stats' : b.closest('#training') ? 'tr' : b.closest('#admin') ? 'adm' : null;
    if (!box) return;
    const s = sel(b), kb = e.detail === 0 || document.activeElement === b;   // klávesnice (detail 0) nebo tlačítko s fokusem, třeba ze čtečky
    note = { box: '', text: '' };
    if (!b.dataset.adm) { reveal = null; pend = null; }
    let changed = false;
    b.setAttribute('aria-busy', 'true'); b.disabled = true;
    try {
      if ('att' in b.dataset) { await setAtt(ov.me.id, b.dataset.att || null); announce(b.dataset.att ? `Uloženo: ${MY[b.dataset.att]}.` : 'Odpověď zrušena.'); }
      else if (b.dataset.ae) await attAction(b);
      else if ('cat' in b.dataset) { await setCat(b.dataset.cat ? +b.dataset.cat : null); announce(b.dataset.cat ? 'Občerstvení zajišťuješ ty.' : 'Občerstvení zrušeno.'); }
      else if (b.dataset.ca) await catAction(b);
      else if ('share' in b.dataset) await shareLineup();
      else if (b.dataset.v === 'out') { S = null; loginPin = null; view = 'main'; save(); }
      else if (b.dataset.v === 'retry') { if (box === 'adm') changed = true; }
      else if (b.dataset.sec) { sec = b.dataset.sec; open = edit = ask = ren = null; addOpen = false; }
      else if (b.dataset.tr) await trAction(b);
      else if (b.dataset.do) changed = await manage(b);
      else if (b.dataset.v) view = b.dataset.v === 'back' ? 'main' : b.dataset.v;
      else if (b.dataset.adm) await adminAction(b);
    } catch (err) { fail(box, err); }
    if (changed) await reload();
    else if (b.dataset.v === 'out' || b.dataset.v === 'retry') await renderAll();
    else if (b.dataset.ae && b.dataset.ae !== 'save') attView();
    else if (b.dataset.ca && b.dataset.ca !== 'save') catView();
    else if (box === 'att' || box === 'me' || box === 'cat') await renderAtt();
    else if (box === 'stats') await renderStats();
    else if (box === 'tr') await renderTr();
    else if (box === 'adm') { await renderAdm(); if (b.dataset.adm && b.dataset.ok) renderAtt(); }
    else await renderProf();
    const ri = b.dataset.adm === 'rename' && boxes.adm.querySelector('[data-f=ren] input');
    const first = edit && ['match', 'move', 'league'].includes(b.dataset.do) && boxes.adm.querySelector('form.rev input');
    if (box === 'tr' && b.dataset.tr) {
      const el = trEdit ? boxes.tr.querySelector('form input') : trAsk ? boxes.tr.querySelector('[role=alertdialog] button') : null;
      const swap = { in: 'out', out: 'in', close: b.dataset.id ? 'edit' : 'new' }[b.dataset.tr];   // tlačítko, které je teď na místě stisknutého
      if (el) el.focus();
      else if (note.text) refocus(box, '.err, .ok');
      else if (kb && swap) refocus(box, `[data-tr="${swap}"][data-id="${b.dataset.id}"]`);
    }
    else if (b.dataset.ae && !note.text) {
      if (b.dataset.ae === 'open') boxes.att.querySelector('.ae .act')?.focus({ preventScroll: true });
      else if (kb) refocus('att', b.dataset.ae === 'pick' ? s : `[data-ae="open"][data-p="${b.dataset.p}"]`);
      boxes.att.querySelector('.ae')?.scrollIntoView({ block: 'nearest' });
    }
    else if (box === 'cat' && !note.text) {
      if (catEdit) boxes.cat.querySelector('select')?.focus({ preventScroll: true });
      else if (kb) refocus('cat', b.dataset.ca ? '[data-ca=open]' : '[data-cat]');
    }
    else if (ri) { ri.focus(); ri.select(); }
    else if (first) first.focus();
    else if (ask && b.dataset.do) boxes.adm.querySelector('[role=alertdialog] button')?.focus();
    else if (changed) toNote();
    else if (b.dataset.adm === 'pin' && b.dataset.ok) showPin(box);
    else if (pend && b.dataset.adm) boxes.adm.querySelector('[role=alertdialog] button')?.focus();
    else if (b.dataset.att === '' && kb && !note.text) refocus('me', '[data-att]');
    else if (kb || note.text) refocus(box, b.dataset.adm === 'cancel' ? `[data-adm="open"][data-id="${b.dataset.id}"]` : s);
  });

  main.addEventListener('change', e => { if (catEdit && e.target.matches('[data-catsel]')) catEdit.p = +e.target.value || null; });   // uloží se až tlačítkem Uložit

  main.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.closest('#matches')) return;              // tréninkové zápasy řeší match.js
    const f = e.target, v = n => f.elements[n].value, kind = f.dataset.f;
    const box = f.closest('#mine') ? 'me' : f.closest('#admin') ? 'adm' : f.closest('#training') ? 'tr' : 'prof';
    const btn = f.querySelector('button:not([type=button])');
    if (btn) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; }
    note = { box: '', text: '' };
    let go = null;
    try {
      if (kind === 'login') {
        put('vlci_last', v('player'));
        const r = await rpc('login', { p_player: +v('player'), p_pin: v('pin') });
        if (r.error) say(box, MSG[r.error] || errText(new Error(r.error)));
        else { S = r; view = 'main'; save(); loginPin = S.must_change ? v('pin') : null; go = S.must_change ? '#profil' : box === 'prof' ? '#zapas' : null; announce('Přihlášeno.'); }
      } else if (kind === 'pin') {
        if (v('n1') !== v('n2')) say('prof', 'Nové PINy se neshodují.');
        else {
          const forced = S.must_change, old = f.elements.old ? v('old') : loginPin;
          await rpc('change_pin', { p_token: S.token, p_old: old, p_new: v('n1') });
          S.must_change = false; loginPin = null; view = 'main'; save(); say('prof', 'PIN změněn.', true); if (forced) go = '#zapas';
        }
      } else if (kind === 'nick') {
        const nick = v('nick').trim();
        await rpc('set_nickname', { p_token: S.token, p_nick: nick });
        S.nickname = nick; save(); players = null; say('prof', nick ? 'Přezdívka uložena.' : 'Přezdívka odstraněna.', true);
      } else if (kind === 'ren') {
        const pl = adm.find(x => x.id === +f.dataset.id), name = v('name').trim();
        if (name && name !== pl.name) {
          await rpc('admin_update_player', { p_token: S.token, p_player: pl.id, p_name: name, p_active: pl.active, p_is_admin: pl.is_admin, p_plays: pl.plays });
          players = null; say('adm', 'Jméno změněno.', true);
        }
        ren = null;
      } else if (kind === 'add') {
        const r = await rpc('admin_add_player', { p_token: S.token, p_name: v('name'), p_plays: f.elements.plays.checked });
        reveal = mk(r.id, v('name').trim(), r.pin); addOpen = false; players = null;
      } else if (kind === 'training') {
        await rpc('admin_save_training', { p_token: S.token, p_id: +f.dataset.id || null, p_date: v('date'), p_time: v('time'), p_place: v('place').trim() });
        say('tr', f.dataset.id ? 'Trénink uložen.' : 'Trénink přidán.', true); trEdit = null;
      } else if (kind === 'match' || kind === 'move' || kind === 'league') {
        await submitManage(kind, f, v);
        await reload(); return toNote();
      }
    } catch (err) {
      fail(box, err);
      if ((box === 'adm' && edit) || (box === 'tr' && trEdit)) {   // chyba u rozepsaného formuláře: nechat vyplněné hodnoty
        btn.removeAttribute('aria-busy'); btn.disabled = false;
        f.querySelector('.err')?.remove();
        btn.parentElement.insertAdjacentHTML('beforebegin', noteHtml(box));
        note = { box: '', text: '' };
        return;
      }
    }
    await renderAll();
    if (go) location.hash = go;
    else if (kind === 'add' && reveal) showPin('adm');
    else if (note.text) refocus(box, '.err, .ok');
  });

  document.addEventListener('vlci-tab', e => { tab = e.detail; if (attEdit || catEdit) { attEdit = catEdit = null; attView(); } if (tab === 'statistiky' && data) renderStats(); if (tab === 'sprava') { open = edit = ask = null; renderAdm(); } if (tab === 'trenink') { trEdit = trAsk = null; renderTr(); } });
  document.addEventListener('vlci-refresh', () => { players = null; });

  // „nový termín zatím není“ vypne pole s datem
  main.addEventListener('change', e => {
    if (e.target.name !== 'unknown') return;
    const d = e.target.form.elements.date; d.disabled = e.target.checked; if (e.target.checked) d.value = '';
  });

  // Pro match.js (tréninkové zápasy): stejné přihlášení, volání serveru i hlášky.
  window.VLCI_TEAM = { configured, rpc, errText, session: () => S,
    expired() { S = null; trEdit = trAsk = null; save(); say('prof', 'Přihlášení vypršelo, přihlas se znovu.'); return renderAll(); } };

  let drawn = Promise.resolve();
  const reload = async () => { await window.VLCI_RELOAD(); await drawn; };   // loadData vyvolá vlci-data → init
  function init() {
    data = window.VLCI_DATA;
    const t = today();
    next = (data.next_matches || []).find(m => m.date >= t);
    if (edit && tab === 'sprava') { syncNav(); drawn = Promise.all([renderAtt(), renderProf()]); return; }   // obnovení na pozadí nesmí smazat rozepsaný formulář
    drawn = renderAll();
  }
  if (window.VLCI_DATA) init(); else document.addEventListener('vlci-data', init);
  syncNav();
  if (tab === 'trenink') renderTr();                      // nečeká na rozpis zápasů
  if (!configured()) { renderProf(); renderStats(); }
})();
