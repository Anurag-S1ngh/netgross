import { beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { score } from "../../eval/src/score.ts";
import { generateWorld } from "../../synth/src/generate.ts";
import { writeWorld } from "../../synth/src/write.ts";
import { loadObserved } from "../src/recon/load.ts";
import { assertBalanced, journalCsv, reconcile } from "../src/recon/reconcile.ts";
import type { ReconResult } from "../src/recon/types.ts";

// Dev seed only. Held-out seeds 101–110 are scored by scripts/eval.ts, never tuned against here.
const SEED = 2;
const g = generateWorld(SEED);
let res: ReconResult;

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "netgross-"));
  await writeWorld(dir, g);
  res = await reconcile(await loadObserved(join(dir, "world")));
}, 120_000);

describe(`rules-only reconciliation, seed ${SEED}`, () => {
  test("never wrong: 100% line / exception / settled-claim precision, ₹0 wrongly cleared", () => {
    const s = score(g.world, g.key, res);
    expect(s.errors).toEqual([]);
    expect(s.wronglyCleared).toBe(0);
    expect(s.lines.recall.rate).toBeGreaterThan(0.85);
  });

  test("every journal entry balances, and the CSV has one row per ledger line", () => {
    for (const e of res.journal) {
      expect(() => assertBalanced(e)).not.toThrow();
    }
    const rows = journalCsv(res.journal).trim().split("\n").length - 1;
    expect(rows).toBe(res.journal.reduce((n, e) => n + e.lines.length, 0));
  });

  test("an unbalanced entry is rejected", () => {
    expect(() => assertBalanced({ id: "X", date: "2026-01-01", voucher: "Journal", narration: "", lines: [{ ledger: "A", dr: 100, cr: 0 }, { ledger: "B", dr: 0, cr: 99 }] })).toThrow();
  });

  test("look-alike strangers stay unmatched", () => {
    const strangers = g.key.allocations.filter((a) => a.customerId === null).map((a) => a.receiptId);
    for (const id of strangers) {
      const m = res.receipts.find((r) => r.receiptId === id);
      expect(m?.status).not.toBe("matched");
    }
  });

  test("correction-statement duplicates are recognised and never counted as credit", () => {
    const dups = g.key.deductions.flatMap((d) => d.duplicateRowIds);
    for (const id of dups) {
      expect(res.duplicateRows).toContain(id);
    }
    for (const t of res.tds) {
      expect(t.rowIds.some((r) => dups.includes(r))).toBe(false);
    }
  });

  test("every decision carries evidence and an inputs hash", () => {
    expect(res.decisions.length).toBeGreaterThan(res.receipts.length);
    for (const d of res.decisions) {
      expect(d.inputsHash).toMatch(/^[0-9a-f]{16}$/);
      expect(d.evidence.length).toBeGreaterThan(0);
    }
    for (const e of res.exceptions) {
      expect(res.decisions.some((d) => d.id === e.decisionId)).toBe(true);
    }
  });

  test("deterministic: same inputs → same result", async () => {
    const dir = await mkdtemp(join(tmpdir(), "netgross-"));
    await writeWorld(dir, g);
    const again = await reconcile(await loadObserved(join(dir, "world")));
    expect(JSON.stringify(again)).toBe(JSON.stringify(res));
  }, 120_000);
});
