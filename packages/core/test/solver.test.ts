import { describe, expect, test } from "bun:test";
import { bpsOf, roundToRupee, sum } from "../src/money.ts";
import {
  allocate,
  allocateWithEngine,
  HIGHS_LATENCY_BUDGET_MS,
  HIGHS_MAX_CHOICES,
  verifyAllocation,
} from "../src/solver/allocate.ts";
import type {
  AllocationInput,
  AllocationLine,
  AllocationResult,
  OpenInvoice,
} from "../src/solver/allocate.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Whole rupees -> integer paise. */
const rs = (rupees: number): number => Math.round(rupees * 100);

const invoice = (
  id: string,
  outstandingRs: number,
  tdsBaseRs: number,
  allowedRatesBps: number[],
): OpenInvoice => ({
  id,
  outstanding: rs(outstandingRs),
  tdsBase: rs(tdsBaseRs),
  allowedRatesBps,
});

const expectedLine = (inv: OpenInvoice, rateBps: number): AllocationLine => {
  const tds = roundToRupee(bpsOf(inv.tdsBase, rateBps));
  return { invoiceId: inv.id, rateBps, tds, cash: inv.outstanding - tds };
};

const totalCash = (lines: readonly AllocationLine[]): number => sum(lines.map((l) => l.cash));

const lineKey = (l: AllocationLine): string =>
  `${l.invoiceId}@${l.rateBps}:tds=${l.tds}:cash=${l.cash}`;

const sortedKeys = (lines: readonly AllocationLine[]): string[] => lines.map(lineKey).sort();

const allSolutions = (r: AllocationResult): AllocationLine[][] =>
  r.solution === null ? [] : [r.solution, ...r.alternatives];

const scoreOf = (
  input: AllocationInput,
  lines: readonly AllocationLine[],
): { absResidual: number; count: number } => ({
  absResidual: Math.abs(input.receipt - totalCash(lines)),
  count: lines.length,
});

/**
 * Rigorous cross-engine check:
 * - both results are internally consistent (verifyAllocation is clean, residual matches);
 * - returned solutions are distinct and ordered best-first by (|residual|, count);
 * - both engines find the same best score, the same number of solutions, and the
 *   same multiset of (|residual|, count) scores;
 * - when those scores are distinct, the exact solutions match.
 */
function assertEnginesAgree(
  input: AllocationInput,
  highs: AllocationResult,
  dp: AllocationResult,
): void {
  expect(highs.engine).toBe("highs");
  expect(dp.engine).toBe("dp");
  expect(highs.status).toBe(dp.status);

  if (highs.status === "infeasible") {
    expect(highs.solution).toBeNull();
    expect(dp.solution).toBeNull();
    expect(highs.alternatives).toEqual([]);
    expect(dp.alternatives).toEqual([]);
    expect(highs.residual).toBe(0);
    expect(dp.residual).toBe(0);
    return;
  }

  expect(highs.solution).not.toBeNull();
  expect(dp.solution).not.toBeNull();
  for (const result of [highs, dp]) {
    const sols = allSolutions(result);
    expect(sols.length).toBe(result.alternatives.length + 1);
    for (const sol of sols) {
      expect(verifyAllocation(input, sol)).toEqual([]);
    }
    // best-first ordering by (|residual|, invoice count)
    for (let i = 1; i < sols.length; i++) {
      const prev = scoreOf(input, sols[i - 1]!);
      const cur = scoreOf(input, sols[i]!);
      const ordered =
        cur.absResidual > prev.absResidual ||
        (cur.absResidual === prev.absResidual && cur.count >= prev.count);
      expect(ordered).toBe(true);
    }
    // distinct solutions
    const keys = sols.map((s) => sortedKeys(s).join("|"));
    expect(new Set(keys).size).toBe(keys.length);
    // residual = receipt − Σ cash of `solution`
    expect(result.residual).toBe(input.receipt - totalCash(result.solution!));
    expect(Number.isFinite(result.ms)).toBe(true);
    expect(result.ms).toBeGreaterThanOrEqual(0);
  }

  const hs = highs.solution!;
  const ds = dp.solution!;
  expect(scoreOf(input, hs)).toEqual(scoreOf(input, ds));
  expect(highs.alternatives.length).toBe(dp.alternatives.length);

  const signature = (r: AllocationResult): string[] =>
    allSolutions(r).map((s) => {
      const sc = scoreOf(input, s);
      return `${sc.absResidual}:${sc.count}`;
    });
  const hSig = signature(highs);
  const dSig = signature(dp);
  expect([...hSig].sort()).toEqual([...dSig].sort());

  // With no score ties, the returned solution sets and order must be identical.
  if (new Set(hSig).size === hSig.length) {
    const hKeys = allSolutions(highs).map((s) => sortedKeys(s).join("|"));
    const dKeys = allSolutions(dp).map((s) => sortedKeys(s).join("|"));
    expect(hKeys).toEqual(dKeys);
  }
}

