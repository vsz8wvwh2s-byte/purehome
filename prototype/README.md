# PureHome local workflow prototype

Run from repository root with Python 3 (no Node dependencies needed):
```sh
python3 -m http.server 8000 --bind 127.0.0.1
```
Open http://localhost:8000/prototype/ in a browser. Use fictional customer details and sample images only.

1. Select Standard or Deep Cleaning, complete guest intake, select sample photos, consent and submit.
2. Switch to Owner demo to review the details and set a personalized quote.
3. Switch to Customer view, accept the quote and simulate the 30% deposit.
4. Switch to Owner demo, confirm a date, mark the cleaning complete and request the remaining balance.
5. Switch to Customer view and simulate final payment. Verify the paid-in-full state.
6. Reset demo to remove all in-memory data.

This independent browser demo reuses existing validation, photo inspection, quote splitting and booking-readiness helpers. It is intentionally not a production route or a live payment integration. Nothing reaches the database, photo storage, email, or Stripe. The owner switch is not authentication. No persistent data is saved.

The production launch still requires a securely deployed guest endpoint and anti-bot configuration, private server-side image storage, authenticated owner controls, secure customer quote acceptance and server-verified sandbox payments. Keep live payment and guest submission gates closed until those checks pass.

## Guest quote and payment screen

Open `http://localhost:8000/prototype/guest-payment.html` from the same local server for a separate offline demonstration. Review the fictional $220 quote, accept, open a simulated checkout, simulate payment, complete cleaning, request the balance, and simulate final payment. This screen exercises the actual staging HTTP request boundary with an in-memory transport; it **never navigates to Stripe** in demo mode. Refresh resets the fictional state. No real customer information is required.

The same screen has a staging-only path (`?mode=staging#quote=<token>`) prepared for an isolated HTTPS host with the four same-origin endpoints. The token is immediately removed from the address bar and sent only in POST bodies. The access grant stays in memory, checkout opens in a separate tab, and customers refresh status in the original tab. Refreshing or closing the original tab loses the grant; secure grant recovery and full service-scope display must be completed before offering this to real customers. The screen is not included in the live deployment build.

The guest payment screen now also has an offline owner dashboard with editable quote pricing before acceptance, current job status, recorded payments and outstanding balance. Revising the quote rotates the synthetic offer token. Customer and owner controls share the same fictional job and exercise the separate guest and owner request boundaries. The owner cannot manually mark payment as paid; the offline test fixture simulates the payment notification. Actual owner authorization is not configured on the prototype.

## Downloadable offline demo

From the repository root run `npm install` then `npm run build:offline -- offline-prototype`.
Distribute only the three generated files in that folder, or ZIP them together.
Extract the ZIP before opening `index.html`; the files work without a web server.
Both HTML files embed their scripts and styles, block network connections through
a content-security policy, and force fictional demo mode even if a staging query
parameter is supplied. The two demonstrations use independent in-memory jobs.
The regular development and production Vite build is unchanged.
