import { describe, expect, it } from "vitest";
import { isPasswordTooShort, isValidEmail } from "./validation";

describe("isValidEmail", () => {
  it.each(["user@example.com", " user.name+tag@mail.co.uk "])("accepts %s", (value) => {
    expect(isValidEmail(value)).toBe(true);
  });

  it.each(["", "user", "user@", "user@example", "user @example.com", "@example.com"])(
    "rejects %s",
    (value) => {
      expect(isValidEmail(value)).toBe(false);
    },
  );
});

describe("isPasswordTooShort", () => {
  it("ignores an empty field and accepts 8+ characters", () => {
    expect(isPasswordTooShort("")).toBe(false);
    expect(isPasswordTooShort("12345678")).toBe(false);
  });

  it("flags 1–7 characters", () => {
    expect(isPasswordTooShort("1234567")).toBe(true);
  });
});
