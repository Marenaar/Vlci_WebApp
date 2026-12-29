// Kontrola webu bez skutečné databáze (viz dev/mock.mjs). Potřebuje Playwright s Chromiem (v cloudu Claude Code je předinstalovaný).
//   node dev/check.mjs                                  projde všechny záložky a hlavní akce, vypíše jen chyby
//   node dev/check.mjs shot zapas --role spravce        snímek záložky; další volby: --w 320, --click "Text tlačítka" (i víckrát), --pull 160 (během tahu dolů), --hd, --out cesta.png
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createDb, dataJson } from './mock.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)), file = join(ROOT, path === '/' ? 'index.html' : path);
  try {
    const body = path === '/data.json' ? JSON.stringify(dataJson()) : await readFile(file);
    r.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { r.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const URL0 = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const errors = [];

async function open(role, { w = 390, tab = 'zapas', scale = 1, label = `${role} ${w}px #${tab}` } = {}) {
  const db = createDb(role), ctx = await browser.newContext({ viewport: { width: w, height: 844 }, deviceScaleFactor: scale, reducedMotion: 'reduce', hasTouch: true, locale: 'cs-CZ' });
  const page = await ctx.newPage(), bad = t => errors.push(`${page.label}: ${t}`);
  page.label = label;
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => bad(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) bad(m.text()); });
  await page.route(u => u.hostname !== '127.0.0.1', async route => {
    const u = new URL(route.request().url()), fn = /\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
    if (/^fonts\./.test(u.hostname)) {                       // písma stáhne Node (zná proxy); bez sítě se použije systémové
      try { const f = await fetch(u, { headers: { 'User-Agent': route.request().headers()['user-agent'] }, signal: AbortSignal.timeout(4000) });
        return await route.fulfill({ status: f.status, contentType: f.headers.get('content-type'), headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(await f.arrayBuffer()) });
      } catch { return route.abort().catch(() => {}); }
    }
    if (!fn) return route.abort();
    const { status, body } = db.call(fn[1], JSON.parse(route.request().postData() || '{}'));
    db.problems.splice(0).forEach(bad);
    await route.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  if (db.session) await page.addInitScript(s => { localStorage.getItem('vlci_session') || localStorage.setItem('vlci_session', s); }, JSON.stringify(db.session));
  await page.goto(URL0 + '#' + tab);
  await settle(page);
  return page;
}
const settle = async p => {                                  // počká, až dojede volání databáze a karta se překreslí
  await p.waitForLoadState('networkidle');
  await p.waitForFunction(() => document.fonts.status === 'loaded' && !document.querySelector('main [aria-busy=true]')
    && !/Načítám…/.test([...document.querySelectorAll('.tab:not([hidden])')].map(e => e.innerText).join()), null, { timeout: 3000 }).catch(() => {});   // co nedojede, ohlásí look()
};
/** Tah prstem dolů o `by` px; `hold` = nepouštět (snímek během tahu). */
const pull = async (p, by, hold) => {
  const c = await p.context().newCDPSession(p), at = y => [{ x: 200, y }];
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(150) });
  for (let i = 1; i <= 10; i++) await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(150 + by * i / 10) });
  if (!hold) await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
/** Ověří, že tah obnovil data (nebo je obnovit neměl). */
const pulls = (by, want) => async p => {
  let hit = 0; const on = r => { if (/data\.json/.test(r.url())) hit++; };
  p.on('request', on); await pull(p, by); await p.waitForTimeout(700); p.off('request', on);
  if (!!hit !== want) throw new Error(`tah o ${by} px ${want ? 'neobnovil data' : 'obnovil data, i když neměl'}`);
};
const click = async (p, name) => { await p.locator('button:visible, a:visible, summary:visible', { hasText: name }).first().click(); await settle(p); };

