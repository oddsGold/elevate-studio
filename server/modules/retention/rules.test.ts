import { describe, expect, it } from "vitest";
import { filesDeletionOf } from "./rules";

const NOW = new Date("2026-12-21T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000);

describe("filesDeletionOf", () => {
  it("keeps files while a subscription is live", () => {
    for (const status of ["TRIALING", "ACTIVE", "PAST_DUE"]) {
      expect(
        filesDeletionOf({ subscription: { status, filesDeleteAt: day(-3) }, grants: [] }, NOW),
      ).toBeNull();
    }
  });

  it("uses the date of an ended subscription", () => {
    expect(
      filesDeletionOf(
        { subscription: { status: "CANCELED", filesDeleteAt: day(5) }, grants: [] },
        NOW,
      ),
    ).toEqual({ at: day(5), cause: "SUBSCRIPTION" });
  });

  it("has no date without a subscription or free access that ended", () => {
    expect(filesDeletionOf({ subscription: null, grants: [] }, NOW)).toBeNull();
  });

  it("keeps files while free access is active or still to come", () => {
    const ended = { status: "CANCELED", filesDeleteAt: day(-1) };
    expect(
      filesDeletionOf({ subscription: ended, grants: [{ revokedAt: null, endsAt: null }] }, NOW),
    ).toBeNull();
    expect(
      filesDeletionOf({ subscription: ended, grants: [{ revokedAt: null, endsAt: day(3) }] }, NOW),
    ).toBeNull();
  });

  it("gives 7 days after free access ends or is taken away", () => {
    expect(
      filesDeletionOf({ subscription: null, grants: [{ revokedAt: null, endsAt: day(-2) }] }, NOW),
    ).toEqual({ at: day(5), cause: "FREE_ACCESS" });
    expect(
      filesDeletionOf(
        { subscription: null, grants: [{ revokedAt: day(-1), endsAt: day(30) }] },
        NOW,
      ),
    ).toEqual({ at: day(6), cause: "FREE_ACCESS" });
  });

  it("takes the later of the subscription and free access", () => {
    const subscription = { status: "EXPIRED", filesDeleteAt: day(2) };
    expect(
      filesDeletionOf({ subscription, grants: [{ revokedAt: day(-6), endsAt: null }] }, NOW),
    ).toEqual({ at: day(2), cause: "SUBSCRIPTION" });
    expect(
      filesDeletionOf({ subscription, grants: [{ revokedAt: day(-1), endsAt: null }] }, NOW),
    ).toEqual({ at: day(6), cause: "FREE_ACCESS" });
  });
});
