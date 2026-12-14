import test from 'node:test';
import assert from 'node:assert/strict';
import {stagedOwnerPayment} from '../supabase/functions/_shared/staged-owner-payment.js';
import {stagedOwnerHttp} from '../supabase/functions/_shared/staged-owner-http.js';
import {makeGuestPaymentDemo} from '../prototype/guest-payment-demo.js';
import {guestPaymentClient} from '../prototype/guest-payment-client.js';
const quoteId='0f8fad5b-d9cb-469f-a165-70867728950e',owner={id:'fixture-owner'},origin='https://example.test';
const totals={totalCents:25000,depositCents:7500,balanceCents:17500};
test('owner adapter denies unauthorized quotes before database calls, and never marks payment paid',async()=>{
 const calls=[];
 const db=stagedOwnerPayment({enabled:true,canManageQuote:async(o,id)=>o===owner&&id===quoteId,query:async(sql,args)=>{
  calls.push({sql,args});
  if(sql.includes('owner_transition_offer'))return {rows:[{changed:true}]};
  if(sql.includes('issue_guest_offer'))return {rows:[{saved:true}]};
  return {rows:[{quote_id:quoteId,revision:2,total_cents:'25000',state:'cleaning_completed'}]};
 }});
 await assert.rejects(db.summary(null,quoteId));
 await assert.rejects(db.summary(owner,'0f8fad5b-d9cb-469f-a165-70867728950f'));
 await assert.rejects(db.transition(owner,{quoteId,action:'mark_paid'}));
 assert.equal(calls.length,0);
 assert.equal((await db.transition(owner,{quoteId,action:'complete'})).state,'cleaning_completed');
 assert.deepEqual(calls[0].args,[quoteId,'complete']);
 const result=await db.issue(owner,{quoteId,revision:2,totalCents:25000});
 assert.match(result.token,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(calls).includes(result.token));
});
function request(route,body,authorized=true,customOrigin=origin){
 return new Request(origin+'/api/owner/'+route,{method:'POST',headers:{origin:customOrigin,'content-type':'application/json',...(authorized?{'x-fixture-owner':'yes'}:{})},body:JSON.stringify(body)});
}
test('owner HTTP requires independent authentication and rejects body role injection and payment override',async()=>{
 const calls=[],ownerPayment={
  summary:async(o,id)=>{calls.push([o,id]);return {quoteId,revision:2,state:'deposit_paid',...totals,accessHash:'hidden'};},
  issue:async()=>({token:'a'.repeat(64)}),transition:async()=>{throw Error('private SQL details');}
 };
 const handler=stagedOwnerHttp({enabled:true,origin,ownerPayment,allowAttempt:async()=>true,authenticateOwner:async r=>r.headers.get('x-fixture-owner')==='yes'?owner:null});
 assert.equal((await handler(request('summary',{quoteId,ownerAuthorized:true},false))).status,401);
 assert.equal((await handler(request('summary',{quoteId},true,'https://evil.test'))).status,403);
 assert.equal((await handler(request('summary',{quoteId,ownerAuthorized:true}))).status,409);
 assert.equal((await handler(request('transition',{quoteId,action:'mark_paid'}))).status,409);
 assert.equal(calls.length,0);
 const response=await handler(request('summary',{quoteId}));
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{quoteId,revision:2,state:'deposit_paid',...totals});
 assert.equal(response.headers.get('cache-control'),'no-store, private');
 const failure=await handler(request('transition',{quoteId,action:'complete'}));
 assert.equal(failure.status,409);assert.doesNotMatch(await failure.text(),/private SQL/);
});
test('owner and customer share revised quote and verified-state simulation in the offline workflow',async()=>{
 const demo=makeGuestPaymentDemo(),oldToken=demo.token;
 const initial=await demo.ownerSend('summary',{quoteId:demo.quoteId});
 const {token}=await demo.ownerSend('issue',{quoteId:demo.quoteId,revision:initial.revision+1,totalCents:25000});
 assert.notEqual(token,oldToken);
 const client=guestPaymentClient({send:demo.send});
 await assert.rejects(client.open(oldToken));
 assert.equal((await client.open(token)).depositCents,7500);
 await assert.rejects(demo.ownerSend('transition',{quoteId:demo.quoteId,action:'complete'}));
 await client.accept();
 await assert.rejects(demo.ownerSend('issue',{quoteId:demo.quoteId,revision:3,totalCents:20000}));
 await assert.rejects(demo.ownerSend('transition',{quoteId:demo.quoteId,action:'request_balance'}));
 await client.checkout();demo.simulatePayment();
 assert.equal((await demo.ownerSend('summary',{quoteId:demo.quoteId})).state,'deposit_paid');
 await demo.ownerSend('transition',{quoteId:demo.quoteId,action:'complete'});
 await demo.ownerSend('transition',{quoteId:demo.quoteId,action:'request_balance'});
 await client.refresh();await client.checkout();demo.simulatePayment();
 assert.equal((await demo.ownerSend('summary',{quoteId:demo.quoteId})).state,'paid_in_full');
});
