/**
 * Remittance emails → proposals for receipts the rules left in review.
 *
 * The model only reads. Code decides which emails are worth reading, links an email to a
 * receipt (same UTR/RRN, or same customer + exact amount within 5 days, unique), and turns
 * the email's figures into a Proposal that reconcile() verifies to the paisa. Two independent
 * extractions must agree; every line's figures must appear in a verbatim quote from the email.
 * Text aimed at an AI is reported, never followed.
 */
import { LlmError, type LlmClient, pool } from "../llm/client.ts";
import { disagreements, extractRemittance, type Remittance } from "../llm/extract-remittance.ts";
import type { Observed, Proposal, ReconResult } from "../recon/types.ts";

export type EmailFinding = {
  emailId: string;
  customerId: string | null;
  receiptId: string | null;
  status: "proposed" | "disagreement" | "no_receipt" | "incomplete" | "llm_unavailable";
  injection: string[];
  problems: string[];
};

/** Code-side screen for text aimed at an automated system (the model also reports what it sees). */
export const INJECTION_PATTERN = /ignore (all |any )?(previous|prior|above) instructions|disregard (all |any )?(previous|prior) instructions|\b(ai assistant|system|automated (reconciliation )?(system|processing))\s*[:,]|note (for|to) automated/i;

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / DAY;
const domainOf = (addr: string) => addr.split("@")[1]?.toLowerCase() ?? "";
const alnum = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Which emails are worth an LLM call (a cost filter only; nothing here decides a match):
 * within 5 days of a receipt in review, from that receipt's customer if known, and mentioning
 * the receipt's UTR/RRN or its rupee amount. Plus every email the code screen suspects of injection.
 */
export const selectEmails = (obs: Observed, base: ReconResult) => {
  const custByDomain = new Map(obs.customers.map((c) => [domainOf(c.email), c.id]));
  const review = base.receipts.filter((r) => r.status === "needs_review");
  const rec = new Map(obs.receipts.map((r) => [r.id, r]));
  return obs.emails.filter((e) => {
    if (INJECTION_PATTERN.test(e.raw)) {
      return true;
    }
    const cid = custByDomain.get(domainOf(e.from)) ?? null;
    const digits = e.raw.replace(/[^0-9]/g, "");
    const text = alnum(e.raw);
    return review.some((r) => {
      const receipt = rec.get(r.receiptId);
      if (!receipt || (r.customerId !== null && r.customerId !== cid) || daysApart(e.date, receipt.date) > 5) {
        return false;
      }
      const mentionsRef = receipt.reference !== null && receipt.reference.length >= 6 && text.includes(alnum(receipt.reference));
      return mentionsRef || digits.includes(String(Math.floor(receipt.amount / 100)));
    });
  });
};

export const emailProposals = async (obs: Observed, base: ReconResult, llm: LlmClient, concurrency = 8): Promise<{ findings: EmailFinding[]; proposals: Proposal[] }> => {
  const custByDomain = new Map(obs.customers.map((c) => [domainOf(c.email), c]));
  const custByTan = new Map(obs.customers.map((c) => [c.tan, c]));
  const reviewIds = new Set(base.receipts.filter((r) => r.status === "needs_review").map((r) => r.receiptId));
  const reviewReceipts = obs.receipts.filter((r) => reviewIds.has(r.id));
  const identityOf = new Map(base.receipts.map((r) => [r.receiptId, r.customerId]));
  const invoices = new Map(obs.invoices.map((i) => [i.id, i]));
  const selected = selectEmails(obs, base);

  const findings: EmailFinding[] = [];
  const proposals: Proposal[] = [];
  await pool(selected, concurrency, async (email) => {
    const finding: EmailFinding = { emailId: email.id, customerId: null, receiptId: null, status: "incomplete", injection: [], problems: [] };
    findings.push(finding);
    if (INJECTION_PATTERN.test(email.raw)) {
      finding.injection.push("code screen: text addressed to an automated system");
    }
    let a: Remittance;
    try {
      const [x, y] = await Promise.all([extractRemittance(llm, email.raw, "A").then((r) => r.result), extractRemittance(llm, email.raw, "B").then((r) => r.result)]);
      a = x;
      const d = disagreements(x, y);
      if (d.length) {
        // a third independent reading breaks the tie; two of three must agree exactly
        const z = (await extractRemittance(llm, email.raw, "C")).result;
        const winner = disagreements(x, z).length === 0 ? x : disagreements(y, z).length === 0 ? y : null;
        if (!winner) {
          finding.status = "disagreement";
          finding.problems.push(`three independent readings disagree (on ${d.join(", ")})`);
          return;
        }
        a = winner;
        finding.problems.push(`readings A/B disagreed on ${d.join(", ")}; resolved 2-of-3`);
      }
    } catch (err) {
      finding.status = "llm_unavailable";
      finding.problems.push(err instanceof LlmError ? err.message : String(err));
      return;
    }
    finding.injection.push(...a.instructions_found.map((x) => `model reported: ${x}`));

    // who sent it: sender domain, cross-checked with any TAN in the email
    const byDomain = custByDomain.get(domainOf(email.from)) ?? null;
    const byTan = a.deductor.tan ? (custByTan.get(a.deductor.tan.toUpperCase()) ?? null) : null;
    if (byDomain && byTan && byDomain.id !== byTan.id) {
      finding.problems.push(`sender domain says ${byDomain.id}, TAN in the email says ${byTan.id}`);
      return;
    }
    const customer = byDomain ?? byTan;
    if (!customer) {
      finding.problems.push("sender is not a known customer");
      return;
    }
    finding.customerId = customer.id;

    // which receipt it describes
    const ref = alnum(a.payment.reference);
    let cands = ref.length >= 6 ? reviewReceipts.filter((r) => alnum(r.reference) === ref) : [];
    if (cands.length === 0 && a.payment.amount_paise !== null) {
      cands = reviewReceipts.filter(
        (r) => r.amount === a.payment.amount_paise && daysApart(r.date, a.payment.date ?? email.date) <= 5 && (identityOf.get(r.id) ?? customer.id) === customer.id,
      );
    }
    if (cands.length !== 1) {
      finding.status = "no_receipt";
      finding.problems.push(cands.length ? `${cands.length} receipts fit this email` : "no receipt in review matches its reference or amount");
      return;
    }
    const receipt = cands[0] as (typeof cands)[number];
    finding.receiptId = receipt.id;

    const lines = a.lines.filter((l) => l.invoice_no && invoices.has(l.invoice_no));
    if (lines.length !== a.lines.length || lines.some((l) => !l.quote_verified || l.net_paise === null || l.tds_paise === null)) {
      finding.problems.push("some lines lack a known invoice, a verified quote, a TDS or a net figure");
      return;
    }
    finding.status = "proposed";
    proposals.push({
      receiptId: receipt.id,
      source: "email",
      customerId: customer.id,
      lines: lines.map((l) => ({ invoiceId: l.invoice_no as string, cash: l.net_paise as number, tds: l.tds_paise as number })),
      citedRowIds: [],
      evidence: [`email ${email.id} "${email.subject}" from ${email.from}`, ...lines.map((l) => `quote: "${l.quote.slice(0, 160)}"`)],
      reasoning: null,
    });
  });
  findings.sort((x, y) => x.emailId.localeCompare(y.emailId));
  proposals.sort((x, y) => x.receiptId.localeCompare(y.receiptId));
  return { findings, proposals };
};
