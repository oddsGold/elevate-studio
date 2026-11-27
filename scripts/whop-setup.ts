import { resetEnvKey, syncCatalog, variantEnvKey } from "@/server/modules/billing/catalog";
import { whopCatalogApi, whopClient, whopConfig } from "@/server/modules/billing/whop";

async function main() {
  const config = whopConfig();
  console.log(`Whop ${config.environment}, account ${config.accountId}`);

  const result = await syncCatalog(whopCatalogApi(whopClient(config)), config.accountId);
  const plans = [
    ...result.variants.map((variant) => ({ ...variant, key: variantEnvKey(variant) })),
    ...result.resets.map((reset) => ({ ...reset, key: resetEnvKey(reset.planId) })),
  ];

  console.log(`${result.createdProduct ? "Created" : "Found"} product ${result.productId}`);
  for (const plan of plans) {
    const action = plan.created ? "created" : "found";
    console.log(`  ${plan.key}: ${plan.variantId} (${action})`);
    for (const mismatch of plan.mismatches) console.log(`    Warning: ${mismatch}`);
  }

  console.log("\nSet these environment variables:");
  for (const plan of plans) console.log(`${plan.key}=${plan.variantId}`);

  if (plans.some((plan) => plan.mismatches.length > 0)) {
    console.log("\nSome plans differ from the config. Fix them in the Whop dashboard.");
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
