# 10 — Payments (Stripe)

A user without a subscription lands on the paywall (`/subscribe`). Today the paywall can only
say "check again": nothing in production turns an account PREMIUM (that is done by hand with
`WriteopiaScripts2/make_premium.sql`). This plan lets the user pay with Stripe and keeps their
tier in step with the Stripe subscription.

The Stripe account exists. The work spans three repos:

| Repo                | What changes                                                                  |
| ------------------- | ----------------------------------------------------------------------------- |
| `Writeopia`         | Two new backend modules: `backend/core/billing` and `backend/micro/billing`   |
| `WriteopiaScripts2` | Cloud Run service, secrets, API Gateway paths, database migration (Terraform) |
| `WriteopiaWebapp2`  | Subscribe button, return from Checkout, "Manage subscription" in settings     |

## How it works

```
webapp ──POST /api/billing/checkout──▶ billing service ──▶ Stripe: Checkout Session
   ◀──────────── { url } ─────────────┘
   └─ window.location → Stripe Checkout (hosted page) ─ pays ─▶ back to /subscribe?checkout=success

Stripe ──POST /api/billing/webhook──▶ billing service ──▶ user_entity.account_type = PREMIUM / FREE

webapp ──GET /api/auth/subscription──▶ auth service (unchanged: reads account_type)
```

- **Stripe Checkout (hosted page)** and the **Customer Portal**. The webapp never loads
  Stripe.js and holds no Stripe key, and there is no CSP change.
- **The webhook is the only thing that changes the tier.** The redirect back to `/subscribe`
  proves nothing: the paywall waits until `/api/auth/subscription` says premium.
- **`/api/auth/subscription` stays in the auth service.** It already reads `account_type`, and
  the native apps already call it. The billing service only writes.

## Stripe dashboard (test mode first, then live)

- [ ] Product "Writeopia" with **one** monthly recurring price in USD, with EUR and BRL added
      to it ("Add more currencies": a multi-currency price). Note its `price_…` ID.
- [ ] Customer Portal: allow cancel and payment-method update. Link the Terms and Privacy pages.
- [ ] Webhook endpoint `https://writeopia.io/api/billing/webhook` with the events:
      `checkout.session.completed`, `customer.subscription.created`,
      `customer.subscription.updated`, `customer.subscription.deleted`. Note its signing secret `whsec_…`.
- [ ] Decide: trial or none, Stripe Tax on or off, and the success and cancel URLs
      (`https://app.writeopia.io/subscribe?checkout=success|cancel`).

## Backend — `Writeopia/backend`

Two modules, following the existing split between `core/*` (logic, tested in isolation) and
`micro/*` (a thin Ktor app that is one Cloud Run service; see `micro/media`). The folder
`backend/micro/billing` held only a stale `build/`; it was deleted first.

Built on the `stripe-billing` branch of `Writeopia`, with `stripe-java` 34.2.0.

### `backend/core/billing` — the payment logic

Package `io.writeopia.api.core.billing`. Depends on `core:database`, `core:auth` (for
`getUserIdFromApiGateway`) and `core:models`, plus the new `com.stripe:stripe-java` (added to
`gradle/libs.versions.toml`).

- `BillingConfig.fromEnv()`: reads `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRICE_ID` and `BILLING_RETURN_URL` (default `https://app.writeopia.io/subscribe`),
  and names the missing ones. The service does not start without them, except in debug mode,
  where the billing routes answer `503`.
- `StripeGateway`: an interface over the four Stripe calls used (create customer, create
  Checkout Session, create Portal Session, retrieve subscription). `StripeApiGateway` wraps
  `stripe-java`, and creates the customer with an idempotency key so two clicks make one
  customer. Tests use a fake, so no test talks to Stripe.
- `StripeWebhook`: verifies `Stripe-Signature` against the raw body (with Stripe's 5-minute
  tolerance), then reads only the event id, type, subscription, customer and
  `client_reference_id` from the JSON. The subscription itself is then **read again from
  Stripe**, so the order of the events and the API version of their payload do not matter.
