import { useMutation, useQuery } from "@tanstack/react-query";
import { CloudUpload, Download, type LucideIcon, RefreshCw, Sparkles, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { redirect, useNavigate, useSearchParams } from "react-router";

import { ApiError } from "~/core/api";
import { type StringKey, t } from "~/core/i18n";
import { Button, buttonClasses, Spinner } from "~/core/ui";
import {
  billingPricesQuery,
  browser,
  checkoutReturn,
  chosenCurrency,
  CONFIRM_INTERVAL_MS,
  CONFIRM_TIMEOUT_MS,
  createCheckout,
  lockedCurrency,
} from "~/features/auth/billing";
import { AuthCard, FormError } from "~/features/auth/components/AuthCard";
import { APPS_DOWNLOAD_URL } from "~/features/auth/paywall";
import {
  loadSubscription,
  paths,
  recheckSubscription,
  requireSignedIn,
  subscriptionQuery,
} from "~/features/auth/session";
import { useLogout } from "~/features/auth/useLogout";

/** What the subscription brings: the reasons to subscribe. */
const BENEFITS: { icon: LucideIcon; title: StringKey; description: StringKey }[] = [
  { icon: RefreshCw, title: "paywallBenefitSync", description: "paywallBenefitSyncDescription" },
  { icon: Sparkles, title: "paywallBenefitAi", description: "paywallBenefitAiDescription" },
  { icon: Users, title: "paywallBenefitTeam", description: "paywallBenefitTeamDescription" },
  {
    icon: CloudUpload,
    title: "paywallBenefitBackup",
    description: "paywallBenefitBackupDescription",
  },
];

/** Needs a session; someone who already has a subscription goes on to the app. */
export async function clientLoader() {
  await requireSignedIn();
  const subscription = await loadSubscription().catch(() => null);

  if (subscription?.premium) return redirect(paths.start);
  return null;
}

/**
 * Shown to a signed-in user without a subscription: the cloud account needs one. Subscribe
 * goes to Stripe Checkout, in the currency picked here (the prices come from Stripe; the backend
 * suggests the currency from the browser languages), which sends the user back here with
 * `?checkout=success` or
 * `?checkout=cancel`. Nothing here lets the user in unless the backend says the subscription
 * is there: after a payment the page waits for the Stripe webhook to have made it so.
 */
export default function Paywall() {
  const navigate = useNavigate();
  const logout = useLogout();
  const subscription = useQuery(subscriptionQuery);
  const prices = useQuery(billingPricesQuery);
  const [picked, setPicked] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const returned = checkoutReturn(searchParams);
  const confirmation = usePaymentConfirmation(returned === "success");

  const goIn = () => void navigate(paths.start, { replace: true });

  const check = useMutation({
    mutationFn: recheckSubscription,
    onSuccess: (answer) => {
      if (answer.premium) goIn();
    },
  });

  const currencies = prices.data?.prices.map((each) => each.currency) ?? [];
  // The backend suggests the currency of the browser languages; the user may pick another.
  const currency = chosenCurrency(prices.data, picked);
  // Written by the backend for the browser languages.
  const price = prices.data?.prices.find((each) => each.currency === currency)?.formatted ?? null;

  const checkout = useMutation({
    mutationFn: createCheckout,
    onSuccess: (url) => browser.open(url),
    onError: (error) => {
      // Already premium (paid in another tab, or in the apps): ask again and go in.
      if (error instanceof ApiError && error.isConflict) check.mutate();
      // Paid before in another currency: Stripe keeps them in that one.
      const locked = lockedCurrency(error);
      if (locked) setPicked(locked);
    },
  });
  const locked = lockedCurrency(checkout.error);

  const failed = check.isError || (subscription.isError && !check.isSuccess);
  const notYet = check.isSuccess && !check.data.premium;
  const checkoutFailed =
    checkout.isError &&
    !locked &&
    !(checkout.error instanceof ApiError && checkout.error.isConflict);
  // Leaving for Stripe: the button stays busy until the page is gone.
  const leaving = checkout.isPending || checkout.isSuccess;

  return (
    <AuthCard
      wide
      title={t("paywallTitle")}
      footer={
        <button
          type="button"
          className="text-link underline"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          {logout.isPending ? t("signingOut") : t("paywallSignOut")}
        </button>
      }
    >
      <div className="flex flex-col gap-2 text-center">
        <p className="text-sm text-text-light">{t("paywallDescription")}</p>
      </div>

      <ul className="grid gap-4 sm:grid-cols-2">
        {BENEFITS.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex items-start gap-3">
            <Icon size={20} className="mt-0.5 shrink-0 text-link" aria-hidden />
            <div className="flex flex-col">
              <span className="text-sm font-semibold">{t(title)}</span>
              <span className="text-sm text-text-light">{t(description)}</span>
            </div>
          </li>
        ))}
      </ul>

      {price && <p className="text-center text-lg font-semibold">{t("paywallPrice", { price })}</p>}

      {currencies.length > 1 && (
        <div role="group" aria-label={t("paywallCurrency")} className="flex justify-center gap-2">
          {currencies.map((each) => (
            <button
              key={each}
              type="button"
              aria-pressed={each === currency}
              disabled={leaving}
              onClick={() => {
                setPicked(each);
                checkout.reset();
              }}
              className={buttonClasses(
                each === currency ? "primary" : "secondary",
                "min-w-16 px-3 py-1 text-sm",
              )}
            >
              {each}
            </button>
          ))}
        </div>
      )}
      {locked && (
        <p role="status" className="text-center text-sm text-text-light">
          {t("paywallCurrencyLocked", { currency: locked })}
        </p>
      )}

      {confirmation === "waiting" && (
        <div className="flex items-center justify-center gap-2 text-sm">
          <Spinner label={t("paywallConfirming")} />
          <span aria-hidden>{t("paywallConfirming")}</span>
        </div>
      )}
      {confirmation === "slow" && !check.isSuccess && (
        <p role="status" className="text-center text-sm text-text-light">
          {t("paywallConfirmSlow")}
        </p>
      )}
      {returned === "cancel" && !checkout.isPending && (
        <p role="status" className="text-center text-sm text-text-light">
          {t("paywallCheckoutCancelled")}
        </p>
      )}
      {checkoutFailed && <FormError message={t("paywallCheckoutFailed")} />}

      {failed && (
        <div className="flex flex-col items-center gap-3">
          <FormError message={t("paywallCheckFailed")} />
          <Button variant="secondary" loading={check.isPending} onClick={() => check.mutate()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {notYet && !check.isPending && (
        <p role="status" className="text-center text-sm text-text-light">
          {t("paywallNotSubscribed")}
        </p>
      )}

      <Button
        loading={leaving}
        disabled={confirmation === "waiting"}
        onClick={() => checkout.mutate(currency ?? undefined)}
      >
        {price ? t("paywallSubscribeWithPrice", { price }) : t("paywallSubscribe")}
      </Button>

      <Button
        variant="secondary"
        loading={check.isPending}
        disabled={confirmation === "waiting"}
        onClick={() => check.mutate()}
      >
        {t("paywallCheckAgain")}
      </Button>

      <section className="flex flex-col gap-3 rounded-lg border border-card-border p-4">
        <h2 className="font-semibold">{t("paywallTryAppsTitle")}</h2>
        <p className="text-sm text-text-light">{t("paywallTryAppsDescription")}</p>
        <a
          href={APPS_DOWNLOAD_URL}
          target="_blank"
          rel="noreferrer"
          className={buttonClasses("secondary")}
        >
          <Download size={16} aria-hidden />
          {t("paywallDownloadApps")}
        </a>
      </section>
    </AuthCard>
  );
}

type Confirmation = "idle" | "waiting" | "slow";

/**
 * Back from a payment: asks the backend again every few seconds until the Stripe webhook has
 * made the account premium, then goes in. Gives up waiting after a while and says so; the user
 * can still check again.
 */
function usePaymentConfirmation(paid: boolean): Confirmation {
  const navigate = useNavigate();
  const [state, setState] = useState<Confirmation>(paid ? "waiting" : "idle");

  useEffect(() => {
    if (!paid) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
    // The wait ends on time even while a request hangs (offline, retries); a premium answer
    // that comes later still goes in.
    const slow = setTimeout(() => setState("slow"), CONFIRM_TIMEOUT_MS);

    const ask = async () => {
      const answer = await recheckSubscription().catch(() => null);
      if (stopped) return;

      if (answer?.premium) {
        void navigate(paths.start, { replace: true });
      } else if (Date.now() + CONFIRM_INTERVAL_MS > deadline) {
        clearTimeout(slow);
        setState("slow");
      } else {
        timer = setTimeout(() => void ask(), CONFIRM_INTERVAL_MS);
      }
    };

    void ask();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(slow);
    };
  }, [paid, navigate]);

  return state;
}
