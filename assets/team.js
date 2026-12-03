(() => {
  const C = window.VLCI || {};
  const configured = () => !!(C.supabaseUrl && C.supabaseKey);
  const boxes = { att: document.getElementById('attendance'), prof: document.getElementById('profile'), stats: document.getElementById('stats') };
  const E = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const dn = p => p.nickname || p.name;                 // zobrazované jméno: přezdívka, jinak jméno
  const MSG = {
    bad_login: 'Jméno a PIN k sobě nesedí.', locked: 'Příliš mnoho pokusů, zkus to za 15 minut.',
    bad_old: 'Dosavadní PIN nesedí.', same_pin: 'Nový PIN musí být jiný než ten dosavadní.',
    bad_pin_format: 'PIN musí mít přesně 6 číslic.', forbidden: 'Na tohle nemáš oprávnění.',
    taken: 'Občerstvení už zajišťuje někdo jiný.', self: 'Sám sobě tohle změnit nejde.', bad_nick: 'Přezdívka může mít nejvýše 24 znaků.',
    bad_name: 'Vyplň jméno.', must_change: 'Nejdřív si změň dočasný PIN.'
  };
  // Jeden slovník stavů docházky všude (vlastní tlačítka jsou v 1. osobě).
  const ST = { yes: 'Hraje', no: 'Nehraje', maybe: 'Možná' }, MY = { yes: 'Hraju', no: 'Nehraju', maybe: 'Možná' }, NONE = 'Bez odpovědi';
  const HEAD = { att: '<h2 class="h">Docházka a občerstvení</h2>', prof: '<h2 class="h">Profil</h2>', stats: '<h2 class="h">Statistiky docházky</h2>' };
  const HELP = '<p class="dim">Zapomněl jsi PIN? Napiš kapitánovi, vygeneruje ti nový.</p>';
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
  let S = JSON.parse(get('vlci_session') || 'null');
  let data, next, ov, adm, players = null, reveal = null, pend = null, open = null, ren = null, addOpen = false, loginPin = null;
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
    if (!r.ok) throw new Error(j.message || 'error');
    return j;
  }

  async function authFail(e, box) {
    if (e.message === 'not_logged_in') {
      S = null; save();
      say('prof', 'Přihlášení vypršelo, přihlas se znovu.');
      return renderAll();
    }
    fail(box, e);
    show(box, HEAD[box] + noteHtml(box) + '<button class="b" data-v="retry">Zkusit znovu</button>');
  }

  const renderAll = () => Promise.all([renderAtt(), renderProf(), tab === 'statistiky' ? renderStats() : null]);

  /* ---------- přihlašovací formulář (v Profilu i přímo v kartě Docházka) ---------- */
  async function loginForm(box) {
    players = players || await rpc('player_list');
    const last = get('vlci_last'), known = players.some(p => String(p.id) === last);
    return `<form data-f="login"><label>Jméno<select name="player" required><option value="" disabled ${known ? '' : 'selected'}>Vyber své jméno</option>${players.map(p => `<option value="${p.id}" ${String(p.id) === last ? 'selected' : ''}>${E(p.nickname ? `${p.nickname} (${p.name})` : p.name)}</option>`).join('')}</select></label>
      <label>PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="current-password" required></label>
      <button class="b">Přihlásit</button></form>${HELP}`;
  }

  /* ---------- karta Zápas: docházka a občerstvení ---------- */
  async function renderAtt() {
    if (!configured()) return show('att', HEAD.att + '<p class="dim">Připravujeme: každý hráč si zde potvrdí účast a u domácích zápasů se určí, kdo zajistí občerstvení.</p>');
    if (!next) return show('att', HEAD.att + '<p class="dim">Zatím není vypsaný další zápas.</p>');
    try {
      if (!S) return show('att', `${HEAD.att}<p class="dim">Přihlas se a potvrď, jestli v ${dateCz(next.date)} hraješ.</p>${noteHtml('att')}${await loginForm('att')}`);
      if (S.must_change) return show('att', `${HEAD.att}<p class="dim">Nejdřív si změň dočasný PIN.</p><a class="b" href="#profil">Změnit PIN</a>`);
      ov = await rpc('overview', { p_token: S.token }); attView();
    } catch (e) { await authFail(e, 'att'); }
  }

  const tag = st => `<span class="tag ${st || 'none'}">${st ? ST[st] : NONE}</span>`;

  function attView() {
    const me = ov.me, key = next.date, home = next.home.id === data.team.id;
    const att = Object.fromEntries(ov.attendance.filter(a => a.match === key).map(a => [a.player, a.status]));
    const cnt = s => ov.players.filter(p => att[p.id] === s).length;
    const none = ov.players.length - cnt('yes') - cnt('no') - cnt('maybe');
    const mySt = att[me.id], inTeam = ov.players.some(p => p.id === me.id);
    const mine = inTeam ? `<div class="you"><h3 class="h sm">Tvoje účast</h3><div class="seg big">${['yes', 'no', 'maybe'].map(s =>
      `<button data-att="${s}" data-p="${me.id}" class="${mySt === s ? 'act' : ''}" aria-pressed="${mySt === s}">${MY[s]}</button>`).join('')}</div></div>` : '';
    const rows = ov.players.filter(p => p.id !== me.id).map(p => {
      const st = att[p.id];
      const ctl = me.is_admin
        ? `<div class="seg">${['yes', 'no', 'maybe'].map(s => `<button data-att="${s}" data-p="${p.id}" class="${st === s ? 'act' : ''}" aria-pressed="${st === s}" aria-label="${E(dn(p))}: ${ST[s]}">${ST[s]}</button>`).join('')}</div>`
        : tag(st);
      return `<div class="pr"><span title="${E(p.name)}">${E(dn(p))}</span>${ctl}</div>`;
    }).join('');
    const c = ov.catering.find(x => x.match === key);
    const cat = home
      ? `<h3 class="h sm">Občerstvení</h3><div class="pr"><span>Zajišťuje: <b>${c ? E(c.name) : 'zatím nikdo'}</b></span>
          ${!c ? `<button class="b" data-cat="${me.id}">Beru to</button>` : c.player === me.id ? '<button class="b ghost" data-cat="">Zrušit</button>' : ''}</div>
        ${me.is_admin ? `<label class="dim">Přidělit (správce)<select data-catsel><option value="">nikdo</option>${ov.players.map(p => `<option value="${p.id}" ${c && c.player === p.id ? 'selected' : ''}>${E(dn(p))}</option>`).join('')}</select></label>` : ''}`
      : '<p class="dim">Venkovní zápas, občerstvení se neřeší.</p>';
    show('att', `${HEAD.att}${noteHtml('att')}${mine}<div class="top"><h3 class="h sm">Tým · ${dateCz(key)}</h3><button class="lnk" data-share>Sdílet sestavu</button></div>
      <p class="dim sum">Hraje ${cnt('yes')} · Nehraje ${cnt('no')} · Možná ${cnt('maybe')} · Bez odpovědi ${none}</p>${rows}${cat}`);
  }

  async function shareLineup() {
    const att = Object.fromEntries(ov.attendance.filter(a => a.match === next.date).map(a => [a.player, a.status]));
    const opp = next.home.id === data.team.id ? next.away.name : next.home.name;
    const who = s => ov.players.filter(p => (att[p.id] || null) === s).map(dn).join(', ') || '–';
    const text = `Vlci – ${opp}, ${dateCz(next.date)} v ${next.time}, ${next.place.name}\nHraje: ${who('yes')}\nMožná: ${who('maybe')}\nNehraje: ${who('no')}\nBez odpovědi: ${who(null)}`;
    if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    await navigator.clipboard.writeText(text);
    say('att', 'Sestava zkopírována, stačí ji vložit do WhatsAppu.', true);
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

  /* ---------- karta Profil: přihlášení, přezdívka, PIN, správa ---------- */
  async function renderProf() {
    if (!configured()) return show('prof', HEAD.prof + '<p class="dim">Připravujeme.</p>');
    try {
      if (!S) return show('prof', `${HEAD.prof}<p class="dim">Přihlas se svým jménem a PINem.</p>${noteHtml('prof')}${await loginForm('prof')}`);
      if (S.must_change || view === 'pin') return pinView();
      if (view === 'admin') { adm = await rpc('admin_players', { p_token: S.token }); return adminView(); }
      profileView();
    } catch (e) { await authFail(e, 'prof'); }
  }

  function profileView() {
    show('prof', `${HEAD.prof}<div class="top"><b>${E(S.name)}</b>${S.is_admin ? '<span class="chip">správce</span>' : ''}</div><p class="dim">Jméno jako na soupisce mění správce.</p>${noteHtml('prof')}
      <form data-f="nick"><label>Přezdívka (zobrazuje se v docházce)<input name="nick" maxlength="24" value="${E(S.nickname || '')}" placeholder="např. Vlk"></label>
      <button class="b">Uložit přezdívku</button></form>
      <div class="seg"><button class="b ghost" data-v="pin">Změnit PIN</button>${S.is_admin ? '<button class="b ghost" data-v="admin">Správa týmu</button>' : ''}<button class="b ghost" data-v="out">Odhlásit</button></div>
      <p class="dim"><a href="#verze">Verze a změny</a></p>`);
  }

  function pinView() {
    const forced = S.must_change, f = (n, l, ac) => `<label>${l}<input name="${n}" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="${ac}" required></label>`;
    show('prof', `${HEAD.prof}<h3 class="h sm">Změna PINu</h3><p class="dim">${forced ? 'Přihlásil ses dočasným PINem od kapitána. Než budeš pokračovat, zvol si vlastní 6místný PIN.' : 'Zvol nový 6místný PIN.'}</p>${noteHtml('prof')}
      <form data-f="pin">${forced && loginPin ? '' : f('old', forced ? 'Dočasný PIN od kapitána' : 'Dosavadní PIN', 'current-password')}${f('n1', 'Nový PIN', 'new-password')}${f('n2', 'Nový PIN znovu', 'new-password')}
      <button class="b">Uložit PIN</button>${forced ? '<button type="button" class="b ghost" data-v="out">Odhlásit</button>' : '<button type="button" class="b ghost" data-v="back">Zpět</button>'}</form>`);
  }

  function adminView() {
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
    show('prof', `<div class="top"><h2 class="h">Správa týmu</h2><button class="lnk tall" data-v="back">Zpět</button></div>${noteHtml('prof')}${add}${rows}`);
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

  const mk = (id, name, pin) => ({ id, name, pin, text: `Ahoj ${name}, tvůj dočasný PIN do appky Vlků je ${pin}. Otevři ${location.origin}${location.pathname}, v nabídce Profil vyber své jméno a přihlas se. Appka tě hned vyzve, ať si nastavíš vlastní PIN.` });

  async function adminAction(b) {
    const a = b.dataset.adm, id = +b.dataset.id, pl = adm.find(x => x.id === id);
    if (a === 'copy') { await navigator.clipboard.writeText(reveal.text); say('prof', 'Zpráva zkopírována, stačí ji vložit do WhatsAppu nebo SMS.', true); return; }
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
    say('prof', 'Uloženo.', true);
  }

  /* ---------- fokus: po překreslení karty vrátit kurzor na stejné tlačítko ---------- */
  const KEYS = ['att', 'p', 'cat', 'adm', 'id', 'v', 'share'];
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

  /* ---------- události ---------- */
  const main = document.querySelector('main');

  main.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b || b.disabled || (b.closest('form') && b.getAttribute('type') !== 'button')) return;   // odeslání formulářů řeší událost submit
    const box = b.closest('#attendance') ? 'att' : b.closest('#profile') ? 'prof' : b.closest('#stats') ? 'stats' : null;
    if (!box) return;
    const s = sel(b), kb = e.detail === 0;              // detail 0 = stisk z klávesnice
    note = { box: '', text: '' };
    if (!b.dataset.adm) { reveal = null; pend = null; }
    b.setAttribute('aria-busy', 'true'); b.disabled = true;
    try {
      if (b.dataset.att) { await rpc('set_attendance', { p_token: S.token, p_match: next.date, p_status: b.dataset.att, p_player: +b.dataset.p }); announce(+b.dataset.p === ov.me.id ? `Uloženo: ${MY[b.dataset.att]}.` : 'Účast uložena.'); }
      else if ('cat' in b.dataset) { await rpc('set_catering', { p_token: S.token, p_match: next.date, p_player: b.dataset.cat ? +b.dataset.cat : null }); announce(b.dataset.cat ? 'Občerstvení zajišťuješ ty.' : 'Občerstvení zrušeno.'); }
      else if ('share' in b.dataset) await shareLineup();
      else if (b.dataset.v === 'out') { S = null; loginPin = null; view = 'main'; save(); }
      else if (b.dataset.v === 'retry') {}
      else if (b.dataset.v) view = b.dataset.v === 'back' ? 'main' : b.dataset.v;
      else if (b.dataset.adm) await adminAction(b);
    } catch (err) { fail(box, err); }
    if (b.dataset.v === 'out' || b.dataset.v === 'retry') await renderAll();
    else if (box === 'att') await renderAtt();
    else if (box === 'stats') await renderStats();
    else { await renderProf(); if (b.dataset.adm && b.dataset.ok) renderAtt(); }
    const ri = b.dataset.adm === 'rename' && boxes.prof.querySelector('[data-f=ren] input');
    if (ri) { ri.focus(); ri.select(); }
    else if (b.dataset.adm === 'pin' && b.dataset.ok) showPin(box);
    else if (kb || note.text) refocus(box, b.dataset.adm === 'cancel' ? `[data-adm="open"][data-id="${b.dataset.id}"]` : s);
  });

  main.addEventListener('change', async e => {
    if (!e.target.matches('[data-catsel]')) return;
    note = { box: '', text: '' };
    try { await rpc('set_catering', { p_token: S.token, p_match: next.date, p_player: e.target.value ? +e.target.value : null }); announce('Občerstvení přiděleno.'); } catch (err) { fail('att', err); }
    await renderAtt();
    boxes.att.querySelector('[data-catsel]')?.focus();
  });

  main.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, v = n => f.elements[n].value, kind = f.dataset.f;
    const box = f.closest('#attendance') ? 'att' : 'prof';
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
          players = null; say('prof', 'Jméno změněno.', true);
        }
        ren = null;
      } else if (kind === 'add') {
        const r = await rpc('admin_add_player', { p_token: S.token, p_name: v('name'), p_plays: f.elements.plays.checked });
        reveal = mk(r.id, v('name').trim(), r.pin); addOpen = false; players = null;
      }
    } catch (err) { fail(box, err); }
    await renderAll();
    if (go) location.hash = go;
    else if (kind === 'add' && reveal) showPin('prof');
    else if (note.text) refocus(box, '.err, .ok');
  });

  document.addEventListener('vlci-tab', e => { tab = e.detail; if (tab === 'statistiky' && data) renderStats(); });
  document.addEventListener('vlci-refresh', () => { players = null; });

  function init() {
    data = window.VLCI_DATA;
    const today = new Date().toLocaleDateString('sv-SE');
    next = (data.next_matches || []).find(m => m.date >= today);
    renderAll();
  }
  if (window.VLCI_DATA) init(); else document.addEventListener('vlci-data', init);
  if (!configured()) { renderProf(); renderStats(); }
})();
