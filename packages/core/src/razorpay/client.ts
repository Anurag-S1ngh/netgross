/**
 * Minimal Razorpay API helpers: Standard Payment Links, Invoices and Settlement Recon.
 *
 * Request/response fields checked against Razorpay docs (2026-12-18):
 *   - Payment Links:    POST https://api.razorpay.com/v1/payment_links
 *   - Invoices:         POST https://api.razorpay.com/v1/invoices
 *   - Settlement Recon: GET  https://api.razorpay.com/v1/settlements/recon/combined
 *                            ?year=YYYY&month=M[&day=D]&count=N&skip=M
 *     The docs' success example is `{ entity: "collection", count, items: [...] }`; in that
 *     example a `type: "payment"` row carries its payment id in `entity_id` (pay_...) while
 *     `payment_id` is null. Responses have NOT been live-verified here, so the parser below is
 *     deliberately tolerant (collection object or bare array, numeric strings, either id field).
 *
 * Auth is HTTP Basic base64(keyId:keySecret). Errors never contain the Authorization header,
 * key id or key secret. All amounts are integer paise (never floats).
 */
import type { Paise } from "../money.ts";
import { isRecord, nonEmptyString, normaliseNotes, parseNonNegativePaise } from "./util.ts";

export const RAZORPAY_BASE_URL = "https://api.razorpay.com/v1";

/** Default page size for Settlement Recon when `count` is omitted (Razorpay allows 1..1000). */
const DEFAULT_RECON_COUNT = 100;

export type RazorpayConfig = {
  keyId: string;
  keySecret: string;
  /** Defaults to https://api.razorpay.com/v1. Trailing slashes are ignored. */
  baseUrl?: string;
};

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type RazorpayRequestOptions = {
  /** Inject a fetch implementation (tests); defaults to global fetch. */
  fetch?: FetchLike;
  signal?: AbortSignal;
};

/**
 * Any Razorpay failure. `status` is the HTTP status, or 0 for validation, configuration and
 * network failures that never received an HTTP response. `code` is Razorpay's error code when
 * present (or a local code such as VALIDATION_ERROR / BAD_RESPONSE).
 */
export class RazorpayError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "RazorpayError";
    this.status = status;
    this.code = code;
  }
}

/* ------------------------------- internals ------------------------------- */

const invalidInput = (message: string): RazorpayError => new RazorpayError(message, 0, "VALIDATION_ERROR");

const requirePositivePaise = (amountPaise: unknown): Paise => {
  if (typeof amountPaise !== "number" || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw invalidInput("amountPaise must be a positive safe integer in paise");
  }
  return amountPaise;
};

const requireInvoiceNo = (invoiceNo: unknown): string => {
  const trimmed = nonEmptyString(invoiceNo);
  if (!trimmed) {
    throw invalidInput("invoiceNo must be a non-empty string");
  }
  return trimmed;
};

const requireIntInRange = (value: unknown, label: string, min: number, max: number): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `an integer >= ${min}` : `an integer between ${min} and ${max}`;
    throw invalidInput(`${label} must be ${range}`);
  }
  return value;
};

const basicAuth = (config: RazorpayConfig): string =>
  Buffer.from(`${config.keyId}:${config.keySecret}`, "utf8").toString("base64");

const assertConfig = (config: RazorpayConfig): void => {
  const ok =
    isRecord(config) &&
    typeof config.keyId === "string" &&
    config.keyId.trim().length > 0 &&
    typeof config.keySecret === "string" &&
    config.keySecret.trim().length > 0;
  if (!ok) {
    throw new RazorpayError("Razorpay keyId and keySecret must be non-empty", 0, "CONFIG_ERROR");
  }
};

/** Replace credentials if an upstream message ever echoes them. */
const redact = (message: string, config: RazorpayConfig): string => {
  let out = message;
  if (typeof config.keySecret === "string" && config.keySecret.length > 0) {
    out = out.split(config.keySecret).join("[redacted]");
  }
  if (typeof config.keyId === "string" && config.keyId.length >= 4) {
    out = out.split(config.keyId).join("[redacted]");
  }
  return out;
};

