/**
 * Generate synthetic worlds.
 *
 *   bun scripts/gen.ts --seed 1                       dev world → out/seed-1/
 *   bun scripts/gen.ts --seeds 101-110                held-out worlds (don't look at them while tuning)
 *   bun scripts/gen.ts --seed 1 --noise 0.6 --clubbing 1.5 --late-depositors 3 --no-pdf
 */
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_KNOBS, generateWorld } from "../packages/synth/src/generate.ts";
import { writeWorld } from "../packages/synth/src/write.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    seed: { type: "string" },
    seeds: { type: "string" },
    noise: { type: "string" },
    clubbing: { type: "string" },
    "late-depositors": { type: "string" },
    volume: { type: "string" },
    "unknown-mistakes": { type: "string" },
    "no-pdf": { type: "boolean" },
    out: { type: "string" },
  },
});

const range = (s: string): number[] => {
  const [a, b] = s.split("-").map(Number);
  return b === undefined ? [a as number] : Array.from({ length: (b as number) - (a as number) + 1 }, (_, i) => (a as number) + i);
};
const seeds = values.seeds ? range(values.seeds) : [Number(values.seed ?? 1)];
const knobs = {
  noise: values.noise ? Number(values.noise) : DEFAULT_KNOBS.noise,
  clubbing: values.clubbing ? Number(values.clubbing) : DEFAULT_KNOBS.clubbing,
  lateDepositors: values["late-depositors"] ? Number(values["late-depositors"]) : DEFAULT_KNOBS.lateDepositors,
  volume: values.volume ? Number(values.volume) : DEFAULT_KNOBS.volume,
  unknownMistakes: values["unknown-mistakes"] ? Number(values["unknown-mistakes"]) : DEFAULT_KNOBS.unknownMistakes,
};

for (const seed of seeds) {
  const g = generateWorld(seed, knobs);
  const dir = join(values.out ?? join(import.meta.dir, "..", "out"), `seed-${seed}`);
  await writeWorld(dir, g, { pdfs: !values["no-pdf"] });
  const w = g.world;
  const counts = new Map<string, number>();
  for (const p of g.key.planted) {
    counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  }
  console.log(
    `seed ${seed}: ${w.invoices.length} invoices, ${w.receipts.length} receipts, ${w.statements.length} statement rows, ${w.certificates.length} certificates, ${w.emails.length} emails, ${g.key.exceptions.length} exceptions → ${dir}`,
  );
  console.log(`  planted: ${[...counts.entries()].map(([k, v]) => `${k}=${v}`).join(" ")}`);
}
