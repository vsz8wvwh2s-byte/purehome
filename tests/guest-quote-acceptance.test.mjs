import test from 'node:test';
import assert from 'node:assert/strict';
import {issueGuestQuoteLink,hashGuestToken,acceptGuestQuote} from '../supabase/functions/_shared/guest-quote-acceptance.js';
const quoteId='11111111-2222-3333-4444-555555555555';
const now=1000000;
test('quote links are random, hash-only records and expire',async()=>{
 const a=await issueGuestQuoteLink({quoteId,revision:2,totalCents:20000,now});
 const b=await issueGuestQuoteLink({quoteId,revision:2,totalCents:20000,now});
 assert.notEqual(a.token,b.token);
 assert.equal(a.record.tokenHash,await hashGuestToken(a.token));
 assert.notEqual(a.record.tokenHash,a.token);
 assert.equal(a.record.expiresAt,now+86400000);
 assert.equal(Object.values(a.record).includes(a.token),false);
 await assert.rejects(issueGuestQuoteLink({quoteId,revision:0,totalCents:20000,now}));
});
test('acceptance is scoped to exact quote revision and amount, with expiry and replay checks',async()=>{
 const {token,record}=await issueGuestQuoteLink({quoteId,revision:2,totalCents:20000,now});
 let consumed=false;
 const adapter=async request=>{
  if(consumed||request.tokenHash!==record.tokenHash||request.revision!==record.revision||
    request.totalCents!==record.totalCents||request.now>=record.expiresAt||request.expectedStatus!=='quoted') return null;
  consumed=true;return {accepted:true};
 };
 const payload={token,revision:2,totalCents:20000,now};
 await assert.rejects(acceptGuestQuote({...payload,totalCents:1},adapter));
 await assert.rejects(acceptGuestQuote({...payload,revision:1},adapter));
 await assert.rejects(acceptGuestQuote({...payload,now:record.expiresAt},adapter));
 await assert.rejects(acceptGuestQuote({...payload,token:'bad'},adapter));
 const results=await Promise.allSettled([acceptGuestQuote(payload,adapter),acceptGuestQuote(payload,adapter)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.deepEqual(results.find(x=>x.status==='fulfilled').value,{accepted:true,next:'awaiting_deposit'});
});
