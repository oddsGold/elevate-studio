"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Input from "@admin/components/form/InputField";
import Button from "@admin/components/ui/button/Button";
import AuthHeading from "@admin/components/auth/AuthHeading";
import FormError from "@admin/components/auth/FormError";
import { authClient } from "@admin/lib/auth-client";
import { authErrorText } from "@admin/lib/auth-errors";

const forgotSchema = z.object({ email: z.email("Enter a valid email") });

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ email: string }>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = async ({ email }: { email: string }) => {
    setError(null);
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: "/reset-password",
    });
    if (error) {
      setError(authErrorText(error));
      return;
    }
    setSent(true);
  };

  return (
    <div>
      <AuthHeading
        title="Forgot password"
        description="Enter your admin email and we will send you a link to choose a new password."
      />
      {sent ? (
        <p className="border-success-500 bg-success-50 text-success-700 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-400 rounded-lg border px-4 py-3 text-sm">
          If this email belongs to an admin, a reset link is on its way. The link expires in 1 hour.
        </p>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
          <FormError message={error} />
          <Input
            id="email"
            type="email"
            label="Email"
            autoComplete="username"
            {...register("email")}
            error={!!errors.email}
            errorMessage={errors.email?.message}
          />
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Sending..." : "Send reset link"}
          </Button>
        </form>
      )}
      <Link
        href="/sign-in"
        className="mt-6 inline-block text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
      >
        Back to sign in
      </Link>
    </div>
  );
}
