import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuthenticatedStagedOwnerHandler,stagedOwnerAuthenticator} from '../supabase/functions/_shared/staged-owner-access.js';
import {hashGuestToken} from '../supabase/functions/_shared/guest-quote-acceptance.js';

const origin='https://staging.example.test',issuer='https://staging-auth.example.test/auth/v1';
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222';
const quoteId='33333333-3333-4333-8333-333333333333',unassigned='44444444-4444-4444-8444-444444444444';
const jwt='fixture.verified.token';
const claims={sub:owner,session_id:session,role:'authenticated',aal:'aal2',iss:issuer,exp:Math.floor(Date.now()/1000)+600};
const user={id:owner,is_anonymous:false,user_metadata:{role:'owner'}};
const request=(route,body,token=jwt)=>new Request(origin+'/api/owner/'+route,{method:'POST',headers:{
 origin,'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})
},body:JSON.stringify(body)});

function setup({claimOverrides={},userOverrides={},claimsError=false,userError=false,queryError=false,revoked=false}={}){
 const calls=[];const authCalls=[];
 const auth={
  getClaims:async token=>{authCalls.push(['claims',token]);return {data:{claims:{...claims,...claimOverrides}},error:claimsError?new Error('forged'):null}},
  getUser:async token=>{authCalls.push(['user',token]);return {data:{user:{...user,...userOverrides}},error:userError?new Error('unverified'):null}}
 };
 const query=async(sql,args)=>{
  calls.push({sql,args});
  if(queryError||revoked||args[0]!==owner||args[1]!==session||args[2]!==quoteId)throw Error('private access denial');
  if(sql.includes('authorized_owner_issue'))return {rows:[{saved:true}]};
  return {rows:[{quote_id:quoteId,revision:1,total_cents:'25000',state:sql.includes('transition')?'cleaning_completed':'deposit_paid'}]};
 };
 return {handler:createAuthenticatedStagedOwnerHandler({enabled:true,origin,issuer,auth,query,allowAttempt:async()=>true}),calls,authCalls};
}

test('owner calls require verified bearer token, matching user and MFA before SQL',async()=>{
 for(const opts of [
  {claimOverrides:{aal:'aal1'}},{claimOverrides:{iss:'https://other.test/auth/v1'}},
  {claimOverrides:{role:'anon'}},{claimOverrides:{session_id:null}},
  {claimOverrides:{exp:1}},{claimOverrides:{is_anonymous:true}},
  {userOverrides:{id:unassigned}},{userOverrides:{is_anonymous:true}},
  {claimsError:true},{userError:true}
 ]){
  const {handler,calls}=setup(opts);
  assert.equal((await handler(request('summary',{quoteId}))).status,401,JSON.stringify(opts));
  assert.equal(calls.length,0);
 }
 const {handler,calls,authCalls}=setup();
 for(const token of [null,'not-a-jwt','a.b.c,other.token.value']){
  assert.equal((await handler(request('summary',{quoteId},token))).status,401);
 }
 assert.equal(authCalls.length,0);assert.equal(calls.length,0);
 assert.equal((await createAuthenticatedStagedOwnerHandler()(request('summary',{quoteId}))).status,503);
 assert.throws(()=>stagedOwnerAuthenticator({issuer:'http://local.test/auth/v1',auth:{getClaims(){},getUser(){}}}));
});

test('verified owner identity and session form part of every atomic private database call',async()=>{
 const {handler,calls,authCalls}=setup();
 const response=await handler(request('summary',{quoteId}));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{quoteId,revision:1,state:'deposit_paid',totalCents:25000,depositCents:7500,balanceCents:17500});
 assert.deepEqual(authCalls,[['claims',jwt],['user',jwt]]);
 assert.deepEqual(calls[0],{sql:'select * from purehome_private.authorized_owner_summary($1,$2,$3)',args:[owner,session,quoteId]});

 const issue=await handler(request('issue',{quoteId,revision:2,totalCents:25000}));
 assert.equal(issue.status,200);const {token}=await issue.json();
 assert.match(token,/^[a-f0-9]{64}$/);
 assert.deepEqual(calls[1].args,[owner,session,quoteId,2,25000,await hashGuestToken(token)]);
 assert.ok(!JSON.stringify(calls).includes(token));
 assert.ok(!JSON.stringify(calls).includes(jwt));
 const completion=await handler(request('transition',{quoteId,action:'complete'}));
 assert.equal(completion.status,200);assert.equal((await completion.json()).state,'cleaning_completed');
 assert.deepEqual(calls[2].args,[owner,session,quoteId,'complete']);
});

test('metadata or injected owner ids do not give access; database denial is redacted',async()=>{
 const {handler,calls}=setup();
 for(const body of [{quoteId,ownerId:owner},{quoteId,ownerAuthorized:true}]){
  assert.equal((await handler(request('summary',body))).status,409);
 }
 assert.equal((await handler(request('transition',{quoteId,action:'mark_paid'}))).status,409);
 assert.equal(calls.length,0);
 const denied=await handler(request('summary',{quoteId:unassigned}));
 assert.equal(denied.status,409);assert.doesNotMatch(await denied.text(),/private access denial/);
 const {handler:revoked}=setup({revoked:true});
 assert.equal((await revoked(request('issue',{quoteId,revision:1,totalCents:25000}))).status,409);
});
