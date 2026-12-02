const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const DAYS = ['neděle','pondělí','úterý','středa','čtvrtek','pátek','sobota'];
const when = m => new Date(m.date + 'T' + (m.time || '12:00') + ':00');
const fmt = m => { const d = when(m); return `${DAYS[d.getDay()]} ${d.getDate()}. ${d.getMonth()+1}. ${d.getFullYear()} · <b>${m.time}</b>`; };
const short = m => { const d = when(m); return `${DAYS[d.getDay()].slice(0,2)} ${d.getDate()}. ${d.getMonth()+1}.`; };
const inDays = m => { const a = new Date(); a.setHours(0,0,0,0); const b = when(m); b.setHours(0,0,0,0); return Math.round((b - a) / 864e5); };
const cz = n => n === 0 ? 'dnes' : n === 1 ? 'zítra' : `za ${n} ${n < 5 ? 'dny' : 'dní'}`;
const maps = m => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent((m.place.name.split(',')[0] + ' ' + (m.place.address || m.place.name.split(',')[1] || '')).trim());
const place = m => `<a href="${maps(m)}" target="_blank" rel="noopener">${esc(m.place.name)}${m.place.address ? ', ' + esc(m.place.address) : ''}</a>`;
const badge = home => `<span class="chip ${home ? 'on' : ''}">${home ? 'Doma' : 'Venku'}</span>`;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const announce = t => { const l = $('#live'); if (l) { l.textContent = ''; setTimeout(() => { l.textContent = t; }, 50); } };
// „2.12.2026 03:48“ → „2. 12. v 3:48“
const syncCz = s => { const m = /(\d+)\.(\d+)\.\d{4}\s+(\d+):(\d+)/.exec(s || ''); return m ? `${+m[1]}. ${+m[2]}. v ${+m[3]}:${m[4]}` : esc(s || ''); };

