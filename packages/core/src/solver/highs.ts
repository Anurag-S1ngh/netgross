import loadHighs from "highs";
import type { Highs, LegacyHighsSolution } from "highs";
import type { AllocationLine } from "./types.ts";
import {
  gcd,
  MAX_SOLUTIONS,
  verifyAllocation,
  type EffectiveChoice,
  type Prepared,
  type PreparedInvoice,
} from "./common.ts";

const SOLVER_OPTIONS = {
  output_flag: false,
  // Exact lexicographic objective: no relative/absolute MIP gap shortcuts.
  mip_rel_gap: 0,
  mip_abs_gap: 0,
  // Root/sub-MIP heuristics burn many LP solves (and wall time) before proving
  // infeasibility on tiny subset-sum models; branch-and-bound alone is faster.
  mip_heuristic_effort: 0,
} as const;

/** Thrown when a time-budgeted HiGHS run cannot finish (caller falls back to DP). */
export class SolverBudgetExceededError extends Error {
  constructor(message = "HiGHS exceeded its latency budget") {
    super(message);
    this.name = "SolverBudgetExceededError";
  }
}

let highsPromise: Promise<Highs | null> | null = null;

/**
 * Load the HiGHS WASM runtime once per process and reuse it for every solve.
 * Resolves to null if the runtime cannot be loaded, so callers can fall back
 * to the DP engine.
 */
export function loadHighsOnce(): Promise<Highs | null> {
  if (highsPromise === null) {
    highsPromise = loadHighs().catch(() => null);
  }
  return highsPromise;
}

type VarRef = { name: string; pi: PreparedInvoice; choice: EffectiveChoice; scaledCash: number };

type Model = {
  vars: VarRef[];
  objective: string;
  invoiceRows: string[];
  bandLo: string;
  bandHi: string;
  devPos: string;
  devNeg: string;
  bandLower: number;
  bandUpper: number;
  receiptScaled: number;
  dUpper: number;
  varNames: string[];
};

