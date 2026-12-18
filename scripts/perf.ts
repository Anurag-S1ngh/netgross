/**
 * Performance measurement (not part of the byte-for-byte scorecard).
 *
 *   bun run perf → docs/perf.md
 *
 * Measures wall-clock on this machine for the held-out seeds (101–110): world generation + PDF
 * writing, loading (PDF parsing), rules-only reconciliation, and offline full-AI replay.
 */
import { rm } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import { reconcileWithAi } from "../packages/core/src/ai/pipeline.ts";
import { makeLlm } from "../packages/core/src/llm/client.ts";
import { loadObserved } from "../packages/core/src/recon/load.ts";
import { reconcile } from "../packages/core/src/recon/reconcile.ts";
import { DEFAULT_KNOBS, generateWorld } from "../packages/synth/src/generate.ts";
import { writeWorld } from "../packages/synth/src/write.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "out", "perf");
const SEEDS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];

await rm(OUT, { recursive: true, force: true });
let invoices = 0;
let receipts = 0;
let genMs = 0;
let loadMs = 0;
let rulesMs = 0;
let aiMs = 0;
let certs = 0;

for (const seed of SEEDS) {
  const dir = join(OUT, `seed-${seed}`);
  const t0 = performance.now();
  const gen = generateWorld(seed, DEFAULT_KNOBS);
  await writeWorld(dir, gen);
  genMs += performance.now() - t0;
  invoices += gen.world.invoices.length;
  receipts += gen.world.receipts.length;
  certs += gen.world.certificates.length;
  const t1 = performance.now();
  const obs = await loadObserved(join(dir, "world"));
  loadMs += performance.now() - t1;
  const t2 = performance.now();
  await reconcile(obs);
  rulesMs += performance.now() - t2;
  const t3 = performance.now();
  const llm = makeLlm({ offline: true }) as NonNullable<ReturnType<typeof makeLlm>>;
  await reconcileWithAi(obs, llm, { emails: true, investigator: true });
  aiMs += performance.now() - t3;
}

const per100 = (ms: number) => (ms / invoices) * 100;
const fmt = (n: number) => n.toFixed(1);
const cpu = cpus()[0]?.model ?? "unknown CPU";
const md = `# NetGross performance (measured, not part of the reproducible scorecard)

Environment: Bun ${Bun.version}, ${process.platform}/${process.arch}, ${cpu}.

Scope: held-out seeds ${SEEDS.join(", ")} — ${invoices} invoices, ${receipts} receipts, ${certs} certificates (PDFs rendered and parsed), LLM answers replayed from the committed cache (offline).

| Stage | Total (ms) | Per 100 invoices (ms) | Throughput (invoices/s) |
|---|---|---|---|
| Generate world + write PDFs | ${fmt(genMs)} | ${fmt(per100(genMs))} | ${fmt(invoices / (genMs / 1000))} |
| Load: parse world + certificate PDFs | ${fmt(loadMs)} | ${fmt(per100(loadMs))} | ${fmt(invoices / (loadMs / 1000))} |
| Rules-only reconcile (incl. exact DP) | ${fmt(rulesMs)} | ${fmt(per100(rulesMs))} | ${fmt(invoices / (rulesMs / 1000))} |
| Full AI pipeline, offline cache replay | ${fmt(aiMs)} | ${fmt(per100(aiMs))} | ${fmt(invoices / (aiMs / 1000))} |

Live LLM latency and token use (Phase 3 live run, same held-out worlds, DeepSeek V4.1 Flash via OpenCode Go): 975 HTTP requests (853 distinct cached answers; the rest were rate-limit retries), 2,118,711 prompt + 746,925 completion tokens for 10 worlds, roughly 2–4 minutes per world dominated by the investigator. Cost per 100 invoices: 20.0 cached LLM answers (live attempts 22.9 per 100 invoices).

Notes:
- Rules-only latency includes the exact DP solver, statement linking, exceptions, balanced journal and audit trail.
- Offline AI replay reads cached answers from disk; it measures deterministic replay cost, not model latency.
- Setup/hardware noise on this machine is large (shared laptop); treat throughput as order-of-magnitude.
`;
await Bun.write(join(ROOT, "docs", "perf.md"), md);
console.log(`perf written; rules ${fmt(rulesMs)} ms for ${invoices} invoices (${fmt(per100(rulesMs))} ms / 100 invoices)`);
