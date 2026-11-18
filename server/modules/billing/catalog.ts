import {
  BILLING,
  PLAN_IDS,
  PLANS,
  yearlyPriceMicroUsd,
  type PlanId,
} from "@/shared/constants/plans";

export const BILLING_INTERVALS = ["MONTH", "YEAR"] as const;

export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const CATALOG_PRODUCT = {
  title: "ElevateStudio",
  description: "Cloud video editor with an AI editing pipeline.",
  metadata: { elevate_catalog: "studio" },
} as const;

const BILLING_PERIOD_DAYS: Record<BillingInterval, number> = { MONTH: 30, YEAR: 365 };
const INTERVAL_TITLES: Record<BillingInterval, string> = { MONTH: "Monthly", YEAR: "Yearly" };
const CATALOG_VISIBILITY = "quick_link";
const USD = 1_000_000;

export type CatalogVariant = {
  planId: PlanId;
  interval: BillingInterval;
  title: string;
  price: number;
  billingPeriodDays: number;
  trialDays: number;
};

export function catalogVariants(): CatalogVariant[] {
  return PLAN_IDS.flatMap((planId) =>
    BILLING_INTERVALS.map((interval) => {
      const plan = PLANS[planId];
      const priceMicroUsd =
        interval === "MONTH" ? plan.monthlyPriceMicroUsd : yearlyPriceMicroUsd(plan);
      return {
        planId,
        interval,
        title: `${plan.name} · ${INTERVAL_TITLES[interval]}`,
        price: priceMicroUsd / USD,
        billingPeriodDays: BILLING_PERIOD_DAYS[interval],
        trialDays: BILLING.trialDays,
      };
    }),
  );
}

type Metadata = Record<string, unknown> | null;

export type CatalogProduct = { id: string; metadata: Metadata };

export type CatalogRemoteVariant = {
  id: string;
  metadata: Metadata;
  currency: string;
  initial_price: number;
  renewal_price: number;
  billing_period: number | null;
  trial_period_days: number | null;
};

export type CatalogApi = {
  listProducts(accountId: string): AsyncIterable<CatalogProduct>;
  createProduct(body: {
    account_id: string;
    title: string;
    description: string;
    visibility: string;
    send_welcome_message: boolean;
    metadata: Record<string, string>;
  }): Promise<CatalogProduct>;
  listVariants(accountId: string, productId: string): AsyncIterable<CatalogRemoteVariant>;
  createVariant(body: {
    account_id: string;
    product_id: string;
    title: string;
    billing_type: "renewal";
    release_method: "buy_now";
    currency: "usd";
    initial_price: number;
    renewal_price: number;
    billing_period: number;
    trial_period_days: number;
    unlimited_stock: boolean;
    visibility: string;
    metadata: Record<string, string>;
  }): Promise<CatalogRemoteVariant>;
};

export type CatalogVariantResult = {
  planId: PlanId;
  interval: BillingInterval;
  variantId: string;
  created: boolean;
  mismatches: string[];
};

export type CatalogResult = {
  productId: string;
  createdProduct: boolean;
  variants: CatalogVariantResult[];
};

export function variantEnvKey(planId: PlanId, interval: BillingInterval) {
  return `WHOP_PLAN_${planId}_${interval}` as const;
}

function sameMetadata(metadata: Metadata, expected: Record<string, string>) {
  return Object.entries(expected).every(([key, value]) => metadata?.[key] === value);
}

function variantMetadata(variant: CatalogVariant) {
  return { elevate_plan: variant.planId, elevate_interval: variant.interval };
}

function mismatchesOf(remote: CatalogRemoteVariant, expected: CatalogVariant) {
  const checks: [string, unknown, unknown][] = [
    ["currency", remote.currency.toLowerCase(), "usd"],
    ["initial_price", remote.initial_price, expected.price],
    ["renewal_price", remote.renewal_price, expected.price],
    ["billing_period", remote.billing_period, expected.billingPeriodDays],
    ["trial_period_days", remote.trial_period_days ?? 0, expected.trialDays],
  ];
  return checks
    .filter(([, actual, wanted]) => actual !== wanted)
    .map(([field, actual, wanted]) => `${field} is ${String(actual)}, expected ${String(wanted)}`);
}

async function findFirst<T>(items: AsyncIterable<T>, match: (item: T) => boolean) {
  for await (const item of items) {
    if (match(item)) return item;
  }
  return null;
}

export async function syncCatalog(api: CatalogApi, accountId: string): Promise<CatalogResult> {
  const existingProduct = await findFirst(api.listProducts(accountId), (product) =>
    sameMetadata(product.metadata, CATALOG_PRODUCT.metadata),
  );
  const product =
    existingProduct ??
    (await api.createProduct({
      account_id: accountId,
      title: CATALOG_PRODUCT.title,
      description: CATALOG_PRODUCT.description,
      visibility: CATALOG_VISIBILITY,
      send_welcome_message: false,
      metadata: { ...CATALOG_PRODUCT.metadata },
    }));

  const remoteVariants: CatalogRemoteVariant[] = [];
  if (existingProduct) {
    for await (const variant of api.listVariants(accountId, product.id)) {
      remoteVariants.push(variant);
    }
  }

  const variants: CatalogVariantResult[] = [];
  for (const expected of catalogVariants()) {
    const metadata = variantMetadata(expected);
    const remote = remoteVariants.find((variant) => sameMetadata(variant.metadata, metadata));
    if (remote) {
      variants.push({
        planId: expected.planId,
        interval: expected.interval,
        variantId: remote.id,
        created: false,
        mismatches: mismatchesOf(remote, expected),
      });
      continue;
    }

    const created = await api.createVariant({
      account_id: accountId,
      product_id: product.id,
      title: expected.title,
      billing_type: "renewal",
      release_method: "buy_now",
      currency: "usd",
      initial_price: expected.price,
      renewal_price: expected.price,
      billing_period: expected.billingPeriodDays,
      trial_period_days: expected.trialDays,
      unlimited_stock: true,
      visibility: CATALOG_VISIBILITY,
      metadata,
    });
    variants.push({
      planId: expected.planId,
      interval: expected.interval,
      variantId: created.id,
      created: true,
      mismatches: mismatchesOf(created, expected),
    });
  }

  return { productId: product.id, createdProduct: !existingProduct, variants };
}
