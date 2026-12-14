import test from 'node:test';
import assert from 'node:assert/strict';
import {stagedGuestPayment} from '../supabase/functions/_shared/staged-guest-payment.js';
import {hashGuestToken} from '../supabase/functions/_shared/guest-quote-acceptance.js';
const quoteId='0f8fad5b-d9cb-469f-a165-70867728950e',planId='0f8fad5b-d9cb-469f-a165-70867728950f';
const offer={quoteId,revision:2,totalCents:22000};
test('only owner may issue; acceptance sends hashes rather than bearer tokens',async()=>{
 const calls=[],db=stagedGuestPayment({enabled:true,query:async(sql,args)=>{
  calls.push({sql,args});return {rows:[sql.includes('issue_guest_offer')?{saved:true}:{accepted:true}]};
 }});
 await assert.rejects(db.issue(offer));assert.equal(calls.length,0);
 const {token}=await db.issue({...offer,ownerAuthorized:true});
 assert.equal(calls[0].args[3],await hashGuestToken(token));
 const result=await db.accept({...offer,token});
 assert.equal(result.accepted,true);
 assert.equal(calls[1].args[0],await hashGuestToken(token));
 assert.equal(calls[1].args[3],await hashGuestToken(result.accessToken));
 assert.notEqual(result.accessToken,token);
 assert.ok(!JSON.stringify(calls).includes(result.accessToken));
});
test('guest checkout uses trusted plan amount and scoped reservation; denies missing grant',async()=>{
 const accessToken='a'.repeat(64),calls=[],options={returnOrigin:'https://example.com',integrationIdentifier:'purehome-abcdefgh'};
 const stripe={checkout:{sessions:{create:async p=>{assert.equal(p.line_items[0].price_data.unit_amount,6600);return {id:'cs_test_guest',livemode:false,mode:'payment',currency:'usd',amount_total:6600,status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/cs_test_guest'};}}}};
 const db=stagedGuestPayment({enabled:true,query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql.includes('guest_payment_plan'))return {rows:args[0]===await hashGuestToken(accessToken)?[{plan_id:planId,version:2,quote_total_cents:'22000',state:'awaiting_deposit'}]:[]};
  if(sql.includes('reserve_guest_checkout'))return {rows:[{idempotency_key:args[4],session_id:null}]};
  if(sql.includes('persist_staged_checkout'))return {rows:[{saved:true}]};
 }});
 await assert.rejects(db.checkout({accessToken:'b'.repeat(64),stage:'deposit'},{stripe,...options}));
 const result=await db.checkout({accessToken,stage:'deposit',quoteTotalCents:1},{stripe,...options});
 assert.equal(result.sessionId,'cs_test_guest');
 const reserve=calls.find(c=>c.sql.includes('reserve_guest_checkout'));
 assert.equal(reserve.args[0],await hashGuestToken(accessToken));
 assert.equal(reserve.args[1],planId);
 assert.equal(reserve.args[5],6600);
 await assert.rejects(db.checkout({accessToken,stage:'balance'},{stripe,...options}));
});
