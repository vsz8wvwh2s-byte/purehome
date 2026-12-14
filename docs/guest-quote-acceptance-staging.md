# Guest quote acceptance staging contract

The prototype now has a server-only helper for high-entropy, expiring quote links. Issue links only from an authenticated owner action after saving the quote. Store SHA-256 hashes, not raw tokens. Each link is tied to a specific quote ID, revision and amount; changing a quote invalidates prior links.

The staging database adapter must implement a single atomic conditional transaction: find the token hash, verify expiry and unused status, lock the quote row, verify quoted status, current revision and total, consume token, mark quote accepted, and establish the immutable deposit/balance plan. Return success only after commit. The helper intentionally does not implement that adapter or enable any payment.

Customer-facing link delivery must avoid leaking the bearer token through logs, referrers or third-party analytics. Prefer URL fragment redemption, then remove it from the URL, POST over HTTPS, and require explicit acceptance after displaying the quoted price and service scope. Rate-limit invalid attempts and use generic error responses. Do not treat link viewing as acceptance.

Staging tests must exercise expired and revised quotes, tampered amounts, duplicate/concurrent requests, database rollback, unauthorized issuance, and guest access to other quotes. No production database writes or live payment processing until verified.

## Isolated persistence implementation

The proposed `guest-quote-access-proposed.sql` migration stores the current owner-issued offer and consumes the acceptance hash atomically with creating its immutable payment plan. It rejects changed amounts, stale revisions, expired and consumed links. It returns a separate 30-day checkout grant (hash only at rest); the grant cannot access another payment plan and is rechecked inside the reservation transaction. The issuance link expires after 24 hours. The unwired `staged-guest-payment.js` adapter composes guest acceptance with checkout reservation and derives the amount from the database. It is not an HTTP endpoint: owner identity, guest token transport, rate limits, delivery, secure recovery or reissue of checkout grants, and isolated Stripe credentials are still required before enabling it. The staging offer is not yet integrated with the live quote-request schema.

## Guest HTTP boundary (not deployed)

The isolated `staged-guest-http.js` handler has four same-origin HTTPS POST routes: `/api/guest/preview`, `accept`, `status`, and `checkout`. It requires an injected server-side request limiter, bounds JSON to 4 KiB, rejects extra fields, returns generic errors, and disables response caching. Preview does not consume the offer; acceptance requires the displayed revision and total. Status is read from the private database (not a checkout redirect), and checkout accepts only the grant and requested stage, never a client price or plan ID. Only a verified Stripe test Checkout URL is returned. Owner issuance is not a public route. Tests use synthetic tokens and fake adapters. The handler is not bound to a network listener or deployed; a real staging host, authenticated owner issuance and recovery, trusted rate limiter, service-scope display, secure guest token transport, and isolated Stripe client still need integration before enabling. No production configuration changed.

## Owner workflow (not deployed)

The proposed `owner-payment-workflow-proposed.sql` migration provides a private quote summary and only two owner state transitions (complete cleaning and request the balance). It resolves the plan from the authorized quote ID, never from an owner-supplied checkout ID. The owner adapter requires a trusted per-quote authorization callback; the HTTPS boundary requires independent owner authentication and rate limiting. The issue action rotates the existing offer link before acceptance and returns the bearer token only to the authorized caller for secure delivery. The HTTP interface rejects caller-supplied authorization flags, arbitrary payment-state overrides, and non-origin requests. No live notifications, auth provider, actual quote-request table mapping, hosted database, or Stripe credentials are configured.
