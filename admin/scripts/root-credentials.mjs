import { randomBytes } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32(bytes) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: pnpm --filter elevate-admin root:credentials <SERVICE_ACCOUNT_EMAIL>");
  process.exit(1);
}

const totpSecret = base32(randomBytes(20));
const issuer = "ElevateStudio Admin";
const uri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?${new URLSearchParams(
  { secret: totpSecret, issuer, digits: "6", period: "30" },
)}`;

console.log(`
ADMIN_ROOT_TOTP_SECRET=${totpSecret}

The superadmin signs in to the admin with SERVICE_ACCOUNT_EMAIL and its password, then a code.
Add the setup key to Google Authenticator: + → Enter a setup key → key ${totpSecret}, time based.
Or open this link on the phone: ${uri}
Changing this value or the service account password signs the superadmin out everywhere.`);
