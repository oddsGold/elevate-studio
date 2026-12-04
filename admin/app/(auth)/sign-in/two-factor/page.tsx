import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TwoFactorForm } from "@admin/components/auth/TwoFactorForm";
import { getAdmin } from "@admin/server/session";

export const metadata: Metadata = { title: "Two-factor authentication" };

export default async function TwoFactorPage() {
  if (await getAdmin()) redirect("/");
  return <TwoFactorForm />;
}
