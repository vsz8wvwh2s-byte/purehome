import test from 'node:test';
import assert from 'node:assert/strict';
import {createStagedCheckout} from '../supabase/functions/_shared/staged-checkout.js';
const input={plan:{id:'0f8fad5b-d9cb-469f-a165-70867728950e',version:1,state:'awaiting_deposit',quoteTotalCents:20000},stage:'deposit',returnOrigin:'https://example.com',integrationIdentifier:'purehome-abcdefgh',enabled:true};
function fixtures(overrides={}){
 const calls=[];
 const session={id:'cs_test_123',livemode:false,mode:'payment',amount_total:6000,currency:'usd',status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/cs_test_123',...overrides};
 const deps={stripe:{checkout:{sessions:{create:async(p,o)=>{calls.push({p,o});return session},retrieve:async(id)=>{calls.push({id});return session}}}},
 reserve:async r=>({ok:true,idempotencyKey:r.idempotencyKey}),persist:async()=>({ok:true})};
 return {deps,calls};
}
test('staging checkout derives the 30% amount and stable key from trusted quote',async()=>{
 const {deps,calls}=fixtures();
 assert.equal((await createStagedCheckout(input,deps)).sessionId,'cs_test_123');
 assert.equal(calls[0].p.line_items[0].price_data.unit_amount,6000);
 assert.match(calls[0].o.idempotencyKey,/:deposit:v1$/);
 assert.equal('payment_method_types' in calls[0].p,false);
});
test('balance requires completed job and uses 70%',async()=>{
 const {deps,calls}=fixtures({amount_total:14000});
 await assert.rejects(createStagedCheckout({...input,stage:'balance'},deps));
 await createStagedCheckout({...input,stage:'balance',plan:{...input.plan,state:'awaiting_balance'}},deps);
 assert.equal(calls[0].p.line_items[0].price_data.unit_amount,14000);
});
test('checkout rejects disabled mode, live or mismatched sessions and unsaved records',async()=>{
 for(const change of [{livemode:true},{amount_total:999},{url:'https://evil.example/c/pay/x'},{payment_status:'paid'}]){
  const {deps}=fixtures(change);await assert.rejects(createStagedCheckout(input,deps));
 }
 const {deps,calls}=fixtures();
 await assert.rejects(createStagedCheckout({...input,enabled:false},deps));
 assert.equal(calls.length,0);
 deps.persist=async()=>({ok:false});
 await assert.rejects(createStagedCheckout(input,deps));
});
test('existing reservation retrieves instead of duplicating checkout',async()=>{
 const {deps,calls}=fixtures();
 deps.reserve=async r=>({ok:true,idempotencyKey:r.idempotencyKey,sessionId:'cs_test_123'});
 await createStagedCheckout(input,deps);
 assert.deepEqual(calls,[{id:'cs_test_123'}]);
});
