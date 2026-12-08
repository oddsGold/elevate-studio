import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { actionErrorCode, actionErrorMessage } from "./action-error";
import { notFound, paymentRequired } from "./errors";

describe("actionErrorMessage", () => {
  it("passes ApiError messages through", () => {
    expect(actionErrorMessage(notFound("Project"))).toBe("Project not found");
    expect(actionErrorMessage(paymentRequired("Subscription required"))).toBe(
      "Subscription required",
    );
  });

  it("uses the first validation message", () => {
    const result = z.string().max(3, "Too long").safeParse("abcd");
    expect(actionErrorMessage(result.error)).toBe("Too long");
  });

  it("hides unexpected errors behind a generic message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(actionErrorMessage(new Error("db down"))).toBe(
      "Something went wrong. Please try again.",
    );
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("actionErrorCode", () => {
  it("passes the code of an ApiError through", () => {
    expect(
      actionErrorCode(paymentRequired("Payment is overdue", { code: "PAYMENT_OVERDUE" })),
    ).toBe("PAYMENT_OVERDUE");
  });

  it("has no code for other errors", () => {
    expect(actionErrorCode(notFound("Project"))).toBeUndefined();
    expect(actionErrorCode(new Error("db down"))).toBeUndefined();
  });
});
