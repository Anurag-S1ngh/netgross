/**
 * Rules-only reconciliation: the invoice equation
 *
 *     invoice gross = Σ cash received + TDS credit proven in 26AS / Form 168 + open balance
 *
 * proven invoice by invoice. Precision over recall: anything not proven by an exact rule or a
 * unique exact solution is left for review, never guessed.
 *
 * Order:
 *  1. law + plausible deductor amounts for every invoice (tds-candidates)
 *  2. statements: drop correction duplicates; link rows to invoices on (TAN, credit date, amount)
 *  3. receipts, oldest first: identify the customer; settle by Razorpay notes / narration refs,
 *     else by a UNIQUE exact allocation over that customer's open invoices
 *  4. link remaining rows using what receipts proved; prove credits
 *  5. exceptions, invoice statuses, balanced journal, audit trail
 */
import { allocateWithEngine } from "../solver/allocate.ts";
import type { OpenInvoice } from "../solver/types.ts";
import type { Paise } from "../money.ts";
import { actFor } from "../rules/table.ts";
import type { Customer, Invoice, Receipt, StatementRow } from "../world/types.ts";
import { identifyPayer, normaliseName, parseNarration } from "./narration.ts";
import { classifyDeduction, type InvoiceTdsView, tdsViews } from "./tds-candidates.ts";
import type {
  Decision,
  InvoiceStatus,
  InvoiceTds,
  JournalEntry,
  MatchLine,
  Observed,
  ReceiptMatch,
  ReceiptTier,
  ReconException,
  ReconExceptionType,
  ReconResult,
} from "./types.ts";

/** Most open invoices we will search over for one receipt without any invoice reference. */
export const MAX_OPEN_WITHOUT_REFS = 16;
/** A weak name match (e.g. one word) is only trusted with a unique exact fit over this few open invoices. */
export const MAX_OPEN_WEAK_IDENTITY = 8;
/** Advances: an invoice may be dated up to this many days after the money arrived. */
const ADVANCE_DAYS = 31;
/** TDS differences up to ₹1 are rounding, not exceptions. */
const ROUNDING_SLACK = 100;

const QUARTERS = [
  { from: "2026-01-01", to: "2026-03-31", filedBy: "2026-05-31", certBy: "2026-06-15" },
  { from: "2026-04-01", to: "2026-06-30", filedBy: "2026-07-31", certBy: "2026-08-15" },
  { from: "2026-07-01", to: "2026-09-30", filedBy: "2026-10-31", certBy: "2026-11-15" },
  { from: "2026-10-01", to: "2026-12-31", filedBy: "2027-01-31", certBy: "2027-02-15" },
];
const quarter = (d: string) => QUARTERS.find((q) => d >= q.from && d <= q.to);

