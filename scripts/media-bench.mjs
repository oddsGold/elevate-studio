import { createHmac } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const USAGE = `Media worker bench (staging)

  node --env-file=<secrets> scripts/media-bench.mjs upload <name> <file>
  node --env-file=<secrets> scripts/media-bench.mjs start --bench <id> --file <name=key>... [--machine m]... [--method m]... [--rounds n]
  node --env-file=<secrets> scripts/media-bench.mjs results --bench <id> [--out file.json]
  node --env-file=<secrets> scripts/media-bench.mjs outputs --bench <id> --out <dir>

Methods: full, seek, keyframe (thumbnails + waveform), proxy (proxy + audio copy),
         proxy3 (high, medium, low + audio copy from one ffmpeg run),
         proxy3-separate (one run per level, then the audio copy).
         Levels the source already fits under are skipped.

Env: PROCESSING_HMAC_SECRET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
     R2_ENDPOINT, R2_BUCKET, MEDIA_WORKER_URL (defaults below).`;

const DEFAULTS = {
  R2_ENDPOINT: "https://92e8f6812d941797bb3e784f097bbda3.r2.cloudflarestorage.com",
  R2_BUCKET: "elevate-staging",
  MEDIA_WORKER_URL: "https://elevate-media-worker-staging.matthew-92e.workers.dev",
};
const MACHINES = ["standard-1", "standard-2", "standard-4"];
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
  if (out) await writeFile(out, JSON.stringify(events, null, 2));
  const status = events.filter((e) => e.status);
  const runs = events.filter((e) => !e.status);
  for (const e of status) {
    console.log(`${e.machine} ${e.file}: ${e.status}${e.error ? ` (${e.error})` : ""}`);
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

async function outputs({ bench, out }) {
  if (!bench || !out) throw new Error(USAGE);
  const s3 = storage();
  const Bucket = setting("R2_BUCKET");
  const { events } = await worker("/bench/results", { benchId: bench });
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
  },
});

const [command, ...rest] = positionals;
const commands = {
  upload: () => upload(rest[0], rest[1]),
  start: () => start(values),
  results: () => results(values),
  outputs: () => outputs(values),
};

if (!commands[command] || (command === "upload" && rest.length !== 2)) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  await commands[command]();
}
