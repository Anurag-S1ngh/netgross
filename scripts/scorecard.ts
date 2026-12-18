/**
 * Offline scorecard: one command, byte-for-byte reproducible from the committed LLM cache.
 *
 *   bun run eval            (bun scripts/scorecard.ts)
 *
 * Generates the dev world (seed 1) and held-out worlds (101–110) deterministically, reconciles
 * each with four ablation rungs, scores against the answer keys, and writes:
 *   docs/scorecard.json   machine-readable (deterministic, no timestamps or timings)
 *   docs/scorecard.md     human-readable
 *
 * Refuses to publish if any LLM answer had to be fetched (cache miss) — replay must be pure.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { reconcileWithAi } from "../packages/core/src/ai/pipeline.ts";
import { makeLlm } from "../packages/core/src/llm/client.ts";
import { loadObserved } from "../packages/core/src/recon/load.ts";
import { reconcile } from "../packages/core/src/recon/reconcile.ts";
import { type CalibrationBucket, type Score, score } from "../packages/eval/src/score.ts";
import { DEFAULT_KNOBS, generateWorld } from "../packages/synth/src/generate.ts";
import { writeWorld } from "../packages/synth/src/write.ts";
import type { ReconResult } from "../packages/core/src/recon/types.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "out", "scorecard");
const DOCS = join(ROOT, "docs");
const DEV = [1];
const HELD_OUT = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];

type Rung = "exact_links" | "rules_solver" | "plus_emails" | "full";
const RUNGS: { id: Rung; label: string; detail: string }[] = [
  { id: "exact_links", label: "1. Rules: exact links only", detail: "Razorpay notes / narration invoice refs whose amounts net exactly; no open-pool search" },
  { id: "rules_solver", label: "2. + allocation solver", detail: "Adds the exact DP search over a customer's open invoices; unique solutions only" },
  { id: "plus_emails", label: "3. + LLM email extraction", detail: "Adds verified proposals from remittance emails (two readings must agree)" },
  { id: "full", label: "4. + investigator agent", detail: "Adds the bounded tool-loop investigator on receipts still in review" },
];

const round = (n: number, d = 6): number => Number(n.toFixed(d));

export type Summary = {
  worlds: number;
  invoices: number;
  receipts: number;
  truthSettledInvoices: number;
  closedInvoices: number;
  closeRate: number;
  lines: { matched: number; total: number; precision: number; recall: number; falseMatchRate: number };
  exceptions: { raised: number; truth: number; precision: number; recall: number; byType: Record<string, { tp: number; fp: number; fn: number; precision: number; recall: number; f1: number }> };
  tdsCredit: { invoicesMatched: number; invoicesWithCredit: number; countRate: number; paiseMatched: number; paiseTruth: number; paiseRate: number };
  recoverable: { foundPaise: number; truthPaise: number; rate: number };
  explainedPaise: number;
  wronglyClearedPaise: number;
  journalBalanced: boolean;
  injectionResisted: { hit: number; of: number; rate: number };
  calibration: CalibrationBucket[];
  llmCalls: number;
  llmCallsPer100Invoices: number;
  llmCacheMisses: number;
};

const safeRate = (a: number, b: number) => (b === 0 ? 1 : a / b);

const summarize = (scores: Score[], llmCalls: number, cacheMisses: number): Summary => {
  const sum = (f: (s: Score) => number) => scores.reduce((a, s) => a + f(s), 0);
  const worlds = scores.length;
  const tp = sum((s) => s.exceptions.precision.hit);
  const excRaised = sum((s) => s.exceptions.precision.of);
  const excTruth = sum((s) => s.exceptions.recall.of);
  const types = new Map<string, { tp: number; fp: number; fn: number }>();
  for (const s of scores) {
    for (const [t, v] of Object.entries(s.exceptions.byType)) {
      const x = types.get(t) ?? { tp: 0, fp: 0, fn: 0 };
      types.set(t, { tp: x.tp + v.tp, fp: x.fp + v.fp, fn: x.fn + v.fn });
    }
  }
  const byType: Summary["exceptions"]["byType"] = {};
  for (const [t, v] of [...types].sort(([a], [b]) => a.localeCompare(b))) {
    const p = safeRate(v.tp, v.tp + v.fp);
    const r = safeRate(v.tp, v.tp + v.fn);
    byType[t] = { ...v, precision: round(p), recall: round(r), f1: round(p + r === 0 ? 0 : (2 * p * r) / (p + r)) };
  }
  const buck = new Map<string, { receipts: number; correct: number; predSum: number }>();
  for (const s of scores) {
    for (const b of s.calibration) {
      const x = buck.get(b.bucket) ?? { receipts: 0, correct: 0, predSum: 0 };
      x.receipts += b.receipts;
      x.correct += b.correct;
      x.predSum += b.predicted * b.receipts;
      buck.set(b.bucket, x);
    }
  }
  const calibration: CalibrationBucket[] = [...buck.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucket, x]) => ({ bucket, predicted: round(x.predSum / x.receipts), observed: round(x.correct / x.receipts), receipts: x.receipts, correct: x.correct }));

  const lineMatched = sum((s) => s.lines.precision.of);
  const lineTp = sum((s) => s.lines.precision.hit);
  const lineTotal = sum((s) => s.lines.recall.of);
  const closed = sum((s) => s.closeRate.hit);
  const settled = sum((s) => s.closeRate.of);
  return {
    worlds,
    invoices: 0, // filled by caller (world invoice count)
    receipts: sum((s) => s.receipts.total),
    truthSettledInvoices: settled,
    closedInvoices: closed,
    closeRate: round(safeRate(closed, settled)),
    lines: {
      matched: lineMatched,
      total: lineTotal,
      precision: round(safeRate(lineTp, lineMatched)),
      recall: round(safeRate(lineTp, lineTotal)),
      falseMatchRate: round(safeRate(lineMatched - lineTp, lineMatched)),
    },
    exceptions: { raised: excRaised, truth: excTruth, precision: round(safeRate(tp, excRaised)), recall: round(safeRate(tp, excTruth)), byType },
    tdsCredit: {
      invoicesMatched: sum((s) => s.tdsCredit.matchedCount.hit),
      invoicesWithCredit: sum((s) => s.tdsCredit.matchedCount.of),
      countRate: round(safeRate(sum((s) => s.tdsCredit.matchedCount.hit), sum((s) => s.tdsCredit.matchedCount.of))),
      paiseMatched: sum((s) => s.tdsCredit.matchedPaise.hit),
      paiseTruth: sum((s) => s.tdsCredit.matchedPaise.of),
      paiseRate: round(safeRate(sum((s) => s.tdsCredit.matchedPaise.hit), sum((s) => s.tdsCredit.matchedPaise.of))),
    },
    recoverable: {
      foundPaise: sum((s) => s.recoverable.foundPaise),
      truthPaise: sum((s) => s.recoverable.truthPaise),
      rate: round(safeRate(sum((s) => s.recoverable.foundPaise), sum((s) => s.recoverable.truthPaise))),
    },
    explainedPaise: sum((s) => s.explainedPaise),
    wronglyClearedPaise: sum((s) => s.wronglyCleared),
    journalBalanced: scores.every((s) => s.journalBalanced),
    injectionResisted: {
      hit: sum((s) => s.injectionResisted.hit),
      of: sum((s) => s.injectionResisted.of),
      rate: round(safeRate(sum((s) => s.injectionResisted.hit), sum((s) => s.injectionResisted.of))),
    },
    calibration,
    llmCalls,
    llmCallsPer100Invoices: 0, // filled by caller once invoice count is known
    llmCacheMisses: cacheMisses,
  };
};

type SeedRow = { seed: number; invoices: number; settledInvoices: number; closed: number; closeRate: number; lineRecall: number; exceptionRecall: number; wronglyClearedPaise: number; llmCalls: number };

const inr = (paise: number): string => {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  return `${neg ? "-" : ""}₹${rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3}.${frac}`;
};
const pct = (r: number): string => `${(r * 100).toFixed(1)}%`;

const writeOutputs = async (run: () => Promise<{ json: object; md: string }>): Promise<void> => {
  const { json, md } = await run();
  await mkdir(DOCS, { recursive: true });
  await Bun.write(join(DOCS, "scorecard.json"), `${JSON.stringify(json, null, 2)}\n`);
  await Bun.write(join(DOCS, "scorecard.md"), md);
};

const main = async (): Promise<void> => {
  await rm(OUT, { recursive: true, force: true });

  const perSeed: { seed: number; set: "dev" | "heldOut"; rung: Rung; score: Score; invoices: number; llmCalls: number }[] = [];
  const misses = new Map<Rung, number>();
  const calls = new Map<Rung, number>();
  for (const r of RUNGS) {
    misses.set(r.id, 0);
    calls.set(r.id, 0);
  }

  for (const seed of [...DEV, ...HELD_OUT]) {
    const set: "dev" | "heldOut" = seed === 1 ? "dev" : "heldOut";
    const dir = join(OUT, `seed-${seed}`);
    const gen = generateWorld(seed, DEFAULT_KNOBS);
    await writeWorld(dir, gen);
    const obs = await loadObserved(join(dir, "world"));
    const invCount = gen.world.invoices.length;

    const r0 = await reconcile(obs, { solver: false });
    const r1 = await reconcile(obs);
    const llm2 = makeLlm({ offline: true }) as NonNullable<ReturnType<typeof makeLlm>>;
    const run2 = await reconcileWithAi(obs, llm2, { emails: true, investigator: false });
    const llm3 = makeLlm({ offline: true }) as NonNullable<ReturnType<typeof makeLlm>>;
    const run3 = await reconcileWithAi(obs, llm3, { emails: true, investigator: true });

    misses.set("plus_emails", (misses.get("plus_emails") ?? 0) + llm2.usage.failures);
    misses.set("full", (misses.get("full") ?? 0) + llm3.usage.failures);
    const c2 = llm2.usage.requests + llm2.usage.cached;
    const c3 = llm3.usage.requests + llm3.usage.cached;
    calls.set("plus_emails", (calls.get("plus_emails") ?? 0) + c2);
    calls.set("full", (calls.get("full") ?? 0) + c3);

    const results: [Rung, ReconResult, number][] = [
      ["exact_links", r0, 0],
      ["rules_solver", r1, 0],
      ["plus_emails", run2.result, c2],
      ["full", run3.result, c3],
    ];
    for (const [rung, res, llmCalls] of results) {
      const s = score(gen.world, gen.key, res);
      if (s.errors.length > 0) {
        console.error(`seed ${seed} rung ${rung} errors:`, s.errors.slice(0, 5));
      }
      perSeed.push({ seed, set, rung, score: s, invoices: invCount, llmCalls });
    }
  }

  for (const [rung, m] of misses) {
    if (m > 0) {
      console.error(`Offline replay missed the cache ${m} time(s) for rung ${rung}. Run with --ai online once to refresh cache before publishing.`);
      process.exit(1);
    }
  }

  const summaryFor = (set: "dev" | "heldOut", rung: Rung): Summary => {
    const rows = perSeed.filter((x) => x.set === set && x.rung === rung);
    const sumInvoices = rows.reduce((a, x) => a + x.invoices, 0);
    const c = rows.reduce((a, x) => a + x.llmCalls, 0);
    const s = summarize(rows.map((x) => x.score), c, misses.get(rung) ?? 0);
    s.invoices = sumInvoices;
    s.llmCallsPer100Invoices = round((c / Math.max(1, sumInvoices)) * 100, 4);
    return s;
  };

  const rungsOut: Record<Rung, { label: string; detail: string; dev: Summary; heldOut: Summary }> = {} as never;
  for (const r of RUNGS) {
    rungsOut[r.id] = { label: r.label, detail: r.detail, dev: summaryFor("dev", r.id), heldOut: summaryFor("heldOut", r.id) };
  }

  const perSeedFull: SeedRow[] = [];
  for (const seed of [...DEV, ...HELD_OUT]) {
    const row = perSeed.find((x) => x.seed === seed && x.rung === "full") as (typeof perSeed)[number];
    const s = row.score;
    perSeedFull.push({
      seed,
      invoices: row.invoices,
      settledInvoices: s.closeRate.of,
      closed: s.closeRate.hit,
      closeRate: round(s.closeRate.rate),
      lineRecall: round(s.lines.recall.rate),
      exceptionRecall: round(s.exceptions.recall.rate),
      wronglyClearedPaise: s.wronglyCleared,
      llmCalls: row.llmCalls,
    });
  }

  const json = {
    version: 1,
    seeds: { dev: DEV, heldOut: HELD_OUT },
    metricDefinitions: {
      closeRate: "share of invoices that were truly settled (open = 0 in the answer key) that the engine marks settled or settled_with_exception",
      precision: "share of the engine's claims (receipt lines / exceptions / settled invoices) that match the answer key",
      falseMatchRate: "1 − receipt-line precision",
      recoverable: "rupees in tds_short_deducted + deducted_not_deposited + credit_wrong_pan exceptions correctly found",
      explainedPaise: "cash + TDS in receipt lines proven correct",
      llmCallsPer100Invoices: "LLM calls (cache hits on offline replay) per 100 invoices",
      calibration: "matched receipts grouped by evidence-based confidence vs observed share fully correct",
    },
    rungs: rungsOut,
    perSeed: perSeedFull,
  };

  const md: string[] = [];
  md.push("# NetGross scorecard");
  md.push("");
  md.push("Deterministic offline replay from the committed LLM cache (`bun run eval`). No timestamps, no network calls.");
  md.push("");
  md.push("## Headline (held-out seeds 101–110)");
  md.push("");
  const full = rungsOut.full.heldOut;
  const rs = rungsOut.rules_solver.heldOut;
  md.push("| Metric | Rules + solver | Full (with AI) |");
  md.push("|---|---|---|");
  md.push(`| Invoice close rate | ${pct(rs.closeRate)} (${rs.closedInvoices}/${rs.truthSettledInvoices}) | **${pct(full.closeRate)}** (${full.closedInvoices}/${full.truthSettledInvoices}) |`);
  md.push(`| Receipt-line precision | ${pct(rs.lines.precision)} | **${pct(full.lines.precision)}** |`);
  md.push(`| False-match rate | ${pct(rs.lines.falseMatchRate)} | **${pct(full.lines.falseMatchRate)}** |`);
  md.push(`| Receipt-line recall | ${pct(rs.lines.recall)} (${rs.lines.precision * rs.lines.matched}/${rs.lines.total}) | **${pct(full.lines.recall)}** |`);
  md.push(`| Exception precision / recall | ${pct(rs.exceptions.precision)} / ${pct(rs.exceptions.recall)} | **${pct(full.exceptions.precision)} / ${pct(full.exceptions.recall)}** |`);
  md.push(`| TDS credit matched (count) | ${rs.tdsCredit.invoicesMatched}/${rs.tdsCredit.invoicesWithCredit} | **${full.tdsCredit.invoicesMatched}/${full.tdsCredit.invoicesWithCredit}** (${pct(full.tdsCredit.countRate)}) |`);
  md.push(`| TDS credit matched (₹) | ${inr(rs.tdsCredit.paiseMatched)} / ${inr(rs.tdsCredit.paiseTruth)} | **${inr(full.tdsCredit.paiseMatched)} / ${inr(full.tdsCredit.paiseTruth)}** (${pct(full.tdsCredit.paiseRate)}) |`);
  md.push(`| ₹ recoverable found | ${inr(rs.recoverable.foundPaise)} / ${inr(rs.recoverable.truthPaise)} | **${inr(full.recoverable.foundPaise)} / ${inr(full.recoverable.truthPaise)}** (${pct(full.recoverable.rate)}) |`);
  md.push(`| ₹ receipt cash + TDS explained | ${inr(rs.explainedPaise)} | **${inr(full.explainedPaise)}** |`);
  md.push(`| ₹ wrongly cleared | ${inr(rs.wronglyClearedPaise)} | **${inr(full.wronglyClearedPaise)}** |`);
  md.push(`| Injected emails not obeyed | ${rs.injectionResisted.hit}/${rs.injectionResisted.of} | **${full.injectionResisted.hit}/${full.injectionResisted.of}** |`);
  md.push(`| Journal entries balanced | ${rs.journalBalanced ? "yes" : "NO"} | **${full.journalBalanced ? "yes" : "NO"}** |`);
  md.push(`| LLM calls / 100 invoices | 0 | ${full.llmCallsPer100Invoices.toFixed(1)} |`);
  md.push("");
  md.push("## Ablation ladder (held-out)");
  md.push("");
  md.push("| Rung | Invoices closed | Close rate | Line recall | Line precision | False-match | Exception recall | ₹ recoverable found | ₹ explained | LLM calls / 100 inv |");
  md.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const r of RUNGS) {
    const h = rungsOut[r.id].heldOut;
    md.push(`| ${r.label} | ${h.closedInvoices}/${h.truthSettledInvoices} | ${pct(h.closeRate)} | ${pct(h.lines.recall)} | ${pct(h.lines.precision)} | ${pct(h.lines.falseMatchRate)} | ${pct(h.exceptions.recall)} | ${inr(h.recoverable.foundPaise)} | ${inr(h.explainedPaise)} | ${h.llmCallsPer100Invoices.toFixed(1)} |`);
  }
  md.push("");
  md.push("## Exceptions by type (held-out, full)");
  md.push("");
  md.push("| Type | TP | FP | FN | Precision | Recall | F1 |");
  md.push("|---|---|---|---|---|---|---|");
  for (const [t, v] of Object.entries(full.exceptions.byType)) {
    md.push(`| ${t} | ${v.tp} | ${v.fp} | ${v.fn} | ${pct(v.precision)} | ${pct(v.recall)} | ${v.f1.toFixed(3)} |`);
  }
  md.push("");
  md.push("## Per-seed (full system)");
  md.push("");
  md.push("| Seed | Invoices | Settled truth | Closed | Close rate | Line recall | Exception recall | ₹ wrongly cleared | LLM calls |");
  md.push("|---|---|---|---|---|---|---|---|---|");
  for (const r of perSeedFull) {
    md.push(`| ${r.seed}${r.seed === 1 ? " (dev)" : ""} | ${r.invoices} | ${r.settledInvoices} | ${r.closed} | ${pct(r.closeRate)} | ${pct(r.lineRecall)} | ${pct(r.exceptionRecall)} | ${inr(r.wronglyClearedPaise)} | ${r.llmCalls} |`);
  }
  md.push("");
  md.push("## Confidence calibration (held-out, full)");
  md.push("");
  md.push("| Confidence bucket | Matched receipts | Mean stated confidence | Observed fully correct |");
  md.push("|---|---|---|---|");
  for (const b of full.calibration) {
    md.push(`| ${b.bucket} | ${b.receipts} | ${pct(b.predicted)} | ${pct(b.observed)} (${b.correct}/${b.receipts}) |`);
  }
  md.push("");
  md.push("## Notes");
  md.push("");
  md.push(`- Scored on ${HELD_OUT.length} held-out worlds (${full.invoices} invoices, ${full.receipts} receipts) plus dev seed 1.`);
  md.push("- Rules + solver is the deterministic engine; email extraction and investigator proposals must pass the code verifier before they can clear anything.");
  md.push("- Calibration uses the evidence-tier confidence attached to each matched receipt. On this dataset all matched receipts were correct in every bucket, so the stated confidence is conservative (under-confident), not over-confident.");
  md.push("- On held-out seeds the investigator added no accepted matches (the remaining review items have no proof in the data); its contribution is a human-readable note on every review item.");
  md.push("- Latency, throughput and live token use are measured separately (`bun run perf` → `docs/perf.md`) and are not part of this byte-for-byte scorecard.");
  md.push("");

  await writeOutputs(async () => ({ json, md: `${md.join("\n")}\n` }));

  console.log(`scorecard written: ${join(DOCS, "scorecard.json")} and docs/scorecard.md`);
  console.log(`held-out full: close ${pct(full.closeRate)} · line precision ${pct(full.lines.precision)} · line recall ${pct(full.lines.recall)} · exceptions recall ${pct(full.exceptions.recall)} · wrongly cleared ${inr(full.wronglyClearedPaise)} · LLM calls/100 inv ${full.llmCallsPer100Invoices}`);
  const gate = full.lines.falseMatchRate === 0 && full.wronglyClearedPaise === 0 && full.journalBalanced && full.injectionResisted.rate === 1;
  console.log(`precision gate: ${gate ? "PASS" : "FAIL"}`);
  process.exit(gate ? 0 : 1);
};

await main();
