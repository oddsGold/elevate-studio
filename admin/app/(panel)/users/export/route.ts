import { headers } from "next/headers";
import { prisma } from "@/server/db";
import { recordAudit, requestInfo } from "@/server/modules/admin-audit";
import {
  exportUsers,
  parseUserQuery,
  userQueryParams,
  usersCsv,
} from "@/server/modules/admin-users";
import { auditActor } from "@admin/server/actions";
import { can, getAdmin } from "@admin/server/session";

export async function GET(request: Request) {
  const admin = await getAdmin();
  if (!admin || !admin.twoFactorEnabled || !can(admin, "users.export")) {
    return new Response("Not found", { status: 404 });
  }

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = parseUserQuery(params);
  const users = await exportUsers(query);

  if (!admin.root) {
    const filterText = userQueryParams({
      ...query,
      sort: undefined,
      page: undefined,
      pageSize: undefined,
    }).toString();
    await recordAudit(prisma, {
      actor: auditActor(admin),
      action: "users.export",
      details: { filters: filterText || "none", rows: users.length },
      request: requestInfo(await headers()),
    });
  }

  const date = new Date().toISOString().slice(0, 10);
  return new Response(usersCsv(users), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="users-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
