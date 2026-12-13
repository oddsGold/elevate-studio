import { describe, expect, it } from "vitest";
import { deviceLabel, formatMoney, formatShare, placeLabel } from "./format";

describe("deviceLabel", () => {
  it("names the browser and the system of a session", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      ),
    ).toBe("Safari on Mac");
    expect(
      deviceLabel(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Chrome on iPhone");
    expect(
      deviceLabel(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
      ),
    ).toBe("Edge on Windows");
    expect(deviceLabel(null)).toBe("Unknown device");
    expect(deviceLabel("curl/8.7.1")).toBe("Unknown device");
  });
});

describe("placeLabel", () => {
  it("joins the city with the country name", () => {
    expect(placeLabel("Kyiv", "UA")).toBe("Kyiv, Ukraine");
    expect(placeLabel(null, "DE")).toBe("Germany");
    expect(placeLabel(null, null)).toBe("—");
  });
});

describe("formatShare and formatMoney", () => {
  it("formats shares of the week and money from Whop", () => {
    expect(formatShare(0.004)).toBe("<1%");
    expect(formatShare(0.256)).toBe("26%");
    expect(formatShare(null)).toBe("—");
    expect(formatMoney({ currency: "usd", amount: "79.38" })).toBe("$79.38");
    expect(formatMoney(null)).toBe("—");
  });
});
