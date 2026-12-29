const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const DAYS = ['neděle','pondělí','úterý','středa','čtvrtek','pátek','sobota'];
const when = m => new Date(m.date + 'T' + (m.time || '12:00') + ':00');
const fmt = m => { const d = when(m); return `${DAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth()+1}. ${d.getFullYear()} · <b>${m.time}</b>`; };
const short = m => { const d = when(m); return `${DAYS[d.getDay()].slice(0,2)} ${d.getDate()}. ${d.getMonth()+1}.`; };
const inDays = m => { const a = new Date(); a.setHours(0,0,0,0); const b = when(m); b.setHours(0,0,0,0); return Math.round((b - a) / 864e5); };
const cz = n => n === 0 ? 'dnes' : n === 1 ? 'zítra' : `za ${n} ${n < 5 ? 'dny' : 'dní'}`;
const maps = m => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent((m.place.name.split(',')[0] + ' ' + (m.place.address || m.place.name.split(',')[1] || '')).trim());
const place = m => !m.place.name ? 'místo zatím neurčeno' : `<a href="${maps(m)}" target="_blank" rel="noopener">${esc(m.place.name)}${m.place.address ? ', ' + esc(m.place.address) : ''}</a>`;
const badge = home => `<span class="chip ${home ? 'on' : ''}">${home ? 'Doma' : 'Venku'}</span>`;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const announce = t => { const l = $('#live'); if (l) { l.textContent = ''; setTimeout(() => { l.textContent = t; }, 50); } };
// „2.12.2026 03:48“ → „2. 12. v 3:48“
const syncCz = s => { const m = /(\d+)\.(\d+)\.\d{4}\s+(\d+):(\d+)/.exec(s || ''); return m ? `${+m[1]}. ${+m[2]}. v ${+m[3]}:${m[4]}` : esc(s || ''); };

