import { describe, expect, it } from "vitest";
import {
  catalogResets,
  catalogVariants,
  syncCatalog,
  type CatalogApi,
  type CatalogProduct,
  type CatalogRemoteVariant,
  type CatalogVariant,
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
        renewal_price: body.renewal_price ?? 0,
        billing_period: body.billing_period ?? null,
        trial_period_days: body.trial_period_days ?? null,
      };
    },
  };

  return { api, created };
}

function remoteVariant(expected: CatalogVariant): CatalogRemoteVariant {
  const metadata = { elevate_plan: expected.planId, elevate_interval: expected.interval };
  return {
    id: `plan_${expected.planId}_${expected.interval}${expected.trial ? "" : "_NO_TRIAL"}`,
    metadata: expected.trial ? metadata : { ...metadata, elevate_trial: "none" },
    currency: "usd",
    initial_price: 0,
    renewal_price: expected.price,
    billing_period: expected.billingPeriodDays,
    trial_period_days: expected.trialDays || null,
  };
}

const RESET_REMOTE: CatalogRemoteVariant[] = catalogResets().map((reset) => ({
  id: `plan_RESET_${reset.planId}`,
  metadata: { elevate_plan: reset.planId, elevate_purpose: "usage_reset" },
  currency: "usd",
  initial_price: reset.price,
  renewal_price: 0,
  billing_period: null,
  trial_period_days: null,
}));
const ALL_REMOTE = [...catalogVariants().map(remoteVariant), ...RESET_REMOTE];
const TRIAL_REMOTE = catalogVariants()
  .filter((variant) => variant.trial)
  .map(remoteVariant);

const STUDIO = { id: "prod_studio", metadata: { elevate_catalog: "studio" } };

describe("catalogVariants", () => {
  it("lists every plan monthly and yearly, with a trial and without", () => {
    expect(
      catalogVariants().map((v) => [
        v.planId,
        v.interval,
        v.price,
        v.billingPeriodDays,
        v.trialDays,
        v.title,
      ]),
    ).toEqual([
      ["PLUS", "MONTH", 62.5, 30, 7, "Plus · Monthly"],
      ["PLUS", "YEAR", 625, 365, 7, "Plus · Yearly"],
      ["PRO", "MONTH", 125, 30, 7, "Pro · Monthly"],
      ["PRO", "YEAR", 1250, 365, 7, "Pro · Yearly"],
      ["MAX", "MONTH", 250, 30, 7, "Max · Monthly"],
      ["MAX", "YEAR", 2500, 365, 7, "Max · Yearly"],
      ["PLUS", "MONTH", 62.5, 30, 0, "Plus · Monthly · No trial"],
      ["PLUS", "YEAR", 625, 365, 0, "Plus · Yearly · No trial"],
      ["PRO", "MONTH", 125, 30, 0, "Pro · Monthly · No trial"],
      ["PRO", "YEAR", 1250, 365, 0, "Pro · Yearly · No trial"],
      ["MAX", "MONTH", 250, 30, 0, "Max · Monthly · No trial"],
      ["MAX", "YEAR", 2500, 365, 0, "Max · Yearly · No trial"],
    ]);
  });

  it("keeps variant titles within the Whop limit of 30 characters", () => {
    for (const variant of [...catalogVariants(), ...catalogResets()]) {
      expect(variant.title.length).toBeLessThanOrEqual(30);
    }
  });
});

describe("catalogResets", () => {
  it("prices a usage reset at a quarter of the monthly price plus 60%", () => {
    expect(catalogResets().map((reset) => [reset.planId, reset.price, reset.title])).toEqual([
      ["PLUS", 25, "Plus · Usage reset"],
      ["PRO", 50, "Pro · Usage reset"],
      ["MAX", 100, "Max · Usage reset"],
    ]);
  });
});

