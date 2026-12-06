import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
test('new payment plan permits empty checkout IDs but disallows identical populated IDs',()=>{
 const schema=read('docs/sql/quote-payments-proposed.sql');
 assert.match(schema,/check \(deposit_checkout_session_id is null or balance_checkout_session_id is null\s+or deposit_checkout_session_id <> balance_checkout_session_id\)/);
 assert.doesNotMatch(schema,/check \(deposit_checkout_session_id is distinct from balance_checkout_session_id\)/);
});
test('SQL entrypoints reject null event and balance-session inputs',()=>{
 const event=read('docs/sql/apply-verified-checkout-proposed.sql');
 const balance=read('docs/sql/mark-balance-requested-proposed.sql');
 assert.match(event,/p_event_id is null or p_event_type is null or p_session_id is null/);
 assert.match(balance,/p_checkout_session_id is null/);
 assert.match(event,/p_amount_cents not between 100 and 10000000/);
});
test('disposable postgres workflow is confined to prototype branch, has no deployment, and checks privileges',()=>{
 const ci=read('.github/workflows/prototype-checks.yml');
 assert.match(ci,/branches: \[prototype\/guest-quote-flow\]/);
 assert.match(ci,/image: postgres:16/);
 assert.match(ci,/-h 127\.0\.0\.1/);
 assert.match(ci,/verify-payment-privileges-disposable/);
 assert.doesNotMatch(ci,/deploy-pages|pages: write|secrets\./);
 const schema=read('docs/sql/quote-payments-proposed.sql');
 assert.match(schema,/grant usage on schema purehome_private to service_role/);
 const checks=read('docs/sql/verify-payment-privileges-disposable.sql');
 assert.match(checks,/has_function_privilege\(role_name/);
 assert.match(checks,/has_schema_privilege\('service_role'/);
});
