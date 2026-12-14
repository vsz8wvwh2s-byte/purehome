// Unwired server-only staging adapter. query must use a staging-only direct
// DB connection with autocommit and separate SQL parameters. Owner issuance
// requires independently authenticated owner authorization before invocation.
// Never log tokens or expose these SQL functions directly to browsers.
import {issueGuestQuoteLink,acceptGuestQuote,hashGuestToken} from './guest-quote-acceptance.js';
import {createStagedCheckout} from './staged-checkout.js';
import {stagedPaymentDb} from './staged-payment-db.js';
const randomToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
const single=result=>result?.rows?.length===1?result.rows[0]:null;
export function stagedGuestPayment({query,enabled=false}){
 if(enabled!==true||typeof query!=='function')throw new Error('Staging guest payments are disabled.');
 const paymentDb=stagedPaymentDb({query,enabled:true});
 return {
   async issue({quoteId,revision,totalCents,ownerAuthorized}){
     if(ownerAuthorized!==true)throw new Error('Owner authorization required.');
     const {token,record}=await issueGuestQuoteLink({quoteId,revision,totalCents});
     const row=single(await query('select purehome_private.issue_guest_offer($1,$2,$3,$4) as saved',[quoteId,revision,totalCents,record.tokenHash]));
     if(row?.saved!==true)throw new Error('Quote link could not be issued.');
     return {token};
   },
   async accept({token,revision,totalCents}){
     const accessToken=randomToken(),accessHash=await hashGuestToken(accessToken);
     const result=await acceptGuestQuote({token,revision,totalCents},async ({tokenHash})=>{
       const row=single(await query('select purehome_private.accept_guest_offer($1,$2,$3,$4) as accepted',[tokenHash,revision,totalCents,accessHash]));
       return {accepted:row?.accepted===true};
     });
     return {...result,accessToken};
   },
   async checkout({accessToken,stage},{stripe,returnOrigin,returnPath,integrationIdentifier}){
     const accessHash=await hashGuestToken(accessToken);
     const row=single(await query('select * from purehome_private.guest_payment_plan($1)',[accessHash]));
     if(!row)throw new Error('Guest access unavailable.');
     const quoteTotalCents=Number(row.quote_total_cents);
     if(!Number.isSafeInteger(quoteTotalCents)||quoteTotalCents<334||quoteTotalCents>10000000)throw new Error('Guest access unavailable.');
     const plan={id:row.plan_id,version:row.version,quoteTotalCents,state:row.state};
     const reserve=async r=>{
       const reserved=single(await query('select * from purehome_private.reserve_guest_checkout($1,$2,$3,$4,$5,$6)',[accessHash,r.planId,r.stage,r.version,r.idempotencyKey,r.amountCents]));
       if(reserved?.idempotency_key!==r.idempotencyKey||!(reserved.session_id===null||typeof reserved.session_id==='string'))return {ok:false};
       return {ok:true,idempotencyKey:reserved.idempotency_key,sessionId:reserved.session_id};
     };
     return createStagedCheckout({plan,stage,returnOrigin,returnPath,integrationIdentifier,enabled:true},{stripe,reserve,persist:paymentDb.persist});
   }
 };
}
