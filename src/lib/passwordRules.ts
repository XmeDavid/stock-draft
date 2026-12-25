// Kept apart from password.ts so the browser can use the rule without loading bcrypt.
export const MIN_PASSWORD_LENGTH = 6;
/** bcrypt ignores everything after this, so two longer passwords could count as the same one. */
const MAX_PASSWORD_BYTES = 72;

/** Why a new password cannot be used, or null when it can. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
    return `Password is too long: at most ${MAX_PASSWORD_BYTES} characters, fewer with accents or emoji`;
  }
  return null;
}
