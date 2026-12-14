// Real-time Chrome smoke test, using only Node's built-in WebSocket and HTTP.
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const offline=process.argv[2];
const url=offline?pathToFileURL(resolve(offline,'guest-payment.html')).href+'?mode=staging':'http://127.0.0.1:8765/scripts/guest-payment-browser-smoke.html';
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
 if(offline){
  const evaluate=async expression=>{
   const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
   if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||response.exceptionDetails.text);
   return response.result.value;
  };
  const waitFor=async(expression,label)=>{
   for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(100);}
   throw Error(label+' | '+await evaluate('document.body.innerText'));
  };
  const click=async selector=>{
   const node='document.querySelector('+JSON.stringify(selector)+')';
   await waitFor(node+'&&!'+node+'.hidden&&!'+node+'.disabled',selector+' not available');
   await evaluate(node+'.click()');
  };
  const textIs=(id,value)=>'document.getElementById('+JSON.stringify(id)+')?.textContent==='+JSON.stringify(value);
  const heading=value=>waitFor(textIs('state',value),value);
  await heading('Review your quote');
  await waitFor("document.getElementById('mode').textContent.includes('Offline demo')",'Offline mode not enforced');
  await evaluate("document.getElementById('owner-price').value='250'");
  await click('#issue');await waitFor(textIs('total','$250.00'),'Revised total missing');
  await click('#accept');await heading('Deposit due');
  await waitFor(textIs('deposit','$75.00'),'Deposit wrong');
  await click('#checkout');await click('#simulate');await heading('Deposit paid');
  await click('#complete');await heading('Cleaning complete');
  await click('#request-balance');await heading('Final balance due');
  await waitFor(textIs('balance','$175.00'),'Balance wrong');
  await click('#checkout');await click('#simulate');await heading('Paid in full');
  await waitFor(textIs('owner-paid','$250.00'),'Owner paid wrong');
  await waitFor(textIs('owner-outstanding','$0.00'),'Owner outstanding wrong');
  await waitFor("document.getElementById('stripe-link').hidden",'Unexpected Stripe link');
  await click('header a');await waitFor("!!document.querySelector('#request')",'Offline booking screen unavailable');
  await evaluate(`(() => {
   const fields={name:'Demo Customer',email:'fictional@example.invalid',phone:'555-010-0000',address:'123 Sample Street',description:'Fictional two bedroom cleaning'};
   const form=document.querySelector('#request');
   for(const [name,value] of Object.entries(fields))form.elements.namedItem(name).value=value;
   form.elements.namedItem('consent').checked=true;
   const data=new DataTransfer();
   const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
   data.items.add(new File([bytes],'sample.png',{type:'image/png'}));
   const input=document.querySelector('#photos');input.files=data.files;input.dispatchEvent(new Event('change'));
  })()`);
  await waitFor("document.querySelector('#photoStatus')?.textContent==='1 local photo(s) ready'",'Local image selection not ready');
  await waitFor("document.querySelector('#preview img')?.naturalWidth===1",'Local image preview did not load');
  await click('#submit');await click('#owner');
  await waitFor("document.querySelector('.photos img')?.naturalWidth===1",'Owner photo preview not loaded');
  await evaluate("document.querySelector('#amount').value='200'");
  await click('[data-action=quote]');await click('#customer');await click('[data-action=accept]');await click('[data-action=deposit]');
  await click('#owner');await click('[data-action=confirm]');await click('[data-action=complete]');await click('[data-action=requestBalance]');
  await click('#customer');await click('[data-action=balance]');
  await waitFor("document.querySelector('#app').innerText.includes('Paid in full (demo)')",'Full booking lifecycle incomplete');
  await click('#reset');await waitFor("!!document.querySelector('#request')",'Reset failed');
  console.log('PASS: standalone file:// guest intake, photo preview, owner quote, booking and payment workflows');
 }else for(let i=0;i<200;i++){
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
