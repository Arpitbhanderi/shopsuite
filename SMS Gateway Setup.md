# ShopSuite Android SMS gateway

The SMS gateway is included in Android app 2.4.15. It uses your phone's SIM and
your existing Firebase project. There is no separate SMS gateway subscription.
Your carrier's SMS allowance, charges, and restrictions still apply.

## Connect the sending phone once

1. Install `release/ShopSuite-Android.apk` over the existing ShopSuite app.
   The workspace also contains an updated `ShopSuite Android.apk` copy.
   Keep the existing app installed so its saved sign-in is retained.
2. Open ShopSuite on that Android phone and sign in as the shop owner.
3. Open **SMS messages** in the navigation, then tap **Use this phone / reconnect**.
4. Confirm **Enable gateway** on the phone and grant SMS and notification access.
   On phones that restrict sideloaded apps, enable the applicable restricted setting
   in Android App info before allowing SMS permission, then reconnect.
5. In Android SIM settings, select a default SIM for SMS. If the phone asks every
   time which SIM to use, choose one fixed SIM for the gateway.
6. Use **Phone battery settings** to allow ShopSuite to run without battery
   restrictions. Keep the phone connected to power and Wi-Fi or mobile data.
7. Wait for **Phone connected** in SMS messages. Send a short message to your own
   number first, then test with the screen locked.

No API key or separate gateway account needs to be entered. The phone stores
its Firebase session encrypted with Android Keystore; no service-account key
is packaged in the APK or sent to the browser.

## Send from the computer or another shop device

Open **SMS messages → New SMS**, or use **Send SMS** on a customer. Installment
payments include **SMS reminder** and **SMS receipt** buttons. Payment reminders
also have a **Send SMS** action. Review the number and message, then click
**Queue SMS**. This is manual sending; saving a payment alone sends no SMS.

The phone listens for queued work live, including while locked. A 30-second
check remains as a recovery fallback if the live connection drops. Android power
management and network conditions can delay sending. Sent, delivered, failed,
queued, cancelled, expired, and uncertain results appear in message history.
“Sent” means Android/carrier accepted all parts; “Delivered” requires successful
delivery reports for every part. Not all carriers provide delivery reports.

The gateway processes at most 50 message attempts per India calendar day.
A long message can consume several carrier SMS units, especially Gujarati or
other Unicode text. Messages contain at most 480 characters and queued work
expires after 24 hours. History shows the latest 100 messages and updates live.

## Pause, recover, or change phones

- The owner can click **Disable gateway** from any shop device. The phone stops
  taking new work when it next checks the gateway configuration. A message
  already being submitted cannot be recalled.
- Only one designated phone can claim queued messages. Connecting another phone
  replaces the earlier registration. Only the owner can configure it; owners,
  managers, and cashiers can queue messages. Technicians have no SMS access.
- After a normal phone restart, the enabled service attempts to resume. If
  Android blocks it, open ShopSuite and reconnect. Force-stopping the app
  prevents background work until the app is opened again.
- Signing out on the gateway phone stops the local service and clears its saved
  gateway session. Sign in as owner and reconnect to resume.
- If a message says **Outcome uncertain**, check the phone/customer before
  creating another message. An interrupted submission is never automatically
  sent again. This intentionally avoids duplicate messages when carrier acceptance
  and the cloud acknowledgement cannot be confirmed together.

## Validation and limits

The APK builds and its signature verifies. Local Firebase emulator tests cover
permissions, token-refresh response handling, REST claims with update-time
preconditions, cancellation races, expiry, immutable message content, duplicate
requests, and UI composing/history. JVM tests cover single/multipart result
aggregation. No physical phone was connected during development, so actual SIM
sending, phone-vendor background behavior, and carrier delivery reports need the
first on-device test above. No customer SMS was sent during development.

The native service polls the queue and sends lightweight heartbeats; the web
history uses live listeners rather than repeatedly downloading all messages.
This is designed for modest usage within the current Firebase Spark quotas;
the shop's other traffic shares those quotas. The gateway does not read or
upload incoming SMS, OTPs, or the phone's existing SMS inbox.


## Android 2.4.14 reliability update

Installed over USB on the connected Vivo V2315. The enabled gateway resumes
when the app reopens, including after an APK update, and sending/delivery
callbacks trigger an immediate cloud-result update instead of waiting for the
next queue check. Network errors now have sanitized diagnostic log messages.
ShopSuite was added to Android's battery optimization allowlist on this phone.
Its SMS permission, foreground service and fresh cloud heartbeat were verified
after installation. The user confirmed receipt of the earlier test SMS. No
additional customer message was sent while applying this update.


