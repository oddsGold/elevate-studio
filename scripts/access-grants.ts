import { parseArgs } from "node:util";
import { prisma } from "@/server/db";
import { recordAudit, SCRIPT_ACTOR } from "@/server/modules/admin-audit";
import {
  GRANT_PLANS,
  grantAccess,
  listGrants,
  revokeAccess,
  type GrantPlan,
} from "@/server/modules/grants";
import { PLANS, type PlanId } from "@/shared/constants/plans";

const DAY_MS = 24 * 60 * 60 * 1000;

const USAGE = `Usage:
  pnpm access:grant <email> <${GRANT_PLANS.join("|")}> [--until YYYY-MM-DD] [--note "text"]
  pnpm access:revoke <email>
  pnpm access:list`;

function lastDayOf(endsAt: Date) {
  return new Date(endsAt.getTime() - 1).toISOString().slice(0, 10);
}

function planLabel(plan: string) {
  return plan === "UNLIMITED" ? "Unlimited" : (PLANS[plan as PlanId]?.name ?? plan);
}

function isGrantPlan(value: string | undefined): value is GrantPlan {
  return (GRANT_PLANS as readonly (string | undefined)[]).includes(value);
}

function untilOf(value: string | undefined) {
  if (!value) return null;
  const day = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid --until date: ${value}`);
  }
  return new Date(day.getTime() + DAY_MS);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { until: { type: "string" }, note: { type: "string" } },
  });
  const [command, email] = positionals;
  const plan = positionals[2]?.toUpperCase();

  if (command === "grant" && email && isGrantPlan(plan)) {
    const endsAt = untilOf(values.until);
    const result = await prisma.$transaction(async (db) => {
      const granted = await grantAccess({ email, plan, endsAt, note: values.note }, new Date(), db);
      await recordAudit(db, {
        actor: SCRIPT_ACTOR,
        action: "access.grant",
        target: granted.userId
          ? { type: "user", id: granted.userId, label: granted.grant.email }
          : undefined,
        reason: values.note?.trim() || null,
        details: {
          email: granted.grant.email,
          plan: planLabel(plan),
          until: endsAt ? lastDayOf(endsAt) : "No end",
          ...(granted.replaced && { replaced: "The earlier free access" }),
        },
      });
      return granted;
    });
    console.log(`Granted ${plan} to ${result.grant.email}`);
    if (result.replaced) console.log("The previous grant for this email was revoked.");
    if (!result.userId) console.log("No account yet: it applies once they sign up.");
    if (result.paidSubscription) {
      console.log("Warning: this user has a paid subscription. Cancel it to stop the charges.");
    }
    return;
  }

  if (command === "revoke" && email) {
    const grant = await prisma.$transaction(async (db) => {
      const revoked = await revokeAccess(email, {}, new Date(), db);
      const user = await db.user.findUnique({
        where: { email: revoked.email },
        select: { id: true },
      });
      await recordAudit(db, {
        actor: SCRIPT_ACTOR,
        action: "access.revoke",
        target: user ? { type: "user", id: user.id, label: revoked.email } : undefined,
        details: {
          email: revoked.email,
          plan: planLabel(revoked.unlimited ? "UNLIMITED" : revoked.planId),
          until: revoked.endsAt ? lastDayOf(revoked.endsAt) : "No end",
        },
      });
      return revoked;
    });
    console.log(`Revoked access for ${grant.email}`);
    return;
  }

  if (command === "list") {
    const grants = await listGrants();
    if (grants.length === 0) console.log("No grants.");
    for (const grant of grants) {
      const until = grant.endsAt ? ` until ${lastDayOf(grant.endsAt)}` : "";
      const account = grant.userId ? "" : " (no account yet)";
      const note = grant.note ? ` — ${grant.note}` : "";
      console.log(
        `${grant.state.padEnd(7)} ${grant.plan.padEnd(9)} ${grant.email}${until}${account}${note}`,
      );
    }
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
