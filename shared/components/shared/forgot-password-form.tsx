"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { authClient } from "@/shared/lib/auth-client";
import { authErrorMessage } from "@/shared/lib/auth-messages";
import { isValidEmail } from "@/shared/lib/validation";
import { Captcha, captchaHeaders, type CaptchaHandle } from "./captcha";
import { EmailInput } from "./email-input";
import { AuthNotice, type Notice } from "./auth-notice";

type Props = {
  initialEmail?: string;
  captchaSiteKey?: string;
};

export function ForgotPasswordForm({ initialEmail = "", captchaSiteKey }: Props) {
  const [email, setEmail] = useState(initialEmail);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captcha = useRef<CaptchaHandle>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (captchaSiteKey && !captchaToken) {
      setNotice({ kind: "info", text: "Checking that you're human. Try again in a moment." });
      return;
    }
    setNotice(null);
    setPending(true);
    const { error } = await authClient.requestPasswordReset({
      email: email.trim(),
      redirectTo: "/reset-password",
      fetchOptions: captchaHeaders(captchaToken),
    });
    captcha.current?.reset();
    setPending(false);
    if (error) {
      setNotice({ kind: "error", text: authErrorMessage(error.code, error.status) });
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">Check your email</h1>
        <p className="text-muted text-sm">
          If an account exists for <span className="text-foreground font-medium">{email}</span>, we
          sent a link to reset the password. The link expires in 1 hour.
        </p>
        <Link href="/login" className="self-start text-sm underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Reset your password</h1>
        <p className="text-muted mt-2 text-sm">
          Enter your email and we&apos;ll send you a link to choose a new password.
        </p>
      </div>

      <AuthNotice notice={notice} />

      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <EmailInput value={email} onChange={setEmail} />
        </div>
        {captchaSiteKey && (
          <Captcha ref={captcha} siteKey={captchaSiteKey} onToken={setCaptchaToken} />
        )}
        <button
          type="submit"
          disabled={pending || !isValidEmail(email)}
          className="bg-foreground text-background rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60"
        >
          Send reset link
        </button>
      </form>

      <Link href="/login" className="text-muted hover:text-foreground text-sm">
        Back to sign in
      </Link>
    </div>
  );
}