const addDays = (d: string, n: number): string => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const hash = (x: unknown): string => new Bun.CryptoHasher("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const rs = (p: Paise) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const reconcile = async (obs: Observed): Promise<ReconResult> => {
  const inv = new Map(obs.invoices.map((i) => [i.id, i]));
  const cust = new Map(obs.customers.map((c) => [c.id, c]));
  const custByTan = new Map(obs.customers.map((c) => [c.tan, c]));
  const knownIds = new Set(obs.invoices.map((i) => i.id));
  const views = tdsViews(obs.invoices, obs.customers, obs.openingYtd, obs.lowerCertificates);
  const view = (id: string) => views.get(id) as InvoiceTdsView;

  const decisions: Decision[] = [];
  const decide = (d: Omit<Decision, "id" | "inputsHash">, inputs: unknown): string => {
    const id = `D-${String(decisions.length + 1).padStart(5, "0")}`;
    decisions.push({ id, inputsHash: hash(inputs), ...d });
    return id;
  };
  const exceptions: ReconException[] = [];
  const raise = (type: ReconExceptionType, o: { invoiceId?: string | null; receiptId?: string | null; amount: Paise; owner: ReconException["owner"]; why: string; evidence: string[]; actor?: Decision["actor"] }) => {
    const decisionId = decide({ actor: o.actor ?? "rule", kind: `exception:${type}`, subject: o.invoiceId ?? o.receiptId ?? "", summary: o.why, evidence: o.evidence }, o);
    exceptions.push({ type, invoiceId: o.invoiceId ?? null, receiptId: o.receiptId ?? null, amount: o.amount, owner: o.owner, why: o.why, decisionId });
  };

  /* ---------- 2. statements: correction duplicates, then credit-basis links ---------- */
  const rowKey = (r: StatementRow) => [r.statement, r.tan, r.sectionOrCode, r.transactionDate, r.amountPaidCredited, r.taxDeducted].join("|");
  const groups = new Map<string, StatementRow[]>();
  for (const r of obs.statements) {
    groups.set(rowKey(r), [...(groups.get(rowKey(r)) ?? []), r]);
  }
  const duplicateRows = new Set<string>();
  for (const rows of groups.values()) {
    const versions = [...new Set(rows.map((r) => r.filing.version))].sort((a, b) => a - b);
    if (versions.length < 2) {
      continue;
    }
    const baseCount = rows.filter((r) => r.filing.version === versions[0]).length;
    for (const v of versions.slice(1)) {
      const later = rows.filter((r) => r.filing.version === v);
      for (const r of later.slice(0, baseCount)) {
        duplicateRows.add(r.id);
        decide({ actor: "rule", kind: "statement:duplicate", subject: r.id, summary: `row repeats an earlier filing (version ${v} re-adds version ${versions[0]})`, evidence: rows.map((x) => `${x.id} v${x.filing.version} token ${x.filing.tokenNo}`) }, rows);
      }
    }
  }
  const liveRows = obs.statements.filter((r) => !duplicateRows.has(r.id));
  const rowOfInvoice = new Map<string, StatementRow>();
  const invoiceOfRow = new Map<string, string>();
  const linkRow = (r: StatementRow, invoiceId: string, why: string) => {
    rowOfInvoice.set(invoiceId, r);
    invoiceOfRow.set(r.id, invoiceId);
    decide({ actor: "rule", kind: "statement:link", subject: r.id, summary: `${r.statement} row ${r.id} (${r.sectionOrCode}, ${rs(r.taxDeducted)}) → ${invoiceId}: ${why}`, evidence: [`TAN ${r.tan}`, `date ${r.transactionDate}`] }, { r, invoiceId });
  };
  const byCustomer = new Map<string, Invoice[]>();
  for (const i of obs.invoices) {
    byCustomer.set(i.customerId, [...(byCustomer.get(i.customerId) ?? []), i]);
  }
  const linkCreditBasis = () => {
    for (const r of liveRows) {
      if (invoiceOfRow.has(r.id)) {
        continue;
      }
      const c = custByTan.get(r.tan);
      if (!c) {
        continue;
      }
      const cands = (byCustomer.get(c.id) ?? []).filter((i) => !rowOfInvoice.has(i.id) && i.date === r.transactionDate && view(i.id).options.some((o) => o.tds === r.taxDeducted));
      const sameKey = liveRows.filter((x) => x.tan === r.tan && x.transactionDate === r.transactionDate && x.taxDeducted === r.taxDeducted && !invoiceOfRow.has(x.id));
      if (cands.length === 1 && sameKey.length === 1) {
        linkRow(r, (cands[0] as Invoice).id, "same TAN, credited the same day, amount is one this invoice can carry");
      }
    }
  };
  linkCreditBasis();

  /* ---------- 3. receipts ---------- */
  const settledBy = new Map<string, { receiptId: string; line: MatchLine; date: string }>();
  const receipts: ReceiptMatch[] = [];
  const sortedReceipts = [...obs.receipts].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const optionsFor = (i: Invoice) => {
    const r = rowOfInvoice.get(i.id);
    const opts = view(i.id).options;
    return r ? opts.filter((o) => o.tds === r.taxDeducted) : opts;
  };
  const toOpen = (i: Invoice): OpenInvoice => ({ id: i.id, outstanding: i.gross, tdsBase: i.taxable, allowedRatesBps: [], options: optionsFor(i).map((o) => ({ rateBps: o.rateBps, tds: o.tds })) });
  const modelOf = (i: Invoice, tds: Paise) => view(i.id).options.find((o) => o.tds === tds)?.model ?? "law";

  const tryAllocate = async (receipt: Receipt, pool: Invoice[], mustInclude: string[]) => {
    // Exact DP, not the time-budgeted HiGHS path: results must not depend on machine load.
    const res = await allocateWithEngine({ receipt: receipt.amount, invoices: pool.map(toOpen), tolerance: 0 }, "dp");
    const ok = res.status === "unique" && res.solution !== null && mustInclude.every((id) => res.solution?.some((l) => l.invoiceId === id));
    return { res, ok };
  };

  for (const receipt of sortedReceipts) {
    const evidence: string[] = [`${receipt.id}: ${rs(receipt.amount)} by ${receipt.rail.toUpperCase()} on ${receipt.date}${receipt.reference ? ` ref ${receipt.reference}` : ""}`];
    let refs: string[] = [];
    let identity: { customerId: string | null; strength: string } = { customerId: null, strength: "none" };
    let fragment: string | null = null;
    if (receipt.razorpay) {
      const notes = receipt.razorpay.notes;
      refs = (notes.invoice_no ?? "").split(/[,\s]+/).filter((x) => knownIds.has(x));
      if (notes.customer) {
        const n = normaliseName(notes.customer);
        const hit = obs.customers.filter((c) => normaliseName(c.name) === n);
        identity = hit.length === 1 ? { customerId: (hit[0] as Customer).id, strength: "strong" } : { customerId: null, strength: hit.length ? "ambiguous" : "none" };
        evidence.push(`Razorpay notes.customer "${notes.customer}"`);
      }
      if (refs.length) {
        evidence.push(`Razorpay notes.invoice_no ${refs.join(", ")}`);
      }
    } else {
      const p = parseNarration(receipt.narration, knownIds);
      fragment = p.payerFragment;
      refs = p.invoiceRefs;
      const id = identifyPayer(p.payerFragment, obs.customers);
      identity = { customerId: id.customerId, strength: id.strength };
      evidence.push(`narration "${receipt.narration}" → payer "${p.payerFragment ?? "?"}" (${id.strength}${id.customerId ? ` ${id.customerId}` : ""})`);
      if (refs.length) {
        evidence.push(`narration cites ${refs.join(", ")}`);
      }
    }

    const refCustomers = [...new Set(refs.map((r) => inv.get(r)?.customerId))];
    const review = (reason: string): void => {
      receipts.push({ receiptId: receipt.id, status: "needs_review", customerId: identity.customerId, lines: [], tier: null, reason });
      decide({ actor: "rule", kind: "receipt:review", subject: receipt.id, summary: reason, evidence }, { receipt, refs, identity });
    };

    let customerId: string | null = null;
    if (refs.length) {
      if (refCustomers.length !== 1) {
        review("cited invoices belong to different customers");
        continue;
      }
      customerId = refCustomers[0] as string;
      if (identity.customerId && identity.customerId !== customerId) {
        review(`payer looks like ${identity.customerId} but cites invoices of ${customerId}`);
        continue;
      }
      if (!identity.customerId && fragment && identity.strength === "none") {
        review("cites our invoices but the payer name matches no customer");
        continue;
      }
    } else if ((identity.strength === "strong" || identity.strength === "weak") && identity.customerId) {
      customerId = identity.customerId;
    } else {
      if (!receipt.razorpay && identity.strength === "none" && fragment) {
        receipts.push({ receiptId: receipt.id, status: "unidentified", customerId: null, lines: [], tier: null, reason: "payer matches no customer and cites no invoice" });
        raise("unexplained_receipt", { receiptId: receipt.id, amount: receipt.amount, owner: "accounts_receivable", why: `credit from "${fragment}" matches no customer and cites no invoice`, evidence });
        continue;
      }
      review(identity.strength === "ambiguous" ? "payer name fits several customers" : "payer not identified with enough confidence");
      continue;
    }

    const c = cust.get(customerId) as Customer;
    const open = (byCustomer.get(c.id) ?? []).filter((i) => !settledBy.has(i.id) && i.date <= addDays(receipt.date, ADVANCE_DAYS));
    let tier: ReceiptTier | null = null;
    let lines: MatchLine[] = [];
    if (refs.length) {
      const refInvoices = open.filter((i) => refs.includes(i.id));
      if (refInvoices.length === refs.length) {
        const a = await tryAllocate(receipt, refInvoices, refs);
        if (a.ok && a.res.solution) {
          tier = receipt.razorpay ? "razorpay_notes" : "narration_refs";
          lines = a.res.solution.map((l) => ({ invoiceId: l.invoiceId, cash: l.cash, tds: l.tds, rateBps: l.rateBps, model: modelOf(inv.get(l.invoiceId) as Invoice, l.tds) }));
        }
      }
    }
    if (!tier) {
      if (open.length === 0) {
        review(`no open invoice of ${c.id} fits`);
        continue;
      }
      const weak = identity.strength === "weak" && !refs.length;
      if (weak && open.length > MAX_OPEN_WEAK_IDENTITY) {
        review(`payer name only weakly matches ${c.id} and ${open.length} invoices are open`);
        continue;
      }
      if (!refs.length && open.length > MAX_OPEN_WITHOUT_REFS) {
        review(`${open.length} open invoices and no invoice reference: too many to trust an amount-only match`);
        continue;
      }
      const a = await tryAllocate(receipt, open, refs);
      if (!(a.ok && a.res.solution)) {
        const why =
          a.res.status === "multiple"
            ? `${a.res.alternatives.length + 1}+ combinations of ${c.id}'s open invoices fit ${rs(receipt.amount)} exactly`
            : a.res.status === "too_large"
              ? "search too large"
              : a.res.status === "unique"
                ? "the only exact fit ignores the invoices the payer cited"
                : `no combination of ${c.id}'s open invoices nets to ${rs(receipt.amount)} (part payment or other deduction?)`;
        review(why);
        if (a.res.status === "multiple") {
          raise("ambiguous_allocation", { receiptId: receipt.id, amount: receipt.amount, owner: "accounts_receivable", why, evidence: [...evidence, ...[a.res.solution, ...a.res.alternatives].filter(Boolean).map((s) => (s ?? []).map((l) => `${l.invoiceId}@${l.tds}`).join(" + "))], actor: "solver" });
        }
        continue;
      }
      tier = "solver_unique";
      lines = a.res.solution.map((l) => ({ invoiceId: l.invoiceId, cash: l.cash, tds: l.tds, rateBps: l.rateBps, model: modelOf(inv.get(l.invoiceId) as Invoice, l.tds) }));
    }
    for (const l of lines) {
      settledBy.set(l.invoiceId, { receiptId: receipt.id, line: l, date: receipt.date });
    }
    receipts.push({ receiptId: receipt.id, status: "matched", customerId, lines, tier, reason: null });
    decide(
      {
        actor: tier === "solver_unique" ? "solver" : "rule",
        kind: `receipt:match:${tier}`,
        subject: receipt.id,
        summary: `${rs(receipt.amount)} from ${c.name} settles ${lines.map((l) => `${l.invoiceId} (cash ${rs(l.cash)} + TDS ${rs(l.tds)}, ${l.model})`).join("; ")}`,
        evidence: [...evidence, tier === "solver_unique" ? `unique exact solution over ${open.length} open invoices` : "cited invoices net exactly to the credit"],
      },
      { receipt, lines },
    );
  }

  /* ---------- 4. link remaining rows using what receipts proved ---------- */
  for (const [invoiceId, s] of settledBy) {
    if (rowOfInvoice.has(invoiceId) || s.line.tds === 0) {
      continue;
    }
    const i = inv.get(invoiceId) as Invoice;
    const tan = cust.get(i.customerId)?.tan;
    // deducted at credit (invoice date) or at payment (any day up to the receipt; clubbed payments carry the last date)
    const lo = i.date < s.date ? i.date : s.date;
    const hi = i.date < s.date ? s.date : i.date;
    const cands = liveRows.filter((r) => !invoiceOfRow.has(r.id) && r.tan === tan && r.taxDeducted === s.line.tds && r.transactionDate >= lo && r.transactionDate <= hi);
    if (cands.length === 1) {
      linkRow(cands[0] as StatementRow, invoiceId, `receipt ${s.receiptId} proved TDS ${rs(s.line.tds)}; the only row of that amount dated between credit (${i.date}) and receipt (${s.date})`);
    }
  }
  linkCreditBasis();

  /* ---------- 5. TDS position, exceptions, statuses ---------- */
  const tds: InvoiceTds[] = [];
  const invoices: InvoiceStatus[] = [];
  const merchantPan = obs.merchant.pan;
  for (const i of obs.invoices) {
    const s = settledBy.get(i.id);
    const row = rowOfInvoice.get(i.id);
    const deducted = s ? s.line.tds : row ? row.taxDeducted : null;
    const v = view(i.id);
    const proven = row && row.bookingStatus !== "U" ? row.taxDeposited : 0;
    const dups = row ? obs.statements.filter((r) => duplicateRows.has(r.id) && rowKey(r) === rowKey(row)).map((r) => r.id) : [];
    tds.push({
      invoiceId: i.id,
      act: actFor(i.date),
      lawTds: v.law.paise.tds,
      deducted,
      deductedFrom: s ? "receipt" : row ? "statement" : null,
      rowIds: row ? [row.id] : [],
      duplicateRowIds: dups,
      statement: row?.statement ?? null,
      proven,
    });
    const c = cust.get(i.customerId) as Customer;
    if (deducted !== null) {
      const k = classifyDeduction(v, deducted);
      const ev = [`law: ${v.law.paise.reasons.join("; ")}`, `deducted ${rs(deducted)} (${k.option?.model ?? "?"}, ${k.option?.rounding ?? "?"})`];
      if (k.diff > ROUNDING_SLACK) {
        const onGst = k.option?.model === "gross_base";
        raise(onGst ? "tds_excess_on_gst" : "tds_excess_other", { invoiceId: i.id, amount: k.diff, owner: "tax", why: onGst ? `${c.name} computed TDS on the GST-inclusive amount: ${rs(deducted)} instead of ${rs(k.lawTds)}` : `deducted ${rs(deducted)}, law requires ${rs(k.lawTds)}`, evidence: ev });
      } else if (k.diff < -ROUNDING_SLACK) {
        const why = k.option?.model === "fts_for_prof" ? `${c.name} deducted 2% (code 1026, technical) on professional fees that need 10% (code 1027): ${rs(deducted)} instead of ${rs(k.lawTds)}` : `deducted ${rs(deducted)}, law requires ${rs(k.lawTds)}`;
        raise("tds_short_deducted", { invoiceId: i.id, amount: -k.diff, owner: "customer", why, evidence: ev });
      }
    }
    if (deducted && deducted > 0 && s) {
      const sameTanSameAmount = liveRows.filter((r) => r.tan === c.tan && r.taxDeducted === deducted && !invoiceOfRow.has(r.id));
      const dates = [i.date, s.date];
      const q = quarter(dates.reduce((a, b) => (a < b ? a : b)));
      if (!row && sameTanSameAmount.length === 0 && q && q.filedBy <= obs.asOf) {
        const wrongPanCert = obs.certificates.find((ct) => ct.deductor.tan === c.tan && ct.deducteePan !== merchantPan && ct.lines.some((l) => l.tds === deducted && dates.includes(l.date)));
        if (wrongPanCert) {
          raise("credit_wrong_pan", { invoiceId: i.id, amount: deducted, owner: "customer", why: `${c.name}'s certificate ${wrongPanCert.certificateNo} shows our PAN as ${wrongPanCert.deducteePan} (ours: ${merchantPan}); the credit went to that PAN`, evidence: [`certificate ${wrongPanCert.certificateNo} ${wrongPanCert.quarter}`] });
        } else {
          raise("deducted_not_deposited", { invoiceId: i.id, amount: deducted, owner: "customer", why: `${c.name} deducted ${rs(deducted)} (receipt ${s.receiptId}) but no matching row in 26AS/Form 168 after the ${q.filedBy} filing date`, evidence: [`TAN ${c.tan}: no unlinked row of ${rs(deducted)}`] });
        }
      }
    }
    if (row && row.bookingStatus === "U") {
      raise("deducted_not_deposited", { invoiceId: i.id, amount: row.taxDeducted, owner: "customer", why: `${row.statement} row ${row.id} has booking status U: deducted but not matched to a deposited challan`, evidence: [`row ${row.id} deposited ${rs(row.taxDeposited)}`] });
    }
    if (row && row.statement === "F168" && i.date < "2026-04-01") {
      raise("regime_mismatch", { invoiceId: i.id, amount: row.taxDeducted, owner: "tax", why: `credited ${i.date} (1961 Act; belongs in AIS/26AS for AY 2026-27) but deducted ${row.transactionDate} under code ${row.sectionOrCode} in Form 168 (TY 2026-27): income and credit fall in different years`, evidence: [`row ${row.id}`] });
    }
    if (row && row.bookingStatus === "F") {
      const q = quarter(row.transactionDate);
      const hasCert = obs.certificates.some((ct) => ct.deductor.tan === c.tan && ct.lines.some((l) => l.tds === row.taxDeducted && l.date === row.transactionDate));
      if (q && q.certBy <= obs.asOf && !hasCert) {
        raise("certificate_missing", { invoiceId: i.id, amount: row.taxDeducted, owner: "customer", why: `no TDS certificate from ${c.name} for ${row.filing.quarter}, due by ${q.certBy}`, evidence: [`row ${row.id}`] });
      }
    }

    const cash = s ? s.line.cash : 0;
    const open = i.gross - cash - proven;
    const hasExc = exceptions.some((e) => e.invoiceId === i.id && e.type !== "certificate_missing");
    invoices.push({ invoiceId: i.id, cash, tdsProven: proven, open, status: open === 0 ? (hasExc ? "settled_with_exception" : "settled") : cash === 0 && proven === 0 ? "open" : "partly_open" });
  }

  const journal = buildJournal(obs, receipts);
  const unlinkedRows = liveRows.filter((r) => !invoiceOfRow.has(r.id)).map((r) => r.id);
  return { receipts, tds, invoices, exceptions, journal, decisions, duplicateRows: [...duplicateRows], unlinkedRows };
};

