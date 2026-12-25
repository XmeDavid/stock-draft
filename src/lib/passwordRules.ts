// Kept apart from password.ts so the browser can use the rule without loading bcrypt.
export const MIN_PASSWORD_LENGTH = 6;
export const PASSWORD_TOO_SHORT = `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