## Android 2.4.15 live queue update

The foreground service owns a dedicated Firebase queue listener, independent
of the visible shop screen. A committed queued message immediately wakes the
serialized native worker; the existing exclusive claim and durable attempt
marker still protect against duplicates. Idle queue polling was not increased.
The lightweight service page shares the existing persisted shop login and only
signals work; message validation and SIM sending remain native.

Installed and checked on the connected Vivo V2315 with the screen locked.
Three deliberately invalid, expired queue diagnostics were claimed in 330 ms,
268 ms and 319 ms. No SMS was sent and diagnostic records were removed. This
measures queue pickup, not carrier delivery time. Re-run explicitly with
`node tools/verify-sms-live-latency.mjs --live-diagnostic`.


## Customer message actions and PDF links (web 2.4.16)

Prepared SMS actions are available on invoice and quotation rows, invoice payment
history, credit account balances, installment plans and individual installments,
the installment dashboard, repair/service jobs, sales reports and payment
reminders. Every action opens an editable composer; click Queue SMS to send.
Saving or changing a shop record does not automatically message the customer.

Send PDF link opens the document preview. English is the default; select Gujarati
if needed. Choose Send PDF link by SMS, review the recipient/message, and queue
it. The PDF is a copy of that preview (including paper size, language and print
color) and does not change if the underlying shop record is later edited.
SMS carries a download link; it cannot attach a PDF binary. Links last seven days,
work without a shop login, and can be disabled under SMS messages > My PDF links.
Anyone who has the complete link can access that copy while it is active.

Customer links render PDF pages directly for mobile preview and also provide a
Download PDF button. Switching between links in the same tab loads the matching
document. PDFs support up to 12 pages and up to approximately 1.2 MB per shared
copy; larger documents can still be saved and shared as files separately.

Validation used local Firebase emulators for invoice, quotation and EMI receipt
PDF generation/queueing, prepared buttons, public access boundaries, link expiry,
revocation and mobile rendering. One authorized live test SMS containing synthetic
invoice and EMI receipt links was sent to the previously confirmed test number.
The user confirmed receipt/download. English copies replaced the samples at those
same links; live anonymous rendering and matching PDF downloads were verified.
The test created no real sale, customer payment or installment plan in the shop.


## Readable message templates (web 2.4.17)

All prepared messages use a SHOPSUITE heading, a short message title, a
personal greeting, one clearly labeled detail per line, and a shop sign-off.
The template selector covers invoices, quotations, invoice payments/reminders,
EMI receipts/reminders/plans, credit balances, repairs, general updates and
offers. Fields can be edited before queuing. Editing the message body switches
to Custom text. Required fields and monetary amounts are checked before send.

The composer shows an exact text preview and an estimated GSM-7/Unicode SMS
part count. PDF links are retained without cutting a URL or an amount in half.
Your original sms_templete.png banner is shown in the composer and on customer
document pages. It is not attached to the SMS itself. The Titan reference is
RCS for Business: images, rich cards, action buttons and verified branding in a
message require an RCS business integration beyond the phone SMS gateway.
No RCS service or paid account was configured by this update.

Template unit checks and local-emulator invoice/EMI/PDF workflows passed.
Desktop and mobile text previews and the supplied banner were visually checked.
No live SMS was sent for this formatting update.


## Edit saved default templates (web 2.4.18)

As owner, open SMS messages > Edit default templates. You can also open this
editor from a message composer. Select a template, edit its default wording,
and click Save default template. Use the placeholder buttons to insert customer
and transaction values. The preview uses sample data and sends no message.

Required placeholders such as {{customer_name}}, invoice references and amounts
must remain. Optional placeholder-only lines disappear when their details are
not available. PDF links are appended automatically when a PDF is shared, so a
link cannot accidentally be omitted by editing the template wording. A message
that expands beyond 480 characters must be shortened before it can be queued.

Saved defaults apply when composing new messages on every shop device. Owner,
manager and cashier accounts can use the saved wording; only the owner can
change defaults. Existing queued/sent text is unchanged. Restore original and
save resets one template. Each update has a version check: if another device
changed the template, reload its saved version before saving your edits.

The editor keeps unsaved wording when switching between template types within
the same editor session. Closing the editor discards unsaved edits. Changes to
a single message can still be made using Custom text without altering defaults.

Local emulator tests verified owner saving, cross-session persistence, cashier
use, direct Firestore write denial, unknown/missing placeholders, version
conflicts, reset behavior, and preservation of already-queued wording.


## Compact record actions (web 2.4.19)

