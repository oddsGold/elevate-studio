import { createHmac } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const USAGE = `Media worker bench (staging)

  node --env-file=<secrets> scripts/media-bench.mjs upload <name> <file>
  node --env-file=<secrets> scripts/media-bench.mjs start --bench <id> --file <name=key>... [--machine m]... [--method m]... [--rounds n]
  node --env-file=<secrets> scripts/media-bench.mjs results --bench <id> [--out file.json]
  node --env-file=<secrets> scripts/media-bench.mjs outputs --bench <id> --out <dir>
  node --env-file=<secrets> scripts/media-bench.mjs runpod-endpoints [--image <ref>]

Machines: standard-1, standard-2, standard-4 (Cloudflare),
          runpod-4v, runpod-8v, runpod-16v (Runpod serverless CPU, cpu5c).
          The Runpod endpoints are made in the console once (see runpodEndpoints);
          runpod-endpoints points their template at an image.

Methods: full, seek, keyframe (thumbnails + waveform), proxy (proxy + audio copy),
         proxy3 (high, medium, low + audio copy from one ffmpeg run),
         proxy3-separate (one run per level, then the audio copy).
         Levels the source already fits under are skipped.

Env: PROCESSING_HMAC_SECRET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
     R2_ENDPOINT, R2_BUCKET, MEDIA_WORKER_URL (defaults below),
     RUNPOD_API_KEY for Runpod machines.`;

const DEFAULTS = {
  R2_ENDPOINT: "https://92e8f6812d941797bb3e784f097bbda3.r2.cloudflarestorage.com",
  R2_BUCKET: "elevate-staging",
  MEDIA_WORKER_URL: "https://elevate-media-worker-staging.matthew-92e.workers.dev",
};
const MACHINES = ["standard-1", "standard-2", "standard-4"];
const RUNPOD_MACHINES = { "runpod-4v": 4, "runpod-8v": 8, "runpod-16v": 16 };
const RUNPOD_IMAGE = "ghcr.io/elevate-studio-dev/elevate-media-worker-runpod:develop";
const RUNPOD_REGISTRY_AUTH = "ghcr-elevate";
const RUNPOD_TEMPLATE = "elevate-bench";
const THUMBNAIL_METHODS = ["full", "seek", "keyframe"];
const PROXY_METHODS = ["proxy3", "proxy3-separate"];
const PROXY_LEVELS = ["high", "medium", "low"];
const METHODS = [...THUMBNAIL_METHODS, "proxy", ...PROXY_METHODS];
const OUTPUTS = {
  full: [{ name: "full", ext: "jpg", type: "image/jpeg" }],
  seek: [{ name: "seek", ext: "jpg", type: "image/jpeg" }],
  keyframe: [{ name: "keyframe", ext: "jpg", type: "image/jpeg" }],
  proxy: [
    { name: "proxy", ext: "mp4", type: "video/mp4" },
    { name: "audio", ext: "m4a", type: "audio/mp4", audio: true },
  ],
  ...Object.fromEntries(
    PROXY_METHODS.map((method) => [
      method,
      [
        ...PROXY_LEVELS.map((level) => ({
          name: `${method}-${level}`,
          ext: "mp4",
          type: "video/mp4",
          level,
        })),
        { name: `${method}-audio`, ext: "m4a", type: "audio/mp4", audio: true },
      ],
    ]),
  ),
};
const LINK_TTL_SECONDS = 6 * 60 * 60;

