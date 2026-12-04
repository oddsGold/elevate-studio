import { parseArgs } from "node:util";
import { prisma } from "@/server/db";
import { grantAdmin, listAdmins, revokeAdmin } from "@/server/modules/admins";

const NO_PASSWORD_WARNING =
  'Warning: this account has no password yet (signs in with Google/Apple). Ask the person to set one with "Forgot password?" on the admin sign-in page.';

const USAGE = `Usage:
  pnpm admin:grant <email>
  pnpm admin:revoke <email>
  pnpm admin:list`;

async function main() {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [command, email] = positionals;

  if (command === "grant" && email) {
    const result = await grantAdmin(email);
    console.log(
      result.alreadyAdmin
        ? `${result.email} is already an admin.`
        : `${result.email} is now an admin.`,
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