- `BillingService`:
  - `checkout(userId)`:
    - Reuses the user's Stripe customer, or creates one with `metadata.userId`.
    - Creates a Checkout Session with `mode=subscription`, the price,
      `client_reference_id=userId` and the success and cancel URLs.
    - Returns its URL.
    - A user who is already premium gets `409`: send them to the portal instead.
  - `portal(userId)`: a Billing Portal session for the user's customer. A user with no
    customer gets `404`.
  - `handle(event)`:
    - **Idempotent.** The event ID is stored once handled, and an event already handled is
      skipped, because Stripe retries. An event that fails is not stored, so its retry applies.
    - Finds the user by `stripe_customer_id`, or by `client_reference_id` on the first
      checkout.
    - Subscription `active`, `trialing` or `past_due` sets `PREMIUM` (`past_due` while Stripe
      retries the payment). Any other status (`canceled`, `unpaid`, `incomplete`, `paused`…)
      sets `FREE`.
    - **Only downgrades users whose premium came from Stripe.** A user made premium by hand,
      or later through an app store, is never set FREE by a Stripe event (see
      `premium_granted` below).
    - The end of an old subscription does not end a newer one that is still active.
- **The prices live only in Stripe.** `BillingService.prices()` reads the price with its
  `currency_options` and keeps it 5 minutes; when Stripe can't be reached it answers the last
  one read. The auth service no longer has a price (`SubscriptionPlan` and
  `SUBSCRIPTION_MONTHLY_PRICE_CENTS` are gone, and `/api/auth/subscription` answers only
  `premium` and `tier`). The Compose and iOS paywalls read `GET /api/billing/prices` too, and
  show the price in the currency the backend suggests for the device languages.
- Checkout takes a currency. One the price is not sold in gets `400`. A customer who paid
  before in another currency gets `422` `{ "currency": "BRL" }`: Stripe keeps a customer in
  one currency.
- Routes, as `Routing` extension functions for `micro/billing` to install:
  - `GET /api/billing/prices?languages=pt-BR,en`: public, returns
    `{ "defaultCurrency": "USD", "suggestedCurrency": "BRL", "prices": [{ "currency": "BRL", "monthlyAmountCents": 2490, "formatted": "R$ 24,90" }, …] }`.
    `suggestedCurrency` comes from `LocaleCurrency` (`backend/core/locale`) for those
    languages, the default currency without them. `formatted` is each price written for the
    first of them by `PriceFormat` (JDK locale data; `en-US` without languages): the apps show
    it as it is and keep no currency symbols or decimals of their own. The languages are in the URL, not in
    `Accept-Language`, so each list is its own cache entry (`max-age=300`).
  - `POST /api/billing/checkout`: signed in, body `{ "currency": "BRL" }` (optional), returns
    `{ "url": "…" }`.
  - `POST /api/billing/portal`: signed in, returns `{ "url": "…" }`.
  - `POST /api/billing/webhook`:
    - No user session.
    - Reads the **raw body** and the `Stripe-Signature` header and verifies them before
      anything else. A bad signature gets `400`.
    - Answers `200` once the event is stored and handled, `500` on a database error so Stripe
      retries.
- Response models in `plugins/writeopia_serialization` (`BillingUrlResponse`), next to
  `SubscriptionResponse`, so the native apps can reuse them.

### `backend/micro/billing` — the Cloud Run service

A copy of the shape of `micro/media`:

- `build.gradle.kts`:
  - Ktor plugin, `mainClass = io.writeopia.api.billing.ApplicationKt`, fat jar
    `billing-all.jar`.
  - Depends on `core:billing`, `core:auth`, `core:connection` and `core:database`.
- `Application.kt`: `PORT` from the environment, `installAuth()`, serialization, and
  `configureRouting()`. No CORS: the webapp calls it on its own origin (through the BFF), and
  Stripe calls server to server.
- `Routing.kt`: `/health`, `/api/billing/health`, and the routes from `core:billing`.
- `Dockerfile`: the same as the media service, with `billing-all.jar`.
- Registered in `settings.gradle.kts` (both modules) and added to the matrix of
  `.github/workflows/publish-backend.yml`
  (`service: billing`, `gradle_module: ':backend:micro:billing:buildFatJar'`,
  `image: writeopia-billing`).

### Database — `backend/core/database`

New `BillingCustomer.sq` and `BillingEvent.sq` (also in `docker/postgres/init.sql`), plus the
matching SQL migration in `WriteopiaScripts2/db-migrations`:

