import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const platformRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const options = {
    metal: process.env.METAL_DIR ?? resolve(platformRoot, "../Elevate-Studio-Metal"),
    allowDirty: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--allow-dirty") options.allowDirty = true;
    else if (arg === "--metal" && argv[i + 1]) options.metal = resolve(argv[++i]);
    else
      throw new Error(
        `Unknown argument: ${arg}\nUsage: pnpm vendor:editor [--metal <path>] [--allow-dirty]`,
      );
  }
  return options;
}

function run(command, args, options) {
  execFileSync(command, args, { stdio: "inherit", ...options });
}

const { metal, allowDirty } = parseArgs(process.argv.slice(2));

if (!existsSync(join(metal, "vite.web.config.ts"))) {
  throw new Error(`${metal} is not an Elevate-Studio-Metal checkout (no vite.web.config.ts)`);
}

const tempDir = mkdtempSync(join(tmpdir(), "vendor-editor-"));
const metadataFile = join(tempDir, "build.json");

try {
  run(
    "node",
    [
      "--import",
      "tsx",
      "scripts/vendor-editor-metadata.ts",
      metal,
      metadataFile,
      allowDirty ? "--allow-dirty" : "--require-clean",
    ],
    { cwd: metal },
  );
  const { sha } = JSON.parse(readFileSync(metadataFile, "utf8"));

  run("pnpm", ["build:web"], {
    cwd: metal,
    env: {
      ...process.env,
      ELEVATE_BUILD_SHA: sha,
      ELEVATE_VENDOR_REAL_ONLY: "1",
      VITE_ELEVATE_TRANSPORT: "platform",
      VITE_CLOUD_BASE_URL: "",
    },
  });

  const destination = join(platformRoot, "public/editor");
  rmSync(destination, { recursive: true, force: true });
  cpSync(join(metal, "web-dist"), destination, { recursive: true });
  cpSync(metadataFile, join(destination, "build.json"));

  console.log(`Editor ${sha} copied to public/editor`);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
