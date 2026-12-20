# ShopSuite: audit and user-journey plan (Phases 1 and 2)

Status: **for review**. Nothing in this document has been changed in code yet.
Scanned on 6 Dec 2026, version 2.5.0, about 29,700 lines across frontend, backend and Cloud Functions.

---

## Phase 1: Audit

### 1.1 How the app is built today

One React app runs in three places, with two ways of saving data.

| Where it runs | How it saves | Notes |
|---|---|---|
| Website (both Firebase sites) | `firebase/business-engine.js`, the backend routes bundled to run in the browser, writing to Firestore `_spark_shop/main/*` | This is the main live system |
| Android app | Same website inside a WebView (`android/.../MainActivity`) | Any web change reaches Android without a new APK |
| Windows `.exe` (Electron) | Same website, now pointed at Firebase | The older local Express backend + `emi-data.json` remains for the desktop/offline build |
| Razorpay | Cloud Functions in `functions/`, reusing the same browser engine | AutoPay, payment links, webhooks |

The backend routes in `backend/src/routes` are the single source of business rules. `npm run build:engine` turns them into the browser engine, so **one rule set already serves every platform**. That is the codebase's main strength, and this plan keeps it.

### 1.2 Screens, and what each loads

There is no URL routing. The page is a value in `store/index.ts` (`currentPage`) and the sidebar switches it. No screen can be linked to, bookmarked or opened at a particular record.

| Sidebar group | Page id → component | Data it loads itself |
|---|---|---|
| Shop | `dashboard` → `ShopOperations.ShopOverview` (includes `InstallmentOverview`) | overview, payments, plans |
| Sales | `billing`, `estimates`, `credit`, `inventory` → `ShopWorkbench` (1,910 lines, 4 modes) | invoices, estimates, products, customers, plans |
| Sales | `customers` → `Customers` | customers |
| Stock & service | `purchases`, `repairs` → `ShopOperations`; `warranty` → `WarrantyLookup` | purchases, repairs, all invoices |
| Installments | `emi-dashboard` → `InstallmentDashboardPage` + `InstallmentDashboard` | plans, payments, products |
| Installments | `emis` → `EMIs` (1,149 lines) | plans, customers, payments |
| Installments | `payments` → `Payments` | payments, plans, customers |
| Installments | `emi-history` → `InstallmentHistory` | plans, payments |
| Installments | `emi-reports` → `Reports` | plans, payments, customers |
| Business | `reports`, `cashbook`, `suppliers`, `sms`, `pdf-links`, `reminders`, `backups`, `activity`, `settings` | each its own |

There are **23 sidebar items**, five of them for installments.
- **Duplicate loading:** 12 screens each fetch whole collections on their own, about 31 full loads in total. A shared store (`useDataStore`) exists, but only `EMIs` and `Customers` use it.
- **Refresh:** screens reload when the shop revision changes. `App.tsx` checks `/sync/revision` every 5 seconds.

### 1.3 Dead code: confirmed and scheduled for removal

Each item below was confirmed to have no caller in the frontend, the robot, the HTML entry pages or the test suite.

**Endpoints (backend, so also compiled into the browser engine):**
| Code | Why it is dead |
|---|---|
| `GET /payments/due` (`routes/payments.ts`) | No caller. Superseded by client-side overdue logic |
| `GET /payments/overdue` (`routes/payments.ts`) | No caller. It is also wrong: it reports the whole financed amount as "outstanding" |
| `GET /reports/collection-summary`, `/reports/due-payments`, `/reports/defaulters` (`routes/reports.ts`) | No caller. `Reports.tsx` calculates all three in the browser |

**Client methods (`services/api.ts`):**
| Method | Note |
|---|---|
| `customerAPI.importCSV` | **Broken.** It posts to `/customers/import`, which does not exist. Khata import replaced it |
| `customerAPI.getById`, `emiAPI.getById`, `emiAPI.getByCustomer`, `paymentAPI.getByEMI`, `paymentAPI.create` | Never called. The backend routes stay because tests and the robot use them |
| `paymentAPI.getDue`, `paymentAPI.getOverdue`, `reportAPI.getCollectionSummary`, `getDuePayments`, `getDefaulters` | Removed with their endpoints |
| `documentAPI.printInvoice`, `shopAPI.overview`, `shopAPI.repairs` | Never called. Screens call the same URLs directly, so these are consolidated rather than deleted |