/* ---------- záložky (hash: #zapas #tabulka #historie #statistiky #profil) ---------- */
const TABS = ['zapas', 'tabulka', 'historie', 'statistiky', 'sponzori', 'profil', 'verze'];   // „verze“ není v menu, otevírá se z patičky a profilu
let prevTab = 'zapas';
function route() {
  const t = (location.hash || '#zapas').slice(1), cur = TABS.includes(t) ? t : 'zapas';
  TABS.forEach(x => {
    document.getElementById('t-' + x).hidden = x !== cur;
    const a = document.querySelector(`.nav [data-t="${x}"]`);
    if (a) { if (x === cur || (cur === 'verze' && x === prevTab)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  });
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
  $('#changelog').innerHTML = `<div class="top"><h2 class="h">Verze a změny</h2><a href="#${prevTab}" data-back>Zpět</a></div>` +
    list.map((v, i) => `<div class="ver"><div class="top"><b>Verze ${esc(v.version)}${v.title ? ' · ' + esc(v.title) : ''}</b>${i === 0 ? '<span class="chip on">aktuální</span>' : ''}</div>
      <small class="dim">${isoCz(v.date)}</small>${items('Nové', v.new)}${items('Opravy', v.fix)}</div>`).join('');
}
const loadLog = () => fetch('changelog.json', { cache: 'no-cache' }).then(r => r.json());

/* ---------- vykreslení ---------- */
function render(d, stale) {
  const me = d.team.id;
  $('#attendance').hidden = false;
  const upcoming = d.next_matches.filter(m => inDays(m) >= 0);
  const [next, ...rest] = upcoming;

  $('#next').innerHTML = (stale ? `<p class="err" role="status">Nepodařilo se načíst čerstvá data, zobrazuji uložená z ${syncCz(d.source_sync)}. <button class="lnk" data-reload>Zkusit znovu</button></p>` : '') + (next ? (() => {
    const home = next.home.id === me, opp = home ? next.away : next.home;
    return `<div class="top"><span class="lab">Příští zápas · ${next.round}. kolo</span>${badge(home)}</div>
      <h2 class="h vs">${esc(d.team.name)}<small>proti</small>${esc(opp.name)}</h2>
      <p class="cd">${cz(inDays(next))}</p>
      <div>${fmt(next)}<br><span class="dim">${place(next)}</span></div>
      <button class="lnk" data-ics>Přidat do kalendáře</button>`;
  })() : '<p class="dim">Žádný další zápas v rozpisu.</p>');

  $('#more').innerHTML = rest.length ? '<h2 class="h">Další zápasy</h2>' + rest.slice(0, 6).map(m => {
    const home = m.home.id === me, opp = home ? m.away : m.home;
    return `<div class="m"><div><b>${short(m)} · ${m.time}</b><br>
      <small>${esc(d.team.name)} – ${esc(opp.name)}<br>${esc(m.place.name)}</small></div>${badge(home)}</div>`;
  }).join('') : '';
  $('#more').hidden = !rest.length;

  $('#table').innerHTML = `<div class="top"><h2 class="h">Tabulka</h2>
    <span class="dim">${d.source_sync ? 'aktualizováno ' + syncCz(d.source_sync) : ''}</span></div>
    <div class="t hd"><span>#</span><span>Družstvo</span><span><abbr title="Odehrané zápasy">Z</abbr></span><span><abbr title="Vyhrané a prohrané zápasy">Skóre</abbr></span><span><abbr title="Body">B</abbr></span></div>` +
    d.standings.map(s => `<div class="t ${s.id === me ? 'me' : ''}"><span>${s.rank}</span><span>${esc(s.name)}</span>
      <span>${s.played}</span><span>${s.score[0]}:${s.score[1]}</span><span>${s.points}</span></div>`).join('') +
    '<p class="dim">Z = odehraná utkání · Skóre = vyhrané : prohrané zápasy · B = body</p>';

  const hist = d.history || [];
  const res = h => { const home = h.home.id === me; const diff = (home ? h.score[0] - h.score[1] : h.score[1] - h.score[0]); return diff > 0 ? 'w' : diff < 0 ? 'l' : 'd'; };
  const cnt = k => hist.filter(h => res(h) === k).length;
  const RES = { w: ['yes', 'Výhra'], l: ['no', 'Prohra'], d: ['maybe', 'Remíza'] };
  $('#history').innerHTML = `<h2 class="h">Historie zápasů</h2>` + (hist.length
    ? `<p class="dim">Výhry ${cnt('w')} · Remízy ${cnt('d')} · Prohry ${cnt('l')}</p>` + hist.map(h => {
        const [cls, lab] = RES[res(h)], home = h.home.id === me;
        return `<div class="m"><div><b>${short(h)}</b> <small>· ${h.round}. kolo · ${home ? 'doma' : 'venku'}</small><br>
          <small>${esc(h.home.name)} <b>${h.score[0]} : ${h.score[1]}</b> ${esc(h.away.name)}</small>
          ${h.match_id ? `<br><small><a href="https://www.sipky.org/?region=jmoss&page=detail-zapisu-ligoveho-utkani&league_match=${h.match_id}" target="_blank" rel="noopener">zápis na sipky.org</a></small>` : ''}</div>
          <span class="tag ${cls}">${lab}</span></div>`;
      }).join('')
    : '<p class="dim">Odehrané zápasy se zde objeví po prvním zápase, který import zachytí.</p>');

  SRC = d.source_url; foot();
  window.VLCI_DATA = d;
  document.dispatchEvent(new Event('vlci-data'));
}

function loadData() {
  return fetch('data.json', { cache: 'no-cache' })
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(d => { store.set('vlci_data', JSON.stringify(d)); render(d); return true; })
    .catch(() => {
      const cached = store.get('vlci_data');
      if (cached) { render(JSON.parse(cached), true); return false; }
      $('#next').innerHTML = '<p class="err" role="alert">Data se nepodařilo načíst. Zkontroluj připojení.</p><button class="b" data-reload>Zkusit znovu</button>';
      $('#attendance').hidden = $('#more').hidden = true;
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

/* ---------- obnovení (tlačítko v hlavičce, návrat do appky) ---------- */
let lastLoad = Date.now(), busy = false;
async function refresh(manual) {
  if (busy) return;
  busy = true;
  const b = $('#refresh');
  b.setAttribute('aria-busy', 'true'); b.disabled = true;
  try {
    const log = await loadLog().catch(() => null);
    if (log && VER && log[0].version !== VER) { location.reload(); return; }   // vyšla nová verze appky
    if (log) renderLog(log);
    document.dispatchEvent(new Event('vlci-refresh'));                           // team.js zahodí uložený seznam hráčů
    const ok = await loadData();                                                 // vlci-data pak překreslí docházku a profil
    loadSponsors();
    lastLoad = Date.now();
    if (manual) announce(ok ? 'Data obnovena.' : 'Obnovení se nepovedlo.');
  } finally {
    busy = false; b.removeAttribute('aria-busy'); b.disabled = false;
  }
}
$('#refresh').addEventListener('click', () => refresh(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 5 * 60e3) refresh(false); });

/* ---------- kalendář ---------- */
function ics(m) {
  const d = m.date.replace(/-/g, ''), [h, mi] = m.time.split(':').map(Number), p = n => String(n).padStart(2, '0');
  const end = `${p(Math.min(h + 4, 23))}${p(mi)}00`;
  const d0 = window.VLCI_DATA, opp = m.home.id === d0.team.id ? m.away.name : m.home.name;
  const txt = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vlci//CS', 'BEGIN:VEVENT', `UID:vlci-${d}-${m.round}@vlci`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, `DTSTART:${d}T${p(h)}${p(mi)}00`, `DTEND:${d}T${end}`,
    `SUMMARY:Vlci – ${opp} (${m.round}. kolo)`, `LOCATION:${m.place.name}${m.place.address ? ', ' + m.place.address : ''}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/calendar' }));
  a.download = `vlci-${m.date}.ics`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-reload]')) refresh(true);
  if (e.target.closest('[data-ics]')) { const d = window.VLCI_DATA; const m = d && d.next_matches.find(x => inDays(x) >= 0); if (m) ics(m); }
});

loadLog().then(renderLog).catch(() => {});
loadData();
loadSponsors();
