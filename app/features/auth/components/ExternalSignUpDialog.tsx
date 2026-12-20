import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { t } from "~/core/i18n";
import { Button, Dialog, TextField } from "~/core/ui";

import {
  type AppleLoginResult,
  type AppleSignUp,
  getLegalDocument,
  type GoogleLoginResult,
  type GoogleSignUp,
  type LegalDocumentType,
  loginWithApple,
  loginWithGoogle,
} from "../api";
import { isValidUsername } from "../password";
import { FormError } from "./AuthCard";
import { LegalDocumentDialog } from "./LegalDocumentDialog";
import { TermsAgreement } from "./TermsAgreement";

/** The first sign-in with Google or Apple of someone with no account yet, as the backend answered. */
export type ExternalSignUp =
  { provider: "google"; signUp: GoogleSignUp } | { provider: "apple"; signUp: AppleSignUp };

/** The token sent back to create the account; unique to this sign-in. */
function tokenOf(external: ExternalSignUp): string {
  return external.provider === "google" ? external.signUp.idToken : external.signUp.signUpToken;
}

type ExternalSignUpDialogProps = {
  /** The account to make; null keeps the dialog closed. */
  external: ExternalSignUp | null;
  onClose: () => void;
  /** The answer once the account exists (or the sign-in otherwise ends). */
  onResult: (result: GoogleLoginResult | AppleLoginResult) => void;
};

/** The first sign-in with Google or Apple: the username of the new account and the Terms. */
export function ExternalSignUpDialog({ external, onClose, onResult }: ExternalSignUpDialogProps) {
  return external ? (
    <SignUpForm key={tokenOf(external)} external={external} onClose={onClose} onResult={onResult} />
  ) : null;
}

function SignUpForm({
  external,
  onClose,
  onResult,
}: ExternalSignUpDialogProps & { external: ExternalSignUp }) {
  const { signUp } = external;
  const [username, setUsername] = useState(signUp.suggestedUsername);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [legalDocument, setLegalDocument] = useState<LegalDocumentType | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      // The version of the texts the user agreed to is the one served right now.
      const terms = await getLegalDocument("terms");
      const account = { username: username.trim(), acceptedLegalVersion: terms.version };
      return external.provider === "google"
        ? loginWithGoogle({ idToken: external.signUp.idToken, ...account })
        : loginWithApple({ signUpToken: external.signUp.signUpToken, ...account });
    },
    onSuccess: (result) => {
      if (result.kind !== "usernameTaken") onResult(result);
    },
  });

  const usernameTaken = create.data?.kind === "usernameTaken";
  const validUsername = isValidUsername(username.trim());
  const error = create.isError ? t("errorServer") : null;

  return (
    <>
      <Dialog
        open
        onClose={() => {
          if (!create.isPending) onClose();
        }}
        title={t("externalSignUpTitle")}
        actions={
          <>
            <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
              {t("cancel")}
            </Button>
            <Button
              loading={create.isPending}
              disabled={!termsAccepted || !validUsername}
              onClick={() => create.mutate()}
            >
              {t("createAccount")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm">{t("externalSignUpMessage", { email: signUp.email })}</p>
          <TextField
            label={t("username")}
            autoCapitalize="none"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            error={usernameTaken ? t("usernameTaken") : undefined}
          />
          <TermsAgreement
            accepted={termsAccepted}
            onAcceptedChange={setTermsAccepted}
            onOpenDocument={setLegalDocument}
          />
          <FormError message={error} />
        </div>
      </Dialog>
      <LegalDocumentDialog type={legalDocument} onClose={() => setLegalDocument(null)} />
    </>
  );
}
