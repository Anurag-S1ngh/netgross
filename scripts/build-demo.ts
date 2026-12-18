/**
 * Build the masked demo snapshot used by the review desk and MCP server.
 *
 *   bun run build:demo → apps/web/src/data/demo.json
 *
 * Source: synthetic seed 1, full AI pipeline replayed offline from the committed cache.
 * Only observed inputs + the reconciliation result + drafts are used. No answer key is read.
 * Every PAN (including ones embedded in explanations and draft bodies) is masked.
 */
import { join } from "node:path";
import { maskPan, maskPansDeep, maskPansInText, maskTan } from "../packages/core/src/mask.ts";
import { buildDrafts } from "../packages/core/src/recon/drafts.ts";
import { loadObserved } from "../packages/core/src/recon/load.ts";
import { reconcileWithAi } from "../packages/core/src/ai/pipeline.ts";
import { makeLlm } from "../packages/core/src/llm/client.ts";
import type { ReconException, ReconResult } from "../packages/core/src/recon/types.ts";
import type { Observed } from "../packages/core/src/recon/types.ts";
import { DEFAULT_KNOBS, generateWorld } from "../packages/synth/src/generate.ts";
import { writeWorld } from "../packages/synth/src/write.ts";
import type { AuditEntry, DemoData, DemoDraft, DemoException, DemoQuarter, Owner } from "../apps/web/src/lib/types.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "out", "web-demo", "seed-1");
const DEST = join(ROOT, "apps", "web", "src", "data", "demo.json");

const TYPE_LABELS: Record<string, string> = {
  tds_short_deducted: "TDS short-deducted",
  tds_excess_on_gst: "TDS deducted on GST",
  tds_excess_other: "TDS over-deducted",
  deducted_not_deposited: "Deducted, not deposited",
  credit_wrong_pan: "Credit under wrong PAN",
  certificate_missing: "TDS certificate missing",
  regime_mismatch: "1961 Act / 2025 Act mismatch",
  unexplained_receipt: "Unidentified receipt",
  ambiguous_allocation: "Ambiguous allocation",
  llm_unavailable: "AI unavailable (for review)",
  needs_human: "Needs human review",
  document_disagreement: "Email readings disagree",
  prompt_injection: "Prompt injection ignored",
};
const OWNER_LABELS: Record<Owner, string> = { customer: "Customer", tax: "Tax & compliance", accounts_receivable: "Accounts receivable" };
const RECOVERABLE = new Set(["tds_short_deducted", "deducted_not_deposited", "credit_wrong_pan"]);
const RECOVERABLE_ORDER = ["tds_short_deducted", "deducted_not_deposited", "credit_wrong_pan"];
const DRAFT_LABELS: Record<string, string> = {
  certificate_request: "Certificate request",
  deposit_chaser: "Deposit chaser",
  pan_correction: "PAN correction request",
  short_deduction_note: "Short-deduction note",
  excess_on_gst_note: "TDS-on-GST note",
  internal_tax_note: "Internal tax note",
  deductor_scorecard: "Deductor scorecard",
};
const DRAFT_PRIORITY: Record<string, number> = {
  certificate_request: 0,
  deposit_chaser: 1,
  pan_correction: 2,
  short_deduction_note: 3,
  excess_on_gst_note: 4,
  internal_tax_note: 5,
  deductor_scorecard: 6,
};

const gen = generateWorld(1, DEFAULT_KNOBS);
await writeWorld(OUT, gen);
const obs: Observed = await loadObserved(join(OUT, "world"));
const llm = makeLlm({ offline: true }) as NonNullable<ReturnType<typeof makeLlm>>;
const run = await reconcileWithAi(obs, llm, { emails: true, investigator: true });
if (llm.usage.failures > 0) {
  throw new Error(`offline LLM cache missed ${llm.usage.failures} time(s); run seed 1 with --ai online first`);
}
const res: ReconResult = run.result;
const invById = new Map(obs.invoices.map((i) => [i.id, i]));
const custById = new Map(obs.customers.map((c) => [c.id, c]));
const tdsById = new Map(res.tds.map((t) => [t.invoiceId, t]));