const normaliseBaseUrl = (config: RazorpayConfig): string => {
  const raw = typeof config.baseUrl === "string" ? config.baseUrl.trim() : "";
  return (raw || RAZORPAY_BASE_URL).replace(/\/+$/, "");
};

type HttpResult = { data: unknown; status: number };

const requestJson = async (
  method: "GET" | "POST",
  path: string,
  body: object | undefined,
  config: RazorpayConfig,
  opts: RazorpayRequestOptions,
): Promise<HttpResult> => {
  assertConfig(config);
  const fetchImpl: FetchLike = opts.fetch ?? fetch;
  const url = `${normaliseBaseUrl(config)}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Basic ${basicAuth(config)}`,
    Accept: "application/json",
  };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  if (opts.signal) {
    init.signal = opts.signal;
  }

  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    const reason = err instanceof Error && err.message.length > 0 ? err.message : "network error";
    throw new RazorpayError(redact(`Razorpay request failed: ${reason}`, config), 0, "NETWORK_ERROR");
  }

  let text = "";
  try {
    text = await res.text();
  } catch {
    text = "";
  }
  let data: unknown = null;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    let code: string | null = null;
    let description: string | null = null;
    if (isRecord(data) && isRecord(data.error)) {
      code = nonEmptyString(data.error.code);
      description = nonEmptyString(data.error.description);
    }
    const detail = description ?? code ?? (nonEmptyString(res.statusText) || "request failed");
    const raw = `Razorpay API error (HTTP ${res.status}${code ? ` ${code}` : ""}): ${detail}`;
    throw new RazorpayError(redact(raw.slice(0, 400), config), res.status, code);
  }
  if (data === null) {
    throw new RazorpayError(`Razorpay returned an empty or non-JSON response (HTTP ${res.status})`, res.status, "BAD_RESPONSE");
  }
  return { data, status: res.status };
};

/** Base customer object shared by Payment Links and Invoices. */
const customerBody = (customer: unknown): { name: string; email?: string; contact?: string } => {
  if (!isRecord(customer)) {
    throw invalidInput("customer is required");
  }
  const name = nonEmptyString(customer.name);
  if (!name) {
    throw invalidInput("customer.name must be a non-empty string");
  }
  const email = nonEmptyString(customer.email);
  const contact = nonEmptyString(customer.contact);
  return { name, ...(email ? { email } : {}), ...(contact ? { contact } : {}) };
};

/* ------------------------------ payment links ----------------------------- */

export type PaymentLinkCustomer = {
  name: string;
  email?: string;
  contact?: string;
};

export type CreatePaymentLinkInput = {
  /** Positive safe integer paise. */
  amountPaise: Paise;
  /** Merchant invoice number; sent as reference_id and notes.invoice_no. */
  invoiceNo: string;
  /** Defaults to "Payment for invoice <invoiceNo>". */
  description?: string;
  customer: PaymentLinkCustomer;
  /** Optional redirect URL. When set without callbackMethod, callbackMethod defaults to "get". */
  callbackUrl?: string;
  callbackMethod?: string;
};

export type NormalisedPaymentLink = {
  id: string;
  shortUrl: string | null;
  referenceId: string;
  notes: Record<string, string>;
  amountPaise: Paise;
  currency: string;
  status: string;
};

