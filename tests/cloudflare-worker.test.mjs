import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const requireRuntime=createRequire(process.env.WRANGLER_RUNTIME_PACKAGE);
const {Miniflare,convertV4MiniflareOptions}=requireRuntime('miniflare');
// Construct the actual runtime Request before returning synthetic provider responses.
// This catches compatibility errors missed by Node mocks without any external requests.
const harness=`
import worker from './worker/index.js';
let redirect=false,calls=0;
globalThis.fetch=async (url,init)=>{
 const req=new Request(url,init);
 if(req.redirect!=='manual'||req.url!=='https://api.openai.com/v1/realtime/translations/client_secrets')throw Error('unexpected request');
 if(req.headers.get('Authorization')!=='Bearer fixture')throw Error('unexpected auth');
 calls++;
 return redirect?new Response(null,{status:302,headers:{Location:'https://example.invalid'}}):Response.json({value:'fixture-short-lived-token'});
};
export default {async fetch(r,e){
 const p=new URL(r.url).pathname;
 if(p==='/test-redirect'){redirect=true;return new Response('ok');}
 if(p==='/test-count')return Response.json({calls});
 if(p==='/test-legacy'){
  try{new Request('https://example.invalid',{redirect:'error'});return new Response('supported');}
  catch{return new Response('unsupported');}
 }
 return worker.fetch(r,e);
}}
`;
test('actual Cloudflare runtime with production compatibility date accepts safe manual redirect mode',async()=>{
 const mf=new Miniflare(convertV4MiniflareOptions({modules:[{type:'ESModule',path:'test-harness.mjs',contents:harness},{type:'ESModule',path:'worker/index.js',contents:readFileSync('worker/index.js','utf8')}],modulesRoot:process.cwd(),compatibilityDate:'2026-08-15'}));
 try{
  const call=(path,options)=>mf.dispatchFetch('https://test.local'+path,options);
  const session=()=>call('/api/realtime/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:'fixture',targetLanguage:'ja'})});
  assert.equal(await (await call('/test-legacy')).text(),'unsupported');
  let r=await session();assert.equal(r.status,200);assert.deepEqual(await r.json(),{clientSecret:'fixture-short-lived-token'});
  await call('/test-redirect');r=await session();assert.equal(r.status,502);assert.deepEqual(await r.json(),{error:'OpenAI returned an unexpected redirect.'});
  assert.deepEqual(await (await call('/test-count')).json(),{calls:2});
 }finally{await mf.dispose()}
});
