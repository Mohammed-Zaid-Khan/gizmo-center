import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import type { CheckoutStart, CustomerStoreOrder, PublicStoreProduct, StoreProductRow } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { paymentOrders, storeProducts } from "../src/db/schema.js";
import { env } from "../src/lib/env.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
let admin: Agent, agent: Agent, me: Agent, other: Agent;
const p = {} as Record<"charger" | "cable" | "kit" | "hidden", string>;

async function customerLogin(phone: string) {
  await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const a = request.agent(app);
  await a.post("/customer-auth/otp").set(json).send({ phone });
  assert.equal((await a.post("/customer-auth/verify").set(json).send({ phone, code: lastLoggedCode(phone) })).status, 200);
  return a;
}

const product = (over: Record<string, unknown> = {}) => ({
  name: "USB-C charger 20W",
  category: "CHARGERS_CABLES",
  serviceId: ids.services.MOBILE,
  description: "Fast charger for most phones. BIS certified.",
  pricePaise: 89900,
  mrpPaise: 129900,
  partQuality: "COMPATIBLE",
  warrantyDays: 180,
  stockQty: 5,
  ...over,
});
const SHIP = { name: "Asha Kumar", phone: "9886050001", addressLine: "12, 3rd Cross, Jayanagar", city: "Bengaluru", state: "Karnataka", pincode: "560041" };
const stock = async (id: string) => (await db.select({ q: storeProducts.stockQty }).from(storeProducts).where(eq(storeProducts.id, id)))[0]!.q;

async function order(items: { productId: string; quantity: number }[], a = me) {
  return a.post("/customer/store/orders").send({ items, shipping: SHIP });
}
async function payTest(orderId: string, checkout: CheckoutStart, a = me) {
  return a.post(`/customer/store/orders/${orderId}/pay/test-complete`).send({ orderId: checkout.orderId, outcome: "success" });
}

before(async () => {
  await resetDatabase();
  [admin, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("agent@test.local")]);
  [me, other] = [await customerLogin("+919886050001"), await customerLogin("+919886050002")];
  env.PAYMENT_DRIVER = "test";
});
after(() => pool.end());

describe("products in Center", () => {
  it("managers add and edit products; agents only read; prices and MRP are checked", async () => {
    assert.equal((await agent.post("/store-products").send(product())).status, 403);
    const bad = await admin.post("/store-products").send(product({ mrpPaise: 50000, description: "x" }));
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.mrpPaise && bad.body.error.details.description);
    const made = [
      ["charger", product()],
      ["cable", product({ name: "USB-C cable", pricePaise: 39900, mrpPaise: null, stockQty: 2 })],
      ["kit", product({ name: "Screwdriver kit", category: "TOOLS", serviceId: null, partQuality: null, pricePaise: 64900, mrpPaise: null, stockQty: 0 })],
      ["hidden", product({ name: "Old remote", isActive: false })],
    ] as const;
    for (const [k, body] of made) {
      const r = await admin.post("/store-products").send(body);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      p[k] = r.body.id;
    }
    const list = (await agent.get("/store-products")).body.products as StoreProductRow[];
    assert.equal(list.length, 4);
    assert.equal(list.find((x) => x.id === p.charger)!.serviceCode, "MOBILE");
  });

  it("the public store hides products off sale, and shows stock only as in stock / few left / out of stock", async () => {
    const r = await request(app).get("/public/store/products");
    assert.equal(r.status, 200);
    const list = r.body.products as PublicStoreProduct[];
    assert.deepEqual(list.map((x) => x.name), ["USB-C cable", "USB-C charger 20W", "Screwdriver kit"], "in stock first, out of stock last");
    const cable = list.find((x) => x.id === p.cable)!;
    assert.equal(cable.inStock, true);
    assert.equal(cable.fewLeft, 2);
    assert.equal((cable as unknown as { stockQty?: number }).stockQty, undefined, "no stock numbers");
    assert.equal(list.find((x) => x.id === p.kit)!.inStock, false);
    assert.deepEqual(r.body.config, { shippingPaise: 4900, freeShippingAbovePaise: 49900 });
    assert.equal((await request(app).get(`/public/store/products/${p.hidden}`)).status, 404);
    assert.equal((await request(app).get("/public/store/products").query({ category: "TOOLS" })).body.products.length, 1);
  });

  it("product photos: images only, metadata removed, served publicly", async () => {
    const png = fixture("photo-with-text.png");
    const up = await admin.put(`/store-products/${p.charger}/image`).set("content-type", "image/png").send(png);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(up.body.products.find((x: StoreProductRow) => x.id === p.charger).hasImage, true);
    const img = await request(app).get(`/public/store/products/${p.charger}/image`);
    assert.equal(img.status, 200);
    assert.equal(img.headers["content-type"], "image/png");
    assert.match(String(img.headers["cache-control"]), /public/);
    assert.ok(!img.body.toString("latin1").includes("tEXt"), "PNG text chunks removed");
    const pdf = await admin.put(`/store-products/${p.charger}/image`).set("content-type", "image/png").send(fixture("address.pdf"));
    assert.equal(pdf.status, 400);
    assert.equal((await agent.put(`/store-products/${p.charger}/image`).set("content-type", "image/png").send(png)).status, 403);
    assert.equal((await admin.put(`/store-products/${p.charger}/name`).set("content-type", "image/png").send(png)).status, 415, "other uploads still need JSON");
    const pub = (await request(app).get(`/public/store/products/${p.charger}`)).body.product as PublicStoreProduct;
    assert.ok(pub.imageVersion);
  });
});

