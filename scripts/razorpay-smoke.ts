/**
 * Razorpay integration smoke check.
 *
 *   bun scripts/razorpay-smoke.ts          # offline: dummy fixtures + in-memory fetch, no network
 *   bun scripts/razorpay-smoke.ts --live   # test-mode API calls (needs RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET)
 *
 * Offline mode exercises webhook signature verification, payment.captured parsing, Payment Link
 * creation, Invoice creation, Settlement Recon fetch and normalisation against fixtures.
 *
 * --live creates one Payment Link for INV-2026-1099 (118000 paise = ₹1,180) and then reads this
 * month's Settlement Recon (count=5). Only masked summaries are printed: no secrets, no PAN and
 * no customer contact details. Request headers and raw payloads are never logged.
 */
import { createHmac } from "node:crypto";
import {
  RAZORPAY_BASE_URL,
  RazorpayError,
  createInvoice,
  createPaymentLink,
  fetchSettlementRecon,
  loadRazorpayConfig,
  normaliseReconPayments,
  parsePaymentCapturedWebhook,
  verifyWebhookSignature,
  type FetchLike,
  type RazorpayConfig,
} from "../packages/core/src/razorpay/index.ts";
import { maskPansInText } from "../packages/core/src/mask.ts";

const INVOICE_NO = "INV-2026-1099";
const AMOUNT_PAISE = 118_000; // ₹1,180
const WEBHOOK_SECRET = "whsec_offline_dummy";

const check = (label: string, ok: boolean): void => {
  if (!ok) {
    throw new Error(`offline check failed: ${label}`);
  }
  console.log(`  ok  ${label}`);
};

const signBody = (body: string, secret: string): string => createHmac("sha256", secret).update(body).digest("hex");

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Defence in depth for anything printed in --live mode. */
const safeText = (text: string, config: RazorpayConfig): string => {
  let out = text;
  if (config.keySecret.length > 0) {
    out = out.split(config.keySecret).join("[redacted]");
  }
  if (config.keyId.length >= 4) {
    out = out.split(config.keyId).join("[key redacted]");
  }
  return maskPansInText(out);
};

const formatError = (err: unknown, config: RazorpayConfig): string => {
  const raw =
    err instanceof RazorpayError
      ? `RazorpayError status=${err.status} code=${err.code ?? "none"}: ${err.message}`
      : err instanceof Error
        ? err.message
        : String(err);
  return safeText(raw, config);
};

/* --------------------------------- offline --------------------------------- */

