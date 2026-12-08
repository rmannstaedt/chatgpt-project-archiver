const test=require('node:test');
const assert=require('node:assert/strict');
const {IDBFactory}=require('fake-indexeddb');
global.ArchiverLogic=require('../dist/logic');
const M=require('../dist/media');
const Z=require('../dist/zip');
const {BrowserCache}=require('../dist/cache');
const {message,conversation,runExporter,zipEntries,pid}=require('./helpers.cjs');
const bytes=Uint8Array.from([0,255,1,128,0,45,76]).buffer;
const part=(file='file-original',extra={})=>({content_type:'image_asset_pointer',asset_pointer:'sediment://'+file,size_bytes:7,width:2048,height:1024,...extra});
const conv=(parts=[part()])=>({title:'Media',linear_conversation:[{message:message('user','',{id:'m1',content:{content_type:'multimodal_text',parts}})}]});
const original=()=>({ok:true,media:{bytes:bytes.slice(0),name:'original.png',mimeType:'image/png',resolver:'/backend-api/files/download/file-original?inline=false'}});
function memory(){const values=new Map();return {values,async get(k){return values.get(k)},async put(k,v){values.set(k,structuredClone(v))},async clear(){values.clear()}}}
test('discovers upload metadata, generated tool images and nested audio/video without exporting tool text',()=>{
  const data=conv([part(),{content_type:'real_time_user_audio_video_asset_pointer',video_container_asset_pointer:null,audio_asset_pointer:{content_type:'audio_asset_pointer',asset_pointer:'file-service://file-audio',format:'wav'},frames_asset_pointers:[part('file-frame')]}]);
  data.linear_conversation.push({message:message('user','PDF',{id:'m2',metadata:{attachments:[{id:'file-document',name:'report.pdf',mime_type:'application/pdf'}]}})},
    {message:message('tool','INTERNAL',{id:'tool1',content:{content_type:'multimodal_text',parts:[part('file-generated')]}})},
    {message:message('assistant','hidden',{id:'hidden',channel:'analysis',content:{parts:[part('file-secret')]}})});
  const found=M.discover(data);assert(found.some(r=>r.fileId==='file-original'&&r.width===2048));assert(found.some(r=>r.fileId==='file-audio'&&r.kind==='audio'));assert(found.some(r=>r.fileId==='file-document'&&r.name==='report.pdf'));assert(found.some(r=>r.fileId==='file-generated'));assert(!found.some(r=>r.fileId==='file-secret'));assert(found.some(r=>r.kind==='video'&&r.unavailableReason));assert(found.find(r=>r.fileId==='file-frame').unavailableReason);
  assert(!ArchiverLogic.renderConversation(data,'','https://chatgpt.com/c/x').markdown.includes('INTERNAL'));
});
test('only selected conversation branch is inspected',()=>{
  const data={current_node:'a',mapping:{root:{parent:null,children:['a','b']},a:{parent:'root',message:conv().linear_conversation[0].message},b:{parent:'root',message:conv([part('file-other-branch')]).linear_conversation[0].message}}};
  assert.deepEqual(M.discover(data).map(r=>r.fileId),['file-original']);
});
test('a visible message can reference a selected generated image outside the text branch', () => {
  const data = {current_node:'final', mapping:{
    root:{parent:null},
    final:{parent:'root',message:message('assistant','Done',{metadata:{selected_image_message_id:'selected'}})},
    selected:{parent:'root',message:message('tool','',{content:{content_type:'multimodal_text',parts:[part('file-selected')]}})},
    other:{parent:'root',message:message('tool','',{content:{content_type:'multimodal_text',parts:[part('file-other')]}})}
  }};
  assert.deepEqual(M.discover(data).map(ref => ref.fileId), ['file-selected']);
});

