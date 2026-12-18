const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
  EMAIL_NOT_VERIFIED: "Confirm your email first. We've sent you a new confirmation link.",
  USER_ALREADY_EXISTS: "An account with this email already exists. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "An account with this email already exists. Sign in instead.",
  PASSWORD_TOO_SHORT: "Password must be at least 8 characters.",
  PASSWORD_TOO_LONG: "Password is too long.",
  INVALID_TOKEN: "This link is invalid or has already been used. Request a new one.",
  TOKEN_EXPIRED: "This link has expired. Request a new one.",
  EXPIRED_TOKEN: "This link has expired. Request a new one.",
  MISSING_RESPONSE: "We couldn't check that you're human. Try again.",
  VERIFICATION_FAILED: "We couldn't check that you're human. Try again.",
  NEW_USER_SIGNUP_DISABLED: "There is no account with this email. Create an account first.",
  ACCOUNT_BLOCKED: "This account is blocked. Contact support.",
  SIGNUP_CLOSED: "Sign-up is closed for now. Please try again later.",
};

export function authErrorMessage(code?: string | null, status?: number) {
  if (status === 429) return "Too many attempts. Wait a moment and try again.";
  if (!code) return "Something went wrong. Please try again.";
  return MESSAGES[code.toUpperCase()] ?? "Something went wrong. Please try again.";
}
