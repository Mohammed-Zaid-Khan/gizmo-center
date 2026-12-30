import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { indiaNow, type AmcPlanRow, type CheckoutStart, type CustomerAmcContract } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { amcContracts, pointsLedger } from "../src/db/schema.js";
import { env } from "../src/lib/env.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { contractDates } from "../src/modules/amc/amc.service.js";
import { app, ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
let admin: Agent, agent: Agent, me: Agent, other: Agent, vendor: Agent;
let vendorId: string;
let plan: AmcPlanRow;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function customerLogin(phone: string) {
  await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const a = request.agent(app);
  await a.post("/customer-auth/otp").set(json).send({ phone });
  assert.equal((await a.post("/customer-auth/verify").set(json).send({ phone, code: lastLoggedCode(phone) })).status, 200);
  return a;
}

const PLAN = { name: "AC care", serviceId: "", audience: "HOME", pricePaise: 199900, visitsPerYear: 3, vendorFeePaise: 30000, description: "Three AC service visits a year, parts extra." };
const BUY = () => ({ planId: plan.id, name: "Kiran Rao", areaId: ids.areas["HSR Layout"], addressLine: "Flat 9, Green Park, HSR Layout", deviceNote: "2 split ACs, LG" });

/** Buys the plan with a test payment; returns the active contract. */
async function buy(agentFor = me): Promise<CustomerAmcContract> {
  const r = await agentFor.post("/customer/amc").send(BUY());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const paid = await agentFor.post(`/customer/amc/${r.body.contractId}/pay/test-complete`).send({ orderId: r.body.checkout.orderId, outcome: "success" });
  assert.equal(paid.body.result, "PAID");
  return (paid.body.contracts as CustomerAmcContract[]).find((c) => c.id === r.body.contractId)!;
}
const contracts = async (a = me) => (await a.get("/customer/amc")).body.contracts as CustomerAmcContract[];

before(async () => {
  await resetDatabase();
  [admin, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("agent@test.local")]);
  PLAN.serviceId = ids.services.AC!;
  // a vendor WITHOUT a plan or points: AMC visits need neither
  const v = await admin.post("/vendors").send({ businessName: "Breeze AC", ownerName: "Owner", phone: "+919004000001", type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
  vendorId = v.body.vendor.id;
  await admin.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
  vendor = await loginVendor("+919004000001");
  [me, other] = [await customerLogin("+919886040001"), await customerLogin("+919886040002")];
  env.PAYMENT_DRIVER = "test";
});
after(() => pool.end());

describe("plans in Center", () => {
  it("managers make and edit plans; agents only read; the public list hides the vendor fee and plans off sale", async () => {
    assert.equal((await agent.post("/amc-plans").send(PLAN)).status, 403);
    const bad = await admin.post("/amc-plans").send({ ...PLAN, visitsPerYear: 0, description: "x" });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.visitsPerYear && bad.body.error.details.description);
    const r = await admin.post("/amc-plans").send(PLAN);
    assert.equal(r.status, 201);
    plan = r.body.plans[0];
    assert.equal(plan.serviceCode, "AC");
    await admin.post("/amc-plans").send({ ...PLAN, name: "Old plan", isActive: false });
    assert.equal((await agent.get("/amc-plans")).body.plans.length, 2);
    const pub = (await request(app).get("/public/amc-plans")).body.plans;
    assert.equal(pub.length, 1);
    assert.equal(pub[0].vendorFeePaise, undefined);
    assert.equal(pub[0].pricePaise, 199900);
  });
});

describe("buying a plan on the website", () => {
  it("saves it unpaid, then a payment makes it active for 12 months with the plan's numbers copied", async () => {
    assert.equal((await request(app).post("/customer/amc").set(json).send(BUY())).status, 401);
    const r = await me.post("/customer/amc").send(BUY());
    assert.equal(r.status, 201);
    const c = r.body.checkout as CheckoutStart;
    assert.equal(c.amountPaise, 199900);
    assert.match(c.description, /AC care/);
    let mine = await contracts();
    assert.equal(mine[0]!.status, "PENDING_PAYMENT");
    assert.equal(mine[0]!.canBookVisit, false);
    const again = await me.post("/customer/amc").send({ ...BUY(), deviceNote: "1 split AC, Daikin" });
    assert.equal(again.body.contractId, r.body.contractId, "re-starting updates the same unpaid plan");
    assert.equal(again.body.checkout.orderId, c.orderId, "and re-uses its payment");
    assert.equal((await other.post(`/customer/amc/${r.body.contractId}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" })).status, 404);

    const paid = await me.post(`/customer/amc/${r.body.contractId}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" });
    assert.equal(paid.body.result, "PAID");
    mine = paid.body.contracts;
    const plan1 = mine[0]!;
    assert.equal(plan1.status, "ACTIVE");
    assert.deepEqual([plan1.startDate, plan1.endDate], [contractDates(12).startDate, contractDates(12).endDate]);
    assert.equal(plan1.deviceNote, "1 split AC, Daikin");
    assert.equal(plan1.visitsLeft, 3);
    assert.equal(plan1.canBookVisit, true);
    assert.equal(plan1.paidHow, "ONLINE");
    assert.equal((plan1 as unknown as { vendorFeePaise?: number }).vendorFeePaise, undefined, "customers don't see the vendor fee");
    assert.equal((await me.post(`/customer/amc/${r.body.contractId}/pay`).send({})).status, 409, "already paid");

    await admin.patch(`/amc-plans/${plan.id}`).send({ ...PLAN, pricePaise: 299900 });
    assert.equal((await contracts())[0]!.pricePaise, 199900, "a later price change doesn't touch a bought plan");
    await admin.patch(`/amc-plans/${plan.id}`).send(PLAN);

    const list = (await agent.get("/amc-contracts").query({ status: "ACTIVE" })).body.contracts;
    assert.equal(list.length, 1);
    assert.equal(list[0].customerPhone, "+919886040001");
    assert.match(list[0].paymentReference, /^pay_test_/);
  });

  it("contract dates: 12 months less a day, month ends handled", () => {
    assert.deepEqual(contractDates(12, "2026-12-23"), { startDate: "2026-12-23", endDate: "2027-12-22" });
    assert.deepEqual(contractDates(1, "2027-01-31"), { startDate: "2027-01-31", endDate: "2027-03-02" });
    assert.deepEqual(contractDates(12, "2028-02-29"), { startDate: "2028-02-29", endDate: "2029-02-28" });
  });
});

describe("service visits on a plan", () => {
  let contractId: string;
  let visitId: string;

  it("a visit lands in the Center inbox tagged AMC, with the plan's address", async () => {
    contractId = (await contracts())[0]!.id;
    const r = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(2), timeSlot: "09-12", note: "Bedroom AC drips water" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    visitId = r.body.bookingId;
    const lead = (await agent.get(`/leads/${visitId}`)).body.lead;
    assert.equal(lead.amcPlanName, "AC care");
    assert.equal(lead.addressLine, "Flat 9, Green Park, HSR Layout");
    assert.match(lead.problemText, /AMC service visit \(AC care\): 1 split AC, Daikin\. Bedroom AC drips water/);
    const waiting = (await agent.get("/leads").query({ view: "waiting" })).body.leads;
    assert.equal(waiting.find((l: { id: string }) => l.id === visitId).amcPlanName, "AC care");
    const booking = (await me.get(`/customer/bookings/${visitId}`)).body.booking;
    assert.equal(booking.visitChargePaise, 0);
    assert.equal(booking.amcPlanName, "AC care");
    const c = (await contracts())[0]!;
    assert.equal(c.visitsUsed, 1);
    assert.equal(c.canBookVisit, false, "one visit at a time");
    assert.equal(c.openVisitId, visitId);
  });

  it("one open visit at a time; dates must be inside the plan", async () => {
    const twice = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(3), timeSlot: "09-12" });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.code, "VISIT_OPEN");
    assert.equal((await other.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(3), timeSlot: "09-12" })).status, 404);
  });

  it("no points and no vendor plan needed; no visit charge; a zero bill is covered by the plan; the vendor earns the fee", async () => {
    const sug = (await agent.get(`/leads/${visitId}/suggestions`)).body.suggestions;
    assert.equal(sug.costPoints, 0);
    assert.equal(sug.vendors[0].eligible, true, "a vendor with no plan can take AMC visits");
    assert.equal((await agent.post(`/leads/${visitId}/transfer`).send({ vendorId })).status, 200);
    const ledger = await db.select().from(pointsLedger).where(eq(pointsLedger.vendorId, vendorId));
    assert.equal(ledger.length, 0, "no points taken");

    const job = (await vendor.get(`/vendor/jobs/${visitId}`)).body.job;
    assert.deepEqual(job.amc, { planName: "AC care", vendorFeePaise: 30000 });
    assert.equal(job.visitChargePaise, 0);
    await vendor.post(`/vendor/jobs/${visitId}/stage`).send({ action: "FIXED_ON_SPOT" });
    const bill = await vendor.put(`/vendor/jobs/${visitId}/bill`).send({ repaired: true, warrantyDays: 0, items: [] });
    assert.equal(bill.status, 200, JSON.stringify(bill.body));
    assert.equal((await vendor.get(`/vendor/jobs/${visitId}`)).body.job.bill.totalPaise, 0);
    assert.equal((await vendor.post(`/vendor/jobs/${visitId}/payment`).send({ method: "DIRECT_TO_VENDOR" })).status, 400, "nothing to pay");
    const done = await vendor.post(`/vendor/jobs/${visitId}/payment`).send({ method: "AMC_COVERED" });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const lead = (await agent.get(`/leads/${visitId}`)).body.lead;
    assert.equal(lead.jobStatus, "COMPLETED");
    assert.equal(lead.bill.paymentMethod, "AMC_COVERED");
    assert.equal(lead.bill.commissionPaise, null);
    const money = (await admin.get(`/vendors/${vendorId}/money`)).body.money;
    assert.equal(money.amcFeesPaise, 30000);
    assert.equal(money.owedPaise, 30000, "GizmoCare owes the vendor the plan's visit fee");
    const c = (await contracts())[0]!;
    assert.equal(c.canBookVisit, true);
    assert.equal(c.visitsLeft, 2);
    assert.equal(c.visits[0]!.stage, "COMPLETED");
  });

  it("parts on an AMC visit: the customer pays for them (online here); commission on the parts, plus the fee", async () => {
    const v = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(4), timeSlot: "12-15" });
    const id = v.body.bookingId;
    await agent.post(`/leads/${id}/transfer`).send({ vendorId });
    await vendor.post(`/vendor/jobs/${id}/stage`).send({ action: "FIXED_ON_SPOT" });
    await vendor.put(`/vendor/jobs/${id}/bill`).send({ repaired: true, warrantyDays: 30, items: [{ kind: "PART", description: "Drain pipe", quantity: 1, unitPricePaise: 40000, partQuality: "ORIGINAL" }] });
    assert.equal((await vendor.post(`/vendor/jobs/${id}/payment`).send({ method: "AMC_COVERED" })).status, 400, "parts must be paid");
    const c = (await me.post(`/customer/bookings/${id}/pay`).send({})).body.checkout as CheckoutStart;
    assert.equal(c.amountPaise, 40000, "only the parts, no visit charge");
    await me.post(`/customer/bookings/${id}/pay/test-complete`).send({ orderId: c.orderId, outcome: "success" });
    const money = (await admin.get(`/vendors/${vendorId}/money`)).body.money;
    assert.equal(money.amcFeesPaise, 60000);
    assert.equal(money.owedPaise, 60000 + 40000 - 4000, "two visit fees + parts minus 10% commission");
  });

  it("AMC_COVERED only for AMC visits", async () => {
    const phone = await agent.post("/leads").send({ customer: { name: "Someone", phone: "9886049999" }, serviceId: ids.services.AC, areaId: ids.areas["HSR Layout"], problemText: "AC broken", addressLine: "1, Main Road, HSR", requestedDate: day(1), timeSlot: "12-15" });
    const id = phone.body.lead.id;
    const t = await admin.post("/technicians").send({ name: "Inhouse Tech", phone: "9004000077", serviceIds: [ids.services.AC] });
    await agent.post(`/leads/${id}/in-house`).send({ technicianId: t.body.technician.id });
    await agent.post(`/leads/${id}/job`).send({ action: "NOT_REPAIRED", note: "Needs a new unit" });
    await agent.put(`/leads/${id}/bill`).send({ repaired: false, items: [] });
    const r = await agent.post(`/leads/${id}/payment`).send({ method: "AMC_COVERED" });
    assert.equal(r.status, 400);
    assert.match(r.body.error.details.method[0], /Only AMC visits/);
  });

  it("all visits used, cancelled visits give the visit back, ended plans can't be used", async () => {
    const third = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(5), timeSlot: "12-15" });
    assert.equal(third.status, 201);
    assert.equal((await me.post(`/customer/bookings/${third.body.bookingId}/cancel`).send({ reason: "TIME" })).status, 200);
    assert.equal((await contracts())[0]!.visitsLeft, 1, "the cancelled visit doesn't count");
    const last = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(5), timeSlot: "15-18" });
    assert.equal(last.status, 201);
    await agent.post(`/leads/${last.body.bookingId}/cancel`).send({ reason: "test: free the open slot" });
    await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(6), timeSlot: "15-18" });
    const over = await me.post(`/customer/amc/${contractId}/visits`).send({ requestedDate: day(7), timeSlot: "15-18" });
    assert.equal(over.status, 409);
    assert.ok(["VISIT_OPEN", "NO_VISITS_LEFT"].includes(over.body.error.code));

    const fresh = await buy(other);
    await db.update(amcContracts).set({ endDate: day(3) }).where(eq(amcContracts.id, fresh.id));
    const late = await other.post(`/customer/amc/${fresh.id}/visits`).send({ requestedDate: day(5), timeSlot: "09-12" });
    assert.equal(late.status, 400);
    assert.match(late.body.error.details.requestedDate[0], /plan ends on/);
    await db.update(amcContracts).set({ startDate: day(-400), endDate: day(-1) }).where(eq(amcContracts.id, fresh.id));
    assert.equal((await contracts(other))[0]!.status, "EXPIRED");
    const ended = await other.post(`/customer/amc/${fresh.id}/visits`).send({ requestedDate: day(1), timeSlot: "09-12" });
    assert.equal(ended.status, 409);
    assert.match(ended.body.error.message, /ended/);
  });
});