describe("ordering", () => {
  it("needs a verified number; prices come from the database; delivery charge below ₹499, free above", async () => {
    assert.equal((await request(app).post("/customer/store/orders").set(json).send({ items: [{ productId: p.cable, quantity: 1 }], shipping: SHIP })).status, 401);
    const small = await me.post("/customer/store/orders").send({ items: [{ productId: p.cable, quantity: 1, pricePaise: 1 }], shipping: SHIP });
    assert.equal(small.status, 201, JSON.stringify(small.body));
    assert.equal(small.body.checkout.amountPaise, 39900 + 4900, "₹399 + ₹49 delivery; the browser's price is ignored");
    const big = await order([{ productId: p.charger, quantity: 1 }]);
    assert.equal(big.body.checkout.amountPaise, 89900, "free delivery above ₹499");
  });

  it("refuses bad addresses, empty carts, sold-out and off-sale items, and more than the stock", async () => {
    const badPin = await me.post("/customer/store/orders").send({ items: [{ productId: p.cable, quantity: 1 }], shipping: { ...SHIP, pincode: "012345" } });
    assert.equal(badPin.status, 400);
    assert.ok(badPin.body.error.details["shipping.pincode"]);
    assert.equal((await me.post("/customer/store/orders").send({ items: [], shipping: SHIP })).status, 400);
    const out = await order([{ productId: p.kit, quantity: 1 }]);
    assert.equal(out.status, 409);
    assert.match(out.body.error.message, /out of stock/);
    assert.match((await order([{ productId: p.cable, quantity: 3 }])).body.error.message, /Only 2 left/);
    assert.match((await order([{ productId: p.hidden, quantity: 1 }])).body.error.message, /isn't sold any more/);
  });

  it("paying takes the stock; once only; each customer sees only their own orders", async () => {
    const r = await order([
      { productId: p.charger, quantity: 2 },
      { productId: p.cable, quantity: 1 },
    ]);
    assert.equal(r.status, 201);
    const id = r.body.orderId as string;
    assert.equal(await stock(p.charger), 5, "nothing taken before payment");
    assert.equal((await payTest(id, r.body.checkout, other)).status, 404);
    const paid = await payTest(id, r.body.checkout);
    assert.equal(paid.body.result, "PAID");
    const o = paid.body.order as CustomerStoreOrder;
    assert.equal(o.status, "PAID");
    assert.match(o.ref, /^GCS-[0-9A-F]{6}$/);
    assert.equal(o.totalPaise, 2 * 89900 + 39900);
    assert.deepEqual(o.items.map((i) => [i.name, i.quantity, i.partQuality]), [
      ["USB-C charger 20W", 2, "COMPATIBLE"],
      ["USB-C cable", 1, "COMPATIBLE"],
    ]);
    assert.equal((o as unknown as { paymentReference?: string }).paymentReference, undefined);
    assert.equal(await stock(p.charger), 3);
    assert.equal(await stock(p.cable), 1);
    assert.equal((await payTest(id, r.body.checkout)).body.result, "ALREADY");
    assert.equal(await stock(p.charger), 3, "stock taken once");
    assert.equal((await me.post(`/customer/store/orders/${id}/pay`).send({})).status, 409);
    const mine = (await me.get("/customer/store/orders")).body.orders as CustomerStoreOrder[];
    assert.ok(mine.some((x) => x.id === id));
    assert.equal((await other.get(`/customer/store/orders/${id}`)).status, 404);
    const sold = ((await agent.get("/store-products")).body.products as StoreProductRow[]).find((x) => x.id === p.charger)!;
    assert.equal(sold.soldQty, 2);
  });

  it("sold out while paying: the money goes to the team for a refund, stock never goes below zero", async () => {
    const a = await order([{ productId: p.cable, quantity: 1 }]);
    const b = await order([{ productId: p.cable, quantity: 1 }], other);
    assert.equal((await payTest(a.body.orderId, a.body.checkout)).body.result, "PAID");
    const late = await payTest(b.body.orderId, b.body.checkout, other);
    assert.equal(late.body.result, "NEEDS_REVIEW");
    assert.equal(late.body.order.status, "PENDING_PAYMENT");
    assert.equal(await stock(p.cable), 0);
    const [po] = await db.select().from(paymentOrders).where(eq(paymentOrders.storeOrderId, b.body.orderId));
    assert.match(po!.reviewReason ?? "", /sold out while the customer was paying/);
  });
});

describe("packing and delivery in Center", () => {
  let id: string;
  it("any staff member moves orders on; shipping needs the courier and tracking number; the customer sees it", async () => {
    const r = await order([{ productId: p.charger, quantity: 1 }]);
    id = r.body.orderId;
    assert.equal((await agent.post(`/store-orders/${id}/status`).send({ to: "PACKED" })).status, 409, "not paid yet");
    await payTest(id, r.body.checkout);
    const open = (await agent.get("/store-orders")).body.orders;
    assert.ok(open.some((x: { id: string }) => x.id === id), "paid orders are in the open list");
    assert.equal((await agent.post(`/store-orders/${id}/status`).send({ to: "DELIVERED" })).status, 409, "can't skip shipping");
    assert.equal((await agent.post(`/store-orders/${id}/status`).send({ to: "PACKED" })).status, 200);
    const noTracking = await agent.post(`/store-orders/${id}/status`).send({ to: "SHIPPED" });
    assert.equal(noTracking.status, 400);
    assert.ok(noTracking.body.error.details.courierName && noTracking.body.error.details.trackingNumber);
    const shipped = await agent.post(`/store-orders/${id}/status`).send({ to: "SHIPPED", courierName: "Delhivery", trackingNumber: "DL123456789", trackingUrl: "https://www.delhivery.com/track/package/DL123456789" });
    assert.equal(shipped.status, 200);
    const seen = (await me.get(`/customer/store/orders/${id}`)).body.order as CustomerStoreOrder;
    assert.deepEqual([seen.status, seen.courierName, seen.trackingNumber], ["SHIPPED", "Delhivery", "DL123456789"]);
    assert.equal((await agent.post(`/store-orders/${id}/cancel`).send({ reason: "test" })).status, 403);
    assert.equal((await admin.post(`/store-orders/${id}/cancel`).send({ reason: "Changed mind" })).status, 409, "shipped orders can't be cancelled");
    assert.equal((await agent.post(`/store-orders/${id}/status`).send({ to: "DELIVERED" })).status, 200);
    assert.equal((await me.get(`/customer/store/orders/${id}`)).body.order.status, "DELIVERED");
  });

  it("cancelling a paid order puts the stock back", async () => {
    const before = await stock(p.charger);
    const r = await order([{ productId: p.charger, quantity: 2 }]);
    await payTest(r.body.orderId, r.body.checkout);
    assert.equal(await stock(p.charger), before - 2);
    const c = await admin.post(`/store-orders/${r.body.orderId}/cancel`).send({ reason: "Customer asked to cancel; refund in Razorpay" });
    assert.equal(c.status, 200);
    assert.equal(c.body.order.status, "CANCELLED");
    assert.equal(await stock(p.charger), before);
  });

  it("the delivery charge and free-delivery line are settings", async () => {
    assert.equal((await admin.patch("/settings").send({ storeShippingPaise: 9900, storeFreeShippingAbovePaise: 0 })).status, 200);
    const r = await order([{ productId: p.charger, quantity: 1 }]);
    assert.equal(r.body.checkout.amountPaise, 89900 + 9900, "0 = delivery is never free");
    await admin.patch("/settings").send({ storeShippingPaise: 4900, storeFreeShippingAbovePaise: 49900 });
  });
});
