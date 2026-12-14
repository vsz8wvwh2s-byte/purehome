// NOT DEPLOYED. A trusted HTTPS server must inject independent authentication,
// per-quote authorization (in the adapter), and server-side rate limiting.
// Never authenticate using an owner flag, role, or ID from request JSON.
import {readLimitedBody} from '../../../src/limited-webhook-body.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN=/^[a-f0-9]{64}$/;
const states=new Set(['quoted','expired','awaiting_deposit','deposit_paid','cleaning_completed','awaiting_balance','paid_in_full','cancelled']);
const json=(status,value)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store, private','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}});
const unavailable=()=>json(409,{error:'Owner quote action unavailable.'});
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
function safeSummary(result,quoteId){
 if(result?.quoteId!==quoteId||!states.has(result.state)||!Number.isSafeInteger(result.revision)||result.revision<1||result.revision>1000||
 !Number.isSafeInteger(result.totalCents)||result.totalCents<334||result.totalCents>10000000||
 result.depositCents!==Math.round(result.totalCents*0.3)||result.balanceCents!==result.totalCents-result.depositCents)return null;
 const {revision,state,totalCents,depositCents,balanceCents}=result;
 return {quoteId,revision,state,totalCents,depositCents,balanceCents};
}
export function stagedOwnerHttp({enabled=false,origin,ownerPayment,authenticateOwner,allowAttempt}={}){
 if(enabled!==true)return async()=>json(503,{error:'Owner payment service disabled.'});
 const base=new URL(origin);
 if(base.protocol!=='https:'||base.origin!==origin||!ownerPayment||typeof authenticateOwner!=='function'||typeof allowAttempt!=='function')throw Error('Invalid owner configuration.');
 return async request=>{
  if(request.method!=='POST')return json(405,{error:'Method not allowed.'});
  const target=new URL(request.url),match=/^\/api\/owner\/(summary|issue|transition)$/.exec(target.pathname);
  if(target.origin!==origin||target.search||!match)return json(404,{error:'Not found.'});
  if(request.headers.get('origin')!==origin)return json(403,{error:'Origin not allowed.'});
  let owner;
  try{
   if(await allowAttempt({request,route:match[1]})!==true)return json(429,{error:'Too many requests.'});
   owner=await authenticateOwner(request);
   if(!owner)return json(401,{error:'Owner authentication required.'});
  }catch{return json(503,{error:'Owner service unavailable.'});}
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return json(415,{error:'JSON required.'});
  let body;
  try{
   const limited=await readLimitedBody(request.body,4096);
   if(!limited.ok)return json(limited.reason==='too_large'?413:400,{error:'Invalid request body.'});
   body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(limited.bytes));
  }catch{return json(400,{error:'Invalid request body.'});}
  try{
   if(typeof body?.quoteId!=='string'||!UUID.test(body.quoteId))return unavailable();
   const route=match[1];
   if(route==='issue'){
    if(!exact(body,['quoteId','revision','totalCents'])||!Number.isSafeInteger(body.revision)||body.revision<1||body.revision>1000||
     !Number.isSafeInteger(body.totalCents)||body.totalCents<334||body.totalCents>10000000)return unavailable();
    const result=await ownerPayment.issue(owner,body);
    if(typeof result?.token!=='string'||!TOKEN.test(result.token))return unavailable();
    return json(200,{token:result.token});
   }
   if(route==='transition'){
    if(!exact(body,['quoteId','action'])||!['complete','request_balance'].includes(body.action))return unavailable();
    const result=safeSummary(await ownerPayment.transition(owner,body),body.quoteId);
    return result?json(200,result):unavailable();
   }
   if(!exact(body,['quoteId']))return unavailable();
   const result=safeSummary(await ownerPayment.summary(owner,body.quoteId),body.quoteId);
   return result?json(200,result):unavailable();
  }catch{return unavailable();}
 };
}
