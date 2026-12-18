import { describe, expect, test } from "bun:test";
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
  type RazorpayRequestOptions,
  type SettlementReconQuery,
} from "../src/razorpay/index.ts";

/* --------------------------------- helpers -------------------------------- */

const WEBHOOK_SECRET = "whsec_dummy_webhook_secret";
const TEST_CONFIG: RazorpayConfig = { keyId: "rzp_test_dummy", keySecret: "secret_dummy" };
const TEST_AUTH = `Basic ${Buffer.from("rzp_test_dummy:secret_dummy").toString("base64")}`;

const sign = (body: string | Uint8Array, secret: string = WEBHOOK_SECRET): string =>
  createHmac("sha256", secret).update(body).digest("hex");

const flipHex = (sig: string): string => `${sig[0] === "0" ? "1" : "0"}${sig.slice(1)}`;

type CapturedRequest = {
  url: string;
  method: string;
  headers: Headers;
  rawBody: string | undefined;
  body: unknown;
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const mockFetch = (
  handler: (req: CapturedRequest) => Response | Promise<Response>,
): { opts: RazorpayRequestOptions; calls: CapturedRequest[] } => {
  const calls: CapturedRequest[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    const req: CapturedRequest = {
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      rawBody,
      body: rawBody === undefined ? undefined : (JSON.parse(rawBody) as unknown),
    };
    calls.push(req);
    return handler(req);
  };
  return { opts: { fetch: fetchImpl }, calls };
};

const bodyOf = (req: CapturedRequest | undefined): Record<string, unknown> =>
  (req?.body ?? {}) as Record<string, unknown>;

const paymentCapturedPayload = (overrides: Record<string, unknown> = {}, event = "payment.captured") => ({
  entity: "event",
  account_id: "acc_dummy",
  event,
  contains: ["payment"],
  payload: {
    payment: {
      entity: {
        id: "pay_TESTPAY123",
        entity: "payment",
        amount: 500000,
        currency: "INR",
        status: "captured",
        order_id: "order_TESTORDER1",
        method: "upi",
        email: "customer@example.com",
        contact: "+919876543210",
        notes: { invoice_no: "INV-2026-1099", customer_ref: "CUST-7" },
        card: { last4: "1111", network: "Visa" },
        pan: "ZZZZZ9999Z",
        ...overrides,
      },
    },
  },
  created_at: 1790000000,
});

/* ----------------------------- webhook signature --------------------------- */

describe("verifyWebhookSignature", () => {
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_TESTPAY123" } } } });

  test("accepts a correct HMAC-SHA256 hex signature for string and Uint8Array bodies", () => {
    const signature = sign(body);
    expect(verifyWebhookSignature(body, signature, WEBHOOK_SECRET)).toBe(true);
    expect(verifyWebhookSignature(new TextEncoder().encode(body), signature, WEBHOOK_SECRET)).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(body, "utf8"), signature, WEBHOOK_SECRET)).toBe(true);
    // Hex is hex; uppercase is accepted as the same bytes.
    expect(verifyWebhookSignature(body, signature.toUpperCase(), WEBHOOK_SECRET)).toBe(true);
  });

  test("rejects tampered bodies, tampered signatures and wrong secrets", () => {
    const signature = sign(body);
    expect(verifyWebhookSignature(`${body} `, signature, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body.replace("pay_TESTPAY123", "pay_TAMPERED1"), signature, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, flipHex(signature), WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, sign(body, "other_secret"), WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, signature, "other_secret")).toBe(false);
  });

  test("Uint8Array bodies are verified byte-for-byte", () => {
    const bytes = new TextEncoder().encode(body);
    const signature = sign(body);
    const tampered = new Uint8Array(bytes);
    const last = tampered.length - 1;
    tampered[last] = ((tampered[last] ?? 0) + 1) & 0xff;
    expect(verifyWebhookSignature(tampered, signature, WEBHOOK_SECRET)).toBe(false);
  });

  test("missing, malformed, wrong-length or empty inputs return false and never throw", () => {
    const signature = sign(body);
    expect(verifyWebhookSignature(body, null, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, undefined, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "", WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "not-hex", WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, "z".repeat(64), WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, signature.slice(0, 62), WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, `${signature}00`, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, signature, "")).toBe(false);
    expect(verifyWebhookSignature(body, signature, "   ")).toBe(false);
    expect(verifyWebhookSignature("", "", "")).toBe(false);
    // Runtime junk from JS callers must not throw either.
    expect(verifyWebhookSignature(null as unknown as string, signature, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, 123 as unknown as string, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, signature, null as unknown as string)).toBe(false);
  });
});

