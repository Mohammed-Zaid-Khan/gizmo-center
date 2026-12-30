import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { indiaNow, type LeadDetail, type LeadSuggestions } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import * as s from "../src/db/schema.js";
import { runLeadTimers } from "../src/modules/leads/leads.service.js";
import { ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent, agent: Agent;
const v: Record<string, string> = {};
let techId: string;
let seq = 0;

const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function newLead(): Promise<LeadDetail> {
  seq++;
  const res = await agent.post("/leads").send({
    customer: { name: "Meena Rao", phone: `98870${String(10000 + seq)}` },
    serviceId: ids.services.AC, // 20 points, visit charge ₹299
    areaId: ids.areas["HSR Layout"],
    problemText: "Split AC not cooling",
    addressLine: "Flat 402, Lakeview Apartments, HSR Layout",
    requestedDate: day(1),
    timeSlot: "12-15",
  });
  assert.equal(res.status, 201);
  return res.body.lead;
}
const transfer = async (leadId: string, vendor: string) => {
  const r = await agent.post(`/leads/${leadId}/transfer`).send({ vendorId: v[vendor] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.lead as LeadDetail;
};
const job = (leadId: string, action: string, note?: string) => agent.post(`/leads/${leadId}/job`).send({ action, note });
const bill = (leadId: string, body: object) => agent.put(`/leads/${leadId}/bill`).send(body);
const pay = (leadId: string, method: string) => agent.post(`/leads/${leadId}/payment`).send({ method, reference: "UPI 123" });
const balance = async (vendor: string) => (await manager.get(`/vendors/${v[vendor]}`)).body.vendor.pointsBalance as number;

const PART = { kind: "PART", description: "Capacitor 35 µF", quantity: 1, unitPricePaise: 150000, partQuality: "ORIGINAL" };
const LABOUR = { kind: "LABOUR", description: "Gas top-up and service", quantity: 1, unitPricePaise: 50000 };

async function repairedLead() {
  const l = await newLead();
  await transfer(l.id, "Alpha");
  assert.equal((await job(l.id, "FIXED_ON_SPOT")).status, 200);
  return l.id;
}

before(async () => {
  await resetDatabase();
  [admin, manager, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local"), loginAs("agent@test.local")]);
  for (const [i, name] of ["Alpha", "Beta"].entries()) {
    const r = await manager.post("/vendors").send({
      businessName: name,
      ownerName: "Owner",
      phone: `90010${String(10000 + i)}`,
      type: "SOLO",
      serviceIds: [ids.services.AC],
      areaIds: [ids.areas["HSR Layout"]],
    });
    v[name] = r.body.vendor.id;
    await manager.post(`/vendors/${v[name]}/status`).send({ status: "APPROVED" });
    await manager.post(`/vendors/${v[name]}/subscriptions`).send({ planId: ids.plans.Starter });
    // enough points for every lead these tests transfer
    await manager.post(`/vendors/${v[name]}/points`).send({ kind: "RECHARGE", change: 1000, note: "test points" });
  }
  techId = (await manager.post("/technicians").send({ name: "Arjun", phone: "9222222222", serviceIds: [ids.services.AC] })).body.technician.id;
});
after(async () => {
  await pool.end();
});

describe("job stages", () => {
  it("starts at 'visit pending' and only allows sensible moves", async () => {
    const l = await newLead();
    const t = await transfer(l.id, "Alpha");
    assert.equal(t.jobStatus, "SCHEDULED");
    assert.equal((await job(l.id, "DELIVERED")).status, 409, "can't deliver before it's taken");
    const w = await job(l.id, "TAKEN_TO_WORKSHOP", "Compressor needs bench repair");
    assert.equal(w.body.lead.jobStatus, "IN_WORKSHOP");
    assert.equal((await job(l.id, "FIXED_ON_SPOT")).status, 409);
    assert.equal((await job(l.id, "NOT_REPAIRED")).status, 400, "needs a reason");
    const d = await job(l.id, "DELIVERED");
    assert.equal(d.body.lead.jobStatus, "REPAIRED");
    assert.equal(d.body.lead.events[0].type, "JOB_UPDATED");
    assert.deepEqual([d.body.lead.events[0].payload.from, d.body.lead.events[0].payload.to], ["IN_WORKSHOP", "REPAIRED"]);
  });
  it("won't track a job on a waiting lead", async () => {
    const l = await newLead();
    assert.equal((await job(l.id, "FIXED_ON_SPOT")).status, 409);
  });
});

describe("bills", () => {
  it("needs the visit outcome first", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    assert.equal((await bill(l.id, { items: [LABOUR], warrantyDays: 30 })).status, 409);
  });

  it("requires part quality and a stated warranty on a repair", async () => {
    const id = await repairedLead();
    const noQuality = await bill(id, { items: [{ ...PART, partQuality: null }], warrantyDays: 30 });
    assert.equal(noQuality.status, 400);
    assert.ok(noQuality.body.error.details["items.partQuality"]);
    const noWarranty = await bill(id, { items: [PART] });
    assert.equal(noWarranty.status, 400);
    assert.ok(noWarranty.body.error.details.warrantyDays);
  });

  it("totals parts and labour, with the visit charge adjusted in", async () => {
    const id = await repairedLead();
    const r = await bill(id, { items: [PART, LABOUR], warrantyDays: 90, warrantyNote: "On the capacitor only" });
    assert.equal(r.status, 200);
    const b = r.body.lead.bill;
    assert.equal(b.itemsTotalPaise, 200000);
    assert.equal(b.totalPaise, 200000, "visit charge is not added on top");
    assert.equal(b.visitChargePaise, 29900);
    assert.equal(b.items[0].partQuality, "ORIGINAL");
    assert.equal(b.warrantyDays, 90);
    // editing replaces the bill
    const e = await bill(id, { items: [LABOUR], warrantyDays: 0 });
    assert.equal(e.body.lead.bill.items.length, 1);
    assert.equal(e.body.lead.bill.warrantyDays, 0, "no warranty, but stated");
  });

  it("never charges less than the visit charge for a small repair", async () => {
    const id = await repairedLead();
    const r = await bill(id, { items: [{ ...LABOUR, unitPricePaise: 10000 }], warrantyDays: 7 });
    assert.equal(r.body.lead.bill.totalPaise, 29900);
  });

  it("bills only the visit charge when not repaired", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    await job(l.id, "NOT_REPAIRED", "Board damaged beyond repair");
    assert.equal((await bill(l.id, { items: [LABOUR] })).status, 400);
    const r = await bill(l.id, { items: [] });
    assert.equal(r.status, 200);
    assert.equal(r.body.lead.bill.totalPaise, 29900);
    assert.equal(r.body.lead.bill.repaired, false);
    assert.equal(r.body.lead.bill.warrantyDays, null);
  });

  it("uses the visit charge the vendor types, and keeps it when an edit leaves it out", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    await job(l.id, "NOT_REPAIRED", "Board damaged beyond repair");
    const r = await bill(l.id, { items: [], visitChargePaise: 45000 });
    assert.equal(r.status, 200);
    assert.equal(r.body.lead.bill.visitChargePaise, 45000);
    assert.equal(r.body.lead.bill.totalPaise, 45000);
    const zero = await bill(l.id, { items: [], visitChargePaise: 0 });
    assert.equal(zero.body.lead.bill.totalPaise, 0, "a vendor can charge nothing for the visit");
    const kept = await bill(l.id, { items: [] });
    assert.equal(kept.body.lead.bill.visitChargePaise, 0, "an older app that doesn't send it keeps the earlier charge");
    assert.equal((await bill(l.id, { items: [], visitChargePaise: -100 })).status, 400);
  });
});

describe("payment", () => {
  it("needs a bill, checks who can be paid, takes commission only for in-app vendor payments", async () => {
    const id = await repairedLead();
    assert.equal((await pay(id, "IN_APP")).status, 409, "no bill yet");
    await bill(id, { items: [PART, LABOUR], warrantyDays: 90 });
    assert.equal((await pay(id, "DIRECT_TO_GIZMOCARE")).status, 400, "vendor jobs aren't paid to GizmoCare directly");
    const r = await pay(id, "IN_APP");
    assert.equal(r.status, 200);
    assert.equal(r.body.lead.jobStatus, "COMPLETED");
    assert.equal(r.body.lead.bill.commissionPercent, 10, "default setting");
    assert.equal(r.body.lead.bill.commissionPaise, 20000);
    assert.equal(r.body.lead.bill.paymentReference, "UPI 123");
    assert.equal((await bill(id, { items: [LABOUR], warrantyDays: 1 })).status, 409, "paid bills are locked");
    assert.equal((await pay(id, "IN_APP")).status, 409, "only once");
  });

  it("no commission when the customer pays the vendor directly", async () => {
    const id = await repairedLead();
    await bill(id, { items: [LABOUR], warrantyDays: 30 });
    const r = await pay(id, "DIRECT_TO_VENDOR");
    assert.equal(r.body.lead.bill.commissionPaise, null);
  });

  it("uses the commission setting at the time of payment", async () => {
    await admin.patch("/settings").send({ commissionPercent: 7.5 });
    const id = await repairedLead();
    await bill(id, { items: [PART, LABOUR], warrantyDays: 90 });
    const r = await pay(id, "IN_APP");
    assert.equal(r.body.lead.bill.commissionPercent, 7.5);
    assert.equal(r.body.lead.bill.commissionPaise, 15000);
    await admin.patch("/settings").send({ commissionPercent: 10 });
  });

  it("in-house jobs are paid to GizmoCare or in the app, never to a vendor", async () => {
    const l = await newLead();
    await agent.post(`/leads/${l.id}/in-house`).send({ technicianId: techId });
    await job(l.id, "FIXED_ON_SPOT");
    await bill(l.id, { items: [LABOUR], warrantyDays: 30 });
    assert.equal((await pay(l.id, "DIRECT_TO_VENDOR")).status, 400);
    const r = await pay(l.id, "DIRECT_TO_GIZMOCARE");
    assert.equal(r.status, 200);
    assert.equal(r.body.lead.bill.commissionPaise, null);
  });
});

describe("reassigning", () => {
  it("takes the lead back before the visit; the first vendor keeps the charge; the next vendor pays", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    const alphaAfterCharge = await balance("Alpha");
    assert.equal((await agent.post(`/leads/${l.id}/reassign`).send({})).status, 400, "needs a reason");

    const before = Date.now();
    const r = await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Alpha's technician is sick today" });
    assert.equal(r.status, 200);
    const d = r.body.lead as LeadDetail;
    assert.equal(d.status, "NEW");
    assert.equal(d.jobStatus, null);
    assert.equal(d.assignedVendor, null);
    const mins = (Date.parse(d.assignDeadlineAt) - before) / 60_000;
    assert.ok(mins > 14.9 && mins < 15.2, "fresh timer");
    assert.equal(d.events[0]!.type, "REASSIGNED");
    assert.equal(d.events[0]!.payload.pointsKept, 20);
    assert.equal(await balance("Alpha"), alphaAfterCharge, "no points returned");

    const sugg = (await agent.get(`/leads/${l.id}/suggestions`)).body.suggestions as LeadSuggestions;
    assert.equal(sugg.vendors.find((x) => x.businessName === "Alpha")!.hadThisLead, true);
    const betaBefore = await balance("Beta");
    const t = await transfer(l.id, "Beta");
    assert.equal(await balance("Beta"), betaBefore - 20);
    assert.equal(t.pointsCharged, 20, "shows the current vendor's charge");
  });

  it("works for in-house jobs too", async () => {
    const l = await newLead();
    await agent.post(`/leads/${l.id}/in-house`).send({ technicianId: techId });
    const r = await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Arjun is needed elsewhere" });
    assert.equal(r.status, 200);
    assert.equal(r.body.lead.events[0].payload.from, "Arjun (in-house)");
    assert.equal(r.body.lead.events[0].payload.pointsKept, null);
  });

  it("isn't allowed once the visit has happened", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    await job(l.id, "TAKEN_TO_WORKSHOP");
    const r = await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Changed our mind" });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /before the visit/);
  });

  it("asks for a new day and slot when the booked slot has passed", async () => {
    const l = await newLead();
    await transfer(l.id, "Alpha");
    await db.update(s.leads).set({ requestedDate: day(-1) }).where(eq(s.leads.id, l.id));
    const r1 = await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Vendor didn't show up" });
    assert.equal(r1.status, 400);
    assert.ok(r1.body.error.details.requestedDate);
    const r2 = await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Vendor didn't show up", requestedDate: day(2), timeSlot: "15-18" });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.lead.requestedDate, day(2));
    assert.equal(r2.body.lead.events[0].payload.newSlot, "15-18");
  });

  it("lets the fresh timer run out again after reassigning", async () => {
    const l = await newLead();
    await db.update(s.leads).set({ assignDeadlineAt: new Date(Date.now() - 60_000) }).where(eq(s.leads.id, l.id));
    await runLeadTimers();
    await transfer(l.id, "Alpha");
    await agent.post(`/leads/${l.id}/reassign`).send({ reason: "Reassign test" });
    await db.update(s.leads).set({ assignDeadlineAt: new Date(Date.now() - 60_000) }).where(eq(s.leads.id, l.id));
    await runLeadTimers();
    const events = (await agent.get(`/leads/${l.id}`)).body.lead.events as { type: string }[];
    assert.equal(events.filter((e) => e.type === "TIMER_ENDED").length, 2);
  });
});

describe("inbox tabs", () => {
  it("splits assigned leads into given to vendors and in-house", async () => {
    const counts = (await agent.get("/leads")).body.counts;
    assert.ok(counts.vendor > 0);
    assert.ok(counts.in_house > 0);
    const vendor = (await agent.get("/leads").query({ view: "vendor" })).body.leads as { status: string }[];
    assert.ok(vendor.length && vendor.every((l) => l.status === "TRANSFERRED"));
    const inHouse = (await agent.get("/leads").query({ view: "in_house" })).body.leads as { status: string }[];
    assert.ok(inHouse.length && inHouse.every((l) => l.status === "IN_HOUSE"));
  });
});
