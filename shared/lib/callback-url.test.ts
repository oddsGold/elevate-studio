import { describe, expect, it } from "vitest";
import { DEFAULT_CALLBACK_URL, safeCallbackUrl } from "./callback-url";

describe("safeCallbackUrl", () => {
  it("keeps same-site paths with query", () => {
    expect(safeCallbackUrl("/editor/?project=abc")).toBe("/editor/?project=abc");
  });

  it("takes the first value of a repeated param", () => {
    expect(safeCallbackUrl(["/usage", "/billing"])).toBe("/usage");
  });

  it.each([undefined, null, "", "projects", "https://evil.com", "//evil.com", "/\\evil.com"])(
    "falls back to the default for %s",
    (value) => {
      expect(safeCallbackUrl(value)).toBe(DEFAULT_CALLBACK_URL);
    },
  );
});
