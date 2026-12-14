# Guest quote acceptance staging contract

The prototype now has a server-only helper for high-entropy, expiring quote links. Issue links only from an authenticated owner action after saving the quote. Store SHA-256 hashes, not raw tokens. Each link is tied to a specific quote ID, revision and amount; changing a quote invalidates prior links.

The staging database adapter must implement a single atomic conditional transaction: find the token hash, verify expiry and unused status, lock the quote row, verify quoted status, current revision and total, consume token, mark quote accepted, and establish the immutable deposit/balance plan. Return success only after commit. The helper intentionally does not implement that adapter or enable any payment.

Customer-facing link delivery must avoid leaking the bearer token through logs, referrers or third-party analytics. Prefer URL fragment redemption, then remove it from the URL, POST over HTTPS, and require explicit acceptance after displaying the quoted price and service scope. Rate-limit invalid attempts and use generic error responses. Do not treat link viewing as acceptance.

Staging tests must exercise expired and revised quotes, tampered amounts, duplicate/concurrent requests, database rollback, unauthorized issuance, and guest access to other quotes. No production database writes or live payment processing until verified.

## Isolated persistence implementation

The proposed `guest-quote-access-proposed.sql` migration stores the current owner-issued offer and consumes the acceptance hash atomically with creating its immutable payment plan. It rejects changed amounts, stale revisions, expired and consumed links. It returns a separate 30-day checkout grant (hash only at rest); the grant cannot access another payment plan and is rechecked inside the reservation transaction. The issuance link expires after 24 hours. The unwired `staged-guest-payment.js` adapter composes guest acceptance with checkout reservation and derives the amount from the database. It is not an HTTP endpoint: owner identity, guest token transport, rate limits, delivery, secure recovery or reissue of checkout grants, and isolated Stripe credentials are still required before enabling it. The staging offer is not yet integrated with the live quote-request schema.
