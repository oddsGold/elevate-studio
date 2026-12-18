import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSwitches } from "@/server/modules/system";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Maintenance" };

export default async function MaintenancePage() {
  const { maintenance } = await getSwitches();
  if (!maintenance) redirect("/");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16 text-center">
      <p className="font-semibold">ElevateStudio</p>
      <h1 className="mt-6 text-3xl font-semibold">We&apos;ll be back soon</h1>
      <p className="text-muted mt-3">
        ElevateStudio is down for maintenance. Your projects and files are safe.
      </p>
      {maintenance.note && <p className="mt-6 text-sm">{maintenance.note}</p>}
    </main>
  );
}
