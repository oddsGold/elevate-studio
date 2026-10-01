import type { Metadata } from "next";
import { captchaSiteKey } from "@/server/auth";
import { ForgotPasswordForm } from "@/shared/components/shared";

export const metadata: Metadata = { title: "Reset password" };

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  const { email } = await searchParams;

  return (
    <ForgotPasswordForm
      initialEmail={typeof email === "string" ? email : ""}
      captchaSiteKey={captchaSiteKey}
    />
  );
}
