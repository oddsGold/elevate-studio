import { syncCatalog, variantEnvKey } from "@/server/modules/billing/catalog";
import { whopCatalogApi, whopClient, whopConfig } from "@/server/modules/billing/whop";

async function main() {
  const config = whopConfig();
  console.log(`Whop ${config.environment}, account ${config.accountId}`);

  const result = await syncCatalog(whopCatalogApi(whopClient(config)), config.accountId);

  console.log(`${result.createdProduct ? "Created" : "Found"} product ${result.productId}`);
  for (const variant of result.variants) {
    const action = variant.created ? "created" : "found";
    console.log(`  ${variant.planId} ${variant.interval}: ${variant.variantId} (${action})`);
    for (const mismatch of variant.mismatches) console.log(`    Warning: ${mismatch}`);
  }

  console.log("\nSet these environment variables:");
  for (const variant of result.variants) {
    console.log(`${variantEnvKey(variant.planId, variant.interval)}=${variant.variantId}`);
  }

  if (result.variants.some((variant) => variant.mismatches.length > 0)) {
    console.log("\nSome plans differ from the config. Fix them in the Whop dashboard.");
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
