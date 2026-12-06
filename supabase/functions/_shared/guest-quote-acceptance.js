// Server-only staging helper. Store only the hash, never the bearer token.
// The database adapter must perform acceptance as a single atomic conditional update.
const TOKEN_PATTERN=/^[0-9a-f]{64}$/;
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
export async function hashGuestToken(token){
  if(typeof token!=='string'||!TOKEN_PATTERN.test(token)) throw new Error('Invalid quote link.');
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))));
}
export async function issueGuestQuoteLink({quoteId,revision,totalCents,now=Date.now(),ttlMs=86400000}){
  if(!UUID_PATTERN.test(quoteId)||!Number.isSafeInteger(revision)||revision<1||
    !Number.isSafeInteger(totalCents)||totalCents<100||totalCents>10000000||
    !Number.isSafeInteger(now)||!Number.isSafeInteger(ttlMs)||ttlMs<60000||ttlMs>7*86400000||
    !Number.isSafeInteger(now+ttlMs)) throw new Error('Invalid quote link configuration.');
  const token=hex(crypto.getRandomValues(new Uint8Array(32)));
  return {token,record:{quoteId,revision,totalCents,tokenHash:await hashGuestToken(token),expiresAt:now+ttlMs}};
}
// Do not return customer data or distinguish invalid, expired, consumed or revised links.
export async function acceptGuestQuote({token,revision,totalCents,now=Date.now()},atomicAccept){
  if(!Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(totalCents)||
    totalCents<100||totalCents>10000000||!Number.isSafeInteger(now)) throw new Error('Invalid quote link.');
  const tokenHash=await hashGuestToken(token);
  const result=await atomicAccept({tokenHash,revision,totalCents,now,expectedStatus:'quoted'});
  if(!result||result.accepted!==true) throw new Error('Invalid or expired quote link.');
  return {accepted:true,next:'awaiting_deposit'};
}
