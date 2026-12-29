# Vlci – šipkařský tým

Statický web (GitHub Pages) s tabulkou a nejbližšími zápasy ze sipky.org.

## Nasazení
1. Nový repozitář na GitHubu, nahrát celý obsah této složky (včetně skryté složky `.github`).
2. Settings → Pages → Source: *Deploy from a branch*, větev `main`, složka `/ (root)`.
3. Settings → Actions → General → Workflow permissions → *Read and write permissions*.
4. Záložka Actions → *Aktualizace dat ze sipky.org* → Run workflow (první ruční spuštění ověří import).

## Jak to funguje
- `scripts/fetch_data.py` stáhne tabulku a rozpis a uloží `data.json`. Při chybě `data.json` nepřepíše a běh skončí chybou.
- `.github/workflows/update-data.yml` ho spouští každé 3 hodiny a změnu commitne.
- Kterou ligu stahovat, se nastavuje v aplikaci: *Správa → Liga*. Skript si aktuální ligu přečte z databáze; `scripts/config.json` je jen záloha, když databáze neodpoví.
- Lokální test: `python scripts/fetch_data.py`

## Databáze a přihlášení (Supabase)
1. Na supabase.com založ projekt (free), region EU.
2. SQL Editor → vlož celý `supabase/setup.sql` → Run. Výsledkem je tabulka **úvodních PINů** (zobrazí se jen jednou, ulož si ji).
3. Project Settings → API: zkopíruj *Project URL* a *anon / publishable key* do `assets/config.js`. Klíč `service_role` / `secret` nikdy nedávej do webu.
4. Commit a push. Hráči se přihlásí jménem + úvodním PINem a hned si ho změní.

Tabulky jsou před webem zavřené (zapnutá RLS bez politik). Web smí jen volat funkce v `setup.sql`, které kontrolují přihlášení a práva.

## Aktualizace verze 4 (karty, historie, statistiky, přezdívky)
- Spusť znovu celý `supabase/setup.sql` (je bezpečné: nemaže data, nemění PINy, hráče zakládá jen do prázdné tabulky).
- `assets/config.js` se nepřepisuje (jsou v něm tvoje klíče).
- Po nasazení spusť ručně workflow *Aktualizace dat ze sipky.org*; historie zápasů se sbírá a slučuje, starší záznamy se nemažou.

## Správa ligy a zápasů (verze 3.11)
- Jednorázově spusť znovu celý `supabase/setup.sql` (přidá tabulky `leagues` a `fixtures`, stávající data nechá být).
- Záložka *Správa* se v menu pod *Více* ukazuje jen správcům a má části *Zápasy*, *Liga* a *Hráči*.
- Rozpis se dál stahuje ze sipky.org do `data.json`. V tabulce `fixtures` jsou jen ruční zápasy a úpravy správce, které mají přednost. Jakmile sipky.org zveřejní výsledek, platí data odtud.
- Změna data zápasu smaže odpovědi v docházce na původní den a občerstvení přesune na nový termín.
- Nová sezona: *Správa → Liga → Přidat ligu nebo sezonu*, vlož odkaz na rozpis ligy. Data se stáhnou do 3 hodin, nebo hned po ručním spuštění workflow.

## Tréninky (verze 3.12)
- Jednorázově spusť znovu celý `supabase/setup.sql` (přidá tabulky `trainings` a `training_players`, stávající data nechá být). Do té doby záložka *Trénink* ukazuje, že čeká na aktualizaci databáze.
- Správce na záložce *Trénink* zadá datum, čas a místo, každý hráč se tam sám přihlásí nebo odhlásí. Vidí jen svou účast a celkový počet přihlášených.
- Trénink zmizí ze seznamu den po konání. Změna data smaže přihlášení na původní den.

## Tréninkové zápasy (verze 3.17)
- Jednorázově spusť znovu celý `supabase/setup.sql` (přidá tabulky `practice_matches`, `practice_players` a `practice_legs`, stávající data nechá být). Do té doby část *Trénink → Zápasy* ukazuje, že čeká na aktualizaci databáze.
- Zápas dvou hráčů na jednom telefonu, soupeř může být host (jen jméno, bez účtu). Hry: 501 Double Out a Cricket Cut Throat, střed je 25 a 50.
- Od verze 3.18 jde hrát na sety a zvolit, jestli za vyrovnaného stavu na legy rozhodne další leg, nebo rozdíl dvou legů (platí v každém setu). Je potřeba znovu spustit celý `supabase/setup.sql`.
- V 501 appka radí zavření podle zbytku a počtu zbývajících šipek (`finish` v `assets/darts.js`; doporučené cesty jdou upravit v tabulce `CHART`).
- Rozehraný zápas je jen v telefonu. Do databáze se uloží jednou, až po dohrání. Všechny šipky legu jsou v jednom řádku.
- Uložený zápas vidí jeho hráči a ten, kdo ho zapsal. Ten ho může ukázat celému týmu. Smazat ho smí on nebo správce.
- *Statistiky → Trénink* (verze 3.19) sčítá uložené zápasy, je potřeba znovu spustit celý `supabase/setup.sql`. Hráč vidí svoje čísla ze všech svých zápasů, čísla ostatních jen ze zápasů ukázaných týmu. Hosté se nepočítají.
- Pravidla a počítání jsou v `assets/darts.js`, obrazovky v `assets/match.js`.

## Seznam verzí
`changelog.json`: nová verze se přidává **na začátek** seznamu (pole `new` = nové věci, `fix` = opravy). První záznam se zobrazí v patičce jako aktuální verze. Při změně skriptů nebo stylů zvyš také číslo `?v=` v `index.html`, aby si prohlížeče stáhly čerstvé soubory. Obojí najednou udělá `node dev/release.mjs` (viz `CLAUDE.md`).

## Sponzoři
Záložka *Sponzoři* čte soubor `sponzori.json` v kořeni repozitáře. Prázdný seznam `[]` zobrazí text „Sponzory brzy doplníme“. Sponzor se přidá jako položka seznamu, zobrazují se v uvedeném pořadí:

```json
[
  {
    "name": "Pivnice U Dvořáků",
    "logo": "assets/sponzori/u-dvoraku.png",
    "url": "https://www.example.cz",
    "text": "Domácí hospoda Vlků"
  }
]
```

- `name` je povinné, ostatní pole jsou volitelná.
- `logo`: obrázek nahraj do `assets/sponzori/` (ideálně čtvercový PNG nebo SVG, aspoň 112 × 112 px). Bez loga se zobrazí první písmeno názvu.
- `url` musí začínat `https://` nebo `http://`, jinak se odkaz nezobrazí.
- `text`: krátký popis na jeden řádek.