**Other cleanups:**
- `backend/src/routes/seed.ts` and `backend/src/seed.ts` are sample-data loaders. They are already off unless `ENABLE_SEED=1`, and the release build excludes them. Keep them out of the browser engine, or delete them if you never use them.
- Leftover `console.log`: 22 in total, all on the backend. The seeding scripts and the per-request log in `app.ts` should go; the database-start messages are useful and stay.
- About 70 exports are used only inside their own file. They are harmless; the `export` keyword just gets dropped during the refactor.

**Checked and not dead (they looked unused, but are not):**
- `firebase/sms-live.ts` is loaded by `sms-gateway.html` inside the Android SMS service.
- `firebase/customerDocument.ts` is loaded by `document.html`, the customer PDF link page. That is also why `html2canvas` and `pdfjs-dist` look unused but are needed.
- `uuid` in the frontend is needed to build the browser engine.

The codebase has **little dead code**. The real problem is duplication and fragmentation, covered next.

### 1.4 Duplication to consolidate

| What | Copies today | Consolidate into |
|---|---|---|
| Rupee formatting | `ShopUI.money`, `utils.formatCurrency`, `robot/tools.rupees`, plus three local `rupees` in the backend and functions | `money()` on the frontend; one `rupees()` in a shared backend helper |
| "Today" and date formatting | `ShopUI.today`, `utils.formatDate`, `installmentHistory.todayIST`, `razorpayCore.istDay` | One date module per side, always Indian time |
| Installment amount split | `routes/documents.ts` (server) and `InvoiceInstallmentPopup.tsx` (preview) | One pure function in `backend/src/installments.ts`, built into the engine and imported by the popup, so the preview can never disagree with the saved plan |
| Overdue and late calculations | `installmentHistory.overdueOf/daysLate`, `Reports.tsx`, `InstallmentDashboard`, `InstallmentOverview`, `Payments.tsx` | One `installmentStatus(plan, payments)` used by every screen |
| Installment screens | Dashboard, Overview widget, Plans, Payments, History, Reports: six places | See Phase 2: one Collection Hub and one plan view |
| Invoice payment vs installment payment dialogs | `ShopWorkbenchDialogs.ReceivePaymentDialog`, `PaymentDialog`, `MarkPaid` | One "Record payment" sheet with mode, date, reference and late fee |
| Styling | Hand-written `shop-*` CSS (`index.css`, minified one-line rules) and Tailwind utility classes. `EMIs`, `Payments`, `Reports` and `Customers` use Tailwind; `ShopWorkbench` and the rest use `shop-*` | One design system (Phase 3): tokens plus a small component set |

### 1.5 Production hardening gaps

| Area | Today | Target |
|---|---|---|
| Types | `any`: 311 in the frontend, 278 in the backend, 50 in functions. Invoices, products, purchases, suppliers and repairs have no frontend types | Domain types in `types/` for `Invoice`, `InvoiceLine`, `InstallmentPlan` (today `EMI`), `InstallmentEntry` (today `Payment`), `InventoryItem`, `SerialRecord`, `Supplier`, `SupplierVisit`, `Purchase`, `Repair`, `WarrantyRecord` (derived), and later `CustomerVisit` |
| Loading states | 49 ad-hoc "Loading…" texts, no skeletons | `<Skeleton rows>` and `<PageState loading/empty/error>` |
| Errors | No React error boundary: one crash blanks the whole app | An error boundary per page, with "Reload this page" |
| Notices | `alert()` in several places, a `Notice` component, `SmsToast` | One toast system |
| Big files | `ShopWorkbench` (1,910 lines), `Suppliers` (1,424), `documents.ts` (1,534), `EMIs` (1,149) | Split by feature (see the folder layout in 2.5) |

### 1.6 What the brief assumes but the app does not have

- **Customer field visits / collection log** does not exist. "Visits" today means **supplier** visits (`Suppliers.tsx`: next-visit checklist and visit history). Collecting EMIs in the field would be a **new module**, not a refactor. See the decision list.
- **Warranty cards** are not records. Warranty is calculated from `warranty_months` on each invoice line (`WarrantyLookup`, `schedules.warrantyEnd`). An "auto-generated warranty card" can be a printable view built from that data, with no new storage.
- **Serial numbers** are tracked from purchase to sale (`backend/src/serials.ts`, `SerialPicker`), but no screen shows one serial's full story.

