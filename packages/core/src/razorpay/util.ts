/**
 * Shared internal helpers for the Razorpay integration. Not re-exported from the public index.
 */
import type { Paise } from "../money.ts";

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Trimmed non-empty string, or null. */
export const nonEmptyString = (v: unknown): string | null => {
  if (typeof v !== "string") {
    return null;
  }
  const s = v.trim();
  return s.length > 0 ? s : null;
};

/**
 * Razorpay notes are string key-value pairs. Tolerate absent notes, `[]` (Razorpay sometimes
 * serialises empty notes as an array) and scalar values; drop everything else.
 */
export const normaliseNotes = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!isRecord(v)) {
    return out;
  }
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") {
      out[k] = val;
    } else if (typeof val === "number" && Number.isFinite(val)) {
      out[k] = String(val);
    } else if (typeof val === "boolean") {
      out[k] = String(val);
    }
  }
  return out;
};

/** Parse an integer paise value (number or numeric string); reject floats, NaN and unsafe ints. */
export const parseIntegerPaise = (v: unknown): Paise | null => {
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) {
      return null;
    }
    return v === 0 ? 0 : v;
  }
  if (typeof v === "string") {
    const s = v.trim();
    if (!/^-?\d+$/.test(s)) {
      return null;
    }
    const n = Number(s);
    if (!Number.isSafeInteger(n)) {
      return null;
    }
    return n === 0 ? 0 : n;
  }
  return null;
};

/** Parse a non-negative integer paise value. */
export const parseNonNegativePaise = (v: unknown): Paise | null => {
  const n = parseIntegerPaise(v);
  return n !== null && n >= 0 ? n : null;
};
