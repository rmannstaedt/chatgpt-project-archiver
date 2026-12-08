const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { resolveObjectURL } = require('node:buffer');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const pid = 'g-p-0123456789abcdef0123456789abcdef';
const projectURL = `https://chatgpt.com/g/${pid}-test-project/project`;
const fixed = new Date('2026-10-11T12:00:00Z');
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [fixed])); } static now() { return +fixed; } }
const message = (role, text, extra = {}) => ({ author: { role }, content: {content_type:'text', parts:[text]}, ...extra });
const conversation = (text='Hello') => ({ title:'One', linear_conversation:[{message:message('user','Hi')}, {message:message('assistant',text,{channel:'final'})}] });
function load(file, legacy=false) { return fs.readFileSync(path.join(root, legacy ? 'tests/fixtures/legacy' : 'dist', file+'.js'),'utf8'); }
function zipEntries(bytes) {
  const b=Buffer.from(bytes), entries={}; let offset=0;
  while(b.readUInt32LE(offset)===0x04034b50) {
    assert.equal(b.readUInt16LE(offset+8),0);
    const size=b.readUInt32LE(offset+18), n=b.readUInt16LE(offset+26), extra=b.readUInt16LE(offset+28);
    const name=b.subarray(offset+30,offset+30+n).toString();
    const data=b.subarray(offset+30+n+extra,offset+30+n+extra+size);
    assert.equal(require('../dist/zip').crc32(data),b.readUInt32LE(offset+14));
    assert(!Object.hasOwn(entries,name)); entries[name]=data;
    offset+=30+n+extra+size;
  }
  assert.equal(b.readUInt32LE(offset),0x02014b50);
  assert.equal(b.readUInt32LE(b.length-22),0x06054b50);
  return entries;
}
async function runExporter({legacy=false, mode='success', query='', api, media, cache, incognito=false, page='exporter.html', beforeDownload}={}) {
  const elements={}, listeners={}, calls=[], delays=[], downloads=[], injections=[]; let downloadListener;
  let time = +fixed;
  class ExportClock extends Clock { static now() { return time; } }
  const document={getElementById(id){return elements[id] ||= {id,textContent:'',disabled:false,value:0,max:1,scrollTop:0,scrollHeight:0,addEventListener(ev,cb){listeners[id+':'+ev]=cb}}},
    createElement(){return {click(){downloads.push('fallback')},remove(){}}},body:{appendChild(){}}};
  let tries=0;
  const browser={tabs:{get:async()=>({id:42,incognito,url:mode==='navigated'?'https://example.com/':projectURL}),
    executeScript:async(tab,details)=>{assert.equal(tab,42); injections.push(details.file); if(mode==='unreachable')throw Error('Injection failed');},sendMessage:async(tab,req)=>{
    assert.equal(tab,42); assert.equal(req.source,'gremlin-project-archiver'); calls.push(req);
    if(req.action==='ping') { if(mode==='unreachable' || mode==='navigated' || mode==='preexisting' && !injections.length)throw Error('No receiving end'); return {ok:true,page:projectURL}; }
    if(req.action==='media' && media) return media(req, elements);
    if(req.action==='scope') return {ok:true,scope:'test-user:personal'};
    if(api) return api(req);
    if(req.path===`/backend-api/gizmos/${pid}`)return {ok:true,status:200,data:{gizmo:{display:{name:'Test Project'}}}};
    if(req.path.includes('/conversations?')) {
      if(mode==='empty')return {ok:true,status:200,data:{items:[],has_more:false}};
      if(req.path.endsWith('cursor=0'))return {ok:true,status:200,data:{items:[{id:'11111111',title:'One'}],has_more:true,next_cursor:'next'}};
      if(mode==='cycle')return {ok:true,status:200,data:{items:[],has_more:true,next_cursor:'0'}};
      return {ok:true,status:200,data:{items:[{id:'11111111',title:'One'},{id:'22222222',title:'Two'}],has_more:false}};
    }
    if(mode==='auth')return {ok:false,status:403,error:'Denied'};
    if(mode==='retry' && tries++===0)return {ok:false,status:429,error:'Slow down'};
    if(mode==='failure' && req.path.endsWith('11111111'))return {ok:false,status:404,error:'Missing'};
    if(mode==='cancel')listeners['cancel:click']();
    return {ok:true,status:200,data:conversation('Visible example\n\n```bash\necho hello\n```')};
  }},downloads:{download:async(opts)=>{
    beforeDownload?.(elements);
    if(mode==='fallback')throw Error('blob refused');
    const b=resolveObjectURL(opts.url); downloads.push({opts,bytes:Buffer.from(await b.arrayBuffer())}); return 1;
  },onChanged:{addListener(fn){downloadListener=fn},removeListener(){}}}};
  const search=`?project=${encodeURIComponent(projectURL)}&tab=42&ask=0${query}`;
  const context={document,browser,location:{search,href:`moz-extension://local/${page}${search}`},
    Date:ExportClock,Math,String,Object,Array,ArrayBuffer,Set,Map,Promise,TextEncoder,Uint8Array,Uint32Array,DataView,Blob,URL,URLSearchParams,console,crypto:require('node:crypto').webcrypto,structuredClone,
    setTimeout(fn,ms){delays.push(ms); const due=time+ms; if(ms<100000)queueMicrotask(()=>{time=Math.max(time,due);fn();}); return 1},clearTimeout(){},
    setInterval(){return 1},clearInterval(){},indexedDB:cache};
  vm.createContext(context);
  const scripts = legacy ? ['logic', 'zip', 'exporter'] :
    [...fs.readFileSync(path.join(root, 'dist', 'exporter.html'), 'utf8').matchAll(/<script src="([^"]+)\.js"/g)]
      .map(([, file]) => file);
  for (const file of scripts) vm.runInContext(load(file, legacy), context, {filename: file + '.js'});
  for(let i=0;i<500;i++) {if(['Archive ready','Partial archive ready','Export failed','Invalid request'].includes(elements.status?.textContent))break; await new Promise(setImmediate);}
  assert(['Archive ready','Partial archive ready','Export failed','Invalid request'].includes(elements.status?.textContent),elements.log?.textContent);
  if(downloadListener)downloadListener({id:1,state:{current:'complete'}});
  return {elements,calls,delays,downloads,injections,entries:downloads[0]?.bytes?zipEntries(downloads[0].bytes):{}};
}
module.exports={root,pid,projectURL,message,conversation,load,zipEntries,runExporter};
