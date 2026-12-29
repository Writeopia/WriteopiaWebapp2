import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { t } from "~/core/i18n";
import { Button, buttonClasses, Dialog } from "~/core/ui";
import {
  APP_STORE_SUBSCRIPTIONS,
  billingPaymentsQuery,
  type BillingSubscription,
  billingSubscriptionQuery,
  browser,
  createBillingPortal,
  GOOGLE_PLAY_SUBSCRIPTIONS,
} from "~/features/auth/billing";

import { LoadState, SettingsGroup } from "./parts";

/**
 * The subscription in the account settings, like SubscriptionSection.kt: its status, and the way
 * to manage it. Nothing once read with nobody paying (premium given by hand).
 */
export function SubscriptionGroup() {
  const subscription = useQuery(billingSubscriptionQuery);
  const [managing, setManaging] = useState(false);

  if (subscription.data && !subscription.data.source) return null;

  return (
    <SettingsGroup title={t("subscription")}>
      <LoadState
        isPending={subscription.isPending}
        // A failed refresh keeps what was read before.
        isError={subscription.isError && !subscription.data}
        failure={t("subscriptionLoadFailed")}
        onRetry={() => void subscription.refetch()}
      >
        {subscription.data && (
          <div className="flex flex-col items-start gap-3">
            <SubscriptionStatus subscription={subscription.data} />
            <Button variant="secondary" onClick={() => setManaging(true)}>
              {t("manageSubscription")}
            </Button>
          </div>
        )}
      </LoadState>
      {managing && subscription.data && (
        <ManageSubscriptionDialog
          subscription={subscription.data}
          onClose={() => setManaging(false)}
        />
      )}
    </SettingsGroup>
  );
}

const paidWithGooglePlay = (subscription: BillingSubscription) =>
  subscription.source === "google_play";

const paidWithAppStore = (subscription: BillingSubscription) =>
  subscription.source === "app_store";

/** The page of the store that charges the subscription; none when Stripe does. */
const storePage = (subscription: BillingSubscription) =>
  paidWithGooglePlay(subscription)
    ? GOOGLE_PLAY_SUBSCRIPTIONS
    : paidWithAppStore(subscription)
      ? APP_STORE_SUBSCRIPTIONS
      : undefined;

/** Active or cancelled, when it renews or ends, and whether Google Play or the App Store charges it. */
function SubscriptionStatus({ subscription }: { subscription: BillingSubscription }) {
  const day = subscription.periodEndText;

  return (
    <div className="text-sm text-on-bg">
      {subscription.renews && <p>{t("subscriptionActive")}</p>}
      {day && (
        <p>{t(subscription.renews ? "subscriptionRenewsOn" : "subscriptionEndsOn", { day })}</p>
      )}
      {paidWithGooglePlay(subscription) && <p>{t("subscriptionGooglePlay")}</p>}
      {paidWithAppStore(subscription) && <p>{t("subscriptionAppStore")}</p>}
    </div>
  );
}

/**
 * The status, the payments made, and "Manage payment": the page of whoever charges the
 * subscription, Google Play, the App Store or Stripe (cancel, change the card, see the invoices).
 */
function ManageSubscriptionDialog({
  subscription,
  onClose,
}: {
  subscription: BillingSubscription;
  onClose: () => void;
}) {
  const payments = useQuery(billingPaymentsQuery);
  const portal = useMutation({ mutationFn: createBillingPortal });
  const googlePlay = paidWithGooglePlay(subscription);
  const appStore = paidWithAppStore(subscription);
  const store = storePage(subscription);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("manageSubscription")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("close")}
          </Button>
          {store ? (
            <a
              href={store}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses()}
            >
              {t("managePayment")}
            </a>
          ) : (
            <Button
              loading={portal.isPending || portal.isSuccess}
              // On this call, not on the mutation: closed meanwhile, the page doesn't open.
              onClick={() => portal.mutate(undefined, { onSuccess: (url) => browser.open(url) })}
            >
              {t("managePayment")}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SubscriptionStatus subscription={subscription} />
        <SettingsGroup title={t("paymentHistory")}>
          <LoadState
            isPending={payments.isPending}
            isError={payments.isError && !payments.data}
            failure={t("paymentsLoadFailed")}
            onRetry={() => void payments.refetch()}
          >
            {payments.data && payments.data.length > 0 && (
              <ul className="max-h-60 overflow-y-auto text-sm text-on-bg">
                {payments.data.map((payment) => (
                  <li key={payment.id} className="flex justify-between gap-4 py-1">
                    <span>{payment.paidAtText}</span>
                    <span>{payment.amountText}</span>
                  </li>
                ))}
              </ul>
            )}
            {googlePlay ? (
              <p className="text-sm">{t("googlePlayPayments")}</p>
            ) : appStore ? (
              <p className="text-sm">{t("appStorePayments")}</p>
            ) : (
              payments.data?.length === 0 && <p className="text-sm">{t("noPayments")}</p>
            )}
          </LoadState>
        </SettingsGroup>
        {portal.isError && (
          <p role="alert" className="text-sm text-error">
            {t("managePaymentFailed")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