/** Nic nepřetéká do strany, nic nezůstalo na „Načítám…“, karta není prázdná a není v ní undefined. */
async function look(page) {
  const found = await page.evaluate(() => {
    const out = [], w = document.documentElement.clientWidth, vis = [...document.querySelectorAll('.tab:not([hidden]) *, header *, .nav *')].filter(e => e.offsetParent);
    if (document.documentElement.scrollWidth > w) out.push(`stránka přetéká do strany (${document.documentElement.scrollWidth} > ${w})`);
    const over = vis.find(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 1 || r.left < -1) && !e.closest('.sr'); });
    if (over) out.push(`mimo obrazovku: <${over.tagName.toLowerCase()} class="${over.className}"> ${over.textContent.trim().slice(0, 40)}`);
    const text = [...document.querySelectorAll('.tab:not([hidden])')].map(e => e.innerText).join(' ').trim();
    if (!text) out.push('prázdná karta');
    const junk = /Načítám…|undefined|\bnull\b|NaN|\[object/.exec(text);
    if (junk) out.push(`v textu je „${junk[0]}“`);
    return out;
  });
  found.forEach(t => errors.push(`${page.label}: ${t}`));
}

// Náhozy 100, 140 a 180 v jednom legu: souhrn je počítá jako „tolik a víc“, tabulka jen jednou.
const D = createRequire(import.meta.url)('../assets/darts.js');

