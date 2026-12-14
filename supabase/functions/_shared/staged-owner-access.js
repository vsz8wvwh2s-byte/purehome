// Server-only, unwired staging auth bridge. Construct a dedicated Supabase
// client for the isolated auth project, never the live project, with no
// persisted session or auto refresh. The DB connection must be staging-only.
import {stagedOwnerHttp} from './staged-owner-http.js';
import {issueGuestQuoteLink} from './guest-quote-acceptance.js';
import {splitCleaningPayment} from '../../../src/payment-split.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const states=new Set(['quoted','expired','awaiting_deposit','deposit_paid','cleaning_completed','awaiting_balance','paid_in_full','cancelled']);
const single=result=>result?.rows?.length===1?result.rows[0]:null;
const unavailable=()=>Error('Owner quote unavailable.');

export function stagedOwnerAuthenticator({auth,issuer}={}){
 const url=new URL(issuer);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/auth/v1'||
  typeof auth?.getClaims!=='function'||typeof auth?.getUser!=='function')throw Error('Invalid staging owner authentication configuration.');
 return async request=>{
  const header=request.headers.get('authorization');
  if(!header||header.length>8192)return null;
  const token=TOKEN.exec(header)?.[1];
  if(!token)return null;
  // getClaims verifies signature/expiry using the configured project, not a
  // locally decoded or user-provided claim. getUser verifies live identity.
  const claimsResult=await auth.getClaims(token);
  const c=claimsResult?.data?.claims;
  if(claimsResult?.error||!c||c.iss!==issuer||c.role!=='authenticated'||c.aal!=='aal2'||
   c.is_anonymous===true||typeof c.sub!=='string'||!UUID.test(c.sub)||
   typeof c.session_id!=='string'||!UUID.test(c.session_id)||
   !Number.isSafeInteger(c.exp)||c.exp<=Math.floor(Date.now()/1000))return null;
  const result=await auth.getUser(token),user=result?.data?.user;
  if(result?.error||!user||user.id!==c.sub||user.is_anonymous===true)return null;
  // No authorization from user_metadata, email, or request JSON.
  return Object.freeze({id:c.sub,sessionId:c.session_id});
 };
}

export function authenticatedStagedOwnerPayment({query}={}){
 if(typeof query!=='function')throw Error('Staging database is not configured.');
 function args(owner,quoteId){
  if(typeof owner?.id!=='string'||!UUID.test(owner.id)||typeof owner?.sessionId!=='string'||!UUID.test(owner.sessionId)||
   typeof quoteId!=='string'||!UUID.test(quoteId))throw unavailable();
  return [owner.id,owner.sessionId,quoteId];
 }
 function summary(result,quoteId){
  const row=single(result);
  const total=Number(row?.total_cents);
  if(!row||row.quote_id!==quoteId||!states.has(row.state)||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>1000||
   !Number.isSafeInteger(total)||total<334||total>10000000)throw unavailable();
  return {quoteId,revision:row.revision,state:row.state,...splitCleaningPayment(total)};
 }
 return {
  async summary(owner,quoteId){
   return summary(await query('select * from purehome_private.authorized_owner_summary($1,$2,$3)',args(owner,quoteId)),quoteId);
  },
  async issue(owner,{quoteId,revision,totalCents}){
   const parameters=args(owner,quoteId);
   if(!Number.isSafeInteger(revision)||revision<1||revision>1000||!Number.isSafeInteger(totalCents)||totalCents<334||totalCents>10000000)throw unavailable();
   const {token,record}=await issueGuestQuoteLink({quoteId,revision,totalCents});
   const row=single(await query('select purehome_private.authorized_owner_issue($1,$2,$3,$4,$5,$6) as saved',
    [...parameters,revision,totalCents,record.tokenHash]));
   if(row?.saved!==true)throw unavailable();
   return {token};
  },
  async transition(owner,{quoteId,action}){
   if(!['complete','request_balance'].includes(action))throw unavailable();
   return summary(await query('select * from purehome_private.authorized_owner_transition($1,$2,$3,$4)',
    [...args(owner,quoteId),action]),quoteId);
  }
 };
}

export function createAuthenticatedStagedOwnerHandler({enabled=false,origin,auth,issuer,query,allowAttempt}={}){
 if(enabled!==true)return stagedOwnerHttp();
 return stagedOwnerHttp({enabled:true,origin,allowAttempt,
  authenticateOwner:stagedOwnerAuthenticator({auth,issuer}),
  ownerPayment:authenticatedStagedOwnerPayment({query})});
}
