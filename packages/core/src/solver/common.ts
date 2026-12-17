import { assertPaise, bpsOf, roundToRupee } from "../money.ts";
import type { Paise } from "../money.ts";
import type {
  AllocationInput,
  AllocationLine,
  AllocationResult,
  OpenInvoice,
  SolverEngine,
} from "./types.ts";

/** One distinct (tds, cash) outcome an invoice can settle at. */
export type EffectiveChoice = { rateBps: number; tds: Paise; cash: Paise };

export type PreparedInvoice = {
  /** Index in the caller's `input.invoices` array. */
  invoiceIndex: number;
  invoice: OpenInvoice;
  /** Distinct (tds, cash) outcomes; the first allowed rate wins when outcomes collide. */
  choices: EffectiveChoice[];
};

export type Prepared = {
  input: AllocationInput;
  invoices: PreparedInvoice[];
  /** Total number of binary choice variables across all invoices. */
  choiceCount: number;
};

/** Maximum number of feasible solutions an engine needs to return (best + 3 alternatives). */
export const MAX_SOLUTIONS = 4;

export function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function validateInput(input: AllocationInput): void {
  assertPaise(input.receipt, "receipt");
  assertPaise(input.tolerance, "tolerance");
  if (input.tolerance < 0) {
    throw new Error(`tolerance must be >= 0 paise, got ${input.tolerance}`);
  }
  if (!Array.isArray(input.invoices)) {
    throw new Error("invoices must be an array");
  }
  const ids = new Set<string>();
  input.invoices.forEach((inv, i) => {
    if (typeof inv.id !== "string" || inv.id.length === 0) {
      throw new Error(`invoices[${i}].id must be a non-empty string`);
    }
    if (ids.has(inv.id)) {
      throw new Error(`duplicate invoice id "${inv.id}"`);
    }
    ids.add(inv.id);
    assertPaise(inv.outstanding, `invoices[${i}].outstanding`);
    if (inv.outstanding < 0) {
      throw new Error(`invoices[${i}].outstanding must be >= 0, got ${inv.outstanding}`);
    }
    assertPaise(inv.tdsBase, `invoices[${i}].tdsBase`);
    for (const o of inv.options ?? []) {
      assertPaise(o.tds, `invoices[${i}].options.tds`);
    }
    if (inv.tdsBase < 0) {
      throw new Error(`invoices[${i}].tdsBase must be >= 0, got ${inv.tdsBase}`);
    }
    if (!Array.isArray(inv.allowedRatesBps)) {
      throw new Error(`invoices[${i}].allowedRatesBps must be an array`);
    }
    for (const rate of inv.allowedRatesBps) {
      if (typeof rate !== "number" || !Number.isSafeInteger(rate) || rate < 0) {
        throw new Error(`invoices[${i}].allowedRatesBps contains an invalid rate: ${String(rate)}`);
      }
    }
  });
}

/**
 * Validate the input and resolve every invoice's allowed rates into effective
 * (tds, cash) choices.
 *
 * Solution identity: a solution is the set of (invoiceId, tds, cash) lines it
 * settles. If two allowed rates on the same invoice produce the exact same tds
 * and cash (e.g. a small tdsBase where 2% and 10% both round to ₹0 or the same
 * rupee), they are the SAME solution; we keep the first such rate in
 * `allowedRatesBps` order as its canonical label. Different rates that produce
 * different cash (or tds) are different solutions.
 */
export function prepare(input: AllocationInput): Prepared {
  validateInput(input);
  const invoices: PreparedInvoice[] = [];
  let choiceCount = 0;
  input.invoices.forEach((invoice, invoiceIndex) => {
    const seen = new Set<string>();
    const choices: EffectiveChoice[] = [];
    for (const { rateBps, tds } of optionsOf(invoice)) {
      const cash = invoice.outstanding - tds;
      const key = `${tds}:${cash}`;
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push({ rateBps, tds, cash });
    }
    choiceCount += choices.length;
    invoices.push({ invoiceIndex, invoice, choices });
  });
  return { input, invoices, choiceCount };
}

/** The (rate label, tds) candidates of an invoice: explicit options, else rates × base rounded to the rupee. */
export function optionsOf(invoice: OpenInvoice): { rateBps: number; tds: Paise }[] {
  if (invoice.options) {
    return invoice.options;
  }
  return invoice.allowedRatesBps.map((rateBps) => ({ rateBps, tds: roundToRupee(bpsOf(invoice.tdsBase, rateBps)) }));
}

