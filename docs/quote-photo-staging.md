# Private guest photos: staging plan

The shared server upload helper now validates bytes independently of browser checks, caps files at 5 MB each, 15 MB total and five files, uses server-generated request-scoped keys, refuses overwrites and attempts cleanup of partially uploaded batches. Signature validation is a preliminary format check, not full decoding or malware scanning.

This code is not wired into the live endpoint. The current database schema inspection timed out. Do not deploy or enable guest photo submission until a disposable staging database confirms the quote ID type, access policies, and storage configuration.

## Staging acceptance criteria

- Create a new private bucket with a 5 MB per-object limit and permitted image types. No public or anonymous read, write or listing policies. Service-side operations only until an owner authorization policy has been verified.
- Guest submission must pass existing origin checks and Turnstile, plus server-side rate limiting and bounded body reading before parsing files. Verify and decode actual images; strip sensitive metadata where appropriate.
- Generate the quote ID server-side. Upload objects under that ID, persist the path manifest with the quote in a database transaction, and compensate on failure. Reconcile uncertain upload outcomes and failed cleanup with an orphan-removal process.
- Authenticated owner retrieval must check the existing owner role before creating short-lived signed URLs for the exact request's stored paths. Do not provide guest access to other requests or let clients supply arbitrary storage keys.
- Test one valid multi-photo request, invalid types and oversized files, interrupted uploads, database failures, anonymous read denial, owner access, and cross-request access denial. Use sample images only.
- Keep real payment and submission feature flags off until staging end-to-end verification passes.

Reference: https://supabase.com/docs/guides/storage/security/access-control
