import type { Metadata } from "next";
import { PlaceholderPage } from "@/shared/components/shared";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return <PlaceholderPage title="Sign in" description="Sign-in is not available yet." />;
}