---

## Phase 2: Unified user journeys

### 2.1 Navigation that can link to things

Add **hash routes**, for example `#/invoices/INV-123`. They work in the website, the Android WebView and Electron without any server change, and old page ids keep working, so the Counter Bot's `open page` still works.

```
#/today                                   Home: today's sales, dues, tasks
#/billing                                 Invoice list            #/billing/new  New invoice
#/invoices/:id                            Invoice detail (with installment widget)
#/estimates[/:id]                         Estimates
#/customers[/:id]                         Customer profile (bills, plans, khata, warranty, visits)
#/collections?view=overdue|today|upcoming|completed      Collection Hub (replaces 5 installment pages)
#/plans/:id                               Installment plan (schedule, history, AutoPay)
#/inventory[/:productId]                  Products and stock
#/serials/:serial                         One serial's story: purchase → stock → sale → warranty → repairs
#/suppliers[/:id]                         Supplier, purchases, visits
#/purchases[/:id]  #/repairs[/:id]  #/warranty  #/khata[/:customerId]
#/reports/{sales|installments|gst|cashbook}
#/more/{sms|pdf-links|reminders|backups|activity|settings}
```

**Drawers:** a customer, invoice, plan or serial clicked anywhere opens a **slide-over drawer** (on phones, a full-height sheet) over the current screen. The drawer sets the hash too, so Back closes it and the link can be shared. Each drawer has "Open full page".

### 2.2 Invoice ↔ installments, in both directions

**Inside the invoice** (`#/invoices/:id`), an **installment widget** for invoices sold on installments shows:
- paid, remaining, next due date with amount, and an overdue badge with days late;
- the schedule, compact, with a "show all" toggle;
- **Record EMI payment** in place: mode, date, reference and late fee, using the same sheet as everywhere else;
- payment link, AutoPay state, and the plan's notes and history.

The current dead-end "Installments" button (it opens the plans list, not the plan) goes away.

**Collection Hub** (`#/collections`) replaces Installment dashboard, Plans, Payments, History and Reports as separate sidebar items. They become tabs, so nothing is lost:
- **Tabs:** Overdue · Due today · Upcoming (7/30 days) · Completed · All plans · History · Reports.
- **Each card:** customer, product, amount due, status badge, plus links to the **invoice** and the **customer profile**. Actions: Call, Remind (SMS/WhatsApp), Mark paid, Payment link.
- **Filters kept:** payment method (Razorpay, mandate, cash…), city or village, staff.

### 2.3 One chain from purchase to collection

```
Supplier ──purchase──▶ Stock (product + serials) ──sale──▶ Invoice ──┬─▶ Warranty (per line, from warranty_months)
                                                                     ├─▶ Installment plan ──▶ Payments / AutoPay / links
                                                                     └─▶ Khata (credit sales)
Customer profile gathers: invoices · plans · khata · warranty items · repairs · (visits)
Serial page gathers: supplier + purchase bill · stock moves · invoice · warranty end · repairs
```

**Links everywhere:** every customer name, invoice number, plan, product and serial in any table or card becomes a link that opens its drawer. This uses one `<EntityLink kind id>` component, so it is done once.

### 2.4 Keeping data in step across screens

Today each screen keeps its own copy of the data and reloads it every time the 5-second revision check sees a change. Planned instead:
1. **One shop data store** (`store/shopData.ts`) holds customers, products, invoices, plans and payments, loaded once per session.
2. **On a revision change**, only the changed collections reload. The Firebase engine already knows which paths changed from the audit entry.
3. **Shared calculated views:** selectors such as `useInvoice(id)`, `usePlanStatus(planId)`, `useCustomer360(id)` and `useSerial(serial)`. Every screen and drawer reads from them, so a payment recorded in the invoice widget shows at once in the Hub, the customer profile and the dashboard.
4. **Writes** still go through the existing routes and business engine, so audit, history and Razorpay keep working unchanged. After a write the store applies the returned record immediately, without waiting for the 5-second check.

**No data migration is needed.** The routes, Firestore layout and record shapes stay the same. New types describe the existing fields, and the `EMI`/`Payment` names get aliases (`InstallmentPlan`, `InstallmentEntry`) rather than renamed storage.

