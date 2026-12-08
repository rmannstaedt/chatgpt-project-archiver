'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
for (const file of ['popup.html', 'exporter.html', 'style.css', 'LICENSE']) {
  fs.copyFileSync(path.join(root, file), path.join(root, 'dist', file));
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
// Both the workspace root and the standalone build can be loaded in Firefox.
function fromDist(file) {
  if (!file.startsWith('dist/')) throw new Error(`Root manifest path must point to dist/: ${file}`);
  return file.slice('dist/'.length);
}
manifest.browser_action.default_popup = fromDist(manifest.browser_action.default_popup);
for (const entry of manifest.content_scripts) entry.js = entry.js.map(fromDist);
fs.writeFileSync(path.join(root, 'dist', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
