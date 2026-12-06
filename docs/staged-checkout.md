# Sandbox checkout orchestration

This helper is not a deployed endpoint. It is tested using a fake Stripe client and fake persistence adapters; no Stripe requests or money movements occur.

Before connecting it to the server, provide an isolated Stripe sandbox client using a restricted key stored in the backend secrets vault, never in Git or browser code. Reject non-sandbox credentials before constructing the client. Use a stable integration identifier, pinned return destination and immutable session parameters. The reservation adapter must atomically authorize access to the quote, verify its revision and state, and reuse the same idempotency key for retries. Do not retry uncertain requests beyond Stripe's idempotency retention window without reconciliation.

A quote that would produce a stage below $1 is rejected by this staging helper, matching the existing webhook parser's minimum. The customer returns to a pending status page, not a paid receipt. A signed webhook must verify and atomically persist the exact session ID, amount and currency before advancing payment state. Handle asynchronous success/failure, expired sessions, refunds and disputes before enabling checkout. Never automatically charge the remaining balance.

Remaining work: real sandbox credentials, persisted checkout reservation and acceptance adapter, webhook fulfillment and end-to-end verification. Keep the live application unchanged.