```sql
CREATE TABLE billing_customer (
  user_id                TEXT PRIMARY KEY REFERENCES user_entity(id) ON DELETE CASCADE,
  stripe_customer_id     TEXT NOT NULL UNIQUE,
  stripe_subscription_id TEXT,
  status                 TEXT,             -- the Stripe subscription status
  current_period_end     BIGINT,           -- epoch seconds
  premium_granted        BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at             BIGINT NOT NULL
);

CREATE TABLE billing_event (               -- webhook idempotency
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at BIGINT NOT NULL
);
```

- `premium_granted` is true only when billing made the user PREMIUM, and only then may a
  Stripe event make them FREE. `user_entity` is unchanged, and the users who are premium today
  need no marking: they have no `billing_customer` row.
- **Account deletion.** Billing is the third leg of the deletion saga, next to documents and
  media. It listens to `account-deletion-requested`
  (`POST /api/billing/internal/events/account-deletion-requested`, pushed by Pub/Sub), deletes
  the user's **Stripe customer**, which cancels the subscription at once and removes their
  details from Stripe (invoices stay, for the accounting), deletes the `billing_customer` row,
  then publishes `account-deletion-billing-completed`. Auth records
  `account_deletion.billing_completed_at` and hard-deletes the user only once all three legs
  are done: **nobody is deleted while Stripe may still charge them**. While Stripe fails, Pub/Sub
  retries (then the dead-letter topic) and the weekly reconciliation sends the request again; the
  user stays meanwhile. An account being deleted can't start a Checkout, and a subscription paid
  during the deletion (a Checkout page opened before it) is cancelled by the webhook at once.
  Account deletions wait for the billing service, so the auth service with this leg is deployed
  together with billing.

### Tests

- `core:billing`:
  - `BillingService` with a fake `StripeGateway` and an in-memory database (like
    `PremiumAuthTest`): checkout creates the customer once; each subscription status maps to
    the right tier; a replayed event is a no-op; a manual premium user is never downgraded.
  - The webhook route rejects a bad signature, and accepts a body signed with a test secret.
- `micro:billing`: health route and route wiring (`testApplication`).

## Infrastructure — `WriteopiaScripts2`

Built on the `stripe-billing` branch of `WriteopiaScripts2`. The service is called by API
Gateway, like `media`. The rollout steps are in `db-migrations/billing/README.md`.

- [x] `billing.tf`: everything the service needs, in one file.
  - The `cloudrun-billing-service` service account, with Cloud SQL client.
  - The secrets `writeopia-stripe-secret-key`, `writeopia-stripe-webhook-secret` and
    `writeopia-stripe-price-id`, with grants to the service account. The price id is not
    secret, but it changes with the keys between test and live mode, so the three are kept
    together. The values are added by hand with `gcloud secrets versions add` and never go in
    git.
  - `google_cloud_run_v2_service "billing"` (`writeopia-billing`), copied from `media`:
    - Cloud SQL volume and Direct VPC egress.
    - The Stripe secrets, `DB_PASS` and `JWT_PUBLIC_KEY` (which `installAuth()` needs).
    - `BILLING_RETURN_URL`.
    - Scales to zero, with at most 2 instances.
  - Ingress `INGRESS_TRAFFIC_ALL`, with an invoker grant only for `api-gateway-sa`, and the CI
    deployer's act-as grant.
  - The service and its invoker grant exist only with **`enable_billing = true`** (default
    false), so an apply can't fail before the image is published and the secrets have values.
- [x] `variables.tf`: `cloudrun_billing_image_tag` and `enable_billing`.
- [x] `api-gateway-v2.yaml`, to `https://writeopia-billing-x5nkpuy5sq-ez.a.run.app`:
  - `/api/billing/checkout` and `/api/billing/portal` with `security: jwt`.
  - `/api/billing/prices` public.
  - `/api/billing/webhook` **public** (Stripe has no JWT; the signature is the check).
  - `/api/billing/health` public.
- [x] `db-migrations/billing/1_schema.sql` (the migration above) and its `README.md`.
- No load-balancer change: `writeopia.io/api/*` already goes to API Gateway, and
  `app.writeopia.io/api/*` goes through the BFF to API Gateway. Cloud Armor only rate-limits per
  IP, which doesn't affect Stripe's webhooks.
