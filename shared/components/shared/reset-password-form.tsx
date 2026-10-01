"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/shared/lib/auth-client";
import { authErrorMessage } from "@/shared/lib/auth-messages";
import { isPasswordTooShort, MIN_PASSWORD_LENGTH } from "@/shared/lib/validation";
import { FieldHint } from "./field-hint";
import { AuthNotice, type Notice } from "./auth-notice";
import { PasswordInput } from "./password-input";

export function ResetPasswordForm({ token, error }: { token?: string; error?: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(
    error || !token ? { kind: "error", text: authErrorMessage(error ?? "INVALID_TOKEN") } : null,
  );

  const tooShort = isPasswordTooShort(password);
  const mismatch = confirmation !== "" && !password.startsWith(confirmation);
  const canSubmit = password !== "" && confirmation === password && !tooShort;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canSubmit) return;
    setNotice(null);
    setPending(true);
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    if (error) {
      setPending(false);
      setNotice({ kind: "error", text: authErrorMessage(error.code, error.status) });
      return;
    }
    router.replace("/login?reset=1");
  }

  if (!token || error) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Reset your password</h1>
        <AuthNotice notice={notice} />
        <Link href="/forgot-password" className="self-start text-sm underline">
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Choose a new password</h1>
        <p className="text-muted mt-2 text-sm">
          You&apos;ll be signed out on other devices after changing it.
        </p>
      </div>

      <AuthNotice notice={notice} />

      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="password" className="text-sm font-medium">
            New password
          </label>
          <PasswordInput
            id="password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            invalid={tooShort}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {tooShort && <FieldHint error>At least {MIN_PASSWORD_LENGTH} characters.</FieldHint>}
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="confirmation" className="text-sm font-medium">
            Confirm new password
          </label>
          <PasswordInput
            id="confirmation"
            required
            minLength={MIN_PASSWORD_LENGTH}
            invalid={mismatch}
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          {mismatch && <FieldHint error>Passwords don&apos;t match.</FieldHint>}
        </div>
        <button
          type="submit"
          disabled={pending || !canSubmit}
          className="bg-foreground text-background rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60"
        >
          Save password
        </button>
      </form>
    </div>
  );
}
