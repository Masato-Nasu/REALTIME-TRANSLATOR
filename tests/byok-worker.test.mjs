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
  assert.equal(JSON.parse(opts.body).session.audio.output.language,'ja');
  return Response.json({value:'fake-short-lived-secret'});
 };
 try{
  const r=await worker.fetch(new Request(base+'/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'test-fixture',targetLanguage:'ja'})}));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{clientSecret:'fake-short-lived-secret'});
  assert.equal(r.headers.get('cache-control'),'no-store');
 }finally{globalThis.fetch=saved;}
});