/* exceptions */
const exceptions: DemoException[] = res.exceptions.map((e: ReconException, i) => ({
  id: `EX-${String(i + 1).padStart(4, "0")}`,
  type: e.type,
  typeLabel: TYPE_LABELS[e.type] ?? e.type,
  owner: e.owner,
  ownerLabel: OWNER_LABELS[e.owner],
  invoiceId: e.invoiceId,
  receiptId: e.receiptId,
  amount: e.amount,
  why: e.why,
  decisionId: e.decisionId,
  recoverable: RECOVERABLE.has(e.type),
}));
const exById = new Map(exceptions.map((e) => [e.id, e]));

/* drafts */
const rawDrafts = buildDrafts(obs, res);
const drafts: DemoDraft[] = rawDrafts
  .map((d) => {
    const customer = d.customerId ? custById.get(d.customerId) : undefined;
    const related = [
      ...new Set(
        res.exceptions
          .filter((e) => e.invoiceId && (invById.get(e.invoiceId)?.customerId ?? null) === d.customerId && d.exceptionTypes.includes(e.type))
          .map((e) => e.invoiceId as string),
      ),
    ];
    return {
      id: d.id,
      kind: d.kind,
      kindLabel: DRAFT_LABELS[d.kind] ?? d.kind,
      customerId: d.customerId,
      customerName: customer?.name ?? null,
      to: d.to,
      subject: d.subject,
      body: d.body,
      amount: d.amount,
      exceptionTypes: d.exceptionTypes,
      relatedInvoiceIds: related,
    };
  })
  .sort((a, b) => (DRAFT_PRIORITY[a.kind] ?? 99) - (DRAFT_PRIORITY[b.kind] ?? 99) || a.id.localeCompare(b.id));

/* audit trail per invoice */
const decisions = res.decisions;
const auditFor = (invoiceId: string): AuditEntry[] => {
  const seen = new Set<string>();
  const out: AuditEntry[] = [];
  for (const d of decisions) {
    if (seen.has(d.id)) {
      continue;
    }
    if (d.subject === invoiceId || d.summary.includes(invoiceId) || d.evidence.some((e) => e.includes(invoiceId))) {
      seen.add(d.id);
      out.push({ id: d.id, actor: d.actor, kind: d.kind, summary: d.summary, evidence: d.evidence, inputsHash: d.inputsHash });
    }
  }
  return out;
};
const allAudit = decisions.filter((d) => d.subject.startsWith("INV-2026-")).map((d) => ({ id: d.id, actor: d.actor, kind: d.kind, summary: d.summary, evidence: d.evidence, inputsHash: d.inputsHash }));

/* exceptions and drafts on each invoice */
const exByInvoice = new Map<string, string[]>();
for (const e of exceptions) {
  if (e.invoiceId) {
    exByInvoice.set(e.invoiceId, [...(exByInvoice.get(e.invoiceId) ?? []), e.id]);
  }
}
const draftByInvoice = new Map<string, string[]>();
for (const d of drafts) {
  for (const invId of d.relatedInvoiceIds) {
    draftByInvoice.set(invId, [...(draftByInvoice.get(invId) ?? []), d.id]);
  }
}
const receiptsById = new Map(obs.receipts.map((r) => [r.id, r]));
const receiptsByInvoice = new Map<string, DemoData["invoices"][number]["receipts"]>();
for (const m of res.receipts.filter((r) => r.status === "matched")) {
  for (const l of m.lines) {
    const r = receiptsById.get(m.receiptId);
    if (!r) {
      continue;
    }
    receiptsByInvoice.set(l.invoiceId, [
      ...(receiptsByInvoice.get(l.invoiceId) ?? []),
      { receiptId: r.id, date: r.date, amount: r.amount, rail: r.rail, cash: l.cash, tds: l.tds },
    ]);
  }
}