/* ---------- záložky (hash: #zapas #trenink #zapasy #tabulka #historie #statistiky #profil #sprava) ---------- */
const TABS = ['zapas', 'trenink', 'zapasy', 'tabulka', 'historie', 'statistiky', 'hra', 'sponzori', 'profil', 'sprava', 'verze'];   // „verze“ není v menu, otevírá se z patičky a profilu; „sprava“ je v menu jen správcům, „profil“ je vpravo v hlavičce
let prevTab = 'zapas';
function route() {
  const t = (location.hash || '#zapas').slice(1), cur = TABS.includes(t) ? t : 'zapas';
  const shown = cur === 'verze' ? prevTab : cur, inNav = { historie: 'tabulka', zapasy: 'trenink', statistiky: 'hra' }[shown] || shown;   // Tabulka a Historie jsou v menu společně jako Liga, Termíny a Zápasy jako Trénink, Trénink a Docházka (hra, statistiky) jako Statistiky
  TABS.forEach(x => {
    document.getElementById('t-' + x).hidden = x !== cur;
    const a = document.querySelector(`.nav [data-t="${x}"], header [data-t="${x}"]`);
    if (a) { if (x === inNav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  });
  $('#liga').hidden = cur !== 'tabulka' && cur !== 'historie';
  $('#treninky').hidden = cur !== 'trenink' && cur !== 'zapasy';
  $('#staty').hidden = cur !== 'statistiky' && cur !== 'hra';
  document.querySelectorAll('.sw a').forEach(a => { if (a.hash === '#' + cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const back = document.querySelector('#changelog [data-back]');
  if (back) back.href = '#' + prevTab;
  if (cur !== 'verze') prevTab = cur;
  window.scrollTo(0, 0);
  document.dispatchEvent(new CustomEvent('vlci-tab', { detail: cur }));
}
addEventListener('hashchange', route);
route();

/* ---------- patička a seznam verzí ---------- */
let VER = null, SRC = null;
const foot = () => {
  $('#foot').innerHTML = (VER ? `Verze <a href="#verze">${esc(VER)}</a>` : '') + (VER && SRC ? ' · ' : '') +
    (SRC ? `Data: <a href="${esc(SRC)}" target="_blank" rel="noopener">sipky.org (UŠO)</a>, obnovují se každé 3 hodiny.` : '');
};
const isoCz = s => { const [y, m, d] = s.split('-').map(Number); return `${d}. ${m}. ${y}`; };
const items = (lab, a) => a && a.length ? `<p class="lab">${lab}</p><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
function renderLog(list) {
  VER = list[0].version; foot();
  $('#changelog').innerHTML = `<div class="top"><h2 class="h">Verze a změny</h2><a class="lnk" href="#${prevTab}" data-back>Zpět</a></div>` +
    list.map((v, i) => `<div class="ver"><div class="top"><b>Verze ${esc(v.version)}${v.title ? ' · ' + esc(v.title) : ''}</b>${i === 0 ? '<span class="chip on">aktuální</span>' : ''}</div>
      <small class="dim">${isoCz(v.date)}</small>${items('Nové', v.new)}${items('Opravy', v.fix)}</div>`).join('');
}
const loadLog = () => fetch('changelog.json', { cache: 'no-cache' }).then(r => r.json());

/* ---------- rozpis: data ze sipky.org + úpravy správce z databáze ---------- */
// Stejný zápas poznáme podle čísla utkání, jinak podle kola, domácí/venku a soupeře.
const oppOf = m => (m.at_home ? m.away : m.home).name;
const norm = t => String(t || '').trim().toLowerCase();
const sameMatch = (f, m) => f.match_id && m.match_id ? f.match_id === m.match_id
  : f.round === m.round && f.home === m.at_home && norm(f.opponent) === norm(oppOf(m));
function merge(raw, sch) {
  const leagues = sch ? sch.leagues : [], cur = leagues.find(l => l.is_current);
  const rawId = raw.league ? raw.league.id : cur && cur.league_id;
  const ids = new Set([raw.team.id, ...leagues.map(l => l.team_id)]);
  const side = m => ({ ...m, at_home: ids.has(m.home.id) });
  const league = cur ? { id: cur.league_id, name: cur.name, season: cur.season, team_id: cur.team_id } : raw.league || null;
  const pending = !!cur && rawId !== cur.league_id;          // správce přepnul ligu a import ji ještě nestáhl
  const history = (raw.history || []).map(h => ({ league: rawId, ...side(h) }));
  let list = pending ? [] : raw.next_matches.map(side);
  const undated = [];
  for (const f of cur ? sch.fixtures.filter(x => x.league_id === cur.league_id) : []) {
    if (history.some(h => h.league === f.league_id && sameMatch(f, h))) continue;   // odehráno, platí výsledek ze sipky.org
    const src = list.find(m => !m.fixture && sameMatch(f, m)) || null;
    list = list.filter(m => m !== src);
    const us = { id: raw.team.id, name: raw.team.name }, them = { id: null, name: f.opponent };
    const m = { date: f.match_date, time: f.match_time, round: f.round, at_home: f.home, home: f.home ? us : them, away: f.home ? them : us,
      place: src && src.place.name === f.place ? src.place : { name: f.place }, match_id: f.match_id, fixture: f, src,
      moved: f.original_date && f.original_date !== f.match_date ? f.original_date : null };
    if (m.date) list.push(m); else undated.push(m);
  }
  list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return { ...raw, league, pending, leagues, managed: !!sch, history, next_matches: list, undated };
}
const isoShort = s => { const [, m, d] = s.split('-').map(Number); return `${d}. ${m}.`; };
let histLeague = null;

/* ---------- vykreslení ---------- */
function render(d, stale) {
  const me = d.team.id;
  if (d.league) $('#season').textContent = `${d.league.name} · sezóna ${d.league.season}`;
  const upcoming = d.next_matches.filter(m => inDays(m) >= 0);
  const [next, ...rest] = upcoming;

  $('#next').innerHTML = (stale ? `<p class="err" role="status">Nepodařilo se načíst čerstvá data, zobrazuji uložená z ${syncCz(d.source_sync)}. <button class="lnk" data-reload>Zkusit znovu</button></p>` : '') + (next ? (() => {
    const home = next.at_home, opp = home ? next.away : next.home;
    return `<div class="top"><span class="lab">Příští zápas${next.round ? ` · ${next.round}. kolo` : ''}</span>${badge(home)}</div>
      <h2 class="h vs">${esc(d.team.name)}<small>proti</small>${esc(opp.name)}</h2>
      <p class="cd">${cz(inDays(next))}</p>
      ${next.moved ? `<p class="dim">Odložený zápas, původní termín byl ${isoShort(next.moved)}</p>` : ''}
      <div>${fmt(next)}<br><span class="dim">${place(next)}</span></div>
      <button class="lnk" data-ics>Přidat do kalendáře</button>`;
  })() : '<p class="dim">Žádný další zápas v rozpisu.</p>');

  const undated = d.undated;
  $('#more').innerHTML = rest.length || undated.length ? '<h2 class="h">Další zápasy</h2>' + rest.slice(0, 6).map(m => {
    return `<div class="m"><div><b>${short(m)} · ${m.time}</b>${m.moved ? ` <small>· odloženo z ${isoShort(m.moved)}</small>` : ''}<br>
      <small>${esc(d.team.name)} – ${esc(oppOf(m))}${m.place.name ? `<br>${esc(m.place.name)}` : ''}</small></div>${badge(m.at_home)}</div>`;
  }).join('') + undated.map(m => `<div class="m"><div><b>Odloženo, termín zatím není</b><br>
      <small>${esc(d.team.name)} – ${esc(oppOf(m))}${m.moved ? `<br>původně ${isoShort(m.moved)}` : ''}</small></div>${badge(m.at_home)}</div>`).join('') : '';
  $('#more').hidden = !rest.length && !undated.length;

  $('#table').innerHTML = `<div class="top"><h2 class="h">Tabulka</h2>
    <span class="dim">${d.source_sync ? 'aktualizováno ' + syncCz(d.source_sync) : ''}</span></div>
    ${d.pending ? '<p class="dim">Tohle je tabulka předchozí ligy. Nová se načte při nejbližší aktualizaci, do 3 hodin.</p>' : ''}` + (d.standings.length ? `<div class="tb" role="table" aria-label="Tabulka ligy"><div class="t hd" role="row"><span role="columnheader" aria-label="Pořadí">#</span><span role="columnheader">Družstvo</span><span role="columnheader"><abbr title="Odehraná utkání">Z</abbr></span><span role="columnheader"><abbr title="Vyhrané a prohrané zápasy">Skóre</abbr></span><span role="columnheader"><abbr title="Body">B</abbr></span></div>` +
    d.standings.map(s => `<div class="t ${s.id === me ? 'me' : ''}" role="row"><span role="cell">${s.rank}</span><span role="cell">${esc(s.name)}</span>
      <span role="cell">${s.played}</span><span role="cell">${s.score[0]}:${s.score[1]}</span><span role="cell">${s.points}</span></div>`).join('') +
    '</div><p class="dim">Z = odehraná utkání · Skóre = vyhrané : prohrané zápasy · B = body</p>' : '<p class="dim">Tabulka se objeví, jakmile ji sipky.org zveřejní.</p>');

  renderHistory(d);
  SRC = d.source_url; foot();
  window.VLCI_DATA = d;
  document.dispatchEvent(new Event('vlci-data'));
}

function renderHistory(d) {
  const seasons = [...new Set(d.history.map(h => h.league))];   // historie je od nejnovějšího zápasu, ligy tedy také
  if (!seasons.includes(histLeague)) histLeague = d.league && seasons.includes(d.league.id) ? d.league.id : seasons[0];
  const label = id => { const l = d.leagues.find(x => x.league_id === id) || (d.league && d.league.id === id ? d.league : null); return l ? `${l.season} · ${l.name}` : `Liga ${id}`; };
  const pick = seasons.length > 1 ? `<label>Sezona<select data-season>${seasons.map(id => `<option value="${id}" ${id === histLeague ? 'selected' : ''}>${esc(label(id))}</option>`).join('')}</select></label>` : '';
  const hist = d.history.filter(h => h.league === histLeague);
  const res = h => { const home = h.at_home; const diff = (home ? h.score[0] - h.score[1] : h.score[1] - h.score[0]); return diff > 0 ? 'w' : diff < 0 ? 'l' : 'd'; };
  const cnt = k => hist.filter(h => res(h) === k).length;
  const RES = { w: ['yes', 'Výhra'], l: ['no', 'Prohra'], d: ['maybe', 'Remíza'] };
  $('#history').innerHTML = `<h2 class="h">Historie zápasů</h2>${pick}` + (hist.length
    ? `<p class="dim">Výhry ${cnt('w')} · Remízy ${cnt('d')} · Prohry ${cnt('l')}</p>` + hist.map(h => {
        const [cls, lab] = RES[res(h)], home = h.at_home;
        return `<div class="m"><div><b>${short(h)}</b> <small>· ${h.round}. kolo · ${home ? 'doma' : 'venku'}</small><br>
          <small>${esc(h.home.name)} <b>${h.score[0]} : ${h.score[1]}</b> ${esc(h.away.name)}</small>
          ${h.match_id ? `<br><small><a href="https://www.sipky.org/?region=jmoss&page=detail-zapisu-ligoveho-utkani&league_match=${h.match_id}" target="_blank" rel="noopener">zápis na sipky.org</a></small>` : ''}</div>
          <span class="tag ${cls}">${lab}</span></div>`;
      }).join('')
    : '<p class="dim">Odehrané zápasy se zde objeví po prvním zápase, který import zachytí.</p>');
}
document.addEventListener('change', e => {
  if (!e.target.matches('[data-season]')) return;
  histLeague = +e.target.value; renderHistory(window.VLCI_DATA); $('[data-season]').focus();
});

// Úpravy rozpisu z databáze. Když se nenačtou, použijí se naposledy uložené; bez nich platí jen data ze sipky.org.
async function loadSchedule() {
  const C = window.VLCI || {};
  if (!C.supabaseUrl || !C.supabaseKey) return null;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 6000);
  try {
    const r = await fetch(C.supabaseUrl + '/rest/v1/rpc/schedule', { method: 'POST', signal: stop.signal,
      headers: { apikey: C.supabaseKey, 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error(r.status);
    const s = await r.json();
    store.set('vlci_schedule', JSON.stringify(s));
    return s;
  } catch { return JSON.parse(store.get('vlci_schedule') || 'null'); } finally { clearTimeout(timer); }
}

function loadData() {
  const sch = loadSchedule();
  return fetch('data.json', { cache: 'no-cache' })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(async d => { store.set('vlci_data', JSON.stringify(d)); render(merge(d, await sch)); return true; })
    .catch(async () => {
      const cached = store.get('vlci_data');
      if (cached) { render(merge(JSON.parse(cached), await sch), true); return false; }
      $('#next').innerHTML = '<p class="err" role="alert">Data se nepodařilo načíst. Zkontroluj připojení.</p><button class="b" data-reload>Zkusit znovu</button>';
      $('#mine').innerHTML = ''; $('#catering').hidden = $('#attendance').hidden = $('#more').hidden = true;
      return false;
    });
}

/* ---------- sponzoři (sponzori.json: name, logo, url, text) ---------- */
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';
function renderSponsors(list) {
  const items = (Array.isArray(list) ? list : []).filter(s => s && s.name);
  $('#sponsors').innerHTML = '<h2 class="h">Sponzoři</h2>' + (items.length
    ? '<p class="dim">Děkujeme všem, kdo Vlky podporují.</p><div class="sp-list">' + items.map(s => {
        const url = safeUrl(s.url), inner = `${s.logo ? `<img src="${esc(s.logo)}" alt="" width="56" height="56" loading="lazy">` : `<span class="sp-mono" aria-hidden="true">${esc(s.name.trim()[0])}</span>`}
          <span class="sp-txt"><b>${esc(s.name)}</b>${s.text ? `<small>${esc(s.text)}</small>` : ''}${url ? `<small class="sp-url">${esc(host(url))}</small>` : ''}</span>`;
        return url ? `<a class="sp" href="${esc(url)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="sp">${inner}</div>`;
      }).join('') + '</div>'
    : '<p>Sponzory brzy doplníme.</p><p class="dim">Chcete Vlky podpořit? Ozvěte se kapitánovi týmu.</p>');
}
const loadSponsors = () => fetch('sponzori.json', { cache: 'no-cache' }).then(r => r.json()).then(renderSponsors)
  .catch(() => { $('#sponsors').innerHTML = '<h2 class="h">Sponzoři</h2><p class="err" role="alert">Seznam sponzorů se nepodařilo načíst.</p><button class="b" data-reload>Zkusit znovu</button>'; });

/* ---------- obnovení (přetažení dolů, návrat do appky) ---------- */
let lastLoad = Date.now(), busy = false;
const ptr = $('#ptr'), PULL = 64;                                                // o kolik musí značka sjet, aby se po puštění obnovilo
const setPtr = d => { ptr.style.setProperty('--d', d + 'px'); ptr.style.setProperty('--r', d * 4 + 'deg'); ptr.classList.toggle('on', d > 0); ptr.classList.toggle('ready', d >= PULL); };
async function refresh(manual) {
  if (busy) return;
  busy = true;
  const seen = manual && new Promise(ok => setTimeout(ok, 500));                 // ať značka jen neproblikne
  if (manual) { setPtr(PULL); ptr.setAttribute('aria-busy', 'true'); }
  try {
    const log = await loadLog().catch(() => null);
    if (log && VER && log[0].version !== VER) { location.reload(); return; }   // vyšla nová verze appky
    if (log) renderLog(log);
    document.dispatchEvent(new Event('vlci-refresh'));                           // team.js zahodí uložený seznam hráčů
    const ok = await loadData();                                                 // vlci-data pak překreslí docházku a profil
    loadSponsors();
    lastLoad = Date.now();
    if (manual) announce(ok ? 'Data obnovena.' : 'Obnovení se nepovedlo.');
    await seen;
  } finally {
    busy = false; ptr.removeAttribute('aria-busy'); setPtr(0);
  }
}
// Tah začíná jen úplně nahoře, jedním prstem a svisle. Neplatí při zadávání šipek ani s rozepsaným formulářem, ten by obnovení smazalo.
let pull = null;
const typed = () => [...document.querySelectorAll('.tab:not([hidden]) form input')].some(i => i.value !== i.defaultValue || i.checked !== i.defaultChecked);
const endPull = go => {
  if (!pull) return;
  const d = pull.d; pull = null; ptr.classList.remove('drag');
  if (go && d >= PULL) refresh(true); else if (!busy) setPtr(0);
};
document.addEventListener('touchstart', e => {
  if (e.touches.length > 1) return endPull(false);
  if (busy || scrollY > 0 || (window.visualViewport && visualViewport.scale > 1.01) || document.body.classList.contains('playing') || e.target.closest('.nav') || typed()) return;
  pull = { x: e.touches[0].clientX, y: e.touches[0].clientY, d: 0, on: false };
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!pull) return;
  const dx = e.touches[0].clientX - pull.x, dy = e.touches[0].clientY - pull.y;
  if (busy || (!pull.on && (dy <= Math.abs(dx) || !e.cancelable))) return endPull(false);   // posun stránky nebo tah do strany
  pull.on = true;
  if (e.cancelable) e.preventDefault();                                          // jinak by stránku natahoval i prohlížeč
  ptr.classList.add('drag');
  setPtr(pull.d = Math.max(0, Math.min(90, dy / 2)));
}, { passive: false });
document.addEventListener('touchend', () => endPull(true));
document.addEventListener('touchcancel', () => endPull(false));
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 5 * 60e3) refresh(false); });

/* ---------- kalendář ---------- */
function ics(m) {
  const d = m.date.replace(/-/g, ''), [h, mi] = m.time.split(':').map(Number), p = n => String(n).padStart(2, '0');
  const end = `${p(Math.min(h + 4, 23))}${p(mi)}00`;
  const opp = oppOf(m);
  const txt = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vlci//CS', 'BEGIN:VEVENT', `UID:vlci-${d}-${m.round}@vlci`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, `DTSTART:${d}T${p(h)}${p(mi)}00`, `DTEND:${d}T${end}`,
    `SUMMARY:Vlci – ${opp}${m.round ? ` (${m.round}. kolo)` : ''}`, `LOCATION:${m.place.name}${m.place.address ? ', ' + m.place.address : ''}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/calendar' }));
  a.download = `vlci-${m.date}.ics`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-reload]')) refresh(true);
  if (e.target.closest('[data-ics]')) { const d = window.VLCI_DATA; const m = d && d.next_matches.find(x => inDays(x) >= 0); if (m) ics(m); }
});

window.VLCI_RELOAD = loadData;   // team.js po uložení ligy nebo zápasu
loadLog().then(renderLog).catch(() => {});
loadData();
loadSponsors();
