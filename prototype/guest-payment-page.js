import {guestPaymentClient,sameOriginGuestTransport} from './guest-payment-client.js';
import {makeGuestPaymentDemo} from './guest-payment-demo.js';
import {quoteDollarsToCents} from '../src/payment-split.js';

const el=id=>document.getElementById(id);
const money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const stateLabels={
 awaiting_deposit:['Deposit due','Pay the 30% deposit before the appointment. Your booking is not confirmed until PureHome confirms availability.'],
 deposit_paid:['Deposit paid','Your deposit is recorded. The final balance is not due yet.'],
 cleaning_completed:['Cleaning complete','PureHome will request the remaining balance.'],
 awaiting_balance:['Final balance due','Your cleaning is complete. The remaining 70% is now due.'],
 paid_in_full:['Paid in full','Both payments are recorded. Thank you for choosing PureHome!'],
 cancelled:['Cancelled','Contact PureHome for help with this booking.']
};
const rawFragment=location.hash;
// Remove bearer fragments immediately; never send them in URLs or retain them.
if(rawFragment)history.replaceState(null,'',location.href.split('#')[0]);
const stageMode=!(typeof __PUREHOME_OFFLINE__!=='undefined'&&__PUREHOME_OFFLINE__)&&location.protocol!=='file:'&&new URLSearchParams(location.search).get('mode')==='staging';
const demo=stageMode?null:makeGuestPaymentDemo();
let client=guestPaymentClient({send:stageMode?sameOriginGuestTransport():demo.send});
let pending=false,opened=false,checkoutLink=null,ownerSummary=null;
const buttons=['accept','checkout','refresh','simulate','complete','request-balance','reset','issue'];
function render(){
 const {preview,status,accepted,acceptanceAttempted}=client.snapshot(),details=status||preview;
 el('details').hidden=!details&&!accepted&&!acceptanceAttempted;
 el('demo-tools').hidden=!demo;
 el('owner-quote').hidden=!demo||ownerSummary?.state!=='quoted';
 if(ownerSummary){
  const state=ownerSummary.state;
  el('owner-state').textContent=state==='quoted'?'Quote sent':(stateLabels[state]?.[0]??state);
  const paid=state==='paid_in_full'?ownerSummary.totalCents:['deposit_paid','cleaning_completed','awaiting_balance'].includes(state)?ownerSummary.depositCents:0;
  el('owner-paid').textContent=money(paid);
  el('owner-outstanding').textContent=money(ownerSummary.totalCents-paid);
 }
 el('accept').hidden=!preview||accepted||acceptanceAttempted;
 el('checkout').hidden=!status||!['awaiting_deposit','awaiting_balance'].includes(status.state);
 el('refresh').hidden=!accepted;
 el('stripe-link').hidden=!checkoutLink||!status||!['awaiting_deposit','awaiting_balance'].includes(status.state);
 el('stripe-link').removeAttribute('href');
 if(!el('stripe-link').hidden)el('stripe-link').href=checkoutLink;
 el('simulate').hidden=!demo||!opened;
 el('complete').hidden=!demo||ownerSummary?.state!=='deposit_paid';
 el('request-balance').hidden=!demo||ownerSummary?.state!=='cleaning_completed';
 for(const id of buttons)el(id).disabled=pending;
 if(details){
  el('total').textContent=money(details.totalCents);el('deposit').textContent=money(details.depositCents);el('balance').textContent=money(details.balanceCents);
 }else for(const id of ['total','deposit','balance'])el(id).textContent='—';
 if(status){
  const [heading,description]=stateLabels[status.state];
  el('state').textContent=heading;el('description').textContent=description;
  el('checkout').textContent=status.state==='awaiting_balance'?'Open final balance checkout':'Open deposit checkout';
 }else{
  el('state').textContent=accepted?'Quote accepted':acceptanceAttempted?'Acceptance not confirmed':'Review your quote';
  el('description').textContent=accepted?'Refresh to check your payment status.':acceptanceAttempted?'Contact PureHome before attempting to accept again.':'Review the total and payment split before accepting. This test screen does not yet display the full service scope.';
 }
}
async function run(action){
 if(pending)return;
 pending=true;el('message').textContent='Working…';render();
 try{await action();if(demo)ownerSummary=await demo.ownerSend('summary',{quoteId:demo.quoteId});el('message').textContent='';}
 catch{el('message').textContent='This action could not be confirmed. Refresh payment status or contact PureHome.';}
 finally{pending=false;render();}
}
el('accept').addEventListener('click',()=>run(()=>client.accept()));
el('refresh').addEventListener('click',()=>run(async()=>{checkoutLink=null;opened=false;await client.refresh();}));
el('checkout').addEventListener('click',()=>run(async()=>{
 checkoutLink=null;opened=false;
 const result=await client.checkout();
 if(demo){opened=true;}else checkoutLink=result.checkoutUrl;
}));
el('simulate').addEventListener('click',()=>run(async()=>{demo.simulatePayment();opened=false;await client.refresh();}));
el('complete').addEventListener('click',()=>run(async()=>{await demo.ownerSend('transition',{quoteId:demo.quoteId,action:'complete'});await client.refresh();}));
el('request-balance').addEventListener('click',()=>run(async()=>{await demo.ownerSend('transition',{quoteId:demo.quoteId,action:'request_balance'});await client.refresh();}));
el('issue').addEventListener('click',()=>run(async()=>{
 const totalCents=quoteDollarsToCents(Number(el('owner-price').value));
 const {token}=await demo.ownerSend('issue',{quoteId:demo.quoteId,revision:ownerSummary.revision+1,totalCents});
 client=guestPaymentClient({send:demo.send});await client.open(token);
}));
el('reset').addEventListener('click',()=>location.reload());
el('mode').textContent=demo?'Offline demo with fictional information. No real payment or data upload occurs.':'Staging only. Never enter a live card. Keep this tab open and refresh after returning from test checkout.';
render();
if(demo)run(()=>client.open(demo.token));
else if(location.protocol==='https:'&&/^#quote=[a-f0-9]{64}$/.test(rawFragment))run(()=>client.open(rawFragment.slice(7)));
else el('message').textContent='A valid staging quote link is required.';
