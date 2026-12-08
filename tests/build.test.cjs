const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {root}=require('./helpers.cjs');
for (const base of [root, path.join(root,'dist')]) test(`Firefox manifest resolves runnable files in ${base === root ? 'workspace root' : 'dist'}`, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(base,'manifest.json')));
  const popup = path.join(base,manifest.browser_action.default_popup);
  for (const page of [popup,path.join(path.dirname(popup),'exporter.html')]) {
    const html = fs.readFileSync(page,'utf8');
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)];
    assert(scripts.length > 0);
    for (const [,file] of scripts) assert(fs.existsSync(path.resolve(path.dirname(page),file)), `Missing ${file} for ${page}`);
  }
  for (const file of manifest.content_scripts.flatMap(entry => entry.js)) assert(fs.existsSync(path.join(base,file)),`Missing ${file}`);
});

test('Firefox package has local script references, Manifest V2 and no Node runtime dependency',()=>{
  const dir=path.join(root,'dist'),manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json')));
  assert.equal(manifest.manifest_version, 2);
  const gecko = manifest.browser_specific_settings.gecko;
  assert.equal(gecko.strict_min_version, '140.0');
  assert.deepEqual(gecko.data_collection_permissions.required, ['authenticationInfo', 'websiteContent']);
  assert(!manifest.permissions.includes('tabs'));
  for(const html of ['popup.html','exporter.html']){const source=fs.readFileSync(path.join(dir,html),'utf8');for(const match of source.matchAll(/<script src="([^"]+)"/g)){assert(!match[1].includes('://'));assert(fs.existsSync(path.join(dir,match[1])));}}
  for(const script of manifest.content_scripts.flatMap(c=>c.js))assert(fs.existsSync(path.join(dir,script)));
  for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.js')))assert(!/\brequire\s*\(|\beval\s*\(/.test(fs.readFileSync(path.join(dir,file),'utf8')),file);
});

test('the standalone Firefox build includes the repository license', () => {
  const sourceNotice = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n');
  const packagedNotice = fs.readFileSync(path.join(root, 'dist', 'LICENSE'), 'utf8');
  assert.equal(packagedNotice, sourceNotice);
});

test('the built About dialog embeds the full notice and points to installed metadata', () => {
  const sourceNotice = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const popup = fs.readFileSync(path.join(root, 'dist', 'popup.html'), 'utf8');
  const expectedNotice = sourceNotice.replace(/\r\n/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  assert.equal(/<pre id="aboutLicense"[^>]*>([\s\S]*?)<\/pre>/.exec(popup)?.[1], expectedNotice);
  assert.match(popup, /<form method="dialog">/);

  const manifest = require('../manifest.json');
  const builtManifest = require('../dist/manifest.json');
  assert.equal(builtManifest.author, 'Franz Ruben Mannstaedt');
  assert.equal(builtManifest.author, manifest.author);
  for (const metadata of [manifest, builtManifest, require('../package-lock.json')]) {
    assert.equal(metadata.version, require('../package.json').version);
  }
});
