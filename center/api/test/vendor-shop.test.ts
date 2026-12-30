import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { indiaNow, type LeadDetail, type VendorWallet } from "@gizmocare/shared";
import { pool } from "../src/db/client.js";
import { ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent, agent: Agent, shop: Agent, solo: Agent, otherShop: Agent;
const v: Record<string, string> = {};
const PHONES = { Shop: "+919003000001", Solo: "+919003000002", Other: "+919003000003" };
let seq = 0;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function jobFor(vendor: string) {
  seq++;
  const l = await agent.post("/leads").send({
    customer: { name: "Asha Iyer", phone: `98891${String(10000 + seq)}` },
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "AC leaking water",
    addressLine: "22, 1st Main, HSR Layout",
    requestedDate: day(1),
    timeSlot: "09-12",
  });
  assert.equal((await agent.post(`/leads/${l.body.lead.id}/transfer`).send({ vendorId: v[vendor] })).status, 200);
  return l.body.lead.id as string;
}

before(async () => {
  await resetDatabase();
  [admin, manager, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local"), loginAs("agent@test.local")]);
  for (const [name, type] of [["Shop", "SHOP"], ["Solo", "SOLO"], ["Other", "SHOP"]] as const) {
    const r = await manager.post("/vendors").send({ businessName: `${name} Repairs`, ownerName: "Owner", phone: PHONES[name], type, serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
    v[name] = r.body.vendor.id;
    await manager.post(`/vendors/${v[name]}/status`).send({ status: "APPROVED" });
    await manager.post(`/vendors/${v[name]}/subscriptions`).send({ planId: ids.plans.Starter });
  }
  await manager.post(`/vendors/${v.Shop}/points`).send({ kind: "RECHARGE", change: 100, note: "Paid ₹500 by UPI" });
  [shop, solo, otherShop] = await Promise.all([loginVendor(PHONES.Shop), loginVendor(PHONES.Solo), loginVendor(PHONES.Other)]);
});
after(() => pool.end());

describe("wallet: points, plan and money", () => {
  it("shows the balance, plan, plans on sale and points history", async () => {
    await admin.post("/plans").send({ name: "Pro", pricePaise: 299900, points: 500, validityDays: 30 });
    await admin.post("/plans").send({ name: "Old plan", pricePaise: 9900, points: 10, validityDays: 7 }).then((r) => admin.patch(`/plans/${r.body.plan?.id ?? r.body.plans?.[0]?.id}`).send({ isActive: false }));
    const jobId = await jobFor("Shop"); // 20 points
    const w = (await shop.get("/vendor/wallet")).body.wallet as VendorWallet;
    assert.equal(w.pointsBalance, 150 + 100 - 20);
    assert.equal(w.lowPointsThreshold, 20);
    assert.equal(w.activePlan!.name, "Starter");
    assert.ok(w.activePlan!.daysLeft >= 29 && w.activePlan!.daysLeft <= 30);
    assert.deepEqual(w.plans.map((p) => p.name), ["Starter", "Pro"], "cheapest first");
    assert.deepEqual(w.points.map((p) => p.reason), ["LEAD_TRANSFER", "RECHARGE", "PLAN_PURCHASE"]);
    assert.equal(w.points[0]!.serviceName, "Air conditioners");
    assert.equal(w.points[0]!.leadId, jobId);
    assert.equal(w.points[1]!.note, "Paid ₹500 by UPI");
    assert.equal(w.points[0]!.balanceAfter, 230);
    assert.ok(!JSON.stringify(w).includes("Manoj"), "no staff names");
  });

  it("shows money owed after in-app payments, and payouts without staff names", async () => {
    const id = await jobFor("Shop");
    await shop.post(`/vendor/jobs/${id}/stage`).send({ action: "FIXED_ON_SPOT" });
    await shop.put(`/vendor/jobs/${id}/bill`).send({ items: [{ kind: "LABOUR", description: "Drain pipe fix", quantity: 1, unitPricePaise: 100000 }], warrantyDays: 30 });
    await agent.post(`/leads/${id}/payment`).send({ method: "IN_APP" }); // recorded by GizmoCare
    await admin.post(`/vendors/${v.Shop}/payouts`).send({ amountPaise: 50000, reference: "UTR 998877", note: "Internal: weekly batch 12" });
    const m = ((await shop.get("/vendor/wallet")).body.wallet as VendorWallet).money;
    assert.equal(m.inAppTotalPaise, 100000);
    assert.equal(m.commissionPaise, 10000);
    assert.equal(m.earnedPaise, 90000);
    assert.equal(m.paidOutPaise, 50000);
    assert.equal(m.owedPaise, 40000);
    assert.deepEqual(Object.keys(m.payouts[0]!).sort(), ["amountPaise", "id", "paidAt", "reference"]);
  });

  it("shows GizmoCare's support number once an admin sets it", async () => {
    assert.equal(((await shop.get("/vendor/wallet")).body.wallet as VendorWallet).supportPhone, null);
    assert.equal((await admin.patch("/settings").send({ supportPhone: "12345" })).status, 400);
    assert.equal((await manager.patch("/settings").send({ supportPhone: "9845012345" })).status, 403, "admins only, like other settings");
    assert.equal((await admin.patch("/settings").send({ supportPhone: "98450 12345" })).status, 200);
    assert.equal(((await shop.get("/vendor/wallet")).body.wallet as VendorWallet).supportPhone, "+919845012345");
    assert.equal((await shop.get("/vendor/home")).body.home.supportPhone, "+919845012345");
  });

  it("is only the vendor's own", async () => {
    const other = (await otherShop.get("/vendor/wallet")).body.wallet as VendorWallet;
    assert.equal(other.money.owedPaise, 0);
    assert.equal(other.pointsBalance, 150);
    assert.equal((await manager.get("/vendor/wallet")).status, 401);
  });
});

describe("shop technicians", () => {
  let techA: string, techB: string;

  it("are for shops only", async () => {
    assert.equal((await solo.get("/vendor/technicians")).status, 403);
    assert.equal((await solo.post("/vendor/technicians").send({ name: "Ravi", phone: "9111111111" })).status, 403);
  });

  it("a shop adds, edits and switches off its technicians", async () => {
    const a = await shop.post("/vendor/technicians").send({ name: "Ravi Kumar", phone: "91111 11111" });
    assert.equal(a.status, 201);
    techA = a.body.technicians[0].id;
    const dup = await shop.post("/vendor/technicians").send({ name: "Ravi again", phone: "9111111111" });
    assert.equal(dup.status, 409);
    assert.deepEqual(dup.body.error.details.phone, ["Already added"]);
    assert.equal((await shop.post("/vendor/technicians").send({ name: "", phone: "123" })).status, 400);
    const b = await shop.post("/vendor/technicians").send({ name: "Salma Begum", phone: "9222222222" });
    techB = b.body.technicians.find((t: { name: string }) => t.name === "Salma Begum").id;
    const edited = await shop.patch(`/vendor/technicians/${techA}`).send({ name: "Ravi K." });
    assert.equal(edited.body.technicians.find((t: { id: string }) => t.id === techA).name, "Ravi K.");
    assert.equal((await shop.patch(`/vendor/technicians/${techA}`).send({})).status, 400, "nothing to change");
    // Center sees the same technicians on the vendor page
    const d = (await manager.get(`/vendors/${v.Shop}`)).body.vendor;
    assert.equal(d.technicians.length, 2);
  });

  it("another shop can't touch them", async () => {
    assert.equal((await otherShop.patch(`/vendor/technicians/${techA}`).send({ isActive: false })).status, 404);
    assert.deepEqual((await otherShop.get("/vendor/technicians")).body.technicians, []);
  });

  it("a shop gives a job to a technician; Center sees who", async () => {
    const id = await jobFor("Shop");
    assert.equal((await solo.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA })).status, 403);
    assert.equal((await otherShop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA })).status, 404, "not their job");
    const otherTech = (await otherShop.post("/vendor/technicians").send({ name: "Not yours", phone: "9333333333" })).body.technicians[0].id;
    assert.equal((await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: otherTech })).status, 400, "another shop's technician");
    const r = await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA });
    assert.equal(r.status, 200);
    assert.equal(r.body.job.technicianName, "Ravi K.");
    assert.equal(r.body.job.events[0].type, "TECH_ASSIGNED");
    assert.equal(r.body.job.events[0].technicianName, "Ravi K.");
    assert.equal((await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA })).status, 400, "already has it");
    const lead = (await agent.get(`/leads/${id}`)).body.lead as LeadDetail;
    assert.deepEqual(lead.vendorTechnician, { name: "Ravi K.", phone: "+919111111111" });
    assert.equal((await shop.get("/vendor/technicians")).body.technicians.find((t: { id: string }) => t.id === techA).activeJobs, 1);
    const list = (await shop.get("/vendor/jobs")).body.jobs.find((j: { id: string }) => j.id === id);
    assert.equal(list.technicianName, "Ravi K.");
  });

  it("switched-off technicians can't get jobs; jobs can be taken off a technician", async () => {
    const id = await jobFor("Shop");
    await shop.patch(`/vendor/technicians/${techB}`).send({ isActive: false });
    assert.equal((await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techB })).status, 400);
    await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA });
    const off = await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: null });
    assert.equal(off.body.job.technicianName, null);
    assert.equal(off.body.job.events[0].technicianName, null);
  });

  it("completed jobs are fixed; a job taken back by GizmoCare loses its technician", async () => {
    const id = await jobFor("Shop");
    await shop.post(`/vendor/jobs/${id}/technician`).send({ technicianId: techA });
    assert.equal((await agent.post(`/leads/${id}/reassign`).send({ reason: "Customer asked for another shop" })).status, 200);
    assert.equal((await agent.get(`/leads/${id}`)).body.lead.vendorTechnician, null);

    const done = await jobFor("Shop");
    await shop.post(`/vendor/jobs/${done}/stage`).send({ action: "NOT_REPAIRED", note: "Part not available" });
    await shop.put(`/vendor/jobs/${done}/bill`).send({ items: [] });
    await shop.post(`/vendor/jobs/${done}/payment`).send({ method: "DIRECT_TO_VENDOR" });
    assert.equal((await shop.post(`/vendor/jobs/${done}/technician`).send({ technicianId: techA })).status, 409);
  });
});
