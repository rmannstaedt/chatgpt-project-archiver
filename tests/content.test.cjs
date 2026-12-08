const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {load}=require('./helpers.cjs');
function setup(respond,legacy=false){let listener;const calls=[];const fetch=async(url,opts)=>{calls.push({url,opts});return respond(url,opts,calls.length)};
  vm.runInNewContext(load('content',legacy),{content:{fetch},window:{fetch},location:{href:'https://chatgpt.com/'},browser:{runtime:{onMessage:{addListener(fn){listener=fn}}}}});
  return {calls,send:request=>listener({source:'gremlin-project-archiver',...request})};}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
test('authenticated requests keep token local and refresh once on 401',async()=>{
  for(const legacy of [true,false]){let sessions=0,requests=0;const c=setup(url=>url.includes('/api/auth/session')?json({accessToken:'secret'+(++sessions),account:{id:'account'}}):++requests===1?json({},401):json({mapping:{}}),legacy);
    const result=await c.send({action:'api',path:'/backend-api/conversation/id'});
    assert.equal(result.ok,true);assert.equal(sessions,2);assert.equal(c.calls[1].opts.headers.authorization,'Bearer secret1');assert.equal(c.calls[3].opts.headers.authorization,'Bearer secret2');assert.equal(c.calls[3].opts.headers['ChatGPT-Account-Id'],'account');assert(!JSON.stringify(result).includes('secret'));}
});
test('endpoint allowlist refuses traversal and external URLs without fetching',async()=>{
  const c=setup(()=>{throw Error('must not fetch')});for(const path of ['https://evil.com','/backend-api/conversation/../session','/backend-api/conversation//id','/api/auth/session'])assert.equal((await c.send({action:'api',path})).ok,false);assert.equal(c.calls.length,0);
});
test('HTML and expired sessions report failures',async()=>{
  const c=setup(()=>new Response('<html>Sign in</html>',{headers:{'content-type':'text/html'}}));const r=await c.send({action:'api',path:'/backend-api/conversation/id'});assert.equal(r.ok,false);assert.equal(r.status,401);assert.match(r.error,/webpage/);
});
test('foreign sources and unknown actions are ignored/rejected',async()=>{
  const c=setup(()=>json({}));assert.equal(c.send({source:'other',action:'api'}),undefined);assert.equal((await c.send({action:'unknown'})).ok,false);
});
