/**
 * Shared password policy used by signup and password changes.
 * Returns a user-facing message for the first failed rule, or null when valid.
 */
export function validatePasswordStrength(pass: string): string | null {
  if (pass.length < 8) {
    return "Password must be at least 8 characters.";
  }
  if (!/[A-Z]/.test(pass)) {
    return "Password must contain at least one uppercase letter.";
  }
  if (!/[0-9]/.test(pass)) {
    return "Password must contain at least one number.";
  }
  if (!/[^A-Za-z0-9]/.test(pass)) {
    return "Password must contain at least one special character.";
  }
  return null;
}