/* ---------- journal ---------- */

export const LEDGERS = {
  bank: "Bank - Current A/c",
  ar: "Sundry Debtors",
  tds: "TDS Receivable",
  suspense: "Receipts Pending Identification",
  gatewayFees: "Payment Gateway Charges",
  inputGst: "Input GST on Gateway Charges",
} as const;

export const buildJournal = (obs: Observed, matches: ReceiptMatch[]): JournalEntry[] => {
  const byId = new Map(obs.receipts.map((r) => [r.id, r]));
  const out: JournalEntry[] = [];
  for (const m of matches) {
    const r = byId.get(m.receiptId) as Receipt;
    const lines: JournalEntry["lines"] = [];
    const fee = r.razorpay?.fee ?? 0;
    const tax = r.razorpay?.tax ?? 0;
    lines.push({ ledger: LEDGERS.bank, dr: r.amount - fee, cr: 0 });
    if (fee) {
      lines.push({ ledger: LEDGERS.gatewayFees, dr: fee - tax, cr: 0 }, { ledger: LEDGERS.inputGst, dr: tax, cr: 0 });
    }
    if (m.status === "matched") {
      const tdsTotal = m.lines.reduce((s, l) => s + l.tds, 0);
      if (tdsTotal) {
        lines.push({ ledger: LEDGERS.tds, dr: tdsTotal, cr: 0 });
      }
      for (const l of m.lines) {
        lines.push({ ledger: `${LEDGERS.ar} (${l.invoiceId})`, dr: 0, cr: l.cash + l.tds });
      }
    } else {
      lines.push({ ledger: LEDGERS.suspense, dr: 0, cr: r.amount });
    }
    const entry: JournalEntry = { id: `JV-${r.id}`, date: r.date, voucher: "Receipt", narration: m.status === "matched" ? `${r.id} against ${m.lines.map((l) => l.invoiceId).join(", ")}` : `${r.id} pending identification`, lines };
    assertBalanced(entry);
    out.push(entry);
  }
  return out;
};

export const assertBalanced = (e: JournalEntry): void => {
  const dr = e.lines.reduce((s, l) => s + l.dr, 0);
  const cr = e.lines.reduce((s, l) => s + l.cr, 0);
  if (dr !== cr || e.lines.some((l) => !Number.isSafeInteger(l.dr) || !Number.isSafeInteger(l.cr))) {
    throw new Error(`unbalanced journal ${e.id}: Dr ${dr} ≠ Cr ${cr}`);
  }
};

/** Tally-style CSV (one row per ledger line). */
export const journalCsv = (entries: JournalEntry[]): string => {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const amt = (p: Paise) => (p ? (p / 100).toFixed(2) : "");
  const rows = ["Date,Voucher Type,Voucher No,Ledger,Debit,Credit,Narration"];
  for (const e of entries) {
    for (const l of e.lines) {
      rows.push([e.date, e.voucher, e.id, esc(l.ledger), amt(l.dr), amt(l.cr), esc(e.narration)].join(","));
    }
  }
  return `${rows.join("\n")}\n`;
};