describe("parsePaymentCapturedWebhook", () => {
  test("returns a typed payment for a signed payment.captured event, without card/PAN/secret leakage", () => {
    const raw = JSON.stringify(paymentCapturedPayload());
    const parsed = parsePaymentCapturedWebhook(raw, sign(raw), WEBHOOK_SECRET);
    expect(parsed).toEqual({
      event: "payment.captured",
      paymentId: "pay_TESTPAY123",
      orderId: "order_TESTORDER1",
      amountPaise: 500000,
      status: "captured",
      notes: { invoice_no: "INV-2026-1099", customer_ref: "CUST-7" },
      email: "customer@example.com",
      contact: "+919876543210",
      method: "upi",
    });
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain(WEBHOOK_SECRET);
    expect(serialized).not.toContain("ZZZZZ9999Z");
    expect(serialized).not.toContain("1111");
    expect(parsed?.notes.invoice_no).toBe("INV-2026-1099");
  });

  test("accepts Razorpay string amounts (e.g. \"500000\") as integer paise", () => {
    const raw = JSON.stringify(paymentCapturedPayload({ amount: "500000" }));
    const parsed = parsePaymentCapturedWebhook(raw, sign(raw), WEBHOOK_SECRET);
    expect(parsed?.amountPaise).toBe(500000);
    expect(typeof parsed?.amountPaise).toBe("number");
    expect(Number.isSafeInteger(parsed?.amountPaise)).toBe(true);
    const zero = JSON.stringify(paymentCapturedPayload({ amount: "0" }));
    expect(parsePaymentCapturedWebhook(zero, sign(zero), WEBHOOK_SECRET)?.amountPaise).toBe(0);
  });

  test("normalises absent optional fields to null and absent/array notes to {}", () => {
    const raw = JSON.stringify(
      paymentCapturedPayload({
        order_id: undefined,
        email: null,
        contact: undefined,
        method: undefined,
        notes: [],
        status: undefined,
      }),
    );
    expect(parsePaymentCapturedWebhook(raw, sign(raw), WEBHOOK_SECRET)).toEqual({
      event: "payment.captured",
      paymentId: "pay_TESTPAY123",
      orderId: null,
      amountPaise: 500000,
      status: "captured",
      notes: {},
      email: null,
      contact: null,
      method: null,
    });
  });

  test("returns null for bad signatures and invalid JSON", () => {
    const raw = JSON.stringify(paymentCapturedPayload());
    const signature = sign(raw);
    expect(parsePaymentCapturedWebhook(raw, null, WEBHOOK_SECRET)).toBeNull();
    expect(parsePaymentCapturedWebhook(raw, undefined, WEBHOOK_SECRET)).toBeNull();
    expect(parsePaymentCapturedWebhook(raw, flipHex(signature), WEBHOOK_SECRET)).toBeNull();
    expect(parsePaymentCapturedWebhook(raw, sign(raw, "wrong_secret"), WEBHOOK_SECRET)).toBeNull();
    expect(parsePaymentCapturedWebhook(raw, signature, "")).toBeNull();
    expect(parsePaymentCapturedWebhook(`${raw} `, signature, WEBHOOK_SECRET)).toBeNull();

    const notJson = "{not valid json";
    expect(parsePaymentCapturedWebhook(notJson, sign(notJson), WEBHOOK_SECRET)).toBeNull();
  });

  test("returns null for non-payment events and payloads without a payment entity", () => {
    for (const event of ["payment.failed", "payment.authorized", "order.paid", "refund.created", ""]) {
      const raw = JSON.stringify(paymentCapturedPayload({}, event));
      expect(parsePaymentCapturedWebhook(raw, sign(raw), WEBHOOK_SECRET)).toBeNull();
    }
    const noPayload = JSON.stringify({ event: "payment.captured" });
    expect(parsePaymentCapturedWebhook(noPayload, sign(noPayload), WEBHOOK_SECRET)).toBeNull();
    const noEntity = JSON.stringify({ event: "payment.captured", payload: { payment: {} } });
    expect(parsePaymentCapturedWebhook(noEntity, sign(noEntity), WEBHOOK_SECRET)).toBeNull();
    const noId = JSON.stringify(paymentCapturedPayload({ id: "" }));
    expect(parsePaymentCapturedWebhook(noId, sign(noId), WEBHOOK_SECRET)).toBeNull();
    const arrayBody = JSON.stringify([paymentCapturedPayload()]);
    expect(parsePaymentCapturedWebhook(arrayBody, sign(arrayBody), WEBHOOK_SECRET)).toBeNull();
  });

  test("rejects non-integer, negative or unsafe amounts", () => {
    const badAmounts: unknown[] = [-1, 1.5, "500.00", "-500", "abc", "", null, true, "9007199254740993", 9007199254740992];
    for (const amount of badAmounts) {
      const raw = JSON.stringify(paymentCapturedPayload({ amount }));
      expect(parsePaymentCapturedWebhook(raw, sign(raw), WEBHOOK_SECRET)).toBeNull();
    }
  });
});

