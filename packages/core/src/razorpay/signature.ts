/**
 * Razorpay webhook signature verification and `payment.captured` parsing.
 *
 * Razorpay signs the exact raw request body with HMAC-SHA256 using the webhook secret and sends
 * the hex digest in the `X-Razorpay-Signature` header. Always verify against the raw bytes before
 * any JSON parsing or re-serialisation. Nothing here throws or logs secrets/PAN data.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isRecord, nonEmptyString, normaliseNotes, parseNonNegativePaise } from "./util.ts";

const HEX_SHA256 = /^[0-9a-fA-F]{64}$/;

/**
 * True iff `signature` is the hex HMAC-SHA256 of `rawBody` under `secret`.
 * Invalid, missing or empty secrets/signatures return false; never throws.
 */
export const verifyWebhookSignature = (
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  secret: string,
): boolean => {
  try {
    if (typeof secret !== "string" || secret.trim().length === 0) {
      return false;
    }
    if (typeof signature !== "string" || !HEX_SHA256.test(signature)) {
      return false;
    }
    let data: Buffer;
    if (typeof rawBody === "string") {
      data = Buffer.from(rawBody, "utf8");
    } else if (rawBody instanceof Uint8Array) {
      data = Buffer.from(rawBody);
    } else {
      return false;
    }
    const expected = createHmac("sha256", Buffer.from(secret, "utf8")).update(data).digest();
    const provided = Buffer.from(signature, "hex");
    // 64 hex chars decode to 32 bytes; keep the explicit length check for timingSafeEqual.
    return provided.length === expected.length && timingSafeEqual(expected, provided);
  } catch {
    return false;
  }
};

export type PaymentCapturedWebhook = {
  event: string;
  paymentId: string;
  orderId: string | null;
  amountPaise: number;
  status: string;
  notes: Record<string, string>;
  email: string | null;
  contact: string | null;
  method: string | null;
};

/**
 * Verify and parse a Razorpay `payment.captured` webhook. Returns null when the signature is
 * invalid, the body is not JSON, the event is anything else, there is no payment entity, or the
 * amount is not a non-negative safe integer (numbers and numeric strings are accepted).
 *
 * Only whitelisted fields are returned; card data, PAN and the webhook secret are never exposed.
 */
export const parsePaymentCapturedWebhook = (
  rawBody: string,
  signature: string | null | undefined,
  secret: string,
): PaymentCapturedWebhook | null => {
  if (typeof rawBody !== "string" || !verifyWebhookSignature(rawBody, signature, secret)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  const event = nonEmptyString(parsed.event);
  if (event !== "payment.captured") {
    return null;
  }
  const payload = parsed.payload;
  if (!isRecord(payload) || !isRecord(payload.payment) || !isRecord(payload.payment.entity)) {
    return null;
  }
  const payment = payload.payment.entity;
  const paymentId = nonEmptyString(payment.id);
  if (!paymentId) {
    return null;
  }
  const amountPaise = parseNonNegativePaise(payment.amount);
  if (amountPaise === null) {
    return null;
  }
  return {
    event,
    paymentId,
    orderId: nonEmptyString(payment.order_id),
    amountPaise,
    status: nonEmptyString(payment.status) ?? "captured",
    notes: normaliseNotes(payment.notes),
    email: nonEmptyString(payment.email),
    contact: nonEmptyString(payment.contact),
    method: nonEmptyString(payment.method),
  };
};
