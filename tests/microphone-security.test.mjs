import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
test('late microphone permission after STOP does not attach a microphone or peer',async()=>{
 let resolve;
 const refs=()=>({current:null});
 const sandbox={direction:'ja-en',document:{hidden:false},window:{confirm:()=>true},generationRef:{current:0},requestRef:refs(),startingRef:{current:false},mediaStreamRef:refs(),peerConnectionRef:refs(),dataChannelRef:refs(),remoteAudioRef:refs(),AbortController,fetch:async()=>({ok:true,json:async()=>({clientSecret:'fixture'})}),navigator:{mediaDevices:{getUserMedia:()=>new Promise(r=>resolve=r)}},setIsStarting(){},setIsActive(){},setConnectionState(){},setStatusMessage(){},setErrorMessage(){},setSubtitleText(){}};
 const a=app.slice(app.indexOf('  const releaseResources ='),app.indexOf('  useEffect('));
 const b=app.slice(app.indexOf('  const startSession ='),app.indexOf('  const handleStartStop ='));
 vm.createContext(sandbox);vm.runInContext(a+b+'\nthis.start=startSession;this.stop=stopSession;',sandbox);
 const pending=sandbox.start();await new Promise(setImmediate);
 assert.equal(typeof resolve,'function');
 sandbox.stop();let stopped=0;resolve({getTracks:()=>[{stop(){stopped++}}]});await pending;
 assert.equal(stopped,1);assert.equal(sandbox.mediaStreamRef.current,null);assert.equal(sandbox.peerConnectionRef.current,null);
});
test('request cancellation and privacy confirmation are present',()=>{
 assert.equal((app.match(/signal: controller.signal, redirect:'error', credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer'/g)||[]).length,2);
 assert.match(app,/window\.confirm\(/);
 assert.match(app,/window\.addEventListener\('pagehide', onPageHide\)/);
 assert.match(app,/if \(!current\(\)\) \{ sourceStream\.getTracks\(\)/);
 assert.match(app,/isActive \|\| startingRef.current/);
});
