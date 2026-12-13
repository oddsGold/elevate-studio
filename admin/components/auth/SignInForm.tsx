"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { z } from "zod";
import Input from "@admin/components/form/InputField";
import Button from "@admin/components/ui/button/Button";
import AuthHeading from "@admin/components/auth/AuthHeading";
import FormError from "@admin/components/auth/FormError";
import { authClient } from "@admin/lib/auth-client";
import { authErrorText } from "@admin/lib/auth-errors";

const signInSchema = z.object({
  email: z.email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});

type SignInValues = z.infer<typeof signInSchema>;

export function SignInForm({ notice }: { notice?: string }) {
  const router = useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: SignInValues) => {
    setError(null);
    const { data, error } = await authClient.signIn.email(values);
    if (error) {
      setError(authErrorText(error));
      return;
    }
    setLeaving(true);
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
      router.push("/sign-in/two-factor");
      return;
    }
    router.replace("/");
    router.refresh();
  };

  return (
    <div>
      <AuthHeading title="Sign In" description="Enter your email and password to sign in." />
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        {notice && (
          <p className="border-success-500 bg-success-50 text-success-700 dark:border-success-500/30 dark:bg-success-500/15 dark:text-success-400 rounded-lg border px-4 py-3 text-sm">
            {notice}
          </p>
        )}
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
        <div className="relative">
          <Input
            id="password"
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            {...register("password")}
            error={!!errors.password}
            errorMessage={errors.password?.message}
          />
          <button
            type="button"
            aria-label={showPassword ? "Hide password" : "Show password"}
            onClick={() => setShowPassword(!showPassword)}
            className="absolute top-[22px] right-3 -translate-y-1/2 text-gray-500 dark:text-gray-400"
          >
            {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
        <div className="flex justify-end">
          <Link
            href="/forgot-password"
            className="text-brand-500 hover:text-brand-600 dark:text-brand-400 text-sm"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={isSubmitting || leaving} className="w-full">
          {isSubmitting || leaving ? "Signing in..." : "Sign in"}
        </Button>
      </form>
    </div>
  );
}
