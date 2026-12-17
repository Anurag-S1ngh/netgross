/** All money is integer paise. Never floats. */
export type Paise = number;

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

export const rupees = (p: Paise): string => inr.format(p / 100);

/** Basis points of an amount, rounded half-up to the paisa. 1% = 100 bps. */
export const bpsOf = (amount: Paise, bps: number): Paise => Math.round((amount * bps) / 10_000);

/** TDS is rounded to the nearest rupee in practice; keep it explicit and in one place. */
export const roundToRupee = (p: Paise): Paise => Math.round(p / 100) * 100;

export const sum = (xs: readonly Paise[]): Paise => xs.reduce((a, b) => a + b, 0);

/** "1,23,456.78" / "₹123456.7" → paise, exactly (regex, no parseFloat). */
export const parseRupees = (raw: string): Paise => {
  const s = raw.replace(/[₹,\s]/g, "");
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) {
    throw new Error(`"${raw}" is not a rupee amount`);
  }
  const p = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] === "-" ? -p : p;
};

export const assertPaise = (v: unknown, label: string): Paise => {
  if (typeof v !== "number" || !Number.isSafeInteger(v)) {
    throw new Error(`${label} must be integer paise, got ${String(v)}`);
  }
  return v;
};
