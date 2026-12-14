import test from 'node:test';
import assert from 'node:assert/strict';
import {stagedGuestHttp} from '../supabase/functions/_shared/staged-guest-http.js';
import {stagedGuestPayment} from '../supabase/functions/_shared/staged-guest-payment.js';
import {hashGuestToken} from '../supabase/functions/_shared/guest-quote-acceptance.js';
const origin='https://example.test',token='a'.repeat(64),accessToken='b'.repeat(64);
const planId='0f8fad5b-d9cb-469f-a165-70867728950e';
const totals={totalCents:22000,depositCents:6600,balanceCents:15400};
function request(route,body,headers={},options={}){
 return new Request(origin+'/api/guest/'+route,{method:'POST',body:JSON.stringify(body),headers:{origin,'content-type':'application/json',...headers},...options});
}
function fixture(){
 let accepted=false,state='awaiting_deposit';
 const calls=[];
 const guest={
   preview:async({token:t})=>{calls.push('preview');if(t!==token||accepted)throw Error('bad token');return {revision:2,...totals,private:'hidden'};},
   accept:async p=>{calls.push('accept');if(accepted||p.token!==token||p.revision!==2||p.totalCents!==22000)throw Error('DB secret');accepted=true;return {accepted:true,accessToken};},
   status:async p=>{calls.push('status');if(!accepted||p.accessToken!==accessToken)throw Error('bad grant');return {state,...totals,planId};},
   checkout:async (p,config)=>{calls.push('checkout');if(!accepted||p.accessToken!==accessToken||state!=='awaiting_'+p.stage)throw Error('not due');assert.equal(config.returnOrigin,origin);return {checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture',sessionId:'cs_test_fixture'};}
 };
 const config={enabled:true,origin,guest,allowAttempt:async()=>true,checkoutConfig:{returnOrigin:origin}};
 return {config,handler:stagedGuestHttp(config),calls,setState:v=>state=v};
}
test('HTTP flow previews without consuming, accepts exact amount, checks status and stage',async()=>{
 const f=fixture();
 const preview=await f.handler(request('preview',{token}));
 assert.equal(preview.status,200);assert.deepEqual(await preview.json(),{revision:2,...totals});
 assert.equal(preview.headers.get('cache-control'),'no-store, private');
 assert.equal((await f.handler(request('preview',{token}))).status,200);
 assert.equal((await f.handler(request('accept',{token,revision:2,totalCents:22001}))).status,409);
 const acceptance=await f.handler(request('accept',{token,revision:2,totalCents:22000}));
 assert.deepEqual(await acceptance.json(),{accepted:true,accessToken});
 assert.equal((await f.handler(request('preview',{token}))).status,409);
 assert.equal((await f.handler(request('accept',{token,revision:2,totalCents:22000}))).status,409);
 assert.deepEqual(await (await f.handler(request('status',{accessToken}))).json(),{state:'awaiting_deposit',...totals});
 assert.equal((await f.handler(request('checkout',{accessToken,stage:'balance'}))).status,409);
 assert.deepEqual(await (await f.handler(request('checkout',{accessToken,stage:'deposit'}))).json(),{checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture'});
 f.setState('awaiting_balance');
 assert.equal((await f.handler(request('checkout',{accessToken,stage:'balance'}))).status,200);
 f.setState('paid_in_full');
 assert.equal((await f.handler(request('checkout',{accessToken,stage:'balance'}))).status,409);
});
test('HTTP boundary rejects method, origin, untrusted extra fields, oversized body and missing limiter',async()=>{
 const f=fixture(),h=f.handler;
 assert.equal((await stagedGuestHttp()(request('preview',{token}))).status,503);
 assert.throws(()=>stagedGuestHttp({...f.config,allowAttempt:null}));
 assert.equal((await h(new Request(origin+'/api/guest/preview'))).status,405);
 assert.equal((await h(request('preview',{token},{origin:'https://evil.test'}))).status,403);
 assert.equal((await h(request('preview',{token},{'content-type':'text/plain'}))).status,415);
 assert.equal((await h(request('preview',{token:'a'.repeat(5000)}))).status,413);
 assert.equal((await h(request('checkout',{accessToken,stage:'deposit',amount:1}))).status,409);
 assert.equal((await h(request('preview?token=bad',{token}))).status,404);
 assert.equal((await stagedGuestHttp({...f.config,allowAttempt:async()=>false})(request('preview',{token}))).status,429);
 assert.equal((await stagedGuestHttp({...f.config,allowAttempt:async()=>{throw Error('private')}})(request('preview',{token}))).status,503);
 assert.equal(f.calls.length,0);
});
test('HTTP checkout strips internals and rejects non-Stripe and live sessions',async()=>{
 const f=fixture();
 for(const result of [{checkoutUrl:'https://evil.test',sessionId:'cs_test_fixture'},{checkoutUrl:'https://checkout.stripe.com/c/pay/cs_live_fixture',sessionId:'cs_live_fixture'}]){
  const h=stagedGuestHttp({...f.config,guest:{...f.config.guest,checkout:async()=>result}});
  assert.equal((await h(request('checkout',{accessToken,stage:'deposit'}))).status,409);
 }
});
test('database preview and status requests use hashed grants and only return totals',async()=>{
 const calls=[];
 const db=stagedGuestPayment({enabled:true,query:async(sql,args)=>{
  calls.push(args);
  return {rows:[sql.includes('preview_guest_offer')?{revision:2,total_cents:'22000'}:{plan_id:planId,version:2,quote_total_cents:'22000',state:'paid_in_full'}]};
 }});
 assert.deepEqual(await db.preview({token}),{revision:2,...totals});
 assert.deepEqual(await db.status({accessToken}),{state:'paid_in_full',...totals});
 assert.deepEqual(calls,[[await hashGuestToken(token)],[await hashGuestToken(accessToken)]]);
});
