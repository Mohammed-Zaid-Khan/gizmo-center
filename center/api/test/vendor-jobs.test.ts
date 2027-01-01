import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { indiaNow, type LeadDetail, type VendorJobDetail } from "@gizmocare/shared";
import { pool } from "../src/db/client.js";
import { ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let manager: Agent, agent: Agent, alpha: Agent, beta: Agent;
const v: Record<string, string> = {};
const PHONES = { Alpha: "+919002000001", Beta: "+919002000002" };
let seq = 0;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function newLead(): Promise<LeadDetail> {
  seq++;
  const r = await agent.post("/leads").send({
    customer: { name: "Meena Rao", phone: `98890${String(10000 + seq)}` },
    serviceId: ids.services.AC, // visit charge ₹299
    areaId: ids.areas["HSR Layout"],
    problemText: "Split AC not cooling",
    addressLine: "Flat 402, Lakeview Apartments, HSR Layout",
    requestedDate: day(1),
    timeSlot: "12-15",
  });
  assert.equal(r.status, 201);
  return r.body.lead;
}
async function transferredTo(vendor: "Alpha" | "Beta") {
  const l = await newLead();
  assert.equal((await agent.post(`/leads/${l.id}/transfer`).send({ vendorId: v[vendor] })).status, 200);
  return l.id;
}
const PART = { kind: "PART", description: "Capacitor 35 µF", quantity: 1, unitPricePaise: 150000, partQuality: "ORIGINAL" };
const LABOUR = { kind: "LABOUR", description: "Gas top-up and service", quantity: 1, unitPricePaise: 50000 };

before(async () => {
  await resetDatabase();
  [manager, agent] = await Promise.all([loginAs("manager@test.local"), loginAs("agent@test.local")]);
  for (const name of ["Alpha", "Beta"] as const) {
    const r = await manager.post("/vendors").send({ businessName: `${name} Cooling`, ownerName: "Owner", phone: PHONES[name], type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
    v[name] = r.body.vendor.id;
    await manager.post(`/vendors/${v[name]}/status`).send({ status: "APPROVED" });
    await manager.post(`/vendors/${v[name]}/subscriptions`).send({ planId: ids.plans.Starter });
    await manager.post(`/vendors/${v[name]}/points`).send({ kind: "RECHARGE", change: 1000, note: "test points" });
  }
  [alpha, beta] = await Promise.all([loginVendor(PHONES.Alpha), loginVendor(PHONES.Beta)]);
});
after(() => pool.end());

let jobId: string;

describe("seeing jobs", () => {
  it("a vendor sees only jobs transferred to them, with the customer's details", async () => {
    jobId = await transferredTo("Alpha");
    const waiting = await newLead(); // not transferred to anyone
    const list = (await alpha.get("/vendor/jobs")).body.jobs;
    assert.equal(list.length, 1);
    assert.equal(list[0].id, jobId);
    assert.equal(list[0].contactUnlocked, true);
    assert.equal(list[0].customerPhone, "+919889010001");
    assert.equal(list[0].jobStatus, "SCHEDULED");
    assert.deepEqual((await beta.get("/vendor/jobs")).body.jobs, []);
    assert.equal((await beta.get(`/vendor/jobs/${jobId}`)).status, 404, "another vendor's job doesn't exist for them");
    assert.equal((await alpha.get(`/vendor/jobs/${waiting.id}`)).status, 404, "a waiting lead isn't a job");
    assert.equal((await alpha.get("/vendor/home")).body.home.activeJobs, 1);
  });

  it("job details: visit charge, points charged, history without staff names", async () => {
    await agent.post(`/leads/${jobId}/notes`).send({ note: "Internal: customer is a VIP, handle with care" });
    const job = (await alpha.get(`/vendor/jobs/${jobId}`)).body.job as VendorJobDetail;
    assert.equal(job.visitChargePaise, 29900);
    assert.equal(job.pointsCharged, 20);
    assert.deepEqual(job.events.map((e) => `${e.type}:${e.by}`), ["TRANSFERRED:gizmocare"]);
    assert.ok(!JSON.stringify(job).includes("VIP"), "internal notes never reach the vendor");
    assert.ok(!JSON.stringify(job).includes("Arun Agent"), "no staff names");
  });

  it("staff can't use the vendor job routes", async () => {
    assert.equal((await manager.get("/vendor/jobs")).status, 401);
  });
});

describe("doing the job", () => {
  it("follows the same stage rules as Center", async () => {
    assert.equal((await alpha.post(`/vendor/jobs/${jobId}/stage`).send({ action: "DELIVERED" })).status, 409, "can't deliver before taking it to the workshop");
    assert.equal((await alpha.post(`/vendor/jobs/${jobId}/stage`).send({ action: "NOT_REPAIRED" })).status, 400, "needs a reason");
    assert.equal((await beta.post(`/vendor/jobs/${jobId}/stage`).send({ action: "FIXED_ON_SPOT" })).status, 404, "other vendor can't act");
    const r = await alpha.post(`/vendor/jobs/${jobId}/stage`).send({ action: "TAKEN_TO_WORKSHOP", note: "Compressor needs checking" });
    assert.equal(r.status, 200);
    assert.equal(r.body.job.jobStatus, "IN_WORKSHOP");
    const d = await alpha.post(`/vendor/jobs/${jobId}/stage`).send({ action: "DELIVERED" });
    assert.equal(d.body.job.jobStatus, "REPAIRED");
    assert.deepEqual(d.body.job.events.slice(0, 2).map((e: { action: string; by: string }) => `${e.action}:${e.by}`), ["DELIVERED:you", "TAKEN_TO_WORKSHOP:you"]);
  });

  it("makes the bill with part quality and warranty", async () => {
    const noQuality = await alpha.put(`/vendor/jobs/${jobId}/bill`).send({ items: [{ ...PART, partQuality: null }], warrantyDays: 30 });
    assert.equal(noQuality.status, 400);
    const noWarranty = await alpha.put(`/vendor/jobs/${jobId}/bill`).send({ items: [PART] });
    assert.equal(noWarranty.status, 400);
    const r = await alpha.put(`/vendor/jobs/${jobId}/bill`).send({ items: [PART, LABOUR], warrantyDays: 90 });
    assert.equal(r.status, 200);
    assert.equal(r.body.job.bill.totalPaise, 200000);
    assert.equal(r.body.job.billTotalPaise, 200000);
  });

  it("Center sees what the vendor did, with the vendor's name", async () => {
    const lead = (await agent.get(`/leads/${jobId}`)).body.lead as LeadDetail;
    const byVendor = lead.events.filter((e) => e.actorType === "VENDOR");
    assert.equal(byVendor.length, 3);
    assert.ok(byVendor.every((e) => e.actorName === "Alpha Cooling (vendor app)"));
  });

  it("can only record a direct payment, which completes the job without commission", async () => {
    assert.equal((await alpha.post(`/vendor/jobs/${jobId}/payment`).send({ method: "IN_APP" })).status, 400, "in-app payments come from the gateway");
    const r = await alpha.post(`/vendor/jobs/${jobId}/payment`).send({ method: "DIRECT_TO_VENDOR", reference: "Cash" });
    assert.equal(r.status, 200);
    assert.equal(r.body.job.jobStatus, "COMPLETED");
    assert.equal(r.body.job.bill.commissionPaise, null);
    assert.match(r.body.job.bill.invoiceNumber, /^GC\/\d{4}-\d{2}\/\d{6}$/);
    assert.equal((await alpha.put(`/vendor/jobs/${jobId}/bill`).send({ items: [LABOUR], warrantyDays: 0 })).status, 409, "paid bills are locked");
    assert.deepEqual((await alpha.get("/vendor/jobs")).body.jobs, []);
    assert.equal((await alpha.get("/vendor/jobs?view=done")).body.jobs[0].id, jobId);
    assert.equal((await alpha.get("/vendor/home")).body.home.activeJobs, 0);
  });
});

describe("flagging a customer", () => {
  it("the vendor reports it; the team sees who reported it", async () => {
    const r = await alpha.post(`/vendor/jobs/${jobId}/flag`).send({ reason: "Customer refused to pay the visit charge at first and was rude" });
    assert.equal(r.status, 201);
    assert.equal(r.body.job.flagOpen, true);
    const again = await alpha.post(`/vendor/jobs/${jobId}/flag`).send({ reason: "Reporting the same thing again" });
    assert.equal(again.status, 409);
    assert.match(again.body.error.message, /already reported/);
    const flags = (await agent.get("/flags")).body.flags;
    assert.equal(flags[0].vendorName, "Alpha Cooling");
    assert.equal((await beta.post(`/vendor/jobs/${jobId}/flag`).send({ reason: "Not my job but trying anyway" })).status, 404);
  });
});

describe("when the team takes a job back", () => {
  it("it disappears from the vendor's app at once", async () => {
    const id = await transferredTo("Alpha");
    assert.equal((await alpha.get(`/vendor/jobs/${id}`)).status, 200);
    assert.equal((await agent.post(`/leads/${id}/reassign`).send({ reason: "Vendor can't reach in time" })).status, 200);
    assert.equal((await alpha.get(`/vendor/jobs/${id}`)).status, 404);
    assert.equal((await alpha.post(`/vendor/jobs/${id}/stage`).send({ action: "FIXED_ON_SPOT" })).status, 404);
    assert.ok(!(await alpha.get("/vendor/jobs")).body.jobs.some((j: { id: string }) => j.id === id));
    // given to Beta now: Beta sees it, with only Beta's part of the history
    await agent.post(`/leads/${id}/transfer`).send({ vendorId: v.Beta });
    const b = (await beta.get(`/vendor/jobs/${id}`)).body.job as VendorJobDetail;
    assert.deepEqual(b.events.map((e) => e.type), ["TRANSFERRED"]);
  });
});

describe("paused vendors", () => {
  it("can still finish jobs they already have", async () => {
    const id = await transferredTo("Beta");
    await manager.post(`/vendors/${v.Beta}/status`).send({ status: "SUSPENDED", note: "Late twice this week" });
    assert.equal((await beta.post(`/vendor/jobs/${id}/stage`).send({ action: "FIXED_ON_SPOT" })).status, 200);
  });
});

describe("transferred → in progress → completed", () => {
  it("calling the customer starts the job; one tap completes it with what they charged", async () => {
    const id = await transferredTo("Alpha");
    const item = () => alpha.get("/vendor/jobs?view=all").then((r) => r.body.jobs.find((j: { id: string }) => j.id === id));
    assert.equal((await item()).contactedAt, null, "a new job is waiting for a call");

    const early = await alpha.post(`/vendor/jobs/${id}/complete`).send({});
    assert.equal(early.status, 409, "can't complete before calling the customer");
    assert.match(early.body.error.message, /Call the customer first/);

    const called = await alpha.post(`/vendor/jobs/${id}/called`).send({});
    assert.equal(called.status, 200);
    const firstCall = called.body.job.contactedAt;
    assert.ok(firstCall);
    await alpha.post(`/vendor/jobs/${id}/called`).send({});
    assert.equal((await item()).contactedAt, firstCall, "calling again keeps the first call");
    assert.equal((await beta.post(`/vendor/jobs/${id}/called`).send({})).status, 404, "not another vendor's job");

    assert.equal((await alpha.post(`/vendor/jobs/${id}/complete`).send({ amountRupees: -5 })).status, 400);
    const done = await alpha.post(`/vendor/jobs/${id}/complete`).send({ amountRupees: 850, note: "Replaced the fan capacitor" });
    assert.equal(done.status, 200);
    const job: VendorJobDetail = done.body.job;
    assert.equal(job.jobStatus, "COMPLETED");
    assert.equal(job.billTotalPaise, 85000, "the amount feeds You earned");
    assert.deepEqual(
      job.events.slice(0, 2).map((e) => e.type),
      ["JOB_COMPLETED", "CUSTOMER_CALLED"],
    );
    assert.equal(job.events[0]!.amountPaise, 85000);
    assert.equal((await alpha.post(`/vendor/jobs/${id}/complete`).send({})).status, 409, "only once");

    // Center's lead history shows both steps
    const lead = (await agent.get(`/leads/${id}`)).body.lead as LeadDetail;
    const types = lead.events.map((e) => e.type);
    assert.ok(types.includes("CUSTOMER_CALLED") && types.includes("JOB_COMPLETED"));
  });

  it("the amount is optional", async () => {
    const id = await transferredTo("Alpha");
    await alpha.post(`/vendor/jobs/${id}/called`).send({});
    const done = await alpha.post(`/vendor/jobs/${id}/complete`).send({});
    assert.equal(done.status, 200);
    assert.equal(done.body.job.billTotalPaise, null);
  });
});