export const createPaymentLink = async (
  input: CreatePaymentLinkInput,
  config: RazorpayConfig,
  opts: RazorpayRequestOptions = {},
): Promise<NormalisedPaymentLink> => {
  const amountPaise = requirePositivePaise(input?.amountPaise);
  const invoiceNo = requireInvoiceNo(input?.invoiceNo);
  const customer = customerBody(input?.customer);
  const description = nonEmptyString(input?.description) ?? `Payment for invoice ${invoiceNo}`;
  const callbackUrl = nonEmptyString(input?.callbackUrl);
  const callbackMethod = callbackUrl ? (nonEmptyString(input?.callbackMethod) ?? "get") : null;

  const body = {
    amount: amountPaise,
    currency: "INR",
    accept_partial: false,
    description,
    reference_id: invoiceNo,
    customer,
    notes: { invoice_no: invoiceNo },
    notify: { sms: false, email: false },
    reminder_enable: false,
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
    ...(callbackUrl && callbackMethod ? { callback_method: callbackMethod } : {}),
  };

  const { data, status } = await requestJson("POST", "/payment_links", body, config, opts);
  if (!isRecord(data)) {
    throw new RazorpayError("Malformed Razorpay payment link response", status, "BAD_RESPONSE");
  }
  const id = nonEmptyString(data.id);
  if (!id) {
    throw new RazorpayError("Razorpay payment link response is missing id", status, "BAD_RESPONSE");
  }
  const notes = normaliseNotes(data.notes);
  if (!("invoice_no" in notes)) {
    notes.invoice_no = invoiceNo;
  }
  return {
    id,
    shortUrl: nonEmptyString(data.short_url),
    referenceId: nonEmptyString(data.reference_id) ?? invoiceNo,
    notes,
    amountPaise: parseNonNegativePaise(data.amount) ?? amountPaise,
    currency: nonEmptyString(data.currency) ?? "INR",
    status: nonEmptyString(data.status) ?? "created",
  };
};

/* --------------------------------- invoices -------------------------------- */

export type BillingAddress = {
  line1: string;
  line2?: string;
  city: string;
  zipcode: string;
  state: string;
  /** Defaults to "IN" when omitted. */
  country?: string;
};

export type InvoiceCustomer = {
  name: string;
  email?: string;
  contact?: string;
  billingAddress?: BillingAddress;
};

export type CreateInvoiceInput = {
  /** Positive safe integer paise; becomes the single line item's amount. */
  amountPaise: Paise;
  /** Merchant invoice number; sent as notes.invoice_no. */
  invoiceNo: string;
  /** Invoice and default line-item name; defaults to "Invoice <invoiceNo>". */
  description?: string;
  customer: InvoiceCustomer;
  /** Defaults to `description`. */
  lineItemName?: string;
  /** Omitted from the line item when not provided. */
  lineItemDescription?: string;
};

export type NormalisedInvoice = {
  id: string;
  invoiceNumber: string | null;
  shortUrl: string | null;
  notes: Record<string, string>;
  amountPaise: Paise;
  status: string;
};

const billingAddressBody = (address: unknown): Record<string, string> => {
  if (!isRecord(address)) {
    throw invalidInput("customer.billingAddress must be an object");
  }
  const line1 = nonEmptyString(address.line1);
  const city = nonEmptyString(address.city);
  const zipcode = nonEmptyString(address.zipcode);
  const state = nonEmptyString(address.state);
  if (!line1 || !city || !zipcode || !state) {
    throw invalidInput("customer.billingAddress requires line1, city, zipcode and state");
  }
  const line2 = nonEmptyString(address.line2);
  const country = nonEmptyString(address.country) ?? "IN";
  return { line1, ...(line2 ? { line2 } : {}), city, zipcode, state, country };
};

