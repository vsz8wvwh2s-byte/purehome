import {verifiedStripeCheckoutUrl} from '../src/checkout-url.js';

const TOKEN=/^[a-f0-9]{64}$/;
const STATES=new Set(['awaiting_deposit','deposit_paid','cleaning_completed','awaiting_balance','paid_in_full','cancelled']);
const validToken=value=>typeof value==='string'&&TOKEN.test(value);
function totals(value){
 if(!value||!Number.isSafeInteger(value.totalCents)||value.totalCents<334||value.totalCents>10000000||
 value.depositCents!==Math.round(value.totalCents*0.3)||value.balanceCents!==value.totalCents-value.depositCents)
   throw new Error('Payment details unavailable.');
 return {totalCents:value.totalCents,depositCents:value.depositCents,balanceCents:value.balanceCents};
}
// Transport is injectable for the offline demo. The staging transport below
// sends tokens only in JSON bodies and never stores them.
export function guestPaymentClient({send}){
 if(typeof send!=='function')throw new Error('Payment service unavailable.');
 let token=null,grant=null,preview=null,status=null,busy=false,acceptanceAttempted=false;
 const guard=async work=>{
  if(busy)throw new Error('A request is already in progress.');
  busy=true;try{return await work();}finally{busy=false;}
 };
 const refresh=async()=>{
  if(!grant)throw new Error('Accept a quote first.');
  // Fail closed on failed status refresh: no stale checkout actions.
  status=null;
  const result=await send('status',{accessToken:grant});
  if(!STATES.has(result?.state))throw new Error('Payment details unavailable.');
  status={state:result.state,...totals(result)};
  return {...status};
 };
 return {
  async open(linkToken){return guard(async()=>{
    if(grant||acceptanceAttempted||!validToken(linkToken))throw new Error('Quote link unavailable.');
    token=linkToken;preview=null;
    const result=await send('preview',{token});
    if(!Number.isSafeInteger(result?.revision)||result.revision<1||result.revision>1000)throw new Error('Quote unavailable.');
    preview={revision:result.revision,...totals(result)};
    return {...preview};
  });},
  async accept(){return guard(async()=>{
    if(!preview||!token||grant||acceptanceAttempted)throw new Error('Quote not available to accept.');
    // An ambiguous acceptance response must not cause a duplicate request.
    acceptanceAttempted=true;
    const result=await send('accept',{token,revision:preview.revision,totalCents:preview.totalCents});
    if(result?.accepted!==true||!validToken(result.accessToken))throw new Error('Acceptance could not be confirmed.');
    grant=result.accessToken;token=null;preview=null;
    return refresh();
  });},
  refresh:()=>guard(refresh),
  async checkout(){return guard(async()=>{
    if(!grant||!status)throw new Error('Refresh payment status first.');
    const stage=status.state==='awaiting_deposit'?'deposit':status.state==='awaiting_balance'?'balance':null;
    if(!stage)throw new Error('No payment is currently due.');
    const result=await send('checkout',{accessToken:grant,stage});
    const checkoutUrl=verifiedStripeCheckoutUrl(result?.checkoutUrl);
    if(!checkoutUrl||!/^\/c\/(pay|session)\/cs_test_[A-Za-z0-9]+(?:\/|$)/.test(new URL(checkoutUrl).pathname))throw new Error('Checkout unavailable.');
    return {checkoutUrl,stage};
  });},
  snapshot(){return {preview:preview?{...preview}:null,status:status?{...status}:null,accepted:!!grant,acceptanceAttempted};}
 };
}
export function sameOriginGuestTransport(fetcher=globalThis.fetch){
 return async(route,body)=>{
  if(!['preview','accept','status','checkout'].includes(route))throw new Error('Invalid payment action.');
  const response=await fetcher('/api/guest/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
    credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',mode:'same-origin'});
  if(!response.ok)throw new Error('Request unavailable. Check your link or contact PureHome.');
  return response.json();
 };
}
