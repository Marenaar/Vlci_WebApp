# Vlci: mapa projektu pro vývoj

Web šipkařského týmu. Čisté HTML/CSS/JS bez buildu a bez závislostí, GitHub Pages z `main`, databáze Supabase. Texty, komentáře a commity česky.

## Jak šetřit čas a tokeny
- Nečti celé soubory. Najdi část přes `grep -n "/\* -----\|function " assets/team.js` a čti jen ten rozsah řádků. Celý `team.js` (~50 kB) je potřeba málokdy.
- Obrázky, `data.json` a starší záznamy v `changelog.json` nečti. Historii v gitu zaplňují commity „Aktualizace dat“: `git log --oneline --invert-grep --grep="Aktualizace dat"`.
- Nepiš vlastní testovací server ani napodobeninu databáze, jsou v `dev/`. Nejdřív spusť kontrolu, snímek dělej jen kvůli vzhledu a jen té obrazovky, která se změnila.

## Kde co je
| Soubor | Obsah |
|---|---|
| `index.html` | kostra: záložka = `<div class="tab" id="t-…">` s kartou `<section id="…">`, spodní menu `.nav` (nejvýš šest položek i se Správou), Profil vpravo v hlavičce |
| `assets/app.js` | veřejná část: záložky (`TABS`, `route`), Verze, sloučení rozpisu (`merge`), příští zápas, tabulka, historie, sponzoři, obnovení přetažením dolů (`#ptr`), kalendář |
| `assets/team.js` | vše přes databázi: přihlášení, docházka a občerstvení, Trénink, Statistiky, Profil, Správa (zápasy, liga, hráči) |
| `assets/darts.js` | pravidla a počítání šipkových her, bez obrazovky |
| `assets/match.js` | tréninkové zápasy (`#zapasy`) a Statistiky → Trénink (`#hra`); přihlášení a `rpc` bere z `window.VLCI_TEAM` |
| `assets/style.css` | všechny styly; barvy jsou proměnné v `:root`, části mají komentáře |
| `supabase/setup.sql` | celé schéma i funkce; spouští ho ručně uživatel |
| `scripts/fetch_data.py` | import ze sipky.org do `data.json`, workflow každé 3 hodiny |
| `sponzori.json`, `changelog.json` | obsah záložek Sponzoři a Verze (formát v `README.md`) |

## Jak to drží pohromadě
- `app.js` stáhne `data.json` a RPC `schedule`, sloučí je (`merge`), uloží do `window.VLCI_DATA` a vyvolá `vlci-data`; na to se překreslí `team.js`. Další události: `vlci-tab` (změna záložky), `vlci-refresh`. `VLCI_RELOAD()` načte data znovu.
- `team.js`: stav je v proměnných nahoře (`S` = přihlášený, `next` = příští zápas, `tab`). Každá karta má `render…()`, který přepíše celé HTML přes `show(box, html)`. Kliknutí a formuláře řeší jeden společný `click` a `submit` dole podle `data-*` a `data-f`. Nový `data-*` atribut tlačítka patří i do `KEYS`, jinak se po překreslení ztratí fokus.
- Databáze: `rpc('funkce', { p_token, … })`. Tabulky jsou z webu zavřené, každá funkce začíná `_auth(p_token)` a správcovská kontroluje `is_admin`. Chyba = `raise exception 'kod'` a český text v `MSG`.
- Text od uživatelů vždy přes `E()` v `team.js` nebo `esc()` v `app.js`.

## Postupy
- **Nová záložka:** `index.html` (div `t-…` a odkaz v menu), `TABS` v `app.js`, `boxes`, `HEAD` a `render…` v `team.js`, volání v `renderAll` a u `vlci-tab`.
- **Nová funkce databáze:** `setup.sql` (jde spustit opakovaně, nemaže data; `revoke` u pomocných, `grant execute … to anon` u veřejných), `MSG`, napodobenina v `dev/mock.mjs`. Do PR napiš, že uživatel musí znovu spustit `setup.sql`; web musí do té doby fungovat (chyba `no_fn`).
- **Vydání** (každá změna viditelná pro hráče): `node dev/release.mjs 3.17 "Název" --new "…" --fix "…"` zapíše verzi a zvedne `?v=`. Běží-li víc větví naráz, číslo verze ověř proti `origin/main`.

## Kontrola
```
node dev/check.mjs                                               # všechny záložky a hlavní akce, asi 5 s, vypíše jen chyby
node dev/check.mjs shot sprava --role spravce --click "Hráči"    # snímek, vypíše cestu
```
Role: `host`, `hrac`, `spravce`, `novy`. Další volby: `--w 320`, `--hd` (snímek pro uživatele), `--out`. Novou akci přidej jako řádek do `flows` v `dev/check.mjs`. Kontrola neověřuje SQL ani skutečnou databázi; Supabase ani sipky.org nejsou z cloudu dostupné.

## Pravidla
- Musí fungovat na telefonu od 320 px, ovládání aspoň 44 px vysoké.
- Správcova změna cizích dat nikdy na jeden dotyk: otevřít, vybrat, potvrdit.
- Nikdy necommituj PINy ani klíč `service_role`.
- Změny přes větev a PR, merge dělá uživatel.