- Staging has no billing service yet. To try test mode there, add one to `staging.tf`.

## Webapp — this repo

- `features/auth/billing.ts`:
  - `billingPricesQuery`: `GET /billing/prices`.
  - `createCheckout(currency)`: `POST /billing/checkout`.
  - The currency shown first is the backend's `suggestedCurrency`: `getBillingPrices` sends
    the browser languages (`?languages=pt-BR,en`), and the backend chooses (`LocaleCurrency` in
    `backend/core/locale`, shared by every app). A country decides (BR → BRL, the euro area →
    EUR, any other → the default currency); a language without a country counts only when it is
    spoken in one currency (`pt` → BRL, `fr` → EUR).
  - `createBillingPortal()`: `POST /billing/portal`.
  - Both parse `{ url }` with zod, and accept only an `https` URL on `stripe.com`.
- `routes/paywall.tsx`:
  - The price comes from `GET /billing/prices`, in the suggested currency. A USD / EUR / BRL picker switches it, and the
    primary **Subscribe for R$24.90 per month** button calls `createCheckout(currency)`, then
    `window.location.assign(url)`. "Check again" becomes secondary.
  - Without prices (Stripe unreachable), the button reads "Subscribe" and checkout uses the
    default currency, or the currency of a `422`. A suggested currency without a price falls
    back to the default currency, then to the first one listed.
  - `422` (paid before in another currency): switch the picker to that currency and say why.
  - `?checkout=success`: show "Confirming your payment…" and call `recheckSubscription` every
    2 s for up to 30 s, then go to the app. If it is still not premium, show a message with
    "Check again".
  - `?checkout=cancel`: a neutral "Payment cancelled" line.
  - `409` from checkout (already premium): recheck. Premium: go to the app. Not premium (the
    subscription ended in between): stay, with the "not subscribed yet" message and "Check
    again", like the success return.
  - A premium recheck makes the cached user stale, so the app shows the new tier.
- Settings → Account (`08-settings.md`):
  - **Manage subscription** for premium users opens the portal. A `404` (premium not bought on
    the web) says it can't be managed here.
  - Show the renewal date if the subscription response carries it (an optional backend
    addition).
- Strings in `core/i18n/strings.en.ts`.
- Tests (MSW): checkout redirects to the returned URL; the success return polls and then
  navigates; the cancel message; a checkout error shows a retry; the settings button opens
  the portal.

## Testing end to end

- Locally: run the billing service and
  `stripe listen --forward-to localhost:8080/api/billing/webhook`.
- Test cards:
  - `4242 4242 4242 4242` succeeds.
  - `4000 0025 0000 3155` asks for 3-D Secure.
  - `4000 0000 0000 0341` can be saved but every charge on it is declined, so it can't start a
    subscription. To test a failed renewal: subscribe with `4242…` on a customer in a
    [test clock](https://docs.stripe.com/billing/testing/test-clocks), switch the payment
    method to `…0341` in the Customer Portal, then advance the clock past the renewal date. The
    subscription turns `past_due` (still premium), then `unpaid` or `canceled` per the retry
    settings.
- Then use the staging environment with Stripe test keys, then switch to live keys and the
  live webhook.

## Tasks

Backend (`Writeopia`):

- [x] Remove the stale `backend/micro/billing/build`
- [x] `backend/core/billing`: config, `StripeGateway`, `BillingService`, routes, tests
- [x] `backend/micro/billing`: application, routing, Dockerfile, Gradle, `settings.gradle.kts`
- [x] `billing_customer` and `billing_event` in `core/database` and `docker/postgres/init.sql`
- [x] `publish-backend.yml` matrix entry, and the tests in `build-and-test.yml`
- [x] Cancel the Stripe subscription in the account-deletion saga: billing is a third leg, the
      user is deleted only after their Stripe customer

Infrastructure (`WriteopiaScripts2`):

- [x] Cloud Run service, service account, image tag variable
- [x] Stripe secrets and grants
- [x] API Gateway paths
- [x] Database migration

Stripe:

- [ ] Product, price, portal, webhook (test mode)
- [ ] The same in live mode

Webapp:

- [x] Checkout and portal API functions
- [x] Paywall: subscribe, success polling, cancel
- [x] Settings: manage subscription
- [x] Strings and tests