export const createInvoice = async (
  input: CreateInvoiceInput,
  config: RazorpayConfig,
  opts: RazorpayRequestOptions = {},
): Promise<NormalisedInvoice> => {
  const amountPaise = requirePositivePaise(input?.amountPaise);
  const invoiceNo = requireInvoiceNo(input?.invoiceNo);
  const rawCustomer: unknown = input?.customer;
  const customer = customerBody(rawCustomer);
  const rawBilling = isRecord(rawCustomer) ? rawCustomer.billingAddress : undefined;
  const billing = rawBilling === undefined || rawBilling === null ? null : billingAddressBody(rawBilling);
  const description = nonEmptyString(input?.description) ?? `Invoice ${invoiceNo}`;
  const lineItemName = nonEmptyString(input?.lineItemName) ?? description;
  const lineItemDescription = nonEmptyString(input?.lineItemDescription);

  const body = {
    type: "invoice",
    description,
    customer: { ...customer, ...(billing ? { billing_address: billing } : {}) },
    line_items: [
      {
        name: lineItemName,
        ...(lineItemDescription ? { description: lineItemDescription } : {}),
        amount: amountPaise,
        currency: "INR",
        quantity: 1,
      },
    ],
    notes: { invoice_no: invoiceNo },
    currency: "INR",
  };

  const { data, status } = await requestJson("POST", "/invoices", body, config, opts);
  if (!isRecord(data)) {
    throw new RazorpayError("Malformed Razorpay invoice response", status, "BAD_RESPONSE");
  }
  const id = nonEmptyString(data.id);
  if (!id) {
    throw new RazorpayError("Razorpay invoice response is missing id", status, "BAD_RESPONSE");
  }
  const notes = normaliseNotes(data.notes);
  if (!("invoice_no" in notes)) {
    notes.invoice_no = invoiceNo;
  }
  return {
    id,
    invoiceNumber: nonEmptyString(data.invoice_number),
    shortUrl: nonEmptyString(data.short_url),
    notes,
    amountPaise: parseNonNegativePaise(data.amount) ?? amountPaise,
    status: nonEmptyString(data.status) ?? "issued",
  };
};

/* ------------------------------ settlement recon ---------------------------- */

export type SettlementReconQuery = {
  /** Four-digit year, e.g. 2026. */
  year: number;
  /** 1..12. Sent as an integer (e.g. month=3). */
  month: number;
  /** Optional 1..31; omit for the whole month. */
  day?: number;
  /** Page size 1..1000; defaults to 100. */
  count?: number;
  /** Rows to skip >= 0; defaults to 0. */
  skip?: number;
};

export type SettlementReconRecord = {
  entity_id?: string | null;
  type?: string | null;
  payment_id?: string | null;
  order_id?: string | null;
  settlement_id?: string | null;
  amount?: number | string | null;
  fee?: number | string | null;
  tax?: number | string | null;
  credit?: number | string | null;
  debit?: number | string | null;
  method?: string | null;
  currency?: string | null;
  [key: string]: unknown;
};

export type SettlementReconResponse = {
  entity?: string;
  count?: number;
  items?: SettlementReconRecord[];
  [key: string]: unknown;
};

/** Raw JSON returned by Razorpay: normally the collection object, tolerated as a bare array. */
export type RawSettlementRecon = SettlementReconResponse | SettlementReconRecord[];

/**
 * GET /settlements/recon/combined?year=YYYY&month=M&count=N&skip=M[&day=D]
 *
 * Returns the raw JSON typed as RawSettlementRecon (the docs describe a collection object with
 * `items`). Pass it to `normaliseReconPayments` to extract payment-level rows.
 */
export const fetchSettlementRecon = async (
  query: SettlementReconQuery,
  config: RazorpayConfig,
  opts: RazorpayRequestOptions = {},
): Promise<RawSettlementRecon> => {
  const q: Record<string, unknown> = isRecord(query) ? query : {};
  const year = requireIntInRange(q.year, "year", 1000, 9999);
  const month = requireIntInRange(q.month, "month", 1, 12);
  const day = q.day === undefined || q.day === null ? null : requireIntInRange(q.day, "day", 1, 31);
  const count =
    q.count === undefined || q.count === null ? DEFAULT_RECON_COUNT : requireIntInRange(q.count, "count", 1, 1000);
  const skip = q.skip === undefined || q.skip === null ? 0 : requireIntInRange(q.skip, "skip", 0, Number.MAX_SAFE_INTEGER);

  const params = new URLSearchParams();
  params.set("year", String(year));
  params.set("month", String(month));
  if (day !== null) {
    params.set("day", String(day));
  }
  params.set("count", String(count));
  params.set("skip", String(skip));

  const { data, status } = await requestJson("GET", `/settlements/recon/combined?${params.toString()}`, undefined, config, opts);
  if (!isRecord(data) && !Array.isArray(data)) {
    throw new RazorpayError("Malformed Razorpay settlement recon response", status, "BAD_RESPONSE");
  }
  return data as RawSettlementRecon;
};

