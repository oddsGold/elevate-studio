import { describe, expect, it } from "vitest";
import { formatShare, usageEntryLabel, usageGroups } from "./usage";

describe("formatShare", () => {
  it.each([
    [0, "0%"],
    [0.00000005, "<0.01%"],
    [0.0001, "0.01%"],
    [0.000104, "0.01%"],
    [0.0029, "0.29%"],
    [0.009413, "0.94%"],
    [0.01, "1%"],
    [0.0537, "5.3%"],
    [0.0999, "9.9%"],
    [0.4219, "42%"],
    [0.9999, "99%"],
    [1, "100%"],
    [1.07, "107%"],
    [-0.00000005, ">-0.01%"],
    [-0.004, "-0.4%"],
    [-0.05, "-5%"],
  ])("shows %s of the week as %s", (share, expected) => {
    expect(formatShare(share)).toBe(expected);
  });
});

describe("usageGroups", () => {
  it("adds all AI kinds into one row", () => {
    const groups = usageGroups({
      CHAT: 0.1,
      PIPELINE: 0.2,
      TRANSCRIBE: 0.05,
      AUTOMASK: 0.05,
      PROXY: 0.3,
      PREVIEW: 0.01,
    });
    expect(groups.map((group) => group.label)).toEqual(["AI", "Proxies", "Thumbnails & waveforms"]);
    expect(groups[0].share).toBeCloseTo(0.4);
    expect(groups[1].share).toBe(0.3);
    expect(groups[2].share).toBe(0.01);
  });
});

describe("usageEntryLabel", () => {
  it.each([
    [{ type: "DEBIT", kind: "PREVIEW", share: 0.1, jobType: "THUMBNAIL" }, "Thumbnails"],
    [{ type: "DEBIT", kind: "PREVIEW", share: 0.1, jobType: "WAVEFORM" }, "Waveform"],
    [
      { type: "DEBIT", kind: "PROXY", share: 0.1, jobType: "PROXY_RANGE" },
      "Proxies for a part of a file",
    ],
    [{ type: "DEBIT", kind: "CHAT", share: 0.1, jobType: null }, "AI chat"],
    [{ type: "ADJUSTMENT", kind: null, share: -0.1, jobType: null }, "Refund"],
    [{ type: "ADJUSTMENT", kind: null, share: 0.1, jobType: null }, "Correction"],
    [{ type: "RESET", kind: null, share: 1, jobType: null }, "Usage reset"],
  ] as const)("names %j as %s", (entry, expected) => {
    expect(usageEntryLabel(entry)).toBe(expected);
  });
});
