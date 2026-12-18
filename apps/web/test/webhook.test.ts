import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { POST } from "../src/app/api/razorpay/webhook/route";

const SECRET = "test_webhook_secret";
const previous = process.env.RAZORPAY_WEBHOOK_SECRET;

beforeAll(() => {
  process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
});
afterAll(() => {
  if (previous === undefined) {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  } else {
    process.env.RAZORPAY_WEBHOOK_SECRET = previous;
  }
});

const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex");
const captured = JSON.stringify({
  event: "payment.captured",
  payload: {
    payment: {
      entity: {
        id: "pay_TEST123",
        order_id: "order_TEST456",
        amount: "118000",
        status: "captured",
        method: "netbanking",
        notes: { invoice_no: "INV-2026-1043" },
        card: { last4: "1111" },
        email: "private@example.com",
      },
    },
  },
});
const req = (body: string, signature?: string) =>
  new Request("http://localhost/api/razorpay/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...(signature ? { "x-razorpay-signature": signature } : {}) },
    body,
  });

describe("Razorpay payment.captured webhook route", () => {
  test("accepts a valid signature and echoes only reconciliation fields", async () => {
    const res = await POST(req(captured, sign(captured)));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ ok: true, event: "payment.captured", paymentId: "pay_TEST123", orderId: "order_TEST456", amountPaise: 118000, invoiceNo: "INV-2026-1043" });
    expect(JSON.stringify(body)).not.toContain("private@example.com");
    expect(JSON.stringify(body)).not.toContain("1111");
  });

  test("rejects tampered bodies, bad signatures and missing signatures with 400", async () => {
    expect((await POST(req(captured.replace("118000", "118001"), sign(captured)))).status).toBe(400);
    expect((await POST(req(captured, "0".repeat(64)))).status).toBe(400);
    expect((await POST(req(captured))).status).toBe(400);
  });

  test("ignores non-payment events (signed) with 200", async () => {
    const other = JSON.stringify({ event: "order.paid", payload: {} });
    const res = await POST(req(other, sign(other)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, accepted: false, event: "order.paid" });
  });

  test("returns 503 when no webhook secret is configured", async () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    try {
      const res = await POST(req(captured, sign(captured)));
      expect(res.status).toBe(503);
    } finally {
      process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
    }
  });
});
