#!/usr/bin/env python3
"""Stáhne tabulku a rozpis ze sipky.org a uloží je do data.json.
Bez externích knihoven. Při chybě parsování data.json NEPŘEPÍŠE a skončí chybou."""
import json, re, sys, urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CFG = json.loads((Path(__file__).parent / "config.json").read_text(encoding="utf-8"))


class Tables(HTMLParser):
    """Sbírá tabulky jako [řádky][buňky]{t: text, links: [href]}; zvládá vnořené tabulky."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.done, self.a_cell = [], [], None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.stack.append([])
        elif not self.stack:
            return
        elif tag == "tr":
            self.stack[-1].append([])
        elif tag in ("td", "th") and self.stack[-1]:
            a = dict(attrs)
            span = int(a["colspan"]) if (a.get("colspan") or "").isdigit() else 1
            self.stack[-1][-1].append({"t": "", "links": [], "a": "", "span": span})
        elif tag == "a" and self.stack[-1] and self.stack[-1][-1]:
            cell = self.stack[-1][-1][-1]
            href = dict(attrs).get("href")
            if href:
                cell["links"].append(href)
            self.a_cell = cell if not cell["a"] else None
        elif tag == "br":
            self.handle_data(" ")
        if self.stack and self.stack[-1] and self.stack[-1][-1]:
            m = re.search(r"league_match_detail\(this,\s*'(\d+)'", dict(attrs).get("onclick") or "")
            if m:
                self.stack[-1][-1][-1]["links"].append("league_match=" + m.group(1))

    def handle_endtag(self, tag):
        if tag == "a":
            self.a_cell = None
        if tag == "table" and self.stack:
            self.done.append(self.stack.pop())

    def handle_data(self, d):
        if self.a_cell is not None:
            self.a_cell["a"] += d
        if self.stack and self.stack[-1] and self.stack[-1][-1]:
            self.stack[-1][-1][-1]["t"] += d


def tables(html):
    p = Tables()
    p.feed(html)
    return [t for t in p.done if t]


def clean(c):
    return re.sub(r"\s+", " ", c["t"]).strip()


def num(s):
    m = re.search(r"\d+", s)
    return int(m.group(0)) if m else 0


def link_id(cell, key):
    for l in cell["links"]:
        m = re.search(key + r"=(\d+)", l)
        if m:
            return int(m.group(1))


def parse_standings(html):
    for t in tables(html):
        head = [clean(c) for c in t[0]]
        if not {"Pořadí", "Družstvo", "Body"} <= set(head):
            continue
        out = []
        for r in t[1:]:
            txt = [clean(c) for c in r]
            if len(r) < 10:
                continue
            pairs = re.findall(r"(\d+)\s*:\s*(\d+)", " ".join(txt[8:]))
            if len(pairs) < 2:
                continue
            out.append({
                "rank": num(txt[0]), "id": link_id(r[1], "league_team"), "name": txt[1],
                "played": num(txt[2]), "wins": num(txt[3]) + num(txt[4]), "draws": num(txt[5]),
                "losses": num(txt[6]) + num(txt[7]),
                "score": [int(pairs[0][0]), int(pairs[0][1])],
                "legs": [int(pairs[1][0]), int(pairs[1][1])],
                "points": num([x for x in txt if x][-1]),
            })
        if out:
            return out
    return []


def parse_matches(html):
    out = []
    for t in tables(html):
        head = [clean(c) for c in t[0]]
        idx = {}
        for i, h in enumerate(head):
            for k in ("Datum", "Čas", "Kolo", "Domácí", "Hosté", "Hrací místo"):
                if h.startswith(k):
                    idx.setdefault(k, i)
        if len(idx) < 6:
            continue
        for r in t[1:]:
            if len(r) <= max(idx.values()):
                continue
            d = re.match(r"(\d+)\.(\d+)\.(\d{4})", clean(r[idx["Datum"]]))
            tm = re.search(r"(\d+):(\d+)", clean(r[idx["Čas"]]))
            if not d or not tm:
                continue
            pid = link_id(r[idx["Hrací místo"]], "place")
            out.append({
                "date": f"{d.group(3)}-{int(d.group(2)):02d}-{int(d.group(1)):02d}",
                "time": f"{int(tm.group(1)):02d}:{tm.group(2)}",
                "round": num(clean(r[idx["Kolo"]])),
                "home": {"id": link_id(r[idx["Domácí"]], "league_team"), "name": clean(r[idx["Domácí"]])},
                "away": {"id": link_id(r[idx["Hosté"]], "league_team"), "name": clean(r[idx["Hosté"]])},
                "place": {"id": pid, "name": clean(r[idx["Hrací místo"]]),
                          "address": CFG.get("venues", {}).get(str(pid))},
            })
    return out


def team_name(cell):
    return re.sub(r"\s+", " ", cell["a"]).strip() or clean(cell)


def columns(row):
    """Index sloupců s ohledem na colspan: [(první sloupec, buňka)]."""
    out, pos = [], 0
    for c in row:
        out.append((pos, c))
        pos += c.get("span", 1)
    return out


def parse_schedule(html):
    """Rozpis utkání, odehraná i neodehraná (u neodehraných je score None). Hlavička tabulky nemusí
    být na prvním řádku (na stránce družstva je nad ní název ligy), skóre bývá rozdělené do 3 buněk
    (colspan) a čas může chybět v hlavičce: pak je pod datem, buď v téže buňce, nebo na dalším řádku."""
    keys = ("Datum", "Čas", "Kolo", "Domácí", "Hosté", "Skóre", "Výsledek", "Hrací místo")
    out = []
    for t in tables(html):
        for hi, hrow in enumerate(t[:3]):
            idx = {}
            for pos, c in columns(hrow):
                h = clean(c)
                for k in keys:
                    if h.startswith(k):
                        idx.setdefault(k, (pos, c.get("span", 1)))
            if {"Datum", "Domácí", "Hosté"} <= idx.keys() and ("Skóre" in idx or "Výsledek" in idx):
                break
        else:
            continue
        sc = idx.get("Skóre", idx.get("Výsledek"))
        rows = t[hi + 1:]
        for ri, r in enumerate(rows):
            cols = columns(r)
            at = lambda k: next((c for p, c in cols if p == idx[k][0]), None) if k in idx else None
            span = lambda a, n: " ".join(clean(c) for p, c in cols if a <= p < a + n)
            date, home, away = at("Datum"), at("Domácí"), at("Hosté")
            if not (date and home and away):
                continue
            d = re.search(r"(\d+)\.\s*(\d+)\.\s*(\d{4})", clean(date))
            if not d or not link_id(home, "league_team") or not link_id(away, "league_team"):
                continue
            score = re.search(r"(\d+)\s*:\s*(\d+)", span(*sc))
            score = [int(score.group(1)), int(score.group(2))] if score else None
            if score == [0, 0]:   # nevyplněný zápis
                score = None
            tm = re.search(r"(\d+):(\d+)", clean(at("Čas") or date))
            if not tm and ri + 1 < len(rows) and rows[ri + 1]:   # čas pod datem na dalším řádku
                tm = re.fullmatch(r"(\d+):(\d+)", clean(rows[ri + 1][0]))
            place = at("Hrací místo")
            pid = link_id(place, "place") if place else None
            out.append({
                "date": f"{d.group(3)}-{int(d.group(2)):02d}-{int(d.group(1)):02d}",
                "time": f"{int(tm.group(1)):02d}:{tm.group(2)}" if tm else None,
                "round": num(clean(at("Kolo"))) if at("Kolo") else 0,
                "home": {"id": link_id(home, "league_team"), "name": team_name(home)},
                "away": {"id": link_id(away, "league_team"), "name": team_name(away)},
                "place": {"id": pid, "name": team_name(place) if place else "",
                          "address": CFG.get("venues", {}).get(str(pid))},
                "score": score,
                "match_id": next((link_id(c, "league_match") for c in r if link_id(c, "league_match")), None),
            })
    return out


def current_league():
    """Liga nastavená správcem v aplikaci (Správa → Liga). Když databáze neodpoví, platí config.json."""
    default = {"id": CFG["league"], "name": CFG["league_name"], "season": CFG["season"], "team_id": CFG["team_id"]}
    try:
        js = (ROOT / "assets" / "config.js").read_text(encoding="utf-8")
        url, key = (re.search(k + r":\s*'([^']+)'", js).group(1) for k in ("supabaseUrl", "supabaseKey"))
        req = urllib.request.Request(url + "/rest/v1/rpc/schedule", data=b"{}",
                                     headers={"apikey": key, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as r:
            cur = next(l for l in json.loads(r.read())["leagues"] if l["is_current"])
        return {"id": int(cur["league_id"]), "name": cur["name"], "season": cur["season"], "team_id": int(cur["team_id"])}
    except Exception as e:
        print("Nastavení ligy z databáze se nepodařilo načíst, používám config.json:", e, file=sys.stderr)
        return default


def get(params):
    req = urllib.request.Request(CFG["base"] + "?" + params,
                                 headers={"User-Agent": "VlciApp/1.0 (+https://github.com/Marenaar)"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("cp1250", errors="replace")  # sipky.org používá windows-1250


def main():
    league = current_league()
    me = league["team_id"]
    base = f"region={CFG['region']}&league={league['id']}"
    page = get(base + "&page=ligova-skupina")
    standings, nearest = parse_standings(page), parse_matches(page)
    schedule, complete = [], True
    for what, params in (("Rozpis ligy", base + "&page=rozpis-utkani"),
                         ("Historii družstva", f"region={CFG['region']}&page=rozpis-utkani&league_team={me}&played=1")):
        try:
            schedule += parse_schedule(get(params))
        except Exception as e:  # doplněk, tabulka a nejbližší zápasy stačí
            print(f"{what} se nepodařilo načíst:", e, file=sys.stderr)
            complete = False

    ours = lambda m: me in (m["home"]["id"], m["away"]["id"])
    in_table = any(s["id"] == me for s in standings)
    if not in_table and not any(ours(m) for m in nearest + schedule):
        sys.exit("Tabulku ani rozpis se nepodařilo načíst, data.json ponechán beze změny.")

    key = lambda m: (m["round"], m["home"]["id"], m["away"]["id"])
    results = [m for m in schedule if ours(m) and m["score"]]
    played, upcoming = {key(m) for m in results}, {}
    for m in nearest + [m for m in schedule if not m["score"]]:   # rozpis ligy doplní číslo utkání a místo
        if ours(m) and key(m) not in played:
            old = upcoming.get(key(m), {})
            upcoming[key(m)] = {**old, **{k: v for k, v in m.items() if v is not None and k != "score"}}
    mine = sorted(({**m, "time": m.get("time") or "15:00"} for m in upcoming.values()), key=lambda m: (m["date"], m["time"]))
    print(f"rozpis: {len(schedule)} řádků, {len(mine)} našich neodehraných")

    out = ROOT / "data.json"
    old = {}
    if out.exists():
        try:
            old = json.loads(out.read_text(encoding="utf-8"))
        except ValueError:
            pass
    same = old.get("league", {"id": CFG["league"]})["id"] == league["id"]
    if same and not complete:   # výpadek jedné stránky nesmí smazat už stažené zápasy
        have = {key(m) for m in mine} | played
        mine = sorted(mine + [m for m in old.get("next_matches", []) if key(m) not in have], key=lambda m: (m["date"], m["time"]))
    # záznamy z doby před správou lig nemají číslo ligy; všechny jsou z ligy v config.json
    hist = {(h["date"], h["home"]["id"], h["away"]["id"]): {"league": CFG["league"], **h} for h in old.get("history", [])}
    for r in results:   # nové výsledky přepíšou staré; starší záznamy se nikdy nemažou
        hist[(r["date"], r["home"]["id"], r["away"]["id"])] = {
            "league": league["id"], **{k: r[k] for k in ("date", "round", "home", "away", "score", "match_id")},
            "time": r["time"] or "00:00"}
    history = sorted(hist.values(), key=lambda h: (h["date"], h["time"]), reverse=True)
    print(f"historie: {len(history)} zápasů")

    sync = re.search(r"Poslední synchronizace:\s*(\d+\.\d+\.\d{4}\s+\d+:\d+)", page)
    data = {
        "source_sync": sync.group(1) if sync else None,
        "source_url": f"{CFG['base']}?{base}&page=ligova-skupina",
        "league": {k: league[k] for k in ("id", "name", "season")},
        "team": {"id": me, "name": CFG["team_name"]},
        "standings": standings if in_table else old.get("standings", []) if same else [],
        "next_matches": mine,
        "history": history,
    }
    new = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
    if not out.exists() or out.read_text(encoding="utf-8") != new:
        out.write_text(new, encoding="utf-8")
        print("data.json aktualizován")
    else:
        print("beze změny")


if __name__ == "__main__":
    main()
