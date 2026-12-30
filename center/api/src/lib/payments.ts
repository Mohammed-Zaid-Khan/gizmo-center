import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env.js";
import { AppError } from "./errors.js";
import { logger } from "./logger.js";

/**
 * The payment provider, behind one small interface (simple words: "make an order", "is this
 * payment genuine?"). Drivers:
 *  - razorpay: real money. Orders API + Standard Checkout; signatures checked with HMAC-SHA256
 *    (checkout: order_id|payment_id with the key secret; webhook: raw body with the webhook secret).
 *  - test: development and tests only. No money, no network; the server signs its own test payments.
 *    The API refuses to start in production with this driver.
 */

const RAZORPAY_API = "https://api.razorpay.com/v1";
/** fixed and public on purpose: test payments are worthless, and production can't use this driver */
const TEST_SECRET = "gizmocare-test-payments-only";

const hmac = (key: string, msg: string | Buffer) => createHmac("sha256", key).update(msg).digest("hex");

function sameHex(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export const paymentsEnabled = () => env.PAYMENT_DRIVER !== "off";
export const paymentProvider = (): "razorpay" | "test" => (env.PAYMENT_DRIVER === "razorpay" ? "razorpay" : "test");

/** Makes an order with the provider for this amount (paise). Returns the provider's order id. */
export async function createProviderOrder(a: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<string> {
  if (paymentProvider() === "test") return `order_test_${randomBytes(9).toString("hex")}`;
  const res = await fetch(`${RAZORPAY_API}/orders`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ amount: a.amountPaise, currency: "INR", receipt: a.receipt.slice(0, 40), notes: a.notes }),
  }).catch((err: unknown) => {
    logger.error({ err }, "Razorpay order request failed");
    return null;
  });
  const body = (await res?.json().catch(() => null)) as { id?: string; error?: { description?: string } } | null;
  if (!res?.ok || !body?.id) {
    logger.error({ status: res?.status, error: body?.error?.description }, "Razorpay didn't create the order");
    throw new AppError(502, "PAYMENT_PROVIDER", "Online payment isn't working right now. Please try again in a few minutes, or pay the technician directly.");
  }
  return body.id;
}

/** The signature Checkout returns after a successful payment. */
export function checkoutSignatureOk(orderId: string, paymentId: string, signature: string) {
  const secret = paymentProvider() === "test" ? TEST_SECRET : env.RAZORPAY_KEY_SECRET;
  return Boolean(secret) && sameHex(hmac(secret!, `${orderId}|${paymentId}`), signature);
}

/** For the test driver only: what a successful test payment looks like. */
export function makeTestPayment(orderId: string) {
  if (paymentProvider() !== "test" || env.NODE_ENV === "production") throw new AppError(404, "NOT_FOUND", "Not found");
  const paymentId = `pay_test_${randomBytes(9).toString("hex")}`;
  return { paymentId, signature: hmac(TEST_SECRET, `${orderId}|${paymentId}`) };
}

/** Razorpay webhook: HMAC-SHA256 of the raw body with the webhook secret, hex, in X-Razorpay-Signature. */
export function webhookSignatureOk(rawBody: Buffer, signature: string | undefined) {
  if (!signature || !env.RAZORPAY_WEBHOOK_SECRET) return false;
  return sameHex(hmac(env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);
}
