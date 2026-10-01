export const MIN_PASSWORD_LENGTH = 8;

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function isPasswordTooShort(value: string) {
  return value.length > 0 && value.length < MIN_PASSWORD_LENGTH;
}
