import { describe, expect, it } from "vitest";
import {
  catalogVariants,
  syncCatalog,
  type CatalogApi,
  type CatalogProduct,
  type CatalogRemoteVariant,
} from "./catalog";

const ACCOUNT = "biz_test";

function fakeApi(products: CatalogProduct[] = [], variants: CatalogRemoteVariant[] = []) {
  const created = {
    products: [] as unknown[],
    variants: [] as Parameters<CatalogApi["createVariant"]>[0][],
  };
  let nextId = 1;

  const api: CatalogApi = {
    async *listProducts() {
      yield* products;
    },
    async createProduct(body) {
      created.products.push(body);
      return { id: `prod_new${nextId++}`, metadata: body.metadata };
    },
    async *listVariants() {
      yield* variants;
    },
    async createVariant(body) {
      created.variants.push(body);
      return {
        id: `plan_new${nextId++}`,
        metadata: body.metadata,
        currency: body.currency,
        initial_price: body.initial_price,
        renewal_price: body.renewal_price,
        billing_period: body.billing_period,
        trial_period_days: body.trial_period_days,
      };
    },
  };

  return { api, created };
}

function remoteVariant(
  planId: string,
  interval: string,
  overrides: Partial<CatalogRemoteVariant> = {},
): CatalogRemoteVariant {
  const expected = catalogVariants().find(
    (variant) => variant.planId === planId && variant.interval === interval,
  )!;
  return {
    id: `plan_${planId}_${interval}`,
    metadata: { elevate_plan: planId, elevate_interval: interval },
    currency: "usd",
    initial_price: expected.price,
    renewal_price: expected.price,
    billing_period: expected.billingPeriodDays,
    trial_period_days: expected.trialDays,
    ...overrides,
  };
}

const ALL_REMOTE = catalogVariants().map((variant) =>
  remoteVariant(variant.planId, variant.interval),
);

const STUDIO = { id: "prod_studio", metadata: { elevate_catalog: "studio" } };

describe("catalogVariants", () => {
  it("lists every plan monthly and yearly with the prices, periods and trial", () => {
    expect(
      catalogVariants().map((v) => [
        v.planId,
        v.interval,
        v.price,
        v.billingPeriodDays,
        v.trialDays,
      ]),
    ).toEqual([
      ["PLUS", "MONTH", 62.5, 30, 7],
      ["PLUS", "YEAR", 625, 365, 7],
      ["PRO", "MONTH", 125, 30, 7],
      ["PRO", "YEAR", 1250, 365, 7],
      ["MAX", "MONTH", 250, 30, 7],
      ["MAX", "YEAR", 2500, 365, 7],
    ]);
  });

  it("keeps variant titles within the Whop limit of 30 characters", () => {
    for (const variant of catalogVariants()) expect(variant.title.length).toBeLessThanOrEqual(30);
  });
});

describe("syncCatalog", () => {
  it("creates the product and six hidden-from-store renewal plans on an empty account", async () => {
    const { api, created } = fakeApi();

    const result = await syncCatalog(api, ACCOUNT);

    expect(result.createdProduct).toBe(true);
    expect(created.products).toHaveLength(1);
    expect(created.variants).toHaveLength(6);
    expect(created.variants[0]).toMatchObject({
      account_id: ACCOUNT,
      product_id: result.productId,
      billing_type: "renewal",
      release_method: "buy_now",
      currency: "usd",
      initial_price: 62.5,
      renewal_price: 62.5,
      billing_period: 30,
      trial_period_days: 7,
      visibility: "quick_link",
      metadata: { elevate_plan: "PLUS", elevate_interval: "MONTH" },
    });
    expect(
      result.variants.every((variant) => variant.created && variant.mismatches.length === 0),
    ).toBe(true);
  });

  it("reuses the product and plans it made before", async () => {
    const { api, created } = fakeApi([{ id: "prod_other", metadata: null }, STUDIO], ALL_REMOTE);

    const result = await syncCatalog(api, ACCOUNT);

    expect(result.productId).toBe("prod_studio");
    expect(result.createdProduct).toBe(false);
    expect(created.products).toHaveLength(0);
    expect(created.variants).toHaveLength(0);
    expect(
      result.variants.find((v) => v.planId === "MAX" && v.interval === "YEAR")?.variantId,
    ).toBe("plan_MAX_YEAR");
  });

  it("adds only the missing plans", async () => {
    const { api, created } = fakeApi([STUDIO], ALL_REMOTE.slice(0, 4));

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants.map((v) => v.metadata)).toEqual([
      { elevate_plan: "MAX", elevate_interval: "MONTH" },
      { elevate_plan: "MAX", elevate_interval: "YEAR" },
    ]);
    expect(result.variants.filter((v) => v.created)).toHaveLength(2);
  });

  it("reports a plan whose price or trial differs from the config instead of changing it", async () => {
    const changed = ALL_REMOTE.map((variant) =>
      variant.id === "plan_PRO_MONTH"
        ? { ...variant, renewal_price: 99, trial_period_days: null }
        : variant,
    );
    const { api, created } = fakeApi([STUDIO], changed);

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants).toHaveLength(0);
    expect(result.variants.find((v) => v.variantId === "plan_PRO_MONTH")?.mismatches).toEqual([
      "renewal_price is 99, expected 125",
      "trial_period_days is 0, expected 7",
    ]);
  });
});
