import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatDuration,
  formatReason,
  formatRelativeDate,
  formatStorage,
  formatUsd,
} from "./format";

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

describe("formatDuration", () => {
  it.each([
    [null, "—"],
    [0, "0:00"],
    [999, "0:00"],
    [65_000, "1:05"],
    [3_599_999, "59:59"],
    [3_723_000, "1:02:03"],
  ])("formats %s as %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe("formatUsd", () => {
  it.each([
    [62_500_000, "$62.50"],
    [625_000_000, "$625"],
    [1_250_000_000, "$1,250"],
  ])("formats %d micro-dollars as %s", (microUsd, expected) => {
    expect(formatUsd(microUsd)).toBe(expected);
  });
});

describe("formatStorage", () => {
  it.each([
    [200_000_000_000, "200 GB"],
    [1_000_000_000_000, "1 TB"],
  ])("formats a %d-byte quota as %s", (bytes, expected) => {
    expect(formatStorage(bytes)).toBe(expected);
  });
});

describe("formatReason", () => {
  it.each([
    [
      "Please contact your bank for more information.",
      "Please contact your bank for more information",
    ],
    ["Payment canceled", "Payment canceled"],
    ["Card declined.  ", "Card declined"],
    ["Try again!", "Try again"],
  ])("formats %j as %j", (text, expected) => {
    expect(formatReason(text)).toBe(expected);
  });
});
