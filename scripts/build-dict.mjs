/**
 * Builds the bundled dictionary: data/dictionaries/builtin-vi.txt → builtin-vi.json.
 * Uses the app's own TXT parser so the file format is checked the same way imports are.
 *   node scripts/build-dict.mjs
 */
import { buildSync } from 'esbuild';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(mkdtempSync(join(tmpdir(), 'dict-')), 'format.mjs');
buildSync({ entryPoints: [join(root, 'src/core/dict/format.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { parseTxt, slotKey } = await import(pathToFileURL(out).href);

const src = join(root, 'data/dictionaries/builtin-vi.txt');
const parsed = parseTxt(readFileSync(src, 'utf8'), 'builtin-vi.txt');
if (parsed.invalid) {
  console.error('Invalid lines:', parsed.errors);
  process.exit(1);
}
const bySlot = new Map();
let dupes = 0;
for (const e of parsed.entries) {
  const k = slotKey(e);
  if (bySlot.has(k)) {
    dupes++;
    console.warn(`duplicate: ${e.source} (${bySlot.get(k).target} → ${e.target})`);
  }
  bySlot.set(k, e);
}
const dictionary = [...bySlot.entries()].map(([k, e]) => ({ id: `b:${k}`, ...e }));
const counts = {};
for (const e of dictionary) counts[e.category] = (counts[e.category] ?? 0) + 1;
const json = {
  version: 1,
  language: 'vi-convert→vi',
  name: 'Từ điển Thuần Việt có sẵn',
  source: 'Myreading (biên soạn riêng)',
  license: 'CC0-1.0',
  dictionary,
};
writeFileSync(join(root, 'data/dictionaries/builtin-vi.json'), JSON.stringify(json) + '\n');
console.log(`builtin-vi.json: ${dictionary.length} entries`, counts, dupes ? `(${dupes} duplicates merged)` : '');
