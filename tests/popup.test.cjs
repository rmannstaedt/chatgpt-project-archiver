const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { IDBFactory } = require('fake-indexeddb');
const { load, projectURL, root } = require('./helpers.cjs');

const html = fs.readFileSync(path.join(root, 'dist/popup.html'), 'utf8');
const manifest = require('../dist/manifest.json');

async function setup({tab = {id:42,url:projectURL}, preferences = {}, storage, create, installed = true,
  popupUrl = 'moz-extension://local/popup.html', indexedDB = new IDBFactory(), installedManifest = manifest,
  incognito = false} = {}) {
  const elements = {}, created = [];
  let closed = false;
  for (const id of ['url','start','status','showSaveAs','userName','assistantName','includeMedia','incremental',
    'speakerHint','clearCache','openAbout','aboutDialog','popupVersion','aboutVersion','aboutAuthor']) {
    const tag = html.match(new RegExp(`<[^>]+ id="${id}"[^>]*>`))[0];
    const defaultValue = /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? '';
    elements[id] = {
      id, defaultValue, value:defaultValue, checked:/\bchecked\b/.test(tag),
      maxLength:Number(/maxlength="(\d+)"/.exec(tag)?.[1] ?? -1), disabled:/\bdisabled\b/.test(tag),
      addEventListener(event, listener) { this[event] = listener; },
      showModal() { this.open = true; }
    };
  }
  const local = storage ?? {
    async get(keys) { return Object.fromEntries(keys.map(key => [key, preferences[key]])); },
    async set(values) { Object.assign(preferences, values); }
  };
  const context = {
    document:{querySelector(selector) { return elements[selector.slice(1)]; }},
    browser:installed ? {
      extension: {inIncognitoContext: incognito},
      runtime: {getManifest: () => installedManifest},
      storage:storage === null ? undefined : {local},
      tabs:{
        query:async()=>[tab],
        create:async(options)=>{ if (create) await create(); created.push(options); }
      }
    } : undefined,
    window:{close(){closed=true;}}, location:{href:popupUrl}, URL, URLSearchParams, indexedDB
  };
  vm.createContext(context);
  vm.runInContext(load('cache'),context);
  vm.runInContext(load('popup'),context);
  await new Promise(setImmediate);
  return {elements,created,context,get closed(){ return closed; }};
}

test('popup uses the active Project tab, Aven default and current export choices', async () => {
  const popup = await setup();
  assert.equal(popup.elements.url.value, projectURL);
  await popup.elements.start.click();
  assert(popup.closed);
  const query = new URL(popup.created[0].url).searchParams;
  assert.equal(query.get('tab'),'42');
  assert.equal(query.get('userName'),'You');
  assert.equal(query.get('assistantName'),'Aven');
  assert.equal(query.get('media'),'1');
  assert.equal(query.get('incremental'),'1');
  assert.equal(query.get('ask'),'1');
});

test('edited speaker names survive reopening the popup without starting an export', async () => {
  const preferences = {};
  const first = await setup({preferences});
  for (const [field, value] of [['userName','Taylor'], ['assistantName','  Custom Aven  ']]) {
    first.elements[field].value = value;
    first.elements[field].input();
  }
  assert.equal(first.created.length,0);
  const next = await setup({preferences});
  assert.equal(next.elements.userName.value,'Taylor');
  assert.equal(next.elements.assistantName.value,'Custom Aven');
  await next.elements.start.click();
  assert.equal(new URL(next.created[0].url).searchParams.get('assistantName'),'Custom Aven');

  next.elements.assistantName.value = '';
  next.elements.assistantName.input();
  const reset = await setup({preferences});
  assert.equal(reset.elements.assistantName.value,'Aven');
  assert.equal(reset.elements.userName.value,'Taylor');
});

test('a private popup uses edited speaker names without saving them', async () => {
  const preferences = {assistantName:'Previously saved'};
  const popup = await setup({preferences, incognito:true});
  assert.equal(popup.elements.assistantName.value, 'Aven');
  assert.match(popup.elements.speakerHint.textContent, /private export only/);
  popup.elements.assistantName.value = 'Private speaker';
  await popup.elements.start.click();
  assert.equal(new URL(popup.created[0].url).searchParams.get('assistantName'), 'Private speaker');
  assert.equal(preferences.assistantName, 'Previously saved');
});

