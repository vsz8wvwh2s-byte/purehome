import {requestQuote,advance,paymentSummary} from './flow.js';
import {validateQuotePhotos} from '../src/quote-photo-validation.js';
import {inspectQuotePhotoSignatures} from '../src/quote-photo-signature.js';
const app=document.querySelector('#app'), message=document.querySelector('#message');
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const fmt=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
let job=null, mode='customer', urls=[], photos=[], inspection=0, draft={};
const status={pending:'Awaiting owner review',quoted:'Quote ready',awaiting_deposit:'30% deposit due',deposit_paid:'Deposit simulated; waiting for date confirmation',confirmed:'Appointment confirmed (demo)',completed:'Cleaning completed',awaiting_balance:'70% balance due',paid_in_full:'Paid in full (demo)'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const action=(name,label)=>'<button data-action="'+name+'">'+label+'</button>';
function clearPhotos(){inspection++; urls.forEach(URL.revokeObjectURL);urls=[];photos=[];}
function render(){
 message.textContent='';
 document.querySelector('#customer').className=mode==='customer'?'':'secondary';
 document.querySelector('#owner').className=mode==='owner'?'':'secondary';
 if(!job && mode==='customer'){
 app.innerHTML='<article><h2>Request a personalized quote</h2><form id="request"><label>Service<select name="service"><option>Standard Cleaning</option><option>Deep Cleaning</option></select></label><div class="grid"><label>Full name<input name="name" required></label><label>Email<input name="email" type="email" required></label><label>Phone<input name="phone" required></label><label>Preferred date<input name="preferredDate" type="date" min="'+today()+'"></label></div><label>Cleaning address<input name="address" required></label><label>Cleaning details<textarea name="description" required minlength="10"></textarea></label><label>Sample home photos<input id="photos" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple></label><div class="photos" id="preview"></div><small id="photoStatus">Up to five photos, 5 MB each and 15 MB total.</small><label class="consent"><input name="consent" type="checkbox" required> I agree to be contacted about this quote (simulation).</label><button id="submit">Send demo request</button></form></article>';
 const input=document.querySelector('#photos'), submit=document.querySelector('#submit');
 const formElement=document.querySelector('#request');
 for(const [key,value] of Object.entries(draft)){const field=formElement.elements.namedItem(key);if(field){if(field.type==='checkbox')field.checked=value;else field.value=value;}}
 formElement.addEventListener('input',()=>{draft=Object.fromEntries(new FormData(formElement));draft.consent=formElement.elements.namedItem('consent').checked;});
 if(urls.length){document.querySelector('#preview').innerHTML=urls.map((u,i)=>'<img src="'+esc(u)+'" alt="Sample photo '+(i+1)+'">').join('');document.querySelector('#photoStatus').textContent=urls.length+' local photo(s) ready';}
 input.onchange=async()=>{clearPhotos();const version=inspection,files=Array.from(input.files);submit.disabled=true;document.querySelector('#preview').replaceChildren();try{const a=validateQuotePhotos(files);if(!a.ok)throw Error(a.message);const b=await inspectQuotePhotoSignatures(files);if(version!==inspection)return;if(!b.ok)throw Error(b.message);photos=files;urls=files.map(f=>URL.createObjectURL(f));document.querySelector('#preview').innerHTML=urls.map((u,i)=>'<img src="'+esc(u)+'" alt="Sample photo '+(i+1)+'">').join('');document.querySelector('#photoStatus').textContent=files.length+' local photo(s) ready';}catch(e){if(version!==inspection)return;input.value='';document.querySelector('#photoStatus').textContent=e.message;}finally{if(version===inspection)submit.disabled=false;}};
 document.querySelector('#request').onsubmit=e=>{e.preventDefault();if(submit.disabled)return;try{const form=Object.fromEntries(new FormData(e.target));job=requestQuote({...form,consent:form.consent==='on'},urls,today());render();}catch(e){message.textContent=e.message;}};return;
 }
 if(!job){app.innerHTML='<article><h2>Owner dashboard</h2><p>No requests yet. Switch to Customer view to submit a fictional request.</p></article>';return;}
 const j=job,f=j.form,p=paymentSummary(j);
 let next='';
 if(mode==='owner'){
 if(j.state==='pending')next='<label>Quote total ($)<input id="amount" type="number" min="1" max="100000" step=".01" value="200"></label>'+action('quote','Send demo quote');
 if(j.state==='deposit_paid')next='<label>Confirm appointment date<input id="date" type="date" min="'+today()+'" value="'+esc(f.preferredDate||today())+'"></label>'+action('confirm','Confirm appointment');
 if(j.state==='confirmed')next=action('complete','Mark cleaning complete');
 if(j.state==='completed')next=action('requestBalance','Request final balance');
 }else{
 if(j.state==='quoted')next=action('accept','Accept quote');
 if(j.state==='awaiting_deposit')next=action('deposit','Simulate deposit payment');
 if(j.state==='awaiting_balance')next=action('balance','Simulate balance payment');
 }
 app.innerHTML='<article><small>'+ (mode==='owner'?'OWNER DEMO DASHBOARD':'CUSTOMER REQUEST')+'</small><h2>'+esc(f.service)+'</h2><p><b>'+status[j.state]+'</b></p><p>'+esc(f.name)+' · '+esc(f.address)+'</p><p>'+esc(f.description)+'</p><p>Preferred date: '+esc(f.preferredDate||'Flexible')+'</p>'+(mode==='owner'?'<p>Contact: '+esc(f.email)+' · '+esc(f.phone)+'</p>':'')+(j.date?'<p>Confirmed appointment: '+esc(j.date)+'</p>':'')+'<div class="photos">'+j.photos.map((u,i)=>'<img src="'+esc(u)+'" alt="Sample photo '+(i+1)+'">').join('')+'</div>'+(p?'<div class="grid"><div class="metric">Quote total<strong>'+fmt(p.totalCents)+'</strong></div><div class="metric">30% deposit<strong>'+fmt(p.depositCents)+'</strong></div><div class="metric">70% balance<strong>'+fmt(p.balanceCents)+'</strong></div><div class="metric">Simulated paid<strong>'+fmt(p.paidCents)+'</strong></div><div class="metric">Remaining<strong>'+fmt(p.remainingCents)+'</strong></div><div class="metric">Due now<strong>'+fmt(p.dueNowCents)+'</strong></div></div>':'')+'<p>'+ (j.state==='paid_in_full'?'Demo receipt: both payments complete. No real money was collected.':next?'':'Switch views to continue the next step.')+'</p>'+next+'</article>';
 app.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{try{job=advance(job,b.dataset.action,{amount:Number(document.querySelector('#amount')?.value),date:document.querySelector('#date')?.value,today:today()});render();}catch(e){message.textContent=e.message;}});
}
document.querySelector('#customer').onclick=()=>{if(mode==='customer')return;inspection++;mode='customer';render();};document.querySelector('#owner').onclick=()=>{if(mode==='owner')return;inspection++;mode='owner';render();};document.querySelector('#reset').onclick=()=>{clearPhotos();draft={};job=null;mode='customer';render();};render();