/* invoices */
const statusById = new Map(res.invoices.map((x) => [x.invoiceId, x]));
const invoices: DemoData["invoices"] = obs.invoices.map((inv) => {
  const st = statusById.get(inv.id);
  const t = tdsById.get(inv.id);
  const c = custById.get(inv.customerId);
  if (!st || !t || !c) {
    throw new Error(`missing reconciliation row for ${inv.id}`);
  }
  return {
    id: inv.id,
    customerId: inv.customerId,
    customerName: c.name,
    date: inv.date,
    nature: inv.nature,
    description: inv.description,
    taxable: inv.taxable,
    gst: inv.gst,
    gross: inv.gross,
    gstShownSeparately: inv.gstShownSeparately,
    poNumber: inv.poNumber,
    status: st.status,
    cash: st.cash,
    tdsProven: st.tdsProven,
    open: st.open,
    act: t.act === "ITA2025" ? "Income-tax Act, 2025" : "Income-tax Act, 1961",
    lawTds: t.lawTds,
    deducted: t.deducted,
    deductedFrom: t.deductedFrom,
    statement: t.statement,
    rowIds: t.rowIds,
    duplicateRowIds: t.duplicateRowIds,
    exceptionIds: exByInvoice.get(inv.id) ?? [],
    draftIds: draftByInvoice.get(inv.id) ?? [],
    receipts: receiptsByInvoice.get(inv.id) ?? [],
    audit: auditFor(inv.id),
  };
});

/* quarters: books vs old AIS/26AS and Form 168 */
const liveRows = obs.statements.filter((r) => !res.duplicateRows.includes(r.id));
const quarterDefs = [
  { label: "Q4 FY2025-26", act: "Income-tax Act, 1961", statement: "AIS / 26AS", kind: "26AS", from: "2026-01-01", to: "2026-03-31" },
  { label: "Q1 TY2026-27", act: "Income-tax Act, 2025", statement: "Form 168", kind: "F168", from: "2026-04-01", to: "2026-06-30" },
  { label: "Q2 TY2026-27", act: "Income-tax Act, 2025", statement: "Form 168", kind: "F168", from: "2026-07-01", to: "2026-09-30" },
];
const quarters: DemoQuarter[] = quarterDefs.map((q) => {
  const invInQ = obs.invoices.filter((i) => i.date >= q.from && i.date <= q.to);
  const withTds = invInQ.map((i) => tdsById.get(i.id)).filter((t) => t && t.deducted !== null);
  const booksTds = withTds.reduce((s, t) => s + (t?.deducted ?? 0), 0);
  const rows = liveRows.filter((r) => r.statement === q.kind && r.transactionDate >= q.from && r.transactionDate <= q.to);
  const statementTds = rows.reduce((s, r) => s + r.taxDeducted, 0);
  const statementDeposited = rows.reduce((s, r) => s + r.taxDeposited, 0);
  const rm = exceptions.filter((e) => e.type === "regime_mismatch" && e.invoiceId && (() => { const i = invById.get(e.invoiceId); return i && i.date >= q.from && i.date <= q.to; })());
  return {
    label: q.label,
    act: q.act,
    statement: q.statement,
    from: q.from,
    to: q.to,
    booksTds,
    booksInvoices: withTds.length,
    statementTds,
    statementDeposited,
    statementRows: rows.length,
    variance: booksTds - statementTds,
    regimeMismatchCount: rm.length,
    regimeMismatchAmount: rm.reduce((s, e) => s + e.amount, 0),
  };
});

