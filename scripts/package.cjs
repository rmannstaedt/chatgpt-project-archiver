const fs = require('node:fs');
const path = require('node:path');
const { Builder } = require('../dist/zip');
(async () => {
  const zip = new Builder();
  for (const entry of fs.readdirSync(path.resolve(__dirname, '../dist'), {withFileTypes:true})) {
    if (entry.isFile()) zip.add(entry.name, new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../dist', entry.name))));
  }
  fs.mkdirSync(path.resolve(__dirname, '../releases'), {recursive:true});
  const {version} = require('../dist/manifest.json');
  const output=path.resolve(__dirname,`../releases/chatgpt-project-archiver-${version}.zip`);
  fs.writeFileSync(output,Buffer.from(await zip.finish().arrayBuffer()));
  console.log(output);
})().catch(error=>{console.error(error);process.exitCode=1});