async function smoke() {
  const st = D.stats({ game: '501', in: 'single', out: 'double' }, 2, [{ starter: 0, darts: [320, 120, 120, 0, 0, 0, 320, 320, 120, 0, 0, 0, 320, 320, 320] }])[0];
  if ([st.s95, st.s133, st.s170].join() !== '3,2,1') errors.push(`darts.js: náhozy 100, 140, 180 mají souhrn ${st.s95},${st.s133},${st.s170}, čeká se 3,2,1`);
  const html = await readFile(join(ROOT, 'index.html'), 'utf8'), tabs = [...html.matchAll(/id="t-(\w+)"/g)].map(m => m[1]);
  let n = 0;
  const jobs = [];
  for (const role of ['host', 'hrac', 'spravce', 'novy']) for (const w of role === 'novy' ? [390] : [320, 390]) jobs.push(async () => {
    const page = await open(role, { w });
    for (const t of tabs) {
      page.label = `${role} ${w}px #${t}`;
      await page.evaluate(h => { location.hash = h; }, t); await settle(page); await look(page); n++;
    }
    await page.context().close();
  });
  // Akce: [role, záložka, kroky]. Krok = text tlačítka, nebo funkce; poslední položka = text, který se má na kartě objevit.
  const fill = v => async p => { for (const [k, x] of Object.entries(v)) await p.locator(`.tab:not([hidden]) form [name=${k}]`).first().fill(x); };
  const flows = [
    ['host', 'zapas', [p => p.locator('#mine select').selectOption('1'), fill({ pin: '123456' }), 'Přihlásit'], 'Zrušit odpověď|Hraju'],
    ['novy', 'profil', [fill({ old: '123456', n1: '111111', n2: '111111' }), 'Uložit PIN'], 'Příští zápas'],
    ['hrac', 'zapas', ['Hraju', 'Beru to'], 'Zajišťuje: Adam Rychlý[^]*Hraje 2'],
    ['spravce', 'zapas', ['Přidělit', p => p.locator('[data-catsel]').selectOption({ label: 'Barča' }), p => p.locator('[data-ca=save]').click()], 'Zajišťuje: Barča'],
    ['hrac', 'trenink', ['Přihlásit na trénink'], 'Jdeš na trénink · Přihlášených: 3'],
    ['hrac', 'profil', [fill({ nick: 'Áda' }), 'Uložit přezdívku'], 'Přezdívka uložena'],
    ['hrac', 'hra', ['Barča'], 'Posledních 5[^]*7 [^]*29 / 17 / 12[^]*Jen ze zápasů ukázaných týmu[^]*Barča 3 zápasy'],
    ['hrac', 'hra', ['Cricket Cut Throat'], 'Zásahy na kolo [1-9]'],
    ['spravce', 'hra', [], 'nemáš uložený žádný zápas[^]*Adam Rychlý 5 zápasů'],   // soukromé zápasy v týmu nejsou
    ['hrac', 'zapasy', [p => p.locator('#matches .mt').first().click(), 'Vrátit na soukromý'], 'zase soukromý'],
    ['spravce', 'zapas', [p => p.locator('[data-ae=open]').first().click(), p => p.locator('[data-ae=pick][data-s=yes]').click(), p => p.locator('[data-ae=save]').click()], 'Hraje 2'],
    ['spravce', 'trenink', ['+ Přidat trénink', p => fill({ date: new Date(Date.now() + 9 * 864e5).toLocaleDateString('sv-SE'), place: 'Hospoda' })(p), p => p.locator('#training form .act').click()], 'Trénink přidán'],
    ['spravce', 'sprava', [p => p.locator('#admin [data-do=open]').first().click(), 'Odložit', p => p.locator('[name=unknown]').check(), p => p.locator('#admin form .act').click()], 'odložený bez termínu'],
    ['spravce', 'sprava', [p => p.locator('[data-sec=liga]').click()], '2\\. liga F'],
    ['spravce', 'sprava', [p => p.locator('[data-sec=hraci]').click(), p => p.locator('#admin [data-adm=open]').first().click(), 'Nový PIN', 'Vygenerovat PIN'], '654321']
  ];
  flows.push(
    ['hrac', 'zapas', [pulls(60, false), pulls(250, true), p => p.locator('header a').click()], 'Přezdívka'],
    ['hrac', 'tabulka', [p => p.evaluate(() => { document.body.style.minHeight = '3000px'; scrollTo(0, 400); }), pulls(250, false)], 'Tabulka'],
    ['hrac', 'profil', [fill({ nick: 'Rozepsaná' }), pulls(250, false)], 'Přezdívka'],
    ['spravce', 'zapas', [p => p.locator('.nav [data-t=sprava]').click()], 'Hráči']
  );
  for (const [role, tab, steps, want] of flows) jobs.push(async () => {
    const page = await open(role, { tab, label: `akce ${role} #${tab} → ${want}` });
    try {
      for (const s of steps) { await (typeof s === 'string' ? click(page, s) : s(page)); await settle(page); }
      await page.waitForFunction(re => new RegExp(re).test(document.querySelector('.tab:not([hidden])').innerText.replace(/\s+/g, ' ').concat(' ', document.querySelector('.tab:not([hidden])').textContent)), want);
      await look(page);
    } catch (e) { errors.push(`${page.label}: ${e.message.split('\n')[0]}`); }
    n++; await page.context().close();
  });
  const run = async () => { for (let j; (j = jobs.shift());) await j(); };
  await Promise.all([run(), run(), run(), run()]);
  // Soubory webu a verze: ?v= u stylů a skriptů musí být stejné.
  const v = new Set([...html.matchAll(/assets\/(?:style\.css|\w+\.js)\?v=(\d+)/g)].map(m => m[1]));
  if (v.size !== 1) errors.push(`index.html: různá čísla ?v= (${[...v].join(', ')}), srovná je node dev/release.mjs`);
  JSON.parse(await readFile(join(ROOT, 'changelog.json'), 'utf8')); JSON.parse(await readFile(join(ROOT, 'sponzori.json'), 'utf8'));
  return n;
}

const [cmd, tab, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'shot') {
    const opt = k => rest.flatMap((x, i) => x === '--' + k ? [rest[i + 1]] : []);
    const role = opt('role')[0] || 'hrac', w = +(opt('w')[0] || 390), out = opt('out')[0] || join(tmpdir(), `vlci-${tab}-${role}-${w}.png`);
    const page = await open(role, { w, tab, scale: rest.includes('--hd') ? 2 : 1 });
    for (const c of opt('click')) await click(page, c);
    if (opt('pull')[0]) await pull(page, +opt('pull')[0], true);
    await page.screenshot({ path: out, fullPage: true });
    console.log(out);
  } else console.log(`Zkontrolováno: ${await smoke()} obrazovek a akcí.`);
} catch (e) { errors.push(e.message); }
await browser.close(); server.close();
if (errors.length) { console.log([...new Set(errors)].slice(0, 20).join('\n')); process.exitCode = 1; } else if (cmd !== 'shot') console.log('V pořádku.');
