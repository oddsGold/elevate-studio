import { describe, expect, it } from "vitest";
import { runpodJobIds } from "./runpod.ts";

describe("runpodJobIds", () => {
  it("reads the job ids of a processing job", () => {
    expect(runpodJobIds({ jobIds: ["j1", "j2"] })).toEqual(["j1", "j2"]);
  });

  it("refuses input without job ids", () => {
    for (const input of [null, "j1", {}, { id: "b1", methods: ["proxy3"] }]) {
      expect(() => runpodJobIds(input)).toThrow("Job ids are invalid");
    }
  });

  it("refuses broken job ids", () => {
    for (const jobIds of [[], "j1", [""], [1], Array.from({ length: 11 }, (_, i) => `j${i}`)]) {
      expect(() => runpodJobIds({ jobIds })).toThrow("Job ids are invalid");
    }
  });
});
