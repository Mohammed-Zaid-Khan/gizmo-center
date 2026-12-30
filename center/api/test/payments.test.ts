import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import request from "supertest";
import { indiaNow, type CheckoutStart, type CustomerBookingDetail } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { paymentOrders, vendorAlerts } from "../src/db/schema.js";
import { env } from "../src/lib/env.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
let manager: Agent, me: Agent, other: Agent;
let vendorId: string, techId: string;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const hmac = (key: string, msg: string | Buffer) => createHmac("sha256", key).update(msg).digest("hex");

async function customerLogin(phone: string) {
  await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const agent = request.agent(app);
  await agent.post("/customer-auth/otp").set(json).send({ phone });
  assert.equal((await agent.post("/customer-auth/verify").set(json).send({ phone, code: lastLoggedCode(phone) })).status, 200);
  return agent;
}

const BILL = {
  repaired: true,
  warrantyDays: 30,
  items: [
    { kind: "PART", description: "Fan motor", quantity: 1, unitPricePaise: 150000, partQuality: "ORIGINAL" },
    { kind: "LABOUR", description: "Fitting", quantity: 1, unitPricePaise: 50000 },
  ],
}; // ₹2,000

/** A booking by `me`, done by the vendor (or in-house), repaired, with the ₹2,000 bill: ready to pay. */
async function billedBooking(inHouse = false): Promise<string> {
  const r = await me.post("/customer/bookings").send({
    name: "Farah Ali",
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "AC fan not spinning",
    addressLine: "12, Lake Road, HSR Layout",
    requestedDate: day(1),
    timeSlot: "15-18",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.booking.id as string;
  const assign = inHouse ? await manager.post(`/leads/${id}/in-house`).send({ technicianId: techId }) : await manager.post(`/leads/${id}/transfer`).send({ vendorId });
  assert.equal(assign.status, 200, JSON.stringify(assign.body));
  await manager.post(`/leads/${id}/job`).send({ action: "FIXED_ON_SPOT" });
  assert.equal((await manager.put(`/leads/${id}/bill`).send(BILL)).status, 200);
  return id;
}

const start = async (id: string, agent = me) => agent.post(`/customer/bookings/${id}/pay`).send({});
const view = async (id: string) => (await me.get(`/customer/bookings/${id}`)).body.booking as CustomerBookingDetail;

before(async () => {
  await resetDatabase();
  manager = await loginAs("manager@test.local");
  const v = await manager.post("/vendors").send({ businessName: "Cool Air Co", ownerName: "Owner", phone: "+919003000001", type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
  vendorId = v.body.vendor.id;
  await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
  await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
  await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: 1000, note: "test points" });
  techId = (await manager.post("/technicians").send({ name: "Ravi In-house", phone: "9003000077", serviceIds: [ids.services.AC] })).body.technician.id;
  [me, other] = [await customerLogin("+919886030001"), await customerLogin("+919886030002")];
});
beforeEach(() => {
  env.PAYMENT_DRIVER = "test";
});
after(() => pool.end());

describe("when online payment is possible", () => {
  it("only once the bill is ready, only for your own booking, and not when switched off", async () => {
    const r = await me.post("/customer/bookings").send({ name: "Farah Ali", serviceId: ids.services.AC, areaId: ids.areas["HSR Layout"], problemText: "AC noisy", addressLine: "12, Lake Road, HSR Layout", requestedDate: day(1), timeSlot: "15-18" });
    const early = await start(r.body.booking.id);
    assert.equal(early.status, 409);
    assert.match(early.body.error.message, /isn't ready/);
    assert.equal(r.body.booking.canPayOnline, false);

    const id = await billedBooking();
    assert.equal((await view(id)).canPayOnline, true);
    assert.equal((await start(id, other)).status, 404);
    env.PAYMENT_DRIVER = "off";
    assert.equal((await view(id)).canPayOnline, false);
    assert.equal((await start(id)).status, 409);
  });
});

describe("paying online (test mode)", () => {
  it("opens a payment for the exact bill total, re-uses it, and a payment completes the job once", async () => {
    const id = await billedBooking();
    const a = await start(id);
    assert.equal(a.status, 200);
    const c = a.body.checkout as CheckoutStart;
    assert.equal(c.provider, "test");
    assert.equal(c.amountPaise, 200000);
    assert.equal(c.prefill.contact, "+919886030001");
    assert.equal((await start(id)).body.checkout.orderId, c.orderId, "reopening uses the same order");

    assert.equal((await other.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" })).status, 404);
    const failed = await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "fail" });
    assert.equal(failed.body.result, "FAILED");
    assert.equal(failed.body.booking.canPayOnline, true, "can try again");

    const c2 = (await start(id)).body.checkout as CheckoutStart;
    assert.notEqual(c2.orderId, c.orderId, "a failed order isn't re-used");
    const paid = await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c2.orderId, outcome: "success" });
    assert.equal(paid.body.result, "PAID");
    const b = paid.body.booking as CustomerBookingDetail;
    assert.equal(b.stage, "COMPLETED");
    assert.equal(b.bill?.paidHow, "ONLINE");
    assert.equal(b.canPayOnline, false);
    assert.deepEqual(b.timeline.at(-1)?.kind, "PAID");

    const lead = (await manager.get(`/leads/${id}`)).body.lead;
    assert.equal(lead.bill.paymentMethod, "IN_APP");
    assert.match(lead.bill.paymentReference, /^pay_test_/);
    assert.equal(lead.bill.commissionPaise, 20000, "10% commission on a vendor's bill paid through GizmoCare");
    assert.equal(lead.events.find((e: { type: string }) => e.type === "PAID").actorName, "Customer (website)");
    assert.deepEqual(lead.onlinePayments.map((o: { status: string }) => o.status), ["PAID", "FAILED"], "Center sees the failed try too");

    const [alert] = await db.select().from(vendorAlerts).where(and(eq(vendorAlerts.vendorId, vendorId), eq(vendorAlerts.kind, "CUSTOMER_PAID")));
    assert.ok(alert, "the vendor is told not to collect cash");
    assert.equal((alert!.data as { amount: string }).amount, "₹2,000");
    const money = (await manager.get(`/vendors/${vendorId}/money`)).body.money;
    assert.equal(money.owedPaise, 180000, "GizmoCare owes the vendor the bill minus commission");

    const again = await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c2.orderId, outcome: "success" });
    assert.equal(again.body.result, "ALREADY");
    assert.equal((await manager.get(`/leads/${id}`)).body.lead.events.filter((e: { type: string }) => e.type === "PAID").length, 1, "paid once");
    assert.equal((await start(id)).status, 409, "nothing left to pay");
  });

  it("in-house jobs: no commission", async () => {
    const id = await billedBooking(true);
    const c = (await start(id)).body.checkout as CheckoutStart;
    await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" });
    const lead = (await manager.get(`/leads/${id}`)).body.lead;
    assert.equal(lead.bill.paymentMethod, "IN_APP");
    assert.equal(lead.bill.commissionPaise, null);
  });

  it("a bad signature is refused", async () => {
    const id = await billedBooking();
    const c = (await start(id)).body.checkout as CheckoutStart;
    const r = await me.post(`/customer/bookings/${id}/pay/verify`).send({ orderId: c.orderId, paymentId: "pay_fake123", signature: "a".repeat(64) });
    assert.equal(r.status, 400);
    assert.equal((await view(id)).stage, "REPAIRED");
  });
});

