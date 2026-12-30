import { Router } from "express";
import { z } from "zod";
import {
  AMC_CONTRACT_STATUSES,
  amcActivateSchema,
  amcCancelSchema,
  amcPlanSchema,
  amcSellSchema,
  amcVisitSchema,
  customerAmcBuySchema,
  EDITOR_ROLES,
  paymentVerifySchema,
  testPaymentSchema,
  type AmcPlanInput,
  type AmcSellInput,
  type AmcVisitInput,
  type CustomerAmcBuyInput,
  type PaymentVerifyInput,
} from "@gizmocare/shared";
import { eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { paymentOrders } from "../../db/schema.js";
import { AppError } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { checkoutSignatureOk, makeTestPayment } from "../../lib/payments.js";
import { requireCustomer } from "../../middleware/customerAuth.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { applyPayment, markFailed, startAmcCheckout } from "../payments/payments.service.js";
import {
  activateOffline,
  bookAmcVisit,
  cancelContract,
  createPlan,
  customerContracts,
  customerStartPurchase,
  getContract,
  listContracts,
  listPlans,
  publicPlans,
  staffSell,
  updatePlan,
} from "./amc.service.js";

const editors = requireRole(...EDITOR_ROLES);

/* ---------- Center: plans ---------- */

export const amcPlansRouter = Router();
amcPlansRouter.use(requireStaff);
amcPlansRouter.get("/", async (_req, res) => {
  res.json({ plans: await listPlans() });
});
amcPlansRouter.post("/", editors, validate({ body: amcPlanSchema }), async (_req, res) => {
  await createPlan(res.locals.body as AmcPlanInput, res.locals.staff?.id);
  res.status(201).json({ plans: await listPlans() });
});
amcPlansRouter.patch("/:id", editors, validate({ body: amcPlanSchema }), async (req, res) => {
  await updatePlan(idParam(req), res.locals.body as AmcPlanInput, res.locals.staff?.id);
  res.json({ plans: await listPlans() });
});

/* ---------- Center: customers' plans ---------- */

export const amcContractsRouter = Router();
amcContractsRouter.use(requireStaff);
amcContractsRouter.get("/", validate({ query: z.object({ status: z.enum([...AMC_CONTRACT_STATUSES, "all"]).default("all"), q: z.string().trim().max(80).optional() }) }), async (_req, res) => {
  const { status, q } = res.locals.query as { status: (typeof AMC_CONTRACT_STATUSES)[number] | "all"; q?: string };
  res.json({ contracts: await listContracts({ status, search: q }) });
});
amcContractsRouter.get("/:id", async (req, res) => {
  res.json({ contract: await getContract(idParam(req)) });
});
/** Sold on a phone call, paid to GizmoCare directly. */
amcContractsRouter.post("/", editors, validate({ body: amcSellSchema }), async (_req, res) => {
  const id = await staffSell(res.locals.body as AmcSellInput, res.locals.staff?.id);
  res.status(201).json({ contract: await getContract(id) });
});
amcContractsRouter.post("/:id/activate", editors, validate({ body: amcActivateSchema }), async (req, res) => {
  const id = idParam(req);
  await activateOffline(id, (res.locals.body as { reference: string }).reference, res.locals.staff?.id);
  res.json({ contract: await getContract(id) });
});
amcContractsRouter.post("/:id/cancel", editors, validate({ body: amcCancelSchema }), async (req, res) => {
  const id = idParam(req);
  await cancelContract(id, (res.locals.body as { reason: string }).reason, res.locals.staff?.id);
  res.json({ contract: await getContract(id) });
});

/* ---------- public + customer ---------- */

export const publicAmcRouter = Router();
publicAmcRouter.get("/", async (_req, res) => {
  res.set("Cache-Control", "public, max-age=60");
  res.json({ plans: await publicPlans() });
});

export const customerAmcRouter = Router();
customerAmcRouter.use(requireCustomer);

customerAmcRouter.get("/", async (_req, res) => {
  res.json({ contracts: await customerContracts(res.locals.customerPhone!) });
});

/** Starts buying a plan: saves the details (unpaid) and opens the payment. */
customerAmcRouter.post("/", validate({ body: customerAmcBuySchema }), async (_req, res) => {
  const phone = res.locals.customerPhone!;
  const contractId = await customerStartPurchase(phone, res.locals.body as CustomerAmcBuyInput);
  res.status(201).json({ contractId, checkout: await startAmcCheckout(contractId, phone) });
});

customerAmcRouter.post("/:id/pay", async (req, res) => {
  res.json({ checkout: await startAmcCheckout(idParam(req), res.locals.customerPhone!) });
});

async function ownAmcOrder(phone: string, contractId: string, orderId: string) {
  const mine = (await customerContracts(phone)).some((c) => c.id === contractId);
  const [order] = await db.select({ amcContractId: paymentOrders.amcContractId }).from(paymentOrders).where(eq(paymentOrders.providerOrderId, orderId));
  if (!mine || order?.amcContractId !== contractId) throw new AppError(404, "NOT_FOUND", "We couldn't find this payment.");
}

customerAmcRouter.post("/:id/pay/verify", validate({ body: paymentVerifySchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, paymentId, signature } = res.locals.body as PaymentVerifyInput;
  await ownAmcOrder(phone, id, orderId);
  if (!checkoutSignatureOk(orderId, paymentId, signature)) throw new AppError(400, "BAD_SIGNATURE", "We couldn't confirm this payment. If money was taken, it will be checked and refunded or applied automatically.");
  const result = await applyPayment(orderId, paymentId, "checkout");
  res.json({ result, contracts: await customerContracts(phone) });
});

customerAmcRouter.post("/:id/pay/test-complete", validate({ body: testPaymentSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, outcome } = res.locals.body as { orderId: string; outcome: "success" | "fail" };
  const payment = makeTestPayment(orderId);
  await ownAmcOrder(phone, id, orderId);
  if (outcome === "fail") {
    await markFailed(orderId);
    res.json({ result: "FAILED", contracts: await customerContracts(phone) });
    return;
  }
  const result = await applyPayment(orderId, payment.paymentId, "checkout");
  res.json({ result, contracts: await customerContracts(phone) });
});

/** Books one of the plan's service visits. */
customerAmcRouter.post("/:id/visits", validate({ body: amcVisitSchema }), async (req, res) => {
  const phone = res.locals.customerPhone!;
  const leadId = await bookAmcVisit(phone, idParam(req), res.locals.body as AmcVisitInput);
  res.status(201).json({ bookingId: leadId, contracts: await customerContracts(phone) });
});
