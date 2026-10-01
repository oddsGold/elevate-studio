import type { Metadata } from "next";
import { ResetPasswordForm } from "@/shared/components/shared";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { token, error } = await searchParams;

  return (
    <ResetPasswordForm
      token={typeof token === "string" ? token : undefined}
      error={typeof error === "string" ? error : undefined}
    />
  );
}
