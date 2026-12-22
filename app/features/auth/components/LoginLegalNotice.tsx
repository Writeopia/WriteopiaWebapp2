import { Fragment } from "react";

import { t } from "~/core/i18n";

export const privacyPolicyUrl = "https://writeopia.io/privacy";

type LoginLegalNoticeProps = {
  /** Shows the Terms of Service in the app's dialog. */
  onOpenTerms: () => void;
};

/**
 * "By continuing, you acknowledge that you have read and agree to our Terms of Service and
 * Privacy Policy": the Terms open in the app, the Privacy Policy on writeopia.io.
 */
export function LoginLegalNotice({ onOpenTerms }: LoginLegalNoticeProps) {
  // The sentence places {terms} and {privacy}, so a translation can put them where it needs.
  const parts = t("loginLegalNotice").split(/(\{terms\}|\{privacy\})/);

  return (
    <p className="mt-4 text-center text-xs text-text-lighter">
      {parts.map((part, index) => {
        if (part === "{terms}") {
          return (
            <button key={index} type="button" className="text-link underline" onClick={onOpenTerms}>
              {t("termsOfService")}
            </button>
          );
        }
        if (part === "{privacy}") {
          return (
            <a
              key={index}
              href={privacyPolicyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-link underline"
            >
              {t("privacyPolicy")}
            </a>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </p>
  );
}