describe("money that can't be applied goes to the team", () => {
  it("the bill changed while paying: payment kept for review, bill stays unpaid", async () => {
    const id = await billedBooking();
    const c = (await start(id)).body.checkout as CheckoutStart;
    await manager.put(`/leads/${id}/bill`).send({ ...BILL, items: [BILL.items[0]] }); // now ₹1,500
    const r = await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" });
    assert.equal(r.body.result, "NEEDS_REVIEW");
    assert.equal(r.body.booking.stage, "REPAIRED");
    assert.equal(r.body.booking.paymentNeedsReview, true);
    const lead = (await manager.get(`/leads/${id}`)).body.lead;
    assert.equal(lead.onlinePayments[0].status, "NEEDS_REVIEW");
    assert.match(lead.onlinePayments[0].reviewReason, /bill changed to ₹1,500.*₹2,000/);
    const fresh = (await start(id)).body.checkout as CheckoutStart;
    assert.equal(fresh.amountPaise, 150000, "a new payment is for the new total");
  });

  it("paid in cash while the payment window was open", async () => {
    const id = await billedBooking();
    const c = (await start(id)).body.checkout as CheckoutStart;
    await manager.post(`/leads/${id}/payment`).send({ method: "DIRECT_TO_VENDOR" });
    const r = await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" });
    assert.equal(r.body.result, "NEEDS_REVIEW");
    assert.match((await manager.get(`/leads/${id}`)).body.lead.onlinePayments[0].reviewReason, /already paid another way/);
  });
});

