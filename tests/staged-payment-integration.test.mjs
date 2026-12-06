import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {issueGuestQuoteLink,acceptGuestQuote} from '../supabase/functions/_shared/guest-quote-acceptance.js';
import {createStagedCheckout} from '../supabase/functions/_shared/staged-checkout.js';
import {handleStagedPaymentWebhook} from '../supabase/functions/_shared/staged-payment-webhook.js';
import {validateStagePayment,reconcilePaymentStage} from '../src/payment-reconciliation.js';
import {canTransitionPayment} from '../src/payment-lifecycle.js';

const secret='whsec_local_fixture', now=1700000000;
const planId='0f8fad5b-d9cb-469f-a165-70867728950e';
function signed(event,{signature,body=JSON.stringify(event)}={}){
  const mac=createHmac('sha256',secret).update(now+'.'+body).digest('hex');
  return new Request('https://example.test/webhook',{method:'POST',body,headers:{'stripe-signature':signature??'t='+now+',v1='+mac}});
}
const eventFor=(id,sessionId,amount)=>({id,type:'checkout.session.completed',livemode:false,data:{object:{id:sessionId,object:'checkout.session',livemode:false,currency:'usd',mode:'payment',payment_status:'paid',amount_total:amount}}});
function fixture(){
  // These are deliberately in-memory fakes, not real database/Stripe adapters.
  const plan={id:planId,version:1,state:'awaiting_quote',quoteTotalCents:20000};
  const sessions=new Map(),reservations=new Map(),events=new Map();
  let created=0,applied=0;
  const deps={
    stripe:{checkout:{sessions:{
      create:async(params,{idempotencyKey})=>{
        if(sessions.has(idempotencyKey))return sessions.get(idempotencyKey);
        const id='cs_test_'+(++created),session={id,livemode:false,mode:'payment',currency:'usd',amount_total:params.line_items[0].price_data.unit_amount,status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/'+id};
        sessions.set(idempotencyKey,session);
        return session;
      },
      retrieve:async id=>[...sessions.values()].find(s=>s.id===id)
    }}},
    reserve:async r=>{
      if(r.planId!==plan.id||r.version!==plan.version||plan.state!=='awaiting_'+r.stage)return {ok:false};
      const existing=reservations.get(r.stage);
      if(existing)return {...existing,ok:true};
      reservations.set(r.stage,{...r});
      return {ok:true,idempotencyKey:r.idempotencyKey};
    },
    persist:async r=>{
      const record=reservations.get(r.stage);
      if(!record||record.idempotencyKey!==r.idempotencyKey||plan.state!=='awaiting_'+r.stage)return {ok:false};
      if(record.sessionId&&record.sessionId!==r.sessionId)return {ok:false};
      record.sessionId=r.sessionId;
      return {ok:true};
    }
  };
  // Atomic in this single-threaded in-memory fixture: no await between reads and writes.
  const applyVerifiedEvent=async e=>{
    const previous=events.get(e.eventId);
    if(previous)return {applied:JSON.stringify(previous)===JSON.stringify(e)};
    const record=[...reservations.values()].find(r=>r.sessionId===e.sessionId);
    if(!record)return {applied:false};
    const validation=validateStagePayment({stage:record.stage,quoteTotalCents:plan.quoteTotalCents,
      expectedCheckoutId:record.sessionId,receivedCheckoutId:e.sessionId,receivedStatus:'paid',receivedAmountCents:e.amountCents,receivedCurrency:e.currency});
    const transition=reconcilePaymentStage({currentState:plan.state,stage:record.stage,validation});
    if(!transition.ok)return {applied:false};
    events.set(e.eventId,e);plan.state=transition.nextState;applied++;
    return {applied:true};
  };
  return {plan,events,checkout:stage=>createStagedCheckout({plan,stage,enabled:true,returnOrigin:'https://example.com',integrationIdentifier:'purehome-abcdefgh'},deps),
    webhook:(e,options)=>handleStagedPaymentWebhook(signed(e,options),{enabled:true,webhookSecret:secret,nowSeconds:now,applyVerifiedEvent}),
    owner:(to,event)=>{if(!canTransitionPayment(plan.state,to,event))return false;plan.state=to;return true;},
    counts:()=>({created,applied})};
}
test('accepted quote -> deposit -> owner completion -> final balance, with exact signed event replay',async()=>{
  const f=fixture();
  const {token,record}=await issueGuestQuoteLink({quoteId:planId,revision:1,totalCents:20000,now:now*1000});
  let consumed=false;
  await acceptGuestQuote({token,revision:1,totalCents:20000,now:now*1000},async r=>{
    if(consumed||r.tokenHash!==record.tokenHash||r.revision!==record.revision||r.totalCents!==record.totalCents||r.now>=record.expiresAt)return {accepted:false};
    consumed=true;f.plan.state='awaiting_deposit';return {accepted:true};
  });
  await assert.rejects(f.checkout('balance'));
  assert.equal(f.owner('cleaning_completed','owner_marked_complete'),false);
  const deposit=await f.checkout('deposit');
  assert.deepEqual(await f.checkout('deposit'),deposit);
  assert.equal(f.plan.state,'awaiting_deposit'); // Checkout creation is not payment.
  const payment=eventFor('evt_1',deposit.sessionId,6000);
  assert.equal((await f.webhook(payment)).status,200);
  assert.equal(f.plan.state,'deposit_paid');
  assert.equal((await f.webhook(payment)).status,200);
  assert.deepEqual(f.counts(),{created:1,applied:1});
  assert.equal(f.owner('cleaning_completed','owner_marked_complete'),true);
  await assert.rejects(f.checkout('balance'));
  assert.equal(f.owner('awaiting_balance','balance_request_created'),true);
  const balance=await f.checkout('balance');
  assert.equal(f.plan.state,'awaiting_balance');
  assert.equal((await f.webhook(eventFor('evt_2',balance.sessionId,14000))).status,200);
  assert.equal(f.plan.state,'paid_in_full');
  assert.equal((await f.webhook(payment)).status,200);
  assert.deepEqual(f.counts(),{created:2,applied:2});
});

test('rejects unverified, live, unknown and wrong-amount events without payment state changes',async()=>{
  const f=fixture();f.plan.state='awaiting_deposit';
  const {sessionId}=await f.checkout('deposit');
  const valid=eventFor('evt_1',sessionId,6000);
  assert.equal((await f.webhook(valid,{signature:'invalid'})).status,400);
  assert.equal((await f.webhook({...valid,livemode:true})).status,400);
  assert.equal((await f.webhook(eventFor('evt_1','cs_live_12',6000))).status,400);
  assert.equal((await f.webhook(eventFor('evt_1','cs_test_unknown',6000))).status,503);
  assert.equal((await f.webhook(eventFor('evt_1',sessionId,6001))).status,503);
  assert.equal(f.plan.state,'awaiting_deposit');
  assert.equal(f.events.size,0);
  assert.equal((await f.webhook(valid)).status,200);
  assert.equal((await f.webhook(eventFor('evt_1',sessionId,6001))).status,503);
  assert.equal(f.events.size,1);
  assert.equal(f.plan.state,'deposit_paid');
});

test('never acknowledges a payment if processing is disabled or atomic adapter fails',async()=>{
  const e=eventFor('evt_1','cs_test_1',6000);
  let calls=0;
  const applyVerifiedEvent=async()=>{calls++;throw new Error('private database unavailable');};
  const deps={webhookSecret:secret,nowSeconds:now,applyVerifiedEvent};
  assert.equal((await handleStagedPaymentWebhook(signed(e),deps)).status,503);
  assert.equal(calls,0);
  assert.equal((await handleStagedPaymentWebhook(signed(e),{...deps,enabled:true})).status,503);
  assert.equal(calls,1);
  assert.equal((await handleStagedPaymentWebhook(signed(e,{body:' '.repeat(65537)}),{...deps,enabled:true})).status,413);
  assert.equal(calls,1);
});
