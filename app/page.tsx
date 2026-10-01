import Link from "next/link";
import { getSession } from "@/server/session";
import { AppShell, PlaceholderPage, SiteHeader } from "@/shared/components/shared";

export default async function HomePage() {
  const session = await getSession();

  if (session) {
    return (
      <AppShell email={session.user.email}>
        <PlaceholderPage title="Home" />
      </AppShell>
    );
  }

  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-6 py-24">
        <h1 className="text-4xl font-semibold">ElevateStudio</h1>
        <p className="text-muted mt-4 max-w-xl">
          Upload a video, pick an editing style, get a finished edit in minutes.
        </p>
        <div className="mt-8 flex gap-4">
          <Link href="/signup" className="bg-foreground text-background rounded-md px-4 py-2">
            Sign up
          </Link>
          <Link href="/login" className="border-border rounded-md border px-4 py-2">
            Sign in
          </Link>
        </div>
      </main>
    </>
  );
}
