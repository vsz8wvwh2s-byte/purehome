// Server-only adapter for a trusted direct PostgreSQL connection. A private
// schema is intentionally not exposed to the browser or public REST API.
// query must be parameterized, autocommit (resolve only after commit), and
// connected exclusively to the isolated staging database. Authorization is
// the caller's responsibility before constructing the checkout request.
export function stagedPaymentDb({query,enabled=false}){
 if(enabled!==true||typeof query!=='function')throw new Error('Staging database is not configured.');
 return {
   reserve:async({planId,stage,version,idempotencyKey,amountCents})=>{
     const result=await query('select * from purehome_private.reserve_staged_checkout($1,$2,$3,$4,$5)',[planId,stage,version,idempotencyKey,amountCents]);
     if(result?.rows?.length!==1)return {ok:false};
     const row=result.rows[0];
     if(row.idempotency_key!==idempotencyKey||!(row.session_id===null||typeof row.session_id==='string'))return {ok:false};
     return {ok:true,idempotencyKey:row.idempotency_key,sessionId:row.session_id};
   },
   persist:async({planId,stage,version,idempotencyKey,sessionId})=>{
     const result=await query('select purehome_private.persist_staged_checkout($1,$2,$3,$4,$5) as saved',[planId,stage,version,idempotencyKey,sessionId]);
     return {ok:result?.rows?.length===1&&result.rows[0].saved===true};
   },
   applyVerifiedEvent:async({eventId,eventType,sessionId,amountCents,currency})=>{
     const result=await query('select * from purehome_private.apply_verified_checkout_event($1,$2,$3,$4,$5)',[eventId,eventType,sessionId,amountCents,currency]);
     const row=result?.rows?.length===1?result.rows[0]:null;
     return {applied:!!row&&typeof row.payment_plan_id==='string'&&typeof row.payment_state==='string'&&typeof row.duplicate_event==='boolean'};
   }
 };
}
