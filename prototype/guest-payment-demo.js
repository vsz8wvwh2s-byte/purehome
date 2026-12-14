// Offline browser fixture: same request boundary as staging, no network calls.
// Only fictional data; the owner controls are explicitly simulated.
import {stagedGuestHttp} from '../supabase/functions/_shared/staged-guest-http.js';
import {splitCleaningPayment} from '../src/payment-split.js';
export function makeGuestPaymentDemo(){
 const origin='https://purehome.example',token='a'.repeat(64),accessToken='b'.repeat(64),revision=1;
 const totals=splitCleaningPayment(22000);
 let state='quoted',openedStage=null;
 const guest={
   async preview(p){if(p.token!==token||state!=='quoted')throw Error();return {revision,...totals};},
   async accept(p){if(p.token!==token||p.revision!==revision||p.totalCents!==totals.totalCents||state!=='quoted')throw Error();state='awaiting_deposit';return {accepted:true,accessToken};},
   async status(p){if(p.accessToken!==accessToken||state==='quoted')throw Error();return {state,...totals};},
   async checkout(p){if(p.accessToken!==accessToken||state!=='awaiting_'+p.stage)throw Error();openedStage=p.stage;return {sessionId:'cs_test_purehomeDemo',checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_purehomeDemo'};}
 };
 const handler=stagedGuestHttp({enabled:true,origin,guest,allowAttempt:async()=>true,checkoutConfig:{returnOrigin:origin}});
 return {
  token,
  async send(route,body){
    // Build a request-shaped fixture, because browsers do not allow scripts to
    // set the Origin header on real network requests.
    const response=await handler({url:origin+'/api/guest/'+route,method:'POST',headers:new Headers({origin,'content-type':'application/json'}),body:new Response(JSON.stringify(body)).body});
    if(!response.ok)throw Error('Demo request unavailable.');
    return response.json();
  },
  simulatePayment(){
   if(openedStage==='deposit'&&state==='awaiting_deposit')state='deposit_paid';
   else if(openedStage==='balance'&&state==='awaiting_balance')state='paid_in_full';
   else throw Error('Open a demo checkout first.');
   openedStage=null;
  },
  completeCleaning(){if(state!=='deposit_paid')throw Error('Deposit required.');state='cleaning_completed';},
  requestBalance(){if(state!=='cleaning_completed')throw Error('Complete cleaning first.');state='awaiting_balance';}
 };
}
