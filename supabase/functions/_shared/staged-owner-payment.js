// Server-only staging owner adapter. Authorization is injected and must look
// up the independently authenticated owner and trusted quote-request registry.
import {stagedGuestPayment} from './staged-guest-payment.js';
import {splitCleaningPayment} from '../../../src/payment-split.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const states=new Set(['quoted','expired','awaiting_deposit','deposit_paid','cleaning_completed','awaiting_balance','paid_in_full','cancelled']);
const single=result=>result?.rows?.length===1?result.rows[0]:null;
export function stagedOwnerPayment({enabled=false,query,canManageQuote}={}){
 if(enabled!==true||typeof query!=='function'||typeof canManageQuote!=='function')throw Error('Owner payment service disabled.');
 const guest=stagedGuestPayment({query,enabled:true});
 async function authorize(owner,quoteId){
  if(typeof quoteId!=='string'||!UUID.test(quoteId)||!owner||await canManageQuote(owner,quoteId)!==true)throw Error('Owner quote unavailable.');
 }
 async function summary(owner,quoteId){
  await authorize(owner,quoteId);
  const row=single(await query('select * from purehome_private.owner_offer_summary($1)',[quoteId]));
  if(!row||row.quote_id!==quoteId||!states.has(row.state)||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>1000)throw Error('Owner quote unavailable.');
  return {quoteId,revision:row.revision,state:row.state,...splitCleaningPayment(Number(row.total_cents))};
 }
 return {
  summary,
  async issue(owner,{quoteId,revision,totalCents}){
   await authorize(owner,quoteId);
   if(!Number.isSafeInteger(revision)||revision<1||revision>1000||!Number.isSafeInteger(totalCents)||totalCents<334||totalCents>10000000)throw Error('Invalid offer.');
   return guest.issue({quoteId,revision,totalCents,ownerAuthorized:true});
  },
  async transition(owner,{quoteId,action}){
   await authorize(owner,quoteId);
   if(!['complete','request_balance'].includes(action))throw Error('Invalid action.');
   const row=single(await query('select purehome_private.owner_transition_offer($1,$2) as changed',[quoteId,action]));
   if(row?.changed!==true)throw Error('Owner transition unavailable.');
   return summary(owner,quoteId);
  }
 };
}
