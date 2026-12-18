/** What the reconciler produces. Everything here is derived from `Observed`; nothing from the answer key. */
import type { Paise } from "../money.ts";
import type { Act } from "../rules/table.ts";
import type { ExceptionType, StatementKind, World } from "../world/types.ts";
import type { ParsedCertificate } from "./certificate-pdf.ts";
import type { DeductorModel } from "./tds-candidates.ts";

/** The merchant's inputs, with certificates as parsed from PDFs (never the generator's structured copy). */
export type ObservedEmail = { id: string; from: string; date: string; subject: string; raw: string };

/** The merchant's inputs: certificates parsed from PDFs, emails read from raw .eml files. */
export type Observed = Omit<World, "certificates" | "emails"> & { certificates: ParsedCertificate[]; emails: ObservedEmail[] };

export type Actor = "rule" | "solver" | "llm" | "verifier" | "human";

export type Decision = {
  id: string;
  actor: Actor;
  kind: string;
  subject: string;
  summary: string;
  evidence: string[];
  inputsHash: string;
};

export type MatchLine = { invoiceId: string; cash: Paise; tds: Paise; rateBps: number; model: DeductorModel };

export type ReceiptTier = "razorpay_notes" | "narration_refs" | "solver_unique" | "remaining_balance" | "email" | "agent";

/**
 * A suggestion from the AI layer for a receipt the rules could not settle. It is only a
 * suggestion: reconcile() re-verifies it in code and records why it was accepted or rejected.
 */
export type Proposal = {
  receiptId: string;
  source: "email" | "agent";
  customerId: string;
  lines: { invoiceId: string; cash: Paise; tds: Paise }[];
  /** Statement rows the proposer relies on (required for agent proposals). */
  citedRowIds: string[];
  evidence: string[];
  reasoning: string | null;
};

export type ProposalVerdict = { receiptId: string; source: Proposal["source"]; accepted: boolean; reasons: string[] };

export type ReceiptMatch = {
  receiptId: string;
  status: "matched" | "unidentified" | "needs_review";
  customerId: string | null;
  lines: MatchLine[];
  tier: ReceiptTier | null;
  /** Evidence-based confidence in basis points (0..10000) for a matched receipt; 0 otherwise. */
  confidenceBps: number;
  /** Why it was left for review (ambiguous, infeasible, part payment suspected, ...). */
  reason: string | null;
};

export type InvoiceTds = {
  invoiceId: string;
  act: Act;
  lawTds: Paise;
  /** What the customer deducted, as proven by a receipt or a statement row; null = unknown yet. */
  deducted: Paise | null;
  deductedFrom: "receipt" | "statement" | null;
  rowIds: string[];
  duplicateRowIds: string[];
  statement: StatementKind | null;
  proven: Paise;
};

export type InvoiceStatus = {
  invoiceId: string;
  cash: Paise;
  tdsProven: Paise;
  open: Paise;
  status: "settled" | "settled_with_exception" | "open" | "partly_open";
};

export type ReconExceptionType = ExceptionType | "ambiguous_allocation" | "llm_unavailable" | "needs_human" | "document_disagreement" | "prompt_injection";

export type ReconException = {
  type: ReconExceptionType;
  invoiceId: string | null;
  receiptId: string | null;
  amount: Paise;
  owner: "customer" | "accounts_receivable" | "tax";
  why: string;
  decisionId: string;
};

export type JournalEntry = {
  id: string;
  date: string;
  voucher: "Receipt" | "Journal";
  narration: string;
  lines: { ledger: string; dr: Paise; cr: Paise }[];
};

export type ReconResult = {
  receipts: ReceiptMatch[];
  tds: InvoiceTds[];
  invoices: InvoiceStatus[];
  exceptions: ReconException[];
  journal: JournalEntry[];
  decisions: Decision[];
  /** Statement rows recognised as duplicates from a correction filing (not counted). */
  duplicateRows: string[];
  /** Statement rows not tied to any invoice. */
  unlinkedRows: string[];
  /** What happened to each AI proposal. */
  verdicts: ProposalVerdict[];
};
