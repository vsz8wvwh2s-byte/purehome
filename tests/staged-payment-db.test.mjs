import test from 'node:test';
import assert from 'node:assert/strict';
import {stagedPaymentDb} from '../supabase/functions/_shared/staged-payment-db.js';
const reservation={planId:'0f8fad5b-d9cb-469f-a165-70867728950e',stage:'deposit',version:1,idempotencyKey:'purehome:0f8fad5b-d9cb-469f-a165-70867728950e:deposit:v1',amountCents:6000,sessionId:'cs_test_fixture'};
test('database adapter is opt-in and sends parameters separately from SQL',async()=>{
 assert.throws(()=>stagedPaymentDb({query:async()=>{}}));
 const calls=[];
 const db=stagedPaymentDb({enabled:true,query:async(sql,args)=>{
   calls.push([sql,args]);return {rows:[{idempotency_key:reservation.idempotencyKey,session_id:null}]};
 }});
 assert.deepEqual(await db.reserve(reservation),{ok:true,idempotencyKey:reservation.idempotencyKey,sessionId:null});
 assert.match(calls[0][0],/reserve_staged_checkout\(\$1,\$2,\$3,\$4,\$5\)/);
 assert.deepEqual(calls[0][1],[reservation.planId,'deposit',1,reservation.idempotencyKey,6000]);
});
test('database adapter acknowledges only explicitly committed result shapes',async()=>{
 for(const rows of [[],[{saved:false}], [{saved:true},{saved:true}]]){
   const db=stagedPaymentDb({enabled:true,query:async()=>({rows})});
   assert.equal((await db.persist(reservation)).ok,false);
   assert.equal((await db.applyVerifiedEvent({})).applied,false);
 }
 const db=stagedPaymentDb({enabled:true,query:async(sql)=>({rows:sql.includes('persist_staged')?[{saved:true}]:[{payment_plan_id:reservation.planId,payment_state:'deposit_paid',duplicate_event:false}]})});
 assert.equal((await db.persist(reservation)).ok,true);
 assert.equal((await db.applyVerifiedEvent({})).applied,true);
});