describe("syncCatalog", () => {
  it("creates the product and twelve hidden-from-store renewal plans on an empty account", async () => {
    const { api, created } = fakeApi();

    const result = await syncCatalog(api, ACCOUNT);

    expect(result.createdProduct).toBe(true);
    expect(created.products).toHaveLength(1);
    expect(created.variants).toHaveLength(15);
    expect(created.variants[0]).toMatchObject({
      account_id: ACCOUNT,
      product_id: result.productId,
      billing_type: "renewal",
      release_method: "buy_now",
      currency: "usd",
      initial_price: 0,
      renewal_price: 62.5,
      billing_period: 30,
      trial_period_days: 7,
      visibility: "quick_link",
      metadata: { elevate_plan: "PLUS", elevate_interval: "MONTH" },
    });
    expect(created.variants[6]).toMatchObject({
      title: "Plus · Monthly · No trial",
      trial_period_days: 0,
      metadata: { elevate_plan: "PLUS", elevate_interval: "MONTH", elevate_trial: "none" },
    });
    expect(created.variants[12]).toEqual({
      account_id: ACCOUNT,
      product_id: result.productId,
      title: "Plus · Usage reset",
      billing_type: "one_time",
      release_method: "buy_now",
      currency: "usd",
      initial_price: 25,
      unlimited_stock: true,
      visibility: "quick_link",
      metadata: { elevate_plan: "PLUS", elevate_purpose: "usage_reset" },
    });
    expect(
      [...result.variants, ...result.resets].every(
        (variant) => variant.created && variant.mismatches.length === 0,
      ),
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
      result.variants.find((v) => v.planId === "MAX" && v.interval === "YEAR" && v.trial)
        ?.variantId,
    ).toBe("plan_MAX_YEAR");
    expect(
      result.variants.find((v) => v.planId === "MAX" && v.interval === "YEAR" && !v.trial)
        ?.variantId,
    ).toBe("plan_MAX_YEAR_NO_TRIAL");
    expect(result.resets.map((reset) => [reset.planId, reset.variantId, reset.created])).toEqual([
      ["PLUS", "plan_RESET_PLUS", false],
      ["PRO", "plan_RESET_PRO", false],
      ["MAX", "plan_RESET_MAX", false],
    ]);
  });

  it("adds the usage resets next to the existing plans", async () => {
    const { api, created } = fakeApi([STUDIO], catalogVariants().map(remoteVariant));

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants.map((v) => [v.billing_type, v.initial_price, v.metadata])).toEqual([
      ["one_time", 25, { elevate_plan: "PLUS", elevate_purpose: "usage_reset" }],
      ["one_time", 50, { elevate_plan: "PRO", elevate_purpose: "usage_reset" }],
      ["one_time", 100, { elevate_plan: "MAX", elevate_purpose: "usage_reset" }],
    ]);
    expect(result.variants.every((v) => !v.created)).toBe(true);
  });

  it("reports a usage reset whose price differs from the config", async () => {
    const changed = ALL_REMOTE.map((variant) =>
      variant.id === "plan_RESET_PRO" ? { ...variant, initial_price: 45 } : variant,
    );
    const { api, created } = fakeApi([STUDIO], changed);

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants).toHaveLength(0);
    expect(result.resets.find((r) => r.planId === "PRO")?.mismatches).toEqual([
      "initial_price is 45, expected 50",
    ]);
  });

  it("adds the plans without a trial next to the existing trial plans", async () => {
    const { api, created } = fakeApi([STUDIO], [...TRIAL_REMOTE, ...RESET_REMOTE]);

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants).toHaveLength(6);
    expect(created.variants.every((v) => v.metadata.elevate_trial === "none")).toBe(true);
    expect(result.variants.filter((v) => v.trial).every((v) => !v.created)).toBe(true);
    expect(result.variants.every((v) => v.mismatches.length === 0)).toBe(true);
  });

  it("adds only the missing plans", async () => {
    const { api, created } = fakeApi([STUDIO], [...ALL_REMOTE.slice(0, 10), ...RESET_REMOTE]);

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants.map((v) => v.metadata)).toEqual([
      { elevate_plan: "MAX", elevate_interval: "MONTH", elevate_trial: "none" },
      { elevate_plan: "MAX", elevate_interval: "YEAR", elevate_trial: "none" },
    ]);
    expect(result.variants.filter((v) => v.created)).toHaveLength(2);
  });

  it("reports a plan whose price or trial differs from the config instead of changing it", async () => {
    const changed = ALL_REMOTE.map((variant) =>
      variant.id === "plan_PRO_MONTH"
        ? { ...variant, initial_price: 125, renewal_price: 99, trial_period_days: null }
        : variant,
    );
    const { api, created } = fakeApi([STUDIO], changed);

    const result = await syncCatalog(api, ACCOUNT);

    expect(created.variants).toHaveLength(0);
    expect(result.variants.find((v) => v.variantId === "plan_PRO_MONTH")?.mismatches).toEqual([
      "initial_price is 125, expected 0",
      "renewal_price is 99, expected 125",
      "trial_period_days is 0, expected 7",
    ]);
  });
});
