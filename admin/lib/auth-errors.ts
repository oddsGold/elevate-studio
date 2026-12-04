type AuthError = { status?: number; code?: string; message?: string } | null | undefined;

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Invalid email or password.",
  INVALID_CODE: "The code is not correct. Try again.",
  INVALID_BACKUP_CODE: "The backup code is not correct.",
  INVALID_TWO_FACTOR_COOKIE: "The sign-in has expired. Enter your email and password again.",
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "Too many wrong codes. Enter your email and password again.",
  ACCOUNT_TEMPORARILY_LOCKED:
    "Too many wrong codes. The account is locked for 15 minutes. Try again later.",
  INVALID_PASSWORD: "The password is not correct.",
  INVALID_TOKEN: "The reset link is invalid or has expired. Request a new one.",
  PASSWORD_TOO_SHORT: "The password must be at least 8 characters.",
  PASSWORD_TOO_LONG: "The password must be at most 128 characters.",
};

export function authErrorText(error: AuthError) {
  if (!error) return "Something went wrong. Try again.";
  if (error.status === 429) return "Too many attempts. Wait a few minutes and try again.";
  return (error.code && MESSAGES[error.code]) || "Something went wrong. Try again.";
}

export function isExpiredSignIn(error: AuthError) {
  return (
    error?.code === "INVALID_TWO_FACTOR_COOKIE" ||
    error?.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
  );
}
