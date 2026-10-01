import { describe, expect, it } from "vitest";
import { authErrorMessage } from "./auth-messages";

describe("authErrorMessage", () => {
  it("maps known codes regardless of case", () => {
    expect(authErrorMessage("invalid_token")).toBe(authErrorMessage("INVALID_TOKEN"));
    expect(authErrorMessage("INVALID_EMAIL_OR_PASSWORD")).toBe("Wrong email or password.");
  });

  it("explains rate limiting", () => {
    expect(authErrorMessage(undefined, 429)).toBe(
      "Too many attempts. Wait a moment and try again.",
    );
  });

  it("explains a failed captcha", () => {
    expect(authErrorMessage("VERIFICATION_FAILED")).toBe(
      "We couldn't check that you're human. Try again.",
    );
    expect(authErrorMessage("MISSING_RESPONSE")).toBe(authErrorMessage("VERIFICATION_FAILED"));
  });

  it("falls back to a generic message", () => {
    expect(authErrorMessage("SOMETHING_NEW")).toBe("Something went wrong. Please try again.");
    expect(authErrorMessage(undefined)).toBe("Something went wrong. Please try again.");
  });
});