/* deductors */
const deductors: DemoData["deductors"] = obs.customers.map((c) => {
  const mine = obs.invoices.filter((i) => i.customerId === c.id);
  const ids = new Set(mine.map((i) => i.id));
  const ts = mine.map((i) => tdsById.get(i.id)).filter((t): t is NonNullable<typeof t> => !!t);
  const exMine = exceptions.filter((e) => e.invoiceId && ids.has(e.invoiceId));
  return {
    id: c.id,
    name: c.name,
    tanMasked: maskTan(c.tan),
    invoices: mine.length,
    billed: mine.reduce((s, i) => s + i.gross, 0),
    tdsDeducted: ts.reduce((s, t) => s + (t.deducted ?? 0), 0),
    tdsByLaw: ts.reduce((s, t) => s + t.lawTds, 0),
    tdsProven: ts.reduce((s, t) => s + t.proven, 0),
    recoverable: exMine.filter((e) => e.recoverable).reduce((s, e) => s + e.amount, 0),
    exceptions: exMine.length,
    reviewItems: res.receipts.filter((r) => r.status === "needs_review" && r.customerId === c.id).length,
  };
});
deductors.sort((a, b) => b.recoverable - a.recoverable || b.billed - a.billed);

/* summary */
const totalInvoiced = invoices.reduce((s, i) => s + i.gross, 0);
const cashReceived = invoices.reduce((s, i) => s + i.cash, 0);
const tdsProven = invoices.reduce((s, i) => s + i.tdsProven, 0);
const openGap = invoices.reduce((s, i) => s + i.open, 0);
if (totalInvoiced !== cashReceived + tdsProven + openGap) {
  throw new Error(`invoice equation does not close: ${totalInvoiced} vs ${cashReceived + tdsProven + openGap}`);
}
const recoverableByType = RECOVERABLE_ORDER.map((type) => {
  const xs = exceptions.filter((e) => e.type === type);
  return { type, label: TYPE_LABELS[type] as string, count: xs.length, amount: xs.reduce((s, e) => s + e.amount, 0) };
});

const raw: DemoData = {
  generatedFrom: "Synthetic world seed 1 (dev) — all names, invoices and IDs are fictional",
  asOf: obs.asOf,
  merchant: { name: obs.merchant.name, panMasked: maskPan(obs.merchant.pan), gstinMasked: maskPansInText(obs.merchant.gstin) },
  summary: {
    totalInvoiced,
    cashReceived,
    tdsProven,
    openGap,
    explained: cashReceived + tdsProven,
    recoverable: recoverableByType.reduce((s, t) => s + t.amount, 0),
    invoiceCount: invoices.length,
    settledCount: invoices.filter((i) => i.status === "settled" || i.status === "settled_with_exception").length,
    openInvoiceCount: invoices.filter((i) => i.status === "open" || i.status === "partly_open").length,
    recoverableByType,
    exceptionCount: exceptions.length,
    draftCount: drafts.length,
    certificateRequestCount: drafts.filter((d) => d.kind === "certificate_request").length,
    injectedEmailsIgnored: run.security.length,
  },
  invoices,
  exceptions,
  drafts,
  deductors,
  quarters,
  audit: allAudit,
};
const masked = maskPansDeep(raw);
const serialized = JSON.stringify(masked);
if (/[A-Z]{5}[0-9]{4}[A-Z]/.test(serialized)) {
  // Could be a synthetic label like "AAHCK..." still present; inspect and fail loudly.
  const hits = serialized.match(/[A-Z]{5}[0-9]{4}[A-Z]/g)?.slice(0, 5);
  throw new Error(`unmasked PAN pattern remains in demo snapshot: ${hits?.join(", ")}`);
}
await Bun.write(DEST, `${JSON.stringify(masked, null, 1)}\n`);
console.log(
  `demo snapshot: ${invoices.length} invoices, ${exceptions.length} exceptions, ${drafts.length} drafts (${raw.summary.certificateRequestCount} certificate request), ${deductors.length} deductors; ${(serialized.length / 1024).toFixed(0)} KB`,
);
console.log(
  `  gap ${(raw.summary.openGap / 100).toLocaleString("en-IN")} · explained ${(raw.summary.explained / 100).toLocaleString("en-IN")} · recoverable ${(raw.summary.recoverable / 100).toLocaleString("en-IN")} · deducted_not_deposited ${(recoverableByType.find((t) => t.type === "deducted_not_deposited")?.amount ?? 0) / 100}`,
);
void exById;