describe("Razorpay", () => {
  const realFetch = globalThis.fetch;
  let orderCalls: { auth: string | null; body: { amount: number; currency: string } }[] = [];
  let n = 0;
  before(() => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://api.razorpay.com/v1/orders") {
        orderCalls.push({ auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ id: `order_rzp${++n}`, status: "created" }), { status: 200, headers: json });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });
  beforeEach(() => {
    Object.assign(env, { PAYMENT_DRIVER: "razorpay", RAZORPAY_KEY_ID: "rzp_test_key", RAZORPAY_KEY_SECRET: "key-secret-123", RAZORPAY_WEBHOOK_SECRET: "hook-secret-456" });
    orderCalls = [];
  });

  const webhook = (body: unknown, secret = "hook-secret-456") => {
    const raw = JSON.stringify(body); // sent byte-for-byte as signed, like Razorpay does
    return request(app).post("/payments/razorpay/webhook").set("content-type", "application/json").set("x-razorpay-signature", hmac(secret, raw)).send(raw);
  };
  const paidEvent = (orderId: string, paymentId: string, amount: number) => ({
    event: "order.paid",
    payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, status: "captured" } }, order: { entity: { id: orderId } } },
  });

  it("makes the order with the key, checks the checkout signature, and the webhook doesn't pay twice", async () => {
    const id = await billedBooking();
    const c = (await start(id)).body.checkout as CheckoutStart;
    assert.equal(c.provider, "razorpay");
    assert.equal(c.keyId, "rzp_test_key");
    assert.equal(orderCalls.length, 1);
    assert.equal(orderCalls[0]!.auth, `Basic ${Buffer.from("rzp_test_key:key-secret-123").toString("base64")}`);
    assert.deepEqual([orderCalls[0]!.body.amount, orderCalls[0]!.body.currency], [200000, "INR"]);

    const wrong = await me.post(`/customer/bookings/${id}/pay/verify`).send({ orderId: c.orderId, paymentId: "pay_ABC123", signature: hmac("hook-secret-456", `${c.orderId}|pay_ABC123`) });
    assert.equal(wrong.status, 400, "signed with the wrong secret");
    const ok = await me.post(`/customer/bookings/${id}/pay/verify`).send({ orderId: c.orderId, paymentId: "pay_ABC123", signature: hmac("key-secret-123", `${c.orderId}|pay_ABC123`) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.result, "PAID");
    assert.equal((await manager.get(`/leads/${id}`)).body.lead.bill.paymentReference, "pay_ABC123");

    const hook = await webhook(paidEvent(c.orderId, "pay_ABC123", 200000));
    assert.equal(hook.status, 200);
    assert.equal((await manager.get(`/leads/${id}`)).body.lead.events.filter((e: { type: string }) => e.type === "PAID").length, 1);
    assert.equal((await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" })).status, 404, "no test payments with the real driver");
  });

  it("the webhook alone completes a payment (customer closed the page); bad signatures and wrong amounts are caught", async () => {
    const id = await billedBooking();
    const c = (await start(id)).body.checkout as CheckoutStart;
    assert.equal((await webhook(paidEvent(c.orderId, "pay_X1", 200000), "wrong-secret")).status, 400);
    assert.equal((await view(id)).stage, "REPAIRED");
    const h1 = await webhook(paidEvent(c.orderId, "pay_X1", 200000));
    assert.equal(h1.status, 200, JSON.stringify(h1.body));
    assert.equal((await view(id)).stage, "COMPLETED");

    const id2 = await billedBooking();
    const c2 = (await start(id2)).body.checkout as CheckoutStart;
    await webhook(paidEvent(c2.orderId, "pay_X2", 100));
    const [row] = await db.select().from(paymentOrders).where(eq(paymentOrders.providerOrderId, c2.orderId));
    assert.equal(row!.status, "NEEDS_REVIEW");
    assert.match(row!.reviewReason ?? "", /Paid ₹1 but the order was for ₹2,000/);
    assert.equal((await webhook({ event: "order.paid", payload: { payment: { entity: { id: "pay_Z", order_id: "order_unknown", amount: 1 } } } })).status, 200, "unknown orders are acknowledged");
  });

  it("if Razorpay can't make the order, the customer gets a clear message", async () => {
    const id = await billedBooking();
    const saved = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { description: "Authentication failed" } }), { status: 401 })) as typeof fetch;
    const r = await start(id);
    globalThis.fetch = saved;
    assert.equal(r.status, 502);
    assert.match(r.body.error.message, /pay the technician directly/);
  });
});

describe("production safety", () => {
  it("refuses to start production with test payments or missing Razorpay keys", () => {
    const run = (extra: Record<string, string>) =>
      spawnSync(process.execPath, ["--import", "tsx", "-e", "await import('./src/lib/env.ts')"], {
        env: { ...process.env, NODE_ENV: "production", MESSAGE_DRIVER: "msg91", MSG91_AUTH_KEY: "k", MSG91_OTP_TEMPLATE_ID: "t", PUSH_DRIVER: "off", OTP_SECRET: "x".repeat(40), ...extra },
        encoding: "utf8",
      });
    const test = run({ PAYMENT_DRIVER: "test" });
    assert.equal(test.status, 1);
    assert.match(test.stderr, /PAYMENT_DRIVER=test/);
    const noKeys = run({ PAYMENT_DRIVER: "razorpay" });
    assert.equal(noKeys.status, 1);
    assert.match(noKeys.stderr, /RAZORPAY_KEY_ID/);
  });
});
