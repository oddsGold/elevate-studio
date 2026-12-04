import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@admin/components/auth/SignInForm";
import { getAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const admin = await getAdmin();
  if (admin) redirect(admin.twoFactorEnabled ? "/" : "/two-factor/setup");

  const { reset } = await searchParams;
  return (
    <SignInForm notice={reset ? "Password updated. Sign in with your new password." : undefined} />
  );
}