test('visible file references are archived and transient upload placeholders are ignored', () => {
  const data = conv([part('file_upload',{asset_pointer:'file-service://file_upload'})]);
  data.linear_conversation[0].message.metadata = {content_references_by_file:{pdf:[{file_id:'file-pdf',name:'Report.pdf'}]}};
  assert.deepEqual(M.discover(data).map(ref => ref.fileId), ['file-pdf']);
});
test('direct display URLs and missing originals remain explicit; signed URL queries are redacted',()=>{
  const refs=M.discover(conv([{content_type:'image',download_url:'https://cdn.oaiusercontent.com/preview?sig=SECRET'},{content_type:'video',video_container_asset_pointer:null}]));
  assert.equal(refs.length,2);assert(refs.every(r=>r.unavailableReason));assert(!JSON.stringify(refs).includes('SECRET'));
});
test('original bytes survive ZIP unchanged with relative image links and checksums',async()=>{
  const z=new Z.Builder(),a=new M.Archiver(async()=>original(),undefined,'',()=>{});
  const entries=await a.archive(conv(),'conversation1',z,()=>false);const e=entries[0];assert.equal(e.status,'downloaded');assert.equal(e.bytes,7);assert.equal(e.sha256,await M.digest(bytes));assert.match(e.file,/^conversations\/assets\/conversation1\/.+\.png$/);
  const zip=zipEntries(await z.finish().arrayBuffer());assert.deepEqual(zip[e.file],Buffer.from(bytes));
  const markdown=M.appendLinks('# Media\n',entries);assert.match(markdown,/!\[.*\]\(assets\/conversation1\//);assert(!markdown.includes('https://cdn'));
});
test('duplicates across messages and conversations download once; each conversation gets local assets',async()=>{
  let downloads=0;const a=new M.Archiver(async()=>{downloads++;return original()},undefined,'',()=>{}),z=new Z.Builder();
  const data=conv();data.linear_conversation.push({message:message('user','',{id:'m2',content:{parts:[part()]}})});
  const first=await a.archive(data,'c1',z,()=>false),second=await a.archive(conv(),'c2',z,()=>false);
  assert.equal(downloads,1);assert.equal(first[0].file,first[1].file);assert.notEqual(first[0].file,second[0].file);assert.equal(second[0].status,'reused');assert.equal(Object.keys(zipEntries(await z.finish().arrayBuffer())).length,2);
});
test('independent attachments transfer two at a time and duplicate references share one result', async () => {
  const pending = new Map(), progress = [];
  const archiver = new M.Archiver(ref => new Promise(resolve => pending.set(ref.fileId, resolve)), undefined, '', () => {});
  const data = conv([part('file-a'),part('file-b'),part('file-c')]);
  data.linear_conversation.push({message:message('user','',{id:'m2',content:{parts:[part('file-a')]}})});
  const result = archiver.archive(data,'c1',new Z.Builder(),()=>false,update=>progress.push(update));
  try {
    assert.deepEqual([...pending.keys()],['file-a','file-b']);
    pending.get('file-b')(original());
    while(!pending.has('file-c')) await new Promise(setImmediate);
    assert(progress.some(update => update.active.length === 2 && update.completed === 1));
  } finally {
    for (const resolve of pending.values()) resolve(original());
  }
  const entries = await result;
  assert.deepEqual(entries.map(entry=>entry.fileId),['file-a','file-b','file-c','file-a']);
  assert.equal(entries[0].file,entries[3].file);
  assert.equal(entries[3].status,'reused');
  assert.deepEqual(progress.at(-1),{completed:4,total:4,active:[]});
});

test('a thumbnail alongside a downloadable original does not count as a missing attachment', () => {
  const records = M.discover(conv([part('file-original',{thumbnail:part('file-thumbnail')})]));
  assert.deepEqual(records.map(entry=>entry.fileId),['file-original']);
});
test('a sandbox link to a local Windows path explains why no download is available', () => {
  const data = conversation('[File](sandbox:/C:/Users/Example/file.pdf)');
  data.linear_conversation[1].message.id = 'm1';
  const [ref] = M.discover(data);
  assert.match(ref.unavailableReason,/local Windows file/);
  assert.equal(ref.name,'file.pdf');
});
test('incremental exports reuse verified original bytes and remain complete ZIPs',async()=>{
  let downloads=0;const cache=memory(),download=async()=>{downloads++;return original()};
  for(let run=0;run<2;run++){const a=new M.Archiver(download,cache,'user-A',()=>{}),z=new Z.Builder();const entries=await a.archive(conv(),'c1',z,()=>false);assert.equal(entries[0].status,run?'reused':'downloaded');assert.deepEqual(zipEntries(await z.finish().arrayBuffer())[entries[0].file],Buffer.from(bytes));}assert.equal(downloads,1);
  await new M.Archiver(download,cache,'user-B',()=>{}).archive(conv(),'c1',new Z.Builder(),()=>false);assert.equal(downloads,2);
});
test('corrupt cache redownloads; failed downloads are retried on next export',async()=>{
  const cache=memory();let downloads=0;const download=async()=>{downloads++;return original()};
  await new M.Archiver(download,cache,'scope',()=>{}).archive(conv(),'c',new Z.Builder(),()=>false);
  [...cache.values.values()][0].bytes=new ArrayBuffer(2);
  await new M.Archiver(download,cache,'scope',()=>{}).archive(conv(),'c',new Z.Builder(),()=>false);assert.equal(downloads,2);
  const failures=memory();const first=await new M.Archiver(async()=>({ok:false,status:410,error:'Expired'}),failures,'scope',()=>{}).archive(conv(),'c',new Z.Builder(),()=>false);assert.equal(first[0].status,'unavailable');assert.equal(failures.values.size,0);
  const next=await new M.Archiver(download,failures,'scope',()=>{}).archive(conv(),'c',new Z.Builder(),()=>false);assert.equal(next[0].status,'downloaded');
});
test('cache transaction failures keep the archive usable and log once',async()=>{
  const warnings=[],cache={get:async()=>{throw Error('quota')},put:async()=>{throw Error('quota')}};
  const entries=await new M.Archiver(async()=>original(),cache,'scope',s=>warnings.push(s)).archive(conv(),'c',new Z.Builder(),()=>false);assert.equal(entries[0].status,'downloaded');assert.equal(warnings.length,1);
});
test('size mismatches are failures, cancellation records skipped attachments',async()=>{
  const a=new M.Archiver(async()=>original(),undefined,'',()=>{});
  const mismatch=await a.archive(conv([part('file-mismatch',{size_bytes:100})]),'c',new Z.Builder(),()=>false);assert.equal(mismatch[0].status,'failed');assert.match(mismatch[0].error,/size mismatch/);
  const skipped=await a.archive(conv(),'c',new Z.Builder(),()=>true);assert.equal(skipped[0].status,'skipped');assert(!skipped[0].file);
});
test('filename paths are sanitized and original format extensions preserved',()=>{
  assert.equal(M.assetName('../../CON.png','image/png'),'_CON.png');assert.equal(M.assetName('Original.WEBP','image/webp'),'Original.WEBP');assert(M.assetName('x'.repeat(200)+'.mov','video/quicktime').endsWith('.mov'));assert.equal(M.assetName('attachment','video/mp4'),'attachment.mp4');
});
test('sandbox links are discovered and localized without changing code examples or source data',()=>{
  const text='[Download](sandbox:/mnt/data/report.pdf)\n\n```markdown\n[Example](sandbox:/mnt/data/example.pdf)\n```\n`[Inline](sandbox:/mnt/data/inline.pdf)`\n    [Indented](sandbox:/mnt/data/code.pdf)';
  const data=conversation(text);data.linear_conversation[1].message.id='assistant1';const refs=M.discover(data);assert.equal(refs.length,1);assert.equal(refs[0].sandboxPath,'/mnt/data/report.pdf');
  const localized=M.localizeMediaLinks(data,[{...refs[0],file:'conversations/assets/c/report.pdf'}]);const body=ArchiverLogic.contentMarkdown(localized.linear_conversation[1].message);assert(body.includes('[Download](assets/c/report.pdf)'));assert(body.includes('[Example](sandbox:/mnt/data/example.pdf)'));assert.equal(ArchiverLogic.contentMarkdown(data.linear_conversation[1].message),text);
});
test('a structured image appears inline in its original message only when its original was saved', () => {
  const data = conv(['Caption', part(), part('file-unavailable')]);
  const refs = M.discover(data);
  const localized = M.localizeMediaLinks(data,[{...refs[0],file:'conversations/assets/c/Family image.png',name:'Family image.png'},refs[1]]);
  const body = ArchiverLogic.contentMarkdown(localized.linear_conversation[0].message);
  assert.equal(body, 'Caption\n\n![Family image.png](assets/c/Family%20image.png)\n\n[image attachment]');
});
test('speaker options keep existing defaults and allow custom headings',()=>{
  const rendered=ArchiverLogic.renderConversation(conversation(),'','https://chatgpt.com/c/x',{userName:'Taylor',assistantName:'Aven'});assert.match(rendered.markdown,/## Taylor/);assert.match(rendered.markdown,/## Aven/);
});
test('duplicate pointer and upload metadata are merged without losing the original filename',()=>{
  const data=conv();data.linear_conversation[0].message.metadata={attachments:[{id:'file-original',name:'Family Photo.PNG',mime_type:'image/png'}]};const refs=M.discover(data);assert.equal(refs.length,1);assert.equal(refs[0].name,'Family Photo.PNG');assert.equal(refs[0].mimeType,'image/png');assert.equal(refs[0].locations.length,2);
});
test('multiple plain-string audio/video pointers are both discovered',()=>{
  const refs=M.discover(conv([{content_type:'real_time_user_audio_video_asset_pointer',video_container_asset_pointer:'sediment://file-video',audio_asset_pointer:'sediment://file-audio'}]));assert(refs.some(r=>r.fileId==='file-video'&&r.kind==='video'));assert(refs.some(r=>r.fileId==='file-audio'&&r.kind==='audio'));
});
test('generated execution-output images archive explicit pointers while filtering execution text',()=>{
  const data=conv();data.linear_conversation.push({message:message('tool','INTERNAL OUTPUT',{content:{content_type:'execution_output',text:'INTERNAL OUTPUT'},metadata:{aggregate_result:{messages:[{message_type:'image',image_url:'sediment://file-plot',width:640,height:480}]}}})});assert(M.discover(data).some(r=>r.fileId==='file-plot'&&r.width===640));assert(!ArchiverLogic.renderConversation(data,'','https://chatgpt.com/c/x').markdown.includes('INTERNAL OUTPUT'));
});
test('tool analysis media is excluded regardless of channel field location',()=>{
  const data=conv();data.linear_conversation.push({message:message('tool','',{metadata:{channel:'analysis'},content:{content_type:'multimodal_text',parts:[part('file-internal')]}})});assert(!M.discover(data).some(r=>r.fileId==='file-internal'));
});
test('multiline and nested-backtick code spans containing sandbox examples stay untouched',()=>{
  const text='``Code with ` nested\n[Example](sandbox:/mnt/data/hidden.pdf)``\n\n[Real](sandbox:/mnt/data/real.pdf)';const data=conversation(text);data.linear_conversation[1].message.id='m1';assert.deepEqual(M.discover(data).map(r=>r.sandboxPath),['/mnt/data/real.pdf']);
});
test('sandbox cache invalidates when the conversation revision changes',async()=>{
  const cache=memory();let downloads=0;const data=conversation('[File](sandbox:/mnt/data/image.png)');data.linear_conversation[1].message.id='m1';
  for(const update_time of [1,1,2])await new M.Archiver(async()=>{downloads++;return original()},cache,'scope',()=>{}).archive({...data,update_time},'c1',new Z.Builder(),()=>false);assert.equal(downloads,2);
});
test('real IndexedDB cache transaction round-trip, overwrite and clearing',async()=>{
  global.indexedDB=new IDBFactory();const cache=new BrowserCache();const value={...original().media,sha256:await M.digest(bytes)};assert.equal(await cache.get('key'),undefined);await cache.put('key',value);assert.deepEqual(await cache.get('key'),value);await cache.put('key',{...value,name:'updated.png'});assert.equal((await cache.get('key')).name,'updated.png');await cache.clear();assert.equal(await cache.get('key'),undefined);
});
test('media integration writes complete original files, manifest and custom headings',async()=>{
  let downloads=0;const api=req=>req.path.includes('/conversations?')?{ok:true,data:{items:[{id:'conversation1',title:'Media'}],has_more:false}}:req.path===`/backend-api/gizmos/${pid}`?{ok:true,data:{name:'Media Project',files:[]}}:{ok:true,data:conv()};
  const result=await runExporter({query:'&media=1&incremental=0&userName=Taylor',api,media:async()=>{downloads++;return original()}});
  assert.equal(result.elements.status.textContent,'Archive ready');assert.equal(downloads,1);const manifest=JSON.parse(result.entries['manifest.json']);assert.equal(manifest.mediaSummary.downloaded,1);assert.equal(manifest.media[0].sha256,await M.digest(bytes));assert.deepEqual(result.entries[manifest.media[0].file],Buffer.from(bytes));const markdown=Object.entries(result.entries).find(([name])=>name.startsWith('conversations/')&&name.endsWith('.md'))[1].toString();assert.match(markdown,/## Taylor/);assert.match(markdown,/\]\(assets\//);
});
test('unavailable media marks ZIP PARTIAL while retaining transcript and failure details',async()=>{
  const api=req=>req.path.includes('/conversations?')?{ok:true,data:{items:[{id:'c1',title:'Media'}],has_more:false}}:req.path===`/backend-api/gizmos/${pid}`?{ok:true,data:{name:'Media Project',files:[]}}:{ok:true,data:conv()};
  const result=await runExporter({query:'&media=1&incremental=0',api,media:async()=>({ok:false,status:410,error:'Original expired'})});assert.equal(result.elements.status.textContent,'Partial archive ready');assert.match(result.downloads[0].opts.filename,/PARTIAL/);const manifest=JSON.parse(result.entries['manifest.json']);assert.equal(manifest.exportedConversations,1);assert.equal(manifest.media[0].status,'unavailable');assert.equal(manifest.media[0].error,'Original expired');
  assert.equal(result.elements.issues.hidden,false);
  assert.match(result.elements.counter.textContent,/1 of 1 conversations saved\. 0 of 1 attachment references archived/);
  assert.match(result.elements.issueDetails.textContent,/Media · file-original: Original expired/);
  assert.match(result.entries['00 - Project Index.md'].toString(),/## Missing chat attachments\s+- Media · file-original: Original expired/);
});
test('media progress identifies slow phases and retries are visible while saving the successful archive', async () => {
  const api=req=>req.path.includes('/conversations?')?{ok:true,data:{items:[{id:'c1',title:'Media'}],has_more:false}}:req.path===`/backend-api/gizmos/${pid}`?{ok:true,data:{name:'Media Project',files:[]}}:{ok:true,data:conv()};
  let attempts = 0;
  const result = await runExporter({query:'&media=1&incremental=0&ask=1',api,media:async (_req,elements) => {
    assert.match(elements.status.textContent,/Attachments \(0 of 1 checked\)/);
    assert.match(elements.counter.textContent,/file-original/);
    if (++attempts === 1) return {ok:false,status:429,error:'Rate limited'};
    assert.match(elements.counter.textContent,/Retrying download \(2\)/);
    return original();
  },beforeDownload:elements=>{
    assert.match(elements.status.textContent,/Waiting for you to choose where to save/);
    assert.equal(elements.cancel.disabled,true);
  }});
  assert.match(result.elements.log.textContent,/rate limiting downloads\. Retrying in 1\.4s/);
  assert.equal(attempts,2);
  assert(result.delays.includes(1400));
  assert.equal(result.elements.issues.hidden,true);
  assert.equal(result.elements.status.textContent,'Archive ready');
});
test('media from a private Firefox tab is archived without persistent cache or scope requests',async()=>{
  const api=req=>req.path.includes('/conversations?')?{ok:true,data:{items:[{id:'c1',title:'Media'}],has_more:false}}:req.path===`/backend-api/gizmos/${pid}`?{ok:true,data:{name:'Media Project',files:[]}}:{ok:true,data:conv()};
  const result=await runExporter({query:'&media=1',incognito:true,api,media:async()=>original()});assert.equal(result.elements.status.textContent,'Archive ready');assert(!result.calls.some(req=>req.action==='scope'));assert.equal(JSON.parse(result.entries['manifest.json']).options.incremental,false);
});
