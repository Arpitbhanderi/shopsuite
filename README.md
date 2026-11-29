# ShopSuite

All-in-one shop management for small Indian retail stores: billing with GST, estimates and quotations, inventory, customer khata (credit) accounts, EMI/installment plans, repairs, suppliers and reports. It runs on Windows (Electron), Android and the web, all sharing one Firebase backend. An offline local mode is also available.

Built for and used daily by a real electronics and appliance shop. This public edition has the shop's identity, customers and credentials removed, and ships with demo data.

**Stack:** React + TypeScript + Vite + Tailwind (frontend), Express + TypeScript (API / business engine), Electron (Windows shell), Firebase Auth + Firestore + Hosting, native Android (Java) shell with an SMS gateway, Google Gemini for the optional "Counter Bot" assistant.

## Features

**Sales and billing**
- GST invoices (CGST/SGST/IGST, inclusive or exclusive pricing), line and bill discounts, partial payments, credit sales
- Estimates and quotations with stock-checked conversion to invoices
- Returns, exchanges and refunds with linked replacement invoices
- Barcode billing (USB scanner or phone camera); repeated scans increase quantity
- A4/A5 print layouts in English or Gujarati, multi-page with running totals, and a UPI QR code for the balance due

**Customers and collections**
- Khata (credit ledger) per customer, payment receipts and account history
- EMI plans with auto-generated monthly installments, due/overdue lists and defaulter reports
- SMS and WhatsApp reminders and acknowledgements from editable templates. The Android SMS gateway sends through the shop phone's SIM, capped per day
- Customer segments and bulk messages

**Stock and suppliers**
- Product catalogue with HSN, cost, warranty, serial/model and reorder thresholds
- Purchases / stock-in, supplier balances, stock movement history, a reorder list grouped by supplier
- Warranty and serial-number lookup

**Reports and admin**
- Sales, profit and margin by category, product and month
- GSTR-1 (B2B / B2CS / HSN) and GSTR-3B 3.1 tables exported as CSV for the accountant
- Daily cashbook with opening/closing balance reconciliation
- Staff accounts with roles (owner, manager, cashier, technician), enforced by Firestore security rules
- Append-only activity log, cloud snapshots and JSON backups with a restore preview

**Counter Bot** (optional): a voice and text assistant that answers stock, price and customer-balance questions using Gemini tool calls. The API key is stored only on the device.

## Architecture

```
frontend/   React dashboard (also bundled as the Firebase web app)
backend/    Express API + business rules (routes/, db/localdb.ts Firestore-compatible JSON store)
electron/   Windows shell: starts the API in-process on a random localhost port and opens the UI
android/    Android WebView shell + SMS gateway service
tools/      build scripts, Firebase deploy, and ~70 isolated verification scripts
firestore.rules  per-role security rules; every shop write must carry an audit entry
```

The same business engine runs in two places. In local mode it runs inside the Express API, backed by a JSON file with atomic writes. In cloud mode `tools/build-firebase-engine.mjs` bundles it for the browser, backed by Firestore transactions, so Windows, Android and the website stay consistent.

## Getting started

```bash
npm install
npm run build      # business engine, frontend and backend
npm test           # offline regression checks on temporary databases
npm run lint
npm run desktop    # launch the Electron app in development
npm run dev        # browser dev mode: frontend :3000, API :5000
npm run package:win  # portable + installer EXEs in release/
```

`items.csv` is a sample catalogue that is imported on first start.

### Using your own Firebase project

1. Create a Firebase project (the Spark plan is enough) and enable Email/Password auth and Firestore.
2. Put your web app config in `frontend/src/firebase/config.json` and the owner's UID/email in `frontend/src/firebase/owner.json`.
3. Set the hosted URL in `electron/firebase-default.json`.
4. For deploys, keep the Admin service-account JSON outside the repo (it is git-ignored) and run `npm run build:firebase` then `node tools/deploy-firebase.mjs`.

Never commit service-account keys, business data, passwords or signing keys.

See [SMS Gateway Setup.md](SMS%20Gateway%20Setup.md) for the Android SMS gateway.

## License

MIT
