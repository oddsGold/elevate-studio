import type { Metadata } from "next";
import { PlaceholderPage } from "@/shared/components/shared";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return <PlaceholderPage title="Admin" />;
}
