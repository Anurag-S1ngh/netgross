/** Formatting helpers shared by server and client components. Money is always integer paise. */

export const inr = (paise: number): string => {
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  return `${neg ? "-" : ""}₹${rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3}.${frac}`;
};

export const num = (n: number): string => n.toLocaleString("en-IN");

export const pct = (part: number, total: number): string => `${total === 0 ? "0.0" : ((part / total) * 100).toFixed(1)}%`;

export const STATUS_LABELS: Record<string, string> = {
  settled: "Settled",
  settled_with_exception: "Settled with exception",
  open: "Open",
  partly_open: "Part-paid",
};

export const NATURE_LABELS: Record<string, string> = {
  contractor_individual: "Contractor (individual/HUF)",
  contractor_other: "Contractor (company/firm)",
  fees_technical: "Technical services",
  fees_professional: "Professional fees",
  director_fees: "Director's fees",
  commission: "Commission or brokerage",
  rent_plant: "Rent — plant & machinery",
  rent_building: "Rent — land/building",
  goods_purchase: "Purchase of goods",
  ecommerce: "E-commerce",
};

export const ACTOR_LABELS: Record<string, string> = {
  rule: "Rule",
  solver: "Allocation solver",
  llm: "AI reader",
  verifier: "Code verifier",
  human: "Human",
};

export const DEDUCTED_FROM_LABELS: Record<string, string> = {
  receipt: "Matched receipt",
  statement: "Statement row",
};

export const STATEMENT_LABELS: Record<string, string> = {
  "26AS": "Old AIS / 26AS (1961 Act)",
  F168: "Form 168 (2025 Act)",
};
