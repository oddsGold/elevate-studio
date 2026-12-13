import { PLAN_IDS, PLANS, type PlanId } from "@/shared/constants/plans";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const regions = new Intl.DisplayNames(["en"], { type: "region" });

export function formatDate(date: Date | null | undefined) {
  return date ? dateFormat.format(date) : "—";
}

export function formatDateTime(date: Date | null | undefined) {
  return date ? `${dateTimeFormat.format(date)} UTC` : "—";
}

export function formatShare(share: number | null) {
  if (share === null) return "—";
  const percent = share * 100;
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

export function formatMoney(money: { currency: string; amount: string } | null) {
  if (!money) return "—";
  const amount = Number(money.amount);
  try {
    return amount.toLocaleString("en-US", { style: "currency", currency: money.currency });
  } catch {
    return `${money.amount} ${money.currency.toUpperCase()}`;
  }
}

export function countryName(code: string | null) {
  if (!code) return null;
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

export function placeLabel(city: string | null, country: string | null) {
  return [city, countryName(country)].filter(Boolean).join(", ") || "—";
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/YaBrowser\//, "Yandex"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/CriOS\/|Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "Mac"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

export function deviceLabel(userAgent: string | null) {
  if (!userAgent) return "Unknown device";
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  if (!browser && !system) return "Unknown device";
  return [browser, system].filter(Boolean).join(" on ");
}

const SIGN_IN_METHODS: Record<string, string> = {
  credential: "Password",
  google: "Google",
  apple: "Apple",
};

export function signInMethodLabel(providerId: string) {
  return SIGN_IN_METHODS[providerId] ?? providerId;
}

export function planName(planId: string | null | undefined) {
  return planId && (PLAN_IDS as readonly string[]).includes(planId)
    ? PLANS[planId as PlanId].name
    : (planId ?? "—");
}
