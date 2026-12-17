/**
 * Review-first action drafts, one per customer and problem. Every figure comes from the
 * reconciliation; the text is a template, so nothing here can invent an amount. Nothing is sent.
 */
import type { Paise } from "../money.ts";
import type { Customer, Invoice } from "../world/types.ts";
import type { Observed, ReconException, ReconResult } from "./types.ts";

export type Draft = { id: string; customerId: string | null; kind: string; to: string | null; subject: string; body: string; amount: Paise; exceptionTypes: string[] };

const rs = (p: Paise) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const BANNER = "[DRAFT for review. Nothing has been sent.]";

/** Short, specific detail for a table cell, from the exception's explanation. */
const detail = (why: string): string => {
  const pan = /certificate (\S+) shows our PAN as (\S+)/.exec(why);
  if (pan) {
    return `certificate ${pan[1]} shows PAN ${pan[2]}`;
  }
  const amt = /(₹[\d,.]+) instead of (₹[\d,.]+)/.exec(why);
  if (amt) {
    return `deducted ${amt[1]}, due ${amt[2]}`;
  }
  const cred = /deducted (\d{4}-\d{2}-\d{2}) under code (\d{4})/.exec(why);
  return cred ? `deducted ${cred[1]} under code ${cred[2]}` : why.slice(0, 60);
};

const table = (rows: string[][]) => {
  const w = rows[0]?.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length))) ?? [];
  return rows.map((r) => r.map((c, i) => c.padEnd(w[i] ?? 0)).join("  ")).join("\n");
};