Invoice, quotation, product, credit-account, customer, installment-payment,
reminder and repair rows now group their actions under a three-dot Actions
button. Click it to open the record, send SMS/PDF links, edit, receive payments,
return or delete where those actions are available. Page-level creation and
filter controls remain directly visible. Payment menus offer separate Mark paid
choices for Cash, UPI and Mandate. Existing permissions, disabled states and
confirmations are preserved.

Only one action menu stays open. Escape closes it and returns focus; arrow
keys move through enabled actions. Menus close after an action, outside click,
resize or table/page scrolling. They render above scrolling tables and stay
within the phone viewport. Live shop refresh waits while a menu is open.

Local emulator checks covered invoice actions, Open/SMS flows, keyboard and
outside dismissal, mobile positioning, delete confirmation without deleting,
linked-plan locks, product/quotation actions, Cash payment recording and
cashier restrictions. No customer message was sent by these tests.


### Web 2.4.20 ? installment menus and immediate SMS

Installment cards now contain a single three-dot menu. Plan messaging, editing and deletion are grouped beside the Installments heading. The plan panel stays open during payment updates.

Record SMS actions send saved default templates immediately, with brief success/error toasts. PDF link actions generate English PDFs in the background and send the link without a preview or Done dialog. New SMS still allows composing custom text; submitting closes the composer and shows a toast. Queue acceptance is not a carrier delivery confirmation; results remain in SMS messages.


### Android 2.4.21 ? multipart callback recovery

Intermediate multipart callbacks stay in the local journal until there is a cloud-supported result (sent, delivered, failed or unknown). Sending-to-sending patches previously failed the Firestore status rules and could halt the gateway. The update retries the saved gateway session once on launch for phones halted with that old access error; owner/session/device validation still runs before sending. Installed on the USB-connected phone and confirmed the existing queue resumed. JVM regression checks cover partial callbacks and supported result sync states.


### Web 2.4.23 ? optional SMS after saving

Invoice/estimate editors, invoice payment collection, standalone EMI plan forms and service job forms include an unchecked Send SMS after saving option. A mobile number is required to enable it. A successful save sends the saved default template using the persisted record; previews, one-time print invoices and failed saves do not send. Creating or reopening a form resets the choice. SMS errors use a toast and never undo a saved business record. Verified with local Firebase emulators; no real customer messages were sent by the verifier.


### Web 2.4.24 ? SMS enabled by default on save

Send SMS after saving now starts checked on invoice/estimate, payment, EMI plan and service job forms, including when reopening a form. Staff can uncheck it for an individual save. Missing mobile numbers still disable SMS; previews and failed saves still do not send.


### Web 2.4.25 ? PDF links on save-and-send

Saving an invoice or estimate with SMS selected now generates its English PDF and sends one template message containing the share link. Invoice payment acknowledgements attach a freshly rendered invoice reflecting the recorded payment. The option explains that a PDF link is included. Background document requests queue rather than dropping another document while PDF preparation is busy, and duplicate requests for the same pending document are ignored. Emulator save-flow checks verify actual share links, document kinds and PDF chunks; no real SMS sent.


### Web 2.4.26 ? shared PDF spacing matches invoice layout

Shared PDFs now let the browser render the complete page layout before encoding it, keeping text baselines, wrapping and table borders together. This fixes text and warranty details clipping against cell borders. Invoice/estimate exports retain the normal 6 mm print margins and physical page size instead of enlarging the invoice to the PDF edge. Lossless PNG encoding preserves sharp text and QR codes; longer documents use the existing 1.5x capture resolution to stay within sharing limits. A5/A4, GST and installment invoices, estimates, Gujarati, EMI receipts and 60-item multi-page examples are checked with the local emulator. Existing share links remain immutable snapshots; create a new link to get corrected spacing.


### Web 2.4.27 ? dedicated My PDF links page

My PDF links now has its own navigation entry below SMS messages. The page lists links created by the signed-in staff member, with created/expiry dates, status, search and status filters. Three-dot actions open or copy active PDF links and disable them. Links update live through a separate subscription; the PDF table and its subscription were removed from SMS messages. Owners, managers and cashiers retain access, while technicians do not. Existing share URLs and expiry rules are unchanged.


### Web 2.4.28 ? desktop SMS clock tolerance

Queued SMS now use a 23-hour expiry, leaving room for desktop clock differences
within the existing server-enforced 24-hour limit. This fixes Firebase permission
errors caused by setting expiry exactly 24 hours from a slightly fast PC clock.
The emulator regression reproduces the old rejection with a 30-minute clock
offset and verifies queueing, cancellation and existing staff restrictions with
the buffered expiry. No real SMS is sent by the regression test. Restart the
Windows app to load the hosted update.
