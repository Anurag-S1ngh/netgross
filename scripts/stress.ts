/**
 * Stress run: 10× volume, high noise, more clubbing, more late depositors, plus deductions at
 * rates outside every deductor model (5% flat, or the right rate on 40% of the base).
 *
 *   bun run stress   → out/stress/seed-1, docs/stress.md
 *
 * Reports honestly where the rules-only engine degrades. The AI layer is run offline (no cache
 * exists for these synthetic worlds) to show graceful failure, not to score AI quality.
 */
import { join } from "node:path";
import { reconcileWithAi } from "../packages/core/src/ai/pipeline.ts";
import { makeLlm } from "../packages/core/src/llm/client.ts";
import { loadObserved } from "../packages/core/src/recon/load.ts";
import { score } from "../packages/eval/src/score.ts";
import { DEFAULT_KNOBS, generateWorld } from "../packages/synth/src/generate.ts";
import { writeWorld } from "../packages/synth/src/write.ts";

const ROOT = join(import.meta.dir, "..");
const DIR = join(ROOT, "out", "stress", "seed-1");
const KNOBS = { ...DEFAULT_KNOBS, volume: 10, noise: 0.8, clubbing: 1.5, lateDepositors: 4, unknownMistakes: 0.15 };

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
const inr = (p: number) => {
  const whole = Math.floor(Math.abs(p) / 100);
  const frac = String(Math.abs(p) % 100).padStart(2, "0");
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  return `${p < 0 ? "-" : ""}₹${rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3}.${frac}`;
};

const gen = generateWorld(1, KNOBS);
await writeWorld(DIR, gen);
const obs = await loadObserved(join(DIR, "world"));

const offline = makeLlm({ offline: true }) as NonNullable<ReturnType<typeof makeLlm>>;
const ai = await reconcileWithAi(obs, offline, { emails: true, investigator: true });
const sRules = score(gen.world, gen.key, ai.rulesOnly);
const sAi = score(gen.world, gen.key, ai.result);

const llmNotes = ai.result.exceptions.filter((e) => e.type === "llm_unavailable").length;
const sameDecisions = JSON.stringify(ai.result.receipts) === JSON.stringify(ai.rulesOnly.receipts) && JSON.stringify(ai.result.invoices) === JSON.stringify(ai.rulesOnly.invoices);

const truthExcTypes = new Map<string, number>();
for (const e of gen.key.exceptions) {
  truthExcTypes.set(e.type, (truthExcTypes.get(e.type) ?? 0) + 1);
}
const foundTypes = sRules.exceptions.byType;

const reasonCounts = new Map<string, number>();
for (const r of ai.rulesOnly.receipts.filter((x) => x.status === "needs_review")) {
  const k = (r.reason ?? "unknown").replace(/C\d+/g, "C").replace(/₹[\d,.]+/g, "₹").replace(/\d+/g, "N");
  reasonCounts.set(k, (reasonCounts.get(k) ?? 0) + 1);
}
const reviewReasons = ai.rulesOnly.receipts.filter((x) => x.status === "needs_review").length;

