import { prisma } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function AdminHomePage() {
  const users = await prisma.user.count();

  return (
    <main className="p-8">
      <h1 className="text-ui-xl font-strong">Elevate Studio Admin</h1>
      <p className="text-ui-lg text-muted">Users: {users}</p>
    </main>
  );
}
