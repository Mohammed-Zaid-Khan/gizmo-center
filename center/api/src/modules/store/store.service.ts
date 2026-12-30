import { and, asc, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import {
  storeOrderRef,
  storeShipping,
  STORE_IMAGE_MAX_BYTES,
  STORE_IMAGE_TYPES,
  STORE_ORDER_MOVES,
  type CustomerStoreOrder,
  type PublicStoreProduct,
  type StoreCategory,
  type StoreConfig,
  type StoreOrderCreateInput,
  type StoreOrderRow,
  type StoreOrderStatus,
  type StoreOrderStatusInput,
  type StoreProductInput,
  type StoreProductRow,
  STORE_LOW_STOCK,
  type StoreSummary,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { customers, services, storeOrderItems, storeOrders, storeProducts } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { AppError, badRequest, conflict, notFound } from "../../lib/errors.js";
import { sniffType, stripMetadata } from "../../lib/files.js";
import { iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";
import { getSettings } from "../../lib/settings.js";
import { storage } from "../../lib/storage.js";

/**
 * The GizmoCare store (customer Step 5): products the team adds in Center, orders customers pay for online,
 * then packed / shipped (courier + tracking entered by the team) / delivered. Stock goes down only when
 * the payment is confirmed (payments.service → markOrderPaid), with the product rows locked.
 */

export async function storeConfig(): Promise<StoreConfig> {
  const s = await getSettings();
  return { shippingPaise: s.storeShippingPaise, freeShippingAbovePaise: s.storeFreeShippingAbovePaise };
}

/* ---------- products ---------- */

const soldSql = sql<number>`(select coalesce(sum(i.quantity), 0) from ${storeOrderItems} i join ${storeOrders} o on o.id = i.order_id where i.product_id = ${storeProducts.id} and o.status not in ('PENDING_PAYMENT', 'CANCELLED'))::int`;

const productSelect = () =>
  db.select({ p: storeProducts, serviceCode: services.code, sold: soldSql }).from(storeProducts).leftJoin(services, eq(services.id, storeProducts.serviceId));
type ProductSel = Awaited<ReturnType<ReturnType<typeof productSelect>["execute"]>>[number];

const toProduct = (r: ProductSel): StoreProductRow => ({
  id: r.p.id,
  name: r.p.name,
  category: r.p.category as StoreCategory,
  serviceId: r.p.serviceId,
  serviceCode: r.serviceCode ?? null,
  description: r.p.description,
  pricePaise: r.p.pricePaise,
  mrpPaise: r.p.mrpPaise,
  partQuality: r.p.partQuality,
  warrantyDays: r.p.warrantyDays,
  stockQty: r.p.stockQty,
  hasImage: Boolean(r.p.imageKey),
  imageVersion: r.p.imageKey ? r.p.imageKey.slice(-8) : null,
  isActive: r.p.isActive,
  soldQty: r.sold,
});

const toPublic = (r: ProductSel): PublicStoreProduct => {
  const { stockQty, soldQty: _s, isActive: _a, serviceId: _id, ...rest } = toProduct(r);
  return { ...rest, inStock: stockQty > 0, fewLeft: stockQty > 0 && stockQty <= 3 ? stockQty : null };
};

export async function listProducts(): Promise<StoreProductRow[]> {
  return (await productSelect().orderBy(asc(storeProducts.name))).map(toProduct);
}

export async function publicProducts(q: { category?: StoreCategory; search?: string }): Promise<PublicStoreProduct[]> {
  const where: SQL[] = [eq(storeProducts.isActive, true)];
  if (q.category) where.push(eq(storeProducts.category, q.category));
  if (q.search) where.push(or(ilike(storeProducts.name, `%${q.search}%`), ilike(storeProducts.description, `%${q.search}%`))!);
  const rows = await productSelect()
    .where(and(...where))
    .orderBy(sql`${storeProducts.stockQty} = 0`, asc(storeProducts.name));
  return rows.map(toPublic);
}

export async function publicProduct(id: string): Promise<PublicStoreProduct> {
  const [r] = await productSelect().where(and(eq(storeProducts.id, id), eq(storeProducts.isActive, true)));
  if (!r) throw notFound("This product isn't available.");
  return toPublic(r);
}

export async function saveProduct(id: string | null, input: StoreProductInput, staffId?: string): Promise<string> {
  if (input.serviceId) {
    const [s] = await db.select({ id: services.id }).from(services).where(eq(services.id, input.serviceId));
    if (!s) throw badRequest("Some fields are not valid", { serviceId: ["This service doesn't exist"] });
  }
  if (id) {
    const [before] = await db.select({ stockQty: storeProducts.stockQty }).from(storeProducts).where(eq(storeProducts.id, id));
    if (!before) throw notFound("Product not found");
    await db.update(storeProducts).set({ ...input, updatedAt: new Date() }).where(eq(storeProducts.id, id));
    await audit(db, { staffId, entity: "store_product", entityId: id, action: "update", data: { ...input, stockBefore: before.stockQty } });
    return id;
  }
  const [p] = await db.insert(storeProducts).values(input).returning({ id: storeProducts.id });
  await audit(db, { staffId, entity: "store_product", entityId: p!.id, action: "create", data: input });
  return p!.id;
}

/** The photo is the request body (like vendor documents): type read from the bytes, metadata removed. */
export async function saveProductImage(id: string, body: unknown, staffId?: string) {
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest("Choose a photo to upload.");
  if (body.length > STORE_IMAGE_MAX_BYTES) throw new AppError(413, "TOO_LARGE", "The photo is too big. Use one under 3 MB.");
  const type = sniffType(body);
  if (!type || !(STORE_IMAGE_TYPES as readonly string[]).includes(type)) throw badRequest("Upload a photo (JPG, PNG or WebP).");
  const [p] = await db.select({ imageKey: storeProducts.imageKey }).from(storeProducts).where(eq(storeProducts.id, id));
  if (!p) throw notFound("Product not found");
  const key = storage.newKey("store-products");
  await storage.put(key, stripMetadata(body, type));
  await db.update(storeProducts).set({ imageKey: key, imageType: type, updatedAt: new Date() }).where(eq(storeProducts.id, id));
  if (p.imageKey) await storage.remove(p.imageKey);
  await audit(db, { staffId, entity: "store_product", entityId: id, action: "image", data: { type, sizeBytes: body.length } });
}

export async function productImage(id: string): Promise<{ data: Buffer; type: string } | null> {
  const [p] = await db.select({ key: storeProducts.imageKey, type: storeProducts.imageType, active: storeProducts.isActive }).from(storeProducts).where(eq(storeProducts.id, id));
  if (!p?.key || !p.type) return null;
  const data = await storage.get(p.key);
  return data ? { data, type: p.type } : null;
}

/* ---------- orders ---------- */

async function itemsFor(orderIds: string[]) {
  if (!orderIds.length) return new Map<string, StoreOrderRow["items"]>();
  const rows = await db.select().from(storeOrderItems).where(inArray(storeOrderItems.orderId, orderIds)).orderBy(asc(storeOrderItems.position));
  const map = new Map<string, StoreOrderRow["items"]>();
  for (const r of rows) {
    const list = map.get(r.orderId) ?? [];
    list.push({ productId: r.productId, name: r.name, pricePaise: r.pricePaise, quantity: r.quantity, lineTotalPaise: r.lineTotalPaise, partQuality: r.partQuality, warrantyDays: r.warrantyDays });
    map.set(r.orderId, list);
  }
  return map;
}

type OrderSel = { o: typeof storeOrders.$inferSelect; phone: string };
const toOrder = (r: OrderSel, items: StoreOrderRow["items"]): StoreOrderRow => ({
  id: r.o.id,
  ref: storeOrderRef(r.o.id),
  status: r.o.status as StoreOrderStatus,
  items,
  itemsTotalPaise: r.o.itemsTotalPaise,
  shippingPaise: r.o.shippingPaise,
  totalPaise: r.o.totalPaise,
  shipping: { name: r.o.shipName, phone: r.o.shipPhone, addressLine: r.o.addressLine, city: r.o.city, state: r.o.state, pincode: r.o.pincode },
  customerPhone: r.phone,
  courierName: r.o.courierName,
  trackingNumber: r.o.trackingNumber,
  trackingUrl: r.o.trackingUrl,
  paymentReference: r.o.paymentReference,
  cancelReason: r.o.cancelReason,
  createdAt: iso(r.o.createdAt)!,
  paidAt: iso(r.o.paidAt),
  shippedAt: iso(r.o.shippedAt),
  deliveredAt: iso(r.o.deliveredAt),
});

const orderSelect = () => db.select({ o: storeOrders, phone: customers.phone }).from(storeOrders).innerJoin(customers, eq(customers.id, storeOrders.customerId));

async function withItems(rows: OrderSel[]) {
  const items = await itemsFor(rows.map((r) => r.o.id));
  return rows.map((r) => toOrder(r, items.get(r.o.id) ?? []));
}

export async function listOrders(q: { status?: StoreOrderStatus | "all" | "open"; search?: string }): Promise<StoreOrderRow[]> {
  const where: SQL[] = [];
  if (q.status === "open") where.push(inArray(storeOrders.status, ["PAID", "PACKED"]));
  else if (q.status && q.status !== "all") where.push(eq(storeOrders.status, q.status));
  if (q.search) where.push(or(ilike(storeOrders.shipName, `%${q.search}%`), ilike(customers.phone, `%${q.search.replace(/\D/g, "")}%`), ilike(storeOrders.pincode, `%${q.search}%`))!);
  const rows = await orderSelect()
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(storeOrders.createdAt))
    .limit(200);
  return withItems(rows);
}

/** Numbers for the Store cards. The month runs on India time; sales count paid orders that weren't cancelled. */
export async function storeSummary(): Promise<StoreSummary> {
  const [o] = await db.execute<{ toShip: number; inTransit: number; awaitingPayment: number; salesMonthPaise: number; ordersMonth: number }>(sql`
    select
      count(*) filter (where status in ('PAID', 'PACKED'))::int as "toShip",
      count(*) filter (where status = 'SHIPPED')::int as "inTransit",
      count(*) filter (where status = 'PENDING_PAYMENT')::int as "awaitingPayment",
      coalesce(sum(total_paise) filter (where paid_at is not null and status <> 'CANCELLED' and paid_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), 0)::int as "salesMonthPaise",
      count(*) filter (where paid_at is not null and status <> 'CANCELLED' and paid_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int as "ordersMonth"
    from ${storeOrders}`).then((r) => r.rows);
  const [p] = await db.execute<{ lowStock: number; outOfStock: number }>(sql`
    select
      count(*) filter (where stock_qty > 0 and stock_qty <= ${STORE_LOW_STOCK})::int as "lowStock",
      count(*) filter (where stock_qty = 0)::int as "outOfStock"
    from ${storeProducts} where is_active`).then((r) => r.rows);
  return { toShip: o?.toShip ?? 0, inTransit: o?.inTransit ?? 0, awaitingPayment: o?.awaitingPayment ?? 0, salesMonthPaise: o?.salesMonthPaise ?? 0, ordersMonth: o?.ordersMonth ?? 0, lowStock: p?.lowStock ?? 0, outOfStock: p?.outOfStock ?? 0 };
}

export async function getOrder(id: string): Promise<StoreOrderRow> {
  const [r] = await orderSelect().where(eq(storeOrders.id, id));
  if (!r) throw notFound("Order not found");
  return (await withItems([r]))[0]!;
}

const forCustomer = ({ paymentReference: _r, customerPhone: _p, ...o }: StoreOrderRow): CustomerStoreOrder => o;

/** The customer's orders: everything paid or later, plus unpaid ones from the last day (they can still pay). */
export async function customerOrders(phone: string): Promise<CustomerStoreOrder[]> {
  const rows = await orderSelect()
    .where(and(eq(customers.phone, phone), or(ne(storeOrders.status, "PENDING_PAYMENT"), sql`${storeOrders.createdAt} > now() - interval '1 day'`)))
    .orderBy(desc(storeOrders.createdAt))
    .limit(50);
  return (await withItems(rows)).map(forCustomer);
}

export async function customerOrder(phone: string, id: string): Promise<CustomerStoreOrder> {
  const [r] = await orderSelect().where(and(eq(storeOrders.id, id), eq(customers.phone, phone)));
  if (!r) throw notFound("We couldn't find this order.");
  return forCustomer((await withItems([r]))[0]!);
}

/**
 * Makes an unpaid order from the cart. Prices come from the database (never from the browser); items
 * that are off sale or don't have enough stock are refused with a clear message.
 */
export async function createOrder(phone: string, input: StoreOrderCreateInput): Promise<string> {
  const qty = new Map<string, number>();
  for (const i of input.items) qty.set(i.productId, (qty.get(i.productId) ?? 0) + i.quantity);
  const cfg = await storeConfig();
  return db.transaction(async (tx) => {
    const products = await tx.select().from(storeProducts).where(inArray(storeProducts.id, [...qty.keys()]));
    const byId = new Map(products.map((p) => [p.id, p]));
    const lines = [...qty.entries()].map(([productId, quantity], position) => {
      const p = byId.get(productId);
      if (!p || !p.isActive) throw conflict("Something in your cart isn't sold any more. Remove it and try again.");
      if (p.stockQty < quantity) throw conflict(p.stockQty === 0 ? `${p.name} is out of stock.` : `Only ${p.stockQty} left of ${p.name}.`);
      return { productId, name: p.name, pricePaise: p.pricePaise, quantity, lineTotalPaise: p.pricePaise * quantity, partQuality: p.partQuality, warrantyDays: p.warrantyDays, position };
    });
    const itemsTotalPaise = lines.reduce((a, l) => a + l.lineTotalPaise, 0);
    const shippingPaise = storeShipping(itemsTotalPaise, cfg);
    let [customer] = await tx.select().from(customers).where(eq(customers.phone, phone));
    if (!customer) [customer] = await tx.insert(customers).values({ phone, name: input.shipping.name }).returning();
    const s = input.shipping;
    const [order] = await tx
      .insert(storeOrders)
      .values({ customerId: customer!.id, itemsTotalPaise, shippingPaise, totalPaise: itemsTotalPaise + shippingPaise, shipName: s.name, shipPhone: s.phone, addressLine: s.addressLine, city: s.city, state: s.state, pincode: s.pincode })
      .returning({ id: storeOrders.id });
    await tx.insert(storeOrderItems).values(lines.map((l) => ({ ...l, orderId: order!.id })));
    return order!.id;
  });
}

/**
 * Called by payments.service inside its transaction, with the order row already locked.
 * Locks the products (in id order, so two orders can't deadlock) and takes the stock.
 * Returns a reason when it can't (sold out meanwhile): the payment then goes to review for a refund.
 */
export async function markOrderPaid(tx: Tx, order: typeof storeOrders.$inferSelect, providerPaymentId: string): Promise<string | null> {
  const items = await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, order.id));
  const ids = [...new Set(items.map((i) => i.productId))].sort();
  const products = await tx.select().from(storeProducts).where(inArray(storeProducts.id, ids)).orderBy(asc(storeProducts.id)).for("update");
  const stock = new Map(products.map((p) => [p.id, p.stockQty]));
  for (const i of items) {
    if ((stock.get(i.productId) ?? 0) < i.quantity) return `${i.name} sold out while the customer was paying.`;
    stock.set(i.productId, stock.get(i.productId)! - i.quantity);
  }
  for (const [id, left] of stock) await tx.update(storeProducts).set({ stockQty: left, updatedAt: new Date() }).where(eq(storeProducts.id, id));
  await tx.update(storeOrders).set({ status: "PAID", paidAt: new Date(), paymentReference: providerPaymentId, updatedAt: new Date() }).where(eq(storeOrders.id, order.id));
  await audit(tx, { entity: "store_order", entityId: order.id, action: "paid_online", data: { providerPaymentId, totalPaise: order.totalPaise } });
  return null;
}

