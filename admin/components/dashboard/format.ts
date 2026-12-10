export function formatCost(microUsd: number) {
  const dollars = microUsd / 1_000_000;
  return dollars.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: dollars > 0 && dollars < 1 ? 4 : 2,
  });
}

export function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

export function formatDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}
