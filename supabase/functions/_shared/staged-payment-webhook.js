// Unwired staging handler. The injected applyVerifiedEvent must perform the
// complete session lookup, validation, replay check and state change atomically.
// Never expose it directly to browsers or substitute a non-transactional adapter.
import {verifyStripeSignature} from '../../../src/stripe-webhook-signature.js';
import {parseCheckoutPaymentEvent} from '../../../src/stripe-checkout-event.js';
import {readLimitedBody} from '../../../src/limited-webhook-body.js';

const response=(status,body)=>new Response(JSON.stringify(body),{
  status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}
});

export async function handleStagedPaymentWebhook(request,{enabled=false,webhookSecret,applyVerifiedEvent,nowSeconds}={}){
  if(request.method!=='POST') return response(405,{error:'Method not allowed'});
  if(enabled!==true||typeof webhookSecret!=='string'||!webhookSecret.startsWith('whsec_')||
     typeof applyVerifiedEvent!=='function') return response(503,{error:'Sandbox processing is not configured'});
  const length=request.headers.get('content-length');
  if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>65536))
    return response(413,{error:'Payload too large'});
  let rawBody;
  try{
    const body=await readLimitedBody(request.body,65536);
    if(!body.ok) return response(body.reason==='too_large'?413:400,{error:'Invalid request body'});
    // Preserve any BOM in the signed payload rather than silently discarding it.
    rawBody=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(body.bytes);
    if(!await verifyStripeSignature({rawBody,signatureHeader:request.headers.get('stripe-signature')??'',webhookSecret,nowSeconds}))
      return response(400,{error:'Invalid webhook signature'});
  }catch{return response(400,{error:'Invalid request body'});}
  let event;
  try{event=JSON.parse(rawBody);}catch{return response(400,{error:'Invalid JSON'});}
  const parsed=parseCheckoutPaymentEvent(event);
  if(!parsed.ok) return response(400,{error:'Unsupported or invalid checkout event'});
  if(event.livemode!==false||event.data.object.livemode!==false||!parsed.sessionId.startsWith('cs_test_'))
    return response(400,{error:'Only sandbox payment events are permitted'});
  try{
    const {ok,...verified}=parsed;
    // No metadata, quote ID or stage from the event is trusted. The adapter
    // resolves the saved session and performs the transaction using these fields.
    const result=await applyVerifiedEvent(verified);
    if(result?.applied!==true) return response(503,{error:'Payment not recorded'});
    // A successful replay is also acknowledged, but only after the adapter
    // confirms the exact previously committed event matches.
    return response(200,{received:true});
  }catch{return response(503,{error:'Payment not recorded'});}
}
