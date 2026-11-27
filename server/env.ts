import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const whopPlan = optional.pipe(
  z.string().startsWith("plan_", "Whop plan ids start with plan_").optional(),
);

const WHOP_PLAN_KEYS = [
  "WHOP_PLAN_PLUS_MONTH",
  "WHOP_PLAN_PLUS_YEAR",
  "WHOP_PLAN_PRO_MONTH",
  "WHOP_PLAN_PRO_YEAR",
  "WHOP_PLAN_MAX_MONTH",
  "WHOP_PLAN_MAX_YEAR",
  "WHOP_PLAN_PLUS_MONTH_NO_TRIAL",
  "WHOP_PLAN_PLUS_YEAR_NO_TRIAL",
  "WHOP_PLAN_PRO_MONTH_NO_TRIAL",
  "WHOP_PLAN_PRO_YEAR_NO_TRIAL",
  "WHOP_PLAN_MAX_MONTH_NO_TRIAL",
  "WHOP_PLAN_MAX_YEAR_NO_TRIAL",
  "WHOP_PLAN_RESET_PLUS",
  "WHOP_PLAN_RESET_PRO",
  "WHOP_PLAN_RESET_MAX",
] as const;

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.url(),
    BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    BETTER_AUTH_URL: z.url(),
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    APPLE_CLIENT_ID: optional,
    APPLE_CLIENT_SECRET: optional,
    APPLE_APP_BUNDLE_IDENTIFIER: optional,
    TURNSTILE_SITE_KEY: optional,
    TURNSTILE_SECRET_KEY: optional,
    BILLING_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    WHOP_API_KEY: optional,
    WHOP_ENVIRONMENT: optional.pipe(z.enum(["sandbox", "production"]).optional()),
    WHOP_ACCOUNT_ID: optional.pipe(
      z.string().startsWith("biz_", "WHOP_ACCOUNT_ID must start with biz_").optional(),
    ),
    WHOP_WEBHOOK_SECRET: optional,
    WHOP_PLAN_PLUS_MONTH: whopPlan,
    WHOP_PLAN_PLUS_YEAR: whopPlan,
    WHOP_PLAN_PRO_MONTH: whopPlan,
    WHOP_PLAN_PRO_YEAR: whopPlan,
    WHOP_PLAN_MAX_MONTH: whopPlan,
    WHOP_PLAN_MAX_YEAR: whopPlan,
    WHOP_PLAN_PLUS_MONTH_NO_TRIAL: whopPlan,
    WHOP_PLAN_PLUS_YEAR_NO_TRIAL: whopPlan,
    WHOP_PLAN_PRO_MONTH_NO_TRIAL: whopPlan,
    WHOP_PLAN_PRO_YEAR_NO_TRIAL: whopPlan,
    WHOP_PLAN_MAX_MONTH_NO_TRIAL: whopPlan,
    WHOP_PLAN_MAX_YEAR_NO_TRIAL: whopPlan,
    WHOP_PLAN_RESET_PLUS: whopPlan,
    WHOP_PLAN_RESET_PRO: whopPlan,
    WHOP_PLAN_RESET_MAX: whopPlan,
    RESEND_API_KEY: optional,
    EMAIL_FROM: z.string().default("ElevateStudio <no-reply@localhost>"),
    R2_ENDPOINT: optional.pipe(z.url().optional()),
    R2_ACCESS_KEY_ID: optional,
    R2_SECRET_ACCESS_KEY: optional,
    R2_BUCKET: optional,
    PROCESSING_HMAC_SECRET: optional.pipe(
      z.string().min(32, "PROCESSING_HMAC_SECRET must be at least 32 characters").optional(),
    ),
    MEDIA_WORKER_URL: optional.pipe(z.url().optional()),
    RUNPOD_API_KEY: optional,
    RUNPOD_ENDPOINT_ID: optional,
    CRON_SECRET: optional.pipe(
      z.string().min(32, "CRON_SECRET must be at least 32 characters").optional(),
    ),
    SERVICE_ACCOUNT_ID: optional,
    SERVICE_ACCOUNT_EMAIL: optional.pipe(z.email().toLowerCase().optional()),
    SERVICE_ACCOUNT_PASSWORD_HASH: optional.pipe(
      z
        .string()
        .regex(
          /^[0-9a-f]{32}:[0-9a-f]{128}$/,
          "SERVICE_ACCOUNT_PASSWORD_HASH must come from pnpm service-account:hash",
        )
        .optional(),
    ),
  })
  .refine((value) => Boolean(value.TURNSTILE_SITE_KEY) === Boolean(value.TURNSTILE_SECRET_KEY), {
    path: ["TURNSTILE_SECRET_KEY"],
    message: "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together",
  })
  .refine((value) => !value.MEDIA_WORKER_URL || Boolean(value.PROCESSING_HMAC_SECRET), {
    path: ["PROCESSING_HMAC_SECRET"],
    message: "MEDIA_WORKER_URL needs PROCESSING_HMAC_SECRET",
  })
  .refine((value) => Boolean(value.RUNPOD_API_KEY) === Boolean(value.RUNPOD_ENDPOINT_ID), {
    path: ["RUNPOD_ENDPOINT_ID"],
    message: "RUNPOD_API_KEY and RUNPOD_ENDPOINT_ID must be set together",
  })
  .refine((value) => !value.RUNPOD_API_KEY || Boolean(value.PROCESSING_HMAC_SECRET), {
    path: ["PROCESSING_HMAC_SECRET"],
    message: "RUNPOD_API_KEY needs PROCESSING_HMAC_SECRET",
  })
  .refine(
    (value) =>
      new Set(
        [
          value.SERVICE_ACCOUNT_ID,
          value.SERVICE_ACCOUNT_EMAIL,
          value.SERVICE_ACCOUNT_PASSWORD_HASH,
        ].map(Boolean),
      ).size === 1,
    {
      path: ["SERVICE_ACCOUNT_ID"],
      message:
        "SERVICE_ACCOUNT_ID, SERVICE_ACCOUNT_EMAIL and SERVICE_ACCOUNT_PASSWORD_HASH must be set together",
    },
  )
  .refine(
    (value) =>
      new Set([value.WHOP_API_KEY, value.WHOP_ENVIRONMENT, value.WHOP_ACCOUNT_ID].map(Boolean))
        .size === 1,
    {
      path: ["WHOP_API_KEY"],
      message: "WHOP_API_KEY, WHOP_ENVIRONMENT and WHOP_ACCOUNT_ID must be set together",
    },
  )
  .refine(
    (value) =>
      !value.BILLING_ENABLED ||
      (Boolean(value.WHOP_API_KEY) &&
        Boolean(value.WHOP_WEBHOOK_SECRET) &&
        WHOP_PLAN_KEYS.every((key) => Boolean(value[key]))),
    {
      path: ["BILLING_ENABLED"],
      message: `BILLING_ENABLED needs WHOP_API_KEY, WHOP_WEBHOOK_SECRET and ${WHOP_PLAN_KEYS.join(", ")}`,
    },
  )
  .refine(
    (value) =>
      new Set(
        [
          value.R2_ENDPOINT,
          value.R2_ACCESS_KEY_ID,
          value.R2_SECRET_ACCESS_KEY,
          value.R2_BUCKET,
        ].map(Boolean),
      ).size === 1,
    {
      path: ["R2_ENDPOINT"],
      message:
        "R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET must be set together",
    },
  );

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment variables:\n${issues}`);
}

export const env = parsed.data;
