'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
// Keep the package reproducible from Windows and Linux source checkouts.
const readSource = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
fs.mkdirSync(dist, { recursive: true });
for (const file of ['exporter.html', 'style.css', 'LICENSE']) {
  fs.writeFileSync(path.join(dist, file), readSource(file));
}

// Keep the full About text available offline and use the repository license as its source.
const license = readSource('LICENSE')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const popup = readSource('popup.html');
const licenseMarker = '<!-- LICENSE -->';
if (popup.split(licenseMarker).length !== 2) throw new Error('Expected one license marker in popup.html.');
fs.writeFileSync(path.join(dist, 'popup.html'), popup.replace(licenseMarker, () => license));

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
// Both the workspace root and the standalone build can be loaded in Firefox.
function fromDist(file) {
  if (!file.startsWith('dist/')) throw new Error(`Root manifest path must point to dist/: ${file}`);
  return file.slice('dist/'.length);
}
manifest.browser_action.default_popup = fromDist(manifest.browser_action.default_popup);
for (const entry of manifest.content_scripts) entry.js = entry.js.map(fromDist);
fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