const setting = (name) => {
  const value = process.env[name] || DEFAULTS[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const storage = () =>
  new S3Client({
    region: "auto",
    endpoint: setting("R2_ENDPOINT"),
    credentials: {
      accessKeyId: setting("R2_ACCESS_KEY_ID"),
      secretAccessKey: setting("R2_SECRET_ACCESS_KEY"),
    },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

const outputKey = (bench, machine, file, output) =>
  `bench/${bench}/${machine}/${file}-${output.name}.${output.ext}`;

async function worker(path, payload) {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", setting("PROCESSING_HMAC_SECRET"))
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const response = await fetch(new URL(path, setting("MEDIA_WORKER_URL")), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-elevate-timestamp": timestamp,
      "x-elevate-signature": signature,
    },
    body,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function runpod(path, { method = "GET", body, api = "https://rest.runpod.io/v1" } = {}) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${setting("RUNPOD_API_KEY").trim()}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`Runpod ${method} ${path} answered ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const runpodEndpointName = (machine) => `elevate-bench-${RUNPOD_MACHINES[machine]}v`;

// Runpod's REST API makes GPU endpoints even when asked for CPU, so the three
// CPU endpoints are made once in the console from the elevate-bench template:
// CPU, 5 GHz, Compute-Optimized, 4 / 8 / 16 vCPUs, 3 max workers, FlashBoot,
// 10800 s execution timeout. This command points the template at an image
// and checks that the endpoints are there.
async function runpodEndpoints({ image = RUNPOD_IMAGE }) {
  const auths = await runpod("/containerregistryauth");
  const auth = auths.find((a) => a.name === RUNPOD_REGISTRY_AUTH);
  if (!auth) throw new Error(`Registry credentials ${RUNPOD_REGISTRY_AUTH} are not in Runpod`);
  const templateBody = {
    name: RUNPOD_TEMPLATE,
    imageName: image,
    containerRegistryAuthId: auth.id,
    containerDiskInGb: 50,
  };
  const templates = await runpod("/templates");
  let template = templates.find((t) => t.name === RUNPOD_TEMPLATE);
  template = template
    ? await runpod(`/templates/${template.id}`, { method: "PATCH", body: templateBody })
    : await runpod("/templates", {
        method: "POST",
        body: { ...templateBody, category: "CPU", isServerless: true },
      });
  console.log(`template ${template.name} (${template.id}): ${template.imageName}`);
  const endpoints = await runpod("/endpoints");
  for (const machine of Object.keys(RUNPOD_MACHINES)) {
    const name = runpodEndpointName(machine);
    const endpoint = endpoints.find((e) => e.name === name);
    if (!endpoint) console.log(`${machine}: no endpoint ${name}; make it in the Runpod console`);
    else if (endpoint.gpuTypeIds?.length) console.log(`${machine}: ${name} is a GPU endpoint`);
    else if (endpoint.templateId !== template.id)
      console.log(`${machine}: ${name} uses another template`);
    else console.log(`${machine}: endpoint ${name} (${endpoint.id})`);
  }
}

async function runpodEndpointIds() {
  const endpoints = await runpod("/endpoints");
  return Object.fromEntries(
    Object.keys(RUNPOD_MACHINES).map((machine) => [
      machine,
      endpoints.find((e) => e.name === runpodEndpointName(machine))?.id,
    ]),
  );
}

const runpodResultsKey = (bench, machine, file) => `bench/${bench}/${machine}/${file}-results.json`;

async function upload(name, file) {
  const key = `bench/files/${name}${extname(file).toLowerCase()}`;
  await storage().send(
    new PutObjectCommand({ Bucket: setting("R2_BUCKET"), Key: key, Body: await readFile(file) }),
  );
  console.log(`${basename(file)} → ${key}`);
}

async function start({ bench, file: files, machine, method, rounds }) {
  if (!bench || !files?.length) throw new Error(USAGE);
  const machines = machine?.length ? machine : MACHINES;
  const unknownMachines = machines.filter((m) => !MACHINES.includes(m) && !RUNPOD_MACHINES[m]);
  if (unknownMachines.length) throw new Error(`Unknown machine: ${unknownMachines.join(", ")}`);
  const endpointIds = machines.some((m) => RUNPOD_MACHINES[m]) ? await runpodEndpointIds() : {};
  const methods = method?.length ? method : THUMBNAIL_METHODS;
  const unknown = methods.filter((m) => !METHODS.includes(m));
  if (unknown.length) throw new Error(`Unknown method: ${unknown.join(", ")}`);
  const s3 = storage();
  const Bucket = setting("R2_BUCKET");
  for (const entry of files) {
    const [name, key] = entry.split("=");
    if (!name || !key) throw new Error(`--file expects name=key, got ${entry}`);
    const sourceUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), {
      expiresIn: LINK_TTL_SECONDS,
    });
    for (const m of machines) {
      const outputUrls = {};
      for (const output of methods.flatMap((how) => OUTPUTS[how])) {
        outputUrls[output.name] = await getSignedUrl(
          s3,
          new PutObjectCommand({
            Bucket,
            Key: outputKey(bench, m, name, output),
            ContentType: output.type,
          }),
          { expiresIn: LINK_TTL_SECONDS, signableHeaders: new Set(["content-type"]) },
        );
      }
      if (RUNPOD_MACHINES[m]) {
        if (!endpointIds[m])
          throw new Error(`No Runpod endpoint for ${m}; run runpod-endpoints first`);
        const resultsUrl = await getSignedUrl(
          s3,
          new PutObjectCommand({
            Bucket,
            Key: runpodResultsKey(bench, m, name),
            ContentType: "application/json",
          }),
          { expiresIn: LINK_TTL_SECONDS, signableHeaders: new Set(["content-type"]) },
        );
        const job = await runpod(`/${endpointIds[m]}/run`, {
          method: "POST",
          api: "https://api.runpod.ai/v2",
          body: {
            input: {
              id: bench,
              machine: m,
              file: name,
              sourceUrl,
              methods,
              rounds: Number(rounds ?? 3),
              outputUrls,
              submittedAt: Date.now(),
              resultsUrl,
            },
          },
        });
        console.log(`${m} ${name}: queued (${job.id})`);
        continue;
      }
      const result = await worker("/bench/start", {
        benchId: bench,
        machine: m,
        file: name,
        sourceUrl,
        methods,
        rounds: Number(rounds ?? 3),
        outputUrls,
      });
      console.log(`${m} ${name}: ${result.started ? "started" : "already running"}`);
    }
  }
}

async function results({ bench, out }) {
  if (!bench) throw new Error(USAGE);
  const { events } = await worker("/bench/results", { benchId: bench });
  const runpodOutputs = await runpodResults(bench);
  const all = [
    ...events,
    ...runpodOutputs.flatMap((o) => [
      runpodStatus(o),
      ...o.results.map((r) => ({ ...r, submittedAt: o.submittedAt })),
    ]),
  ];
  if (out) await writeFile(out, JSON.stringify(all, null, 2));
  const status = all.filter((e) => e.status);
  const runs = all.filter((e) => !e.status);
  for (const e of status) {
    const extra = [e.error, e.wait].filter(Boolean).join("; ");
    console.log(`${e.machine} ${e.file}: ${e.status}${extra ? ` (${extra})` : ""}`);
  }
  if (process.env.RUNPOD_API_KEY) {
    for (const [machine, id] of Object.entries(await runpodEndpointIds())) {
      if (!id) continue;
      const { jobs } = await runpod(`/${id}/health`, { api: "https://api.runpod.ai/v2" });
      if (jobs.inQueue || jobs.inProgress) {
        console.log(`${machine}: ${jobs.inQueue} queued, ${jobs.inProgress} running`);
      }
    }
  }
  for (const e of runs) {
    const t = e.timings ?? {};
    const sec = (ms) => (ms === undefined ? "-" : (ms / 1000).toFixed(1));
    const mb = (bytes) => (bytes === undefined ? "-" : `${(bytes / 1048576).toFixed(1)}MB`);
    const levels = (e.proxies ? PROXY_LEVELS : []).map((level) => {
      const p = e.proxies[level];
      const time = e.method === "proxy3" ? "" : `${sec(t[`proxy ${level}`])}s `;
      const cpu = e.method === "proxy3" ? "" : `cpu ${sec(e.cpu?.[`proxy ${level}`])}s `;
      return p ? `${level} ${time}${cpu}${p.width}x${p.height} ${mb(p.bytes)}` : `${level} -`;
    });
    if (e.proxies) {
      const time = e.method === "proxy3" ? "" : `${sec(t.audio)}s `;
      levels.push(e.audioBytes === undefined ? "audio -" : `audio ${time}${mb(e.audioBytes)}`);
    }
    const work = PROXY_METHODS.includes(e.method)
      ? [
          e.method === "proxy3" ? `${sec(t.proxies)}s cpu ${sec(e.cpu?.proxies)}s` : "",
          `${e.width ?? "?"}x${e.height ?? "?"}`,
          ...levels,
        ]
      : e.method === "proxy"
        ? [
            sec(t.proxy),
            sec(t["upload proxy"]),
            sec(t.audio),
            sec(t["upload audio"]),
            `${e.width ?? "?"}x${e.height ?? "?"}`,
            e.proxyNeeded ? "needed" : "not needed",
            mb(e.proxyBytes),
            mb(e.audioBytes),
          ]
        : [sec(t.thumbnails), sec(t.waveform)];
    console.log(
      [
        e.machine,
        e.file,
        e.method,
        `#${e.round}`,
        sec(t.download),
        sec(t.probe),
        ...work,
        e.error ?? "",
      ].join("\t"),
    );
  }
  console.log(`${runs.length} runs`);
}

async function runpodResults(bench) {
  const s3 = storage();
  const Bucket = setting("R2_BUCKET");
  const outputs = [];
  let ContinuationToken;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({ Bucket, Prefix: `bench/${bench}/runpod-`, ContinuationToken }),
    );
    for (const { Key } of page.Contents ?? []) {
      if (!Key.endsWith("-results.json")) continue;
      const object = await s3.send(new GetObjectCommand({ Bucket, Key }));
      outputs.push(JSON.parse(await object.Body.transformToString()));
    }
    ContinuationToken = page.NextContinuationToken;
  } while (ContinuationToken);
  return outputs;
}

