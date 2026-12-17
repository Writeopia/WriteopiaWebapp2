import { useSearchParams } from "react-router";

import { t } from "~/core/i18n";
import { AuthCard } from "~/features/auth/components/AuthCard";

/**
 * Where Stripe sends the browser after a Checkout page opened from the desktop app
 * (`?checkout=success` or `cancel`). Public: the browser isn't signed in (the app keeps its
 * session to itself), and the app sees the payment on its own, so this page only sends the person
 * back. It asks nothing and proves nothing: only Stripe's webhook makes an account premium.
 */
export default function BackToApp() {
  const [params] = useSearchParams();
  const cancelled = params.get("checkout") === "cancel";

  return (
    <AuthCard
      title={t(cancelled ? "backToAppCancelledTitle" : "backToAppPaidTitle")}
      subtitle={t(cancelled ? "backToAppCancelledDescription" : "backToAppPaidDescription")}
    >
      <p className="text-center text-sm text-text-light">{t("backToAppClose")}</p>
    </AuthCard>
  );
}
