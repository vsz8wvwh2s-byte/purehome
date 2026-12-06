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
