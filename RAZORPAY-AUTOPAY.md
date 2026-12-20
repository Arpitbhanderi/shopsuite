# Razorpay AutoPay setup

AutoPay lets an installment plan be collected by a Razorpay subscription (UPI AutoPay or bank mandate). Each successful charge is recorded on the plan automatically: the installment is marked paid, mode "Mandate", by "Razorpay", with the Razorpay payment ID as reference.

The Razorpay key secret is kept in Google Secret Manager and used only by two Cloud Functions in Mumbai (`asia-south1`). It never goes into the website or the phone app.

- `razorpay`: called by the signed-in app. Owner and managers can set up, link, pause, resume and cancel. All staff can refresh. Only the owner can unlink.
- `razorpayWebhook`: receives Razorpay events. It rejects any request without Razorpay's signature.

Do everything in **test mode** first. Switch to live keys only after a test subscription has been approved and charged.

## 1. Firebase plan (one time)
In the Firebase console, open project `your-firebase-project`, then **Upgrade** to the **Blaze (pay as you go)** plan. A card is required.

Cloud Functions, Secret Manager and Cloud Build have free monthly allowances. A shop's AutoPay traffic (a few calls a day) stays well inside them. Set a budget alert to ₹100 under **Usage and billing → Details & settings** so any surprise is emailed.

## 2. Razorpay test keys
In the Razorpay Dashboard, switch to **Test Mode**, then go to **Account & Settings → API Keys → Generate Key**. Keep the Key ID (`rzp_test_…`) and Key Secret ready. Don't paste them into chat or email.

Subscriptions must be enabled for your account (**Subscriptions** in the left menu).

## 3. Put the keys in Secret Manager
In a terminal in the project folder:

```
npx firebase-tools login
npx firebase-tools functions:secrets:set RAZORPAY_KEY_ID --project your-firebase-project
npx firebase-tools functions:secrets:set RAZORPAY_KEY_SECRET --project your-firebase-project
npx firebase-tools functions:secrets:set RAZORPAY_WEBHOOK_SECRET --project your-firebase-project
```

Each command asks you to type the value. For the webhook secret, make up a long random value, for example from:

```
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

Keep it; Razorpay needs the same value in step 5.

## 4. Deploy the functions and the website
```
npx firebase-tools deploy --only functions --project your-firebase-project
npm run build:firebase && node tools/deploy-firebase.mjs --hosting-only
```

## 5. Razorpay webhook
In Razorpay (same mode as the keys), go to **Account & Settings → Webhooks → Add New Webhook**:

- URL: `https://asia-south1-your-firebase-project.cloudfunctions.net/razorpayWebhook`
- Secret: the webhook secret from step 3
- Events: `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.paused`, `subscription.resumed`, `payment_link.paid`, `invoice.paid`

## 6. Use it
Open a plan in **Installment plans**. The **Razorpay AutoPay** panel appears once the keys are set.

- **Set up AutoPay** creates a subscription for the unpaid installments with the same amount. You then send the approval link to the customer.
- **Link existing subscription** attaches a subscription made in the Razorpay Dashboard. Past charges are recorded. Installments already marked "Mandate" by hand are matched, not counted twice.
- **Refresh from Razorpay** fetches the latest state and any missed charges. It is safe to repeat.

- **From an invoice:** in the invoice's installment popup, set **How the customer pays installments** to **Razorpay AutoPay**. Saving the invoice creates the subscription and shows the approval link. Monthly charges are whole rupees; the first installment carries the remainder (at least ₹1, Razorpay's minimum for a one-time add-on), for example ₹100 over 3 is ₹34 + ₹33 + ₹33.
- **Filters:** Installment plans and Payments can be filtered by how the customer pays: Razorpay (UPI AutoPay, bank mandate, card, awaiting approval), UPI or bank mandate outside Razorpay, cash, UPI, cheque or mixed. For plans not on Razorpay, set **How the customer pays** in the plan.

- **Late fee:** in an installment's menu, **Add late fee…**. It is kept apart from the installment and the invoice. Mark it received (any mode), or the owner or a manager can waive or remove it. On an active AutoPay plan it can be added to the next Razorpay charge; it is marked received when that charge comes in.
- **Payment link:** in an installment's menu, **Send payment link…** (online app only). Razorpay can text it to the customer; you can also copy it or send it by SMS or WhatsApp. It can include the late fee. When the customer pays, the installment (and fee) is recorded automatically; **Check payment** does the same by hand. After a failed AutoPay charge, the app shares Razorpay's own link for that charge, so paying it stops Razorpay retrying.

If a customer pays cash for a month while AutoPay is active, Razorpay still charges the next cycle. The app warns before recording such a payment. The extra charge counts as an advance on the next installment.

## Going live

Before you start, make sure that:
- your Razorpay account is **activated** (KYC done);
- **Subscriptions** is enabled in **Live** mode (Dashboard → Subscriptions). Razorpay approves UPI AutoPay and e-mandate separately; ask their support if Subscriptions is not shown.

1. **Live keys:** in the Razorpay Dashboard, switch to **Live Mode**, then go to **Account & Settings → API Keys → Generate Key**. Don't paste the key into chat or email.
2. **Set the secrets** in a terminal in the project folder. Each command asks you to type the value:
   ```
   npx firebase-tools functions:secrets:set RAZORPAY_KEY_ID --project your-firebase-project
   npx firebase-tools functions:secrets:set RAZORPAY_KEY_SECRET --project your-firebase-project
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   npx firebase-tools functions:secrets:set RAZORPAY_WEBHOOK_SECRET --project your-firebase-project
   ```
   The third line prints a new webhook secret: copy it, paste it into the fourth command, and keep it for step 4.
3. **Redeploy the functions** so they pick up the new secrets:
   `npx firebase-tools deploy --only functions --project your-firebase-project --force`
4. **Live webhook:** in Razorpay **Live Mode**, go to **Webhooks → Add New Webhook**. Use the same URL and events as in step 5 above, and the webhook secret from step 2.
5. **Remove test AutoPay:** open **Collections**. A yellow notice lists the plans still on test-mode AutoPay; the owner presses **Remove test AutoPay**. Those plans then show "AutoPay not set up". For real customers, open the invoice and use **Set up AutoPay** to send a live link.
6. **Check with a small real amount:** make a ₹1–₹10 installment bill for yourself, approve it with your own UPI, and watch the charge arrive. You can refund it from the Razorpay Dashboard.
7. **Delete the test key** in Razorpay Test Mode (the old test key was shared in a chat once).

**To go back to test mode**, set the secrets to the test values again and redeploy the functions.
