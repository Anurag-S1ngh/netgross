import type { AllocationInput, AllocationResult, SolverEngine } from "./types.ts";
import { finalize, prepare } from "./common.ts";
import { SolverBudgetError, solveWithDp } from "./dp.ts";
import { loadHighsOnce, solveWithHighs } from "./highs.ts";

export type {
  AllocationInput,
  AllocationLine,
  AllocationResult,
  OpenInvoice,
  SolverEngine,
} from "./types.ts";
export { verifyAllocation } from "./common.ts";
export { DP_MAX_STATES } from "./dp.ts";

const dpOrTooLarge = (prepared: ReturnType<typeof prepare>, started: number): AllocationResult => {
  try {
    return finalize(prepared.input, "dp", solveWithDp(prepared), elapsedMs(started));
  } catch (err) {
    if (err instanceof SolverBudgetError) {
      return { status: "too_large", solution: null, alternatives: [], residual: 0, ms: elapsedMs(started), engine: "dp" };
    }
    throw err;
  }
};

/**
 * Latency budget (ms) for the default `allocate()` call's HiGHS attempt. Tiny
 * allocations finish well inside this; anything that needs longer is solved by
 * the exact DP engine instead (result.engine === "dp").
 */
export const HIGHS_LATENCY_BUDGET_MS = 10;

/**
 * Largest number of effective (invoice, rate) choices for which `allocate()`
 * tries HiGHS first. Subset-sum MIPs grow hard quickly for branch-and-bound:
 * beyond this size HiGHS reliably takes longer than the DP engine, so
 * `allocate()` goes straight to DP. Use `allocateWithEngine(input, "highs")`
 * to force the unbudgeted MILP engine for any size.
 */
export const HIGHS_MAX_CHOICES = 12;

function elapsedMs(started: number): number {
  return Math.round((performance.now() - started) * 1000) / 1000;
}

/**
 * Allocate a lump-sum receipt across open invoices, NET of TDS, using the
 * requested engine explicitly.
 *
 * - "highs": HiGHS MILP via WASM (throws if the runtime cannot be loaded).
 * - "dp": exact bounded dynamic program over paise (no WASM dependency).
 *
 * Both engines return the same best-first semantics: `solution` minimises
 * |receipt − Σ cash|, then the number of invoices; `alternatives` holds up to
 * three further feasible solutions; `status` is "unique" only when exactly one
 * feasible (subset, rate-choice) combination exists.
 */
export async function allocateWithEngine(
  input: AllocationInput,
  engine: SolverEngine,
): Promise<AllocationResult> {
  const started = performance.now();
  const prepared = prepare(input);
  if (engine === "dp") {
    return dpOrTooLarge(prepared, started);
  }
  const highs = await loadHighsOnce();
  if (highs === null) {
    throw new Error("HiGHS WASM runtime could not be loaded");
  }
  return finalize(prepared.input, "highs", solveWithHighs(prepared, highs), elapsedMs(started));
}

/**
 * Default entry point: HiGHS MILP engine for small allocations, with the exact
 * DP engine as the automatic fallback if the WASM runtime fails to load,
 * HiGHS errors out, HiGHS cannot prove its answer within
 * HIGHS_LATENCY_BUDGET_MS, or the model has more than HIGHS_MAX_CHOICES
 * binary choices (where HiGHS is reliably slower than DP). `engine` in the
 * result always names the engine that actually produced the answer. The WASM
 * module is loaded once per process and reused.
 */
export async function allocate(input: AllocationInput): Promise<AllocationResult> {
  const started = performance.now();
  const prepared = prepare(input);

  const highs = await loadHighsOnce();
  if (highs !== null && prepared.choiceCount <= HIGHS_MAX_CHOICES) {
    try {
      const solutions = solveWithHighs(prepared, highs, HIGHS_LATENCY_BUDGET_MS);
      return finalize(prepared.input, "highs", solutions, elapsedMs(started));
    } catch {
      // Fall through to the pure-code DP engine.
    }
  }

  return dpOrTooLarge(prepared, started);
}
