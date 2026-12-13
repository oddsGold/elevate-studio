"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "react-qr-code";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Input from "@admin/components/form/InputField";
import Button from "@admin/components/ui/button/Button";
import AuthHeading from "@admin/components/auth/AuthHeading";
import FormError from "@admin/components/auth/FormError";
import { authClient } from "@admin/lib/auth-client";
import { authErrorText } from "@admin/lib/auth-errors";

const passwordSchema = z.object({ password: z.string().min(1, "Enter your password") });
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, "The code has 6 digits") });

type Enrollment = { totpURI: string; backupCodes: string[] };

function setupKey(totpURI: string) {
  return new URL(totpURI).searchParams.get("secret") ?? "";
}

function PasswordStep({ onEnrolled }: { onEnrolled: (enrollment: Enrollment) => void }) {
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ password: string }>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { password: "" },
  });

  const onSubmit = async ({ password }: { password: string }) => {
    setError(null);
    const { data, error } = await authClient.twoFactor.enable({ password });
    if (error || !data || !("totpURI" in data) || !data.totpURI) {
      setError(authErrorText(error));
      return;
    }
    onEnrolled({ totpURI: data.totpURI, backupCodes: data.backupCodes ?? [] });
  };

  return (
    <>
      <AuthHeading
        step="Step 1 of 3 — confirm your password"
        title="Set up two-factor authentication"
        description="The admin panel needs a code from your phone at every sign-in. Confirm your password, then you will scan a QR code and save backup codes."
      />
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <FormError message={error} />
        <Input
          id="password"
          type="password"
          label="Password"
          autoComplete="current-password"
          {...register("password")}
          error={!!errors.password}
          errorMessage={errors.password?.message}
        />
        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? "Checking..." : "Continue"}
        </Button>
      </form>
    </>
  );
}

function ScanStep({ totpURI, onVerified }: { totpURI: string; onVerified: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    reset,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ code: string }>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: "" },
  });

  const onSubmit = async ({ code }: { code: string }) => {
    setError(null);
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    if (error) {
      setError(authErrorText(error));
      reset({ code: "" });
      return;
    }
    onVerified();
  };

  return (
    <>
      <AuthHeading
        step="Step 2 of 3 — connect your phone"
        title="Scan the QR code"
        description="Open Google Authenticator (or another authenticator app), tap +, scan the code and enter the 6 digits it shows."
      />
      <div className="mb-6 flex justify-center">
        <div className="rounded-xl bg-white p-4">
          <QRCode value={totpURI} size={176} />
        </div>
      </div>
      <p className="mb-6 text-center text-xs text-gray-500 dark:text-gray-400">
        Can&apos;t scan? Enter this setup key:
        <span className="mt-1 block font-mono text-sm break-all text-gray-800 dark:text-white/90">
          {setupKey(totpURI)}
        </span>
      </p>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <FormError message={error} />
        <Input
          id="code"
          label="Authentication code"
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          {...register("code")}
          error={!!errors.code}
          errorMessage={errors.code?.message}
        />
        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting ? "Checking..." : "Turn on"}
        </Button>
      </form>
    </>
  );
}

function BackupCodesStep({ backupCodes }: { backupCodes: string[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const text = backupCodes.join("\n");

  const download = () => {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "elevate-admin-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <AuthHeading
        step="Step 3 of 3 — save backup codes"
        title="Save your backup codes"
        description="If you lose your phone, sign in with one of these codes. Each code works once. They are shown only now."
      />
      <ul className="mb-6 grid grid-cols-2 gap-2 rounded-xl border border-gray-200 p-4 font-mono text-sm text-gray-800 dark:border-gray-800 dark:text-white/90">
        {backupCodes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="mb-6 flex gap-3">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={() => void navigator.clipboard.writeText(text)}
        >
          Copy
        </Button>
        <Button type="button" variant="outline" className="flex-1" onClick={download}>
          Download
        </Button>
      </div>
      <label className="mb-6 flex items-center gap-3 text-sm text-gray-700 dark:text-gray-400">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="h-4 w-4"
        />
        I saved the backup codes
      </label>
      <Button
        type="button"
        disabled={!saved || leaving}
        className="w-full"
        onClick={() => {
          setLeaving(true);
          router.replace("/");
          router.refresh();
        }}
      >
        {leaving ? "Opening..." : "Go to the admin panel"}
      </Button>
    </>
  );
}

export function TwoFactorSetup() {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [verified, setVerified] = useState(false);

  if (!enrollment) return <PasswordStep onEnrolled={setEnrollment} />;
  if (!verified)
    return <ScanStep totpURI={enrollment.totpURI} onVerified={() => setVerified(true)} />;
  return <BackupCodesStep backupCodes={enrollment.backupCodes} />;
}
