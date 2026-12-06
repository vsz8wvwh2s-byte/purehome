# Sandbox checkout orchestration

This helper is not a deployed endpoint. It is tested using a fake Stripe client and fake persistence adapters; no Stripe requests or money movements occur.

Before connecting it to the server, provide an isolated Stripe sandbox client using a restricted key stored in the backend secrets vault, never in Git or browser code. Reject non-sandbox credentials before constructing the client. Use a stable integration identifier, pinned return destination and immutable session parameters. The reservation adapter must atomically authorize access to the quote, verify its revision and state, and reuse the same idempotency key for retries. Do not retry uncertain requests beyond Stripe's idempotency retention window without reconciliation.

A quote that would produce a stage below $1 is rejected by this staging helper, matching the existing webhook parser's minimum. The customer returns to a pending status page, not a paid receipt. A signed webhook must verify and atomically persist the exact session ID, amount and currency before advancing payment state. Handle asynchronous success/failure, expired sessions, refunds and disputes before enabling checkout. Never automatically charge the remaining balance.

Remaining work: real sandbox credentials, persisted checkout reservation and acceptance adapter, webhook fulfillment and end-to-end verification. Keep the live application unchanged.

## Local integration verification

Run `node --test tests/staged-payment-integration.test.mjs` to exercise the full accepted-quote → deposit checkout → signed payment notification → owner completion → balance request → final checkout → paid-in-full flow. The fixture uses generated guest tokens, signed synthetic event bodies, fake Stripe sessions and an in-memory atomic adapter. It checks exact replay, premature balance attempts, wrong amounts, forged signatures, live events, unknown sessions, and persistence failure.

The unwired `_shared/staged-payment-webhook.js` handler rejects unsigned/oversized and live-mode events, forwards only validated session information to the atomic adapter, and returns success only after that adapter confirms a committed event or an exact replay. It is not installed in the preflight endpoint, which remains read-only and disabled. The actual database adapter must implement the proposed transactional SQL contract, with an explicit mapping from a committed RPC response to `{applied:true}`. The test fixture does not prove PostgreSQL transaction isolation, sandbox Stripe connectivity, real webhook delivery, or secure guest checkout authorization. These remain staging gates.

## Disposable database regression checks

The prototype-only GitHub Actions workflow `prototype-checks.yml` is configured to run the Node tests, build, and proposed SQL verification on a fresh PostgreSQL 16 service container. The database is local to the CI runner and receives synthetic fixtures only. The SQL verifies rounding, empty initial session IDs, payment transitions, replay handling, rejected inputs and privileges for mock Supabase roles. No production database URL, real Stripe credential, deployments, or external customer records are used. This is a PostgreSQL compatibility check, not proof of actual Supabase configuration or guest authorization.