/* ------------------------------ payment links ------------------------------ */

describe("createPaymentLink", () => {
  test("posts the documented body and returns the normalised payment link", async () => {
    const { opts, calls } = mockFetch(() =>
      jsonResponse({
        id: "plink_TEST123",
        short_url: "https://rzp.io/i/test123",
        reference_id: "INV-2026-1099",
        notes: { invoice_no: "INV-2026-1099" },
        amount: 118000,
        currency: "INR",
        status: "created",
        accept_partial: false,
        notify: { sms: false, email: false },
      }),
    );
    const result = await createPaymentLink(
      {
        amountPaise: 118000,
        invoiceNo: "INV-2026-1099",
        description: "TDS reconciliation services for November 2026",
        customer: { name: "Asha Rao", email: "asha@example.com", contact: "+919876543210" },
      },
      TEST_CONFIG,
      opts,
    );

    expect(calls).toHaveLength(1);
    const req = calls[0]!;
    expect(req.url).toBe(`${RAZORPAY_BASE_URL}/payment_links`);
    expect(req.url).toBe("https://api.razorpay.com/v1/payment_links");
    expect(req.method).toBe("POST");
    expect(req.headers.get("authorization")).toBe(TEST_AUTH);
    expect(req.headers.get("content-type")).toBe("application/json");
    expect(req.headers.get("accept")).toBe("application/json");
    expect(req.body).toEqual({
      amount: 118000,
      currency: "INR",
      accept_partial: false,
      description: "TDS reconciliation services for November 2026",
      reference_id: "INV-2026-1099",
      customer: { name: "Asha Rao", email: "asha@example.com", contact: "+919876543210" },
      notes: { invoice_no: "INV-2026-1099" },
      notify: { sms: false, email: false },
      reminder_enable: false,
    });
    const sent = bodyOf(req);
    expect("callback_url" in sent).toBe(false);
    expect("callback_method" in sent).toBe(false);
    expect(Object.values(sent).every((v) => v !== undefined)).toBe(true);
    expect(result).toEqual({
      id: "plink_TEST123",
      shortUrl: "https://rzp.io/i/test123",
      referenceId: "INV-2026-1099",
      notes: { invoice_no: "INV-2026-1099" },
      amountPaise: 118000,
      currency: "INR",
      status: "created",
    });
  });

  test("maps callback options, omits undefined fields, strips trailing baseUrl slashes and fills notes.invoice_no", async () => {
    const { opts, calls } = mockFetch(() =>
      jsonResponse({
        id: "plink_TEST124",
        short_url: "https://rzp.io/i/test124",
        reference_id: "INV-2026-1100",
        amount: "118000",
        currency: "INR",
        status: "created",
      }),
    );
    const result = await createPaymentLink(
      {
        amountPaise: 118000,
        invoiceNo: "  INV-2026-1100  ",
        customer: { name: "Asha Rao" },
        callbackUrl: "https://merchant.example/callback",
      },
      { ...TEST_CONFIG, baseUrl: "https://api.razorpay.com/v1///" },
      opts,
    );

    expect(calls).toHaveLength(1);
    const req = calls[0]!;
    expect(req.url).toBe("https://api.razorpay.com/v1/payment_links");
    const sent = bodyOf(req);
    expect(sent.callback_url).toBe("https://merchant.example/callback");
    expect(sent.callback_method).toBe("get");
    expect(sent.reference_id).toBe("INV-2026-1100");
    expect(sent.notes).toEqual({ invoice_no: "INV-2026-1100" });
    expect(sent.customer).toEqual({ name: "Asha Rao" });
    expect(sent.description).toBe("Payment for invoice INV-2026-1100");
    expect(Object.values(sent).every((v) => v !== undefined)).toBe(true);
    // Response omitted notes; the normalised object still carries notes.invoice_no.
    expect(result.notes).toEqual({ invoice_no: "INV-2026-1100" });
    expect(result.amountPaise).toBe(118000);
    expect(result.referenceId).toBe("INV-2026-1100");
  });

  test("rejects invalid amounts and empty invoice numbers before calling fetch", async () => {
    const { opts, calls } = mockFetch(() => jsonResponse({}));
    const base = { invoiceNo: "INV-2026-1099", description: "x", customer: { name: "Asha Rao" } };

    for (const amountPaise of [0, -1, -118000, 1.5, 118000.01, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(createPaymentLink({ ...base, amountPaise }, TEST_CONFIG, opts)).rejects.toThrow(/amountPaise/);
    }
    await expect(
      createPaymentLink({ ...base, amountPaise: "118000" as unknown as number }, TEST_CONFIG, opts),
    ).rejects.toThrow(/amountPaise/);
    await expect(createPaymentLink({ ...base, amountPaise: -1 }, TEST_CONFIG, opts)).rejects.toBeInstanceOf(RazorpayError);

    await expect(createPaymentLink({ ...base, amountPaise: 118000, invoiceNo: "" }, TEST_CONFIG, opts)).rejects.toThrow(/invoiceNo/);
    await expect(createPaymentLink({ ...base, amountPaise: 118000, invoiceNo: "   " }, TEST_CONFIG, opts)).rejects.toThrow(/invoiceNo/);
    await expect(
      createPaymentLink({ ...base, amountPaise: 118000, invoiceNo: null as unknown as string }, TEST_CONFIG, opts),
    ).rejects.toThrow(/invoiceNo/);
    await expect(
      createPaymentLink(
        { ...base, amountPaise: 118000, customer: { name: "  " } },
        TEST_CONFIG,
        opts,
      ),
    ).rejects.toThrow(/customer\.name/);
    expect(calls).toHaveLength(0);

    const validationError = await createPaymentLink({ ...base, amountPaise: 0 }, TEST_CONFIG, opts).catch((e: unknown) => e);
    expect(validationError).toBeInstanceOf(RazorpayError);
    expect((validationError as RazorpayError).status).toBe(0);
    expect((validationError as RazorpayError).code).toBe("VALIDATION_ERROR");
  });

  test("rejects a missing key configuration before calling fetch", async () => {
    const { opts, calls } = mockFetch(() => jsonResponse({}));
    await expect(
      createPaymentLink(
        { amountPaise: 118000, invoiceNo: "INV-2026-1099", customer: { name: "Asha Rao" } },
        { keyId: "", keySecret: "" },
        opts,
      ),
    ).rejects.toBeInstanceOf(RazorpayError);
    expect(calls).toHaveLength(0);
  });

  test("throws a safe RazorpayError when the response has no id", async () => {
    const { opts } = mockFetch(() => jsonResponse({ status: "created" }));
    const err = await createPaymentLink(
      { amountPaise: 118000, invoiceNo: "INV-2026-1099", customer: { name: "Asha Rao" } },
      TEST_CONFIG,
      opts,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    expect((err as RazorpayError).status).toBe(200);
    expect((err as RazorpayError).code).toBe("BAD_RESPONSE");
  });
});

/* --------------------------------- invoices -------------------------------- */

describe("createInvoice", () => {
  test("posts the documented body and returns the normalised invoice", async () => {
    const { opts, calls } = mockFetch(() =>
      jsonResponse({
        id: "inv_TEST123",
        entity: "invoice",
        invoice_number: "INV-2026-1099",
        short_url: "https://rzp.io/i/invtest",
        notes: { invoice_no: "INV-2026-1099" },
        amount: 118000,
        currency: "INR",
        status: "issued",
      }),
    );
    const result = await createInvoice(
      {
        amountPaise: 118000,
        invoiceNo: "INV-2026-1099",
        description: "TDS reconciliation services - November 2026",
        customer: {
          name: "Asha Rao",
          email: "asha@example.com",
          contact: "+919876543210",
          billingAddress: { line1: "14 MG Road", line2: "Suite 2", city: "Bengaluru", zipcode: "560001", state: "Karnataka" },
        },
      },
      TEST_CONFIG,
      opts,
    );

    expect(calls).toHaveLength(1);
    const req = calls[0]!;
    expect(req.url).toBe("https://api.razorpay.com/v1/invoices");
    expect(req.method).toBe("POST");
    expect(req.headers.get("authorization")).toBe(TEST_AUTH);
    expect(req.headers.get("content-type")).toBe("application/json");
    expect(req.body).toEqual({
      type: "invoice",
      description: "TDS reconciliation services - November 2026",
      customer: {
        name: "Asha Rao",
        email: "asha@example.com",
        contact: "+919876543210",
        billing_address: {
          line1: "14 MG Road",
          line2: "Suite 2",
          city: "Bengaluru",
          zipcode: "560001",
          state: "Karnataka",
          country: "IN",
        },
      },
      line_items: [
        {
          name: "TDS reconciliation services - November 2026",
          amount: 118000,
          currency: "INR",
          quantity: 1,
        },
      ],
      notes: { invoice_no: "INV-2026-1099" },
      currency: "INR",
    });
    expect(result).toEqual({
      id: "inv_TEST123",
      invoiceNumber: "INV-2026-1099",
      shortUrl: "https://rzp.io/i/invtest",
      notes: { invoice_no: "INV-2026-1099" },
      amountPaise: 118000,
      status: "issued",
    });
  });

  test("tolerates null invoice_number and array notes, and uses explicit line-item fields", async () => {
    const { opts, calls } = mockFetch(() =>
      jsonResponse({
        id: "inv_TEST124",
        invoice_number: null,
        short_url: "https://rzp.io/i/invtest2",
        notes: [],
        amount: 118000,
        status: "issued",
      }),
    );
    const result = await createInvoice(
      {
        amountPaise: 118000,
        invoiceNo: "INV-2026-1101",
        customer: { name: "Asha Rao" },
        lineItemName: "Reconciliation retainer",
        lineItemDescription: "November 2026",
      },
      TEST_CONFIG,
      opts,
    );

    const sent = bodyOf(calls[0]);
    expect(sent.type).toBe("invoice");
    expect(sent.description).toBe("Invoice INV-2026-1101");
    expect(sent.customer).toEqual({ name: "Asha Rao" });
    expect(sent.line_items).toEqual([
      { name: "Reconciliation retainer", description: "November 2026", amount: 118000, currency: "INR", quantity: 1 },
    ]);
    expect(sent.notes).toEqual({ invoice_no: "INV-2026-1101" });
    expect(sent.currency).toBe("INR");
    expect(result).toEqual({
      id: "inv_TEST124",
      invoiceNumber: null,
      shortUrl: "https://rzp.io/i/invtest2",
      notes: { invoice_no: "INV-2026-1101" },
      amountPaise: 118000,
      status: "issued",
    });
  });

  test("rejects invalid amounts, empty invoice numbers and incomplete billing addresses before fetch", async () => {
    const { opts, calls } = mockFetch(() => jsonResponse({}));
    for (const amountPaise of [0, -100, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        createInvoice({ amountPaise, invoiceNo: "INV-2026-1102", customer: { name: "Asha Rao" } }, TEST_CONFIG, opts),
      ).rejects.toThrow(/amountPaise/);
    }
    await expect(
      createInvoice({ amountPaise: 118000, invoiceNo: "", customer: { name: "Asha Rao" } }, TEST_CONFIG, opts),
    ).rejects.toThrow(/invoiceNo/);
    await expect(
      createInvoice({ amountPaise: 118000, invoiceNo: "  ", customer: { name: "Asha Rao" } }, TEST_CONFIG, opts),
    ).rejects.toThrow(/invoiceNo/);
    const badAddress = { line1: "14 MG Road", city: "Bengaluru", zipcode: "", state: "Karnataka" };
    await expect(
      createInvoice({ amountPaise: 118000, invoiceNo: "INV-2026-1102", customer: { name: "Asha Rao", billingAddress: badAddress } }, TEST_CONFIG, opts),
    ).rejects.toThrow(/billingAddress/);
    expect(calls).toHaveLength(0);
  });
});

/* ------------------------------ settlement recon ---------------------------- */

describe("fetchSettlementRecon", () => {
  test("sends GET /settlements/recon/combined with query, Basic auth and returns the raw JSON", async () => {
    const raw = {
      entity: "collection",
      count: 1,
      items: [
        {
          entity_id: "pay_TEST123",
          type: "payment",
          payment_id: null,
          order_id: "order_TEST123",
          settlement_id: "setl_TEST123",
          amount: 118000,
          fee: 2124,
          tax: 324,
          credit: 115876,
          method: "netbanking",
          currency: "INR",
        },
      ],
    };
    const { opts, calls } = mockFetch(() => jsonResponse(raw));
    const response = await fetchSettlementRecon({ year: 2026, month: 12, count: 5, skip: 0 }, TEST_CONFIG, opts);

    expect(response).toEqual(raw);
    expect(calls).toHaveLength(1);
    const req = calls[0]!;
    expect(req.url).toBe("https://api.razorpay.com/v1/settlements/recon/combined?year=2026&month=12&count=5&skip=0");
    expect(req.method).toBe("GET");
    expect(req.headers.get("authorization")).toBe(TEST_AUTH);
    expect(req.headers.get("accept")).toBe("application/json");
    expect(req.rawBody).toBeUndefined();
  });

  test("defaults count/skip, supports optional day and sends single-digit months as integers", async () => {
    const { opts, calls } = mockFetch(() => jsonResponse({ entity: "collection", count: 0, items: [] }));
    await fetchSettlementRecon({ year: 2026, month: 3 }, TEST_CONFIG, opts);
    await fetchSettlementRecon({ year: 2026, month: 3, day: 15, count: 1000, skip: 20 }, TEST_CONFIG, opts);

    expect(calls[0]!.url).toBe(`${RAZORPAY_BASE_URL}/settlements/recon/combined?year=2026&month=3&count=100&skip=0`);
    expect(calls[1]!.url).toBe(`${RAZORPAY_BASE_URL}/settlements/recon/combined?year=2026&month=3&day=15&count=1000&skip=20`);
  });

  test("rejects non-integer or out-of-range query parameters before fetch", async () => {
    const { opts, calls } = mockFetch(() => jsonResponse({ items: [] }));
    const bad: [SettlementReconQuery, RegExp][] = [
      [{ year: 26, month: 12 }, /year/],
      [{ year: 2026.5, month: 12 }, /year/],
      [{ year: Number.NaN, month: 12 }, /year/],
      [{ year: 2026, month: 0 }, /month/],
      [{ year: 2026, month: 13 }, /month/],
      [{ year: 2026, month: 3.5 }, /month/],
      [{ year: 2026, month: 12, day: 0 }, /day/],
      [{ year: 2026, month: 12, day: 32 }, /day/],
      [{ year: 2026, month: 12, day: 1.5 }, /day/],
      [{ year: 2026, month: 12, count: 0 }, /count/],
      [{ year: 2026, month: 12, count: 1001 }, /count/],
      [{ year: 2026, month: 12, count: 5.5 }, /count/],
      [{ year: 2026, month: 12, skip: -1 }, /skip/],
      [{ year: 2026, month: 12, skip: 1.5 }, /skip/],
    ];
    for (const [query, pattern] of bad) {
      await expect(fetchSettlementRecon(query, TEST_CONFIG, opts)).rejects.toThrow(pattern);
    }
    await expect(
      fetchSettlementRecon(null as unknown as SettlementReconQuery, TEST_CONFIG, opts),
    ).rejects.toThrow(/year/);
    expect(calls).toHaveLength(0);
  });

  test("returns a bare-array response unchanged", async () => {
    const raw = [{ entity_id: "pay_TEST1", type: "payment", amount: 5000, fee: 100, tax: 18 }];
    const { opts } = mockFetch(() => jsonResponse(raw));
    expect(await fetchSettlementRecon({ year: 2026, month: 12, count: 1, skip: 0 }, TEST_CONFIG, opts)).toEqual(raw);
  });
});

/* ---------------------------- recon normalisation --------------------------- */

describe("normaliseReconPayments", () => {
  test("computes credit = amount - fee (fee includes tax) from the tolerant fixture shape", () => {
    const response = {
      items: [
        {
          payment_id: "pay_TEST123",
          order_id: "order_TEST123",
          settlement_id: "setl_TEST123",
          amount: 118000,
          fee: 2124,
          tax: 324,
          method: "netbanking",
        },
      ],
    };
    const payments = normaliseReconPayments(response);
    expect(payments).toEqual([
      {
        paymentId: "pay_TEST123",
        orderId: "order_TEST123",
        settlementId: "setl_TEST123",
        amountPaise: 118000,
        feePaise: 2124,
        taxPaise: 324,
        creditPaise: 115876,
        method: "netbanking",
        currency: null,
      },
    ]);
    const first = payments[0]!;
    expect(first.creditPaise).toBe(first.amountPaise - first.feePaise);
    expect(first.creditPaise).toBe(115876);
    // fee (2124) already includes tax (324), so tax is not subtracted a second time.
    expect(first.creditPaise).not.toBe(118000 - 2124 - 324);
    for (const value of [first.amountPaise, first.feePaise, first.taxPaise, first.creditPaise]) {
      expect(Number.isSafeInteger(value)).toBe(true);
    }
  });

  test("accepts a docs-shaped collection or a bare array and keeps payment rows only", () => {
    const rows = [
      // Razorpay docs sample payment row: payment_id is null; the pay_ id lives in entity_id.
      {
        entity_id: "pay_TEST1",
        type: "payment",
        payment_id: null,
        order_id: "order_TEST1",
        settlement_id: "setl_TEST1",
        amount: 100000,
        fee: 2900,
        tax: 0,
        credit: 97100,
        method: "card",
        currency: "INR",
      },
      { entity_id: "rfnd_TEST2", type: "refund", payment_id: "pay_TEST2", order_id: "order_TEST2", settlement_id: "setl_TEST1", amount: 242500, fee: 0, tax: 0, credit: 0, debit: 242500 },
      { entity_id: "trf_TEST3", type: "transfer", payment_id: "pay_TEST3", order_id: null, settlement_id: "setl_TEST1", amount: 100000, fee: 296, tax: 46, credit: 0, debit: 100296 },
      { entity_id: "adj_TEST4", type: "adjustment", payment_id: null, order_id: null, settlement_id: "setl_TEST1", amount: 1012, fee: 0, tax: 0, credit: 1012 },
      // String-encoded integers, no credit: computed.
      { entity_id: "pay_TEST5", type: "payment", payment_id: "pay_TEST5", order_id: "order_TEST5", settlement_id: "setl_TEST2", amount: "50000", fee: "1180", tax: "180", method: "upi", currency: "INR" },
      // No type, no fee: still a payment because payment_id is present; fee defaults to 0.
      { payment_id: "pay_TEST6", order_id: "order_TEST6", settlement_id: "setl_TEST2", amount: 20000, tax: 50 },
    ];
    const fromCollection = normaliseReconPayments({ entity: "collection", count: 6, items: rows });
    expect(fromCollection.map((p) => p.paymentId)).toEqual(["pay_TEST1", "pay_TEST5", "pay_TEST6"]);
    expect(fromCollection[0]).toEqual({
      paymentId: "pay_TEST1",
      orderId: "order_TEST1",
      settlementId: "setl_TEST1",
      amountPaise: 100000,
      feePaise: 2900,
      taxPaise: 0,
      creditPaise: 97100,
      method: "card",
      currency: "INR",
    });
    expect(fromCollection[1]).toEqual({
      paymentId: "pay_TEST5",
      orderId: "order_TEST5",
      settlementId: "setl_TEST2",
      amountPaise: 50000,
      feePaise: 1180,
      taxPaise: 180,
      creditPaise: 48820,
      method: "upi",
      currency: "INR",
    });
    expect(fromCollection[2]).toEqual({
      paymentId: "pay_TEST6",
      orderId: "order_TEST6",
      settlementId: "setl_TEST2",
      amountPaise: 20000,
      feePaise: 0,
      taxPaise: 50,
      creditPaise: 20000,
      method: null,
      currency: null,
    });
    expect(normaliseReconPayments(rows)).toEqual(fromCollection);
  });

  test("trusts a provided credit, skips unusable rows and returns [] for empty/missing input", () => {
    const payments = normaliseReconPayments({
      items: [
        // credit present and differs from amount - fee: the response value wins.
        { payment_id: "pay_TEST7", amount: 100000, fee: 2000, tax: 360, credit: 98050 },
        { payment_id: "pay_TEST8", amount: -5, fee: 0 },
        { payment_id: "pay_TEST9", amount: 10.5, fee: 0 },
        { payment_id: "pay_TEST10", amount: "abc" },
        { payment_id: "pay_TES11", amount: 9007199254740992 },
        { payment_id: "", amount: 5000 },
        { entity_id: "order_TEST12", amount: 5000 },
        { type: "refund", payment_id: "pay_TEST13", amount: 5000, credit: 0 },
        { type: "transfer", entity_id: "pay_TEST14", amount: 5000 },
        null,
        "pay_TEST15",
        42,
      ],
    });
    expect(payments).toEqual([
      {
        paymentId: "pay_TEST7",
        orderId: null,
        settlementId: null,
        amountPaise: 100000,
        feePaise: 2000,
        taxPaise: 360,
        creditPaise: 98050,
        method: null,
        currency: null,
      },
    ]);

    expect(normaliseReconPayments({ items: [] })).toEqual([]);
    expect(normaliseReconPayments({ entity: "collection", count: 0 })).toEqual([]);
    expect(normaliseReconPayments([])).toEqual([]);
    expect(normaliseReconPayments(null)).toEqual([]);
    expect(normaliseReconPayments(undefined)).toEqual([]);
    expect(normaliseReconPayments("nope")).toEqual([]);
    expect(normaliseReconPayments({ items: "nope" })).toEqual([]);
  });

  test("honours an explicit zero credit and accepts a pay_ entity_id when type/payment_id are absent", () => {
    const payments = normaliseReconPayments([
      { payment_id: "pay_TEST16", amount: 10000, fee: 100, credit: 0 },
      { entity_id: "pay_TEST17", amount: 10000, fee: 100 },
    ]);
    expect(payments.map((p) => [p.paymentId, p.creditPaise])).toEqual([
      ["pay_TEST16", 0],
      ["pay_TEST17", 9900],
    ]);
  });
});

/* ---------------------------------- errors ---------------------------------- */

describe("RazorpayError and error hygiene", () => {
  test("HTTP 400 throws RazorpayError with status, code and a message free of credentials", async () => {
    const { opts, calls } = mockFetch(() =>
      jsonResponse(
        {
          error: {
            code: "BAD_REQUEST_ERROR",
            description: "The amount must be an integer.",
            source: "business",
            step: "payment_initiation",
            reason: "input_validation_failed",
            metadata: {},
          },
        },
        400,
      ),
    );
    const err = await createPaymentLink(
      { amountPaise: 118000, invoiceNo: "INV-2026-1099", description: "x", customer: { name: "Asha Rao" } },
      TEST_CONFIG,
      opts,
    ).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(RazorpayError);
    expect(err).toBeInstanceOf(Error);
    const rzp = err as RazorpayError;
    expect(rzp.name).toBe("RazorpayError");
    expect(rzp.status).toBe(400);
    expect(rzp.code).toBe("BAD_REQUEST_ERROR");
    expect(rzp.message).toContain("400");
    expect(rzp.message).toContain("BAD_REQUEST_ERROR");
    expect(rzp.message).toContain("The amount must be an integer.");
    expect(rzp.message).not.toContain(TEST_CONFIG.keySecret);
    expect(rzp.message).not.toContain(TEST_CONFIG.keyId);
    expect(rzp.message).not.toContain("Basic ");
    expect(rzp.message).not.toContain(TEST_AUTH.replace("Basic ", ""));
    expect(calls).toHaveLength(1);
  });

  test("error descriptions that echo credentials are redacted", async () => {
    const { opts } = mockFetch(() =>
      jsonResponse(
        { error: { code: "BAD_REQUEST_ERROR", description: "Rejected key rzp_test_dummy with secret_dummy" } },
        401,
      ),
    );
    const err = await fetchSettlementRecon({ year: 2026, month: 12 }, TEST_CONFIG, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    const rzp = err as RazorpayError;
    expect(rzp.status).toBe(401);
    expect(rzp.code).toBe("BAD_REQUEST_ERROR");
    expect(rzp.message).not.toContain("secret_dummy");
    expect(rzp.message).not.toContain("rzp_test_dummy");
    expect(rzp.message).toContain("[redacted]");
  });

  test("non-JSON error responses still throw RazorpayError with the HTTP status", async () => {
    const { opts } = mockFetch(() => new Response("<html>Bad Gateway</html>", { status: 502, statusText: "Bad Gateway" }));
    const err = await createInvoice(
      { amountPaise: 118000, invoiceNo: "INV-2026-1099", customer: { name: "Asha Rao" } },
      TEST_CONFIG,
      opts,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    const rzp = err as RazorpayError;
    expect(rzp.status).toBe(502);
    expect(rzp.code).toBeNull();
    expect(rzp.message).toContain("502");
    expect(rzp.message).toContain("Bad Gateway");
    expect(rzp.message).not.toContain("<html>");
    expect(rzp.message).not.toContain(TEST_CONFIG.keySecret);
  });

  test("network failures become RazorpayError with status 0 and no credentials", async () => {
    const { opts } = mockFetch(() => {
      throw new Error("connect ECONNREFUSED");
    });
    const err = await createInvoice(
      { amountPaise: 118000, invoiceNo: "INV-2026-1099", customer: { name: "Asha Rao" } },
      TEST_CONFIG,
      opts,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    const rzp = err as RazorpayError;
    expect(rzp.status).toBe(0);
    expect(rzp.code).toBe("NETWORK_ERROR");
    expect(rzp.message).toContain("ECONNREFUSED");
    expect(rzp.message).not.toContain(TEST_CONFIG.keySecret);
    expect(rzp.message).not.toContain(TEST_CONFIG.keyId);
  });

  test("successful HTTP status with non-JSON body throws RazorpayError with status", async () => {
    const { opts } = mockFetch(() => new Response("not json", { status: 200 }));
    const err = await fetchSettlementRecon({ year: 2026, month: 12 }, TEST_CONFIG, opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RazorpayError);
    expect((err as RazorpayError).status).toBe(200);
    expect((err as RazorpayError).code).toBe("BAD_RESPONSE");
  });
});

/* ---------------------------------- config ---------------------------------- */

describe("loadRazorpayConfig", () => {
  test("reads and trims RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET from the supplied env", () => {
    const config = loadRazorpayConfig({ RAZORPAY_KEY_ID: "  rzp_test_dummy  ", RAZORPAY_KEY_SECRET: " secret_dummy " });
    expect(config).toEqual({ keyId: "rzp_test_dummy", keySecret: "secret_dummy" });
  });

  test("returns null when either variable is missing or blank", () => {
    expect(loadRazorpayConfig({})).toBeNull();
    expect(loadRazorpayConfig({ RAZORPAY_KEY_ID: "rzp_test_dummy" })).toBeNull();
    expect(loadRazorpayConfig({ RAZORPAY_KEY_SECRET: "secret_dummy" })).toBeNull();
    expect(loadRazorpayConfig({ RAZORPAY_KEY_ID: "  ", RAZORPAY_KEY_SECRET: "secret_dummy" })).toBeNull();
    expect(loadRazorpayConfig({ RAZORPAY_KEY_ID: "rzp_test_dummy", RAZORPAY_KEY_SECRET: "" })).toBeNull();
    expect(loadRazorpayConfig({ RAZORPAY_KEY_ID: "rzp_test_dummy", RAZORPAY_KEY_SECRET: "   " })).toBeNull();
    // Unrelated env vars (e.g. RAZORPAY_WEBHOOK_SECRET) do not count as API credentials.
    expect(loadRazorpayConfig({ RAZORPAY_WEBHOOK_SECRET: "whsec_dummy" })).toBeNull();
  });
});