describe("Center: phone sales, marking paid, cancelling", () => {
  it("sells a plan paid in cash (active now), marks an unpaid one paid, and cancels", async () => {
    assert.equal((await agent.post("/amc-contracts").send({ ...BUY(), phone: "9886041111", reference: "Cash receipt 42" })).status, 403);
    const sold = await admin.post("/amc-contracts").send({ ...BUY(), name: "Phone Buyer", phone: "9886041111", reference: "Cash receipt 42" });
    assert.equal(sold.status, 201, JSON.stringify(sold.body));
    assert.equal(sold.body.contract.status, "ACTIVE");
    assert.equal(sold.body.contract.paidHow, "OFFLINE");
    assert.match(sold.body.contract.ref, /^AMC-[0-9A-F]{6}$/);

    const third = await customerLogin("+919886041112");
    const pending = (await third.post("/customer/amc").send(BUY())).body.contractId;
    const act = await admin.post(`/amc-contracts/${pending}/activate`).send({ reference: "UPI 1234" });
    assert.equal(act.body.contract.status, "ACTIVE");
    assert.equal((await admin.post(`/amc-contracts/${pending}/activate`).send({ reference: "again" })).status, 409);

    const cancel = await admin.post(`/amc-contracts/${sold.body.contract.id}/cancel`).send({ reason: "Customer moved out of Bengaluru" });
    assert.equal(cancel.body.contract.status, "CANCELLED");
    const buyer = await customerLogin("+919886041111");
    assert.equal((await contracts(buyer)).length, 0, "cancelled plans aren't shown to the customer");
  });

  it("a plan paid online after the team already marked it paid goes to review", async () => {
    const fourth = await customerLogin("+919886041113");
    const r = await fourth.post("/customer/amc").send(BUY());
    await admin.post(`/amc-contracts/${r.body.contractId}/activate`).send({ reference: "Cash" });
    const late = await fourth.post(`/customer/amc/${r.body.contractId}/pay/test-complete`).send({ orderId: r.body.checkout.orderId, outcome: "success" });
    assert.equal(late.body.result, "NEEDS_REVIEW");
  });
});
