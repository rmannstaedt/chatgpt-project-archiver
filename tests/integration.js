'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {resolveObjectURL}=require('node:buffer');
const L=require('../dist/logic');
const Z=require('../dist/zip');
const pid='g-p-0123456789abcdef0123456789abcdef';
const url=`https://chatgpt.com/g/${pid}-test-project/project`;
const listeners={}, elements={};
const doc={getElementById(id){if(!elements[id]) elements[id]={id,textContent:'',disabled:false,value:0,max:1,scrollTop:0,scrollHeight:0,addEventListener(ev,cb){listeners[id+':'+ev]=cb}};return elements[id]}};
const id1='11111111-1111-1111-1111-111111111111', id2='22222222-2222-2222-2222-222222222222';
function conversation(title,text){return {title,linear_conversation:[{message:{author:{role:'user'},content:{content_type:'text',parts:['Hi']}}},{message:{author:{role:'assistant'},channel:'analysis',content:{content_type:'code',language:'bash',text:'bash -lc INTERNAL'}}},{message:{author:{role:'assistant'},channel:'final',end_turn:true,content:{content_type:'text',parts:[text+'\n\n```powershell\nWrite-Host "hello"\n```']}}}]}};
let dlPath=''; const seen=[];
const browser={
 tabs:{sendMessage: async (tab,req)=>{
  assert.equal(tab,42); assert.equal(req.source,'gremlin-project-archiver');
  if(req.action==='ping') return {ok:true,page:url};
  const endpoint=req.path; seen.push(endpoint);
  if(endpoint===`/backend-api/gizmos/${pid}`) return {ok:true,data:{gizmo:{display:{name:'Test Project'}}}};
  if(endpoint.endsWith('?cursor=0')) return {ok:true,data:{items:[{id:id1,title:'One',create_time:'2026-01-01',update_time:'2026-01-01'}],has_more:true,next_cursor:'next_1'}};
  if(endpoint.endsWith('?cursor=next_1')) return {ok:true,data:{items:[{id:id2,title:'Two',create_time:'2026-02-02',update_time:'2026-02-02'}],has_more:false}};
  if(endpoint.endsWith('/'+id1)) return {ok:true,data:conversation('One','First answer')};
  if(endpoint.endsWith('/'+id2)) return {ok:true,data:conversation('Two','Second answer')};
  return {ok:false,status:404,error:'Not found'};
 }},
 downloads:{download:async (opts)=>{
  const b=resolveObjectURL(opts.url);assert(b);
  const buf=Buffer.from(await b.arrayBuffer()); dlPath=path.join(__dirname,'integration.zip');
  fs.writeFileSync(dlPath,buf);
  assert.equal(opts.filename,'Test Project [89abcdef].zip');
  return 123;
 },onChanged:{addListener(){},removeListener(){}}}
};
const fakeURL=URL;
const ctx={ArchiverLogic:L,ArchiverZip:Z,document:doc,browser,location:{search:`?project=${encodeURIComponent(url)}&tab=42&ask=0`},Date,Math,String,Object,Array,Set,Map,Promise,TextEncoder,Uint8Array,DataView,Blob,URL:fakeURL,URLSearchParams, console,setTimeout,clearTimeout,setInterval,clearInterval};
vm.createContext(ctx);
for (const file of ['report.js', 'exporter.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist', file), 'utf8'), ctx, {filename: file});
}
(async()=>{
 for(let i=0;i<90;i++){
  if(elements.status?.textContent==='Archive ready') break;
  if(elements.status?.textContent==='Export failed') throw new Error('Integration export failed:\n'+elements.log?.textContent);
  await new Promise(r=>setTimeout(r,80));
 }
 assert.equal(elements.status.textContent,'Archive ready',elements.log.textContent);
 assert(fs.statSync(dlPath).size>0);
 assert(seen.some(s=>s.endsWith('?cursor=next_1')));
 assert(seen.some(s=>s.endsWith('/'+id1)));
 assert(seen.some(s=>s.endsWith('/'+id2)));
 console.log('Mock browser integration test passed. '+dlPath); process.exit(0);
})().catch(e=>{console.error(e);process.exitCode=1;});