### 2.5 Folder layout after the refactor

```
frontend/src/
  app/            AppShell (desktop sidebar | mobile bottom bar), router, ErrorBoundary, toasts
  data/           shopData store, selectors, api client (typed)
  domain/         pure logic: money, dates, tax, installmentSplit, installmentStatus, warranty
  ui/             design system: Button, Badge(status), Card, Sheet/Drawer, Table↔CardList, Field, Skeleton, EmptyState
  features/
    billing/      InvoiceList, InvoiceEditor (fast billing), InvoiceDetail + InstallmentWidget
    collections/  CollectionHub, PlanDetail, RecordPaymentSheet, LateFee, PaymentLink, AutoPay
    customers/    CustomerList, Customer360
    inventory/    Products, StockMoves, SerialStory, Purchases
    suppliers/  repairs/  warranty/  reports/  messaging/  settings/
  robot/          Counter Bot (unchanged, re-pointed to routes)
```

`ShopWorkbench`, `EMIs`, `Payments` and the five installment pages are split into these features. Today's 23 sidebar items become **9**: Today, Billing, Customers, Collections, Inventory, Suppliers, Repairs & warranty, Reports, More.

### 2.6 Deeper research: more broken journeys found

I traced each daily task through the code. These gaps are on top of 2.1 to 2.5.

| # | Journey | What happens today | Fix |
|---|---|---|---|
| 1 | Save an installment invoice | Message says "Open Installment payments to collect payments": you leave the bill | The saved message gets "Open invoice", which opens the invoice with its installment widget |
| 2 | AutoPay fails while saving an invoice | "Open the plan in Installment plans and use Set up AutoPay" | The message gets a "Set up AutoPay" button that opens the plan drawer at the AutoPay panel |
| 3 | Convert an estimate | "Invoice created. Open Sales & invoices to view it." | The new invoice opens straight away |
| 4 | Customers screen | A list of name, mobile, address and email. You can't see what the customer bought, owes or has on installments | **Customer 360** page: purchases, khata balance, plans and overdue EMIs, warranty items, repairs, visits, messages; buttons for Call, WhatsApp and New bill |
| 5 | Repair jobs | Customer and serial are free text, not linked. "Under warranty" is a manual tick, never checked against the sale | Pick the customer and serial from records. Warranty is checked automatically from the sale date and `warranty_months`. Shown on the serial page and the customer page |
| 6 | Warranty claim to the supplier | A supplier return stores serial and customer as text, separate from the repair job | Start the handover from the repair job ("Send to supplier"), linked both ways. Shown on the serial page |
| 7 | Warranty lookup | Rows can't open the bill, the customer or the serial history | Every cell links to its drawer. "Start repair job" from a row |
| 8 | Cashbook | **Late fees received are not counted** in the daily cash totals (new since the late-fee feature) | Add late-fee receipts by mode and date |
| 9 | Payment reminders queue | Lists installments **even when AutoPay will charge them**, so it would remind customers who pay automatically. Late fees are ignored | Skip installments AutoPay will charge (unless the charge failed) and add late fees due |
| 10 | Credit (khata) and installments | Two separate receivable lists. A customer who owes on both appears in two places, with no total | Customer 360 and the Collection Hub show the combined amount owed |
| 11 | Shop overview | "Recent sales", "Low stock" and "Overdue credit" rows only lead to whole pages | Rows open their drawers. The "Today" view adds: due today, overdue EMIs, today's visits, repairs promised today |
| 12 | Purchase → serials → sale | Serials are tracked, but no screen shows one serial's full story | Serial page: supplier bill, stock entry, sale invoice, customer, warranty end, repairs, supplier returns |
| 13 | Field collection | No customer visits at all (only supplier visits) | New **Visits** module: plan a visit from an overdue card; record the outcome (collected, promised, not home, refused, rescheduled) and the promise-to-pay date; collecting records the EMI payment; promises show in the Hub |
| 14 | Invoice "Open" | Opens the print preview, not a detail view | "Open" shows the invoice detail drawer (lines, payments, installments, warranty, history). Print stays a button inside it |

---

## Decisions needed before Phase 3

