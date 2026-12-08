const test=require('node:test');
const assert=require('node:assert/strict');
const L=require('../dist/logic');
const old=require('./fixtures/legacy/logic');
const Z=require('../dist/zip');
const {message,conversation,runExporter,zipEntries,pid,projectURL}=require('./helpers.cjs');

test('URL, filename, pagination, timestamps and titles match baseline',()=>{
  for(const [method,cases] of Object.entries({
    parseProjectURL:[[projectURL],['http://chatgpt.com/g/'+pid],['https://evil.com/g/'+pid],['invalid']],
    safeName:[['CON'],['a/b:c?'],[''],['a'.repeat(200)],['你好 Åæø']],
    parseProjectPage:[[{items:[{id:'x'},null,{}, {id:1}],next_cursor:'next',has_more:true}],[{conversations:{items:[],cursor:'x'}}],[{items:[],has_more:true}],[{}]],
    timestamp:[[null],[1720000000],[1720000000000],['2026-01-01']],
    projectTitle:[[null,projectURL,pid],[{gizmo:{gizmo:{display:{name:'Nested'}}}},projectURL,pid]]
  }))for(const args of cases){let expected;try{expected=old[method](...args)}catch(e){assert.throws(()=>L[method](...args),{message:e.message});continue}assert.deepEqual(L[method](...args),expected)}
});
test('filtering preserves legitimate code and excludes internal records',()=>{
  const variants=[{}, {channel:'final'}, {channel:'commentary'}, {channel:'analysis'}, {recipient:'functions.exec'},
    {metadata:{hidden:true}}, {hidden:true},{is_visually_hidden_from_conversation:true}, {author:{role:'tool'}},
    ...['analysis','thoughts','tool_use','tool_call','tool_response','execution_output','model_editable_context','computer_call'].map(content_type=>({content:{content_type,parts:['hidden']}})),
    {content:{content_type:'code',text:'echo yes',language:'bash'},channel:'final',end_turn:true},
    {content:{content_type:'code',text:'echo no',language:'bash'}}];
  for(const role of ['user','assistant','system','tool'])for(const extra of variants){const m=message(role,'```bash\necho visible\n```',extra);assert.equal(L.visible(m),old.visible(m));assert.equal(L.contentMarkdown(m),old.contentMarkdown(m));}
  const c=conversation('```typescript\nconst x = 1;\n```');assert.deepEqual(L.renderConversation(c,'Fallback','https://chatgpt.com/c/x'),old.renderConversation(c,'Fallback','https://chatgpt.com/c/x'));
});
test('active branch, linear IDs, root fallback and cycles match baseline',()=>{
  const mapping={root:{parent:null,children:['a','b']},a:{parent:'root',message:message('user','old')},b:{parent:'root',children:['c'],message:message('user','active')},c:{parent:'b',message:message('assistant','answer')}};
  for(const c of [{mapping,current_node:'c'},{mapping},{mapping,linear_conversation:['b','c']},{mapping:{x:{parent:'y',message:message('user','cycle')},y:{parent:'x'}},current_node:'x'}])assert.deepEqual(L.orderedMessages(c),old.orderedMessages(c));
});
test('attachment placeholders, whitespace and Unicode match baseline',()=>{
  const c={linear_conversation:[{message:{author:{role:'user'},content:{parts:['Åæø 你好',{content_type:'image_asset_pointer'},{type:'audio'},{type:'video'},{type:'file'},{text:'caption'}]}}}]};
  assert.deepEqual(L.renderConversation(c,'Title','https://chatgpt.com/c/x'),old.renderConversation(c,'Title','https://chatgpt.com/c/x'));
});
test('ZIP safety and binary layout',async()=>{
  const z=new Z.Builder();for(const name of ['/absolute','../escape','a/../b','a\\b'])assert.throws(()=>z.add(name,'x'));
  z.add('Å你好.md','hello\n你好');assert.throws(()=>z.add('Å你好.md','duplicate'));
  const entries=zipEntries(await z.finish().arrayBuffer());assert.equal(entries['Å你好.md'].toString(),'hello\n你好');
});
test('finishing a ZIP preserves its local entry offsets for subsequent use', async () => {
  const zip = new Z.Builder();
  zip.add('first.md', 'First');
  const first = Buffer.from(await zip.finish().arrayBuffer());
  assert.deepEqual(Buffer.from(await zip.finish().arrayBuffer()), first);

  zip.add('second.md', 'Second');
  const extended = Buffer.from(await zip.finish().arrayBuffer());
  const end = extended.length - 22;
  const directory = extended.readUInt32LE(end + 16);
  assert.equal(extended.readUInt32LE(directory), 0x02014b50);
  const secondDirectoryEntry = directory + 46 + Buffer.byteLength('first.md');
  const secondLocalEntry = extended.readUInt32LE(secondDirectoryEntry + 42);
  assert.equal(extended.readUInt32LE(secondLocalEntry), 0x04034b50);
  assert.deepEqual(zipEntries(extended), { 'first.md': Buffer.from('First'), 'second.md': Buffer.from('Second') });
});
for(const mode of ['success','retry','auth','failure','cancel','empty','cycle','fallback'])test(`controller baseline: ${mode}`,async()=>{
  const before=await runExporter({legacy:true,mode}),after=await runExporter({mode});
  assert.equal(after.elements.status.textContent,before.elements.status.textContent);
  assert.equal(after.elements.log.textContent,before.elements.log.textContent);
  assert.equal(JSON.stringify(after.calls),JSON.stringify(before.calls));
  assert(!after.delays.includes(950));
  if(mode==='retry') assert(after.delays.includes(1400));
  assert.deepEqual(after.entries,before.entries);
  assert.equal(after.elements.start.disabled,false);assert.equal(after.elements.cancel.disabled,true);
});
test('exporter can connect to a Project tab opened before either add-on install path', async () => {
  for (const prefix of ['', 'dist/']) {
    const run = await runExporter({mode:'preexisting',page:`${prefix}exporter.html`});
    assert.equal(run.elements.status.textContent,'Archive ready');
    assert.deepEqual(run.injections,[`/${prefix}content.js`]);
  }
});
test('an unreachable or changed source tab leaves a visible reason and retry button', async () => {
  for (const mode of ['unreachable','navigated']) {
    const run = await runExporter({mode});
    assert.equal(run.elements.status.textContent,'Export failed');
    assert.equal(run.elements.start.disabled,false);
    assert.match(run.elements.log.textContent,/Refresh the original Project tab/);
    if (mode === 'navigated') assert.deepEqual(run.injections,[]);
  }
});
