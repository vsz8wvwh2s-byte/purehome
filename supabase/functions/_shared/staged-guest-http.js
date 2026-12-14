// Unwired staging request boundary. Configure only on an isolated HTTPS host.
// The trusted caller must inject a sandbox-only Stripe client, guest DB adapter,
// and real server-side rate limiter. No credentials or production endpoints here.
import {readLimitedBody} from '../../../src/limited-webhook-body.js';
import {verifiedStripeCheckoutUrl} from '../../../src/checkout-url.js';
const TOKEN=/^[a-f0-9]{64}$/;
const states=new Set(['awaiting_deposit','deposit_paid','cleaning_completed','awaiting_balance','paid_in_full','cancelled']);
const json=(status,value)=>new Response(JSON.stringify(value),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'no-store, private',
 'referrer-policy':'no-referrer','x-content-type-options':'nosniff'
}});
const unavailable=()=>json(409,{error:'Request unavailable. Check your link or contact PureHome.'});
const routes=new Set(['preview','accept','status','checkout']);
function fields(value,expected){
 return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===expected.length&&expected.every(k=>Object.hasOwn(value,k));
}
function amounts(value){
 return value&&Number.isSafeInteger(value.totalCents)&&value.totalCents>=334&&value.totalCents<=10000000&&
 value.depositCents===Math.round(value.totalCents*0.3)&&value.balanceCents===value.totalCents-value.depositCents;
}
export function stagedGuestHttp({enabled=false,origin,guest,allowAttempt,checkoutConfig}={}){
 if(enabled!==true)return async()=>json(503,{error:'Sandbox guest payments are disabled.'});
 const base=new URL(origin);
 if(base.protocol!=='https:'||base.origin!==origin||typeof allowAttempt!=='function'||!guest||
 !checkoutConfig||checkoutConfig.returnOrigin!==origin)throw new Error('Invalid staging HTTP configuration.');
 return async request=>{
   if(request.method!=='POST')return json(405,{error:'Method not allowed.'});
   const target=new URL(request.url),match=/^\/api\/guest\/(preview|accept|status|checkout)$/.exec(target.pathname);
   if(target.origin!==origin||target.search||!match||!routes.has(match[1]))return json(404,{error:'Not found.'});
   if(request.headers.get('origin')!==origin)return json(403,{error:'Request origin not allowed.'});
   const route=match[1];
   // Rate limiter must key on trusted ingress identity, never untrusted forwarded headers.
   // The limiter must not read or log the request body.
   try{if(await allowAttempt({request,route})!==true)return json(429,{error:'Too many requests.'});}
   catch{return json(503,{error:'Service unavailable.'});}
   if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return json(415,{error:'JSON required.'});
   let body;
   try{
    const limited=await readLimitedBody(request.body,4096);
    if(!limited.ok)return json(limited.reason==='too_large'?413:400,{error:'Invalid request body.'});
    body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(limited.bytes));
   }catch{return json(400,{error:'Invalid request body.'});}
   try{
    if(route==='preview'){
      if(!fields(body,['token'])||typeof body.token!=='string'||!TOKEN.test(body.token))return unavailable();
      const result=await guest.preview({token:body.token});
      if(!amounts(result)||!Number.isSafeInteger(result.revision)||result.revision<1||result.revision>1000)return unavailable();
      const {revision,totalCents,depositCents,balanceCents}=result;
      return json(200,{revision,totalCents,depositCents,balanceCents});
    }
    if(route==='accept'){
      if(!fields(body,['token','revision','totalCents'])||typeof body.token!=='string'||!TOKEN.test(body.token)||
      !Number.isSafeInteger(body.revision)||body.revision<1||body.revision>1000||
      !Number.isSafeInteger(body.totalCents)||body.totalCents<334||body.totalCents>10000000)return unavailable();
      const result=await guest.accept({token:body.token,revision:body.revision,totalCents:body.totalCents});
      if(result?.accepted!==true||typeof result.accessToken!=='string'||!TOKEN.test(result.accessToken))return unavailable();
      return json(200,{accepted:true,accessToken:result.accessToken});
    }
    if(route==='status'){
      if(!fields(body,['accessToken'])||typeof body.accessToken!=='string'||!TOKEN.test(body.accessToken))return unavailable();
      const result=await guest.status({accessToken:body.accessToken});
      if(!amounts(result)||!states.has(result.state))return unavailable();
      const {state,totalCents,depositCents,balanceCents}=result;
      return json(200,{state,totalCents,depositCents,balanceCents});
    }
    if(!fields(body,['accessToken','stage'])||typeof body.accessToken!=='string'||!TOKEN.test(body.accessToken)||
       !['deposit','balance'].includes(body.stage))return unavailable();
    const result=await guest.checkout({accessToken:body.accessToken,stage:body.stage},checkoutConfig);
    const checkoutUrl=verifiedStripeCheckoutUrl(result?.checkoutUrl);
    if(!checkoutUrl||!/^cs_test_[A-Za-z0-9]+$/.test(result?.sessionId))return unavailable();
    return json(200,{checkoutUrl});
   }catch{return unavailable();} // Never leak database, payment provider, or token details.
 };
}
