import { describe, expect, it, vi } from "vitest";
import type { BenchResult, BenchTools } from "./bench.ts";
import { runpodBench, runpodJobIds } from "./runpod.ts";

const INPUT = {
  id: "b1",
  machine: "runpod-8v",
  file: "phone",
  sourceUrl: "https://r2.test/phone",
  methods: ["proxy3"],
  rounds: 2,
  outputUrls: {},
  submittedAt: 1000,
  resultsUrl: "https://r2.test/results.json",
};

function deps(fail?: string) {
  const saved: { url: string; body: unknown }[] = [];
  let clock = 5000;
  const tools = (report: BenchTools["report"]) =>
    ({
      download: vi.fn(async () => {
        if (fail) throw new Error(fail);
      }),
      probe: vi.fn(async () => ({ durationSeconds: 1, hasVideo: true, hasAudio: false })),
      makeProxyLevels: vi.fn(async () => ({ levels: {} })),
      childCpuMs: vi.fn(async () => undefined),
      report,
    }) as unknown as BenchTools;
  return {
    saved,
    deps: {
      tools,
      save: vi.fn(async (url: string, _type: string, body: Buffer) => {
        saved.push({ url, body: JSON.parse(body.toString()) });
      }),
      workerStartedAt: 4000,
      now: () => (clock += 100),
    },
  };
}

describe("runpodBench", () => {
  it("runs every round, keeps the timestamps and saves the results", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { deps: d, saved } = deps();

    const output = await runpodBench(INPUT, d);

    expect(output).toMatchObject({
      benchId: "b1",
      machine: "runpod-8v",
      file: "phone",
      submittedAt: 1000,
      workerStartedAt: 4000,
      startedAt: 5100,
      finishedAt: 5200,
    });
    expect(output.results.map((r: BenchResult) => [r.method, r.round])).toEqual([
      ["proxy3", 1],
      ["proxy3", 2],
    ]);
    expect(output.error).toBeUndefined();
    expect(saved).toEqual([{ url: "https://r2.test/results.json", body: output }]);
  });

  it("keeps a failed step inside the run results", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { deps: d } = deps("Original could not be downloaded: 403");

    const output = await runpodBench(INPUT, d);

    expect(output.results.map((r) => r.error)).toEqual([
      "Original could not be downloaded: 403",
      "Original could not be downloaded: 403",
    ]);
  });

  it("reports a broken plan and still saves it", async () => {
    const { deps: d, saved } = deps();

    const output = await runpodBench({ ...INPUT, methods: ["fast"] }, d);

    expect(output).toMatchObject({ error: "Bench methods are invalid", results: [] });
    expect(saved).toHaveLength(1);
  });

  it("does not save without a results URL", async () => {
    const { deps: d } = deps();

    await runpodBench({ ...INPUT, methods: ["fast"], resultsUrl: undefined }, d);

    expect(d.save).not.toHaveBeenCalled();
  });
});

describe("runpodJobIds", () => {
  it("reads the job ids of a processing job", () => {
    expect(runpodJobIds({ jobIds: ["j1", "j2"] })).toEqual(["j1", "j2"]);
  });

  it("leaves bench plans alone", () => {
    expect(runpodJobIds(INPUT)).toBeNull();
    expect(runpodJobIds(null)).toBeNull();
  });

  it("refuses broken job ids", () => {
    for (const jobIds of [[], "j1", [""], [1], Array.from({ length: 11 }, (_, i) => `j${i}`)]) {
      expect(() => runpodJobIds({ jobIds })).toThrow("Job ids are invalid");
    }
  });
});
