// Nová verze: zapíše ji na začátek changelog.json a zvedne ?v= u stylů a skriptů v index.html.
//   node dev/release.mjs 3.17 "Název verze" --new "Co je nového" --new "Další věc" --fix "Co je opraveno"
import { readFileSync, writeFileSync } from 'node:fs';
const [version, title, ...rest] = process.argv.slice(2);
const pick = k => rest.flatMap((x, i) => x === k ? [rest[i + 1]] : []).filter(Boolean);
const added = pick('--new'), fix = pick('--fix');
if (!/^\d+\.\d+$/.test(version || '') || !title || title.startsWith('--') || !(added.length || fix.length)) {
  console.error('Použití: node dev/release.mjs 3.17 "Název" --new "…" --fix "…"'); process.exit(1);
}
const log = new URL('../changelog.json', import.meta.url), html = new URL('../index.html', import.meta.url);
const list = JSON.parse(readFileSync(log, 'utf8'));
if (list.some(v => v.version === version)) { console.error(`Verze ${version} už v changelog.json je.`); process.exit(1); }
const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
list.unshift({ version, date, title, ...(added.length && { new: added }), ...(fix.length && { fix }) });
const page = readFileSync(html, 'utf8'), re = /(assets\/(?:style\.css|\w+\.js)\?v=)(\d+)/g;
const v = Math.max(...[...page.matchAll(re)].map(m => +m[2])) + 1;
writeFileSync(log, JSON.stringify(list, null, 1) + '\n');
writeFileSync(html, page.replace(re, `$1${v}`));
console.log(`Verze ${version}, ?v=${v}`);