export const buildDrafts = (obs: Observed, res: ReconResult): Draft[] => {
  const cust = new Map(obs.customers.map((c) => [c.id, c]));
  const inv = new Map(obs.invoices.map((i) => [i.id, i]));
  const tds = new Map(res.tds.map((t) => [t.invoiceId, t]));
  const drafts: Draft[] = [];
  const by = new Map<string, ReconException[]>();
  for (const e of res.exceptions) {
    const i = e.invoiceId ? inv.get(e.invoiceId) : undefined;
    if (!i) {
      continue;
    }
    const k = `${i.customerId}|${e.type}`;
    by.set(k, [...(by.get(k) ?? []), e]);
  }
  const sign = `Regards,\nAccounts Receivable\n${obs.merchant.name} (PAN ${obs.merchant.pan})`;
  const lines = (es: ReconException[], f: (e: ReconException, i: Invoice) => string[]) => table([["Invoice", "Date", "Detail", "Amount"], ...es.map((e) => f(e, inv.get(e.invoiceId as string) as Invoice))]);

  for (const [k, es] of [...by].sort(([a], [b]) => a.localeCompare(b))) {
    const [cid, type] = k.split("|") as [string, string];
    const c = cust.get(cid) as Customer;
    const total = es.reduce((s, e) => s + e.amount, 0);
    const mk = (kind: string, subject: string, body: string) => drafts.push({ id: `DR-${String(drafts.length + 1).padStart(3, "0")}`, customerId: cid, kind, to: c.email, subject, body: `${BANNER}\n\n${body}\n\n${sign}\n`, amount: total, exceptionTypes: [type] });
    if (type === "certificate_missing") {
      mk("certificate_request", `TDS certificates (Form 131 / 16A) pending: ${es.length} deduction(s)`, `Dear ${c.name} team,\n\nYour TDS deductions below appear in our Form 168 / 26AS, but we have not received the certificates, which were due 15 days after your quarterly statement. Please download them from TRACES and share them.\n\n${lines(es, (e, i) => [i.id, i.date, `TDS ${tds.get(i.id)?.statement ?? ""} row ${tds.get(i.id)?.rowIds[0] ?? ""}`, rs(e.amount)])}\n\nTotal TDS: ${rs(total)} (TAN ${c.tan})`);
    } else if (type === "credit_wrong_pan") {
      mk("pan_correction", `Please correct our PAN in your TDS statement: ${rs(total)} not credited`, `Dear ${c.name} team,\n\nYour TDS certificate shows our PAN incorrectly, so the credit below is not reaching us. Our PAN is ${obs.merchant.pan}. Please file a correction statement (Form 140) quoting the correct PAN.\n\n${lines(es, (e, i) => [i.id, i.date, detail(e.why), rs(e.amount)])}\n\nTotal: ${rs(total)}`);
    } else if (type === "deducted_not_deposited") {
      mk("deposit_chaser", `TDS deducted but not reflected in Form 168 / 26AS: ${rs(total)}`, `Dear ${c.name} team,\n\nYou deducted TDS on the invoices below, but the amounts are not reflected as deposited against our PAN ${obs.merchant.pan}. Please deposit and file (or share the challan details); otherwise we will have to treat the amount as unpaid.\n\n${lines(es, (e, i) => [i.id, i.date, e.why.includes("status U") ? "row status U (challan not matched)" : "no row in statement", rs(e.amount)])}\n\nTotal: ${rs(total)} (your TAN ${c.tan})`);
    } else if (type === "tds_short_deducted") {
      mk("short_deduction_note", `TDS rate on our invoices: ${rs(total)} short-deducted`, `Dear ${c.name} team,\n\nFor your records: the TDS deducted on the invoices below is lower than the rate that applies to them. The shortfall is your liability as the deductor; please review your payment-code mapping (e.g. professional fees are code 1027 at 10%, technical services 1026 at 2%).\n\n${lines(es, (e, i) => [i.id, i.date, detail(e.why), rs(e.amount)])}\n\nTotal shortfall: ${rs(total)}`);
    } else if (type === "tds_excess_on_gst") {
      mk("excess_on_gst_note", `TDS computed on GST: ${rs(total)} deducted in excess`, `Dear ${c.name} team,\n\nOur invoices show GST separately, so TDS applies to the taxable value only (CBDT Circular 23/2017, continued under s.536(2)(j) of the Income-tax Act 2025). On the invoices below TDS was taken on the GST-inclusive amount. Please compute TDS on the taxable value going forward.\n\n${lines(es, (e, i) => [i.id, i.date, `taxable ${rs(i.taxable)}, GST ${rs(i.gst)}`, rs(e.amount)])}\n\nTotal excess: ${rs(total)}`);
    } else if (type === "regime_mismatch") {
      drafts.push({ id: `DR-${String(drafts.length + 1).padStart(3, "0")}`, customerId: cid, kind: "internal_tax_note", to: null, subject: `Transition: ${es.length} March 2026 invoice(s) from ${c.name} credited in Form 168`, body: `${BANNER}\n\nInternal note for the tax team. These invoices were credited before 1 Apr 2026 (1961 Act, AIS/26AS for AY 2026-27) but ${c.name} deducted TDS on payment in April under the 2025 Act, so the credit appears in Form 168 for TY 2026-27. Income and TDS credit fall in different years; decide the claim year.\n\n${lines(es, (e, i) => [i.id, i.date, detail(e.why), rs(e.amount)])}\n`, amount: total, exceptionTypes: [type] });
    }
  }

  /* deductor scorecard */
  const rows: string[][] = [["Customer", "Invoices", "Billed", "TDS deducted", "TDS by law", "Credit proven", "Exceptions", "Review"]];
  for (const c of obs.customers) {
    const mine = obs.invoices.filter((i) => i.customerId === c.id);
    const t = mine.map((i) => tds.get(i.id));
    const ded = t.reduce((s, x) => s + (x?.deducted ?? 0), 0);
    const law = t.reduce((s, x) => s + (x?.lawTds ?? 0), 0);
    const proven = t.reduce((s, x) => s + (x?.proven ?? 0), 0);
    const exc = res.exceptions.filter((e) => e.invoiceId && inv.get(e.invoiceId)?.customerId === c.id).length;
    const review = res.receipts.filter((r) => r.status === "needs_review" && r.customerId === c.id).length;
    rows.push([c.name.slice(0, 34), String(mine.length), rs(mine.reduce((s, i) => s + i.gross, 0)), rs(ded), rs(law), rs(proven), String(exc), String(review)]);
  }
  drafts.push({ id: `DR-${String(drafts.length + 1).padStart(3, "0")}`, customerId: null, kind: "deductor_scorecard", to: null, subject: `Deductor scorecard as of ${obs.asOf}`, body: `${BANNER}\n\n${table(rows)}\n`, amount: 0, exceptionTypes: [] });
  return drafts;
};
