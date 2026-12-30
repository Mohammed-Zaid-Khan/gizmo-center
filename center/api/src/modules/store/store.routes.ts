import express, { Router } from "express";
import { z } from "zod";
import {
  EDITOR_ROLES,
  paymentVerifySchema,
  STORE_CATEGORIES,
  STORE_IMAGE_MAX_BYTES,
  STORE_IMAGE_TYPES,
  STORE_ORDER_STATUSES,
  storeOrderCreateSchema,
  storeOrderStatusSchema,
  storeProductSchema,
  testPaymentSchema,
  type PaymentVerifyInput,
  type StoreCategory,
  type StoreOrderCreateInput,
  type StoreOrderStatus,
  type StoreOrderStatusInput,
  type StoreProductInput,
} from "@gizmocare/shared";
import { eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { paymentOrders } from "../../db/schema.js";
import { AppError, notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { checkoutSignatureOk, makeTestPayment } from "../../lib/payments.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { requireCustomer } from "../../middleware/customerAuth.js";
import { validate } from "../../middleware/validate.js";
import { applyPayment, markFailed, startStoreCheckout } from "../payments/payments.service.js";
import {
  cancelOrder,
  createOrder,
  customerOrder,
  customerOrders,
  getOrder,
  listOrders,
  listProducts,
  moveOrder,
  productImage,
  publicProduct,
  publicProducts,
  saveProduct,
  saveProductImage,
  storeConfig,
  storeSummary,
} from "./store.service.js";

const editors = requireRole(...EDITOR_ROLES);

/* ---------- Center: products ---------- */

export const storeProductsRouter = Router();
storeProductsRouter.use(requireStaff);
storeProductsRouter.get("/", async (_req, res) => {
  res.json({ products: await listProducts() });
});
storeProductsRouter.post("/", editors, validate({ body: storeProductSchema }), async (_req, res) => {
  const id = await saveProduct(null, res.locals.body as StoreProductInput, res.locals.staff?.id);
  res.status(201).json({ id, products: await listProducts() });
});
storeProductsRouter.patch("/:id", editors, validate({ body: storeProductSchema }), async (req, res) => {
  await saveProduct(idParam(req), res.locals.body as StoreProductInput, res.locals.staff?.id);
  res.json({ products: await listProducts() });
});
/** The photo itself is the body (Content-Type image/jpeg, png or webp), like vendor documents. */
storeProductsRouter.put("/:id/image", editors, express.raw({ type: [...STORE_IMAGE_TYPES], limit: STORE_IMAGE_MAX_BYTES + 1024 }), async (req, res) => {
  await saveProductImage(idParam(req), req.body, res.locals.staff?.id);
  res.json({ products: await listProducts() });
});

/* ---------- Center: orders ---------- */

export const storeOrdersRouter = Router();
storeOrdersRouter.use(requireStaff);
storeOrdersRouter.get(
  "/",
  validate({ query: z.object({ status: z.enum([...STORE_ORDER_STATUSES, "all", "open"]).default("open"), q: z.string().trim().max(80).optional() }) }),
  async (_req, res) => {
    const { status, q } = res.locals.query as { status: StoreOrderStatus | "all" | "open"; q?: string };
    res.json({ orders: await listOrders({ status, search: q }) });
  },
);
storeOrdersRouter.get("/summary", async (_req, res) => {
  res.json({ summary: await storeSummary() });
});
storeOrdersRouter.get("/:id", async (req, res) => {
  res.json({ order: await getOrder(idParam(req)) });
});
// packing and shipping is everyday work: any staff member can do it
storeOrdersRouter.post("/:id/status", validate({ body: storeOrderStatusSchema }), async (req, res) => {
  const id = idParam(req);
  await moveOrder(id, res.locals.body as StoreOrderStatusInput, res.locals.staff?.id);
  res.json({ order: await getOrder(id) });
});
storeOrdersRouter.post("/:id/cancel", editors, validate({ body: z.object({ reason: z.string().trim().min(3, "Say why").max(500) }) }), async (req, res) => {
  const id = idParam(req);
  await cancelOrder(id, (res.locals.body as { reason: string }).reason, res.locals.staff?.id);
  res.json({ order: await getOrder(id) });
});

/* ---------- public ---------- */

export const publicStoreRouter = Router();
publicStoreRouter.get("/products", validate({ query: z.object({ category: z.enum(STORE_CATEGORIES).optional(), q: z.string().trim().max(80).optional() }) }), async (_req, res) => {
  const { category, q } = res.locals.query as { category?: StoreCategory; q?: string };
  const [products, config] = await Promise.all([publicProducts({ category, search: q }), storeConfig()]);
  res.set("Cache-Control", "public, max-age=30");
  res.json({ products, config });
});
publicStoreRouter.get("/products/:id", async (req, res) => {
  const [product, config] = await Promise.all([publicProduct(idParam(req)), storeConfig()]);
  res.json({ product, config });
});
publicStoreRouter.get("/products/:id/image", async (req, res) => {
  const img = await productImage(idParam(req));
  if (!img) throw notFound("No photo");
  // the site adds ?v=<version> to the address, so a new photo gets a new address: safe to cache for a day
  res.set({ "content-type": img.type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'", "cross-origin-resource-policy": "cross-origin" });
  res.send(img.data);
});

/* ---------- customer ---------- */

export const customerStoreRouter = Router();
customerStoreRouter.use(requireCustomer);

customerStoreRouter.get("/orders", async (_req, res) => {
  res.json({ orders: await customerOrders(res.locals.customerPhone!) });
});
customerStoreRouter.get("/orders/:id", async (req, res) => {
  res.json({ order: await customerOrder(res.locals.customerPhone!, idParam(req)) });
});
/** Makes the order from the cart (prices from the database) and opens the payment. */
customerStoreRouter.post("/orders", validate({ body: storeOrderCreateSchema }), async (_req, res) => {
  const phone = res.locals.customerPhone!;
  const orderId = await createOrder(phone, res.locals.body as StoreOrderCreateInput);
  res.status(201).json({ orderId, checkout: await startStoreCheckout(orderId, phone) });
});
customerStoreRouter.post("/orders/:id/pay", async (req, res) => {
  res.json({ checkout: await startStoreCheckout(idParam(req), res.locals.customerPhone!) });
});

async function ownStoreOrder(phone: string, id: string, providerOrderId: string) {
  await customerOrder(phone, id); // 404 unless it's theirs
  const [o] = await db.select({ storeOrderId: paymentOrders.storeOrderId }).from(paymentOrders).where(eq(paymentOrders.providerOrderId, providerOrderId));
  if (o?.storeOrderId !== id) throw new AppError(404, "NOT_FOUND", "We couldn't find this payment.");
}

customerStoreRouter.post("/orders/:id/pay/verify", validate({ body: paymentVerifySchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, paymentId, signature } = res.locals.body as PaymentVerifyInput;
  await ownStoreOrder(phone, id, orderId);
  if (!checkoutSignatureOk(orderId, paymentId, signature)) throw new AppError(400, "BAD_SIGNATURE", "We couldn't confirm this payment. If money was taken, it will be checked and refunded or applied automatically.");
  const result = await applyPayment(orderId, paymentId, "checkout");
  res.json({ result, order: await customerOrder(phone, id) });
});
customerStoreRouter.post("/orders/:id/pay/test-complete", validate({ body: testPaymentSchema }), async (req, res) => {
  const id = idParam(req);
  const phone = res.locals.customerPhone!;
  const { orderId, outcome } = res.locals.body as { orderId: string; outcome: "success" | "fail" };
  const payment = makeTestPayment(orderId);
  await ownStoreOrder(phone, id, orderId);
  if (outcome === "fail") {
    await markFailed(orderId);
    res.json({ result: "FAILED", order: await customerOrder(phone, id) });
    return;
  }
  const result = await applyPayment(orderId, payment.paymentId, "checkout");
  res.json({ result, order: await customerOrder(phone, id) });
});
