import type { AllocationLine } from "./types.ts";
import {
  compareSolutions,
  gcd,
  MAX_SOLUTIONS,
  type EffectiveChoice,
  type Prepared,
  type PreparedInvoice,
} from "./common.ts";

/** Max live partial sums per layer. Beyond this the case goes to a human (status "too_large"). */
export const DP_MAX_STATES = 400_000;

export class SolverBudgetError extends Error {}

type DpNode = { prev: DpNode | null; item: number; choice: number };
type DpEntry = { count: number; node: DpNode | null };

type DpOption = { scaled: number; choice: EffectiveChoice };
type DpItem = {
  pi: PreparedInvoice;
  options: DpOption[];
  minScaled: number;
  maxScaled: number;
};

function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

function ceilDiv(a: number, b: number): number {
  const q = -Math.floor(-a / b);
  return q === 0 ? 0 : q;
}

/**
 * Exact bounded DP over paise.
 *
 * Every effective cash amount is divided by their GCD g (rupee-denominated
 * invoices give g = 100), so sums live in scaled integer units and the target
 * window becomes [ceil((receipt−tol)/g), floor((receipt+tol)/g)]. We walk the
 * invoices once, keeping for each reachable partial sum only the 4 partial
 * paths with the fewest invoices (a path ranked below 4 others at the same sum
 * can never enter the global top 4, since every continuation adds the same
 * future choices and the same number of invoices to all of them). Partial sums
 * that cannot reach the window even with the best/worst remaining choices are
 * dropped immediately.
 *
 * Returns up to 4 feasible solutions, best-first by (|residual|, invoice count).
 */
export function solveWithDp(prepared: Prepared): AllocationLine[][] {
  const { receipt, tolerance } = prepared.input;
  const active = prepared.invoices.filter((pi) => pi.choices.length > 0);
  if (active.length === 0) {
    return Math.abs(receipt) <= tolerance ? [[]] : [];
  }

  let g = 0;
  for (const pi of active) {
    for (const ch of pi.choices) g = gcd(g, ch.cash);
  }
  if (g === 0) g = 1;

  const ls = ceilDiv(receipt - tolerance, g);
  const us = floorDiv(receipt + tolerance, g);
  if (ls > us) return [];

  const items: DpItem[] = active.map((pi) => {
    const options: DpOption[] = pi.choices.map((choice) => ({
      scaled: choice.cash / g,
      choice,
    }));
    let minScaled = Infinity;
    let maxScaled = -Infinity;
    for (const o of options) {
      if (o.scaled < minScaled) minScaled = o.scaled;
      if (o.scaled > maxScaled) maxScaled = o.scaled;
    }
    return { pi, options, minScaled, maxScaled };
  });
  // Largest invoices first: partial sums exceed the upper bound sooner and the
  // remaining-capacity bound tightens earlier.
  items.sort((a, b) => b.maxScaled - a.maxScaled || a.pi.invoiceIndex - b.pi.invoiceIndex);

  const m = items.length;
  const suffixMin = new Array<number>(m + 1).fill(0);
  const suffixMax = new Array<number>(m + 1).fill(0);
  for (let i = m - 1; i >= 0; i--) {
    const item = items[i]!;
    suffixMin[i] = suffixMin[i + 1]! + Math.min(0, item.minScaled);
    suffixMax[i] = suffixMax[i + 1]! + Math.max(0, item.maxScaled);
  }
  if (suffixMin[0]! > us || suffixMax[0]! < ls) return [];

  let layer = new Map<number, DpEntry[]>();
  layer.set(0, [{ count: 0, node: null }]);

  for (let i = 0; i < m; i++) {
    const item = items[i]!;
    const minAfter = suffixMin[i + 1]!;
    const maxAfter = suffixMax[i + 1]!;
    const next = new Map<number, DpEntry[]>();

    const add = (
      sum: number,
      count: number,
      prevNode: DpNode | null,
      itemIdx: number,
      choiceIdx: number,
    ): void => {
      if (sum + minAfter > us || sum + maxAfter < ls) return;
      const existing = next.get(sum);
      if (existing !== undefined && existing.length >= MAX_SOLUTIONS) {
        if (count >= existing[existing.length - 1]!.count) return;
      }
      const node: DpNode | null =
        itemIdx < 0 ? prevNode : { prev: prevNode, item: itemIdx, choice: choiceIdx };
      const entry: DpEntry = { count, node };
      if (existing === undefined) {
        next.set(sum, [entry]);
        return;
      }
      let idx = existing.length;
      while (idx > 0 && existing[idx - 1]!.count > count) idx--;
      existing.splice(idx, 0, entry);
      if (existing.length > MAX_SOLUTIONS) existing.pop();
    };

    for (const [sum, entries] of layer) {
      for (const entry of entries) {
        add(sum, entry.count, entry.node, -1, -1); // skip this invoice
        for (let c = 0; c < item.options.length; c++) {
          add(sum + item.options[c]!.scaled, entry.count + 1, entry.node, i, c);
        }
      }
    }
    layer = next;
    if (layer.size === 0) return [];
    if (layer.size > DP_MAX_STATES) {
      throw new SolverBudgetError(`DP exceeded ${DP_MAX_STATES} states after ${i + 1}/${m} invoices`);
    }
  }

  const found: AllocationLine[][] = [];
  for (const [sum, entries] of layer) {
    if (Math.abs(receipt - g * sum) > tolerance) continue; // defensive; suffix bounds guarantee it
    for (const entry of entries) {
      const picked: Array<{ pi: PreparedInvoice; choice: EffectiveChoice }> = [];
      for (let node = entry.node; node !== null; node = node.prev) {
        const it = items[node.item]!;
        picked.push({ pi: it.pi, choice: it.options[node.choice]!.choice });
      }
      picked.sort((a, b) => a.pi.invoiceIndex - b.pi.invoiceIndex);
      found.push(
        picked.map(({ pi, choice }) => ({
          invoiceId: pi.invoice.id,
          rateBps: choice.rateBps,
          tds: choice.tds,
          cash: choice.cash,
        })),
      );
    }
  }
  found.sort((a, b) => compareSolutions(receipt, a, b));
  return found.slice(0, MAX_SOLUTIONS);
}
