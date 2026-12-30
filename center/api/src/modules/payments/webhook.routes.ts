import express, { Router } from "express";
import { logger } from "../../lib/logger.js";
import { webhookSignatureOk } from "../../lib/payments.js";
import { applyPayment, markFailed } from "./payments.service.js";

/**
 * POST /payments/razorpay/webhook — Razorpay tells us about payments server-to-server (set this URL in
 * the Razorpay dashboard with events order.paid, payment.captured and payment.failed). This is the
 * backup for customers who close the page before the browser reports back. Needs the RAW body for the
 * signature, so it's mounted before the JSON parser.
 */
export const paymentWebhookRouter = Router();

type RazorpayEvent = {
  event?: string;
  payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number; status?: string } }; order?: { entity?: { id?: string } } };
};

paymentWebhookRouter.post("/razorpay/webhook", express.raw({ type: "application/json", limit: "200kb" }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!webhookSignatureOk(raw, req.get("x-razorpay-signature"))) {
    logger.warn("Razorpay webhook with a bad signature ignored");
    res.status(400).json({ error: { code: "BAD_SIGNATURE", message: "Bad signature" } });
    return;
  }
  let event: RazorpayEvent;
  try {
    event = JSON.parse(raw.toString("utf8")) as RazorpayEvent;
  } catch {
    res.status(400).json({ error: { code: "BAD_BODY", message: "Bad body" } });
    return;
  }
  const payment = event.payload?.payment?.entity;
  const orderId = payment?.order_id ?? event.payload?.order?.entity?.id;
  if (orderId && payment?.id && (event.event === "order.paid" || event.event === "payment.captured")) {
    const result = await applyPayment(orderId, payment.id, "webhook", payment.amount);
    logger.info({ event: event.event, result }, "Razorpay webhook handled");
  } else if (orderId && event.event === "payment.failed") {
    await markFailed(orderId);
  }
  res.json({ ok: true }); // always 200 for a genuine event, so Razorpay doesn't keep retrying
});
