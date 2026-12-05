#!/usr/bin/env node
/**
 * Builds the web version for GitHub Pages:
 *   https://<user>.github.io/<repo>/web/
 *
 * - expo export (single-page app) with base URL /<repo>/web
 * - copies the result to ./web, fills placeholders in index.html / sw.js
 * - root index.html redirects to ./web/, root 404.html serves the app for deep links,
 *   .nojekyll lets GitHub Pages serve the "_expo" folder.
 *
 *   npm run build:web            (repo name defaults to "Myreading"; override with PAGES_REPO)
 */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = process.env.PAGES_REPO ?? 'Myreading';
const base = `/${repo}/web`;
const out = join(root, 'dist-web');
const target = join(root, 'web');

rmSync(out, { recursive: true, force: true });
execSync(`npx expo export --platform web --output-dir dist-web --clear`, {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, EXPO_BASE_URL: base, NODE_ENV: 'production' },
});

const version = Date.now().toString(36);
const indexPath = join(out, 'index.html');
writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replaceAll('%BASE%', base));
const swPath = join(out, 'sw.js');
if (existsSync(swPath)) writeFileSync(swPath, readFileSync(swPath, 'utf8').replaceAll('%VERSION%', version));

// Assets from packages are exported under assets/node_modules/… (e.g. the icon fonts). That folder
// name is ignored by .gitignore, so the fonts would never be published (icons show as squares).
// Move them to assets/pkg/ and rewrite the references in the bundles.
const nm = join(out, 'assets', 'node_modules');
if (existsSync(nm)) {
  renameSync(nm, join(out, 'assets', 'pkg'));
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|html|json|css)$/.test(e.name)) {
        const src = readFileSync(p, 'utf8');
        const next = src.replaceAll('/assets/node_modules/', '/assets/pkg/');
        if (next !== src) writeFileSync(p, next);
      }
    }
  };
  walk(out);
}

// Keep the bundles of the previous build: a phone that still runs the old version (cached page)
// can then load the screens it asks for, instead of failing on deleted files (black screen).
const STATIC = join('_expo', 'static');
const listFiles = (dir, rel = '') =>
  existsSync(join(dir, rel))
    ? readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? listFiles(dir, join(rel, e.name)) : [join(rel, e.name)],
      )
    : [];
const historyPath = join(target, 'builds.json');
const history = existsSync(historyPath) ? JSON.parse(readFileSync(historyPath, 'utf8')) : [];
const previous = history[history.length - 1] ?? listFiles(join(target, STATIC));
const kept = new Map(previous.filter((f) => existsSync(join(target, STATIC, f))).map((f) => [f, readFileSync(join(target, STATIC, f))]));
const current = listFiles(join(out, STATIC));

rmSync(target, { recursive: true, force: true });
cpSync(out, target, { recursive: true });
rmSync(out, { recursive: true, force: true });
for (const [f, data] of kept) {
  const p = join(target, STATIC, f);
  if (!existsSync(p)) {
    execSync(`mkdir -p "${dirname(p)}"`);
    writeFileSync(p, data);
  }
}
writeFileSync(historyPath, JSON.stringify([current]));

// GitHub Pages: unknown paths (e.g. /web/reader/abc after a refresh) get 404.html → serve the app.
writeFileSync(join(root, '404.html'), readFileSync(join(target, 'index.html'), 'utf8'));
writeFileSync(
  join(root, 'index.html'),
  `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Novel Reader</title>
<meta http-equiv="refresh" content="0; url=./web/"><link rel="canonical" href="./web/"></head>
<body><a href="./web/">Mở Novel Reader</a></body></html>\n`,
);
writeFileSync(join(root, '.nojekyll'), '');
console.log(`\nWeb build ready in ./web (base ${base}).`);
