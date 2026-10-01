import { SiteHeader } from "@/shared/components/shared";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-sm px-6 py-16">{children}</main>
    </>
  );
}
