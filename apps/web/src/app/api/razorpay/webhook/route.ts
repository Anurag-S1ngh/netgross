/**
 * Razorpay webhook: payment.captured (signature-verified).
 *
 * Verification uses the exact raw request body and RAZORPAY_WEBHOOK_SECRET:
 *   X-Razorpay-Signature = hex(HMAC-SHA256(raw body, secret))
 * Only the fields needed to reconcile are read. Nothing is logged or echoed except identifiers,
 * integer paise and the invoice number from notes. no PAN / card / contact data is returned.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const paise = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !/^[0-9a-fA-F]{64}$/.test(signature)) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "webhook secret not configured" }, { status: 503 });
  }
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");
  if (!verifySignature(rawBody, signature, secret)) {
    return NextResponse.json({ ok: false, error: "invalid signature" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON" }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ ok: false, error: "invalid payload" }, { status: 400 });
  }
  const event = nonEmpty(body.event) ?? "";
  if (event !== "payment.captured") {
    return NextResponse.json({ ok: true, accepted: false, event }, { status: 200 });
  }
  const payload = isRecord(body.payload) ? body.payload : {};
  const paymentEntity = isRecord(payload.payment) ? payload.payment.entity : undefined;
  if (!isRecord(paymentEntity)) {
    return NextResponse.json({ ok: false, error: "missing payment entity" }, { status: 400 });
  }
  const paymentId = nonEmpty(paymentEntity.id);
  const orderId = nonEmpty(paymentEntity.order_id);
  const amountPaise = paise(paymentEntity.amount);
  if (!paymentId || amountPaise === null) {
    return NextResponse.json({ ok: false, error: "invalid payment id or amount" }, { status: 400 });
  }
  const notes = isRecord(paymentEntity.notes) ? paymentEntity.notes : {};
  const invoiceNo = nonEmpty(notes.invoice_no);
  const summary = { ok: true, event, paymentId, orderId, amountPaise, invoiceNo };
  console.info(JSON.stringify({ component: "razorpay.webhook", ...summary }));
  return NextResponse.json(summary, { status: 200 });
}
