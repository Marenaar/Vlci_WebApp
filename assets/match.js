// Tréninkové zápasy (#zapasy): seznam, nový zápas, zadávání šipek a uložení. Počítání je v darts.js.
// Rozehraný zápas je jen v telefonu (vlci_game), do databáze jde jednou až po dohrání.
(() => {
  const T = window.VLCI_TEAM, D = window.DARTS, box = document.getElementById('matches');
  const E = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const store = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const announce = t => { const l = document.getElementById('live'); l.textContent = ''; setTimeout(() => { l.textContent = t; }, 50); };
  const HEAD = '<h2 class="h">Tréninkové zápasy</h2>';
  const GAMES = { 501: '501 Double Out', cricket_ct: 'Cricket Cut Throat' };
  const num = (n, d = 1) => n.toLocaleString('cs-CZ', { minimumFractionDigits: d, maximumFractionDigits: d });
  const day = iso => { const d = new Date(iso); return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`; };
  const goal = n => `na ${n} ${n === 1 ? 'vyhraný leg' : n < 5 ? 'vyhrané legy' : 'vyhraných legů'}`;
  const uuid = () => crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));

  let G = load('vlci_game');                               // rozehraný zápas { id, game, in, out, need, sets, by2, players, legs, open }
  let sets = load('vlci_sets') || false;                   // umí databáze sety? (před spuštěním setup.sql ne)
  let roster = load('vlci_roster') || [];
  let view = G && G.open ? 'play' : 'list';                // list / new / play / detail
  let list = [], more = false, det = null, set = null, mul = 1, ask = null, note = null;
  let shown = false, wake = null, loaded = false;

  const me = () => T.session();
  const persist = () => store('vlci_game', G);
  const noteHtml = () => note ? `<p class="${note.ok ? 'ok' : 'err'}" role="${note.ok ? 'status' : 'alert'}">${E(note.text)}</p>` : '';
  const confirmHtml = (q, yes, act) => `<div class="rev" role="alertdialog" aria-label="Potvrzení"><p>${E(q)}</p><div class="seg">
    <button class="act" data-m="${act}">${yes}</button><button data-m="no">Zrušit</button></div></div>`;

  /* ---------- stav rozehraného zápasu ---------- */
  const cur = () => G.legs[G.legs.length - 1];
  const state = l => D.leg(G, G.players.length, l.starter, l.darts);
  const score = (extra = []) => D.score(G, G.players.length, G.legs.filter(l => l.winner !== undefined).map(l => l.winner).concat(extra));
  const champion = () => score().champion;                 // -1 = ještě se hraje
  const wins = () => { const s = score(); return G.sets > 1 ? s.sets : s.total; };   // hlavní skóre: sety, bez setů legy
  const setLog = (log, on) => on > 1 ? `<p class="dim">Sety: ${log.map(l => l.join(':')).join(', ')}</p>` : '';

  /* ---------- displej při hře nezhasíná ---------- */
  async function awake() {
    const on = shown && view === 'play' && !document.hidden;
    try {
      if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      else if (!on && wake) await wake.release();
    } catch { wake = null; }
  }

  /* ---------- seznam ---------- */
  const pts = (m, p) => m.sets_to_win > 1 ? p.sets : p.legs;
  const scoreRow = m => m.players.map(p => `<span class="${pts(m, p) === Math.max(...m.players.map(x => pts(m, x))) ? 'win' : ''}">${E(p.name)}${p.guest ? ' <small class="dim">host</small>' : ''}</span><b>${pts(m, p)}</b>`).join('');

  function listView() {
    const running = G ? `<div class="rev"><p><b>${champion() < 0 ? 'Rozehraný zápas' : 'Neuložený zápas'}</b><br>${G.players.map((p, i) => `${E(p.name)} ${wins()[i]}`).join(' : ').replace(/ (\d+) : (.*) (\d+)$/, ' $1 : $3 $2')}<br><span class="dim">${GAMES[G.game]}</span></p>
      <div class="seg"><button class="act" data-m="resume">${champion() < 0 ? 'Pokračovat' : 'Dokončit uložení'}</button>${ask === 'drop' ? '' : '<button data-m="ask-drop">Zahodit</button>'}</div></div>
      ${ask === 'drop' ? confirmHtml('Zahodit zápas? Neuloží se a nepůjde vrátit.', 'Zahodit', 'drop') : ''}` : roster.length ? '<button class="b" data-m="new">Nový zápas</button>' : '';
    const rows = list.map(m => `<button class="mt" data-m="detail" data-id="${m.id}"><span class="mt-s">${scoreRow(m)}</span>
      <small class="dim">${day(m.played_at)} · ${GAMES[m.game]} · ${m.is_public ? 'vidí tým' : 'soukromý'}</small></button>`).join('');
    return `${HEAD}${noteHtml()}${running}${rows ? `<div class="mts">${rows}</div>` : !loaded ? '' : '<p class="dim">Zatím tu není žádný zápas. Uvidíš tu svoje zápasy a ty, které spoluhráči ukázali týmu.</p>'}
      ${more ? '<button class="b ghost" data-m="more">Načíst starší</button>' : ''}${rows ? '<a class="lnk" href="#hra">Statistiky z tréninku</a>' : ''}`;
  }

  async function openList() {
    if (!T.configured()) { box.innerHTML = HEAD + '<p class="dim">Připravujeme.</p>'; return; }
    if (!me() || me().must_change) {
      box.innerHTML = `${HEAD}${G ? '<p>Rozehraný zápas zůstal v telefonu. Po přihlášení můžeš pokračovat.</p>' : ''}<p class="dim">${me() ? 'Nejdřív si změň dočasný PIN.' : 'Tréninkové zápasy vidí jen přihlášení hráči.'}</p><a class="b" href="#profil">${me() ? 'Změnit PIN' : 'Přihlásit se'}</a>`;
      return;
    }
    try {
      const r = await T.rpc('practice_list', { p_token: me().token });
      loaded = true; list = r.matches; more = r.more; roster = r.players; sets = !!r.sets; store('vlci_roster', roster); store('vlci_sets', sets);
      if (view === 'list') draw();
    } catch (e) { if (view === 'list') await failed(e, true); }
  }

  async function failed(e, retry) {
    if (e.message === 'not_logged_in') { view = 'list'; if (G) { G.open = false; persist(); } await T.expired(); return render(); }
    if (!['bad_practice', 'not_found', 'no_fn'].includes(e.message)) console.error(e);
    note = { text: T.errText(e) };
    draw();
    if (retry && e.message !== 'no_fn') box.querySelector('.err').insertAdjacentHTML('beforeend', ' <button class="lnk" data-m="retry">Zkusit znovu</button>');
    note = null;
  }

  /* ---------- nový zápas ---------- */
  const dn = p => p.nickname || p.name;
  function newView() {
    const opt = (sel, not) => roster.filter(p => String(p.id) !== not).map(p => `<option value="${p.id}" ${String(p.id) === sel ? 'selected' : ''}>${E(dn(p))}</option>`).join('');
    const pick = (k, v, l) => `<button type="button" data-m="set" data-k="${k}" data-val="${v}" class="${String(set[k]) === String(v) ? 'act' : ''}" aria-pressed="${String(set[k]) === String(v)}">${E(l)}</button>`;
    const nm = i => { const v = set.p[i]; return v === 'guest' ? set.guest.trim() || 'Host' : v ? dn(roster.find(p => String(p.id) === v) || {}) : `Hráč ${i + 1}`; };
    return `<h2 class="h">Nový zápas</h2>${noteHtml()}<form>
      <label>Hráč 1<select name="p0" required><option value="">Vyber hráče</option>${opt(set.p[0], set.p[1])}</select></label>
      <label>Hráč 2<select name="p1" required><option value="">Vyber hráče</option><option value="guest" ${set.p[1] === 'guest' ? 'selected' : ''}>Host mimo tým</option>${opt(set.p[1], set.p[0])}</select></label>
      ${set.p[1] === 'guest' ? `<label>Jméno hosta<input name="guest" maxlength="24" autocomplete="off" value="${E(set.guest)}" required></label>` : ''}
      <fieldset><legend>Hra</legend><div class="seg two">${Object.keys(GAMES).map(g => pick('game', g, GAMES[g])).join('')}</div></fieldset>
      ${sets ? `<fieldset><legend>Setů k výhře</legend><div class="seg five">${[1, 2, 3, 4, 5].map(n => pick('sets', n, n === 1 ? 'Bez setů' : n)).join('')}</div></fieldset>`
        : '<p class="dim">Sety a rozdíl dvou legů čekají na aktualizaci databáze. Správce musí v Supabase znovu spustit soubor setup.sql.</p>'}
      <fieldset><legend>${set.sets > 1 ? 'Legů k výhře setu' : 'Legů k výhře'}</legend><div class="seg five">${[1, 2, 3, 4, 5].map(n => pick('need', n, n)).join('')}</div></fieldset>
      ${sets && set.need > 1 ? `<fieldset><legend>Za stavu ${set.need - 1}:${set.need - 1} na legy</legend><div class="seg two">${pick('by2', 0, 'Rozhodne další leg')}${pick('by2', 1, 'Rozdíl 2 legů')}</div></fieldset>` : ''}
      <fieldset><legend>Kdo začíná první leg</legend><div class="seg two">${[0, 1].map(i => pick('first', i, nm(i))).join('')}</div></fieldset>
      <div class="seg"><button class="b act">Začít zápas</button><button type="button" class="b ghost" data-m="list">Zrušit</button></div></form>`;
  }

  function start() {
    const players = set.p.map(v => v === 'guest' ? { guest: true, name: set.guest.trim() } : { id: +v, name: dn(roster.find(p => String(p.id) === v)) });
    if (players.some(p => !p.name)) { note = { text: 'Vyplň jméno hosta.' }; return draw(); }
    G = { id: uuid(), game: set.game, in: 'single', out: 'double', need: set.need, sets: set.sets, by2: !!set.by2 && set.need > 1, players, legs: [{ starter: set.first, darts: [] }], open: true };
    mul = 1; view = 'play'; persist(); draw(); scrollTo(0, 0);
  }

  /* ---------- hra ---------- */
  const MARK = ['', '<path d="M5 19 19 5"/>', '<path d="M5 19 19 5M5 5l14 14"/>', '<path d="M7 17 17 7M7 7l10 10"/><circle cx="12" cy="12" r="9.5"/>'];
  const mark = n => `<svg viewBox="0 0 24 24" role="img" aria-label="${n === 3 ? 'zavřeno' : n + ' ze 3'}">${MARK[n]}</svg>`;

  function playView() {
    if (champion() >= 0) return endView();
    const X = G.game === '501', s = state(cur()), sc = score(), w = sc.legs, st = D.stats(G, G.players.length, G.legs);
    const won = s.winner !== null, turn = won ? s.winner : s.turn;
    const last = i => { const v = s.visits.filter(x => x.p === i).pop(); return !v ? '' : v.bust ? 'přehozeno' : X ? `naposledy ${v.score}` : `naposledy ${v.marks} zás.`; };
    const side = (p, i) => `<div class="pl ${i === turn ? 'on' : ''}" ${i === turn ? 'aria-current="true"' : ''}>
      <div class="pl-n"><span>${E(p.name)}</span>${G.sets > 1 ? '' : `<b aria-label="Vyhrané legy: ${w[i]}">${w[i]}</b>`}</div>
      <div class="pl-m"><div class="pl-r">${X ? s.rem[i] : s.pts[i]}</div>${G.sets > 1 ? `<div class="pl-s">Sety <b>${sc.sets[i]}</b><br>Legy <b>${w[i]}</b></div>` : ''}</div>
      <small>${X ? 'Průměr' : 'Zásahy na kolo'} ${num(D.avg(st[i]), X ? 1 : 2)}<br>${last(i) || '&nbsp;'}</small></div>`;
    const darts = s.cur, sum = X ? darts.reduce((a, d) => a + D.value(d), 0) : null;
    const f = X && !won && s.opened[turn] ? D.finish(s.rem[turn], 3 - darts.length, G.out) : null;
    const hint = !X || won ? '' : `<p class="fin">${!f ? '' : f.setup ? `Připrav si <b>${D.label(f.darts[0])}</b>, zbude D${f.rest / 2}` : `Zavři <b>${f.darts.map(D.label).join(' · ')}</b>`}</p>`;
    const board = X ? hint : `<div class="ck">${D.TARGETS.map((t, k) => `<div>${mark(s.marks[0][k])}<span>${t === 25 ? 'Střed' : t}</span>${mark(s.marks[1][k])}</div>`).join('')}</div>`;
    const key = f => { const code = mul * 100 + f, off = f === 25 && mul === 3; return `<button data-m="dart" data-d="${code}" ${off ? 'disabled' : ''} aria-label="${['', 'Single', 'Double', 'Triple'][mul]} ${f === 25 ? 'střed' : f}">${off ? '–' : D.label(code)}</button>`; };
    const undo = `<button data-m="undo" ${G.legs.length > 1 || cur().darts.length ? '' : 'disabled'}>Zpět</button>`;
    const after = won ? score([s.winner]) : null, setWon = won && G.sets > 1 && after.log.length > sc.log.length;
    const pad = won ? `<div class="rev"><p><b>${setWon ? `Leg i ${after.log.length}. set` : 'Leg'} vyhrává ${E(G.players[s.winner].name)}.</b>${after.champion < 0 ? `<br>${G.sets > 1 ? `Sety ${after.sets.join(':')}${setWon ? '' : `, legy ${after.legs.join(':')}`}` : `Stav ${after.legs.join(':')}`}` : ''}</p><div class="seg"><button class="act" data-m="next">${after.champion >= 0 ? 'Ukončit zápas' : setWon ? 'Další set' : 'Další leg'}</button><button data-m="undo">Vrátit šipku</button></div></div>`
      : `<div class="mul" role="group" aria-label="Násobek">${[[1, 'Single'], [2, 'Double'], [3, 'Triple']].map(([m, l]) => `<button data-m="mul" data-n="${m}" class="${mul === m ? 'act' : ''}" aria-pressed="${mul === m}">${l}</button>`).join('')}</div>
      <div class="pad ${X ? '' : 'c'}">${(X ? Array.from({ length: 20 }, (_, i) => i + 1) : D.TARGETS.slice(0, 6)).map(key).join('')}${key(25)}<button data-m="dart" data-d="0">Mimo</button>${undo}</div>`;
    return `<div class="top bar-t"><span class="dim">${GAMES[G.game]} · ${G.sets > 1 ? `${sc.log.length + 1}. set, ${sc.legs.reduce((a, b) => a + b, 1)}. leg` : `${G.legs.length}. leg, ${goal(G.need)}`}</span><button class="lnk" data-m="pause">Přerušit</button></div>
      <div class="pls">${G.players.map(side).join('')}</div>
      <div class="vis" aria-label="Aktuální nához">${[0, 1, 2].map(i => `<span class="${i < darts.length ? 'in' : ''}">${i < darts.length ? D.label(darts[i]) : ''}</span>`).join('')}${X ? `<b>${sum}</b>` : ''}</div>
      ${board}${pad}`;
  }

  function throwDart(d) {
    const l = cur(), before = state(l);
    if (before.winner !== null) return;
    l.darts.push(d); mul = 1; persist();
    const s = state(l), who = G.players[before.turn].name, X = G.game === '501';
    if (s.winner !== null) announce(`Leg vyhrává ${G.players[s.winner].name}.`);
    else if (s.visits.length > before.visits.length) {
      const v = s.visits[s.visits.length - 1];
      announce(`${who}: ${v.bust ? 'přehozeno' : X ? v.score : 'zásahy ' + v.marks}${X ? `, zbývá ${s.rem[before.turn]}` : ''}. Hází ${G.players[s.turn].name}.`);
    } else announce(D.label(d));
  }

  function undo() {
    mul = 1;
    if (!cur().darts.length && G.legs.length > 1) G.legs.pop();
    delete cur().winner;
    const d = cur().darts.pop();
    persist();
    if (d !== undefined) announce(`Vráceno: ${D.label(d)}.`);
  }

  function nextLeg() {
    const l = cur(), s = state(l);
    if (s.winner === null) return;
    l.winner = s.winner;
    const sc = score(), n = G.players.length;                // začátek se střídá po legách a každý set začíná jiný hráč
    if (sc.champion < 0) G.legs.push({ starter: (G.legs[0].starter + sc.log.length + sc.legs.reduce((a, b) => a + b, 0)) % n, darts: [] });
    else G.at = new Date().toISOString();
    persist();
  }

  /* ---------- souhrn ---------- */
  // Souhrn má počty „tolik a víc“ (s95 zahrnuje i s133 a s170), ukazuje se každý nához jen v nejvyšší kategorii.
  function statTable(game, names, st, head = []) {
    const pct = o => o.tries ? `${Math.round(100 * o.hits / o.tries)}\u00a0% (${o.hits}/${o.tries})` : '–';
    const rows = head.concat(game === '501' ? [['Průměr na 3 šipky', o => num(D.avg(o))], ['Nejvyšší nához', o => o.best], ['95+ / 133+ / 170+', o => `${o.s95 - o.s133} / ${o.s133 - o.s170} / ${o.s170}`],
      ['Nejvyšší zavření', o => o.checkout || '–'], ['Úspěšnost na double', pct], ['Nejlepší leg (šipek)', o => o.leg || '–']]
      : [['Zásahy na kolo', o => num(D.avg(o), 2)], ['Nejlepší nához (zásahů)', o => o.best], ['Hozených šipek', o => o.darts]]);
    return `<table class="stt"><thead><tr><td></td>${names.map(n => `<th scope="col">${E(n)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([l, f]) => `<tr><th scope="row">${l}</th>${st.map(o => `<td>${f(o)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function endView() {
    const w = wins(), names = G.players.map(p => p.name);
    return `<h2 class="h">Konec zápasu</h2>${noteHtml()}<div class="mt-s big">${G.players.map((p, i) => `<span class="${i === champion() ? 'win' : ''}">${E(p.name)}</span><b>${w[i]}</b>`).join('')}</div>${setLog(score().log, G.sets)}
      ${statTable(G.game, names, D.stats(G, names.length, G.legs))}
      <label class="chk"><input type="checkbox" name="public" ${G.pub ? 'checked' : ''}> Ukázat zápas celému týmu</label>
      <p class="dim">Jinak ho uvidí jen hráči zápasu a ten, kdo ho uložil. Změnit to jde i později.</p>
      <div class="seg"><button class="b act" data-m="save">Uložit zápas</button><button class="b ghost" data-m="undo">Vrátit šipku</button></div>
      ${ask === 'drop' ? confirmHtml('Zahodit zápas? Neuloží se a nepůjde vrátit.', 'Zahodit', 'drop') : '<button class="lnk" data-m="ask-drop">Zahodit bez uložení</button>'}`;
  }

  async function saveGame() {
    const st = D.stats(G, G.players.length, G.legs);
    await T.rpc('save_practice', { p_token: me() ? me().token : null, p_match: { client_id: G.id, played_at: G.at, game: G.game, in: G.in, out: G.out, legs_to_win: G.need, sets_to_win: G.sets || 1, by_two: !!G.by2, is_public: !!G.pub,
      players: G.players.map((p, i) => ({ ...(p.guest ? { guest: p.name } : { id: p.id }), stats: st[i] })),
      legs: G.legs.map(l => ({ starter: l.starter, winner: l.winner, darts: l.darts })) } });
    G = null; persist(); view = 'list'; note = { text: 'Zápas uložen.', ok: true };
  }

  /* ---------- uložený zápas ---------- */
  function detailView() {
    const m = det.match, names = m.players.map(p => p.name), rules = { need: m.legs_to_win, sets: m.sets_to_win, by2: m.by_two };
    const upTo = k => D.score(rules, names.length, det.legs.slice(0, k).map(l => l.winner));
    const legName = i => { const s = upTo(i); return m.sets_to_win > 1 ? `Set ${s.log.length + 1}, leg ${s.legs.reduce((a, b) => a + b, 1)}` : `Leg ${i + 1}`; };
    const legs = det.legs.map((l, i) => {
      const s = D.leg(m, names.length, l.starter, l.darts);
      return `<details><summary>${legName(i)}: ${E(names[l.winner])} <span class="dim">${s.visits.filter(v => v.p === l.winner).reduce((a, v) => a + (v.bust ? 3 : v.darts.length), 0)} šipek</span></summary>
        <ol class="vs-l">${s.visits.map(v => `<li><span>${E(names[v.p])}</span><span>${v.darts.map(d => d ? D.label(d) : '–').join('  ')}</span><b>${v.bust ? 'přehoz' : m.game === '501' ? v.score : v.marks + ' zás.'}</b></li>`).join('')}</ol></details>`;
    }).join('');
    return `<button class="lnk" data-m="list">Zpět na zápasy</button>${noteHtml()}<div class="mt-s big">${scoreRow(m)}</div>${setLog(upTo(det.legs.length).log, m.sets_to_win)}
      <p class="dim">${day(m.played_at)} · ${GAMES[m.game]} · ${m.sets_to_win > 1 ? `na ${m.sets_to_win} ${m.sets_to_win < 5 ? 'vyhrané sety' : 'vyhraných setů'}, set ${goal(m.legs_to_win)}` : goal(m.legs_to_win)}${m.by_two ? ', rozdíl 2 legů' : ''} · ${m.is_public ? 'vidí celý tým' : 'soukromý'}</p>
      ${statTable(m.game, names, m.players.map(p => p.stats))}<div class="lgs">${legs}</div>
      ${m.mine ? `<button class="b ghost" data-m="public">${m.is_public ? 'Vrátit na soukromý' : 'Ukázat týmu'}</button>` : ''}
      ${!m.can_delete ? '' : ask === 'delete' ? confirmHtml('Smazat zápas i se všemi šipkami? Nepůjde vrátit.', 'Smazat', 'delete') : '<button class="lnk" data-m="ask-delete">Smazat zápas</button>'}`;
  }

  /* ---------- Statistiky → Trénink (#hra): moje čísla a tým, počítá je databáze (practice_stats) ---------- */
  const sbox = document.getElementById('pstats'), SHEAD = '<h2 class="h">Statistiky z tréninku</h2>';
  const matchesN = n => `${n} ${n === 1 ? 'zápas' : n < 5 ? 'zápasy' : 'zápasů'}`;
  const BASE = [['Zápasy', o => o.matches], ['Výhry', o => `${o.wins} (${Math.round(100 * o.wins / o.matches)}\u00a0%)`], ['Legy', o => `${o.legs}:${o.legs_all - o.legs}`]];
  let sum = null, sgame = null, statsOn = false;            // data z databáze, vybraná hra, je karta otevřená?

  function drawStats() {
    if (!sgame) sgame = Object.keys(GAMES).sort((a, b) => (sum.me[b]?.all.matches || 0) - (sum.me[a]?.all.matches || 0))[0];   // otevře se hra, kterou hraju víc
    const mine = sum.me[sgame], X = sgame === '501', opened = new Set([...sbox.querySelectorAll('details[open]')].map(d => d.dataset.id));
    const team = (sum.team[sgame] || []).sort((a, b) => D.avg(b) - D.avg(a) || a.name.localeCompare(b.name, 'cs'));
    const cols = !mine ? [] : mine.all.matches > 5 ? [mine.all, mine.last] : [mine.all];
    sbox.innerHTML = `${SHEAD}<div class="seg two" role="group" aria-label="Hra">${Object.keys(GAMES).map(g => `<button data-game="${g}" class="${g === sgame ? 'act' : ''}" aria-pressed="${g === sgame}">${GAMES[g]}</button>`).join('')}</div>
      <h3 class="h sm">Moje čísla</h3>${mine ? `${statTable(sgame, ['Celkem', 'Posledních\u00a05'].slice(0, cols.length), cols, BASE)}<p class="dim">Ze všech tvých zápasů, i soukromých. Vidíš je jen ty.</p>`
        : '<p class="dim">V téhle hře zatím nemáš uložený žádný zápas.</p><a class="b" href="#zapasy">Přejít na zápasy</a>'}
      <h3 class="h sm">Tým</h3>${team.length ? `<p class="dim">Jen ze zápasů ukázaných týmu, řazeno podle ${X ? 'průměru na 3 šipky' : 'zásahů na kolo'}.</p>
        <div class="lgs tm">${team.map(o => `<details data-id="${o.id}" ${opened.has(String(o.id)) ? 'open' : ''}><summary><span>${E(o.name)} <small class="dim">${matchesN(o.matches)}</small></span><b>${num(D.avg(o), X ? 1 : 2)}</b></summary>${statTable(sgame, [], [o], BASE.slice(1))}</details>`).join('')}</div>`
        : '<p class="dim">Zatím nikdo neukázal týmu žádný zápas z téhle hry. Ukázat ho může ten, kdo ho zapsal, v detailu zápasu.</p>'}`;
  }

  async function openStats() {
    if (!T.configured()) { sbox.innerHTML = SHEAD + '<p class="dim">Připravujeme.</p>'; return; }
    if (!me() || me().must_change) {
      sum = sgame = null;
      sbox.innerHTML = `${SHEAD}<p class="dim">${me() ? 'Nejdřív si změň dočasný PIN.' : 'Statistiky z tréninku vidí přihlášení hráči.'}</p><a class="b" href="#profil">${me() ? 'Změnit PIN' : 'Přihlásit se'}</a>`;
      return;
    }
    const token = me().token;
    try {
      const r = await T.rpc('practice_stats', { p_token: token });
      if (!me() || me().token !== token) return;
      sum = r; drawStats();
    } catch (e) {
      if (e.message === 'not_logged_in') { await T.expired(); return openStats(); }
      if (e.message !== 'no_fn') console.error(e);
      sbox.innerHTML = `${SHEAD}<p class="err" role="alert">${E(T.errText(e))}${e.message === 'no_fn' ? '' : ' <button class="lnk" data-again>Zkusit znovu</button>'}</p>`;
    }
  }
  sbox.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.game) { sgame = b.dataset.game; drawStats(); sbox.querySelector(`[data-game="${sgame}"]`).focus({ preventScroll: true }); }
    else openStats();
  });

  /* ---------- vykreslení a události ---------- */
  function draw() {
    const playing = shown && view === 'play' && champion() < 0;
    document.body.classList.toggle('playing', playing);       // při hře patří celá obrazovka zadávání
    box.innerHTML = { list: listView, new: newView, play: playView, detail: detailView }[view]();
    awake();
  }
  function render() {
    if (view !== 'list' && (!me() || me().must_change) && !(view === 'play' && G)) view = 'list';
    if (view === 'list') { document.body.classList.remove('playing'); awake(); return openList(); }
    draw();
  }

  const ACT = {
    new() { const m = me(), mine = roster.some(p => p.id === m.player_id); set = { p: [mine ? String(m.player_id) : '', ''], guest: '', game: '501', sets: 1, need: 2, by2: 0, first: 0 }; view = 'new'; },
    set(b) { const k = b.dataset.k; set[k] = k === 'game' ? b.dataset.val : +b.dataset.val; },
    list() { view = 'list'; det = null; },
    async more() { const r = await T.rpc('practice_list', { p_token: me().token, p_offset: list.length }); const have = new Set(list.map(m => m.id)); list = list.concat(r.matches.filter(m => !have.has(m.id))); more = r.more; },
    async detail(b) { det = await T.rpc('practice_detail', { p_token: me().token, p_id: +b.dataset.id }); view = 'detail'; },
    async public() { const m = det.match, on = !m.is_public; await T.rpc('set_practice_public', { p_token: me().token, p_id: m.id, p_public: on }); m.is_public = on; note = { text: on ? 'Zápas teď vidí celý tým.' : 'Zápas je zase soukromý.', ok: true }; },
    async delete() { await T.rpc('delete_practice', { p_token: me().token, p_id: det.match.id }); list = list.filter(m => m.id !== det.match.id); det = null; view = 'list'; note = { text: 'Zápas smazán.', ok: true }; },
    'ask-delete'() { ask = 'delete'; }, 'ask-drop'() { ask = 'drop'; }, no() {},
    drop() { G = null; persist(); view = 'list'; },
    resume() { G.open = true; persist(); view = 'play'; }, pause() { G.open = false; persist(); view = 'list'; },
    mul(b) { mul = +b.dataset.n === mul ? 1 : +b.dataset.n; }, dart(b) { throwDart(+b.dataset.d); }, undo, next: nextLeg, save: saveGame, retry() {}
  };

  box.addEventListener('click', async e => {
    const b = e.target.closest('button[data-m]');
    if (!b || b.disabled) return;
    const a = b.dataset.m, from = view, kb = e.detail === 0, i = kb ? [...box.querySelectorAll('button')].indexOf(b) : -1;
    note = null;
    if (!a.startsWith('ask-')) ask = null;
    const wait = ACT[a](b);
    try {
      if (wait) { b.setAttribute('aria-busy', 'true'); b.disabled = true; await wait; }
    } catch (err) { return failed(err); }
    if (a === 'retry' || (view === 'list' && from !== 'list')) { const n = note; draw(); note = null; await openList(); if (n && view === 'list') { note = n; draw(); } }
    else draw();
    note = null;
    if (from !== view) { scrollTo(0, 0); if (kb) box.querySelector('button, select')?.focus(); }
    else if (ask) box.querySelector('[role=alertdialog] button')?.focus();
    else if (kb) box.querySelectorAll('button')[i]?.focus();
  });
  box.addEventListener('change', e => {
    const { name, value, checked } = e.target;
    if (name === 'public') { G.pub = checked; persist(); return; }
    if (name === 'guest') { set.guest = value; }
    if (name === 'p0' || name === 'p1') { set.p[+name[1]] = value; draw(); box.querySelector(value === 'guest' ? '[name=guest]' : `[name=${name}]`).focus(); }
  });
  box.addEventListener('input', e => {
    if (e.target.name !== 'guest') return;
    set.guest = e.target.value;                             // jméno hosta se hned ukáže i u volby, kdo začíná
    box.querySelector('[data-k=first][data-val="1"]').textContent = set.guest.trim() || 'Host';
  });
  box.addEventListener('submit', e => { e.preventDefault(); note = null; start(); });

  const onTab = t => { statsOn = t === 'hra'; if (statsOn) openStats(); shown = t === 'zapasy'; ask = note = null; if (shown) { if (view === 'detail' || view === 'new') view = 'list'; render(); } else { document.body.classList.remove('playing'); awake(); } };
  document.addEventListener('vlci-tab', e => onTab(e.detail));
  document.addEventListener('vlci-refresh', () => { if (shown && view === 'list') openList(); if (statsOn) openStats(); });
  document.addEventListener('visibilitychange', awake);
  onTab(location.hash.slice(1));
})();
