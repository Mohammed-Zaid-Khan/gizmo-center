import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import request from "supertest";
import { indiaNow } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import * as s from "../src/db/schema.js";
import { AppError } from "../src/lib/errors.js";
import { checkBookingTime, runLeadTimers } from "../src/modules/leads/leads.service.js";
import { app, ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let agent: Agent;

/** A date N days from today in India time, as YYYY-MM-DD. */
function dayFromToday(n: number) {
  const base = Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000;
  return new Date(base).toISOString().slice(0, 10);
}

const leadInput = (over: Record<string, unknown> = {}) => ({
  customer: { name: "Meena Rao", phone: "98860 11111" },
  serviceId: ids.services.AC,
  areaId: ids.areas["HSR Layout"],
  problemText: "Split AC not cooling, makes a noise",
  addressLine: "Flat 402, Lakeview Apartments, 27th Main, HSR Layout",
  requestedDate: dayFromToday(1),
  timeSlot: "12-15",
  ...over,
});

before(async () => {
  await resetDatabase();
  agent = await loginAs("agent@test.local");
});
after(async () => {
  await pool.end();
});

describe("booking time rules", () => {
  // 18 Dec 2026, 13:30 India time = 08:00 UTC
  const now = new Date("2026-12-18T08:00:00Z");
  const field = (fn: () => void) => {
    try {
      fn();
      return null;
    } catch (e) {
      assert.ok(e instanceof AppError);
      return Object.keys((e.details as object) ?? {})[0];
    }
  };
  it("allows a later slot today and future days", () => {
    assert.equal(field(() => checkBookingTime("2026-12-18", "15-18", now)), null);
    assert.equal(field(() => checkBookingTime("2026-12-18", "12-15", now)), null, "current slot still open");
    assert.equal(field(() => checkBookingTime("2027-01-17", "09-12", now)), null, "30 days ahead");
  });
  it("refuses past days, finished slots and dates too far ahead", () => {
    assert.equal(field(() => checkBookingTime("2026-12-17", "18-21", now)), "requestedDate");
    assert.equal(field(() => checkBookingTime("2026-12-18", "09-12", now)), "timeSlot");
    assert.equal(field(() => checkBookingTime("2027-01-18", "09-12", now)), "requestedDate");
  });
  it("uses India time near midnight", () => {
    // 17 Dec 23:30 UTC = 18 Dec 05:00 India → 18 Dec is "today"
    assert.equal(field(() => checkBookingTime("2026-12-18", "09-12", new Date("2026-12-17T23:30:00Z"))), null);
  });
});

describe("creating leads", () => {
  let firstId: string;

  it("needs a login", async () => {
    assert.equal((await request(app).post("/leads").send(leadInput())).status, 401);
  });

  it("lets any team member add a lead from a phone call, with the timer from settings", async () => {
    const before = Date.now();
    const res = await agent.post("/leads").send(leadInput());
    assert.equal(res.status, 201);
    const lead = res.body.lead;
    firstId = lead.id;
    assert.equal(lead.status, "NEW");
    assert.equal(lead.source, "PHONE");
    assert.equal(lead.customerPhone, "+919886011111");
    const mins = (Date.parse(lead.assignDeadlineAt) - before) / 60_000;
    assert.ok(mins > 14.9 && mins < 15.2, `default 15 min timer, got ${mins}`);
    assert.equal(lead.events[0].type, "CREATED");
    assert.equal(lead.events[0].actorName, "Arun Agent");
  });

  it("reuses a returning customer by phone and keeps their saved name", async () => {
    const res = await agent.post("/leads").send(leadInput({ customer: { name: "Meena R", phone: "+91 98860-11111" }, serviceId: ids.services.MOBILE, timeSlot: "15-18" }));
    assert.equal(res.status, 201);
    const first = (await agent.get(`/leads/${firstId}`)).body.lead;
    assert.equal(res.body.lead.customerId, first.customerId);
    assert.equal(res.body.lead.customerName, "Meena Rao");
    assert.equal(res.body.lead.customerLeadCount, 2);
    assert.equal(res.body.lead.events[0].payload.nameGiven, "Meena R");
  });

  it("explains what's wrong with bad input", async () => {
    const res = await agent.post("/leads").send(leadInput({ customer: { name: "M", phone: "12" }, problemText: "", requestedDate: dayFromToday(-1) }));
    assert.equal(res.status, 400);
    assert.ok(res.body.error.details.customer || res.body.error.details["customer.phone"] || res.body.error.details.problemText);
    const past = await agent.post("/leads").send(leadInput({ requestedDate: dayFromToday(-1) }));
    assert.equal(past.status, 400);
    assert.ok(past.body.error.details.requestedDate);
  });

  it("refuses services or areas that are switched off", async () => {
    await db.update(s.areas).set({ isActive: false }).where(eq(s.areas.id, ids.areas.Koramangala!));
    const res = await agent.post("/leads").send(leadInput({ areaId: ids.areas.Koramangala }));
    assert.equal(res.status, 400);
    assert.match(res.body.error.details.areaId[0], /don't serve Koramangala/);
    await db.update(s.areas).set({ isActive: true }).where(eq(s.areas.id, ids.areas.Koramangala!));
  });

  it("finds returning customers by phone", async () => {
    const known = await agent.get("/customers/lookup").query({ phone: "9886011111" });
    assert.equal(known.body.customer.name, "Meena Rao");
    assert.equal(known.body.customer.leadCount, 2);
    const unknown = await agent.get("/customers/lookup").query({ phone: "9000000000" });
    assert.equal(unknown.body.customer, null);
  });
});

describe("lead inbox", () => {
  it("lists waiting leads, most urgent first, with counts", async () => {
    const res = await agent.get("/leads");
    assert.equal(res.status, 200);
    assert.equal(res.body.leads.length, 2);
    assert.ok(Date.parse(res.body.leads[0].assignDeadlineAt) <= Date.parse(res.body.leads[1].assignDeadlineAt));
    assert.deepEqual(res.body.counts, { waiting: 2, vendor: 0, in_house: 0, closed: 0, all: 2 });
    assert.ok(res.body.now);
  });
  it("filters by service and searches by name or phone digits", async () => {
    assert.equal((await agent.get("/leads").query({ serviceId: ids.services.MOBILE })).body.leads.length, 1);
    assert.equal((await agent.get("/leads").query({ q: "meena" })).body.leads.length, 2);
    assert.equal((await agent.get("/leads").query({ q: "60111" })).body.leads.length, 2);
    assert.equal((await agent.get("/leads").query({ q: "nobody" })).body.leads.length, 0);
    assert.equal((await agent.get("/leads").query({ view: "bogus" })).status, 400);
  });
});

describe("editing, cancelling and notes", () => {
  let id: string;
  before(async () => {
    id = (await agent.post("/leads").send(leadInput({ customer: { name: "Kumar", phone: "9886022222" } }))).body.lead.id;
  });

  it("edits a waiting lead and records what changed", async () => {
    const res = await agent.patch(`/leads/${id}`).send({ timeSlot: "18-21", problemText: "AC leaking water indoors" });
    assert.equal(res.status, 200);
    const ev = res.body.lead.events[0];
    assert.equal(ev.type, "UPDATED");
    assert.deepEqual(ev.payload.changes.timeSlot, { from: "12-15", to: "18-21" });
    assert.equal((await agent.patch(`/leads/${id}`).send({ timeSlot: "18-21" })).status, 400, "no real change");
  });

  it("adds notes to the history", async () => {
    const res = await agent.post(`/leads/${id}/notes`).send({ note: "Customer prefers a call before arrival" });
    assert.equal(res.status, 201);
    assert.equal(res.body.lead.events[0].payload.note, "Customer prefers a call before arrival");
  });

  it("cancels only with a reason, and only once", async () => {
    assert.equal((await agent.post(`/leads/${id}/cancel`).send({})).status, 400);
    const res = await agent.post(`/leads/${id}/cancel`).send({ reason: "Customer fixed it themselves" });
    assert.equal(res.status, 200);
    assert.equal(res.body.lead.status, "CANCELLED");
    assert.equal((await agent.post(`/leads/${id}/cancel`).send({ reason: "again" })).status, 409);
    assert.equal((await agent.patch(`/leads/${id}`).send({ timeSlot: "15-18" })).status, 409, "can't edit a cancelled lead");
    assert.equal((await agent.get("/leads").query({ view: "closed" })).body.leads.length, 1);
  });
});

describe("timers", () => {
  it("notes once when the assign timer runs out, and keeps the lead assignable", async () => {
    const id = (await agent.post("/leads").send(leadInput({ customer: { name: "Late Lead", phone: "9886033333" } }))).body.lead.id;
    await db.update(s.leads).set({ assignDeadlineAt: new Date(Date.now() - 60_000) }).where(eq(s.leads.id, id));
    const first = await runLeadTimers();
    assert.equal(first.timerEnded, 1);
    assert.equal((await runLeadTimers()).timerEnded, 0, "only once");
    const lead = (await agent.get(`/leads/${id}`)).body.lead;
    assert.equal(lead.status, "NEW");
    assert.equal(lead.events[0].type, "TIMER_ENDED");
  });

  it("expires a waiting lead once its booked slot has ended", async () => {
    const id = (await agent.post("/leads").send(leadInput({ customer: { name: "Old Slot", phone: "9886044444" } }))).body.lead.id;
    await db.update(s.leads).set({ requestedDate: dayFromToday(-1) }).where(eq(s.leads.id, id));
    const r = await runLeadTimers();
    assert.ok(r.expired >= 1);
    const lead = (await agent.get(`/leads/${id}`)).body.lead;
    assert.equal(lead.status, "EXPIRED");
    assert.equal(lead.events[0].type, "EXPIRED");
    const fresh = (await agent.get("/leads")).body.leads as { id: string }[];
    assert.ok(!fresh.some((l) => l.id === id), "no longer in the waiting list");
  });
});