const runOffline = async (): Promise<void> => {
  console.log("razorpay smoke: offline (dummy fixtures, no network)");
  const config: RazorpayConfig = { keyId: "rzp_test_dummy", keySecret: "secret_dummy" };
  const expectedAuth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`, "utf8").toString("base64")}`;

  type SeenRequest = { url: string; method: string; auth: string | null; body: Record<string, unknown> };
  const requests: SeenRequest[] = [];

  const fakeFetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const rawBody = typeof init?.body === "string" ? init.body : null;
    const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    requests.push({ url, method, auth: headers.get("authorization"), body });

    if (url === `${RAZORPAY_BASE_URL}/payment_links` && method === "POST") {
      return jsonResponse({
        id: "plink_OFFLINE123",
        short_url: "https://rzp.io/i/offline123",
        reference_id: INVOICE_NO,
        notes: { invoice_no: INVOICE_NO },
        amount: AMOUNT_PAISE,
        currency: "INR",
        status: "created",
      });
    }
    if (url === `${RAZORPAY_BASE_URL}/invoices` && method === "POST") {
      return jsonResponse({
        id: "inv_OFFLINE123",
        invoice_number: "INV-OFFLINE-0001",
        short_url: "https://rzp.io/i/invoffline123",
        notes: { invoice_no: INVOICE_NO },
        amount: AMOUNT_PAISE,
        status: "issued",
      });
    }
    if (url.startsWith(`${RAZORPAY_BASE_URL}/settlements/recon/combined?`) && method === "GET") {
      return jsonResponse({
        entity: "collection",
        count: 2,
        items: [
          {
            entity_id: "pay_OFFLINE1",
            type: "payment",
            payment_id: null,
            order_id: "order_OFFLINE1",
            settlement_id: "setl_OFFLINE1",
            amount: AMOUNT_PAISE,
            fee: 2124,
            tax: 324,
            method: "netbanking",
            currency: "INR",
          },
          {
            entity_id: "rfnd_OFFLINE2",
            type: "refund",
            payment_id: "pay_OFFLINE2",
            order_id: null,
            settlement_id: "setl_OFFLINE1",
            amount: 5000,
            fee: 0,
            tax: 0,
            credit: 0,
            debit: 5000,
          },
        ],
      });
    }
    return jsonResponse({ error: { code: "BAD_REQUEST_ERROR", description: "unexpected offline smoke request" } }, 400);
  };
  const opts = { fetch: fakeFetch };

  // 0. Env loading (explicit env object, never touches the real environment here).
  check("config loads from complete env", loadRazorpayConfig({ RAZORPAY_KEY_ID: config.keyId, RAZORPAY_KEY_SECRET: config.keySecret })?.keyId === config.keyId);
  check("config is null when keys are missing", loadRazorpayConfig({}) === null);

  // 1. Webhook signature verification + payment.captured parsing.
  const webhookBody = JSON.stringify({
    entity: "event",
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_OFFLINE1",
          amount: AMOUNT_PAISE,
          status: "captured",
          order_id: "order_OFFLINE1",
          email: "smoke@example.com",
          contact: "+919876543210",
          method: "netbanking",
          notes: { invoice_no: INVOICE_NO },
        },
      },
    },
  });
  const signature = signBody(webhookBody, WEBHOOK_SECRET);
  check("webhook signature verifies", verifyWebhookSignature(webhookBody, signature, WEBHOOK_SECRET));
  check("tampered webhook body is rejected", !verifyWebhookSignature(`${webhookBody} `, signature, WEBHOOK_SECRET));
  const parsedWebhook = parsePaymentCapturedWebhook(webhookBody, signature, WEBHOOK_SECRET);
  check(
    "payment.captured parses with integer paise and notes.invoice_no",
    parsedWebhook?.paymentId === "pay_OFFLINE1" &&
      parsedWebhook.amountPaise === AMOUNT_PAISE &&
      parsedWebhook.notes.invoice_no === INVOICE_NO,
  );

  // 2. Payment Link.
  const link = await createPaymentLink(
    {
      amountPaise: AMOUNT_PAISE,
      invoiceNo: INVOICE_NO,
      description: "NetGross offline smoke test (invoice INV-2026-1099)",
      customer: { name: "NetGross Test Customer", email: "smoke@example.com", contact: "+919876543210" },
    },
    config,
    opts,
  );
  const linkReq = requests.find((r) => r.url === `${RAZORPAY_BASE_URL}/payment_links`);
  const linkNotes = (linkReq?.body.notes ?? {}) as Record<string, unknown>;
  check("payment link: POST /payment_links with Basic auth", linkReq?.method === "POST" && linkReq.auth === expectedAuth);
  check(
    "payment link: body carries amount, notes.invoice_no and notifications disabled",
    linkReq?.body.amount === AMOUNT_PAISE &&
      linkNotes.invoice_no === INVOICE_NO &&
      linkReq?.body.notify !== undefined &&
      JSON.stringify(linkReq.body.notify) === JSON.stringify({ sms: false, email: false }) &&
      linkReq.body.reminder_enable === false,
  );
  check(
    "payment link: normalised response carries invoice_no",
    link.id === "plink_OFFLINE123" && link.notes.invoice_no === INVOICE_NO && link.amountPaise === AMOUNT_PAISE,
  );

  // 3. Invoice.
  const invoice = await createInvoice(
    {
      amountPaise: AMOUNT_PAISE,
      invoiceNo: INVOICE_NO,
      description: "NetGross offline smoke invoice INV-2026-1099",
      customer: { name: "NetGross Test Customer", email: "smoke@example.com", contact: "+919876543210" },
      lineItemName: "TDS reconciliation services",
    },
    config,
    opts,
  );
  const invoiceReq = requests.find((r) => r.url === `${RAZORPAY_BASE_URL}/invoices`);
  const invoiceNotes = (invoiceReq?.body.notes ?? {}) as Record<string, unknown>;
  const lineItems = (invoiceReq?.body.line_items ?? []) as { amount?: unknown; currency?: unknown; quantity?: unknown }[];
  check("invoice: POST /invoices with Basic auth", invoiceReq?.method === "POST" && invoiceReq.auth === expectedAuth);
  check(
    "invoice: body carries notes.invoice_no and one INR line item in paise",
    invoiceNotes.invoice_no === INVOICE_NO &&
      lineItems.length === 1 &&
      lineItems[0]?.amount === AMOUNT_PAISE &&
      lineItems[0]?.currency === "INR" &&
      lineItems[0]?.quantity === 1,
  );
  check(
    "invoice: normalised response carries invoice_no",
    invoice.id === "inv_OFFLINE123" && invoice.notes.invoice_no === INVOICE_NO && invoice.amountPaise === AMOUNT_PAISE,
  );

  // 4. Settlement Recon.
  const recon = await fetchSettlementRecon({ year: 2026, month: 12, count: 5, skip: 0 }, config, opts);
  const reconReq = requests.find((r) => r.url.startsWith(`${RAZORPAY_BASE_URL}/settlements/recon/combined?`));
  check(
    "recon: GET /settlements/recon/combined with query and Basic auth",
    reconReq?.method === "GET" &&
      reconReq.auth === expectedAuth &&
      reconReq.url === `${RAZORPAY_BASE_URL}/settlements/recon/combined?year=2026&month=12&count=5&skip=0`,
  );
  const payments = normaliseReconPayments(recon);
  check(
    "recon: normaliser keeps payment rows only and computes credit = amount - fee",
    payments.length === 1 &&
      payments[0]?.paymentId === "pay_OFFLINE1" &&
      payments[0].creditPaise === AMOUNT_PAISE - 2124,
  );
};

