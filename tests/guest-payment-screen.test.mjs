import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {guestPaymentClient,sameOriginGuestTransport} from '../prototype/guest-payment-client.js';
import {makeGuestPaymentDemo} from '../prototype/guest-payment-demo.js';
test('the offline customer screen uses the staged HTTP boundary from quote through paid in full',async()=>{
 const demo=makeGuestPaymentDemo(),client=guestPaymentClient({send:demo.send});
 const offer=await client.open(demo.token);assert.equal(offer.totalCents,22000);assert.equal(offer.depositCents,6600);assert.equal(offer.balanceCents,15400);
 assert.throws(()=>demo.completeCleaning());
 assert.equal((await client.accept()).state,'awaiting_deposit');
 assert.equal((await client.checkout()).stage,'deposit');
 demo.simulatePayment();assert.equal((await client.refresh()).state,'deposit_paid');
 await assert.rejects(client.checkout());
 demo.completeCleaning();assert.equal((await client.refresh()).state,'cleaning_completed');
 await assert.rejects(client.checkout());
 demo.requestBalance();assert.equal((await client.refresh()).state,'awaiting_balance');
 assert.equal((await client.checkout()).stage,'balance');
 demo.simulatePayment();assert.equal((await client.refresh()).state,'paid_in_full');await assert.rejects(client.checkout());
 assert.equal(JSON.stringify(client.snapshot()).includes(demo.token),false);
});
test('client sends displayed quote revision and amount and refuses duplicate acceptance after ambiguous result',async()=>{
 let calls=[];
 const client=guestPaymentClient({send:async(route,p)=>{calls.push({route,p});if(route==='preview')return {revision:3,totalCents:20000,depositCents:6000,balanceCents:14000};throw Error('unavailable');}});
 await client.open('a'.repeat(64));await assert.rejects(client.accept());await assert.rejects(client.accept());
 assert.equal(calls.length,2);assert.deepEqual(calls[1].p,{token:'a'.repeat(64),revision:3,totalCents:20000});
});
test('failed refresh removes stale payment actions and client refuses non-test links',async()=>{
 let fail=false;
 const client=guestPaymentClient({send:async route=>{
  if(route==='preview')return {revision:1,totalCents:20000,depositCents:6000,balanceCents:14000};
  if(route==='accept')return {accepted:true,accessToken:'b'.repeat(64)};
  if(route==='status'){if(fail)throw Error();return {state:'awaiting_deposit',totalCents:20000,depositCents:6000,balanceCents:14000};}
  return {checkoutUrl:'https://checkout.stripe.com/c/pay/cs_live_fixture'};
 }});
 await client.open('a'.repeat(64));await client.accept();await assert.rejects(client.checkout());
 fail=true;await assert.rejects(client.refresh());assert.equal(client.snapshot().status,null);await assert.rejects(client.checkout());
});
test('staging transport sends tokens only in same-origin POST body',async()=>{
 const send=sameOriginGuestTransport(async(path,options)=>{
  assert.equal(path,'/api/guest/status');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.credentials,'omit');
  assert.equal(JSON.parse(options.body).accessToken,'b'.repeat(64));return {ok:true,json:async()=>({})};
 });
 await send('status',{accessToken:'b'.repeat(64)});
});
test('page contains all buttons and explicitly blocks real payment demo',()=>{
 const html=readFileSync(new URL('../prototype/guest-payment.html',import.meta.url),'utf8');
 const page=readFileSync(new URL('../prototype/guest-payment-page.js',import.meta.url),'utf8');
 for(const id of ['accept','checkout','refresh','simulate','complete','request-balance','reset','stripe-link'])assert.ok(html.includes('id="'+id+'"'));
 assert.ok(html.includes('no-referrer'));assert.ok(page.includes('history.replaceState'));assert.ok(page.includes('No real payment or data upload occurs'));assert.doesNotMatch(page,/localStorage|sessionStorage/);
});