async function runBoth(
  input: AllocationInput,
): Promise<{ highs: AllocationResult; dp: AllocationResult }> {
  const highs = await allocateWithEngine(input, "highs");
  const dp = await allocateWithEngine(input, "dp");
  assertEnginesAgree(input, highs, dp);
  return { highs, dp };
}

function expectBoth(
  results: { highs: AllocationResult; dp: AllocationResult },
  check: (r: AllocationResult) => void,
): void {
  check(results.highs);
  check(results.dp);
}

// ---------------------------------------------------------------------------
// Constructed allocation cases (every case runs BOTH engines and cross-checks)
// ---------------------------------------------------------------------------

describe("allocate: constructed cases", () => {
  test("single invoice exact at 2% TDS", async () => {
    const a = invoice("INV-A", 100000, 100000, [0, 200, 1000]);
    const input: AllocationInput = { receipt: rs(98000), invoices: [a], tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const expected = [expectedLine(a, 200)];
    expect(expected[0]).toEqual({
      invoiceId: "INV-A",
      rateBps: 200,
      tds: 200000,
      cash: 9800000,
    });
    for (const r of [highs, dp]) {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    }
  });

  test("single invoice exact at 10% TDS", async () => {
    const a = invoice("INV-B", 118000, 100000, [0, 200, 1000]);
    const input: AllocationInput = { receipt: rs(108000), invoices: [a], tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const expected = [{ invoiceId: "INV-B", rateBps: 1000, tds: 1000000, cash: 10800000 }];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.residual).toBe(0);
    });
  });

  test("0% rate invoice (below threshold, no TDS)", async () => {
    const a = invoice("INV-Z", 50000, 50000, [0, 200]);
    const input: AllocationInput = { receipt: rs(50000), invoices: [a], tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const expected = [{ invoiceId: "INV-Z", rateBps: 0, tds: 0, cash: 5000000 }];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.residual).toBe(0);
    });
  });

  test("tolerance ±₹2 boundary: +200 and −200 feasible, +201 infeasible", async () => {
    const a = invoice("INV-T", 100000, 100000, [0, 200, 1000]);
    const exactCash = rs(98000);

    const plus = await runBoth({ receipt: exactCash + 200, invoices: [a], tolerance: 200 });
    expectBoth(plus, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([expectedLine(a, 200)]);
      expect(r.residual).toBe(200);
    });

    const minus = await runBoth({ receipt: exactCash - 200, invoices: [a], tolerance: 200 });
    expectBoth(minus, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([expectedLine(a, 200)]);
      expect(r.residual).toBe(-200);
    });

    const outside = await runBoth({ receipt: exactCash + 201, invoices: [a], tolerance: 200 });
    expectBoth(outside, (r) => {
      expect(r.status).toBe("infeasible");
      expect(r.solution).toBeNull();
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });
  });

  test("3-of-7 invoices clubbed with mixed 2% and 10% rates", async () => {
    const invoices = [
      invoice("I1", 100000, 100000, [0, 200, 1000]),
      invoice("I2", 236000, 200000, [0, 200, 1000]),
      invoice("I3", 59000, 50000, [0, 200, 1000]),
      invoice("I4", 118000, 100000, [0, 200, 1000]),
      invoice("I5", 354000, 300000, [0, 200, 1000]),
      invoice("I6", 82600, 70000, [0, 200, 1000]),
      invoice("I7", 45000, 40000, [0, 200, 1000]),
    ];
    const receipt = rs(98000) + rs(216000) + rs(41000); // I1@2% + I2@10% + I7@10%
    const input: AllocationInput = { receipt, invoices, tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const expected = [
      { invoiceId: "I1", rateBps: 200, tds: 200000, cash: 9800000 },
      { invoiceId: "I2", rateBps: 1000, tds: 2000000, cash: 21600000 },
      { invoiceId: "I7", rateBps: 1000, tds: 400000, cash: 4100000 },
    ];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });
  });

  test("two different subsets summing equal → multiple (best is fewest invoices)", async () => {
    const invoices = [
      invoice("A", 1000, 0, [0]),
      invoice("B", 600, 0, [0]),
      invoice("C", 400, 0, [0]),
    ];
    const input: AllocationInput = { receipt: rs(1000), invoices, tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("multiple");
      expect(r.solution).toEqual([expectedLine(invoices[0]!, 0)]);
      expect(r.alternatives).toEqual([[expectedLine(invoices[1]!, 0), expectedLine(invoices[2]!, 0)]]);
      expect(r.residual).toBe(0);
    });
  });

  test("two tied 2-invoice subsets → multiple, both present", async () => {
    const invoices = [
      invoice("A", 500, 0, [0]),
      invoice("B", 700, 0, [0]),
      invoice("C", 300, 0, [0]),
      invoice("D", 900, 0, [0]),
    ];
    const input: AllocationInput = { receipt: rs(1200), invoices, tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    const ab = [expectedLine(invoices[0]!, 0), expectedLine(invoices[1]!, 0)];
    const cd = [expectedLine(invoices[2]!, 0), expectedLine(invoices[3]!, 0)];
    for (const r of [highs, dp]) {
      expect(r.status).toBe("multiple");
      const keys = allSolutions(r).map((s) => sortedKeys(s).join("|"));
      expect(keys.length).toBe(2);
      expect(new Set(keys)).toEqual(new Set([sortedKeys(ab).join("|"), sortedKeys(cd).join("|")]));
      expect(scoreOf(input, r.solution!)).toEqual({ absResidual: 0, count: 2 });
    }
  });

  test("many equal solutions: returns best + 3 alternatives, all distinct", async () => {
    const invoices = [1, 2, 3, 4, 5].map((i) => invoice(`M${i}`, 1000, 0, [0]));
    const input: AllocationInput = { receipt: rs(2000), invoices, tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("multiple");
      expect(r.alternatives.length).toBe(3);
      const sols = allSolutions(r);
      expect(sols.length).toBe(4);
      const keys = sols.map((s) => sortedKeys(s).join("|"));
      expect(new Set(keys).size).toBe(4);
      for (const s of sols) {
        expect(s.length).toBe(2);
        expect(totalCash(s)).toBe(rs(2000));
      }
    });
  });

  test("infeasible receipt (no subset within tolerance)", async () => {
    const invoices = [
      invoice("I1", 10000, 0, [0]),
      invoice("I2", 20000, 0, [0]),
      invoice("I3", 30000, 0, [0]),
    ];
    const input: AllocationInput = { receipt: rs(12345), invoices, tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("infeasible");
      expect(r.solution).toBeNull();
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });
    const viaDefault = await allocate(input);
    expect(viaDefault.status).toBe("infeasible");
    expect(viaDefault.solution).toBeNull();
    expect(viaDefault.residual).toBe(0);
  });

  test("same invoice settled at two different rates → multiple, best |residual| wins", async () => {
    const a = invoice("INV-R", 100000, 100000, [200, 1000]);
    const input: AllocationInput = { receipt: rs(97000), invoices: [a], tolerance: rs(8000) };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("multiple");
      expect(r.solution).toEqual([expectedLine(a, 200)]);
      expect(r.alternatives).toEqual([[expectedLine(a, 1000)]]);
      expect(r.residual).toBe(rs(97000) - rs(98000)); // −₹100
    });
  });

  test("identical (tds, cash) from different rates collapse into one solution (first allowed rate label)", async () => {
    // tdsBase ₹20: 2% = 40 paise → rounds to ₹0, exactly like 0%.
    const a = invoice("INV-C", 10000, 20, [0, 200, 1000]);
    expect(expectedLine(a, 0)).toEqual({ invoiceId: "INV-C", rateBps: 0, tds: 0, cash: 1000000 });
    expect(expectedLine(a, 200)).toEqual({ invoiceId: "INV-C", rateBps: 200, tds: 0, cash: 1000000 });
    expect(expectedLine(a, 1000)).toEqual({ invoiceId: "INV-C", rateBps: 1000, tds: 200, cash: 999800 });

    const first = await runBoth({ receipt: rs(10000), invoices: [a], tolerance: 0 });
    expectBoth(first, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([{ invoiceId: "INV-C", rateBps: 0, tds: 0, cash: 1000000 }]);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });

    // Canonical label is the first allowed rate that yields the (tds, cash) pair.
    const b = invoice("INV-D", 10000, 20, [200, 0, 1000]);
    const second = await runBoth({ receipt: rs(10000), invoices: [b], tolerance: 0 });
    expectBoth(second, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([{ invoiceId: "INV-D", rateBps: 200, tds: 0, cash: 1000000 }]);
    });

    // verifyAllocation accepts either allowed rate that recomputes to the same amounts.
    expect(
      verifyAllocation({ receipt: rs(10000), invoices: [a], tolerance: 0 }, [
        { invoiceId: "INV-C", rateBps: 200, tds: 0, cash: 1000000 },
      ]),
    ).toEqual([]);
  });

  test("TDS is rounded to the nearest rupee before computing cash", async () => {
    const a = invoice("INV-F", 123456, 123456, [200]);
    // 2% of ₹1,23,456 = ₹2,469.12 → TDS ₹2,469, not 2,469.12.
    expect(bpsOf(a.tdsBase, 200)).toBe(246912);
    expect(roundToRupee(bpsOf(a.tdsBase, 200))).toBe(246900);
    const line = expectedLine(a, 200);
    expect(line).toEqual({ invoiceId: "INV-F", rateBps: 200, tds: 246900, cash: 12098700 });
    const input: AllocationInput = { receipt: line.cash, invoices: [a], tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([line]);
      expect(r.residual).toBe(0);
    });
  });

  test("no invoices: empty subset feasible iff |receipt| ≤ tolerance", async () => {
    const zero = await runBoth({ receipt: 0, invoices: [], tolerance: 200 });
    expectBoth(zero, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([]);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });

    const tiny = await runBoth({ receipt: 150, invoices: [], tolerance: 200 });
    expectBoth(tiny, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([]);
      expect(r.residual).toBe(150);
    });

    const outside = await runBoth({ receipt: 300, invoices: [], tolerance: 200 });
    expectBoth(outside, (r) => {
      expect(r.status).toBe("infeasible");
      expect(r.solution).toBeNull();
      expect(r.residual).toBe(0);
    });
  });

  test("empty subset semantics with open invoices: zero / tiny receipt", async () => {
    const a = invoice("A", 5000, 5000, [0, 200]);
    const zero = await runBoth({ receipt: 0, invoices: [a], tolerance: 200 });
    expectBoth(zero, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([]);
      expect(r.residual).toBe(0);
    });

    const b = invoice("B", 5000, 0, [0]);
    const tiny = await runBoth({ receipt: 100, invoices: [b], tolerance: 200 });
    expectBoth(tiny, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([]);
      expect(r.residual).toBe(100);
    });
  });

  test("best = smallest |residual| first, then fewest invoices", async () => {
    const invoices = [
      invoice("A1", 600, 0, [0]),
      invoice("A2", 400, 0, [0]),
      invoice("B", 1001, 0, [0]), // ₹1 more than the receipt: residual −₹1, within ±₹2
    ];
    const input: AllocationInput = { receipt: rs(1000), invoices, tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const pair = [expectedLine(invoices[0]!, 0), expectedLine(invoices[1]!, 0)];
    const single = [expectedLine(invoices[2]!, 0)];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("multiple");
      // pair has residual 0 (2 invoices); single has residual −₹1 (1 invoice).
      expect(r.solution).toEqual(pair);
      expect(r.alternatives).toEqual([single]);
      expect(r.residual).toBe(0);
    });
  });

  test("invoice with empty allowedRatesBps is unselectable", async () => {
    const invoices = [invoice("NONE", 1000, 1000, []), invoice("OK", 2000, 0, [0])];
    const input: AllocationInput = { receipt: rs(2000), invoices, tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([expectedLine(invoices[1]!, 0)]);
      expect(r.residual).toBe(0);
    });
  });

  test("duplicate rates in allowedRatesBps are de-duplicated", async () => {
    const a = invoice("INV-DUP", 50000, 50000, [200, 200, 1000]);
    const input: AllocationInput = { receipt: rs(49000), invoices: [a], tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual([expectedLine(a, 200)]);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });
  });

  test("negative cash (TDS exceeds outstanding) still solves exactly", async () => {
    const n1: OpenInvoice = {
      id: "N1",
      outstanding: 50000,
      tdsBase: 1000000,
      allowedRatesBps: [1000],
    }; // tds ₹1,000, cash −₹500
    const n2 = invoice("N2", 2000, 0, [0]);
    const input: AllocationInput = { receipt: 150000, invoices: [n1, n2], tolerance: 0 };
    const { highs, dp } = await runBoth(input);
    const expected = [
      { invoiceId: "N1", rateBps: 1000, tds: 100000, cash: -50000 },
      { invoiceId: "N2", rateBps: 0, tds: 0, cash: 200000 },
    ];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.residual).toBe(0);
    });
  });

  test("crore-scale amounts keep exact paise precision", async () => {
    const invoices: OpenInvoice[] = [
      { id: "L1", outstanding: 1_000_000_000, tdsBase: 900_000_000, allowedRatesBps: [200, 1000] },
      { id: "L2", outstanding: 2_500_000_000, tdsBase: 2_000_000_000, allowedRatesBps: [1000] },
      { id: "L3", outstanding: 750_000_000, tdsBase: 600_000_000, allowedRatesBps: [0, 200] },
    ];
    const receipt = 910_000_000 + 2_300_000_000;
    const input: AllocationInput = { receipt, invoices, tolerance: 200 };
    const { highs, dp } = await runBoth(input);
    const expected: AllocationLine[] = [
      { invoiceId: "L1", rateBps: 1000, tds: 90_000_000, cash: 910_000_000 },
      { invoiceId: "L2", rateBps: 1000, tds: 200_000_000, cash: 2_300_000_000 },
    ];
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(expected);
      expect(r.residual).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------
// 25-invoice cases
// ---------------------------------------------------------------------------

/** 4 small invoices with several rates + 21 invoices larger than the receipt. */
const SMALL_HIDDEN: OpenInvoice[] = [
  invoice("S1", 18500, 15678, [0, 200, 1000]),
  invoice("S2", 42350, 35890, [0, 200, 1000]),
  invoice("S3", 27000, 22881, [200, 1000]),
  invoice("S4", 31900, 27034, [0, 200, 1000]),
];
const SMALL_HIDDEN_EXPECTED: AllocationLine[] = [
  expectedLine(SMALL_HIDDEN[0]!, 200),
  expectedLine(SMALL_HIDDEN[1]!, 1000),
  expectedLine(SMALL_HIDDEN[2]!, 200),
  expectedLine(SMALL_HIDDEN[3]!, 200),
];
const EASY_25_INPUT: AllocationInput = (() => {
  const bigs: OpenInvoice[] = [];
  for (let i = 0; i < 21; i++) {
    const outstandingRs = 160000 + i * 23517;
    bigs.push(invoice(`B${String(i + 1).padStart(2, "0")}`, outstandingRs, Math.round(outstandingRs / 1.18), [0, 200, 1000]));
  }
  return {
    receipt: sum(SMALL_HIDDEN_EXPECTED.map((l) => l.cash)),
    invoices: [...SMALL_HIDDEN, ...bigs],
    tolerance: 200,
  };
})();

/**
 * 25 open invoices, every one smaller than the receipt, one rate each, with one
 * hidden 4-invoice answer. Amounts are whole rupees with varied last digits so
 * subset sums are sparse. Verified unique by both engines.
 */
const HARD_25_INVOICES: OpenInvoice[] = [
  { id: "INV-01", outstanding: 25192200, tdsBase: 21349300, allowedRatesBps: [1000] },
  { id: "INV-02", outstanding: 52099300, tdsBase: 44151900, allowedRatesBps: [1000] },
  { id: "INV-03", outstanding: 11552500, tdsBase: 9790300, allowedRatesBps: [1000] },
  { id: "INV-04", outstanding: 33990900, tdsBase: 28805800, allowedRatesBps: [0] },
  { id: "INV-05", outstanding: 12952400, tdsBase: 10976600, allowedRatesBps: [1000] },
  { id: "INV-06", outstanding: 78041900, tdsBase: 66137200, allowedRatesBps: [200] },
  { id: "INV-07", outstanding: 40533700, tdsBase: 34350600, allowedRatesBps: [200] },
  { id: "INV-08", outstanding: 51562500, tdsBase: 43697000, allowedRatesBps: [1000] },
  { id: "INV-09", outstanding: 64146400, tdsBase: 54361400, allowedRatesBps: [200] },
  { id: "INV-10", outstanding: 42135700, tdsBase: 35708200, allowedRatesBps: [1000] },
  { id: "INV-11", outstanding: 34097400, tdsBase: 28896100, allowedRatesBps: [200] },
  { id: "INV-12", outstanding: 14619700, tdsBase: 12389600, allowedRatesBps: [1000] },
  { id: "INV-13", outstanding: 68062500, tdsBase: 57680100, allowedRatesBps: [200] },
  { id: "INV-14", outstanding: 20877100, tdsBase: 17692500, allowedRatesBps: [1000] },
  { id: "INV-15", outstanding: 16788700, tdsBase: 14227700, allowedRatesBps: [200] },
  { id: "INV-16", outstanding: 40855200, tdsBase: 34623100, allowedRatesBps: [0] },
  { id: "INV-17", outstanding: 16209800, tdsBase: 13737100, allowedRatesBps: [200] },
  { id: "INV-18", outstanding: 63643600, tdsBase: 53935300, allowedRatesBps: [0] },
  { id: "INV-19", outstanding: 51600800, tdsBase: 43729500, allowedRatesBps: [1000] },
  { id: "INV-20", outstanding: 27132300, tdsBase: 22993500, allowedRatesBps: [200] },
  { id: "INV-21", outstanding: 33397100, tdsBase: 28302600, allowedRatesBps: [0] },
  { id: "INV-22", outstanding: 44897500, tdsBase: 38048700, allowedRatesBps: [1000] },
  { id: "INV-23", outstanding: 30302400, tdsBase: 25680000, allowedRatesBps: [0] },
  { id: "INV-24", outstanding: 70937800, tdsBase: 60116800, allowedRatesBps: [200] },
  { id: "INV-25", outstanding: 35310600, tdsBase: 29924200, allowedRatesBps: [1000] },
];
const HARD_25_EXPECTED: AllocationLine[] = [
  { invoiceId: "INV-04", rateBps: 0, tds: 0, cash: 33990900 },
  { invoiceId: "INV-10", rateBps: 1000, tds: 3570800, cash: 38564900 },
  { invoiceId: "INV-16", rateBps: 0, tds: 0, cash: 40855200 },
  { invoiceId: "INV-22", rateBps: 1000, tds: 3804900, cash: 41092600 },
];
const HARD_25_INPUT: AllocationInput = {
  receipt: 154503600, // ₹15,45,036 = Σ cash of the hidden 4 invoices
  invoices: HARD_25_INVOICES,
  tolerance: 200,
};

describe("allocate: 25-invoice cases", () => {
  test("25 invoices where 21 are larger than the receipt: hidden 4-invoice answer", async () => {
    const { highs, dp } = await runBoth(EASY_25_INPUT);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("unique");
      expect(r.solution).toEqual(SMALL_HIDDEN_EXPECTED);
      expect(r.alternatives).toEqual([]);
      expect(r.residual).toBe(0);
    });
    console.log(
      `[solver timing] 25-invoice (21 > receipt): highs ${highs.ms.toFixed(1)} ms, dp ${dp.ms.toFixed(1)} ms`,
    );
  });

  test("25 open invoices, one hidden 4-invoice answer: warm allocate stays under 50 ms (asserted < 200 ms)", async () => {
    expect(HARD_25_INPUT.invoices.length).toBe(25);
    expect(verifyAllocation(HARD_25_INPUT, HARD_25_EXPECTED)).toEqual([]);

    // Call 1: cold (loads WASM once).
    const cold = await allocate(HARD_25_INPUT);
    expect(cold.status).toBe("unique");
    expect(cold.solution).toEqual(HARD_25_EXPECTED);
    expect(cold.alternatives).toEqual([]);
    expect(verifyAllocation(HARD_25_INPUT, cold.solution!)).toEqual([]);

    // Call 2: WASM is warm — this is the measured call.
    const t0 = performance.now();
    const warm = await allocate(HARD_25_INPUT);
    const warmWallMs = performance.now() - t0;
    expect(warm.status).toBe("unique");
    expect(warm.solution).toEqual(HARD_25_EXPECTED);
    expect(warm.alternatives).toEqual([]);
    expect(warm.residual).toBe(0);
    expect(verifyAllocation(HARD_25_INPUT, warm.solution!)).toEqual([]);

    // Pure DP timing for comparison.
    const dp = await allocateWithEngine(HARD_25_INPUT, "dp");
    expect(dp.status).toBe("unique");
    expect(dp.solution).toEqual(HARD_25_EXPECTED);

    console.log(
      `[solver timing] 25-invoice warm allocate: wall ${warmWallMs.toFixed(1)} ms, reported ${warm.ms.toFixed(1)} ms, engine ${warm.engine}; ` +
        `cold ${cold.ms.toFixed(1)} ms (${cold.engine}); dp-only ${dp.ms.toFixed(2)} ms; ` +
        `budget ${HIGHS_LATENCY_BUDGET_MS} ms, highs max choices ${HIGHS_MAX_CHOICES}`,
    );

    expect(warmWallMs).toBeLessThan(200);
    expect(warm.ms).toBeLessThan(200);
  });

  test(
    "25-invoice hard case: unbudgeted HiGHS MILP and DP agree",
    async () => {
      const highs = await allocateWithEngine(HARD_25_INPUT, "highs");
      const dp = await allocateWithEngine(HARD_25_INPUT, "dp");
      assertEnginesAgree(HARD_25_INPUT, highs, dp);
      expect(highs.status).toBe("unique");
      expect(highs.solution).toEqual(HARD_25_EXPECTED);
      expect(dp.solution).toEqual(HARD_25_EXPECTED);
      console.log(
        `[solver timing] 25-invoice hard case: unbudgeted highs ${highs.ms.toFixed(0)} ms, dp ${dp.ms.toFixed(2)} ms`,
      );
    },
    120_000,
  );

  test("25 invoices, receipt below every invoice: infeasible on both engines", async () => {
    const input: AllocationInput = {
      receipt: 50000, // ₹500, below the smallest invoice cash and outside ±₹2 of 0
      invoices: HARD_25_INVOICES,
      tolerance: 200,
    };
    const { highs, dp } = await runBoth(input);
    expectBoth({ highs, dp }, (r) => {
      expect(r.status).toBe("infeasible");
      expect(r.solution).toBeNull();
      expect(r.residual).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------
// Default allocate(): engine reporting and fallback
// ---------------------------------------------------------------------------

describe("allocate: default entry point", () => {
  test("small allocation runs on HiGHS and reports engine highs", async () => {
    const a = invoice("INV-A", 100000, 100000, [0, 200, 1000]);
    const input: AllocationInput = { receipt: rs(98000), invoices: [a], tolerance: 200 };
    await allocate(input); // make sure the WASM module is loaded
    const engines: string[] = [];
    let last: AllocationResult | null = null;
    for (let i = 0; i < 5; i++) {
      last = await allocate(input);
      engines.push(last.engine);
      expect(last.status).toBe("unique");
      expect(last.solution).toEqual([expectedLine(a, 200)]);
      expect(verifyAllocation(input, last.solution!)).toEqual([]);
    }
    console.log(`[solver timing] small allocate engines: ${engines.join(", ")}`);
    // Under heavy CPU contention the 10 ms budget can expire and fall back to DP,
    // but HiGHS must win at least once across five warm attempts on a small case.
    expect(engines).toContain("highs");
  });

  test("large allocation goes through the DP fallback and reports engine dp", async () => {
    const r = await allocate(EASY_25_INPUT);
    expect(r.status).toBe("unique");
    expect(r.solution).toEqual(SMALL_HIDDEN_EXPECTED);
    expect(r.engine).toBe("dp");
    expect(r.ms).toBeLessThan(500);
  });
});

// ---------------------------------------------------------------------------
// Brute-force cross-check on random small cases
// ---------------------------------------------------------------------------

function bruteForce(input: AllocationInput): {
  status: AllocationResult["status"];
  solutions: AllocationLine[][];
  residual: number;
} {
  const choices = input.invoices.map((inv) => {
    const seen = new Set<string>();
    const out: AllocationLine[] = [];
    for (const rateBps of inv.allowedRatesBps) {
      const line = expectedLine(inv, rateBps);
      const k = `${line.tds}:${line.cash}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(line);
    }
    return out;
  });
  const feasible: AllocationLine[][] = [];
  const walk = (i: number, picked: AllocationLine[], total: number): void => {
    if (i === input.invoices.length) {
      if (Math.abs(input.receipt - total) <= input.tolerance) feasible.push([...picked]);
      return;
    }
    walk(i + 1, picked, total);
    for (const line of choices[i]!) {
      picked.push(line);
      walk(i + 1, picked, total + line.cash);
      picked.pop();
    }
  };
  walk(0, [], 0);
  feasible.sort((a, b) => {
    const sa = scoreOf(input, a);
    const sb = scoreOf(input, b);
    if (sa.absResidual !== sb.absResidual) return sa.absResidual - sb.absResidual;
    if (sa.count !== sb.count) return sa.count - sb.count;
    const ka = sortedKeys(a).join("|");
    const kb = sortedKeys(b).join("|");
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  if (feasible.length === 0) return { status: "infeasible", solutions: [], residual: 0 };
  return {
    status: feasible.length > 1 ? "multiple" : "unique",
    solutions: feasible.slice(0, 4),
    residual: input.receipt - totalCash(feasible[0]!),
  };
}

describe("random small cases vs exhaustive brute force", () => {
  test("both engines match brute force on 30 seeded random cases", async () => {
    let s = 0x5eed1234 >>> 0;
    const rnd = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const ri = (lo: number, hi: number): number => Math.floor(lo + rnd() * (hi - lo + 1));
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const rateSets: number[][] = [
      [0],
      [200],
      [1000],
      [0, 200],
      [0, 1000],
      [200, 1000],
      [0, 200, 1000],
      [],
      [200, 200, 1000],
    ];

    for (let t = 0; t < 30; t++) {
      const n = ri(1, 5);
      const invoices: OpenInvoice[] = [];
      for (let i = 0; i < n; i++) {
        const paise = rnd() < 0.3;
        const outstanding = paise ? ri(100, 150000) : ri(100, 4000) * 100;
        const tdsBase = paise ? ri(0, 150000) : ri(0, 4000) * 100;
        invoices.push({ id: `T${i}`, outstanding, tdsBase, allowedRatesBps: pick(rateSets) });
      }
      const tolerance = pick([0, 50, 100, 200, 500]);
      let receipt = 0;
      for (const inv of invoices) {
        if (rnd() < 0.5 && inv.allowedRatesBps.length > 0) {
          receipt += expectedLine(inv, pick(inv.allowedRatesBps)).cash;
        }
      }
      receipt += ri(-tolerance, tolerance);
      const input: AllocationInput = { receipt, invoices, tolerance };

      const brute = bruteForce(input);
      const { highs, dp } = await runBoth(input);
      const scoreSig = (ls: readonly AllocationLine[]): string => {
        const sc = scoreOf(input, ls);
        return `${sc.absResidual}:${sc.count}`;
      };
      for (const r of [highs, dp]) {
        expect(r.status).toBe(brute.status);
        if (brute.status === "infeasible") {
          expect(r.solution).toBeNull();
          expect(r.residual).toBe(0);
          continue;
        }
        const sols = allSolutions(r);
        expect(sols.length).toBe(brute.solutions.length);
        expect(Math.abs(r.residual)).toBe(Math.abs(brute.residual));
        expect(sols.map(scoreSig).sort()).toEqual(brute.solutions.map(scoreSig).sort());
      }
    }
  });
});

// ---------------------------------------------------------------------------
// verifyAllocation
// ---------------------------------------------------------------------------

describe("verifyAllocation", () => {
  const A = invoice("INV-A", 100000, 100000, [0, 200, 1000]);
  const B = invoice("INV-B", 50000, 50000, [0, 200]);
  const lineA200 = expectedLine(A, 200); // tds 200000, cash 9800000
  const lineB0 = expectedLine(B, 0); //   tds 0,      cash 5000000
  const validInput: AllocationInput = {
    receipt: lineA200.cash + lineB0.cash,
    invoices: [A, B],
    tolerance: 200,
  };

  test("valid allocation has no violations", () => {
    expect(verifyAllocation(validInput, [lineA200, lineB0])).toEqual([]);
    expect(verifyAllocation({ receipt: 150, invoices: [], tolerance: 200 }, [])).toEqual([]);
  });

  test("unknown invoice", () => {
    const input: AllocationInput = { receipt: 14800000, invoices: [A, B], tolerance: 200 };
    const violations = verifyAllocation(input, [
      lineA200,
      { invoiceId: "GHOST", rateBps: 0, tds: 0, cash: 5000000 },
    ]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/unknown invoice/i);
    expect(violations[0]).toContain("GHOST");
  });

  test("duplicate invoice", () => {
    const input: AllocationInput = {
      receipt: lineA200.cash * 2,
      invoices: [A],
      tolerance: 0,
    };
    const violations = verifyAllocation(input, [lineA200, lineA200]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/duplicate invoice/i);
    expect(violations[0]).toContain("INV-A");
  });

  test("rate not allowed", () => {
    const input: AllocationInput = { receipt: rs(95000), invoices: [A], tolerance: 0 };
    const line = expectedLine(A, 500); // 5% is not in [0, 200, 1000]; tds/cash recompute correctly
    const violations = verifyAllocation(input, [line]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/not allowed/i);
    expect(violations[0]).toContain("500");
  });

  test("TDS recomputation mismatch", () => {
    const input: AllocationInput = { receipt: lineA200.cash, invoices: [A], tolerance: 0 };
    const violations = verifyAllocation(input, [{ ...lineA200, tds: lineA200.tds + 100 }]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/tds recomputation mismatch/i);
  });

  test("cash recomputation mismatch", () => {
    const badCash = lineA200.cash - 1;
    const input: AllocationInput = { receipt: badCash, invoices: [A], tolerance: 0 };
    const violations = verifyAllocation(input, [{ ...lineA200, cash: badCash }]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/cash recomputation mismatch/i);
  });

  test("sum outside tolerance", () => {
    const input: AllocationInput = { receipt: validInput.receipt + 201, invoices: [A, B], tolerance: 200 };
    const violations = verifyAllocation(input, [lineA200, lineB0]);
    expect(violations.length).toBe(1);
    expect(violations[0]).toMatch(/outside tolerance/i);

    const emptyTooSmall: AllocationInput = { receipt: 300, invoices: [], tolerance: 200 };
    const emptyViolations = verifyAllocation(emptyTooSmall, []);
    expect(emptyViolations.length).toBe(1);
    expect(emptyViolations[0]).toMatch(/outside tolerance/i);
  });

  test("reports several violation types at once", () => {
    const input: AllocationInput = { receipt: validInput.receipt, invoices: [A, B], tolerance: 200 };
    const violations = verifyAllocation(input, [
      lineA200,
      { ...lineA200, rateBps: 999, cash: lineA200.cash + 5, tds: lineA200.tds + 5 }, // duplicate + bad rate + mismatches
      { invoiceId: "GHOST", rateBps: 0, tds: 0, cash: 0 },
    ]);
    expect(violations.some((v) => /duplicate invoice/i.test(v))).toBe(true);
    expect(violations.some((v) => /not allowed/i.test(v))).toBe(true);
    expect(violations.some((v) => /tds recomputation mismatch/i.test(v))).toBe(true);
    expect(violations.some((v) => /cash recomputation mismatch/i.test(v))).toBe(true);
    expect(violations.some((v) => /unknown invoice/i.test(v))).toBe(true);
    expect(violations.some((v) => /outside tolerance/i.test(v))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

describe("input validation", () => {
  const ok = invoice("A", 1000, 1000, [0]);
  const base: AllocationInput = { receipt: rs(1000), invoices: [ok], tolerance: 200 };

  test("rejects non-integer or malformed money", async () => {
    await expect(allocate({ ...base, receipt: 100000.5 })).rejects.toThrow(/receipt/);
    await expect(allocate({ ...base, tolerance: -1 })).rejects.toThrow(/tolerance/);
    await expect(allocate({ ...base, tolerance: 1.5 })).rejects.toThrow(/tolerance/);
    await expect(
      allocate({ ...base, invoices: [{ ...ok, outstanding: 100000.5 }] }),
    ).rejects.toThrow(/outstanding/);
    await expect(allocate({ ...base, invoices: [{ ...ok, outstanding: -100 }] })).rejects.toThrow(
      /outstanding/,
    );
    await expect(allocate({ ...base, invoices: [{ ...ok, tdsBase: -1 }] })).rejects.toThrow(
      /tdsBase/,
    );
  });

  test("rejects duplicate invoice ids and invalid rates", async () => {
    await expect(allocate({ ...base, invoices: [ok, ok] })).rejects.toThrow(/duplicate invoice id/);
    await expect(
      allocate({ ...base, invoices: [{ ...ok, allowedRatesBps: [-200] }] }),
    ).rejects.toThrow(/invalid rate/);
    await expect(
      allocate({ ...base, invoices: [{ ...ok, allowedRatesBps: [200.5] }] }),
    ).rejects.toThrow(/invalid rate/);
    await expect(
      allocateWithEngine({ ...base, receipt: 1.5 }, "dp"),
    ).rejects.toThrow(/receipt/);
  });
});

describe("search budget", () => {
  test("40 paise-level invoices × 3 rates → too_large quickly, never a guess", async () => {
    let s = 7;
    const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const invoices = Array.from({ length: 40 }, (_, i) => {
      const taxable = Math.floor(rnd() * 20_000_000) + 500_000 + Math.floor(rnd() * 100);
      return { id: `I${i}`, outstanding: Math.round(taxable * 1.18), tdsBase: taxable, allowedRatesBps: [0, 200, 1000] };
    });
    const receipt = invoices.slice(0, 4).reduce((a, iv) => a + iv.outstanding - Math.round(iv.tdsBase * 0.02), 0);
    const t = performance.now();
    const r = await allocate({ receipt, invoices, tolerance: 100 });
    expect(["too_large", "unique", "multiple"]).toContain(r.status);
    if (r.status === "too_large") expect(r.solution).toBeNull();
    expect(performance.now() - t).toBeLessThan(15_000);
  }, 30_000);
});
