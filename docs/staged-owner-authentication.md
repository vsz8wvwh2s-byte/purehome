# Staging owner authentication and quote authorization

**Not deployed.** This is an isolated backend boundary for the existing owner quote and payment workflow, not a replacement for the live owner dashboard. No hosted database, real user, payment account, email, or credential is modified.

## Request path

The staging-only HTTPS application may wire `createAuthenticatedStagedOwnerHandler` from `supabase/functions/_shared/staged-owner-access.js` to the existing three owner routes. The handler is disabled unless explicitly enabled.

1. Require the same configured HTTPS origin, the correct route and POST JSON; apply independent rate limiting before Auth verification.
2. Verify the Bearer access token using the isolated project's Supabase Auth client (`getClaims(token)` and `getUser(token)`). Require matching issuer, user ID, unexpired claims, authenticated role, a session identifier, and MFA assurance level 2. Never trust a role from editable metadata.
3. Parameterize the verified owner ID, session ID, quote ID and action to the dedicated owner database role. The corresponding private SQL function checks that the owner is active, the quote is explicitly assigned, and the Auth session is present and not past its explicit expiry. It locks these rows while completing the operation.
4. Return only quote/payment summary or a newly generated acceptance token. Store only its hash in the database. Owner completion and balance request cannot mark a payment paid; only the independently verified payment event can.

## Isolation and provisioning

- Create a **separate** staging project/branch with synthetic records, a distinct Auth issuer, and no live Stripe credentials. Do not apply the SQL to the current live project.
- Apply the earlier payment/guest/owner proposals there after checking the current staging schema and grants. Verify `auth.sessions` columns and permissions against that staging project's Auth version. Apply `staged-owner-access-proposed.sql` after `owner-payment-workflow-proposed.sql`; the mock Auth schema is **only for disposable PostgreSQL CI**, never a Supabase installation.
- Provision an owner Auth user and enroll MFA. Set short access-token lifetimes; verify sign-out immediately prevents these operations. Configure an isolated Auth client with the project's publishable key, no persisted sessions, no auto-refresh, no fallback to production.
- A trusted administrator inserts the verified owner UUID into the private active-owner table and assigns a synthetic quote UUID to that owner in the private quote grants table. The HTTP handler cannot grant or transfer access. Real quote intake/registry provisioning is a separate future integration.
- Use a dedicated NOLOGIN group role (`purehome_staged_owner_api`) exposing only the three protected operations. A staging-only runtime login must assume this role without other application privileges. Keep the connection behind the trusted server, in a secret store, with parameterized queries and autocommit. Do not use a service-role database connection for this owner boundary. The distinct guest and webhook services retain their separately scoped contracts.
- No browser access to private schema or provisioning tables. Do not log raw credentials, access tokens, guest tokens, or customer data. Serve HTTPS; implement throttling plus secret rotation and monitoring.
- Run Supabase security advisors and verify these grants in the real isolated environment before enabling the routes. Supabase access-token lifetime/session policies must be checked separately: the database check enforces presence and explicit expiry, not all possible Auth inactivity/timebox settings.

The owner UI still needs staging-only login/MFA screens, quote-list connection, and an isolated HTTPS host. The Auth client in automated tests is a synthetic verifier; the session table is mocked in disposable PostgreSQL. These tests do not prove real Supabase authentication, deployment, or Stripe sandbox connectivity.

Official docs: [verified claims](https://supabase.com/docs/reference/javascript/auth-getclaims), [verified user](https://supabase.com/docs/reference/javascript/auth-getuser), [session lifecycle](https://supabase.com/docs/guides/auth/sessions), [MFA](https://supabase.com/docs/guides/auth/auth-mfa).
