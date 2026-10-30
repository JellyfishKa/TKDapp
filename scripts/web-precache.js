// After `expo export --platform web --output-dir dist/web`: writes the list of app files and a build version into
// dist/web/sw.js (public/sw.js is the template), so the service worker can open the app without internet.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'dist', 'web');
const SW = path.join(ROOT, 'sw.js');
const SKIP = new Set(['sw.js', 'index.html', 'metadata.json']);
const PLACEHOLDER = "const BUILD = { version: 'dev', files: [] }; // replaced by scripts/web-precache.js";

function list(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? list(full) : [path.relative(ROOT, full).split(path.sep).join('/')];
  });
}

const files = list(ROOT).filter(file => !SKIP.has(file)).sort();
const hash = crypto.createHash('sha256');
for (const file of ['index.html', ...files]) hash.update(file).update(fs.readFileSync(path.join(ROOT, file)));
const version = hash.digest('hex').slice(0, 16);
const source = fs.readFileSync(SW, 'utf8');
if (!source.includes(PLACEHOLDER)) throw new Error('dist/web/sw.js: placeholder not found (already processed?)');
fs.writeFileSync(SW, source.replace(PLACEHOLDER, `const BUILD = ${JSON.stringify({ version, files })};`));
console.log(`sw.js: ${files.length} files precached, version ${version}`);
