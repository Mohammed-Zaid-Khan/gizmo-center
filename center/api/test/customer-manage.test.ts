import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import request from "supertest";
import { indiaNow, type CustomerBookingDetail } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { startLiveListener, stopLiveListener } from "../src/modules/live/live.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
let manager: Agent, alpha: Agent, me: Agent, other: Agent;
let vendorId: string;
const ME = "+919886020001";
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function customerLogin(phone: string) {
  await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const agent = request.agent(app);
  assert.equal((await agent.post("/customer-auth/otp").set(json).send({ phone })).status, 200);
  assert.equal((await agent.post("/customer-auth/verify").set(json).send({ phone, code: lastLoggedCode(phone) })).status, 200);
  return agent;
}

async function book(agent = me, over: Record<string, unknown> = {}): Promise<CustomerBookingDetail> {
  const r = await agent.post("/customer/bookings").send({
    name: "Sneha Iyer",
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "AC not cooling at all",
    addressLine: "Flat 7, Palm Grove, HSR Layout",
    requestedDate: day(1),
    timeSlot: "12-15",
    ...over,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.booking;
}
const view = async (id: string, agent = me) => (await agent.get(`/customer/bookings/${id}`)).body.booking as CustomerBookingDetail;

before(async () => {
  await resetDatabase();
  manager = await loginAs("manager@test.local");
  const r = await manager.post("/vendors").send({ businessName: "Alpha Cooling", ownerName: "Owner", phone: "+919002000001", type: "SHOP", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
  vendorId = r.body.vendor.id;
  await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
  await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
  await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: 1000, note: "test points" });
  alpha = await loginVendor("+919002000001");
  [me, other] = [await customerLogin(ME), await customerLogin("+919886020002")];
});
after(() => pool.end());

describe("cancelling online", () => {
  it("works while we're finding a technician, with a reason the team can read", async () => {
    const b = await book();
    assert.equal(b.canCancel, true);
    assert.equal(b.canReschedule, true);
    assert.equal((await me.post(`/customer/bookings/${b.id}/cancel`).send({})).status, 400, "a reason is needed");
    assert.equal((await other.post(`/customer/bookings/${b.id}/cancel`).send({ reason: "FIXED" })).status, 404, "not someone else's");
    const r = await me.post(`/customer/bookings/${b.id}/cancel`).send({ reason: "OTHER", note: "Going out of town" });
    assert.equal(r.status, 200);
    assert.equal(r.body.booking.stage, "CANCELLED");
    assert.equal(r.body.booking.canCancel, false);
    assert.deepEqual(r.body.booking.timeline.map((x: { kind: string }) => x.kind), ["BOOKED", "CANCELLED"]);
    const lead = (await manager.get(`/leads/${b.id}`)).body.lead;
    assert.equal(lead.status, "CANCELLED");
    const ev = lead.events.find((e: { type: string }) => e.type === "CANCELLED");
    assert.equal(ev.actorName, "Customer (website)");
    assert.match(ev.payload.reason, /Other reason \(Going out of town\)/);
    assert.equal((await me.post(`/customer/bookings/${b.id}/cancel`).send({ reason: "FIXED" })).status, 409, "only once");
  });

  it("not once a technician is booked (they've already been given the job)", async () => {
    const b = await book();
    assert.equal((await manager.post(`/leads/${b.id}/transfer`).send({ vendorId })).status, 200);
    const v = await view(b.id);
    assert.equal(v.canCancel, false);
    assert.equal(v.canReschedule, false);
    const r = await me.post(`/customer/bookings/${b.id}/cancel`).send({ reason: "FIXED" });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /call us/);
    assert.equal((await me.post(`/customer/bookings/${b.id}/reschedule`).send({ requestedDate: day(2), timeSlot: "09-12" })).status, 409);
  });
});

describe("changing the time online", () => {
  it("moves the visit; Center sees the change; the slot rules still apply", async () => {
    const b = await book();
    assert.equal((await me.post(`/customer/bookings/${b.id}/reschedule`).send({ requestedDate: day(-1), timeSlot: "09-12" })).status, 400);
    assert.equal((await me.post(`/customer/bookings/${b.id}/reschedule`).send({ requestedDate: day(1), timeSlot: "12-15" })).status, 400, "same time");
    assert.equal((await other.post(`/customer/bookings/${b.id}/reschedule`).send({ requestedDate: day(3), timeSlot: "18-21" })).status, 404);
    const before = (await manager.get(`/leads/${b.id}`)).body.lead.assignDeadlineAt;
    const r = await me.post(`/customer/bookings/${b.id}/reschedule`).send({ requestedDate: day(3), timeSlot: "18-21" });
    assert.equal(r.status, 200);
    assert.equal(r.body.booking.requestedDate, day(3));
    assert.equal(r.body.booking.timeSlot, "18-21");
    assert.deepEqual(r.body.booking.timeline.at(-1), { kind: "TIME_CHANGED", at: r.body.booking.timeline.at(-1).at, date: day(3), timeSlot: "18-21" });
    const lead = (await manager.get(`/leads/${b.id}`)).body.lead;
    assert.equal(lead.timeSlot, "18-21");
    assert.equal(lead.assignDeadlineAt, before, "the team's timer isn't reset");
    assert.equal(lead.events.at(-1).actorName, "Customer (website)");
  });
});

describe("following the repair", () => {
  it("shows the technician, the bill and a history in customer words, never private details", async () => {
    const b = await book();
    await manager.post(`/leads/${b.id}/notes`).send({ note: "Internal: customer sounded angry" });
    assert.equal((await manager.post(`/leads/${b.id}/transfer`).send({ vendorId })).status, 200);
    let v = await view(b.id);
    assert.equal(v.stage, "ASSIGNED");
    assert.deepEqual(v.technician, { kind: "VENDOR", businessName: "Alpha Cooling", personName: null });

    const tech = await alpha.post("/vendor/technicians").send({ name: "Imran Khan", phone: "9002000099" });
    assert.equal(tech.status, 201, JSON.stringify(tech.body));
    const techId = tech.body.technicians.find((x: { name: string }) => x.name === "Imran Khan").id;
    assert.equal((await alpha.post(`/vendor/jobs/${b.id}/technician`).send({ technicianId: techId })).status, 200);
    assert.equal((await view(b.id)).technician?.personName, "Imran Khan");

    await alpha.post(`/vendor/jobs/${b.id}/stage`).send({ action: "TAKEN_TO_WORKSHOP" });
    await alpha.post(`/vendor/jobs/${b.id}/stage`).send({ action: "DELIVERED" });
    const bill = {
      repaired: true,
      warrantyDays: 90,
      warrantyNote: "Covers the compressor relay",
      items: [
        { kind: "PART", description: "Compressor relay", quantity: 1, unitPricePaise: 120000, partQuality: "ORIGINAL" },
        { kind: "LABOUR", description: "Repair and gas check", quantity: 1, unitPricePaise: 40000 },
      ],
    };
    const saved = await alpha.put(`/vendor/jobs/${b.id}/bill`).send(bill);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    v = await view(b.id);
    assert.equal(v.stage, "REPAIRED");
    assert.equal(v.bill?.totalPaise, 160000);
    assert.equal(v.bill?.items[0]?.partQuality, "ORIGINAL");
    assert.equal(v.bill?.warrantyDays, 90);
    assert.equal(v.bill?.paid, false);

    assert.equal((await alpha.post(`/vendor/jobs/${b.id}/payment`).send({ method: "DIRECT_TO_VENDOR" })).status, 200);
    v = await view(b.id);
    assert.equal(v.stage, "COMPLETED");
    assert.equal(v.bill?.paid, true);
    assert.equal(v.bill?.paidHow, "TECHNICIAN");
    assert.match(v.bill?.invoiceNumber ?? "", /^GC\//);
    assert.deepEqual(
      v.timeline.map((x) => x.kind),
      ["BOOKED", "TECHNICIAN_CONFIRMED", "IN_WORKSHOP", "REPAIRED_WORKSHOP", "BILL_READY", "PAID"],
    );
    const text = JSON.stringify(v);
    for (const secret of ["angry", "Manoj", "commission", "pointsCharged", "9002000099", "9002000001"]) assert.ok(!text.includes(secret), `customer view leaks "${secret}"`);
  });

  it("a reassigned job says we're finding another technician; in-house jobs show GizmoCare", async () => {
    const b = await book();
    await manager.post(`/leads/${b.id}/transfer`).send({ vendorId });
    assert.equal((await manager.post(`/leads/${b.id}/reassign`).send({ reason: "Vendor unavailable" })).status, 200);
    let v = await view(b.id);
    assert.equal(v.stage, "FINDING");
    assert.equal(v.technician, null);
    assert.deepEqual(v.timeline.map((x) => x.kind), ["BOOKED", "TECHNICIAN_CONFIRMED", "FINDING_AGAIN"]);
    const t = await manager.post("/technicians").send({ name: "Suresh GizmoCare", phone: "9002000077", serviceIds: [ids.services.AC] });
    assert.equal((await manager.post(`/leads/${b.id}/in-house`).send({ technicianId: t.body.technician.id })).status, 200);
    v = await view(b.id);
    assert.deepEqual(v.technician, { kind: "IN_HOUSE", businessName: "GizmoCare", personName: "Suresh GizmoCare" });
  });
});

describe("account", () => {
  it("saves name and email; new bookings use them; works before the first booking", async () => {
    const fresh = await customerLogin("+919886020003");
    assert.equal((await fresh.patch("/customer/me").send({ name: "" })).status, 400);
    const r = await fresh.patch("/customer/me").send({ name: "Arjun Das", email: "arjun@example.com" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.me, { phone: "+919886020003", name: "Arjun Das", email: "arjun@example.com" });
    const b = await book(fresh, { name: "Arjun Das" });
    assert.equal((await manager.get(`/leads/${b.id}`)).body.lead.customerName, "Arjun Das");
    await fresh.patch("/customer/me").send({ name: "Arjun K Das" });
    assert.equal((await manager.get(`/leads/${b.id}`)).body.lead.customerName, "Arjun K Das", "the team sees the corrected name");
  });
});

describe("live updates for the customer's pages", () => {
  it("the customer's open page hears about their own booking only", async () => {
    await startLiveListener();
    const mine = await book();
    const theirs = await book(other, { name: "Other Person" });
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const cookie = async (phone: string) => {
      await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
      await fetch(`http://127.0.0.1:${port}/customer-auth/otp`, { method: "POST", headers: json, body: JSON.stringify({ phone }) });
      const r = await fetch(`http://127.0.0.1:${port}/customer-auth/verify`, { method: "POST", headers: json, body: JSON.stringify({ phone, code: lastLoggedCode(phone) }) });
      return r.headers.get("set-cookie")!.split(";")[0]!;
    };
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/customer/live`, { headers: { cookie: await cookie(ME) }, signal: ctrl.signal });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    let got = "";
    const reading = (async () => {
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
        if (done) break;
        got += dec.decode(value);
      }
    })();
    await new Promise((r) => setTimeout(r, 200));
    await manager.post(`/leads/${theirs.id}/notes`).send({ note: "someone else's booking" });
    await manager.post(`/leads/${mine.id}/transfer`).send({ vendorId });
    for (let i = 0; i < 30 && !got.includes(mine.id); i++) await new Promise((r) => setTimeout(r, 100));
    ctrl.abort();
    await reading;
    server.close();
    await stopLiveListener();
    assert.ok(got.includes(`"leadId":"${mine.id}"`), "own booking change arrives");
    assert.ok(!got.includes(theirs.id), "never another customer's booking");
    assert.equal((await request(app).get("/customer/live")).status, 401);
  });
});
