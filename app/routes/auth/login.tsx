import { useMutation } from "@tanstack/react-query";
import { Lock, Mail } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";

import { t } from "~/core/i18n";
import { Button, PasswordField, TextField } from "~/core/ui";
import {
  type AppleLoginResult,
  type GoogleLoginResult,
  login,
  type LoginResult,
  loginWithApple,
  loginWithGoogle,
} from "~/features/auth/api";
import {
  type AppleCredential,
  appleServicesId,
  AppleSignInButton,
} from "~/features/auth/components/AppleSignInButton";
import { AuthCard, FormError } from "~/features/auth/components/AuthCard";
import {
  type ExternalSignUp,
  ExternalSignUpDialog,
} from "~/features/auth/components/ExternalSignUpDialog";
import {
  GoogleSignInButton,
  googleWebClientId,
} from "~/features/auth/components/GoogleSignInButton";
import { LegalDocumentDialog } from "~/features/auth/components/LegalDocumentDialog";
import { LoginLegalNotice } from "~/features/auth/components/LoginLegalNotice";
import { paths, setSessionUser } from "~/features/auth/session";

export default function Login() {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");

  const [externalSignUp, setExternalSignUp] = useState<ExternalSignUp | null>(null);
  const [googleFailed, setGoogleFailed] = useState(false);
  const [appleFailed, setAppleFailed] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  /** The answer of a password, Google or Apple sign-in. */
  const onResult = (result: LoginResult | GoogleLoginResult | AppleLoginResult) => {
    switch (result.kind) {
      case "signedIn":
        setSessionUser(result.user);
        void navigate(paths.start, { replace: true });
        break;
      // Only a password sign-in: Google and Apple have already verified the email.
      case "unconfirmed":
        void navigate(paths.confirmEmail, { state: { email: result.user.email } });
        break;
      case "deletionPending":
        void navigate(paths.accountDeletionStarted, { replace: true });
        break;
      // The first sign-in with Google or Apple is answered from the mutation that knows which.
      case "signUpRequired":
      case "invalidCredentials":
      case "usernameTaken":
        break;
    }
  };

  const signIn = useMutation({
    mutationFn: () => login(identifier.trim(), password),
    onSuccess: onResult,
  });

  const googleSignIn = useMutation({
    mutationFn: (idToken: string) => loginWithGoogle({ idToken }),
    onMutate: () => setGoogleFailed(false),
    onSuccess: (result) => {
      if (result.kind === "signUpRequired") {
        setExternalSignUp({ provider: "google", signUp: result.signUp });
      } else onResult(result);
    },
  });

  const appleSignIn = useMutation({
    mutationFn: (credential: AppleCredential) => loginWithApple(credential),
    onSuccess: (result) => {
      if (result.kind === "signUpRequired") {
        setExternalSignUp({ provider: "apple", signUp: result.signUp });
      } else onResult(result);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    signIn.mutate();
  };

  const error = signIn.isError
    ? t("errorServer")
    : signIn.data?.kind === "invalidCredentials"
      ? t("loginFailed")
      : googleFailed || googleSignIn.isError || googleSignIn.data?.kind === "invalidCredentials"
        ? t("googleSignInFailed")
        : appleFailed || appleSignIn.isError || appleSignIn.data?.kind === "invalidCredentials"
          ? t("appleSignInFailed")
          : null;

  return (
    <AuthCard
      title={t("startNow")}
      subtitle={t("signInToAccount")}
      footer={
        <>
          {t("noAccountYet")}{" "}
          <Link to={paths.register} className="text-link underline">
            {t("createAccount")}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField
          label={t("emailOrUsername")}
          leading={<Mail size={16} aria-hidden />}
          autoComplete="username"
          autoCapitalize="none"
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
        />
        <PasswordField
          label={t("password")}
          leading={<Lock size={16} aria-hidden />}
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Link to={paths.forgotPassword} className="self-end text-sm text-link underline">
          {t("forgotPassword")}
        </Link>
        <FormError message={error} />
        <Button
          type="submit"
          loading={signIn.isPending}
          disabled={identifier.trim() === "" || password === ""}
        >
          {t("signIn")}
        </Button>
      </form>

      {(Boolean(appleServicesId) || Boolean(googleWebClientId)) && (
        <div className="mt-4 flex flex-col items-center gap-4">
          <div className="flex w-full items-center gap-3 text-sm text-text-lighter">
            <span className="h-px flex-1 bg-divider" />
            {t("orContinueWith")}
            <span className="h-px flex-1 bg-divider" />
          </div>
          {/* Apple first, at least as prominent as Google (App Store guideline 4.8, as in the apps). */}
          <AppleSignInButton
            loading={appleSignIn.isPending}
            onCredential={(credential) => {
              // The error shown is the latest sign-in's.
              setAppleFailed(false);
              setGoogleFailed(false);
              googleSignIn.reset();
              appleSignIn.mutate(credential);
            }}
            onError={() => setAppleFailed(true)}
          />
          <GoogleSignInButton
            onCredential={(idToken) => {
              setAppleFailed(false);
              appleSignIn.reset();
              googleSignIn.mutate(idToken);
            }}
            onError={() => setGoogleFailed(true)}
          />
        </div>
      )}

      <LoginLegalNotice onOpenTerms={() => setTermsOpen(true)} />
      <LegalDocumentDialog type={termsOpen ? "terms" : null} onClose={() => setTermsOpen(false)} />

      <ExternalSignUpDialog
        external={externalSignUp}
        onClose={() => setExternalSignUp(null)}
        onResult={(result) => {
          setExternalSignUp(null);
          onResult(result);
        }}
      />
    </AuthCard>
  );
}