export type ReconPayment = {
  paymentId: string;
  orderId: string | null;
  settlementId: string | null;
  amountPaise: Paise;
  feePaise: Paise;
  taxPaise: Paise;
  creditPaise: Paise;
  method: string | null;
  currency: string | null;
};

/**
 * Tolerant normaliser for Settlement Recon JSON (shape not live-verified in this repo).
 *
 * - Accepts `{ items: [...] }` or a bare array; anything else yields [].
 * - Keeps payment rows only: skips rows whose `type` is not "payment" (refund, transfer,
 *   adjustment, ...). Rows without `type` count as payments when they carry a `payment_id` or a
 *   `pay_...` entity_id.
 * - Uses `payment_id`, or `entity_id` (pay_...) when `payment_id` is null/absent — Razorpay's
 *   docs sample shows `payment_id: null` on `type: "payment"` rows.
 * - Integer paise numbers or numeric strings; rows without a valid non-negative integer amount
 *   are skipped. Missing fee/tax default to 0.
 * - `credit` is taken from the row when present; otherwise `credit = amount - fee` (Razorpay's
 *   `fee` already includes `tax`, so tax is never subtracted a second time).
 */
export const normaliseReconPayments = (response: unknown): ReconPayment[] => {
  let items: unknown[];
  if (Array.isArray(response)) {
    items = response;
  } else if (isRecord(response) && Array.isArray(response.items)) {
    items = response.items;
  } else {
    return [];
  }

  const out: ReconPayment[] = [];
  for (const raw of items) {
    if (!isRecord(raw)) {
      continue;
    }
    const type = nonEmptyString(raw.type);
    if (type !== null && type !== "payment") {
      continue;
    }
    const entityId = nonEmptyString(raw.entity_id);
    const paymentId = nonEmptyString(raw.payment_id) ?? (entityId !== null && entityId.startsWith("pay_") ? entityId : null);
    if (!paymentId) {
      continue;
    }
    const amountPaise = parseNonNegativePaise(raw.amount);
    if (amountPaise === null) {
      continue;
    }
    const feePaise = parseNonNegativePaise(raw.fee) ?? 0;
    const taxPaise = parseNonNegativePaise(raw.tax) ?? 0;
    const creditPaise = parseNonNegativePaise(raw.credit) ?? amountPaise - feePaise;
    out.push({
      paymentId,
      orderId: nonEmptyString(raw.order_id),
      settlementId: nonEmptyString(raw.settlement_id),
      amountPaise,
      feePaise,
      taxPaise,
      creditPaise,
      method: nonEmptyString(raw.method),
      currency: nonEmptyString(raw.currency),
    });
  }
  return out;
};

/* --------------------------------- config ---------------------------------- */

/**
 * Read RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET from `env` (default Bun.env).
 * Returns null when either is missing/blank. Never prints or logs the values.
 */
export const loadRazorpayConfig = (env: Record<string, string | undefined> = Bun.env): RazorpayConfig | null => {
  const source: Record<string, string | undefined> = env ?? {};
  const keyId = typeof source.RAZORPAY_KEY_ID === "string" ? source.RAZORPAY_KEY_ID.trim() : "";
  const keySecret = typeof source.RAZORPAY_KEY_SECRET === "string" ? source.RAZORPAY_KEY_SECRET.trim() : "";
  if (keyId.length === 0 || keySecret.length === 0) {
    return null;
  }
  return { keyId, keySecret };
};