/** Packed → shipped (courier and tracking number needed) → delivered. */
export async function moveOrder(id: string, input: StoreOrderStatusInput, staffId?: string) {
  await db.transaction(async (tx) => {
    const [o] = await tx.select().from(storeOrders).where(eq(storeOrders.id, id)).for("update");
    if (!o) throw notFound("Order not found");
    const allowed = STORE_ORDER_MOVES[o.status as StoreOrderStatus] ?? [];
    if (!allowed.includes(input.to)) throw conflict(`This order is ${o.status.toLowerCase().replace("_", " ")}; it can't be marked ${input.to.toLowerCase()}.`);
    const now = new Date();
    if (input.to === "SHIPPED") {
      if (!input.courierName || !input.trackingNumber) {
        throw badRequest("Some fields are not valid", {
          ...(input.courierName ? {} : { courierName: ["Enter the courier"] }),
          ...(input.trackingNumber ? {} : { trackingNumber: ["Enter the tracking number"] }),
        });
      }
      await tx
        .update(storeOrders)
        .set({ status: "SHIPPED", shippedAt: now, packedAt: o.packedAt ?? now, courierName: input.courierName, trackingNumber: input.trackingNumber, trackingUrl: input.trackingUrl ?? null, updatedAt: now })
        .where(eq(storeOrders.id, id));
    } else if (input.to === "PACKED") {
      await tx.update(storeOrders).set({ status: "PACKED", packedAt: now, updatedAt: now }).where(eq(storeOrders.id, id));
    } else {
      await tx.update(storeOrders).set({ status: "DELIVERED", deliveredAt: now, updatedAt: now }).where(eq(storeOrders.id, id));
    }
    await audit(tx, { staffId, entity: "store_order", entityId: id, action: `status_${input.to.toLowerCase()}`, data: input });
  });
}

/** Cancels an order before it's shipped. A paid order's stock goes back; the refund is done in the payment dashboard. */
export async function cancelOrder(id: string, reason: string, staffId?: string) {
  await db.transaction(async (tx) => {
    const [o] = await tx.select().from(storeOrders).where(eq(storeOrders.id, id)).for("update");
    if (!o) throw notFound("Order not found");
    if (!["PENDING_PAYMENT", "PAID", "PACKED"].includes(o.status)) throw conflict("Shipped or finished orders can't be cancelled here.");
    if (o.status !== "PENDING_PAYMENT") {
      const items = await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, id));
      for (const i of [...items].sort((a, b) => a.productId.localeCompare(b.productId))) {
        await tx
          .update(storeProducts)
          .set({ stockQty: sql`${storeProducts.stockQty} + ${i.quantity}`, updatedAt: new Date() })
          .where(eq(storeProducts.id, i.productId));
      }
    }
    await tx.update(storeOrders).set({ status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(storeOrders.id, id));
    await audit(tx, { staffId, entity: "store_order", entityId: id, action: "cancel", data: { reason, wasPaid: o.status !== "PENDING_PAYMENT" } });
  });
}
