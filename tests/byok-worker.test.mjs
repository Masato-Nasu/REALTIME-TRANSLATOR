import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../worker/index.js';
const base='https://realtime-translator.1bitexist.workers.dev';
test('production Worker remains BYOK with no credential in config',async()=>{
 const r=await worker.fetch(new Request(base+'/api/config'));
 assert.equal(r.status,200);assert.equal((await r.json()).byok,true);
 assert.equal(r.headers.get('cache-control'),'no-store');
});
test('missing or invalid request is rejected without any upstream call',async()=>{
 const saved=globalThis.fetch;let called=0;
 globalThis.fetch=async()=>{called++;throw Error('unexpected');};
 try{
  for(const body of ['{','{}','{"targetLanguage":"other","apiKey":"test-key"}']){
   const r=await worker.fetch(new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body}));
   assert.equal(r.status,400);
  }
  assert.equal(called,0);
 }finally{globalThis.fetch=saved;}
});
test('uses supplied key only for the fixed OpenAI translation endpoint',async()=>{
 const saved=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{
  assert.equal(url,'https://api.openai.com/v1/realtime/translations/client_secrets');
  assert.equal(opts.headers.Authorization,'Bearer test-fixture');
  assert.equal(opts.redirect,'manual');
  assert.equal(JSON.parse(opts.body).session.audio.output.language,'ja');
  return Response.json({value:'fake-short-lived-secret'});
 };
 try{
  const r=await worker.fetch(new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'test-fixture',targetLanguage:'ja'})}));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{clientSecret:'fake-short-lived-secret'});
  assert.equal(r.headers.get('cache-control'),'no-store');
 }finally{globalThis.fetch=saved;}
});

test('rejects cross-origin, non-JSON, oversized, or malformed credentials before upstream',async()=>{
 const saved=globalThis.fetch;let called=0;
 globalThis.fetch=async()=>{called++;throw Error('unexpected')};
 try{
  const valid=JSON.stringify({apiKey:'fixture',targetLanguage:'en'});
  const url=base+'/api/realtime/session';
  const cases=[
   [{Origin:'https://other.example','Content-Type':'application/json'},valid,403],
   [{'Sec-Fetch-Site':'cross-site','Content-Type':'application/json'},valid,403],
   [{'Content-Type':'text/plain'},valid,415],
   [{'Content-Type':'application/json','Content-Length':'9000'},valid,413],
   [{'Content-Type':'application/json'},JSON.stringify({apiKey:'x'.repeat(9000)}),413],
   [{'Content-Type':'application/json'},JSON.stringify({apiKey:{value:'fixture'}}),400],
   [{'Content-Type':'application/json'},JSON.stringify({apiKey:'line\nbreak'}),400],
   [{'Content-Type':'application/json'},'[]',400]
  ];
  for(const [headers,body,status] of cases){
   const r=await worker.fetch(new Request(url,{method:'POST',headers,body}));
   assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');
  }
  const body=new ReadableStream({start(c){c.enqueue(new Uint8Array(6000));c.enqueue(new Uint8Array(3000));c.close()}});
  assert.equal((await worker.fetch(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body,duplex:'half'}))).status,413);
  assert.equal(called,0);
 }finally{globalThis.fetch=saved}
});
test('upstream errors never echo submitted API keys or provider error bodies',async()=>{
 const saved=globalThis.fetch;
 const request=()=>new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({apiKey:'fixture-private-key',targetLanguage:'ja'})});
 try{
  globalThis.fetch=async()=>Response.json({error:{message:'fixture-private-key'}},{status:401});
  let r=await worker.fetch(request());assert.equal(r.status,401);assert.doesNotMatch(await r.text(),/fixture-private-key/);
  globalThis.fetch=async()=>{throw Error('fixture-private-key')};
  r=await worker.fetch(request());assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/fixture-private-key/);
  globalThis.fetch=async()=>Response.json({value:{secret:'fixture'}});
  assert.equal((await worker.fetch(request())).status,502);
 }finally{globalThis.fetch=saved}
});

test('redirect is refused and not followed, and its location is never exposed',async()=>{
 const saved=globalThis.fetch;let called=0;
 globalThis.fetch=async(url,opts)=>{
  called++;assert.equal(opts.redirect,'manual');
  return new Response(null,{status:302,headers:{Location:'https://example.invalid/fixture-private-key'}});
 };
 try{
  const r=await worker.fetch(new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'fixture-private-key',targetLanguage:'ja'})}));
  assert.equal(r.status,502);assert.equal(called,1);
  assert.deepEqual(await r.json(),{error:'OpenAI returned an unexpected redirect.'});
 }finally{globalThis.fetch=saved}
});
test('upstream status and timeout are useful without exposing provider data',async()=>{
 const saved=globalThis.fetch;
 const request=()=>new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'fixture-private-key'})});
 try{
  for(const status of [400,401,403,404,429,500]){
   globalThis.fetch=async()=>Response.json({error:{message:'fixture-private-key'}},{status});
   const r=await worker.fetch(request());
   assert.equal(r.status,[400,401,403,429].includes(status)?status:502);
   assert.deepEqual(await r.json(),{error:'OpenAI session creation failed (HTTP '+status+').'});
  }
  globalThis.fetch=async()=>{throw new DOMException('fixture-private-key','TimeoutError')};
  const r=await worker.fetch(request());assert.equal(r.status,502);
  assert.deepEqual(await r.json(),{error:'OpenAI session creation timed out.'});
 }finally{globalThis.fetch=saved}
});