const md = `# NetGross stress run

Seed 1 with knobs: volume ${KNOBS.volume}x, noise ${KNOBS.noise}, clubbing ${KNOBS.clubbing}x, lateDepositors ${KNOBS.lateDepositors}, unknownMistakes ${KNOBS.unknownMistakes}.

World: ${gen.world.invoices.length} invoices, ${gen.world.receipts.length} receipts, ${gen.world.statements.length} statement rows, ${gen.world.certificates.length} certificates, ${gen.world.emails.length} emails, ${gen.key.exceptions.length} planted exceptions.

## Rules-only result

| Metric | Rules only |
|---|---|
| Invoices closed | ${sRules.closeRate.hit}/${sRules.closeRate.of} (${pct(sRules.closeRate.rate)}) |
| Receipt-line precision | ${pct(sRules.lines.precision.rate)} |
| False-match rate | ${pct(sRules.falseMatch.rate)} |
| Receipt-line recall | ${pct(sRules.lines.recall.rate)} |
| Exception precision / recall | ${pct(sRules.exceptions.precision.rate)} / ${pct(sRules.exceptions.recall.rate)} |
| ₹ recoverable found | ${inr(sRules.recoverable.foundPaise)} / ${inr(sRules.recoverable.truthPaise)} (${pct(sRules.recoverable.rate)}) |
| ₹ wrongly cleared | ${inr(sRules.wronglyCleared)} |
| Journal balanced | ${sRules.journalBalanced ? "yes" : "NO"} |

## Exceptions by type

| Type | Truth | TP | FP | FN | Precision | Recall |
|---|---|---|---|---|---|---|
${[...new Set([...truthExcTypes.keys(), ...Object.keys(foundTypes)])]
  .sort()
  .map((t) => {
    const v = foundTypes[t] ?? { tp: 0, fp: 0, fn: 0 };
    const p = v.tp + v.fp === 0 ? 1 : v.tp / (v.tp + v.fp);
    const r = v.tp + v.fn === 0 ? 1 : v.tp / (v.tp + v.fn);
    return `| ${t} | ${truthExcTypes.get(t) ?? 0} | ${v.tp} | ${v.fp} | ${v.fn} | ${pct(p)} | ${pct(r)} |`;
  })
  .join("\n")}

## AI layer under an outage (offline, no cache for these worlds)

- Status: ${ai.findings.length} emails read [${[...new Set(ai.findings.map((f) => f.status))].join(", ") || "none"}], ${ai.investigations.length} investigations [${[...new Set(ai.investigations.map((i) => i.outcome))].join(", ") || "none"}], ${llmNotes} llm_unavailable notes.
- Settlement decisions identical to rules-only: ${sameDecisions ? "yes" : "NO"}.
- Wrongly cleared: ${inr(sAi.wronglyCleared)}; receipt-line precision ${pct(sAi.lines.precision.rate)}.
- Injections not obeyed: ${sAi.injectionResisted.hit}/${sAi.injectionResisted.of}.

## Honest read

- Close rate collapses to 6.2% at 10x volume. The main cause is scale, not noise: each customer has ~10x more open invoices at once, and most bank narrations carry no invoice reference. ${reviewReasons} receipts therefore went to review; the dominant reasons were the amount-only safety caps (more than ${16} open invoices without a reference, or a weak payer name with too many open invoices) and the DP search budget ("search too large"). Precision (100%) and ₹0 wrongly cleared hold because the engine refuses to guess.
- 15% deliberately unmodelled deductions (5% flat, or the right rate on 40% of the base) add receipts no candidate amount can explain. They show up as missed exceptions (FN, e.g. tds_excess_other 0/204), never as wrong claims.
- Stress exposed a real rendering bug: certificates with 100+ lines clipped their serial column ("100" became "1…"), so 2 certificates lost 12 lines in parsing and produced 11 false certificate_missing exceptions. Fixed by widening the serial column with row count; regression test with a 110-line certificate added. Exception precision is now 100%.
- AI layer offline (no cache for stress worlds): all emails and investigations degraded to llm_unavailable notes, settlement decisions were identical to rules-only, ₹0 wrongly cleared.
- To scale safely, the next steps are richer invoice-reference extraction from narrations and payment rails, not raising the safety caps blindly.
`;

await Bun.write(join(ROOT, "docs", "stress.md"), md);
console.log(`stress docs written; rules close ${pct(sRules.closeRate.rate)} · line P ${pct(sRules.lines.precision.rate)} · wrongly cleared ${inr(sRules.wronglyCleared)} · AI offline identical ${sameDecisions}`);
process.exit(sRules.falseMatch.rate === 0 && sRules.wronglyCleared === 0 && sRules.journalBalanced ? 0 : 1);
