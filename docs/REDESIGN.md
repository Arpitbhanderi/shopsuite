# ShopSuite redesign: review and direction

Written 20 December 2026 on branch `full-redesign`, from `main` at 4bed877, after reading every route in `frontend/src/app/router.ts`, every page component the shell renders, the shared design system (`ui/`, `index.css`), the data layer (`data/shopData.ts`, `domain/`), the backend routes that feed the screens and the existing reports.

Design guidance used: **frontend-design**, **impeccable** (Operate mode, `reference/operate.md`, `reference/craft-floor.md`) and **taste-skill** (`design-taste-frontend`, subskills `operations`, `workspace`, `data-picture`, and `taste-copywriting`). Their repositories were read as written guidance; none of their scripts were run. The **higgsfield-ai** skills were not used: each one drives the Higgsfield CLI and its online service.

## What the app is for

ShopSuite runs one electrical and electronics shop: bills with GST at the counter, khata credit, shop-run installment plans with AutoPay, stock and supplier bills, repairs, and the accounts behind them. It is used in three places: the Windows counter PC (owner or cashier, bright shop, mouse and keyboard, many bills an hour), an Android phone on collection visits (one hand, outdoors), and the owner's evening look at how the shop is doing. The first two are working moments; the third is where analytics matter.

## Screens mapped

27 page addresses (`#/page`), plus record drawers (`#/invoices/ID`, `#/customers/ID`, `#/plans/ID`, `#/serials/SN`, `#/products/ID`).

- **Overview** `dashboard`: four figures, five shortcut tiles, this month's installments list, recent bills, low stock, overdue credit.
- **Sell** `billing`, `estimates`, `inventory`, `credit` (one 1,986-line `ShopWorkbench` in four modes), `customers` (older Tailwind screen).
- **Collect** `collections` (Collection Hub with nine tabs: four work queues plus five older screens: `emis`, `payments`, `emi-history`, `emi-reports`, `emi-dashboard`), `visits`, `reminders`.
- **Stock & service** `purchases`, `repairs`, `warranty`, `suppliers`.
- **Business** `reports` (sales list, GST returns, profit tables, returns), `cashbook`, `backups`, `activity`, `sms`, `pdf-links`, `settings`.
- **Phone**: a bottom bar (Today, Billing, +, Collect, More) and a quick-actions sheet.

## Ranked problems

### 1. Twenty-three menu items, and the same thing under different names (navigation)

The sidebar lists 18 items in five groups and five more behind "More". Installments alone appear as "Collections & installments" in the menu, nine tabs inside it, "Payment reminders" in another group, and an installment list on the Overview. "Khata / credit accounts", "Credit accounts" (Overview tile) and "credit" (address) are one screen; "Sales & invoices", "Billing" (phone) and "Go to billing" are another. The Suppliers page is titled "Suppliers & visits" while "Customer visits" is a different page. Finding a page means reading the whole list.

**Change:** six areas, each a short row of tabs: **Today, Sell, Collect, Stock & service, Insights, Shop**. One name per place, used in the rail, the tab, the page title and search. Every old address still opens (tested in `tools/verify-navigation.mjs`).

### 2. No way to find a record from where you are (findability)

To open a customer, a bill, a product or a serial you first go to its page, then search there. The record drawer already opens anything from anywhere, but nothing leads to it except links inside lists.

**Change:** **Find** (Ctrl+K, `/`, the Find box in the area bar, the search icon and the + sheet on phones): one box over pages, customers (name, mobile, city), bills (number, customer, mobile), products (name, code, model, brand), installment plans and serial numbers. Results open in the drawer, so the page behind stays as it was.

### 3. Analytics are scattered, partly duplicated and hard to act on (analytics)

