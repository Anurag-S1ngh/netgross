/**
 * Masking helpers for anything a human or a log can see. Full PANs stay in the data needed to
 * verify a deduction; UI, logs, MCP output and demos only carry masked forms.
 */
const PAN_RE = /[A-Z]{5}[0-9]{4}[A-Z]/g;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

/** AAHCK4821M → AA******1M */
export const maskPan = (pan: string): string => {
  const s = pan.trim().toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s)) {
    return maskPansInText(pan);
  }
  return `${s.slice(0, 2)}******${s.slice(-2)}`;
};

/** Masks every PAN-looking substring (also catches a PAN embedded in a GSTIN). */
export const maskPansInText = (text: string): string => text.replace(PAN_RE, (m) => `${m.slice(0, 2)}******${m.slice(-2)}`);

/** Deeply mask every string in a JSON-like value. */
export const maskPansDeep = <T>(value: T): T => {
  if (typeof value === "string") {
    return maskPansInText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => maskPansDeep(v)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = maskPansDeep(v);
    }
    return out as T;
  }
  return value;
};

/** MUMS12345K → MU*******K */
export const maskTan = (tan: string): string => {
  const s = tan.trim().toUpperCase();
  return TAN_RE.test(s) ? `${s.slice(0, 2)}*******${s.slice(-1)}` : s;
};
