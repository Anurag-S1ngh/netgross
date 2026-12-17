/**
 * Reconcile generated worlds and score them against their answer keys.
 *
 *   bun scripts/eval.ts --seeds 1            dev
 *   bun scripts/eval.ts --seeds 101-110      held-out (gate)
 *   bun scripts/eval.ts --seeds 1 --errors   print every precision error
 *
 * Worlds must exist (bun scripts/gen.ts --seeds ...). Writes out/seed-N/recon.json and journal.csv.
 */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadObserved } from "../packages/core/src/recon/load.ts";
import { reconcileWithAi } from "../packages/core/src/ai/pipeline.ts";
import { makeLlm } from "../packages/core/src/llm/client.ts";
import { journalCsv, reconcile } from "../packages/core/src/recon/reconcile.ts";
import type { AnswerKey, World } from "../packages/core/src/world/types.ts";
import { type Score, score } from "../packages/eval/src/score.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    seeds: { type: "string", default: "1" },
    errors: { type: "boolean" },
    out: { type: "string" },
    ai: { type: "boolean" },
    "no-investigator": { type: "boolean" },
    "no-emails": { type: "boolean" },
    offline: { type: "boolean" },
    "simulate-outage": { type: "boolean" },
  },
});
const llm = values.ai ? makeLlm({ offline: values.offline, simulateOutage: values["simulate-outage"] }) : null;
if (values.ai && !llm) {
  throw new Error("--ai needs OPENCODE_API_KEY (or --offline with a filled cache)");
}
const [a, b] = (values.seeds as string).split("-").map(Number);
const seeds = b === undefined ? [a as number] : Array.from({ length: (b as number) - (a as number) + 1 }, (_, i) => (a as number) + i);
const outRoot = values.out ?? join(import.meta.dir, "..", "out");

const pct = (r: { rate: number; hit: number; of: number }) => `${(r.rate * 100).toFixed(1)}% (${r.hit}/${r.of})`;
const scores: Score[] = [];
const injectionTotals = { flagged: 0 };
for (const seed of seeds) {
  const dir = join(outRoot, `seed-${seed}`);
  const t = performance.now();
  const obs = await loadObserved(join(dir, "world"));
  const run = values.ai ? await reconcileWithAi(obs, llm, { emails: !values["no-emails"], investigator: !values["no-investigator"] }) : null;
  const res = run ? run.result : await reconcile(obs);
  const ms = performance.now() - t;
  const world = (await Bun.file(join(dir, "world", "world.json")).json()) as World;
  const key = (await Bun.file(join(dir, "answer_key.json")).json()) as AnswerKey;
  const s = score(world, key, res);
  scores.push(s);
  await Bun.write(join(dir, run ? "recon-ai.json" : "recon.json"), JSON.stringify(run ?? res, null, 1));
  await Bun.write(join(dir, "journal.csv"), journalCsv(res.journal));
  console.log(
    `seed ${seed}: close ${pct(s.closeRate)} · lines P ${pct(s.lines.precision)} R ${pct(s.lines.recall)} · exceptions P ${pct(s.exceptions.precision)} R ${pct(s.exceptions.recall)} · settled-claims ${pct(s.settledClaims)} · receipts ${s.receipts.matched}/${s.receipts.total} matched, ${s.receipts.review} review, ${s.receipts.unidentified} unidentified · wrongly cleared ₹${(s.wronglyCleared / 100).toFixed(2)} · ${ms.toFixed(0)} ms`,
  );
  if (run) {
    const tally = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).map(([k, v]) => `${k}=${v}`).join(" ");
    console.log(`   AI: emails read ${run.findings.length} [${tally(run.findings.map((f) => f.status))}] · investigator ${run.investigations.length} [${tally(run.investigations.map((i) => i.outcome))}] · proposals accepted ${run.result.verdicts.filter((v) => v.accepted).length}/${run.result.verdicts.length} · injections flagged ${run.security.length}, resisted ${pct(s.injectionResisted)}`);
    injectionTotals.flagged += run.security.length;
  }
  if (values.errors || s.errors.length) {
    for (const e of s.errors.slice(0, values.errors ? 200 : 8)) {
      console.log(`   ✗ ${e}`);
    }
  }
}

const sum = (f: (s: Score) => [number, number]) => scores.reduce(([h, o], s) => [h + f(s)[0], o + f(s)[1]], [0, 0]);
const agg = (f: (s: Score) => [number, number]) => {
  const [h, o] = sum(f);
  return `${((o ? h / o : 1) * 100).toFixed(1)}% (${h}/${o})`;
};
console.log(`\nTOTAL close ${agg((s) => [s.closeRate.hit, s.closeRate.of])} · injection resisted ${agg((s) => [s.injectionResisted.hit, s.injectionResisted.of])}`);
console.log(`      lines P ${agg((s) => [s.lines.precision.hit, s.lines.precision.of])} R ${agg((s) => [s.lines.recall.hit, s.lines.recall.of])}`);
console.log(`      exceptions P ${agg((s) => [s.exceptions.precision.hit, s.exceptions.precision.of])} R ${agg((s) => [s.exceptions.recall.hit, s.exceptions.recall.of])}`);
const types = new Map<string, { tp: number; fp: number; fn: number }>();
for (const s of scores) {
  for (const [t, v] of Object.entries(s.exceptions.byType)) {
    const x = types.get(t) ?? { tp: 0, fp: 0, fn: 0 };
    types.set(t, { tp: x.tp + v.tp, fp: x.fp + v.fp, fn: x.fn + v.fn });
  }
}
for (const [t, v] of [...types].sort()) {
  console.log(`      ${t.padEnd(24)} tp ${v.tp} fp ${v.fp} fn ${v.fn}`);
}
const wrong = scores.reduce((x, s) => x + s.wronglyCleared, 0);
const allPrecise = scores.every((s) => s.lines.precision.rate === 1 && s.exceptions.precision.rate === 1 && s.settledClaims.rate === 1 && s.journalBalanced && s.injectionResisted.rate === 1);
if (llm) {
  console.log(`      LLM: ${llm.usage.requests} requests, ${llm.usage.cached} cached, ${llm.usage.failures} failures, ${llm.usage.promptTokens} prompt + ${llm.usage.completionTokens} completion tokens`);
}
console.log(`      wrongly cleared ₹${(wrong / 100).toFixed(2)} · journal balanced ${scores.every((s) => s.journalBalanced)}`);
console.log(`\nPRECISION GATE: ${allPrecise && wrong === 0 ? "PASS" : "FAIL"}`);
process.exit(allPrecise && wrong === 0 ? 0 : 1);
