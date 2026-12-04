import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TwoFactorSetup } from "@admin/components/auth/TwoFactorSetup";
import { getAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Set up two-factor authentication" };

export default async function TwoFactorSetupPage() {
  const admin = await getAdmin();
  if (!admin) redirect("/sign-in");
  if (admin.twoFactorEnabled) redirect("/");
  return <TwoFactorSetup />;
}