1. **Customer field visits:** build a new "Visits & collections" module (planned visits, outcome, promise-to-pay date, amount collected, GPS optional), or leave it out?
2. **Sidebar consolidation:** merge the five installment pages into one Collection Hub with tabs, and go from 23 sidebar items to 9?
3. **Mobile:** deliver the mobile design inside the same web app (it appears automatically in the Android app), rather than as a separate app. Recommended.
4. **Deletion list in 1.3:** approve.
5. **Order of work:** suggested as foundation first (types, domain helpers, data store, router, design system), then Billing + Collections, then the rest, then the mobile shell. It ships in small deploys and needs a test run each time.

## Progress

### Milestone A: shipped 2026-12-06 (hosting on both sites, Firestore rules, functions)

- **Foundation:**
  - Address-bar routing (`app/router.ts`): `#/page?…&open=kind:id`, with shortcuts such as `#/invoices/ID`. Back closes a drawer first.
  - Shared data cache: `data/shopData.ts`.
  - Installment status logic: `domain/installments.ts`.
  - Visit logic: `domain/visits.ts`.
  - Serial-to-sale lookup: `domain/serials.ts`.
  - Design-system parts: `ui/` (Badge, EntityLink, Drawer, Figure, Skeleton, EmptyState, toast, ErrorBoundary).
  - Every screen now sits inside an error boundary.
- **Record drawer (`features/records/RecordDrawer.tsx`):** opens from any customer, invoice, plan, serial or product link.
  - **Invoice:** shows its installments, with every payment action.
  - **Customer:** a 360° view, with New bill and New repair job buttons that open those forms pre-filled.
  - **Serial:** shows the serial's history.
- **Customer visits (new module):**
  - Backend: `backend/src/routes/visits.ts`, collection `customer_visits`. Cashiers can use it.
  - Visits page: Today (including missed visits), Upcoming, Promises and Done.
  - Visits also appear on a customer and on a plan.
  - Recording a collection can mark installments paid in the same step. A next-visit date creates the follow-up visit.
- **Collection Hub (`features/collections/CollectionHub.tsx`):**
  - Work queues: Overdue, Due today, Coming up and Promises. Each card has Mark paid, Call, Remind, Visit, Payment link and Late fee.
  - The older installment screens are now tabs of the hub. The old page ids open the matching tab, and tabs follow role access.
- **Sidebar:** grouped into Today / Sell / Collect / Stock & service / Business, plus a collapsible More section.
- **Billing:**
  - "Open details" opens the invoice drawer; "View / Print" keeps the old preview.
  - Invoice numbers and customer names are links.
  - Save and estimate-conversion messages now have an Open action instead of telling the user where to go.
- **Repairs:**
  - Jobs save `customer_id`.
  - The form pre-fills from a customer or serial and checks warranty from the serial's bill automatically.
- **Links in other lists:** customers, plans, payments, overview and returns.
- **Backend fixes:**
  - The cashbook counts late fees on the day and in the mode received.
  - The reminder queue skips installments Razorpay is charging (it keeps pending, halted and paused plans) and adds due late fees.
- **Test:** `tools/verify-visits.mjs`.

### Next

1. Phase 3: apply the design system across the older screens (one money/date helper, status badges, skeletons instead of "Loading…").
2. Phase 4: mobile shell, with:
   - bottom navigation;
   - a quick-action button (New invoice, Collect EMI, Log visit);
   - card lists and sheets on phones;
   - 44px tap targets.
3. Links still to add: WarrantyLookup, Reports, InstallmentHistory, purchases and supplier returns linked to repairs.

### Phone layout, first pass: shipped 2026-12-06 (hosting)

- **Bottom bar** (`features/mobile/MobileBar.tsx`): Today, Billing, a raised **+**, Collect and More (which opens the full menu). Technicians get Repairs and Customers instead.
- **The + button** opens a sheet of one-tap actions: New bill, Collect payment, Plan a visit, Scan bill / challan and Receive repair. Each follows role access.
- **Tables become cards** on phones: every `shop-table` / `ui-table` row turns into a card, and each value is labelled with its column name (`useTableLabels`). Actions sit at the bottom with 44px tap targets.
- **Phone sizing:** search boxes take a full line, older screens get smaller padding and headings, and drawer and sheet animations slide without fading.
- **Collection methods:** UPI mandate and Bank mandate are removed from the choices, because Razorpay AutoPay covers both. Plans that already use them keep their value.
