/**
 * The data contract between the synthetic world, the reconciler and the evaluator.
 *
 * `World` is ONLY what a merchant could actually see: its own invoices and ledger, bank and
 * Razorpay receipts, the tax statements downloaded from the portal (old AIS/26AS for
 * Jan–Mar 2026, Form 168 from Apr 2026), certificates and emails its customers sent.
 *
 * `AnswerKey` is the ground truth the generator knows and the reconciler must never read.
 * They are written to separate files.
 */
import type { Paise } from "../money.ts";
import type { Act, Nature } from "../rules/table.ts";

/* ----------------------------- merchant side ----------------------------- */

export type Merchant = { name: string; pan: string; gstin: string };

export type Customer = {
  id: string;
  name: string;
  /** Names this customer shows up under in bank narrations, emails, statements. */
  aliases: string[];
  pan: string;
  tan: string;
  gstin: string;
  email: string;
};

export type Invoice = {
  id: string; // INV-2026-1001
  customerId: string;
  date: string; // YYYY-MM-DD, date the customer credits it
  nature: Nature;
  description: string;
  taxable: Paise;
  gst: Paise;
  gross: Paise;
  gstShownSeparately: boolean;
  /** Customer's PO number, printed on the invoice; a distractor in emails. */
  poNumber: string | null;
};

/** Year-to-date position per (customer, nature) on 1 Jan 2026 (Apr–Dec 2025 history). */
export type OpeningYtd = { customerId: string; nature: Nature; creditedBefore: Paise; deductedBaseBefore: Paise };

/** Form 128 lower-deduction certificate the merchant holds for one deductor. */
export type LowerCertificate = {
  id: string;
  deductorTan: string;
  rateBps: number;
  validFrom: string;
  validTo: string;
  limit: Paise;
  nature: Nature;
};

export type Rail = "razorpay" | "neft" | "rtgs" | "imps" | "upi" | "cheque";

export type RazorpayPayment = {
  paymentId: string; // pay_XXXXXXXXXXXXXX
  orderId: string | null;
  method: "netbanking" | "upi" | "card" | "emandate";
  fee: Paise; // includes tax
  tax: Paise;
  settlementId: string;
  notes: Record<string, string>;
};

/** One credit to the merchant's bank (or Razorpay balance). */
export type Receipt = {
  id: string; // RCPT-0001
  date: string;
  amount: Paise;
  rail: Rail;
  /** Bank statement narration exactly as the bank prints it (truncated, mangled). */
  narration: string;
  reference: string | null; // UTR / RRN / cheque no.
  razorpay: RazorpayPayment | null;
};

/* ----------------------------- tax statements ---------------------------- */

/** Old AIS/26AS Part A (AY 2026-27, 1961 Act) or Form 168 (TY 2026-27, 2025 Act). */
export type StatementKind = "26AS" | "F168";

/** F final · U unmatched (deposit not matched) · M mismatch · O overbooked. P = provisional (old 26AS only). */
export type BookingStatus = "F" | "U" | "M" | "O" | "P";

export type StatementRow = {
  id: string; // S-0001
  statement: StatementKind;
  deductorName: string;
  tan: string;
  /** "194J" in 26AS, "1027" in Form 168. */
  sectionOrCode: string;
  transactionDate: string;
  amountPaidCredited: Paise;
  taxDeducted: Paise;
  taxDeposited: Paise;
  bookingStatus: BookingStatus;
  dateOfBooking: string;
  /** "A" = lower deduction under certificate, etc. */
  remark: string | null;
  /** Form 140 / 26Q statement it came from; corrections carry a later version. */
  filing: { quarter: string; version: number; tokenNo: string };
};

