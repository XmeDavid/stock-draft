import { randomInt } from "node:crypto";
import { compareSync, hashSync } from "bcryptjs";

export function hashPassword(password: string): string {
  return hashSync(password, 12);
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    return compareSync(password, stored);
  } catch {
    return false;
  }
}

// Lowercase only, so a phone keyboard never has to switch, and without the look-alikes i, l, o, u and v.
const TEMPORARY_ALPHABET = "abcdefghjkmnpqrstwxyz";
const TEMPORARY_LENGTH = 15; // log2(21) * 15 = 65.9 bits

export function temporaryPassword(): string {
  return Array.from({ length: TEMPORARY_LENGTH }, () => TEMPORARY_ALPHABET[randomInt(TEMPORARY_ALPHABET.length)]).join("");
}
