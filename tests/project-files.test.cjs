const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { load, message, pid, runExporter } = require('./helpers.cjs');

const pdf = Uint8Array.from(Buffer.from('%PDF-1.7\nProject source')).buffer;
const image = Uint8Array.from([137,80,78,71,13,10,26,10,0,255]).buffer;
const projectFile = { id:'source_uuid', file_id:'file_project_pdf', name:'Project notes.pdf', type:'application/pdf', size:pdf.byteLength };
const detailPath = `/backend-api/gizmos/${pid}`;
const mediaQuery = '&media=1&incremental=0';
const json = (body, status = 200) => Response.json(body, {status});

function contentScript(fetch) {
  let listener;
  vm.runInNewContext(load('content'), {
    content:{fetch}, window:{fetch}, fetch, URL, URLSearchParams, Uint8Array,
    browser:{runtime:{onMessage:{addListener(callback) { listener = callback; }}}}
  });
  return listener;
}

test('one export retrieves original chat images and Project files using their respective contexts', async () => {
  const requests = [];
  const signedPreview = '/backend-api/estuary/content?id=file_image&sig=PREVIEW_SECRET&w=128';
  const description = `![Original image](${signedPreview})\n\n\`\`\`md\n![Example](/backend-api/estuary/content?id=file_example)\n\`\`\``;
  const send = contentScript(async (url, options) => {
    const target = new URL(url);
    requests.push({target, options});
    if (target.pathname === '/api/auth/session') return json({accessToken:'token'});
    if (target.pathname === detailPath) return json({gizmo:{id:pid,display:{name:'Example'}},files:[projectFile]});
    if (target.pathname === `${detailPath}/conversations`) return json({items:[{id:'chat1',title:'Images'}],has_more:false});
    if (target.pathname === '/backend-api/conversation/chat1') {
      return json({mapping:{node:{parent:null,message:message('assistant',description,{id:'m1',channel:'final'})}},current_node:'node'});
    }
    if (target.pathname === '/backend-api/files/download/file_project_pdf') {
      assert.equal(target.searchParams.get('gizmo_id'), pid);
      assert.equal(target.searchParams.has('conversation_id'), false);
      return json({download_url:'https://files.oaiusercontent.com/original-pdf?sig=SIGNED_SECRET'});
    }
    if (target.pathname === '/backend-api/files/download/file_image' && target.searchParams.has('conversation_id')) {
      assert.equal(options.headers['ChatGPT-Project-Id'],pid);
      return json({status:'error',error_code:'unsupported_context'});
    }
    if (target.pathname === '/backend-api/files/file_image/download') {
      return json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file_image&sig=ORIGINAL_SECRET',file_name:'cat.png'});
    }
    if (target.pathname === '/backend-api/estuary/content' && target.searchParams.get('sig') === 'ORIGINAL_SECRET') {
      return new Response(image.slice(0), {headers:{'content-type':'image/png'}});
    }
    if (target.hostname === 'files.oaiusercontent.com') {
      assert.equal(options.credentials,'omit');
      assert.equal(options.headers.authorization,undefined);
      assert.equal(options.headers['ChatGPT-Project-Id'],undefined);
      return new Response(pdf.slice(0), {headers:{'content-type':'application/octet-stream'}});
    }
    return json({},404);
  });
  const result = await runExporter({query:mediaQuery,api:send,media:send});
  assert.equal(result.elements.status.textContent, 'Archive ready', result.elements.log.textContent);
  const manifest = JSON.parse(result.entries['manifest.json']);
  const [file] = manifest.projectFiles.entries;
  const [photo] = manifest.media;
  assert.equal(file.name,'Project notes.pdf');
  assert.match(file.file,/^project-files\//);
  assert.deepEqual(result.entries[file.file],Buffer.from(pdf));
  assert.deepEqual(result.entries[photo.file],Buffer.from(image));
  assert.equal(manifest.mediaSummary.downloaded,2);
  const transcript = result.entries[manifest.entries[0].file].toString();
  assert.match(transcript,/!\[Original image\]\(assets\/chat1\/.+\.png\)/);
  assert.match(transcript,/!\[Example\]\(\/backend-api\/estuary\/content\?id=file_example\)/);
  assert.match(result.entries['00 - Project Index.md'].toString(),/\[Project notes\.pdf\]\(project-files\/[^)]*Project%20notes\.pdf\)/);
  assert(!transcript.includes('PREVIEW_SECRET'));
  assert(!JSON.stringify(manifest).includes('_SECRET'));
  assert(!requests.some(({target})=>target.search.includes('PREVIEW_SECRET') || target.pathname.includes('file_example')));
});

