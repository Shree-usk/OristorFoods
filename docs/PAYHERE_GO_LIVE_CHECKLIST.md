# PayHere Go-Live Checklist

This is the activation runbook for the PayHere integration built in
`docs/architecture-decisions.md`'s 2026-11-20 entry. The integration is
**prepared but inactive** everywhere (`PAYMENT_PROVIDER=mock` on local,
staging, and production) until someone deliberately follows this
document. Nothing in here should ever be done automatically or without
the client's explicit, separate go-ahead — this mirrors the same
safeguard the original integration brief asked for.

Read `docs/ORISTOR_VPS_DEPLOYMENT_HANDOVER.md` in full before touching
production. This document only covers what's specific to PayHere.

## 0. What "going live" actually changes

Going live is a **configuration change, not a code deploy** — the
PayHere code already ships inert on `master`. Activating it means:
1. Setting real PayHere credentials in the production `.env`.
2. Flipping `PAYMENT_PROVIDER` from `mock` to `payhere` in that same
   `.env`.
3. Restarting the app so it picks up the new env vars.

No new migration, no new deploy step beyond a normal code deploy if one
happens to be pending. This also means **rollback is just as cheap**:
set `PAYMENT_PROVIDER` back to `mock` and restart (see §6).

## 1. Prerequisites — confirm before starting

