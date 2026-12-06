import { parseArgs } from "node:util";
import { prisma } from "@/server/db";
import {
  grantAdmin,
  listAdmins,
  listRoles,
  revokeAdmin,
  roleByName,
} from "@/server/modules/admins";

const NO_PASSWORD_WARNING =
  'Warning: this account has no password yet (signs in with Google/Apple). Ask the person to set one with "Forgot password?" on the admin sign-in page.';

const USAGE = `Usage:
  pnpm admin:grant <email> --role <role name>
  pnpm admin:revoke <email>
  pnpm admin:list`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { role: { type: "string" } },
  });
  const [command, email] = positionals;

  if (command === "grant" && email && values.role) {
    const role = await roleByName(values.role).catch(async (error: unknown) => {
      const names = (await listRoles()).map(({ name }) => name).join(", ");
      throw new Error(`${error instanceof Error ? error.message : error}. Roles: ${names}.`);
    });
    const result = await grantAdmin(email, role.id);
    console.log(
      result.alreadyAdmin
        ? `${result.email} is an admin with the ${result.role} role.`
        : `${result.email} is now an admin with the ${result.role} role.`,
    );
    if (!result.emailVerified) {
      console.log(
        "Warning: the email is not verified yet, so the admin panel will not let them in.",
      );
    }
    if (!result.hasPassword) console.log(NO_PASSWORD_WARNING);
    return;
  }

  if (command === "revoke" && email) {
    const result = await revokeAdmin(email);
    console.log(
      result.wasAdmin
        ? `${result.email} is no longer an admin and was signed out of the admin panel.`
        : `${result.email} was not an admin.`,
    );
    return;
  }

  if (command === "list") {
    const admins = await listAdmins();
    if (admins.length === 0) console.log("No admins.");
    for (const admin of admins) {
      const notes = [
        admin.adminRole?.name ?? "no role",
        admin.twoFactorEnabled ? "2FA on" : "2FA not set up yet",
        ...(admin.emailVerified ? [] : ["email not verified"]),
        ...(admin.hasPassword ? [] : ["no password"]),
      ];
      console.log(`${admin.email} — ${notes.join(", ")}`);
    }
    if (admins.some((admin) => !admin.hasPassword)) console.log(NO_PASSWORD_WARNING);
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