/* ----------------------------------- live ---------------------------------- */

const runLive = async (): Promise<number> => {
  const config = loadRazorpayConfig(Bun.env);
  if (!config) {
    console.error(
      "razorpay smoke --live: missing RAZORPAY_KEY_ID and/or RAZORPAY_KEY_SECRET. Set both environment variables (test-mode keys recommended) and re-run.",
    );
    return 1;
  }

  const testKey = config.keyId.startsWith("rzp_test_");
  console.log(`razorpay smoke: --live baseUrl=${RAZORPAY_BASE_URL} keyMode=${testKey ? "test" : "non-test"} keyPrefix=${config.keyId.slice(0, 8)}***`);
  if (!testKey) {
    console.warn("warning: RAZORPAY_KEY_ID does not start with rzp_test_; test-mode keys are recommended for smoke runs.");
  }

  let failed = false;

  // 5. Create a Payment Link for INV-2026-1099 (₹1,180).
  try {
    const link = await createPaymentLink(
      {
        amountPaise: AMOUNT_PAISE,
        invoiceNo: INVOICE_NO,
        description: "NetGross smoke test for invoice INV-2026-1099",
        customer: { name: "NetGross Test Customer", email: "smoke@example.com", contact: "+919876543210" },
      },
      config,
    );
    console.log(
      [
        "payment link:",
        `id=${safeText(link.id, config)}`,
        `status=${safeText(link.status, config)}`,
        `amountPaise=${link.amountPaise}`,
        `invoice_no=${safeText(link.notes.invoice_no ?? "(missing)", config)}`,
        `shortUrl=${link.shortUrl ? safeText(link.shortUrl, config) : "(none)"}`,
      ].join(" "),
    );
  } catch (err) {
    failed = true;
    console.error(`payment link failed: ${formatError(err, config)}`);
  }

  // 6. Settlement Recon for the current year/month, count=5.
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  try {
    const recon = await fetchSettlementRecon({ year, month, count: 5, skip: 0 }, config);
    const payments = normaliseReconPayments(recon);
    const rawCount = !Array.isArray(recon) && typeof recon.count === "number" ? recon.count : null;
    console.log(
      `settlement recon: period=${year}-${String(month).padStart(2, "0")} count=5 skip=0 rawCount=${rawCount ?? "n/a"} payments=${payments.length}`,
    );
    for (const p of payments.slice(0, 5)) {
      console.log(
        [
          "  payment:",
          `id=${safeText(p.paymentId, config)}`,
          `order=${p.orderId ? safeText(p.orderId, config) : "(none)"}`,
          `settlement=${p.settlementId ? safeText(p.settlementId, config) : "(none)"}`,
          `method=${p.method ?? "(unknown)"}`,
          `amountPaise=${p.amountPaise}`,
          `feePaise=${p.feePaise}`,
          `taxPaise=${p.taxPaise}`,
          `creditPaise=${p.creditPaise}`,
        ].join(" "),
      );
    }
    if (payments.length === 0) {
      console.log("  (no payment rows in this month's recon response; test-mode accounts may have none)");
    }
  } catch (err) {
    failed = true;
    console.error(`settlement recon failed: ${formatError(err, config)}`);
  }

  return failed ? 1 : 0;
};

/* ----------------------------------- main ---------------------------------- */

if (Bun.argv.includes("--live")) {
  try {
    process.exit(await runLive());
  } catch (err) {
    console.error(`razorpay smoke --live failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
} else {
  try {
    await runOffline();
    console.log("offline smoke OK");
  } catch (err) {
    console.error(`razorpay smoke failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