export function sumCash(lines: readonly AllocationLine[]): Paise {
  let total = 0;
  for (const line of lines) total += line.cash;
  return total;
}

/** Canonical, order-independent identity of a solution's lines. */
export function solutionKey(lines: readonly AllocationLine[]): string {
  return lines
    .map((l) => `${l.invoiceId}\u0000${l.rateBps}\u0000${l.tds}\u0000${l.cash}`)
    .sort()
    .join("\u0001");
}

/** Best-first ordering: smallest |residual|, then fewest invoices, then canonical key. */
export function compareSolutions(
  receipt: Paise,
  a: readonly AllocationLine[],
  b: readonly AllocationLine[],
): number {
  const da = Math.abs(receipt - sumCash(a));
  const db = Math.abs(receipt - sumCash(b));
  if (da !== db) return da - db;
  if (a.length !== b.length) return a.length - b.length;
  const ka = solutionKey(a);
  const kb = solutionKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

/**
 * Pure safety check for an allocation. Returns human-readable violations; an
 * empty array means the allocation is internally consistent and its cash total
 * is within tolerance of the receipt.
 */
export function verifyAllocation(
  input: AllocationInput,
  lines: readonly AllocationLine[],
): string[] {
  const violations: string[] = [];
  const byId = new Map<string, OpenInvoice>();
  for (const inv of input.invoices) byId.set(inv.id, inv);

  const seen = new Set<string>();
  lines.forEach((line, i) => {
    const label = `line ${i + 1} (invoice "${String(line.invoiceId)}")`;
    const inv = byId.get(line.invoiceId);
    if (seen.has(line.invoiceId)) {
      violations.push(`${label}: duplicate invoice "${String(line.invoiceId)}"`);
    }
    seen.add(line.invoiceId);
    if (inv === undefined) {
      violations.push(`${label}: unknown invoice "${String(line.invoiceId)}"`);
      return;
    }
    const opts = optionsOf(inv);
    if (!opts.some((o) => o.rateBps === line.rateBps)) {
      violations.push(
        `${label}: rate ${String(line.rateBps)} bps is not allowed (allowed: ${opts.map((o) => o.rateBps).join(", ") || "none"})`,
      );
    }
    const match = opts.find((o) => o.rateBps === line.rateBps && o.tds === line.tds) ?? opts.find((o) => o.rateBps === line.rateBps);
    const expectedTds = match ? match.tds : roundToRupee(bpsOf(inv.tdsBase, line.rateBps));
    const expectedCash = inv.outstanding - expectedTds;
    if (line.tds !== expectedTds) {
      violations.push(
        `${label}: tds recomputation mismatch: got ${String(line.tds)}, expected ${expectedTds}`,
      );
    }
    if (line.cash !== expectedCash) {
      violations.push(
        `${label}: cash recomputation mismatch: got ${String(line.cash)}, expected ${expectedCash}`,
      );
    }
  });

  let total = 0;
  let allIntegers = true;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.cash)) allIntegers = false;
    total += line.cash;
  }
  const residual = input.receipt - total;
  if (!allIntegers || Math.abs(residual) > input.tolerance) {
    violations.push(
      `sum outside tolerance: receipt ${input.receipt} − cash total ${total} = ${residual}, allowed ±${input.tolerance}`,
    );
  }
  return violations;
}

/**
 * Turn an engine's raw feasible solutions (any order, up to 4) into the public
 * result shape: sorted best-first, de-duplicated, capped at 4.
 */
export function finalize(
  input: AllocationInput,
  engine: SolverEngine,
  rawSolutions: readonly AllocationLine[][],
  ms: number,
): AllocationResult {
  const sorted = [...rawSolutions].sort((a, b) => compareSolutions(input.receipt, a, b));
  const seen = new Set<string>();
  const solutions: AllocationLine[][] = [];
  for (const lines of sorted) {
    const key = solutionKey(lines);
    if (seen.has(key)) continue;
    seen.add(key);
    solutions.push(lines);
    if (solutions.length === MAX_SOLUTIONS) break;
  }

  if (solutions.length === 0) {
    return { status: "infeasible", solution: null, alternatives: [], residual: 0, ms, engine };
  }
  const best = solutions[0]!;
  const multiple = solutions.length > 1;
  return {
    status: multiple ? "multiple" : "unique",
    solution: best,
    alternatives: multiple ? solutions.slice(1) : [],
    residual: input.receipt - sumCash(best),
    ms,
    engine,
  };
}
