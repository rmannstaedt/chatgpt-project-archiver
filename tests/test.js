'use strict';
const assert = require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const L=require('../dist/logic.js');
const Z=require('../dist/zip.js');
const pid='g-p-0123456789abcdef0123456789abcdef';
const project='https://chatgpt.com/g/'+pid+'-example-project/project';
assert.deepEqual(L.parseProjectURL(project).id,pid);
assert.throws(()=>L.parseProjectURL('https://evil.com/g/'+pid+'/project'));
assert.equal(L.safeName('CON'),'_CON');
assert.equal(L.safeName('A/B:C?'),'A_B_C_');
assert.deepEqual(L.parseProjectPage({items:[{id:'abc'}],next_cursor:'cursorA',has_more:true}).next,'cursorA');
assert.deepEqual(L.parseProjectPage({items:[{id:'abc'}],cursor:null}).next,null);
assert.deepEqual(L.parseProjectPage({conversations:{items:[{id:'abc'}],cursor:'cursorA'}}).next,'cursorA');
assert.deepEqual(L.parseProjectPage({items:[{id:'abc'}],cursor:'unused',has_more:false}).next,null);
assert.throws(()=>L.parseProjectPage({items:[],has_more:true}));
const msg=(role,text,extra={})=>({author:{role},content:{content_type:'text',parts:[text]},...extra});
const conv={title:'Handover',mapping:{
  root:{parent:null,children:['u']},
  u:{parent:'root',children:['t'],message:msg('user','The garden is hope.\n\nIt matters.')},
  t:{parent:'u',children:['a'],message:msg('assistant','bash -lc dangerous hidden',{recipient:'functions.exec',content:{content_type:'code',language:'bash',text:'bash -lc dangerous hidden'}})},
  a:{parent:'t',children:['r'],message:msg('assistant','Here is a legitimate example:\n\n```bash\necho visible\n```',{channel:'final',end_turn:true})},
  r:{parent:'a',children:['c'],message:msg('assistant','Hidden reasoning',{channel:'analysis'})},
  c:{parent:'r',children:['e'],message:msg('assistant','More visible analysis.',{channel:'commentary'})},
  e:{parent:'c',children:[],message:msg('assistant','Done.',{channel:'final',end_turn:true})},
},current_node:'e'};
const out=L.renderConversation(conv,'Fallback','https://chatgpt.com/c/abc');
assert.equal(out.count,4);
assert.match(out.markdown,/The garden is hope\.\n\nIt matters\./);
assert.match(out.markdown,/```bash\necho visible\n```/);
assert.match(out.markdown,/More visible analysis/);
assert.doesNotMatch(out.markdown,/dangerous hidden|Hidden reasoning/);
assert.equal(L.timestamp(1720000000),new Date(1720000000*1000).toISOString());
const b=new Z.Builder();
b.add('00 - Project Index.md','# index\n');
b.add('conversations/Story.md','Hello\nWorld\nÅæø — 你好\n');
b.add('manifest.json',JSON.stringify({value:1}));
const blob=b.finish();
blob.arrayBuffer().then(buf=>{
  const output=path.join(__dirname,'test.zip');
  fs.writeFileSync(output,Buffer.from(buf));
  console.log('Unit checks passed; wrote '+output);
}).catch(e=>{console.error(e);process.exitCode=1;});
