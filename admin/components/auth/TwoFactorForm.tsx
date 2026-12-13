"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Input from "@admin/components/form/InputField";
import Button from "@admin/components/ui/button/Button";
import AuthHeading from "@admin/components/auth/AuthHeading";
import FormError from "@admin/components/auth/FormError";
import { authClient } from "@admin/lib/auth-client";
import { authErrorText, isExpiredSignIn } from "@admin/lib/auth-errors";

const codeSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "The code has 6 digits"),
});

const backupSchema = z.object({
  code: z.string().trim().min(1, "Enter a backup code"),
});

type CodeValues = { code: string };

export function TwoFactorForm() {
  const router = useRouter();
  const [useBackup, setUseBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const {
    register,
    reset,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CodeValues>({
    resolver: zodResolver(useBackup ? backupSchema : codeSchema),
    defaultValues: { code: "" },
  });

  const onSubmit = async ({ code }: CodeValues) => {
    if (leaving) return;
    setError(null);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code: code.trim() })
      : await authClient.twoFactor.verifyTotp({ code });
    if (error) {
      setError(authErrorText(error));
      setExpired(isExpiredSignIn(error));
      reset({ code: "" });
      return;
    }
    setLeaving(true);
    router.replace("/");
    router.refresh();
  };

  const toggleMode = () => {
    setUseBackup(!useBackup);
    setError(null);
    reset({ code: "" });
  };

  return (
    <div>
      <AuthHeading
        title="Two-factor authentication"
        description={
          useBackup
            ? "Enter one of your backup codes. Each code works only once."
            : "Enter the 6-digit code from your authenticator app."
        }
      />
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <FormError message={error} />
        {expired ? (
          <Link
            href="/sign-in"
            className="bg-brand-500 shadow-theme-xs hover:bg-brand-600 flex w-full items-center justify-center rounded-lg px-5 py-3.5 text-sm text-white transition"
          >
            Back to sign in
          </Link>
        ) : (
          <>
            <Input
              key={useBackup ? "backup" : "code"}
              id="code"
              label={useBackup ? "Backup code" : "Authentication code"}
              inputMode={useBackup ? "text" : "numeric"}
              maxLength={useBackup ? 32 : 6}
              autoComplete="one-time-code"
              autoFocus
              disabled={leaving}
              {...register("code", {
                onChange: (event) => {
                  if (!useBackup && /^\d{6}$/.test(event.target.value)) {
                    void handleSubmit(onSubmit)();
                  }
                },
              })}
              error={!!errors.code}
              errorMessage={errors.code?.message}
            />
            <Button type="submit" disabled={isSubmitting || leaving} className="w-full">
              {leaving ? "Signing in..." : isSubmitting ? "Checking..." : "Verify"}
            </Button>
          </>
        )}
      </form>
      <div className="mt-6 flex items-center justify-between text-sm">
        {!expired && !leaving && (
          <button
            type="button"
            onClick={toggleMode}
            className="text-brand-500 hover:text-brand-600 dark:text-brand-400"
          >
            {useBackup ? "Use the authenticator app" : "Use a backup code"}
          </button>
        )}
        <Link
          href="/sign-in"
          className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
        >
          Back
        </Link>
      </div>
    </div>
  );
}
