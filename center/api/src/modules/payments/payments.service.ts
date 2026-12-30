import { and, desc, eq } from "drizzle-orm";
import type { CheckoutStart, OnlinePaymentRow, OnlinePaymentStatus } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { amcContracts, bills, customers, leads, paymentOrders, services, storeOrders } from "../../db/schema.js";
import { markOrderPaid } from "../store/store.service.js";
import { activateOnline } from "../amc/amc.service.js";
import { fmtMoney, kickDelivery, queueAlert } from "../../lib/alerts.js";
import { audit } from "../../lib/audit.js";
import { AppError, conflict, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { iso } from "../../lib/params.js";
import { createProviderOrder, paymentProvider, paymentsEnabled } from "../../lib/payments.js";
import { getSettings } from "../../lib/settings.js";
import { env } from "../../lib/env.js";
import { recordPaymentInTx } from "../leads/jobs.service.js";

/**
 * Online payment of a bill (customer Step 3).
 * 1. startCheckout: checks the bill can be paid and makes (or re-uses) an order for its exact total.
 * 2. applyPayment: called after the provider says "paid" (the browser's signed reply OR the webhook,
 *    whichever comes first; the second is ignored). Marks the bill paid only if the order is still for
 *    the current, unpaid bill total. Otherwise the money is real but can't be applied: NEEDS_REVIEW,
 *    shown to the team in Center (refund or adjust) and to the customer.
 */

/** Unpaid bill on a job that has a visit outcome, for this customer's own booking. */
async function payableBill(leadId: string, phone: string) {
  const [row] = await db
    .select({ lead: leads, bill: bills, customerName: customers.name, serviceName: services.name })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .leftJoin(bills, eq(bills.leadId, leads.id))
    .where(and(eq(leads.id, leadId), eq(customers.phone, phone)));
  if (!row) throw notFound("We couldn't find this booking.");
  if (!paymentsEnabled()) throw conflict("Online payment isn't available yet. Please pay the technician directly.");
  if (row.lead.jobStatus === "COMPLETED" || row.bill?.paidAt) throw conflict("This bill is already paid.");
  if (!row.bill || (row.lead.jobStatus !== "REPAIRED" && row.lead.jobStatus !== "NOT_REPAIRED")) throw conflict("The bill isn't ready yet. You can pay once the technician shares it.");
  return { ...row, bill: row.bill };
}

export function canPayOnline(lead: { status: string; jobStatus: string | null }, bill: { paidAt: string | null } | null) {
  return paymentsEnabled() && Boolean(bill) && !bill!.paidAt && (lead.jobStatus === "REPAIRED" || lead.jobStatus === "NOT_REPAIRED");
}

export async function startCheckout(leadId: string, phone: string): Promise<CheckoutStart> {
  const { bill, customerName, serviceName } = await payableBill(leadId, phone);
  const provider = paymentProvider();
  // re-use an open order for the same bill and amount (customers often close and reopen the window)
  const [open] = await db
    .select()
    .from(paymentOrders)
    .where(and(eq(paymentOrders.billId, bill.id), eq(paymentOrders.status, "CREATED"), eq(paymentOrders.amountPaise, bill.totalPaise), eq(paymentOrders.provider, provider)))
    .orderBy(desc(paymentOrders.createdAt))
    .limit(1);
  let orderId = open?.providerOrderId;
  if (!orderId) {
    orderId = await createProviderOrder({ amountPaise: bill.totalPaise, receipt: `lead_${leadId.slice(0, 8)}_${Date.now().toString(36)}`, notes: { leadId } });
    await db.insert(paymentOrders).values({ leadId, billId: bill.id, amountPaise: bill.totalPaise, provider, providerOrderId: orderId });
  }
  return {
    provider,
    keyId: provider === "razorpay" ? (env.RAZORPAY_KEY_ID ?? null) : null,
    orderId,
    amountPaise: bill.totalPaise,
    currency: "INR",
    description: `${serviceName} repair`,
    prefill: { name: customerName, contact: phone },
  };
}

type ApplyResult = "PAID" | "ALREADY" | "NEEDS_REVIEW" | "UNKNOWN_ORDER";

/**
 * Applies a provider-confirmed payment. Safe to call twice (browser + webhook): the order row is locked,
 * and a second call for the same payment does nothing.
 * `amountPaise` is what the provider says was paid (the webhook knows; the browser reply doesn't).
 */
export async function applyPayment(providerOrderId: string, providerPaymentId: string, via: "checkout" | "webhook", amountPaise?: number): Promise<ApplyResult> {
  const { commissionPercent } = await getSettings();
  const out = await db.transaction(async (tx) => {
    const [found] = await tx
      .select({ leadId: paymentOrders.leadId, amcContractId: paymentOrders.amcContractId, storeOrderId: paymentOrders.storeOrderId })
      .from(paymentOrders)
      .where(eq(paymentOrders.providerOrderId, providerOrderId));
    if (!found) return { result: "UNKNOWN_ORDER" as const };
    // same lock order as saving a bill (lead / plan first, then the payment row), so the two can't deadlock
    const [lead] = found.leadId ? await tx.select().from(leads).where(eq(leads.id, found.leadId)).for("update") : [];
    const [contract] = found.amcContractId ? await tx.select().from(amcContracts).where(eq(amcContracts.id, found.amcContractId)).for("update") : [];
    const [storeOrder] = found.storeOrderId ? await tx.select().from(storeOrders).where(eq(storeOrders.id, found.storeOrderId)).for("update") : [];
    const [order] = await tx.select().from(paymentOrders).where(eq(paymentOrders.providerOrderId, providerOrderId)).for("update");
    if (!order) return { result: "UNKNOWN_ORDER" as const };
    if (order.status === "PAID" || order.status === "NEEDS_REVIEW") return { result: "ALREADY" as const };

    const review = async (reason: string) => {
      await tx.update(paymentOrders).set({ status: "NEEDS_REVIEW", providerPaymentId, reviewReason: reason, paidAt: new Date(), updatedAt: new Date() }).where(eq(paymentOrders.id, order.id));
      await audit(tx, {
        entity: order.storeOrderId ? "store_order" : order.amcContractId ? "amc_contract" : "lead",
        entityId: (order.storeOrderId ?? order.amcContractId ?? order.leadId)!,
        action: "online_payment_needs_review",
        data: { providerPaymentId, amountPaise: order.amountPaise, reason },
      });
      return { result: "NEEDS_REVIEW" as const };
    };

    if (amountPaise !== undefined && amountPaise !== order.amountPaise) return review(`Paid ${fmtMoney(amountPaise)} but the order was for ${fmtMoney(order.amountPaise)}.`);

    /* a store order */
    if (order.storeOrderId) {
      if (!storeOrder) return review("The store order no longer exists.");
      if (storeOrder.status !== "PENDING_PAYMENT") return review(`The store order was already ${storeOrder.status === "CANCELLED" ? "cancelled" : "paid"}.`);
      if (order.status === "STALE" || storeOrder.totalPaise !== order.amountPaise) return review(`The order total is ${fmtMoney(storeOrder.totalPaise)} but ${fmtMoney(order.amountPaise)} was paid.`);
      const problem = await markOrderPaid(tx, storeOrder, providerPaymentId);
      if (problem) return review(problem);
      await tx.update(paymentOrders).set({ status: "PAID", providerPaymentId, paidAt: new Date(), updatedAt: new Date() }).where(eq(paymentOrders.id, order.id));
      return { result: "PAID" as const };
    }

    /* an AMC plan purchase */
    if (order.amcContractId) {
      if (!contract) return review("The AMC plan no longer exists.");
      if (contract.status !== "PENDING_PAYMENT") return review(`The AMC plan was already ${contract.status === "ACTIVE" ? "paid another way" : contract.status.toLowerCase()}.`);
      if (order.status === "STALE" || contract.pricePaise !== order.amountPaise) return review(`The plan price is ${fmtMoney(contract.pricePaise)} but ${fmtMoney(order.amountPaise)} was paid.`);
      await activateOnline(tx, contract.id, providerPaymentId);
      await tx.update(paymentOrders).set({ status: "PAID", providerPaymentId, paidAt: new Date(), updatedAt: new Date() }).where(eq(paymentOrders.id, order.id));
      return { result: "PAID" as const };
    }

    /* a bill */
    const [bill] = order.billId ? await tx.select().from(bills).where(eq(bills.id, order.billId)) : [];
    if (!lead || !bill) return review("The booking or bill no longer exists.");
    if (lead.jobStatus === "COMPLETED" || bill.paidAt) return review("The bill was already paid another way (for example, cash to the technician).");
    if (order.status === "STALE" || bill.totalPaise !== order.amountPaise) {
      return review(`The bill changed to ${fmtMoney(bill.totalPaise)} while the customer was paying ${fmtMoney(order.amountPaise)}.`);
    }

    const done = await recordPaymentInTx(tx, lead.id, { method: "IN_APP", reference: providerPaymentId }, { customer: true }, commissionPercent);
    await tx.update(paymentOrders).set({ status: "PAID", providerPaymentId, paidAt: new Date(), updatedAt: new Date() }).where(eq(paymentOrders.id, order.id));
    if (done.vendorId) {
      const [svc] = await tx.select({ name: services.name }).from(services).where(eq(services.id, done.serviceId));
      await queueAlert(tx, { vendorId: done.vendorId, kind: "CUSTOMER_PAID", data: { amount: fmtMoney(done.totalPaise), service: svc?.name ?? "" }, leadId: lead.id });
    }
    return { result: "PAID" as const };
  });
  if (out.result === "PAID") kickDelivery();
  if (out.result === "NEEDS_REVIEW") logger.warn({ providerOrderId, via }, "Online payment received but not applied: needs review in Center");
  return out.result;
}

/** Opens a payment for the customer's unpaid AMC plan (its price at purchase). */
export async function startAmcCheckout(contractId: string, phone: string): Promise<CheckoutStart> {
  const [row] = await db
    .select({ c: amcContracts, customerName: customers.name })
    .from(amcContracts)
    .innerJoin(customers, eq(customers.id, amcContracts.customerId))
    .where(and(eq(amcContracts.id, contractId), eq(customers.phone, phone)));
  if (!row) throw notFound("We couldn't find this plan.");
  if (!paymentsEnabled()) throw conflict("Online payment isn't available yet. Please call us to buy this plan.");
  if (row.c.status !== "PENDING_PAYMENT") throw conflict("This plan is already paid.");
  const provider = paymentProvider();
  const [open] = await db
    .select()
    .from(paymentOrders)
    .where(and(eq(paymentOrders.amcContractId, contractId), eq(paymentOrders.status, "CREATED"), eq(paymentOrders.amountPaise, row.c.pricePaise), eq(paymentOrders.provider, provider)))
    .orderBy(desc(paymentOrders.createdAt))
    .limit(1);
  let orderId = open?.providerOrderId;
  if (!orderId) {
    orderId = await createProviderOrder({ amountPaise: row.c.pricePaise, receipt: `amc_${contractId.slice(0, 8)}_${Date.now().toString(36)}`, notes: { amcContractId: contractId } });
    await db.insert(paymentOrders).values({ amcContractId: contractId, amountPaise: row.c.pricePaise, provider, providerOrderId: orderId });
  }
  return {
    provider,
    keyId: provider === "razorpay" ? (env.RAZORPAY_KEY_ID ?? null) : null,
    orderId,
    amountPaise: row.c.pricePaise,
    currency: "INR",
    description: `${row.c.planName} (AMC)`,
    prefill: { name: row.customerName, contact: phone },
  };
}

/** A payment the provider says failed: noted on the order; the customer can try again. */
export async function markFailed(providerOrderId: string) {
  await db
    .update(paymentOrders)
    .set({ status: "FAILED" as OnlinePaymentStatus, updatedAt: new Date() })
    .where(and(eq(paymentOrders.providerOrderId, providerOrderId), eq(paymentOrders.status, "CREATED")));
}

/** For Center's lead page and the customer's "we'll contact you" notice. Only windows that led somewhere. */
export async function onlinePaymentsFor(leadId: string): Promise<OnlinePaymentRow[]> {
  const rows = await db.select().from(paymentOrders).where(eq(paymentOrders.leadId, leadId)).orderBy(desc(paymentOrders.createdAt));
  return rows
    .filter((r) => r.status !== "CREATED" && r.status !== "STALE")
    .map((r) => ({ amountPaise: r.amountPaise, status: r.status as OnlinePaymentStatus, provider: r.provider, providerPaymentId: r.providerPaymentId, reviewReason: r.reviewReason, createdAt: iso(r.createdAt)! }));
}

export function assertOwnOrder(orderLeadId: string | null | undefined, leadId: string) {
  if (orderLeadId !== leadId) throw new AppError(404, "NOT_FOUND", "We couldn't find this payment.");
}

/** Opens a payment for the customer's unpaid store order (its total when it was made). */
export async function startStoreCheckout(orderId: string, phone: string): Promise<CheckoutStart> {
  const [row] = await db
    .select({ o: storeOrders, customerName: customers.name })
    .from(storeOrders)
    .innerJoin(customers, eq(customers.id, storeOrders.customerId))
    .where(and(eq(storeOrders.id, orderId), eq(customers.phone, phone)));
  if (!row) throw notFound("We couldn't find this order.");
  if (!paymentsEnabled()) throw conflict("Online payment isn't available yet, so the store can't take orders right now.");
  if (row.o.status !== "PENDING_PAYMENT") throw conflict(row.o.status === "CANCELLED" ? "This order was cancelled." : "This order is already paid.");
  const provider = paymentProvider();
  const [open] = await db
    .select()
    .from(paymentOrders)
    .where(and(eq(paymentOrders.storeOrderId, orderId), eq(paymentOrders.status, "CREATED"), eq(paymentOrders.amountPaise, row.o.totalPaise), eq(paymentOrders.provider, provider)))
    .orderBy(desc(paymentOrders.createdAt))
    .limit(1);
  let providerOrderId = open?.providerOrderId;
  if (!providerOrderId) {
    providerOrderId = await createProviderOrder({ amountPaise: row.o.totalPaise, receipt: `store_${orderId.slice(0, 8)}_${Date.now().toString(36)}`, notes: { storeOrderId: orderId } });
    await db.insert(paymentOrders).values({ storeOrderId: orderId, amountPaise: row.o.totalPaise, provider, providerOrderId });
  }
  return {
    provider,
    keyId: provider === "razorpay" ? (env.RAZORPAY_KEY_ID ?? null) : null,
    orderId: providerOrderId,
    amountPaise: row.o.totalPaise,
    currency: "INR",
    description: "GizmoCare Store order",
    prefill: { name: row.o.shipName, contact: phone },
  };
}