- [ ] PayHere merchant account for `oristor.com` is approved and active
      (the brief states this was already true as of 2026-11-20 — confirm
      it's still current, PayHere approvals can lapse).
- [ ] You have the **production** Merchant ID and Merchant Secret from
      PayHere's merchant dashboard (Settings → Domains & Credentials, or
      equivalent — PayHere's own dashboard, not this codebase).
- [ ] You have **sandbox** credentials too, separate from production —
      PayHere issues these from a sandbox account, free, no real money
      moves through it. Never skip straight to production credentials.
- [ ] The server hosting the target environment has a real, publicly
      reachable HTTPS URL — PayHere's `notify_url` must be reachable from
      PayHere's own servers. It cannot be `localhost` or an internal-only
      address.
- [ ] **The target domain is a registered, approved "Integration" in
      PayHere's live merchant portal** (Side Menu → Integrations → add
      the domain → "Request to Allow" → **wait up to 24h for approval**).
      This is PayHere's actual live-activation gate, separate from the
      general merchant-account approval above — skipping it, or using a
      domain/app that's still pending, produces a generic client-side
      failure (PayHere's onsite SDK calls `onError` with something like
      "Unable to initialize the payment at the moment." / "Unauthorized
      Payment Request") with **zero trace in this app's own logs**,
      because the failure never reaches our server at all. Confirm
      approval status in the portal before testing, every time a new
      domain (sandbox or live) goes live.
- [ ] **The Merchant Secret used matches the one issued for this exact
      domain's Integration record** — PayHere issues a distinct secret
      per domain/app; reusing another domain's secret fails the same way
      as an unapproved domain.
- [ ] **Confirm the live Merchant ID does NOT start with the digit `1`.**
      PayHere's own onsite JS SDK (`payhere.js`/`payhere-2.0.js`) silently
      routes `startPayment()` to its **sandbox** endpoint whenever
      `merchant_id` starts with `"1"` — the same convention as PayHere's
      published sandbox demo ID, `1211149` — regardless of the
      `sandbox: false` flag this app sends. A live merchant ID that
      happens to start with `1` would misroute every live transaction to
      sandbox and fail there, with no code-level fix possible (this is
      PayHere's own SDK behavior, not something this app controls).

## 2. Sandbox verification FIRST — do not skip this

This codebase's PayHere implementation has never been exercised against
a real PayHere server (only unit-tested against an independent
reimplementation of PayHere's documented formula — see
`docs/architecture-decisions.md`). Verify it for real, in sandbox, before
any production credential ever gets typed anywhere.

1. On a non-production environment (staging, or a disposable branch
   deploy — never production), set:
   ```
   PAYHERE_ENV=sandbox
   PAYHERE_MERCHANT_ID=<sandbox merchant id>
   PAYHERE_MERCHANT_SECRET=<sandbox merchant secret>
   PAYHERE_RETURN_URL=https://<that environment's domain>/checkout/payment/return
   PAYHERE_CANCEL_URL=https://<that environment's domain>/checkout/payment/cancel
   PAYHERE_NOTIFY_URL=https://<that environment's domain>/api/payments/payhere/notify
   PAYMENT_PROVIDER=payhere
   ```
2. Restart the app, then place a real checkout using PayHere's own
   published sandbox test card numbers (from PayHere's sandbox
   documentation — never a real card).
3. Confirm, end to end:
   - [ ] The onsite popup opens with the correct amount/currency.
   - [ ] A successful sandbox payment flips the `Payment` row to
         `Succeeded` (check via the admin order detail page — it now
         shows the transaction reference, timestamp, and, on failure,
         the reason).
   - [ ] A declined sandbox payment flips to `Failed` with a sensible
         `failureReason`.
   - [ ] Dismissing the popup before paying shows the "Payment was
         cancelled" message and does **not** mark anything Succeeded.
   - [ ] The order is only ever placed after the Payment is genuinely
         `Succeeded` — never on the browser's own say-so.
4. **If anything in step 3 doesn't match**, this is a code bug, not a
   config problem — fix it (and extend the relevant test in
   `tests/unit/payhere-*.test.ts`) before proceeding. Do not patch around
   it with production credentials.
5. Revert that environment back to `PAYMENT_PROVIDER=mock` once sandbox
   verification passes, unless the client specifically wants that
   environment to keep running sandbox mode.

## 3. Production environment variables

Once sandbox verification (§2) has passed, on the **production** server
only:

```
PAYHERE_ENV=live
PAYHERE_MERCHANT_ID=<production merchant id>
PAYHERE_MERCHANT_SECRET=<production merchant secret>
PAYHERE_RETURN_URL=https://oristor.com/checkout/payment/return
PAYHERE_CANCEL_URL=https://oristor.com/checkout/payment/cancel
PAYHERE_NOTIFY_URL=https://oristor.com/api/payments/payhere/notify
```

Set these first, **restart**, and verify the app is still healthy (it
will still be running `PAYMENT_PROVIDER=mock` at this point — these vars
alone don't activate anything). Only once that's confirmed healthy, in a
**separate** step:

```
PAYMENT_PROVIDER=payhere
```

Restart again. This two-step order means a mistake in the PayHere env
vars themselves surfaces before the gateway is actually live, not at the
same moment it goes live.

Secrets discipline: never commit any of these values, never print them
in logs or chat, `chmod 600 .env` as this server's other secrets already
are (see the VPS handover doc). `PAYHERE_MERCHANT_SECRET` must never be
sent to the browser — nothing in this codebase does that today (verify
this is still true if the integration is ever touched again: grep for
`NEXT_PUBLIC_PAYHERE` and confirm it finds nothing).

## 4. PayHere dashboard configuration

Confirm in PayHere's own merchant dashboard (not this codebase):
- [ ] The domain `oristor.com` is registered/approved for this merchant
      account.
- [ ] If PayHere's dashboard has its own notify-URL allowlist or domain
      verification step, `https://oristor.com/api/payments/payhere/notify`
      is added there.

## 5. First live transaction

- [ ] Place one small, real order with a real card, ideally something
      the business can immediately refund/write off.
- [ ] Confirm the notify callback arrives and the `Payment` flips to
      `Succeeded` (check the admin order detail page's transaction
      reference/timestamp).
- [ ] Confirm the order confirmation page and any customer email reflect
      the real paid amount correctly.

## 6. Rollback

If anything is wrong after going live: set `PAYMENT_PROVIDER=mock` on
production and restart. This is safe and instant — no data migration,
no code revert needed. Any `Payment` rows already created under
`provider: "payhere"` are untouched and keep their real history; new
checkouts simply go back through the mock provider until the issue is
fixed.

## 6a. Troubleshooting a client-side init failure ("Unable to initialize the payment at the moment." or similar)

This exact wording is **PayHere's own onsite-SDK `onError` text**, passed
through unmodified by `PayHereCheckoutButton` — it happens in a direct
browser-to-payhere.lk call and never touches this app's backend at all,
which is why application logs show nothing. Two log lines now exist to
help diagnose it without ever logging a secret:
- `[payhere.createIntent]` (server-side, `payhere-payment.provider.ts`) —
  logs on every intent creation: `providerReference`, amount, currency, a
  masked (last-4) merchant ID, and whether that ID starts with the digit
  `1` (PayHere's own SDK treats that as sandbox regardless of the
  `sandbox` flag — see §1).
- `[payhere.client-error]` (server-side, `POST
  /api/payments/payhere/client-error`) — logs PayHere's own `onError`
  text, forwarded by the checkout button, correlated by
  `providerReference` with the line above.
Check both lines together for the failing `providerReference`, then work
through §1's Integration-approval, per-domain-secret, and
merchant-ID-prefix checks against PayHere's merchant portal — none of
them are fixable by changing this codebase.

## 7. Known gaps — read before relying on this in production

- **Refunds are not implemented.** `PayHereProvider.refund()` always
  throws `PaymentRefundNotImplementedError`. PayHere's real Refund API
  needs a separate OAuth application credential pair (an "Application
  ID"/"Application Secret", issued separately from the Merchant
  ID/Secret used for checkout) that nobody has provisioned yet. Until a
  follow-up story implements this, **process any live refund manually
  through PayHere's own merchant dashboard**, then record it in Oristor's
  admin via the existing manual refund-record flow so the two stay in
  sync — do not expect the admin "Refund" action to call PayHere.
- **Chargebacks are not modeled.** A `status_code -3` notify is
  acknowledged (200, so PayHere doesn't retry) but causes no state
  change — `PaymentStatus` has no chargeback value today. If PayHere
  ever sends one, it will not be visible anywhere in this system; check
  PayHere's own dashboard/email notifications for chargebacks until a
  future story adds real support.
- **Never verified against a real PayHere server.** Everything above
  §2 assumes PayHere's live behavior matches its public documentation
  exactly (field names, hash formula, status codes). Sandbox testing
  (§2) is what actually proves this, not the unit tests alone.

## 8. Who approves this

Per the original integration brief: "Do not assume approval to activate
production payments." Every step past §1 of this document requires the
client's explicit, separate instruction at the time — a general
"continue the project" or "merge this PR" does not authorize flipping
`PAYMENT_PROVIDER` to `payhere` anywhere, on any environment with real
credentials.
