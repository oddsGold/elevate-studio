import { parseArgs } from "node:util";
import { prisma } from "@/server/db";
import {
  GRANT_PLANS,
  grantAccess,
  listGrants,
  revokeAccess,
  type GrantPlan,
} from "@/server/modules/grants";

const DAY_MS = 24 * 60 * 60 * 1000;

const USAGE = `Usage:
  pnpm access:grant <email> <${GRANT_PLANS.join("|")}> [--until YYYY-MM-DD] [--note "text"]
  pnpm access:revoke <email>
  pnpm access:list`;

function lastDayOf(endsAt: Date) {
  return new Date(endsAt.getTime() - 1).toISOString().slice(0, 10);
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
    const result = await grantAccess({
      email,
      plan,
      endsAt: untilOf(values.until),
      note: values.note,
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
    const grant = await revokeAccess(email);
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
