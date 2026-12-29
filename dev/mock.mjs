// Napodobenina databáze a data.json pro dev/check.mjs. Data drží v paměti, jména jsou smyšlená, data se počítají od dneška.
// Nová funkce v setup.sql, kterou volá web = nová položka v RPC níže. Názvy parametrů se kontrolují proti setup.sql.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
export const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const err = m => { throw new Error(m); };
const OK = { ok: true };
const D = createRequire(import.meta.url)('../assets/darts.js');

/** Odehrané tréninkové zápasy: šipky padají podle pevné řady čísel, takže vyjdou vždy stejně. */
function playedMatches() {
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, skill = [0, .5, .35, .45, .6, .3, .4];
  const play = (id, game, ids, is_public, sets_to_win = 1) => {
    const m = { id, created_by: ids[0], played_at: new Date(Date.now() - id * 864e5).toISOString(), game, in: 'single', out: 'double', legs_to_win: 2, sets_to_win, by_two: false, is_public, legs: [] };
    const rules = { need: 2, sets: sets_to_win }, sc = () => D.score(rules, 2, m.legs.map(l => l.winner));
    while (sc().champion < 0) {
      const l = { starter: m.legs.length % 2, darts: [] };
      for (let s; (s = D.leg(m, 2, l.starter, l.darts)).winner === null;) {
        const aim = game === '501' ? (D.finish(s.rem[s.turn], 3 - s.cur.length % 3, 'double') || { darts: [320] }).darts[0] : 300 + (D.TARGETS.find((t, k) => t < 25 && s.marks[s.turn][k] < 3) || 0);
        l.darts.push(aim === 300 ? 125 : rnd() < skill[ids[s.turn] || 6] ? aim : rnd() < .7 ? 100 + (D.field(aim) === 25 ? 5 : D.field(aim)) : 0);
        l.winner = D.leg(m, 2, l.starter, l.darts).winner;
      }
      m.legs.push(l);
    }
    const s = sc(), st = D.stats(m, 2, m.legs);
    m.players = ids.map((p, i) => ({ id: p, guest: p ? null : 'Host Karel', legs: s.total[i], sets: s.sets[i], stats: st[i] }));
    return m;
  };
  return [[1, 2, true], [3, 1, false], [1, 4, true], [1, null, false], [2, 5, true], [1, 5, true], [5, 1, true], [2, 1, true, 2]].map((x, i) => play(i + 1, '501', x.slice(0, 2), x[2], x[3]))
    .concat(play(9, 'cricket_ct', [1, 2], true), play(10, 'cricket_ct', [3, 5], true));
}

/** Podpisy funkcí ze setup.sql: { název: [{ name, optional }] } */
export function sqlFunctions() {
  const sql = readFileSync(new URL('supabase/setup.sql', root), 'utf8'), out = {};
  for (const [, fn, args] of sql.matchAll(/create or replace function (\w+)\(([^)]*)\)/g))
    out[fn] = args.split(',').map(a => a.trim()).filter(Boolean).map(a => ({ name: a.split(/\s+/)[0], optional: / default /.test(a) }));
  return out;
}

export function dataJson() {
  const T = (id, name) => ({ id, name }), us = T(1, 'Vlci'), A = T(2, 'Šipkaři Líšeň'), B = T(3, 'Tři terče Brno B'), C = T(4, 'Bulls');
  const m = (n, round, home, away, extra) => ({ date: day(n), time: '15:00', round, home, away, match_id: 100 + round, ...extra });
  const pub = { id: 1, name: 'U Dvořáků, Brno', address: 'Hlavní 119, 624 00 Brno' }, out = { id: 2, name: 'Pivní bar Lidická, Brno', address: null };
  const row = (t, rank, points) => ({ rank, ...t, played: 6, wins: 3, draws: 0, losses: 3, score: [60, 48], legs: [140, 120], points });
  return {
    source_sync: `${day(0).split('-').reverse().map(Number).join('.')} 06:06`, source_url: 'https://www.sipky.org/',
    league: { id: 10, name: '2. liga F', season: '2026/27' }, team: us,
    standings: [row(A, 1, 15), row(us, 2, 12), row(B, 3, 9), row(C, 4, 3)],
    next_matches: [m(5, 7, us, A, { place: pub }), m(12, 8, B, us, { place: out }), m(19, 9, us, C, { place: pub })],
    history: [m(-7, 6, us, B, { score: [10, 8] }), m(-14, 5, C, us, { score: [12, 6] }), m(-21, 4, us, A, { score: [9, 9] })]
  };
}

