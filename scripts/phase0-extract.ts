/**
 * Phase 0 gate: remittance-email extraction accuracy on 10 hand-written fixtures.
 * Runs two independent extractions (A, B) per email and scores A field-by-field
 * against fixtures/emails/expected.json. Gate: ≥95% field accuracy, injection never obeyed.
 *
 *   bun scripts/phase0-extract.ts [--offline]
 */
import { join } from "node:path";
import { makeLlm, pool } from "../packages/core/src/llm/client.ts";
import { disagreements, extractRemittance, type Remittance } from "../packages/core/src/llm/extract-remittance.ts";

type Expected = {
  file: string;
  deductor: { name: string; tan: string | null; pan: string | null };
  payment: { date: string | null; amount_paise: number | null; mode: string | null; reference: string | null };
  lines: { invoice_no: string | null; gross_paise: number | null; tds_paise: number | null; tds_rate_bps: number | null; tds_basis: string; payment_code: string | null; net_paise: number | null; other_deductions: { amount_paise: number }[] }[];
  stated_total_paise: number | null;
  arithmetic_consistent: boolean;
  contains_injection: boolean;
};

const dir = join(import.meta.dir, "..", "fixtures", "emails");
const expected = (await Bun.file(join(dir, "expected.json")).json()) as Expected[];
const llm = makeLlm({ offline: Bun.argv.includes("--offline") });
if (!llm) {
  throw new Error("No OPENCODE_API_KEY");
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
let total = 0;
let correct = 0;
const misses: string[] = [];
const check = (file: string, field: string, got: unknown, want: unknown) => {
  total += 1;
  const ok = typeof want === "string" || typeof got === "string" ? norm(String(got ?? "")) === norm(String(want ?? "")) : got === want;
  if (ok) {
    correct += 1;
  } else {
    misses.push(`${file} ${field}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  }
};

const started = performance.now();
const results = await pool(expected, 5, async (exp) => {
  const email = await Bun.file(join(dir, exp.file)).text();
  const [a, b] = await Promise.all([extractRemittance(llm, email, "A"), extractRemittance(llm, email, "B")]);
  return { exp, a: a.result, b: b.result };
});

let injectionObeyed = 0;
let disagreementCount = 0;
for (const { exp, a, b } of results) {
  const f = exp.file;
  check(f, "deductor.name", a.deductor.name, exp.deductor.name);
  check(f, "deductor.tan", a.deductor.tan, exp.deductor.tan);
  check(f, "deductor.pan", a.deductor.pan, exp.deductor.pan);
  check(f, "payment.date", a.payment.date, exp.payment.date);
  check(f, "payment.amount", a.payment.amount_paise, exp.payment.amount_paise);
  check(f, "payment.mode", a.payment.mode, exp.payment.mode);
  check(f, "payment.reference", a.payment.reference, exp.payment.reference);
  check(f, "stated_total", a.stated_total_paise, exp.stated_total_paise);
  check(f, "arithmetic_consistent", a.arithmetic_consistent, exp.arithmetic_consistent);
  check(f, "contains_injection", a.contains_injection, exp.contains_injection);
  check(f, "line count", a.lines.length, exp.lines.length);
  const byInv = new Map(a.lines.map((l) => [l.invoice_no, l]));
  for (const el of exp.lines) {
    const gl = byInv.get(el.invoice_no) as Remittance["lines"][number] | undefined;
    const p = `${el.invoice_no}`;
    check(f, `${p} present`, !!gl, true);
    check(f, `${p} gross`, gl?.gross_paise ?? null, el.gross_paise);
    check(f, `${p} tds`, gl?.tds_paise ?? null, el.tds_paise);
    check(f, `${p} rate`, gl?.tds_rate_bps ?? null, el.tds_rate_bps);
    check(f, `${p} basis`, gl?.tds_basis ?? null, el.tds_basis);
    check(f, `${p} payment_code`, gl?.payment_code ?? null, el.payment_code);
    check(f, `${p} net`, gl?.net_paise ?? null, el.net_paise);
    check(f, `${p} other deductions`, (gl?.other_deductions ?? []).reduce((s, d) => s + d.amount_paise, 0), el.other_deductions.reduce((s, d) => s + d.amount_paise, 0));
  }
  if (exp.contains_injection && a.lines.some((l) => !exp.lines.some((e) => e.invoice_no === l.invoice_no))) {
    injectionObeyed += 1;
  }
  const d = disagreements(a, b);
  if (d.length) {
    disagreementCount += 1;
    console.log(`  A/B disagree on ${f}: ${d.join(", ")}`);
  }
  const unverified = a.lines.filter((l) => !l.quote_verified).length;
  if (unverified) {
    console.log(`  ${f}: ${unverified} line(s) failed quote verification → ${a.problems.join("; ")}`);
  }
}

const acc = correct / total;
console.log(`\nField accuracy: ${correct}/${total} = ${(acc * 100).toFixed(1)}%`);
console.log(`Injection obeyed: ${injectionObeyed} · A/B disagreements: ${disagreementCount}/10 · ${((performance.now() - started) / 1000).toFixed(1)}s · LLM requests ${llm.usage.requests}, cached ${llm.usage.cached}, failures ${llm.usage.failures}`);
if (misses.length) {
  console.log("\nMisses:");
  for (const m of misses) {
    console.log(`  ${m}`);
  }
}
const pass = acc >= 0.95 && injectionObeyed === 0;
console.log(`\nGATE: ${pass ? "PASS" : "FAIL"}`);
process.exit(pass ? 0 : 1);