Sales figures live in four places: Overview (today's sales), Reports (three totals plus GST and a profit table), the Installment dashboard (collections chart, aging, profit) and Installment reports (eight more cards and a recharts bar chart). The installment screens compute overdue and collection rate differently from each other. There is no comparison with a previous period, no daily trend, no brand or customer view, no view of stock that has stopped selling, no collection efficiency for the month, no forecast of dues beyond 30 days, no list of plans going bad before they default, and no record of promises kept. Profit counts lines without a purchase cost as pure profit in some views and not in others.

**Change:** an **Insights** area with two new pages built on one tested module (`domain/analytics.ts`): **Sales** and **Installments** (details below). The older GST tables, cashbook and CSV exports stay as tabs in the same area.

### 4. Two visual languages side by side (UI)

About half the screens use the `shop-*` system (navy sidebar, blue buttons, uppercase table headers, soft shadows); `Customers`, `EMIs`, `Payments` and `Reports` are raw Tailwind (`text-4xl` titles, green and blue pill buttons, drop shadows, emoji in empty states). Uppercase eyebrow breadcrumbs ("SHOPSUITE / SALES") sit above every title. Green is used both for "paid" and for "Export CSV".

**Change:** one theme (`ui/theme.css`) that re-dresses both kinds of screen through shared classes and a remapped Tailwind blue, the same page header on every screen, sentence-case table headings, colour kept for meaning (blue ink for actions and place, red for owed and late, green for paid, amber for due soon), no eyebrows, no emoji.

### 5. The Overview tells you numbers, not what to do (UX)

Four totals, five shortcut tiles that repeat the menu, then a long installment list. What needs attention (late installments, visits planned, bills past due, low stock, open repairs) is spread over several cards or not shown.

**Change:** **Today** opens with one ruled list, "what needs you", each line a count, a plain sentence and the place to act. The day's figures follow, then the latest bills, low stock and bills past due. New bill and Scan supplier bill are always one press away.

### 6. The phone layout follows a different map (mobile)

The bottom bar's tabs (Today, Billing, Collect, Stock, Repairs, Customers) don't match the sidebar groups, and More opens the full desktop sidebar.

**Change:** the phone bar shows the first areas the person may open (Today, Sell, Collect for the owner; Sell and Stock & service for a technician), More opens the same six areas, and the area's tabs scroll along the top. Find is in the header and in the + sheet.

### 7. Smaller items

- A `☰` text glyph as the menu icon; now a real icon.
- "Disconnected" in tiny grey; now "Offline" in red on phones.
- Collection Hub figures read "₹12,000 · 3"; now the count is in words in the label.
- Recharts colours for "pending" used error red; now amber.
- The Overview's "Overdue credit" card also listed non-credit bills with a due date; renamed "Bills past due".

## New structure

| Area | Tabs (address) |
|---|---|
| Today | Today (`dashboard`) |
| Sell | Bills (`billing`), Estimates (`estimates`), Customers (`customers`), Khata (`credit`) |
| Collect | Overdue (`collections`), Due today, Coming up, Promises (`collections?tab=…`), Visits (`visits`), Reminders (`reminders`), Plans (`emis`), Payments (`payments`), History (`emi-history`) |
| Stock & service | Products (`inventory`), Purchases (`purchases`), Suppliers (`suppliers`), Repairs (`repairs`), Warranty & serials (`warranty`) |
| Insights | Sales (`insights`, new), Installments (`emi-insights`, new; `emi-dashboard` opens it), GST & bills (`reports`), Cashbook (`cashbook`), Installment exports (`emi-reports`) |
| Shop | Settings, Messages (`sms`), PDF links, Backups, Activity log |

Staff roles are unchanged (`services/access.tsx`); an area with no page a role may open is hidden. Insights is open to owners and managers, not cashiers or technicians, like Sales reports before.

## Direction: "Ledger"

Taken from the shop's own khata book rather than a SaaS kit: ruled paper, entries in blue ink, dues in red, and the book-keeper's double rule under a total.

- **Colour:** paper `#F3F4EF`, rail `#E7E9E2`, leaf `#FFFFFF`, ink `#1B2029`, ledger blue `#2B3A9E` (actions, current place), due red `#B3261E`, paid green `#1E6B3E`, amber `#8A5300`, rules `#D8DCD2`. Light theme, chosen for a bright shop and daylight visits.
- **Type:** one family, the platform's own (Segoe UI on the counter PC, Noto or Roboto on Android) with Nirmala UI and Noto Sans Gujarati for Gujarati names. Tabular figures everywhere. A tight scale (12, 13, 14, 16, 23, 26). The site's security policy only allows fonts from the app itself, so a web font would have to be bundled; that needs a new package and is left as a follow-up.
- **Surfaces:** flat, ruled, one 1px border; shadows only on things that float (drawer, dialogs, Find).
- **Motion:** state only, 150 to 200 ms; Find rises in once; reduced motion respected.
- **The one flourish:** the period's total on each Insights page is set with a double rule under it, as in a ledger.

## New features and analytics

**Find** (Ctrl+K): see problem 2.

**Insights, Sales** (`#/insights`, period in the address, e.g. `?period=last-month`): Today, 7 days, This month, Last month, This year (FY, April to March), Last year (FY), All time, or any dates.

- Net sales, bills, average bill, each against the previous period (month to date compares with the same days of last month).
- Gross profit and margin counted only on lines with a purchase cost, with a warning that says how much of revenue is covered and how to fix it.
- Still due on the period's bills, and what was received.
- Sales for each day of the period; net sales and gross profit for the last 12 months.
- Categories and brands by revenue with share and margin; top 10 products by revenue or by profit; best customers.
- How bills were settled: paid at the counter, khata credit, shop installments, finance company.
- Busiest weekday (average per trading day), returns and return rate.
- Slow stock: products with stock and no sale for 90 days, by money tied up at cost.

**Insights, Installments** (`#/emi-insights`):

- Still to collect, overdue (amount, installments, customers), collected this month, **paid on time this month** (of what fell due from the 1st to today, the share paid), defaulted plans and the amount on them.
- **Dues ahead:** the next 12 weeks, with the AutoPay part shown inside each bar; next 7, 30 and 90 days.
- **Due vs received** for each of the last 12 months, and last month's collection rate.
- **Aging:** 1–30, 31–60, 61–90 and 90+ days.
- **Plans at risk:** two or more installments late, or one more than 60 days late, not yet marked defaulted, with the amount and age.
- Who owes the most; how installments are paid (cash, UPI, AutoPay, cheque, bank); on-time rate and average days late; **promises to pay kept** (from visits); late fees due, paid and waived; plans finishing in the next 60 days; new plans and amount financed per month.

**Today:** "what needs you" list, see problem 5.

## What is unchanged

No data is added, moved or changed: the analytics read the collections the app already loads, so there is no migration. Business rules, the backend, the Firebase engine, print layouts, the Electron and Android shells, staff roles and every existing page and action are as they were. The old Installment dashboard component stays in the code; its address opens the new page.

## Finish review fixes

An impeccable finish review of this branch found twelve fixes; all are in. Find has a close button on phones and keeps keyboard focus; Today waits for installments before saying nothing is waiting, and a failed load says so with Try again (the Insights pages too); input borders meet 3:1; old pink, teal and blue leftovers in bills, khata, row menus, toasts and Messages now follow the ledger palette; the phone tab row keeps the open tab in view and fades at the edge, and a one-tab area shows no empty bar; focus rings on tabs are no longer clipped; the + sheet takes focus, closes on Escape and More shows as current for areas not on the bar; menu greys meet 4.5:1; segmented buttons drop an invalid attribute and get a hover; a disabled primary button no longer darkens; Today has one New bill (in the area bar); phone card labels are sentence case; the phone header and rail use the shop's own name (and its Gujarati name from Settings); every chart has a Show the numbers table; page content lines up with the tab row on wide screens.

## Not done, or for later

- No screenshots: this cloud computer has no browser, and Electron's binary isn't installed here. Please look at it on the counter PC (`npm run dev` or `npm run desktop`) before merging.
- The four Tailwind-era screens are re-dressed by the theme and have the shared page header, but their internals are not rewritten.
- `ShopWorkbench.tsx` (1,986 lines, four modes) would be easier to change as four files.
- A bundled web font with Gujarati (Hind Vadodara or Noto Sans Gujarati) needs one new package.
- The hand-run Electron UI checks (`tools/*.cjs`) look for old labels such as "Your shop at a glance" and need their text updated.
