import { describe, expect, it } from "vitest";
import { formatBytes, formatRelativeDate } from "./format";

describe("formatRelativeDate", () => {
  const now = new Date(2026, 9, 1, 9, 30);

  it.each([
    [new Date(2026, 9, 1, 0, 5), "Today"],
    [new Date(2026, 8, 30, 23, 59), "Yesterday"],
    [new Date(2026, 8, 27, 12, 0), "Sep 27"],
    [new Date(2025, 11, 31, 12, 0), "Dec 31, 2025"],
  ])("formats %s as %s", (date, expected) => {
    expect(formatRelativeDate(date, now)).toBe(expected);
  });
});

describe("formatBytes", () => {
  it.each([
    [0, "0 KB"],
    [84_000, "84 KB"],
    [38_000_000, "38 MB"],
    [999_400_000, "999 MB"],
    [2_100_000_000, "2.1 GB"],
    [1_000_000_000_000, "1000.0 GB"],
  ])("formats %d bytes as %s", (bytes, expected) => {
    expect(formatBytes(bytes)).toBe(expected);
  });
});
