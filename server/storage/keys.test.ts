import { describe, expect, it } from "vitest";
import {
  assetDerivedKey,
  assetSourceKey,
  fileExtension,
  projectDataKey,
  projectDataRevision,
  projectPrefix,
  userPrefix,
} from "./keys";

describe("fileExtension", () => {
  it("keeps a short alphanumeric extension in lower case", () => {
    expect(fileExtension("Clip.MP4")).toBe("mp4");
    expect(fileExtension("archive.tar.gz")).toBe("gz");
  });

  it("falls back to bin for missing or unsafe extensions", () => {
    expect(fileExtension("README")).toBe("bin");
    expect(fileExtension(".env")).toBe("bin");
    expect(fileExtension("video.")).toBe("bin");
    expect(fileExtension("a.verylongextension")).toBe("bin");
    expect(fileExtension("x.mp4/../../y")).toBe("bin");
    expect(fileExtension("photo.jp g")).toBe("bin");
    expect(fileExtension("відео.мп4")).toBe("bin");
  });
});

describe("storage keys", () => {
  it("builds keys from ids only, never from the user's file name", () => {
    expect(userPrefix("user_1")).toBe("u/user_1/");
    expect(projectPrefix("user_1", "proj1")).toBe("u/user_1/p/proj1/");
    expect(assetSourceKey("user_1", "proj1", "asset1", "../../My Clip.MOV")).toBe(
      "u/user_1/p/proj1/assets/asset1/source.mov",
    );
    expect(assetDerivedKey("user_1", "proj1", "asset1", "proxy.mp4")).toBe(
      "u/user_1/p/proj1/assets/asset1/proxy.mp4",
    );
    expect(
      assetDerivedKey(
        "user_1",
        "proj1",
        "asset1",
        "proxy-range-cmvqb7dsy000ee0jva5z47312-medium.mp4",
      ),
    ).toBe("u/user_1/p/proj1/assets/asset1/proxy-range-cmvqb7dsy000ee0jva5z47312-medium.mp4");
    expect(projectDataKey("user_1", "proj1", 7, "k3x9")).toBe("u/user_1/p/proj1/data/7-k3x9.json");
  });

  it("rejects ids that could escape their prefix", () => {
    for (const bad of ["", "a/b", "..", "a b", "x".repeat(65)]) {
      expect(() => projectPrefix("user_1", bad)).toThrow();
      expect(() => userPrefix(bad)).toThrow();
    }
  });

  it("rejects unsafe derived names and the source name", () => {
    for (const bad of [
      "../proxy.mp4",
      "proxy",
      "Proxy.mp4",
      "a/b.mp4",
      "source.mp4",
      `${"x".repeat(65)}.mp4`,
    ]) {
      expect(() => assetDerivedKey("u1", "p1", "a1", bad)).toThrow();
    }
  });

  it("rejects invalid revisions", () => {
    for (const bad of [-1, 1.5, Number.NaN]) {
      expect(() => projectDataKey("u1", "p1", bad, "a1")).toThrow();
    }
  });

  it("rejects unsafe data suffixes", () => {
    for (const bad of ["", "A1", "a/b", "a.b", "x".repeat(33)]) {
      expect(() => projectDataKey("u1", "p1", 1, bad)).toThrow();
    }
  });
});

describe("projectDataRevision", () => {
  it("reads the revision from a data key of the same project", () => {
    expect(projectDataRevision("u1", "p1", projectDataKey("u1", "p1", 12, "abc"))).toBe(12);
    expect(projectDataRevision("u1", "p1", "u/u1/p/p1/data/0-x.json")).toBe(0);
  });

  it("ignores keys of other projects and malformed names", () => {
    for (const key of [
      "u/u1/p/p2/data/1-abc.json",
      "u/u2/p/p1/data/1-abc.json",
      "u/u1/p/p1/data/1.json",
      "u/u1/p/p1/data/01-abc.json",
      "u/u1/p/p1/data/1-abc.json/x",
      "u/u1/p/p1/data/../1-abc.json",
      "u/u1/p/p1/assets/a1/source.mp4",
    ]) {
      expect(projectDataRevision("u1", "p1", key)).toBeNull();
    }
  });
});
