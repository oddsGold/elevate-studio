"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { authClient } from "@/shared/lib/auth-client";
import { authErrorMessage } from "@/shared/lib/auth-messages";
import { isEditorUrl } from "@/shared/lib/editor-url";
import { isPasswordTooShort, isValidEmail, MIN_PASSWORD_LENGTH } from "@/shared/lib/validation";
import { Captcha, captchaHeaders, type CaptchaHandle } from "./captcha";
import { EmailInput } from "./email-input";
import { FieldHint } from "./field-hint";
import { AuthNotice, type Notice } from "./auth-notice";
import { PasswordInput } from "./password-input";
import { AppleIcon, GoogleIcon } from "./provider-icons";

type Mode = "login" | "signup";
type Provider = "google" | "apple";

type Props = {
  mode: Mode;
  callbackUrl: string;
  providers: Record<Provider, boolean>;
  captchaSiteKey?: string;
  initialNotice?: Notice | null;
};

const PROVIDERS: { id: Provider; name: string; Icon: typeof GoogleIcon }[] = [
  { id: "google", name: "Google", Icon: GoogleIcon },
  { id: "apple", name: "Apple", Icon: AppleIcon },
];

const TABS: { mode: Mode; label: string; path: string }[] = [
  { mode: "login", label: "Sign in", path: "/login" },
  { mode: "signup", label: "Create account", path: "/signup" },
];

export function AuthForm({
  mode,
  callbackUrl,
  providers,
  captchaSiteKey,
  initialNotice = null,
}: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<{ email: string; what: "verify" | "link" } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(initialNotice);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captcha = useRef<CaptchaHandle>(null);
  const router = useRouter();

  const passwordTooShort = mode === "signup" && isPasswordTooShort(password);
  const canSubmit = isValidEmail(email) && password !== "" && !passwordTooShort;

  const query = `?callbackUrl=${encodeURIComponent(callbackUrl)}`;
  const returnUrl = `/login${query}`;

  function fail(error: { code?: string; status?: number }) {
    setPending(false);
    setNotice({ kind: "error", text: authErrorMessage(error.code, error.status) });
  }

  function captchaPending() {
    if (!captchaSiteKey || captchaToken) return false;
    setNotice({ kind: "info", text: "Checking that you're human. Try again in a moment." });
    return true;
  }

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (captchaPending()) return;
    setNotice(null);
    setPending(true);
    const { error } = await authClient.signIn.email({
      email: email.trim(),
      password,
      fetchOptions: captchaHeaders(captchaToken),
    });
    captcha.current?.reset();
    if (error) return fail(error);
    if (isEditorUrl(callbackUrl)) window.location.replace(callbackUrl);
    else router.replace(callbackUrl);
  }

  async function signUp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (captchaPending()) return;
    setNotice(null);
    setPending(true);
    const { error } = await authClient.signUp.email({
      email: email.trim(),
      password,
      name: "",
      callbackURL: returnUrl,
      fetchOptions: captchaHeaders(captchaToken),
    });
    captcha.current?.reset();
    if (error) return fail(error);
    setPending(false);
    setSentTo({ email: email.trim(), what: "verify" });
  }

  async function sendSignInLink() {
    if (!isValidEmail(email)) {
      setNotice({ kind: "error", text: "Enter your email above first." });
      return;
    }
    if (captchaPending()) return;
    setNotice(null);
    setPending(true);
    const { error } = await authClient.signIn.magicLink({
      email: email.trim(),
      callbackURL: callbackUrl,
      errorCallbackURL: returnUrl,
      fetchOptions: captchaHeaders(captchaToken),
    });
    captcha.current?.reset();
    if (error) return fail(error);
    setPending(false);
    setSentTo({ email: email.trim(), what: "link" });
  }

  async function signInWithProvider(provider: Provider, name: string) {
    if (!providers[provider]) {
      setNotice({ kind: "error", text: `${name} sign-in is not available yet.` });
      return;
    }
    setNotice(null);
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: callbackUrl,
      errorCallbackURL: returnUrl,
    });
    if (error) fail(error);
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">Check your email</h1>
        <p className="text-muted text-sm">
          {sentTo.what === "verify"
            ? "We sent a confirmation link to "
            : "We sent a sign-in link to "}
          <span className="text-foreground font-medium">{sentTo.email}</span>.{" "}
          {sentTo.what === "verify"
            ? "Open it to finish creating your account."
            : "The link expires in 15 minutes."}
        </p>
        <button
          type="button"
          className="self-start text-sm underline"
          onClick={() => setSentTo(null)}
        >
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="border-border flex gap-6 border-b text-sm">
        {TABS.map((tab) => (
          <Link
            key={tab.mode}
            href={`${tab.path}${query}`}
            aria-current={tab.mode === mode ? "page" : undefined}
            className={
              tab.mode === mode
                ? "border-foreground -mb-px border-b-2 pb-2 font-medium"
                : "text-muted hover:text-foreground pb-2"
            }
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <AuthNotice notice={notice} />

      <form onSubmit={mode === "login" ? signIn : signUp} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <EmailInput value={email} onChange={setEmail} />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium">
              Password
            </label>
            {mode === "login" && (
              <Link
                href={`/forgot-password${email ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                className="text-muted hover:text-foreground text-sm"
              >
                Forgot password?
              </Link>
            )}
          </div>
          <PasswordInput
            id="password"
            required
            minLength={mode === "signup" ? MIN_PASSWORD_LENGTH : undefined}
            invalid={passwordTooShort}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {passwordTooShort && (
            <FieldHint error>At least {MIN_PASSWORD_LENGTH} characters.</FieldHint>
          )}
        </div>

        {captchaSiteKey && (
          <Captcha ref={captcha} siteKey={captchaSiteKey} onToken={setCaptchaToken} />
        )}

        <button
          type="submit"
          disabled={pending || !canSubmit}
          className="bg-foreground text-background rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60"
        >
          {mode === "login" ? "Sign in" : "Create account"}
        </button>

        {mode === "login" && (
          <button
            type="button"
            onClick={sendSignInLink}
            disabled={pending}
            className="text-muted hover:text-foreground text-sm disabled:opacity-60"
          >
            Email me a sign-in link instead
          </button>
        )}
      </form>

      <div className="flex flex-col gap-4">
        <div className="text-muted flex items-center gap-3 text-xs">
          <span className="bg-border h-px flex-1" />
          or
          <span className="bg-border h-px flex-1" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {PROVIDERS.map(({ id, name, Icon }) => (
            <button
              key={id}
              type="button"
              aria-label={`Continue with ${name}`}
              onClick={() => signInWithProvider(id, name)}
              className="border-border hover:bg-foreground/5 flex items-center justify-center gap-2 rounded-md border px-4 py-2 text-sm font-medium"
            >
              <Icon className="size-4" />
              {name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
