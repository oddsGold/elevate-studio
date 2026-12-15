import "server-only";
import { z } from "zod";

const schema = z.object({
  PLATFORM_URL: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(z.url().optional()),
  ADMIN_ROOT_TOTP_SECRET: z
    .string()
    .optional()
    .transform((value) => value || undefined)
    .pipe(
      z
        .string()
        .regex(
          /^[A-Z2-7]{32,}$/,
          "ADMIN_ROOT_TOTP_SECRET must come from pnpm --filter elevate-admin root:credentials",
        )
        .optional(),
    ),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid admin environment variables:\n${issues}`);
}

export const adminEnv = parsed.data;
