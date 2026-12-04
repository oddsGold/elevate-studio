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
import { authErrorText } from "@admin/lib/auth-errors";

const resetSchema = z
  .object({
    password: z.string().min(8, "Use at least 8 characters").max(128, "Use at most 128 characters"),
    confirm: z.string(),
  })
  .refine((values) => values.password === values.confirm, {
    path: ["confirm"],
    message: "The passwords do not match",
  });

type ResetValues = z.infer<typeof resetSchema>;

export function ResetPasswordForm({ token }: { token: string | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(
    token ? null : authErrorText({ code: "INVALID_TOKEN" }),
  );
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: "", confirm: "" },
  });

  const onSubmit = async ({ password }: ResetValues) => {
    if (!token) return;
    setError(null);
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    if (error) {
      setError(authErrorText(error));
      return;
    }
    router.replace("/sign-in?reset=1");
  };

  return (
    <div>
      <AuthHeading
        title="Choose a new password"
        description="The new password works for both the admin panel and the platform. You will be signed out everywhere."
      />
      {token ? (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
          <FormError message={error} />
          <Input
            id="password"
            type="password"
            label="New password"
            autoComplete="new-password"
            {...register("password")}
            error={!!errors.password}
            errorMessage={errors.password?.message}
          />
          <Input
            id="confirm"
            type="password"
            label="Repeat the password"
            autoComplete="new-password"
            {...register("confirm")}
            error={!!errors.confirm}
            errorMessage={errors.confirm?.message}
          />
          <Button type="submit" disabled={isSubmitting} className="w-full">
            {isSubmitting ? "Saving..." : "Save password"}
          </Button>
        </form>
      ) : (
        <div className="space-y-6">
          <FormError message={error} />
          <Link
            href="/forgot-password"
            className="bg-brand-500 shadow-theme-xs hover:bg-brand-600 flex w-full items-center justify-center rounded-lg px-5 py-3.5 text-sm text-white transition"
          >
            Request a new link
          </Link>
        </div>
      )}
    </div>
  );
}
