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
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

rmSync(target, { recursive: true, force: true });
cpSync(out, target, { recursive: true });
rmSync(out, { recursive: true, force: true });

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
