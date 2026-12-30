import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { bookingRef, indiaNow } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { areas, customerSessions, leads } from "../src/db/schema.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, loginVendor, resetDatabase, vendorInput } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
let manager: Agent;

function dayFromToday(n: number) {
  const base = Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000;
  return new Date(base).toISOString().slice(0, 10);
}

/** A browser that verified this number with an SMS code (skips the code limits between tests). */
async function customerLogin(phone: string) {
  await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const agent = request.agent(app);
  const sent = await agent.post("/customer-auth/otp").set(json).send({ phone });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const r = await agent.post("/customer-auth/verify").set(json).send({ phone, code: lastLoggedCode(phone) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { agent, res: r };
}

const booking = (over: Record<string, unknown> = {}) => ({
  name: "Priya Nair",
  serviceId: ids.services.MOBILE,
  areaId: ids.areas["HSR Layout"],
  problemText: "Screen cracked after a fall",
  addressLine: "Flat 4B, 12th Cross, HSR Layout Sector 2",
  requestedDate: dayFromToday(1),
  timeSlot: "12-15",
  ...over,
});

before(async () => {
  await resetDatabase();
  manager = await loginAs("manager@test.local");
});
after(() => pool.end());

describe("public catalog", () => {
  it("shows switched-on services (with visit charge) and areas, without logging in", async () => {
    await db.insert(areas).values({ name: "Old Area", pincode: "560001", isActive: false });
    const r = await request(app).get("/public/catalog");
    assert.equal(r.status, 200);
    assert.deepEqual(
      r.body.services.map((s: { code: string; visitChargePaise: number }) => [s.code, s.visitChargePaise]),
      [
        ["MOBILE", 19900],
        ["AC", 29900],
      ],
    );
    assert.deepEqual(r.body.areas.map((a: { name: string }) => a.name), ["HSR Layout", "Koramangala"]);
    assert.equal(r.body.maxDaysAhead, 30);
    assert.ok(r.body.now);
    assert.equal(r.body.services[0].leadPointCost, undefined, "no vendor point costs on the public site");
  });
});

describe("checking the form before the number is verified", () => {
  it("returns the same field messages as booking, and creates nothing", async () => {
    assert.equal((await request(app).post("/public/booking-check").set(json).send(booking())).status, 200);
    const past = await request(app).post("/public/booking-check").set(json).send(booking({ requestedDate: dayFromToday(-1), problemText: "" }));
    assert.equal(past.status, 400);
    assert.ok(past.body.error.details.requestedDate || past.body.error.details.problemText);
    const [{ n }] = (await db.execute(sql`select count(*)::int as n from leads`)).rows as [{ n: number }];
    assert.equal(n, 0);
  });
});

describe("verifying the mobile number", () => {
  it("sends a code to any valid number and refuses a wrong code", async () => {
    assert.equal((await request(app).post("/customer-auth/otp").set(json).send({ phone: "123" })).status, 400);
    assert.equal((await request(app).post("/customer-auth/otp").set(json).send({ phone: "9886022222" })).status, 200);
    const again = await request(app).post("/customer-auth/otp").set(json).send({ phone: "9886022222" });
    assert.equal(again.status, 429, "30 seconds between codes");
    const wrong = lastLoggedCode("+919886022222") === "000000" ? "111111" : "000000";
    const bad = await request(app).post("/customer-auth/verify").set(json).send({ phone: "9886022222", code: wrong });
    assert.equal(bad.status, 401);
    assert.match(bad.body.error.message, /wrong or has expired/);
  });

  it("a right code logs in with an httpOnly cookie; a new number has no name yet", async () => {
    const { agent, res } = await customerLogin("+919886033333");
    assert.match(String(res.headers["set-cookie"]), /gc_customer_session=.*HttpOnly/i);
    assert.deepEqual(res.body.me, { phone: "+919886033333", name: null, email: null });
    const [row] = await db.select().from(customerSessions).where(eq(customerSessions.phone, "+919886033333"));
    assert.ok(row && row.tokenHash.length === 64, "only a hash of the token is stored");
    assert.equal((await agent.get("/customer/me")).body.me.phone, "+919886033333");
  });

  it("staff and vendor logins don't work on customer routes, and the customer login doesn't work on theirs", async () => {
    assert.equal((await request(app).get("/customer/me")).status, 401);
    assert.equal((await manager.get("/customer/me")).status, 401);
    await manager.post("/vendors").send(vendorInput({ phone: "9000055555" }));
    const vendor = await loginVendor("+919000055555");
    assert.equal((await vendor.get("/customer/me")).status, 401);
    const { agent } = await customerLogin("+919886044444");
    assert.equal((await agent.get("/leads")).status, 401);
    assert.equal((await agent.get("/vendor/me")).status, 401);
  });

  it("logging out ends the session", async () => {
    const { agent } = await customerLogin("+919886055555");
    assert.equal((await agent.post("/customer-auth/logout").set(json).send({})).status, 200);
    assert.equal((await agent.get("/customer/me")).status, 401);
  });
});

describe("booking on the website", () => {
  it("needs a verified number", async () => {
    assert.equal((await request(app).post("/customer/bookings").set(json).send(booking())).status, 401);
  });

  it("lands in the Center inbox as a website lead, with the verified phone (never one typed in the form)", async () => {
    const { agent } = await customerLogin("+919886066666");
    const r = await agent.post("/customer/bookings").send({ ...booking(), phone: "9999999999", customer: { phone: "9999999999" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const b = r.body.booking;
    assert.equal(b.stage, "FINDING");
    assert.equal(b.ref, bookingRef(b.id));
    assert.match(b.ref, /^GC-[0-9A-F]{6}$/);
    assert.equal(b.visitChargePaise, 19900);
    assert.equal(r.body.me.name, "Priya Nair");

    const inbox = await manager.get("/leads").query({ view: "waiting" });
    const lead = inbox.body.leads.find((l: { id: string }) => l.id === b.id);
    assert.ok(lead, "shows in the waiting inbox");
    assert.equal(lead.source, "WEB");
    assert.equal(lead.customerPhone, "+919886066666");
    const detail = (await manager.get(`/leads/${b.id}`)).body.lead;
    assert.equal(detail.events[0].type, "CREATED");
    assert.equal(detail.events[0].actorType, "CUSTOMER");
    assert.equal(detail.events[0].actorName, "Customer (website)");
    assert.ok(new Date(detail.assignDeadlineAt).getTime() > Date.now(), "assign timer started");
  });

  it("checks the details like a phone booking", async () => {
    const { agent } = await customerLogin("+919886077777");
    const past = await agent.post("/customer/bookings").send(booking({ requestedDate: dayFromToday(-1) }));
    assert.equal(past.status, 400);
    assert.ok(past.body.error.details.requestedDate);
    const missing = await agent.post("/customer/bookings").send(booking({ name: "", problemText: "x" }));
    assert.equal(missing.status, 400);
    assert.ok(missing.body.error.details.name && missing.body.error.details.problemText);
    const [off] = await db.insert(areas).values({ name: "Closed Area", pincode: "560099", isActive: false }).returning();
    const closed = await agent.post("/customer/bookings").send(booking({ areaId: off!.id }));
    assert.equal(closed.status, 400);
    assert.match(closed.body.error.details.areaId[0], /don't serve/);
  });

  it("a returning customer sees bookings made by phone too; their saved name is kept and the new one noted", async () => {
    const phoneBooking = await manager.post("/leads").send({
      customer: { name: "Rahul Menon", phone: "9886088888" },
      serviceId: ids.services.AC,
      areaId: ids.areas.Koramangala,
      problemText: "AC not cooling",
      addressLine: "22, 5th Block, Koramangala",
      requestedDate: dayFromToday(2),
      timeSlot: "09-12",
    });
    assert.equal(phoneBooking.status, 201, JSON.stringify(phoneBooking.body));
    const { agent, res } = await customerLogin("+919886088888");
    assert.equal(res.body.me.name, "Rahul Menon");
    const web = await agent.post("/customer/bookings").send(booking({ name: "Rahul M" }));
    assert.equal(web.status, 201);
    assert.equal(web.body.me.name, "Rahul Menon");
    const list = (await agent.get("/customer/bookings")).body.bookings;
    assert.equal(list.length, 2);
    assert.deepEqual(list.map((b: { serviceCode: string }) => b.serviceCode), ["MOBILE", "AC"], "newest first");
    const detail = (await manager.get(`/leads/${web.body.booking.id}`)).body.lead;
    assert.equal(detail.events[0].payload.nameGiven, "Rahul M");
  });

  it(`at most 3 bookings waiting per number; a cancelled one frees a place`, async () => {
    const { agent } = await customerLogin("+919886099999");
    const made: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await agent.post("/customer/bookings").send(booking({ requestedDate: dayFromToday(i + 1) }));
      assert.equal(r.status, 201);
      made.push(r.body.booking.id);
    }
    const fourth = await agent.post("/customer/bookings").send(booking());
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.error.code, "TOO_MANY_OPEN");
    assert.equal((await manager.post(`/leads/${made[0]}/cancel`).send({ reason: "Customer called to cancel" })).status, 200);
    assert.equal((await agent.post("/customer/bookings").send(booking())).status, 201);
    const stages = (await agent.get("/customer/bookings")).body.bookings.map((b: { stage: string }) => b.stage).sort();
    assert.deepEqual(stages, ["CANCELLED", "FINDING", "FINDING", "FINDING"]);
  });

  it("two bookings sent at the same moment can't both pass the limit", async () => {
    const { agent } = await customerLogin("+919886010101");
    for (let i = 0; i < 2; i++) assert.equal((await agent.post("/customer/bookings").send(booking())).status, 201);
    const both = await Promise.all([agent.post("/customer/bookings").send(booking()), agent.post("/customer/bookings").send(booking())]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  });

  it("each customer sees only their own bookings, with simple stages", async () => {
    const a = await customerLogin("+919886012121");
    const mine = (await a.agent.post("/customer/bookings").send(booking())).body.booking;
    const b = await customerLogin("+919886013131");
    assert.equal((await b.agent.get(`/customer/bookings/${mine.id}`)).status, 404);
    assert.equal((await b.agent.get("/customer/bookings/not-an-id")).status, 404);
    assert.equal((await b.agent.get("/customer/bookings")).body.bookings.length, 0);

    const view = (await a.agent.get(`/customer/bookings/${mine.id}`)).body.booking;
    assert.equal(view.addressLine, "Flat 4B, 12th Cross, HSR Layout Sector 2");
    assert.equal(view.pincode, "560102");
    await db.update(leads).set({ status: "IN_HOUSE", jobStatus: "IN_WORKSHOP" }).where(eq(leads.id, mine.id));
    assert.equal((await a.agent.get(`/customer/bookings/${mine.id}`)).body.booking.stage, "IN_WORKSHOP");
    await db.update(leads).set({ status: "EXPIRED", jobStatus: null }).where(eq(leads.id, mine.id));
    assert.equal((await a.agent.get(`/customer/bookings/${mine.id}`)).body.booking.stage, "NOT_BOOKED");
  });
});
