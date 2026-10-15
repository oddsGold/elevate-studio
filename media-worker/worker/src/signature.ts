export const TIMESTAMP_HEADER = "x-elevate-timestamp";
export const SIGNATURE_HEADER = "x-elevate-signature";
export const SIGNATURE_MAX_AGE_SECONDS = 300;

const TIMESTAMP = /^\d{1,12}$/;
const SIGNATURE = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const fromHex = (hex: string) =>
  new Uint8Array(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));

export async function signRequest(secret: string, timestamp: string, body: string) {
  const key = await hmacKey(secret);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${body}`)));
}

export async function signedHeaders(secret: string, body: string, now = Date.now()) {
  const timestamp = String(Math.floor(now / 1000));
  return {
    "content-type": "application/json",
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: await signRequest(secret, timestamp, body),
  };
}

export async function verifyRequest(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now?: number;
}) {
  const { secret, timestamp, signature, body, now = Date.now() } = input;
  if (!timestamp || !signature || !TIMESTAMP.test(timestamp) || !SIGNATURE.test(signature)) {
    return false;
  }
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > SIGNATURE_MAX_AGE_SECONDS) {
    return false;
  }
  const key = await hmacKey(secret);
  return crypto.subtle.verify(
    "HMAC",
    key,
    fromHex(signature),
    encoder.encode(`${timestamp}.${body}`),
  );
}
