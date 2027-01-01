import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { indiaNow, type LeadDetail, type LeadSuggestions } from "@gizmocare/shared";
import { eq } from "drizzle-orm";
import { db, pool } from "../src/db/client.js";
import * as s from "../src/db/schema.js";
import { toVendorLeadView } from "../src/modules/leads/assign.service.js";
import { ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let manager: Agent, agent: Agent;
const v: Record<string, string> = {};
let techId: string;

const tomorrow = () => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
let phoneSeq = 0;

async function newLead(over: Record<string, unknown> = {}): Promise<LeadDetail> {
  phoneSeq++;
  const res = await agent.post("/leads").send({
    customer: { name: "Meena Rao", phone: `98860${String(10000 + phoneSeq)}` },
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "Split AC not cooling",
    addressLine: "Flat 402, Lakeview Apartments, HSR Layout",
    requestedDate: tomorrow(),
    timeSlot: "12-15",
    ...over,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.lead;
}

async function makeVendor(key: string, o: { services: string[]; areas: string[]; approve?: boolean; plan?: boolean }, i: number) {
  const res = await manager.post("/vendors").send({
    businessName: key,
    ownerName: "Owner",
    phone: `90000${String(10000 + i)}`,
    type: "SOLO",
    serviceIds: o.services.map((s) => ids.services[s]),
    areaIds: o.areas.map((a) => ids.areas[a]),
  });
  assert.equal(res.status, 201);
  v[key] = res.body.vendor.id;
  if (o.approve !== false) await manager.post(`/vendors/${v[key]}/status`).send({ status: "APPROVED" });
  if (o.plan) assert.equal((await manager.post(`/vendors/${v[key]}/subscriptions`).send({ planId: ids.plans.Starter })).status, 201);
}

const balance = async (key: string) => (await manager.get(`/vendors/${v[key]}`)).body.vendor.pointsBalance as number;
const suggestions = async (leadId: string) => (await agent.get(`/leads/${leadId}/suggestions`)).body.suggestions as LeadSuggestions;

before(async () => {
  await resetDatabase();
  [manager, agent] = await Promise.all([loginAs("manager@test.local"), loginAs("agent@test.local")]);
  await makeVendor("Alpha AC", { services: ["AC"], areas: ["HSR Layout"], plan: true }, 1);
  await makeVendor("Beta AC", { services: ["AC"], areas: ["HSR Layout"], plan: true }, 2);
  await makeVendor("Gamma AC", { services: ["AC"], areas: ["Koramangala"], plan: true }, 3);
  await makeVendor("Delta AC", { services: ["AC"], areas: ["HSR Layout"] }, 4); // no plan
  await makeVendor("Eps Mobile", { services: ["MOBILE"], areas: ["HSR Layout"], plan: true }, 5); // other service
  await makeVendor("Zeta AC", { services: ["AC"], areas: ["HSR Layout"], approve: false }, 6); // pending
  await makeVendor("Low AC", { services: ["AC"], areas: ["HSR Layout"], plan: true }, 7);
  await manager.post(`/vendors/${v["Low AC"]}/points`).send({ kind: "ADJUSTMENT", change: -145, note: "test: leave 5 points" });
  techId = (await manager.post("/technicians").send({ name: "Arjun", phone: "9222222222", serviceIds: [ids.services.AC] })).body.technician.id;
});
after(async () => {
  await pool.end();
});

describe("suggestions", () => {
  it("lists approved vendors who do the service, best first, with what blocks the rest", async () => {
    const lead = await newLead();
    const s = await suggestions(lead.id);
    assert.equal(s.costPoints, 20);
    const names = s.vendors.map((x) => x.businessName);
    assert.deepEqual(new Set(names), new Set(["Alpha AC", "Beta AC", "Gamma AC", "Delta AC", "Low AC"]), "no other-service or pending vendors");
    assert.deepEqual(new Set(names.slice(0, 2)), new Set(["Alpha AC", "Beta AC"]), "in-area and able to pay come first");
    assert.equal(names[2], "Gamma AC", "outside-area next");
    const gamma = s.vendors[2]!;
    assert.equal(gamma.eligible, true);
    assert.equal(gamma.coversArea, false);
    assert.match(gamma.reason, /Doesn't usually cover HSR Layout/);
    const delta = s.vendors.find((x) => x.businessName === "Delta AC")!;
    assert.deepEqual(delta.blockers, ["NO_ACTIVE_PLAN", "NOT_ENOUGH_POINTS"], "no plan and no points");
    const low = s.vendors.find((x) => x.businessName === "Low AC")!;
    assert.deepEqual(low.blockers, ["NOT_ENOUGH_POINTS"]);
    assert.match(low.reason, /Has 5 credits, needs 20/);
    assert.equal(s.technicians.length, 1);
    assert.equal(s.technicians[0]!.jobsThatDay, 0);
  });
});

describe("transferring", () => {
  let lead: LeadDetail;
  before(async () => {
    lead = await newLead();
  });

  it("refuses a vendor without enough points and changes nothing", async () => {
    const res = await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Low AC"] });
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /Not enough credits/);
    assert.equal(await balance("Low AC"), 5);
    assert.equal((await agent.get(`/leads/${lead.id}`)).body.lead.status, "NEW");
  });

  it("refuses vendors without a plan or not approved, or who don't do the service", async () => {
    assert.match((await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Delta AC"] })).body.error.message, /no active plan/);
    assert.match((await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Zeta AC"] })).body.error.message, /pending/);
    assert.match((await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Eps Mobile"] })).body.error.message, /doesn't do air conditioners/);
  });

  it("needs a confirmed note for a vendor outside their area", async () => {
    const r1 = await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Gamma AC"] });
    assert.equal(r1.status, 409);
    assert.match(r1.body.error.message, /doesn't usually cover HSR Layout/);
    const r2 = await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Gamma AC"], outsideArea: true });
    assert.equal(r2.status, 400, "outside area needs a note");
  });

  it("transfers: takes exactly the service's points, records it, unlocks the vendor", async () => {
    const res = await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Alpha AC"], note: "Called Alpha, they're free at noon" });
    assert.equal(res.status, 200);
    const d = res.body.lead as LeadDetail;
    assert.equal(d.status, "TRANSFERRED");
    assert.equal(d.assignedVendor?.businessName, "Alpha AC");
    assert.equal(d.assignedByName, "Arun Agent");
    assert.equal(d.pointsCharged, 20);
    assert.equal(d.events[0]!.type, "TRANSFERRED");
    assert.equal(d.events[0]!.payload.balanceAfter, 130);
    assert.equal(d.events[0]!.payload.note, "Called Alpha, they're free at noon");
    assert.equal(await balance("Alpha AC"), 130);
    const ledger = (await manager.get(`/vendors/${v["Alpha AC"]}`)).body.vendor.ledger;
    assert.equal(ledger[0].reason, "LEAD_TRANSFER");
    assert.equal(ledger[0].leadId, lead.id);
    assert.equal(ledger[0].change, -20);
  });

  it("won't assign the same lead twice, and says who did it", async () => {
    const res = await agent.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Beta AC"] });
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /already transferred by Arun Agent/);
    assert.equal(await balance("Beta AC"), 150);
  });

  it("then ranks the vendor who just got a lead below one who hasn't", async () => {
    const next = await newLead();
    const names = (await suggestions(next.id)).vendors.map((x) => x.businessName);
    assert.ok(names.indexOf("Beta AC") < names.indexOf("Alpha AC"));
  });

  it("allows outside-area transfers with a note", async () => {
    const l = await newLead();
    const res = await agent.post(`/leads/${l.id}/transfer`).send({ vendorId: v["Gamma AC"], outsideArea: true, note: "Gamma agreed to travel" });
    assert.equal(res.status, 200);
    assert.equal(res.body.lead.events[0].payload.outsideArea, true);
  });

  it("lets only one of two people assigning at the same moment win, charging once", async () => {
    const l = await newLead();
    const before = (await balance("Alpha AC")) + (await balance("Beta AC"));
    const [a, b] = await Promise.all([
      agent.post(`/leads/${l.id}/transfer`).send({ vendorId: v["Alpha AC"] }),
      manager.post(`/leads/${l.id}/transfer`).send({ vendorId: v["Beta AC"] }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const afterSum = (await balance("Alpha AC")) + (await balance("Beta AC"));
    assert.equal(before - afterSum, 20, "points taken only once");
  });

  it("won't transfer cancelled leads or to suspended vendors", async () => {
    const l = await newLead();
    await agent.post(`/leads/${l.id}/cancel`).send({ reason: "Customer cancelled" });
    assert.equal((await agent.post(`/leads/${l.id}/transfer`).send({ vendorId: v["Beta AC"] })).status, 409);
    const l2 = await newLead();
    await manager.post(`/vendors/${v["Beta AC"]}/status`).send({ status: "SUSPENDED", note: "Complaints" });
    const res = await agent.post(`/leads/${l2.id}/transfer`).send({ vendorId: v["Beta AC"] });
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /suspended/);
    await manager.post(`/vendors/${v["Beta AC"]}/status`).send({ status: "APPROVED" });
  });
});

describe("in-house", () => {
  it("assigns to an active technician who does the service, no points involved", async () => {
    const l = await newLead();
    const res = await agent.post(`/leads/${l.id}/in-house`).send({ technicianId: techId, note: "Arjun is nearby" });
    assert.equal(res.status, 200);
    assert.equal(res.body.lead.status, "IN_HOUSE");
    assert.equal(res.body.lead.assignedTechnician.name, "Arjun");
    assert.equal(res.body.lead.pointsCharged, null);
    const next = await newLead();
    assert.equal((await suggestions(next.id)).technicians[0]!.jobsThatDay, 1, "counts his jobs that day");
  });

  it("refuses technicians who don't do the service or are switched off", async () => {
    const mobileLead = await newLead({ serviceId: ids.services.MOBILE });
    assert.equal((await agent.post(`/leads/${mobileLead.id}/in-house`).send({ technicianId: techId })).status, 409);
    await manager.patch(`/technicians/${techId}`).send({ isActive: false });
    const l = await newLead();
    const res = await agent.post(`/leads/${l.id}/in-house`).send({ technicianId: techId });
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /switched off/);
  });
});

describe("what vendors can see (rule 12)", () => {
  const base = {
    id: "l1",
    serviceName: "Air conditioners",
    problemText: "Not cooling",
    areaName: "HSR Layout",
    areaPincode: "560102",
    requestedDate: "2026-12-20",
    timeSlot: "12-15" as const,
    customerName: "Meena Rao",
    customerPhone: "+919886011111",
    addressLine: "Flat 402",
  };
  it("hides name, phone and address before transfer and from other vendors", () => {
    const waiting = toVendorLeadView({ ...base, status: "NEW", assignedVendorId: null }, "vendor-a");
    assert.equal(waiting.customerPhone, null);
    assert.equal(waiting.addressLine, null);
    assert.equal(waiting.customerName, null);
    const other = toVendorLeadView({ ...base, status: "TRANSFERRED", assignedVendorId: "vendor-a" }, "vendor-b");
    assert.equal(other.contactUnlocked, false);
    assert.equal(other.customerPhone, null);
  });
  it("shows them to the vendor it was transferred to", () => {
    const mine = toVendorLeadView({ ...base, status: "TRANSFERRED", assignedVendorId: "vendor-a" }, "vendor-a");
    assert.equal(mine.contactUnlocked, true);
    assert.equal(mine.customerPhone, "+919886011111");
    assert.equal(mine.addressLine, "Flat 402");
  });
});

// The expiry job only runs every few minutes, so an ended plan can still be marked ACTIVE
describe("a plan that has ended but is not yet marked expired", () => {
  it("can't pay for a transfer or take a recharge", async () => {
    await makeVendor("Late AC", { services: ["AC"], areas: ["HSR Layout"], plan: true }, 20);
    await db
      .update(s.vendorSubscriptions)
      .set({ endsAt: new Date(Date.now() - 1000) })
      .where(eq(s.vendorSubscriptions.vendorId, v["Late AC"]!));
    const before = await balance("Late AC");
    const lead = await newLead();

    const found = (await suggestions(lead.id)).vendors.find((x) => x.id === v["Late AC"])!;
    assert.equal(found.eligible, false);
    assert.deepEqual(found.blockers, ["NO_ACTIVE_PLAN"]);

    const transfer = await manager.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Late AC"] });
    assert.equal(transfer.status, 409, JSON.stringify(transfer.body));
    const recharge = await manager.post(`/vendors/${v["Late AC"]}/points`).send({ kind: "RECHARGE", change: 10, note: "too late" });
    assert.equal(recharge.status, 409, JSON.stringify(recharge.body));
    assert.equal(await balance("Late AC"), before, "no points moved");
  });
});

describe("a lead taken back from a vendor", () => {
  it("doesn't put that vendor ahead of others for the same lead", async () => {
    await makeVendor("Again AC", { services: ["AC"], areas: ["HSR Layout"], plan: true }, 21);
    const lead = await newLead();
    assert.equal((await manager.post(`/leads/${lead.id}/transfer`).send({ vendorId: v["Again AC"] })).status, 200);
    assert.equal((await manager.post(`/leads/${lead.id}/reassign`).send({ reason: "Did not show up" })).status, 200);

    const list = (await suggestions(lead.id)).vendors;
    const at = list.findIndex((x) => x.id === v["Again AC"]);
    assert.ok(list.every((x, i) => i < at === (x.eligible && !x.hadThisLead)), "after everyone else who can take it, before the blocked");
    assert.match(list[at]!.reason, /takes credits again/);
  });
});
