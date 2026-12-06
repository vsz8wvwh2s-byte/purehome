import test from 'node:test';
import assert from 'node:assert/strict';
import {requestQuote,advance} from '../prototype/flow.js';
const form={service:'Deep Cleaning',name:'Demo Customer',email:'demo@example.com',phone:'555-0100',address:'123 Demo Lane',description:'Clean two bedrooms',preferredDate:'2030-01-02',consent:true};
test('complete guest-to-owner demo holds 70% until completion',()=>{
 let j=requestQuote(form,['sample'], '2030-01-01');
 assert.throws(()=>advance(j,'deposit'));
 j=advance(j,'quote',{amount:200.01});assert.deepEqual(j.payment,{totalCents:20001,depositCents:6000,balanceCents:14001});
 j=advance(j,'accept');assert.throws(()=>advance(j,'balance'));assert.throws(()=>advance(j,'confirm'));
 j=advance(j,'deposit');assert.throws(()=>advance(j,'deposit'));
 assert.throws(()=>advance(j,'confirm',{date:'2029-12-31',today:'2030-01-01'}));
 j=advance(j,'confirm',{date:'2030-01-02',today:'2030-01-01'});
 assert.throws(()=>advance(j,'requestBalance'));
 j=advance(j,'complete');j=advance(j,'requestBalance');j=advance(j,'balance');
 assert.equal(j.state,'paid_in_full');assert.throws(()=>advance(j,'balance'));
});
test('request rejects missing consent and invalid service',()=>{
 assert.throws(()=>requestQuote({...form,consent:false},[],'2030-01-01'));
 assert.throws(()=>requestQuote({...form,service:'Commercial'},[],'2030-01-01'));
});

test('demo ledger exposes only the correct amount due at every stage',async()=>{
 const {paymentSummary}=await import('../prototype/flow.js');
 let j=requestQuote(form,[],'2030-01-01');
 assert.equal(paymentSummary(j),null);
 j=advance(j,'quote',{amount:199.99});
 assert.equal(paymentSummary(j).dueNowCents,0);
 j=advance(j,'accept');
 assert.equal(paymentSummary(j).dueNowCents,6000);
 j=advance(j,'deposit');
 assert.equal(paymentSummary(j).paidCents,6000);
 assert.equal(paymentSummary(j).dueNowCents,0);
 j=advance(j,'confirm',{date:'2030-01-02',today:'2030-01-01'});
 j=advance(j,'complete');
 assert.equal(paymentSummary(j).dueNowCents,0);
 j=advance(j,'requestBalance');
 assert.equal(paymentSummary(j).dueNowCents,13999);
 j=advance(j,'balance');
 assert.equal(paymentSummary(j).paidCents,19999);
 assert.equal(paymentSummary(j).remainingCents,0);
 assert.equal(paymentSummary(j).dueNowCents,0);
});
