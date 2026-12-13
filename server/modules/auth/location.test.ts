import { describe, expect, it } from "vitest";
import { requestLocation } from "./location";

describe("requestLocation", () => {
  it("reads the city and country Vercel adds to each request", () => {
    const headers = new Headers({
      "x-vercel-ip-city": "S%C3%A3o%20Paulo",
      "x-vercel-ip-country": "br",
    });
    expect(requestLocation(headers)).toEqual({ city: "São Paulo", country: "BR" });
  });

  it("returns nothing when the headers are missing or broken", () => {
    expect(requestLocation(null)).toEqual({ city: null, country: null });
    expect(requestLocation(new Headers())).toEqual({ city: null, country: null });
    expect(
      requestLocation(
        new Headers({ "x-vercel-ip-city": "%E0%A4%A", "x-vercel-ip-country": "XYZ" }),
      ),
    ).toEqual({ city: null, country: null });
  });
});
