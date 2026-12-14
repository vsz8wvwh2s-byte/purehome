// Offline browser fixture: same request boundaries as staging, no network.
// All owner controls and authentication below are explicitly simulated.
import {stagedGuestHttp} from '../supabase/functions/_shared/staged-guest-http.js';
import {stagedOwnerHttp} from '../supabase/functions/_shared/staged-owner-http.js';
import {splitCleaningPayment} from '../src/payment-split.js';
const quoteId='0f8fad5b-d9cb-469f-a165-70867728950e';
export function makeGuestPaymentDemo(){
 const origin='https://purehome.example',accessToken='b'.repeat(64);
 let token='a'.repeat(64),revision=1,totals=splitCleaningPayment(22000),state='quoted',openedStage=null;
 const guest={
   async preview(p){if(p.token!==token||state!=='quoted')throw Error();return {revision,...totals};},
   async accept(p){if(p.token!==token||p.revision!==revision||p.totalCents!==totals.totalCents||state!=='quoted')throw Error();state='awaiting_deposit';return {accepted:true,accessToken};},
   async status(p){if(p.accessToken!==accessToken||state==='quoted')throw Error();return {state,...totals};},
   async checkout(p){if(p.accessToken!==accessToken||state!=='awaiting_'+p.stage)throw Error();openedStage=p.stage;return {sessionId:'cs_test_purehomeDemo',checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_purehomeDemo'};}
 };
 const handler=stagedGuestHttp({enabled:true,origin,guest,allowAttempt:async()=>true,checkoutConfig:{returnOrigin:origin}});
 function completeCleaning(){if(state!=='deposit_paid')throw Error('Deposit required.');state='cleaning_completed';}
 function requestBalance(){if(state!=='cleaning_completed')throw Error('Complete cleaning first.');state='awaiting_balance';}
 const ownerPayment={
  async summary(owner,id){if(owner!=='demo-owner'||id!==quoteId)throw Error();return {quoteId,revision,state,...totals};},
  async issue(owner,p){
   if(owner!=='demo-owner'||p.quoteId!==quoteId||p.revision!==revision+1||state!=='quoted')throw Error();
   revision=p.revision;totals=splitCleaningPayment(p.totalCents);
   token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
   return {token};
  },
  async transition(owner,p){
   if(owner!=='demo-owner'||p.quoteId!==quoteId)throw Error();
   if(p.action==='complete')completeCleaning();else if(p.action==='request_balance')requestBalance();else throw Error();
   return this.summary(owner,p.quoteId);
  }
 };
 const ownerHandler=stagedOwnerHttp({enabled:true,origin,ownerPayment,allowAttempt:async()=>true,authenticateOwner:async request=>request.headers.get('x-demo-owner')==='fixture-only'?'demo-owner':null});
 async function sendTo(handler,area,route,body){
  // A request-shaped fixture avoids trying to set forbidden Origin headers on actual fetch requests.
  const response=await handler({url:origin+'/api/'+area+'/'+route,method:'POST',headers:new Headers({origin,'content-type':'application/json',...(area==='owner'?{'x-demo-owner':'fixture-only'}:{})}),body:new Response(JSON.stringify(body)).body});
  if(!response.ok)throw Error('Demo request unavailable.');
  return response.json();
 }
 return {
  get token(){return token;},quoteId,
  send:(route,body)=>sendTo(handler,'guest',route,body),
  ownerSend:(route,body)=>sendTo(ownerHandler,'owner',route,body),
  simulatePayment(){
   if(openedStage==='deposit'&&state==='awaiting_deposit')state='deposit_paid';
   else if(openedStage==='balance'&&state==='awaiting_balance')state='paid_in_full';
   else throw Error('Open a demo checkout first.');
   openedStage=null;
  },
  completeCleaning,requestBalance
 };
}
