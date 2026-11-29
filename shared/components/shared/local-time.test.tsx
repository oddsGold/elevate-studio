import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalTime } from "./local-time";

describe("LocalTime", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T09:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the server's guess in UTC and says so", () => {
    const html = renderToString(<LocalTime iso="2026-11-13T10:14:55.200Z" />);

    expect(html).toContain('dateTime="2026-11-13T10:14:55.200Z"');
    expect(html).toContain("Fri, Nov 13, 10:14 AM UTC");
  });

  it("adds the year to a date in another year", () => {
    const html = renderToString(<LocalTime iso="2027-11-27T09:49:50.064Z" />);

    expect(html).toContain("Sat, Nov 27, 2027, 9:49 AM UTC");
  });
});