function runpodStatus(o) {
  const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const cold = o.workerStartedAt !== undefined && o.workerStartedAt >= o.submittedAt;
  const wait =
    o.submittedAt === undefined
      ? undefined
      : `waited ${sec(o.startedAt - o.submittedAt)}${cold ? " (cold start)" : ""}, ran ${sec(o.finishedAt - o.startedAt)}`;
  return {
    machine: o.machine,
    file: o.file,
    status: o.error ? "failed" : "finished",
    error: o.error,
    wait,
  };
}

async function outputs({ bench, out }) {
  if (!bench || !out) throw new Error(USAGE);
  const s3 = storage();
  const Bucket = setting("R2_BUCKET");
  const { events } = await worker("/bench/results", { benchId: bench });
  for (const o of await runpodResults(bench)) events.push(...o.results);
  const seen = new Set();
  for (const e of events) {
    if (e.status || e.round !== 1 || e.error) continue;
    for (const output of OUTPUTS[e.method] ?? []) {
      if (output.audio && !e.hasAudio) continue;
      if (output.level && !e.proxies?.[output.level]) continue;
      const key = outputKey(bench, e.machine, e.file, output);
      if (seen.has(key)) continue;
      seen.add(key);
      const object = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
      const target = join(out, key.replaceAll("/", "_"));
      await mkdir(out, { recursive: true });
      await writeFile(target, await object.Body.transformToByteArray());
      console.log(target);
    }
  }
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    bench: { type: "string" },
    file: { type: "string", multiple: true },
    machine: { type: "string", multiple: true },
    method: { type: "string", multiple: true },
    rounds: { type: "string" },
    out: { type: "string" },
    image: { type: "string" },
  },
});

const [command, ...rest] = positionals;
const commands = {
  upload: () => upload(rest[0], rest[1]),
  start: () => start(values),
  results: () => results(values),
  outputs: () => outputs(values),
  "runpod-endpoints": () => runpodEndpoints(values),
};

if (!commands[command] || (command === "upload" && rest.length !== 2)) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  await commands[command]();
}