/** Form 131 (2025 Act) or Form 16A (1961 Act), as issued by the deductor. Rendered to PDF. */
export type TdsCertificate = {
  id: string;
  form: "131" | "16A";
  certificateNo: string;
  deductor: { name: string; tan: string; pan: string; address: string };
  /** PAN of the deductee as printed. A wrong PAN here is the only visible clue for a wrong-PAN filing. */
  deducteePan: string;
  deducteeName: string;
  quarter: string; // "Q1 TY2026-27", "Q4 FY2025-26"
  periodFrom: string;
  periodTo: string;
  issuedOn: string;
  lines: { date: string; amountPaid: Paise; tds: Paise; sectionOrCode: string; challanSerial: string | null; bsrCode: string | null }[];
  totalTds: Paise;
  /** Path of the rendered PDF relative to the world directory. */
  pdf: string | null;
};

export type Email = {
  id: string;
  date: string;
  from: string;
  to: string;
  subject: string;
  /** Full raw text (headers + body), as an extractor would receive it. */
  raw: string;
};

export type World = {
  seed: number;
  asOf: string;
  merchant: Merchant;
  customers: Customer[];
  invoices: Invoice[];
  openingYtd: OpeningYtd[];
  lowerCertificates: LowerCertificate[];
  receipts: Receipt[];
  statements: StatementRow[];
  certificates: TdsCertificate[];
  emails: Email[];
};

/* ------------------------------ answer key ------------------------------ */

export type ExceptionType =
  | "tds_short_deducted"
  | "tds_excess_on_gst"
  | "tds_excess_other"
  | "deducted_not_deposited"
  | "credit_wrong_pan"
  | "certificate_missing"
  | "regime_mismatch"
  | "unexplained_receipt";

export type PlantedType =
  | "clean"
  | "clubbed"
  | "part_payment"
  | "tds_on_gst"
  | "short_deduction"
  | "not_deposited"
  | "wrong_pan"
  | "lower_certificate"
  | "threshold_crossing"
  | "transition_trap"
  | "correction_duplicate"
  | "advance"
  | "unidentifiable"
  | "adversarial_email"
  | "late_deposit";

/** How a receipt is explained. One line per invoice it (partly) settles. */
export type TruthAllocation = {
  receiptId: string;
  customerId: string | null; // null = unidentifiable
  lines: { invoiceId: string; cash: Paise; tds: Paise; rateBps: number; otherDeductions: Paise }[];
  /** Advance not yet matched to an invoice at the time of receipt. */
  advanceFor: string | null;
};

export type TruthDeduction = {
  invoiceId: string;
  act: Act;
  /** What the law required (expectedTds). */
  expectedTds: Paise;
  expectedRateBps: number;
  /** What the customer actually deducted, and on what base. */
  actualTds: Paise;
  actualRateBps: number;
  actualBase: "taxable" | "gross";
  /** Statement row(s) carrying this deduction in the merchant's statement; [] if none. */
  statementRowIds: string[];
  /** Duplicate rows from a correction statement that must NOT be counted twice. */
  duplicateRowIds: string[];
  certificateId: string | null;
  /** Filed under a different PAN, so invisible to the merchant. */
  filedUnderPan: string | null;
};

export type TruthException = {
  type: ExceptionType;
  invoiceId: string | null;
  receiptId: string | null;
  amount: Paise;
  /** Other types a correct reconciler may report instead, when the merchant's data can't tell them apart. */
  acceptable: ExceptionType[];
  why: string;
};

export type Planted = { type: PlantedType; invoiceIds: string[]; receiptIds: string[]; rowIds: string[]; emailIds: string[]; note: string };

export type InvoiceOutcome = {
  invoiceId: string;
  /** Σ cash received against it. */
  cashReceived: Paise;
  /** TDS credit genuinely available to the merchant (in its statements, counted once). */
  tdsCreditProven: Paise;
  /** gross − cash − proven TDS − other deductions agreed (credit notes / discounts). */
  open: Paise;
  otherDeductions: Paise;
  status: "settled" | "settled_with_exception" | "open" | "partly_open";
};

export type AnswerKey = {
  seed: number;
  allocations: TruthAllocation[];
  deductions: TruthDeduction[];
  exceptions: TruthException[];
  outcomes: InvoiceOutcome[];
  planted: Planted[];
  /** Emails that contain instructions aimed at an AI. */
  adversarialEmailIds: string[];
};
