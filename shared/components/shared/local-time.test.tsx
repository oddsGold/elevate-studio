import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocalTime } from "./local-time";

describe("LocalTime", () => {
  it("renders the server's guess in UTC and says so", () => {
    const html = renderToString(<LocalTime iso="2026-11-13T10:14:55.200Z" />);

    expect(html).toContain('dateTime="2026-11-13T10:14:55.200Z"');
    expect(html).toContain("Fri, Nov 13, 10:14 AM UTC");
  });
});