function formatNumber(x: number): string {
  if (!Number.isFinite(x)) throw new Error(`non-finite number in LP model: ${x}`);
  const s = String(x);
  if (!s.includes("e") && !s.includes("E")) return s;
  // CPLEX LP text is safest with plain decimal notation (no 1e-7 style).
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(s);
  if (!m) return s;
  const sign = m[1] ?? "";
  const intPart = m[2] ?? "0";
  const fracPart = m[3] ?? "";
  const exp = Number(m[4]);
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  let out: string;
  if (pointPos <= 0) {
    out = `0.${"0".repeat(-pointPos)}${digits}`;
  } else if (pointPos >= digits.length) {
    out = digits + "0".repeat(pointPos - digits.length);
  } else {
    out = `${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
  }
  return sign + out;
}

function formatExpr(terms: ReadonlyArray<readonly [number, string]>): string {
  let out = "";
  for (const [coef, name] of terms) {
    if (coef === 0) continue;
    const abs = Math.abs(coef);
    const body = abs === 1 ? name : `${formatNumber(abs)} ${name}`;
    if (out === "") {
      out = coef < 0 ? `-${body}` : body;
    } else {
      out += coef < 0 ? ` - ${body}` : ` + ${body}`;
    }
  }
  return out;
}

function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

function ceilDiv(a: number, b: number): number {
  const q = -Math.floor(-a / b);
  return q === 0 ? 0 : q;
}

function lineOf(pi: PreparedInvoice, choice: EffectiveChoice): AllocationLine {
  return {
    invoiceId: pi.invoice.id,
    rateBps: choice.rateBps,
    tds: choice.tds,
    cash: choice.cash,
  };
}

function varName(pi: PreparedInvoice, choiceIdx: number): string {
  return `x${pi.invoiceIndex}_${choiceIdx}`;
}

/**
 * MILP model (cash scaled by g = gcd of all |cash| values for numerical
 * stability; d is the residual in scaled units):
 *
 *   binary x[i][c] for each invoice i and effective choice c
 *   Σ_c x[i][c] ≤ 1                                     (at most one rate per invoice)
 *   ceil((receipt − tol)/g) ≤ Σ (cash[i][c]/g)·x[i][c] ≤ floor((receipt + tol)/g)
 *   T + d ≥ receipt/g,  T − d ≤ receipt/g,  d ≥ 0       (d = |receipt/g − T|)
 *   minimise (n+1)·g·d + Σ x[i][c]
 *
 * At integer x, g·d = |receipt − Σ cash| is an integer in paise and
 * 0 ≤ Σ x ≤ n < n+1, so the objective is exactly lexicographic: minimise
 * |residual| first, then the invoice count. Uniqueness is established by
 * adding a no-good cut excluding each found binary assignment and re-solving,
 * up to 4 solutions.
 */
function buildModel(
  prepared: Prepared,
  active: readonly PreparedInvoice[],
  receipt: number,
  tolerance: number,
  g: number,
  bandLower: number,
  bandUpper: number,
): Model {
  const vars: VarRef[] = [];
  const invoiceRows: string[] = [];

  for (const pi of active) {
    const names: string[] = [];
    pi.choices.forEach((choice, c) => {
      const name = varName(pi, c);
      names.push(name);
      vars.push({ name, pi, choice, scaledCash: choice.cash / g });
    });
    invoiceRows.push(`inv${pi.invoiceIndex}: ${formatExpr(names.map((n) => [1, n] as const))} <= 1`);
  }

  const cashTerms: Array<[number, string]> = vars.map((v) => [v.scaledCash, v.name]);
  const cashExpr = formatExpr(cashTerms);
  const varNames = vars.map((v) => v.name);
  const receiptScaled = receipt / g;
  // (n+1)·g·d is the residual in paise times (n+1); n+1 exceeds the max count.
  const dCoef = (prepared.invoices.length + 1) * g;
  const objective = formatExpr([[dCoef, "d"], ...vars.map((v) => [1, v.name] as const)]);

  return {
    vars,
    objective,
    invoiceRows,
    bandLo: cashExpr,
    bandHi: cashExpr,
    devPos: formatExpr([...cashTerms, [1, "d"]]),
    devNeg: formatExpr([...cashTerms, [-1, "d"]]),
    bandLower,
    bandUpper,
    receiptScaled,
    dUpper: tolerance / g + 1e-6,
    varNames,
  };
}

function buildLp(model: Model, cuts: readonly string[]): string {
  const lines: string[] = [];
  lines.push("Minimize");
  lines.push(` obj: ${model.objective}`);
  lines.push("Subject To");
  for (const row of model.invoiceRows) lines.push(` ${row}`);
  lines.push(` band_lo: ${model.bandLo} >= ${formatNumber(model.bandLower)}`);
  lines.push(` band_hi: ${model.bandHi} <= ${formatNumber(model.bandUpper)}`);
  lines.push(` dev_pos: ${model.devPos} >= ${formatNumber(model.receiptScaled)}`);
  lines.push(` dev_neg: ${model.devNeg} <= ${formatNumber(model.receiptScaled)}`);
  cuts.forEach((cut, k) => lines.push(` cut${k}: ${cut}`));
  lines.push("Bounds");
  lines.push(` 0 <= d <= ${formatNumber(model.dUpper)}`);
  lines.push("Binaries");
  lines.push(` ${model.varNames.join(" ")}`);
  lines.push("End");
  return lines.join("\n");
}

function noGoodCut(varNames: readonly string[], chosen: ReadonlySet<string>): string {
  // Σ_chosen x − Σ_unchosen x ≤ |chosen| − 1 excludes exactly this binary vector.
  const terms: Array<[number, string]> = varNames.map((name) => [
    chosen.has(name) ? 1 : -1,
    name,
  ]);
  return `${formatExpr(terms)} <= ${chosen.size - 1}`;
}

function primalOf(solution: LegacyHighsSolution, name: string): number {
  const columns = solution.Columns as Record<string, { Primal?: number } | undefined>;
  const col = columns[name];
  if (col === undefined || typeof col.Primal !== "number") {
    throw new Error(`HiGHS solution is missing column "${name}"`);
  }
  return col.Primal;
}

/**
 * Solve with the preloaded HiGHS WASM runtime. Returns up to 4 feasible
 * solutions (best-first order is applied by finalize()).
 *
 * When `budgetMs` is given, the whole multi-solve run is limited to that wall
 * time; if HiGHS cannot finish, SolverBudgetExceededError is thrown so the
 * caller can fall back to the exact DP engine. Without a budget, HiGHS runs
 * to proven optimality/infeasibility.
 */
export function solveWithHighs(
  prepared: Prepared,
  highs: Highs,
  budgetMs?: number,
): AllocationLine[][] {
  const { receipt, tolerance } = prepared.input;
  const deadline = budgetMs === undefined ? null : performance.now() + budgetMs;

  const allCashNonNegative = prepared.invoices.every((pi) =>
    pi.choices.every((ch) => ch.cash >= 0),
  );
  const upper = receipt + tolerance;

  // Valid pruning when every cash amount is >= 0: a choice whose cash alone
  // exceeds receipt + tolerance can never appear in a feasible solution.
  const active: PreparedInvoice[] = [];
  for (const pi of prepared.invoices) {
    const choices = allCashNonNegative
      ? pi.choices.filter((ch) => ch.cash <= upper)
      : pi.choices;
    if (choices.length > 0) active.push({ ...pi, choices });
  }

  const anyNonZeroCash = active.some((pi) => pi.choices.some((ch) => ch.cash !== 0));

  // Degenerate case: no remaining choice moves cash (also covers "no selectable
  // invoices"). Σ cash is always 0, so the LP band rows would be empty.
  if (!anyNonZeroCash) {
    if (Math.abs(receipt) > tolerance) return [];
    const solutions: AllocationLine[][] = [[]];
    outer: for (const pi of active) {
      for (const choice of pi.choices) {
        if (solutions.length >= MAX_SOLUTIONS) break outer;
        solutions.push([lineOf(pi, choice)]);
      }
    }
    return solutions;
  }

  let g = 0;
  for (const pi of active) {
    for (const ch of pi.choices) g = gcd(g, ch.cash);
  }
  if (g === 0) g = 1;

  const bandLower = ceilDiv(receipt - tolerance, g);
  const bandUpper = floorDiv(receipt + tolerance, g);
  if (bandLower > bandUpper) return [];

  const model = buildModel(prepared, active, receipt, tolerance, g, bandLower, bandUpper);
  const cuts: string[] = [];
  const solutions: AllocationLine[][] = [];
  let consecutiveRejects = 0;

  while (solutions.length < MAX_SOLUTIONS) {
    const lp = buildLp(model, cuts);
    let result: LegacyHighsSolution;
    if (deadline === null) {
      result = highs.solve(lp, SOLVER_OPTIONS);
    } else {
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) throw new SolverBudgetExceededError();
      result = highs.solve(lp, { ...SOLVER_OPTIONS, time_limit: remainingMs / 1000 });
    }
    if (result.Status === "Infeasible") break;
    if (result.Status === "Time limit reached" || result.Status === "Iteration limit reached") {
      throw new SolverBudgetExceededError(`HiGHS stopped early: ${result.Status}`);
    }
    if (result.Status !== "Optimal") {
      throw new Error(`HiGHS returned status "${result.Status}"`);
    }

    const chosenSet = new Set<string>();
    for (const v of model.vars) {
      if (primalOf(result, v.name) > 0.5) chosenSet.add(v.name);
    }

    // Rebuild lines in input invoice order using exact integer arithmetic.
    const lines: AllocationLine[] = [];
    for (const pi of active) {
      let picked: EffectiveChoice | null = null;
      for (let c = 0; c < pi.choices.length; c++) {
        const choice = pi.choices[c]!;
        if (chosenSet.has(varName(pi, c))) picked = choice;
      }
      if (picked !== null) lines.push(lineOf(pi, picked));
    }

    // Exclude this exact binary assignment before anything else.
    cuts.push(noGoodCut(model.varNames, chosenSet));

    const violations = verifyAllocation(prepared.input, lines);
    if (violations.length === 0) {
      solutions.push(lines);
      consecutiveRejects = 0;
    } else if (++consecutiveRejects > 8) {
      throw new Error(`HiGHS assignment failed verification: ${violations[0]}`);
    }
  }
  return solutions;
}
