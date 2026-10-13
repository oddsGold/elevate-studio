import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export const TIMESTAMP_HEADER = "x-elevate-timestamp";
export const SIGNATURE_HEADER = "x-elevate-signature";
export const SIGNATURE_MAX_AGE_SECONDS = 300;

const TIMESTAMP = /^\d{1,12}$/;
const SIGNATURE = /^[0-9a-f]{64}$/;

export function signProcessingRequest(secret: string, timestamp: number | string, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function verifyProcessingRequest(input: {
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
  const expected = Buffer.from(signProcessingRequest(secret, timestamp, body), "hex");
  const actual = Buffer.from(signature, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