test('speaker preference storage errors leave the current export usable', async () => {
  const unavailable = async () => { throw new Error('Storage unavailable'); };
  const popup = await setup({storage:{get:unavailable,set:unavailable}});
  assert.match(popup.elements.speakerHint.textContent,/Could not load/);
  popup.elements.assistantName.value = 'Custom Aven';
  popup.elements.assistantName.input();
  await popup.elements.start.click();
  assert.match(popup.elements.speakerHint.textContent,/Could not save/);
  assert.equal(new URL(popup.created[0].url).searchParams.get('assistantName'),'Custom Aven');
});

test('missing Firefox storage permission cannot prevent the export button from working', async () => {
  const popup = await setup({storage:null});
  assert.equal(popup.elements.url.value,projectURL);
  assert.equal(popup.elements.assistantName.disabled,false);
  popup.elements.assistantName.value = 'Current Aven';
  popup.elements.assistantName.input();
  await popup.elements.start.click();
  assert.match(popup.elements.speakerHint.textContent,/Could not save/);
  assert.equal(new URL(popup.created[0].url).searchParams.get('assistantName'),'Current Aven');
});

test('export opens with the shown name while preference reads and writes are pending', async () => {
  let finishLoad;
  const popup = await setup({storage:{
    get:() => new Promise(resolve => { finishLoad = resolve; }),
    set:() => new Promise(() => {})
  }});
  assert.equal(popup.elements.assistantName.disabled,false);
  popup.elements.assistantName.value = 'Current Aven';
  popup.elements.assistantName.input();
  const exportStarted = popup.elements.start.click();
  await new Promise(setImmediate);
  assert.equal(new URL(popup.created[0].url).searchParams.get('assistantName'),'Current Aven');
  finishLoad({assistantName:'Earlier Aven',userName:'Saved User'});
  await exportStarted;
  assert.equal(popup.elements.assistantName.value,'Current Aven');
  assert.equal(popup.elements.userName.value,'Saved User');
});

test('popup opens the sibling exporter for both installation paths without waiting for the content script', async () => {
  for (const prefix of ['', 'dist/']) {
    const popup = await setup({popupUrl:`moz-extension://local/${prefix}popup.html`});
    await popup.elements.start.click();
    assert.equal(new URL(popup.created[0].url).pathname, `/${prefix}exporter.html`);
  }
});

test('opening popup.html directly explains how to open the Firefox add-on', async () => {
  const popup = await setup({installed:false});
  assert.equal(popup.elements.start.disabled,true);
  assert.equal(popup.elements.openAbout.disabled,true);
  assert.match(popup.elements.status.textContent,/Load manifest\.json.*toolbar/);
});

test('the toolbar and About show the installed manifest version and author', async () => {
  const popup = await setup({ installedManifest: { version: '42.3.7', author: 'Example Author' } });
  assert.equal(popup.elements.popupVersion.textContent, 'Version 42.3.7');
  assert.equal(popup.elements.openAbout.disabled, false);
  popup.elements.openAbout.click();
  assert.equal(popup.elements.aboutDialog.open, true);
  assert.equal(popup.elements.aboutVersion.textContent, 'Version 42.3.7');
  assert.equal(popup.elements.aboutAuthor.textContent, 'Example Author');
  assert.equal(popup.created.length, 0);
});

test('the popup reports exporter tab creation errors separately from ChatGPT connectivity', async () => {
  const popup = await setup({create:() => { throw new Error('Tab creation failed'); }});
  await popup.elements.start.click();
  assert.equal(popup.created.length,0);
  assert.equal(popup.elements.start.disabled,false);
  assert.match(popup.elements.status.textContent,/Could not open the exporter tab/);
});

test('popup rejects foreign project URLs and missing source tab', async () => {
  const popup = await setup();
  popup.elements.url.value='https://evil.com/g/g-p-0123456789abcdef0123456789abcdef';
  await popup.elements.start.click();
  assert.equal(popup.created.length,0);
  assert.match(popup.elements.status.textContent,/Project link/);

  const absent = await setup({tab:{id:42,url:'https://example.com/'}});
  absent.elements.url.value = projectURL;
  await absent.elements.start.click();
  assert.equal(absent.created.length,0);
  assert.match(absent.elements.status.textContent,/normal signed-in Firefox tab/);
});

test('clearing cached media leaves speaker preferences intact', async () => {
  const preferences = {assistantName:'Custom Aven'};
  const popup = await setup({preferences});
  const cache = vm.runInContext('new ArchiverCache.BrowserCache()', popup.context);
  await cache.put('example',{bytes:new ArrayBuffer(4)});
  await popup.elements.clearCache.click();
  assert.equal(await cache.get('example'),undefined);
  assert.match(popup.elements.status.textContent,/Future exports will download included media again/);
  assert.equal(preferences.assistantName,'Custom Aven');
});
