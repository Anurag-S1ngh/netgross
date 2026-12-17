import type { Paise } from "../money.ts";

/**
 * One open invoice as seen by the allocation solver. All amounts are integer paise.
 */
export type OpenInvoice = {
  id: string;
  /** Amount still owed, GST-inclusive. */
  outstanding: Paise;
  /** Amount TDS is computed on (usually taxable value excluding GST). */
  tdsBase: Paise;
  /**
   * Candidate TDS rates in basis points, e.g. [0, 200, 1000]; 0 means no TDS.
   * An empty list makes the invoice unselectable. Duplicate rates, and rates
   * that yield the same (tds, cash) for this invoice, collapse into one choice
   * labelled with the first such rate listed here.
   */
  allowedRatesBps: number[];
  /**
   * Explicit candidate deductions. When present, these replace `allowedRatesBps × tdsBase`:
   * each option settles the invoice with exactly this TDS (cash = outstanding − tds). Used when
   * the deductor may have used a different base (GST-inclusive), rounding or catch-up amount.
   * `rateBps` is a label carried through to the solution.
   */
  options?: { rateBps: number; tds: Paise }[];
};

/**
 * Allocation request. Choosing the empty subset is allowed: if
 * |receipt| ≤ tolerance then settling no invoice is feasible (and is the
 * fewest-invoice explanation of that receipt).
 */
export type AllocationInput = {
  /** Lump-sum bank credit received, in paise. */
  receipt: Paise;
  invoices: OpenInvoice[];
  /** Feasibility band: |receipt − Σ cash| ≤ tolerance, in paise (e.g. 200 = ₹2). */
  tolerance: Paise;
};

export type AllocationLine = {
  invoiceId: string;
  rateBps: number;
  tds: Paise;
  cash: Paise;
};

export type AllocationResult = {
  /** "too_large": search budget exhausted; never guess, send to a human. */
  status: "unique" | "multiple" | "infeasible" | "too_large";
  /** Best feasible solution: smallest |residual|, then fewest invoices; null when infeasible. */
  solution: AllocationLine[] | null;
  /** Up to 3 further feasible solutions (next-best first) when status is "multiple". */
  alternatives: AllocationLine[][];
  /** receipt − Σ cash of `solution` (0 when infeasible). */
  residual: Paise;
  /** Wall-clock milliseconds spent in the allocate call. */
  ms: number;
  engine: "highs" | "dp";
};

export type SolverEngine = "highs" | "dp";
