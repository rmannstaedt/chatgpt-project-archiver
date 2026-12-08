const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {load,pid}=require('./helpers.cjs');
const binary=Uint8Array.from([0,255,12,13]).buffer;
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
function setup(handle){const calls=[];let send;const fetch=async(url,opts)=>{calls.push({url,opts});return handle(url,opts,calls)};
  vm.runInNewContext(load('content'),{content:{fetch},fetch,window:{fetch},URL,URLSearchParams,Uint8Array,ArrayBuffer,location:{href:'https://chatgpt.com/'},browser:{runtime:{onMessage:{addListener(fn){send=fn}}}}});return {calls,send:(attachment={fileId:'file-original',messageId:'m1'},conversationId='c1',projectId)=>send({source:'gremlin-project-archiver',action:'media',attachment,conversationId,projectId}),project:(attachment,projectId=pid)=>send({source:'gremlin-project-archiver',action:'media',attachment,projectId}),scope:()=>send({source:'gremlin-project-archiver',action:'scope'})};}
function standard(url){if(url.includes('/api/auth/session'))return json({accessToken:'SECRET',user:{id:'user1'},account:{id:'workspace1'}});if(url.includes('/files/download/'))return json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file-original&sig=SIGNED',file_name:'dir/original.webp',file_size_bytes:4,mime_type:'image/webp'});if(url.includes('/estuary/'))return new Response(binary.slice(0),{headers:{'content-type':'image/webp'}});return json({},404)}
test('original resolver requests inline=false, retains bytes/format and excludes secrets from result',async()=>{
  const c=setup(standard);const r=await c.send();assert.equal(r.ok,true);assert.deepEqual(Buffer.from(r.media.bytes),Buffer.from(binary));assert.equal(r.media.name,'original.webp');assert.equal(r.media.mimeType,'image/webp');assert(c.calls[1].url.endsWith('conversation_id=c1&inline=false'));assert.equal(c.calls[2].opts.headers.authorization,'Bearer SECRET');assert.equal(c.calls[2].opts.redirect,'manual');assert(!JSON.stringify(r).includes('SECRET'));assert(!JSON.stringify(r).includes('SIGNED'));
});
test('signed CDN fetch sends no bearer token, account header, cookies or referrer',async()=>{
  const c=setup(url=>url.includes('/files/download/')?json({download_url:'https://files.oaiusercontent.com/original?sig=SIGNED'}):url.startsWith('https://files.')?new Response(binary.slice(0),{headers:{'content-type':'video/mp4'}}):standard(url));const r=await c.send();assert.equal(r.ok,true);const request=c.calls.at(-1).opts;assert.equal(request.credentials,'omit');assert.equal(request.referrerPolicy,'no-referrer');assert.equal(request.headers.authorization,undefined);assert.equal(request.headers['ChatGPT-Account-Id'],undefined);
});
test('untrusted download hosts and insecure URLs are refused without fetching',async()=>{
  for(const target of ['https://evil.com/file','https://oaiusercontent.com.evil.com/file','http://chatgpt.com/file','https://chatgpt.com.evil.com/file','https://chatgpt.com/api/auth/session','https://user:pass@chatgpt.com/backend-api/estuary/content']){const c=setup(url=>url.includes('/files/download/')?json({download_url:target}):standard(url));assert.equal((await c.send()).ok,false);assert(c.calls.every(call=>call.url.startsWith('https://chatgpt.com/')&& !call.url.includes('/estuary/')));assert.equal(c.calls.filter(call=>call.url.endsWith('/api/auth/session')).length,1);}
});
test('file and conversation traversal references are rejected',async()=>{
  const c=setup(()=>{throw Error('must not fetch')});assert.equal((await c.send({fileId:'../session',messageId:'m1'})).ok,false);assert.equal((await c.send(undefined,'../other')).ok,false);assert.equal(c.calls.length,0);
});
test('resolver fallback uses another original endpoint after 404, auth errors do not fall back',async()=>{
  const c=setup(url=>url.includes('/files/download/')?json({},404):url.includes('/files/file-original/download')?json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file-original'}):standard(url));assert.equal((await c.send()).ok,true);assert(c.calls.some(c=>c.url.includes('/files/file-original/download')));
  const denied=setup(url=>url.includes('/files/download/')?json({},403):standard(url));assert.equal((await denied.send()).status,403);assert.equal(denied.calls.length,2);
});
test('a denied Project upload records each scoped route and stops before unscoped lookups', async () => {
  const c = setup(url => url.includes('/api/auth/session') ? standard(url) : json({detail:'PRIVATE'},403));
  const result = await c.send({fileId:'file_project_upload',name:'audio.flac',kind:'audio'},'c1',pid);
  assert.equal(result.status,403);
  assert.deepEqual(Array.from(result.attempts, attempt => [attempt.route,attempt.stage,attempt.status]), [
    ['Project conversation','resolver',403],['Conversation file','resolver',403],['Conversation attachment','resolver',403]
  ]);
  assert.equal(c.calls.length,4);
  assert(!JSON.stringify(result).includes('PRIVATE'));
});

test('a refused download after link resolution is reported without trying another resolver', async () => {
  const c = setup(url => url.includes('/estuary/') ? json({},403) : standard(url));
  const result = await c.send({fileId:'file-original',kind:'image'},'c1',pid);
  assert.equal(result.status,403);
  assert.equal(result.attempts.length,1);
  assert.equal(result.attempts[0].stage,'download');
  assert.equal(c.calls.length,3);
});
test('login pages, resolver error envelopes and truncated originals report failure',async()=>{
  const html=setup(url=>url.includes('/estuary/')?new Response('<html>login</html>',{headers:{'content-type':'text/html'}}):standard(url));assert.match((await html.send()).error,/HTML/);
  const missing=setup(url=>url.includes('/files/download/')?json({status:'error',error_code:'expired'}):standard(url));assert.equal((await missing.send()).status,404);
  const short=setup(url=>url.includes('/estuary/')?new Response(new Uint8Array(2),{headers:{'content-type':'image/webp'}}):standard(url));assert.match((await short.send()).error,/size mismatch/);
});
test('legitimate JSON and HTML attachments preserve original bytes',async()=>{
  for(const [type,name,body] of [['application/json','data.json','{"value":1}'],['text/html','page.html','<html>saved</html>']]){const c=setup(url=>url.includes('/files/download/')?json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file-original',file_name:name,mime_type:type}):url.includes('/estuary/')?new Response(body,{headers:{'content-type':type}}):standard(url));const r=await c.send();assert.equal(r.ok,true);assert.equal(Buffer.from(r.media.bytes).toString(),body);}
});
test('oversize original is explicitly refused without thumbnail fallback',async()=>{
  const c=setup(url=>url.includes('/files/download/')?json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file-original',file_size_bytes:300*1024*1024}):standard(url));assert.match((await c.send()).error,/256 MiB/);
});
test('sandbox links resolve with actual message ID and encoded sandbox path',async()=>{
  const c=setup(url=>url.includes('/interpreter/download?')?json({download_url:'https://chatgpt.com/backend-api/estuary/content?id=file-original',file_name:'movie.mp4'}):standard(url));const r=await c.send({sandboxPath:'/mnt/data/movie.mp4',messageId:'actual-message'});assert.equal(r.ok,true);assert(c.calls[1].url.includes('message_id=actual-message'));assert(c.calls[1].url.includes('sandbox_path=%2Fmnt%2Fdata%2Fmovie.mp4'));
});
test('cache scope includes user and workspace identity without tokens',async()=>{const c=setup(standard);const r=await c.scope();assert.equal(r.ok,true);assert(r.scope.includes('user1'));assert(r.scope.includes('workspace1'));assert(!JSON.stringify(r).includes('SECRET'));});

test('a signed original redirect reissues the request without credentials on the CDN', async () => {
  const cdn = 'https://files.oaiusercontent.com/original';
  const c = setup(url => {
    if (url.includes('/estuary/')) return Response.redirect(cdn);
    if (url === cdn) return new Response(binary.slice(0), {headers:{'content-type':'image/webp'}});
    return standard(url);
  });
  assert.equal((await c.send()).ok,true);
  assert.equal(c.calls.at(-1).opts.credentials,'omit');
  assert.equal(c.calls.at(-1).opts.headers.authorization,undefined);
  assert.equal(c.calls.at(-1).opts.headers['ChatGPT-Account-Id'],undefined);
});

test('Firefox opaque redirects from signed URLs use a credential-free retry', async () => {
  const cdn = 'https://files.oaiusercontent.com/original';
  const c = setup((url, opts) => {
    if (url.includes('/estuary/') && opts.redirect === 'manual') return {type:'opaqueredirect'};
    if (url.includes('/estuary/') && opts.redirect === 'follow') {
      assert.equal(opts.credentials, 'omit');
      assert.equal(opts.headers, undefined);
      return Object.defineProperty(new Response(binary.slice(0), {headers:{'content-type':'image/webp'}}), 'url', {value:cdn});
    }
    return standard(url);
  });
  assert.equal((await c.send()).ok,true);
});

test('the Project resolver accepts originals returned directly as binary', async () => {
  const c = setup(url => {
    if (url.includes('/files/download/')) {
      assert.equal(new URL(url).searchParams.get('gizmo_id'),pid);
      return new Response(binary.slice(0), {headers:{'content-type':'application/octet-stream'}});
    }
    return standard(url);
  });
  const result = await c.project({fileId:'file-original',name:'native.webp',kind:'image',mimeType:'image/webp'});
  assert.equal(result.ok,true);
  assert.equal(result.media.mimeType,'image/webp');
  assert.deepEqual(Buffer.from(result.media.bytes),Buffer.from(binary));
});
