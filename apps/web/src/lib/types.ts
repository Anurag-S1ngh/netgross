/** View-model types for the review desk and the MCP server. Built by scripts/build-demo.ts (already masked). */

export type Owner = "customer" | "tax" | "accounts_receivable";

export type DemoException = {
  id: string;
  type: string;
  typeLabel: string;
  owner: Owner;
  ownerLabel: string;
  invoiceId: string | null;
  receiptId: string | null;
  amount: number;
  why: string;
  decisionId: string;
  recoverable: boolean;
};

export type DemoDraft = {
  id: string;
  kind: string;
  kindLabel: string;
  customerId: string | null;
  customerName: string | null;
  to: string | null;
  subject: string;
  body: string;
  amount: number;
  exceptionTypes: string[];
  relatedInvoiceIds: string[];
};

export type AuditEntry = {
  id: string;
  actor: string;
  kind: string;
  summary: string;
  evidence: string[];
  inputsHash: string;
};

export type MatchedReceipt = {
  receiptId: string;
  date: string;
  amount: number;
  rail: string;
  cash: number;
  tds: number;
};

export type DemoInvoice = {
  id: string;
  customerId: string;
  customerName: string;
  date: string;
  nature: string;
  description: string;
  taxable: number;
  gst: number;
  gross: number;
  gstShownSeparately: boolean;
  poNumber: string | null;
  status: "settled" | "settled_with_exception" | "open" | "partly_open";
  cash: number;
  tdsProven: number;
  open: number;
  act: string;
  lawTds: number;
  deducted: number | null;
  deductedFrom: "receipt" | "statement" | null;
  statement: string | null;
  rowIds: string[];
  duplicateRowIds: string[];
  exceptionIds: string[];
  draftIds: string[];
  receipts: MatchedReceipt[];
  audit: AuditEntry[];
};

export type DemoDeductor = {
  id: string;
  name: string;
  tanMasked: string;
  invoices: number;
  billed: number;
  tdsDeducted: number;
  tdsByLaw: number;
  tdsProven: number;
  recoverable: number;
  exceptions: number;
  reviewItems: number;
};

export type DemoQuarter = {
  label: string;
  act: string;
  statement: string;
  from: string;
  to: string;
  booksTds: number;
  booksInvoices: number;
  statementTds: number;
  statementDeposited: number;
  statementRows: number;
  variance: number;
  regimeMismatchCount: number;
  regimeMismatchAmount: number;
};

export type DemoData = {
  generatedFrom: string;
  asOf: string;
  merchant: { name: string; panMasked: string; gstinMasked: string };
  summary: {
    totalInvoiced: number;
    cashReceived: number;
    tdsProven: number;
    openGap: number;
    explained: number;
    recoverable: number;
    invoiceCount: number;
    settledCount: number;
    openInvoiceCount: number;
    recoverableByType: { type: string; label: string; count: number; amount: number }[];
    exceptionCount: number;
    draftCount: number;
    certificateRequestCount: number;
    injectedEmailsIgnored: number;
  };
  invoices: DemoInvoice[];
  exceptions: DemoException[];
  drafts: DemoDraft[];
  deductors: DemoDeductor[];
  quarters: DemoQuarter[];
  audit: AuditEntry[];
};