test('Project upload originals survive a resolver 403 when another scoped route succeeds', async () => {
  const content = Buffer.from('Example test attachment');
  const uploads = ['file_scoped','file_conversation','file_denied'].map(id => ({
    id, name:`${id}.txt`, mime_type:'text/plain', size:content.length
  }));
  const send = contentScript(async (url, options) => {
    const target = new URL(url);
    if (target.pathname === '/api/auth/session') return json({accessToken:'token'});
    if (target.pathname === detailPath) return json({gizmo:{id:pid},files:[]});
    if (target.pathname === `${detailPath}/conversations`) return json({items:[{id:'chat1',title:'Uploads'}],has_more:false});
    if (target.pathname === '/backend-api/conversation/chat1') {
      return json({linear_conversation:[{message:message('user','Uploads',{id:'m1',metadata:{attachments:uploads}})}]});
    }
    if (target.pathname.startsWith('/backend-api/files/download/')) {
      const file = target.pathname.split('/').pop();
      assert.equal(options.headers['ChatGPT-Project-Id'],pid);
      assert.equal(target.searchParams.get('download_intent'),'true');
      if (target.searchParams.has('gizmo_id')) {
        assert.equal(target.searchParams.get('gizmo_id'),pid);
        assert.equal(target.searchParams.get('check_context_scopes_for_conversation_id'),'chat1');
        if (file !== 'file_scoped') return json({},403);
      } else {
        assert.equal(target.searchParams.get('conversation_id'),'chat1');
        assert.equal(target.searchParams.get('inline'),'false');
        if (file !== 'file_conversation') return json({},403);
      }
      return json({download_url:'https://chatgpt.com/backend-api/estuary/content?sig=SECRET',file_size_bytes:content.length});
    }
    if (target.pathname === '/backend-api/estuary/content') return new Response(content,{headers:{'content-type':'text/plain'}});
    if (target.pathname === '/backend-api/conversation/chat1/attachment/file_denied/download') return json({},403);
    assert.fail(`Unexpected request: ${target.pathname}`);
  });
  const result = await runExporter({query:mediaQuery,api:send,media:send});
  assert.equal(result.elements.status.textContent,'Partial archive ready');
  const manifest = JSON.parse(result.entries['manifest.json']);
  assert.equal(manifest.exportedConversations,1);
  assert.equal(manifest.mediaSummary.downloaded,2);
  const [first, second, denied] = manifest.media;
  assert.deepEqual(result.entries[first.file],content);
  assert.deepEqual(result.entries[second.file],content);
  assert.equal(denied.status,'failed');
  assert.deepEqual(denied.attempts.map(attempt=>attempt.status),[403,403,403]);
  assert(!JSON.stringify(manifest).includes('SECRET'));
});

test('a Project with sources and zero conversations produces a file archive via sidebar fallback', async () => {
  const result = await runExporter({query:mediaQuery,api:request => {
    const url = new URL(request.path,'https://chatgpt.com');
    if (url.pathname === detailPath) return {ok:true,data:{gizmo:{id:pid}}};
    if (url.pathname === `${detailPath}/conversations`) return {ok:true,data:{items:[],has_more:false}};
    if (!url.searchParams.has('cursor')) return {ok:true,data:{items:[],cursor:'next'}};
    return {ok:true,data:{items:[{gizmo:{gizmo:{id:pid},files:[projectFile]}}],cursor:null}};
  },media: request => {
    assert.equal(request.projectId,pid);
    assert.equal(request.attachment.fileId,'file_project_pdf');
    return {ok:true,media:{bytes:pdf,name:projectFile.name,mimeType:'application/pdf',resolver:'fixture'}};
  }});
  assert.equal(result.elements.status.textContent,'Archive ready');
  const manifest = JSON.parse(result.entries['manifest.json']);
  assert.equal(manifest.exportedConversations,0);
  assert.deepEqual(result.entries[manifest.projectFiles.entries[0].file],Buffer.from(pdf));
});

test('an original-file access error preserves the conversations and produces a PARTIAL ZIP', async () => {
  const result = await runExporter({query:mediaQuery,api:request => {
    if (request.path === detailPath) return {ok:true,data:{files:[projectFile]}};
    if (request.path.includes('/conversations?')) return {ok:true,data:{items:[{id:'chat1',title:'One'}],has_more:false}};
    return {ok:true,data:{linear_conversation:[{message:message('user','Transcript kept')}]}};
  },media: () => ({ok:false,status:403,error:'Original-file resolver returned HTTP 403.'})});
  assert.equal(result.elements.status.textContent,'Partial archive ready');
  const manifest = JSON.parse(result.entries['manifest.json']);
  assert.equal(manifest.exportedConversations,1);
  assert.equal(manifest.projectFiles.entries[0].status,'failed');
  assert.match(result.entries[manifest.entries[0].file].toString(),/Transcript kept/);
  assert.match(result.downloads[0].opts.filename,/PARTIAL/);
});

test('an explicit empty file list differs from a failed Project Sources lookup', async () => {
  for (const found of [true,false]) {
    const result = await runExporter({query:mediaQuery,api:request => {
      if (request.path === detailPath) return {ok:true,data:found?{files:[]}:{} };
      if (request.path.includes('/sidebar?')) return {ok:false,status:404,error:'Unavailable'};
      if (request.path.includes('/conversations?')) return {ok:true,data:{items:[{id:'chat1'}]}};
      return {ok:true,data:{linear_conversation:[{message:message('user','Transcript kept')}]}};
    }});
    const files = JSON.parse(result.entries['manifest.json']).projectFiles;
    assert.equal(files.listingComplete,found);
    assert.equal(result.elements.status.textContent,found?'Archive ready':'Partial archive ready');
    assert.equal(result.elements.issues.hidden,found);
    if (!found) assert.match(result.elements.issueDetails.textContent,/Could not list Project source files/);
  }
});
