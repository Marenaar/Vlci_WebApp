// Pravidla a počítání šipkových her. Bez obrazovky a bez serveru: ze seznamu šipek vždy spočítá celý stav legu,
// takže vracení šipky, uložený zápas i budoucí online zápas používají stejnou logiku.
// Šipka = násobek * 100 + pole: S20 = 120, T20 = 320, střed 125 a 225, mimo = 0.
(root => {
  const TARGETS = [20, 19, 18, 17, 16, 15, 25];
  const mult = d => Math.floor(d / 100), field = d => d % 100, value = d => mult(d) * field(d);
  const label = d => !d ? 'Mimo' : field(d) === 25 ? (mult(d) === 2 ? '50' : '25') : ['', '', 'D', 'T'][mult(d)] + field(d);
  const fits = (d, rule) => rule === 'single' ? d > 0 : rule === 'double' ? mult(d) === 2 : mult(d) >= 2;   // master = double nebo triple
  // Jde zbytek zavřít jednou šipkou? (kvůli úspěšnosti zavírání)
  const oneDart = (r, rule) => [1, 2, 3].some(m => fits(m * 100 + 1, rule) && ((r % m === 0 && r / m >= 1 && r / m <= 20) || (m < 3 && r === 25 * m)));

  // cfg: { game: '501' | 'cricket_ct', in, out }, n = počet hráčů, starter = kdo leg začíná, darts = šipky v pořadí
  function leg(cfg, n, starter, darts) {
    const X = cfg.game === '501', arr = v => Array.from({ length: n }, () => typeof v === 'function' ? v() : v);
    const s = { turn: starter, cur: [], visits: [], winner: null, tries: arr(0),
      rem: arr(501), opened: arr(!X || cfg.in === 'single'), marks: arr(() => TARGETS.map(() => 0)), pts: arr(0) };
    let v = null;
    const end = () => { s.visits.push(v); s.cur = []; v = null; s.turn = (s.turn + 1) % n; };
    for (const d of darts) {
      if (s.winner !== null) break;
      const p = s.turn;
      if (!v) v = { p, darts: [], score: 0, marks: 0, bust: false, from: s.rem[p], wasOpen: s.opened[p] };
      v.darts.push(d); s.cur = v.darts;
      if (X) {
        if (s.opened[p] && oneDart(s.rem[p], cfg.out)) s.tries[p]++;
        if (!s.opened[p] && fits(d, cfg.in)) s.opened[p] = true;
        const left = s.rem[p] - (s.opened[p] ? value(d) : 0);
        if (left < 0 || (left === 0 && !fits(d, cfg.out)) || (left === 1 && cfg.out !== 'single')) {
          v.bust = true; v.score = 0; s.rem[p] = v.from; s.opened[p] = v.wasOpen; end(); continue;
        }
        v.score += s.rem[p] - left; s.rem[p] = left;
        if (left === 0) s.winner = p;
      } else {
        const t = TARGETS.indexOf(field(d));
        for (let k = 0; t >= 0 && k < mult(d); k++) {
          if (s.marks[p][t] < 3) { s.marks[p][t]++; v.marks++; continue; }
          const open = s.marks.map((m, i) => i).filter(i => i !== p && s.marks[i][t] < 3);
          open.forEach(i => { s.pts[i] += TARGETS[t]; });      // Cut Throat: body dostávají soupeři, kteří číslo nemají zavřené
          if (open.length) { v.marks++; v.score += TARGETS[t]; }
        }
        const done = i => s.marks[i].every(m => m >= 3) && s.pts[i] === Math.min(...s.pts);
        for (let k = 0; k < n && s.winner === null; k++) if (done((p + k) % n)) s.winner = (p + k) % n;
      }
      if (s.winner !== null) { s.visits.push(v); s.cur = v.darts; v = null; }
      else if (v.darts.length === 3) end();
    }
    return s;
  }

  // Souhrn hráče za všechny legy. Přehozený nához se počítá za tři šipky a nula bodů.
  function stats(cfg, n, legs) {
    const out = Array.from({ length: n }, () => cfg.game === '501'
      ? { darts: 0, points: 0, best: 0, s95: 0, s133: 0, s170: 0, tries: 0, hits: 0, checkout: 0, leg: 0 } : { darts: 0, marks: 0, best: 0 });
    legs.forEach(l => {
      const s = leg(cfg, n, l.starter, l.darts), used = Array(n).fill(0);
      const all = s.winner === null && s.cur.length ? [...s.visits, { p: s.turn, darts: s.cur, live: true }] : s.visits;
      all.forEach(v => {
        const o = out[v.p];
        used[v.p] += v.bust ? 3 : v.darts.length;
        if (v.live) return;                                     // rozehraný nához se do průměru počítá až celý
        o.darts += v.bust ? 3 : v.darts.length;
        if (cfg.game !== '501') { o.marks += v.marks; o.best = Math.max(o.best, v.marks); return; }
        o.points += v.score; o.best = Math.max(o.best, v.score);
        if (v.score >= 95) o.s95++; if (v.score >= 133) o.s133++; if (v.score >= 170) o.s170++;
      });
      if (cfg.game !== '501') return;
      s.tries.forEach((t, i) => { out[i].tries += t; });
      if (s.winner !== null) {
        const o = out[s.winner], last = s.visits[s.visits.length - 1];
        o.hits++; o.checkout = Math.max(o.checkout, last.score);
        o.leg = o.leg ? Math.min(o.leg, used[s.winner]) : used[s.winner];
      }
    });
    return out;
  }
  // Nápověda zavření: běžně doporučované cesty na double pro tři šipky. Kde v tabulce nic není (nebo zbývá míň šipek),
  // vybere se cesta s nejnižší cenou: každá šipka navíc něco stojí, zavírá se nejradši na D20 a D16, cestou je single jistější než triple.
  const CHART = { 61: 'T15 D8', 62: 'T10 D16', 63: 'T13 D12', 64: 'T16 D8', 65: 'T19 D4', 66: 'T10 D18', 67: 'T17 D8', 68: 'T20 D4', 69: 'T19 D6', 70: 'T18 D8',
    71: 'T13 D16', 72: 'T16 D12', 74: 'T14 D16', 75: 'T17 D12', 78: 'T18 D12', 79: 'T19 D11', 95: 'T19 D19', 99: 'T19 S10 D16', 101: 'T17 S10 D20',
    121: 'T20 T11 D14', 122: 'T18 T18 D7', 123: 'T19 T16 D9', 124: 'T20 T16 D8', 125: 'T18 T13 D16', 126: 'T19 T19 D6', 127: 'T20 T17 D8', 128: 'T18 T14 D16',
    129: 'T19 T16 D12', 130: 'T20 T18 D8', 131: 'T20 T13 D16', 132: 'T20 T16 D12', 134: 'T20 T14 D16', 135: 'T20 T17 D12', 139: 'T19 T14 D20', 142: 'T20 T14 D20',
    145: 'T20 T15 D20', 148: 'T20 T16 D20' };
  const CODES = [225, 125, ...[3, 2, 1].flatMap(m => Array.from({ length: 20 }, (_, i) => m * 100 + 20 - i))];
  const LAST = { 20: 0, 16: 0, 18: 2, 12: 2, 10: 2, 8: 2, 14: 3, 4: 3, 6: 3, 25: 8 }, TRIPLE = { 20: 2, 19: 2.5, 18: 3, 17: 3.5, 16: 4.5, 15: 5 };
  const lastCost = d => mult(d) === 2 ? LAST[field(d)] ?? (field(d) % 2 ? 3.5 : 4) : mult(d) === 1 ? 0 : 3;
  const wayCost = d => d === 125 ? 2.5 : d === 225 ? 6 : mult(d) === 1 ? 1 - field(d) / 100 : mult(d) === 3 ? TRIPLE[field(d)] ?? 6 : 5.5;
  function best(rem, left, rule) {
    let r = null;
    for (const d of CODES) {
      const v = value(d), end = v === rem;
      if (v > rem || (end && !fits(d, rule)) || (!end && left === 1)) continue;
      const rest = end ? null : best(rem - v, left - 1, rule);
      if (!end && !rest) continue;
      const cost = 3 + (end ? lastCost(d) : wayCost(d) + rest.cost);
      if (!r || cost < r.cost) r = { cost, darts: end ? [d] : [d, ...rest.darts] };
    }
    if (r) r.darts = [...r.darts.slice(0, -1).sort((x, y) => value(y) - value(x)), r.darts[r.darts.length - 1]];   // nejtěžší pole první
    return r;
  }
  function route(rem, left, rule) {
    const known = rule === 'double' && CHART[rem] && CHART[rem].split(' ');
    return known && known.length <= left ? { darts: known.map(t => 100 * ' SDT'.indexOf(t[0]) + +t.slice(1)) } : best(rem, left, rule);
  }
  const seen = {};
  // { darts, setup }: setup = teď zavřít nejde, poslední šipkou si jde nechat dobrý double na příště. Nic = null.
  function finish(rem, left, rule) {
    if (rem > 180 || rem < 1 || left < 1) return null;
    const k = `${rem}/${left}/${rule}`;
    if (k in seen) return seen[k];
    const r = route(rem, left, rule);
    if (r) return (seen[k] = { darts: r.darts, setup: false });
    const next = left === 1 && rule === 'double' && [20, 16, 18, 12, 10, 8].map(f => rem - 2 * f).find(v => v >= 1 && v <= 20);
    return (seen[k] = next ? { darts: [100 + next], setup: true, rest: rem - next } : null);
  }

  // Stav zápasu z vítězů legů. cfg: need = legů k výhře (setu), sets = setů k výhře (1 = bez setů),
  // by2 = za vyrovnaného stavu se hraje až do rozdílu dvou legů, jinak rozhodne jeden další leg.
  function score(cfg, n, winners) {
    const zero = () => Array(n).fill(0), s = { legs: zero(), sets: zero(), total: zero(), log: [], champion: -1 };
    for (const w of winners) {
      if (s.champion >= 0) break;
      s.legs[w]++; s.total[w]++;
      const lead = s.legs[w] - Math.max(...s.legs.filter((_, i) => i !== w));
      if (s.legs[w] < cfg.need || (cfg.by2 && cfg.need > 1 && lead < 2)) continue;
      s.sets[w]++; s.log.push(s.legs); s.legs = zero();
      if (s.sets[w] === (cfg.sets || 1)) s.champion = w;
    }
    return s;
  }
  const avg = o => o.darts ? 3 * (o.points || o.marks || 0) / o.darts : 0;

  const api = { TARGETS, mult, field, value, label, leg, stats, score, finish, avg };
  if (typeof module !== 'undefined') module.exports = api; else root.DARTS = api;
})(typeof window === 'undefined' ? globalThis : window);
