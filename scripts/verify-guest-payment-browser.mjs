// Real-time Chrome smoke test, using only Node's built-in WebSocket and HTTP.
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const url='http://127.0.0.1:8765/scripts/guest-payment-browser-smoke.html';
const profile=await mkdtemp(join(tmpdir(),'purehome-chrome-'));
const chrome=spawn('google-chrome',['--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,url],{stdio:['ignore','ignore','ignore']});
let launchError;chrome.on('error',e=>launchError=e);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let socket,seq=0;
const pending=new Map();
try{
 let endpoint;
 for(let i=0;i<100;i++){
  if(launchError)throw launchError;
  try{
   const port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];
   const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
   endpoint=targets.find(t=>t.type==='page'&&t.url===url)?.webSocketDebuggerUrl;
   if(endpoint)break;
  }catch{}
  await delay(100);
 }
 if(!endpoint)throw Error('Chrome test target not available');
 socket=new WebSocket(endpoint);
 await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Chrome WebSocket timeout')),5000);socket.addEventListener('open',()=>{clearTimeout(t);resolve();},{once:true});socket.addEventListener('error',()=>{clearTimeout(t);reject(Error('Chrome WebSocket unavailable'));},{once:true});});
 socket.addEventListener('message',e=>{const msg=JSON.parse(e.data),p=pending.get(msg.id);if(p){pending.delete(msg.id);clearTimeout(p.timer);msg.error?p.reject(Error(msg.error.message)):p.resolve(msg.result);}});
 const call=(method,params)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('Chrome command timeout'));},5000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 for(let i=0;i<200;i++){
  const result=await call('Runtime.evaluate',{expression:"document.querySelector('#result')?.textContent",returnByValue:true});
  const value=result.result?.value??'';
  if(value.startsWith('PASS:')){console.log(value);break;}
  if(value.startsWith('FAIL:')||i===199){
   const diagnostic=await call('Runtime.evaluate',{expression:"document.querySelector('#screen')?.contentDocument?.body?.innerText",returnByValue:true});
   throw Error(value+' | '+String(diagnostic.result?.value??'').slice(0,1500));
  }
  await delay(100);
 }
}finally{
 for(const p of pending.values())clearTimeout(p.timer);
 socket?.close();chrome.kill();await delay(300);await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}
