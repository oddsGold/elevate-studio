import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const platformRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GITHUB_HOST_KEY =
  "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl";

function parseArgs(argv) {
  const options = {
    metal: process.env.METAL_DIR ?? resolve(platformRoot, "../Elevate-Studio-Metal"),
    allowDirty: false,
    fromGit: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--allow-dirty") options.allowDirty = true;
    else if (arg === "--from-git") options.fromGit = true;
    else if (arg === "--metal" && argv[i + 1]) options.metal = resolve(argv[++i]);
    else
      throw new Error(
        `Unknown argument: ${arg}\nUsage: pnpm vendor:editor [--metal <path>] [--allow-dirty] [--from-git]`,
      );
  }
  return options;
}

function run(command, args, options) {
  execFileSync(command, args, { stdio: "inherit", ...options });
}

function checkoutPinnedMetal(tempDir) {
  const { repository, commit } = JSON.parse(
    readFileSync(join(platformRoot, "editor.json"), "utf8"),
  );
  const env = { ...process.env };
  const deployKey = process.env.METAL_DEPLOY_KEY;
  if (deployKey) {
    const sshDir = join(tempDir, "ssh");
    mkdirSync(sshDir, { mode: 0o700 });
    const keyFile = join(sshDir, "id");
    const knownHosts = join(sshDir, "known_hosts");
    writeFileSync(keyFile, `${deployKey.replace(/\\n/g, "\n").trim()}\n`, { mode: 0o600 });
    writeFileSync(knownHosts, `${GITHUB_HOST_KEY}\n`);
    env.GIT_SSH_COMMAND = `ssh -i ${keyFile} -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${knownHosts}`;
  }

  const metal = join(tempDir, "metal");
  mkdirSync(metal);
  run("git", ["init", "--quiet"], { cwd: metal });
  run("git", ["remote", "add", "origin", repository], { cwd: metal });
  run("git", ["fetch", "--quiet", "--depth", "1", "origin", commit], { cwd: metal, env });
  run("git", ["-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"], {
    cwd: metal,
  });
  run("pnpm", ["--dir", metal, "install", "--frozen-lockfile"], {
    cwd: platformRoot,
    env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: "1" },
  });
  return metal;
}

const { metal: localMetal, allowDirty, fromGit } = parseArgs(process.argv.slice(2));
const tempDir = mkdtempSync(join(tmpdir(), "vendor-editor-"));
const metadataFile = join(tempDir, "build.json");

try {
  const metal = fromGit ? checkoutPinnedMetal(tempDir) : localMetal;
  if (!existsSync(join(metal, "vite.web.config.ts"))) {
    throw new Error(`${metal} is not an Elevate-Studio-Metal checkout (no vite.web.config.ts)`);
  }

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

  run("pnpm", ["--dir", metal, "build:web"], {
    cwd: platformRoot,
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