/** role: 'host' (nepřihlášený) | 'hrac' | 'spravce' | 'novy' (musí si změnit PIN). PIN všech je 123456. */
export function createDb(role) {
  const players = ['Adam Rychlý', 'Bára Nováková', 'Cyril Dlouhopříjmenný-Novotný', 'David Král', 'Eva Malá', 'Filip Správce']
    .map((name, i) => ({ id: i + 1, name, nickname: i === 1 ? 'Barča' : null, active: true, is_admin: i === 5, plays: true, must_change: false }));
  const me = role === 'host' ? null : players[role === 'spravce' ? 5 : 0];
  if (role === 'novy') me.must_change = true;
  const session = p => ({ token: `t${p.id}`, player_id: p.id, name: p.name, nickname: p.nickname, is_admin: p.is_admin, must_change: p.must_change });
  const next = day(5);
  let attendance = [[2, 'yes'], [3, 'no'], [4, 'maybe']].map(([player, status]) => ({ match: next, player, status }));
  let catering = [], fixtures = [], id = 100;
  const leagues = [{ league_id: 10, name: '2. liga F', season: '2026/27', team_id: 1, is_current: true }];
  let trainings = [{ id: 1, date: day(2), time: '18:00', place: 'U Dvořáků, Hlavní 119', in: [2, 3] }];
  let practice = playedMatches();
  const find = (list, i) => list.find(x => x.id === i) || err('not_found');

  const sees = (m, p) => m.is_public || m.created_by === p.id || m.players.some(x => x.id === p.id);
  const nameOf = i => (x => x.nickname || x.name)(find(players, i));
  const practiceJson = ({ legs, created_by, ...m }, p) => ({ ...m, mine: created_by === p.id, can_delete: p.is_admin || created_by === p.id,
    players: m.players.map(x => ({ ...x, guest: !!x.guest, name: x.guest || nameOf(x.id) })) });
  // součty jako practice_stats v setup.sql
  const total = (list, i) => {
    const mine = list.map(m => ({ m, x: m.players.find(x => x.id === i) })).filter(r => r.x), num = k => mine.map(r => r.x.stats[k] || 0), add = k => num(k).reduce((a, b) => a + b, 0);
    if (!mine.length) return null;
    return { id: i, name: nameOf(i), matches: mine.length, wins: mine.filter(r => r.m.players[r.m.legs.at(-1).winner] === r.x).length,
      legs: mine.reduce((a, r) => a + r.x.legs, 0), legs_all: mine.reduce((a, r) => a + r.m.legs.length, 0),
      ...Object.fromEntries(['darts', 'points', 'marks', 's95', 's133', 's170', 'tries', 'hits'].map(k => [k, add(k)])),
      best: Math.max(...num('best')), checkout: Math.max(...num('checkout')), leg: Math.min(...num('leg').filter(Boolean).concat(999)) % 999 };
  };

  // (parametry, přihlášený hráč) => výsledek; err('kód') = chyba, kterou by vrátila databáze
  const RPC = {
    schedule: () => ({ leagues, fixtures }),
    player_list: () => players.filter(p => p.active).map(({ id, name, nickname }) => ({ id, name, nickname })),
    login: a => a.p_pin === '123456' ? session(find(players, a.p_player)) : { error: 'bad_login' },
    change_pin: (a, p) => { p.must_change = false; return OK; },
    set_nickname: (a, p) => { p.nickname = a.p_nick || null; return OK; },
    overview: (a, p) => ({ me: { id: p.id, name: p.name, nickname: p.nickname, is_admin: p.is_admin },
      players: players.filter(x => x.active && x.plays).map(({ id, name, nickname }) => ({ id, name, nickname })), attendance,
      catering: catering.map(c => ({ ...c, name: (x => x.nickname || x.name)(find(players, c.player)) })) }),
    set_attendance: (a, p) => {
      const player = a.p_player ?? p.id;
      attendance = attendance.filter(x => x.match !== a.p_match || x.player !== player);
      if (a.p_status) attendance.push({ match: a.p_match, player, status: a.p_status });
      return OK;
    },
    set_catering: a => { catering = catering.filter(c => c.match !== a.p_match); if (a.p_player) catering.push({ match: a.p_match, player: a.p_player }); return OK; },
    attendance_stats: () => ({ matches: 6, players: players.map((p, i) => ({ id: p.id, name: p.name, nickname: p.nickname, yes: 6 - i, no: i > 1 ? 1 : 0, maybe: 0 })) }),
    training_list: (a, p) => trainings.map(({ in: list, ...t }) => ({ ...t, count: list.length, mine: list.includes(p.id) })),
    set_training: (a, p) => { const t = find(trainings, a.p_training); t.in = t.in.filter(x => x !== p.id).concat(a.p_in ? p.id : []); return OK; },
    admin_save_training: a => {
      const t = a.p_id ? find(trainings, a.p_id) : { id: ++id, in: [] };
      if (a.p_id && t.date !== a.p_date) t.in = [];
      if (!a.p_id) trainings.push(t);
      Object.assign(t, { date: a.p_date, time: a.p_time, place: a.p_place });
      return { id: t.id };
    },
    admin_delete_training: a => { find(trainings, a.p_id); trainings = trainings.filter(t => t.id !== a.p_id); return OK; },
    practice_list: (a, p) => { const l = practice.filter(m => sees(m, p)), o = a.p_offset || 0;
      return { matches: l.slice(o, o + 20).map(m => practiceJson(m, p)), more: l.length > o + 20, sets: true, players: players.filter(x => x.active && x.plays).map(({ id, name, nickname }) => ({ id, name, nickname })) }; },
    practice_detail: (a, p) => { const m = find(practice.filter(x => sees(x, p)), a.p_id); return { match: practiceJson(m, p), legs: m.legs }; },
    save_practice: (a, p) => { const { players: pl, legs, ...m } = a.p_match, w = D.score({ need: m.legs_to_win, sets: m.sets_to_win, by2: m.by_two }, pl.length, legs.map(l => l.winner));
      practice.unshift({ ...m, id: ++id, created_by: p.id, legs, players: pl.map((x, i) => ({ id: x.id ?? null, guest: x.guest || null, legs: w.total[i], sets: w.sets[i], stats: x.stats })) }); return { id }; },
    set_practice_public: (a, p) => { find(practice.filter(m => m.created_by === p.id), a.p_id).is_public = a.p_public; return OK; },
    delete_practice: (a, p) => { find(practice.filter(m => m.created_by === p.id || p.is_admin), a.p_id); practice = practice.filter(m => m.id !== a.p_id); return OK; },
    practice_stats: (a, p) => {
      const out = { me: {}, team: {} };
      for (const g of ['501', 'cricket_ct']) {
        const all = practice.filter(m => m.game === g), mine = all.filter(m => m.players.some(x => x.id === p.id));
        if (mine.length) out.me[g] = { all: total(mine, p.id), last: total(mine.slice(0, 5), p.id) };
        const team = players.filter(x => x.active).map(x => total(all.filter(m => m.is_public), x.id)).filter(Boolean);
        if (team.length) out.team[g] = team;
      }
      return out;
    },
    admin_players: () => players,
    admin_add_player: a => { players.push({ id: ++id, name: a.p_name, nickname: null, active: true, is_admin: false, plays: a.p_plays, must_change: true }); return { id, pin: '654321' }; },
    admin_reset_pin: a => { find(players, a.p_player).must_change = true; return { pin: '654321' }; },
    admin_update_player: a => { Object.assign(find(players, a.p_player), { name: a.p_name, active: a.p_active, is_admin: a.p_is_admin, plays: a.p_plays }); return OK; },
    admin_save_league: a => {
      let l = leagues.find(x => x.league_id === a.p_old);
      if (a.p_current) leagues.forEach(x => { x.is_current = false; });
      if (!l) leagues.push(l = { is_current: false });
      Object.assign(l, { league_id: a.p_league, name: a.p_name, season: a.p_season, team_id: a.p_team, is_current: l.is_current || !!a.p_current });
      return OK;
    },
    admin_save_fixture: a => {
      const f = a.p_id ? find(fixtures, a.p_id) : { id: ++id, league_id: a.p_league, original_date: null }, prev = a.p_id ? f.match_date : a.p_from;
      if (!a.p_id) fixtures.push(f);
      Object.assign(f, { match_id: a.p_match, round: a.p_round, match_date: a.p_date, match_time: a.p_time, home: a.p_home, opponent: a.p_opponent, place: a.p_place || '' });
      if (a.p_postpone) f.original_date = f.original_date || prev;
      if (prev && prev !== a.p_date) attendance = attendance.filter(x => x.match !== prev);
      return { id: f.id };
    },
    admin_delete_fixture: a => { find(fixtures, a.p_id); fixtures = fixtures.filter(f => f.id !== a.p_id); return OK; }
  };

  const sig = sqlFunctions(), problems = [];
  const PUBLIC = ['schedule', 'player_list', 'login'];
  return {
    session: me && session(me), problems,
    call(fn, args) {
      const bad = t => { problems.push(t); return { status: 404, body: { code: 'PGRST202', message: t } }; };
      if (!sig[fn]) return bad(`rpc ${fn}: funkce není v supabase/setup.sql`);
      const known = sig[fn].map(p => p.name), extra = Object.keys(args).filter(k => !known.includes(k)), missing = sig[fn].filter(p => !p.optional && !(p.name in args)).map(p => p.name);
      if (extra.length || missing.length) return bad(`rpc ${fn}: parametry nesedí se setup.sql (navíc: ${extra.join(', ') || '–'}; chybí: ${missing.join(', ') || '–'})`);
      if (!RPC[fn]) return bad(`rpc ${fn}: doplň napodobeninu do dev/mock.mjs`);
      try {
        const p = players.find(x => `t${x.id}` === args.p_token);
        if (!PUBLIC.includes(fn) && !p) err('not_logged_in');
        if (p && p.must_change && fn !== 'change_pin') err('must_change');
        if (fn.startsWith('admin_') && !p.is_admin) err('forbidden');
        return { status: 200, body: RPC[fn](args, p) };
      } catch (e) {
        if (!/^[a-z_]+$/.test(e.message)) problems.push(`rpc ${fn}: ${e.message}`);
        return { status: 400, body: { message: e.message } };
      }
    }
  };
}
