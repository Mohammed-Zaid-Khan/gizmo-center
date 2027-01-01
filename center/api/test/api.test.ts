import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import * as s from "../src/db/schema.js";
import { expireSubscriptions } from "../src/lib/points.js";
import { app, ids, loginAs, resetDatabase, vendorInput } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent, agent: Agent;

before(async () => {
  await resetDatabase();
  [admin, manager, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local"), loginAs("agent@test.local")]);
});
after(async () => {
  await pool.end();
});

describe("access", () => {
  it("rejects requests without login", async () => {
    const res = await request(app).get("/vendors");
    assert.equal(res.status, 401);
  });
  it("lets every role read, only editors write", async () => {
    assert.equal((await agent.get("/vendors")).status, 200);
    const res = await agent.post("/vendors").send(vendorInput());
    assert.equal(res.status, 403);
  });
  it("treats a malformed id as not found", async () => {
    assert.equal((await agent.get("/vendors/not-a-uuid")).status, 404);
  });
});

describe("vendors", () => {
  it("checks the input and explains what's wrong", async () => {
    const res = await manager.post("/vendors").send(vendorInput({ serviceIds: [], phone: "123" }));
    assert.equal(res.status, 400);
    assert.ok(res.body.error.details.serviceIds);
    assert.ok(res.body.error.details.phone);
  });

  it("creates a vendor as PENDING with a normalised phone", async () => {
    const res = await manager.post("/vendors").send(vendorInput());
    assert.equal(res.status, 201);
    assert.equal(res.body.vendor.status, "PENDING");
    assert.equal(res.body.vendor.phone, "+919845012345");
    assert.equal(res.body.vendor.pointsBalance, 0);
  });

  it("gives a friendly message for a duplicate phone", async () => {
    const res = await manager.post("/vendors").send(vendorInput({ businessName: "Other", phone: "+91 98450-12345" }));
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /phone number already exists/);
  });

  it("rejects services that don't exist", async () => {
    const res = await manager.post("/vendors").send(vendorInput({ phone: "9000000001", serviceIds: ["00000000-0000-4000-8000-000000000000"] }));
    assert.equal(res.status, 400);
  });

  it("needs a reason to suspend, and refuses a no-op status change", async () => {
    const v = (await manager.post("/vendors").send(vendorInput({ phone: "9000000002" }))).body.vendor;
    assert.equal((await manager.post(`/vendors/${v.id}/status`).send({ status: "SUSPENDED" })).status, 400);
    assert.equal((await manager.post(`/vendors/${v.id}/status`).send({ status: "PENDING" })).status, 400);
    const ok = await manager.post(`/vendors/${v.id}/status`).send({ status: "SUSPENDED", note: "Customer complaints" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.vendor.status, "SUSPENDED");
  });

  it("updates services and areas, and adds technicians", async () => {
    const v = (await manager.post("/vendors").send(vendorInput({ phone: "9000000003" }))).body.vendor;
    const upd = await manager.patch(`/vendors/${v.id}`).send({ serviceIds: [ids.services.AC, ids.services.MOBILE], type: "SHOP" });
    assert.equal(upd.status, 200);
    assert.equal(upd.body.vendor.serviceIds.length, 2);
    assert.equal(upd.body.vendor.type, "SHOP");
    const t = await manager.post(`/vendors/${v.id}/technicians`).send({ name: "Suresh", phone: "9000000099" });
    assert.equal(t.status, 201);
    assert.equal(t.body.vendor.technicians[0].phone, "+919000000099");
    assert.equal((await manager.patch(`/vendors/${v.id}`).send({})).status, 400);
  });
});

describe("plans and points", () => {
  let vendorId: string;
  before(async () => {
    vendorId = (await manager.post("/vendors").send(vendorInput({ phone: "9111111111" }))).body.vendor.id;
  });

  it("won't add a plan before the vendor is approved", async () => {
    const res = await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
    assert.equal(res.status, 409);
  });

  it("adds a plan's points once approved, one active plan at a time", async () => {
    await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
    const res = await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
    assert.equal(res.status, 201);
    assert.equal(res.body.vendor.pointsBalance, 150);
    assert.equal(res.body.vendor.activeSubscription.planName, "Starter");
    const again = await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
    assert.equal(again.status, 409);
    assert.match(again.body.error.message, /Recharge/);
  });

  it("recharges and adjusts with a reason, never below zero", async () => {
    const r = await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: 50, note: "Paid ₹500 cash" });
    assert.equal(r.status, 201);
    assert.equal(r.body.vendor.pointsBalance, 200);
    assert.equal((await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: -5, note: "oops" })).status, 400);
    assert.equal((await manager.post(`/vendors/${vendorId}/points`).send({ kind: "ADJUSTMENT", change: 10 })).status, 400);
    const tooMuch = await manager.post(`/vendors/${vendorId}/points`).send({ kind: "ADJUSTMENT", change: -1000, note: "test" });
    assert.equal(tooMuch.status, 409);
    assert.match(tooMuch.body.error.message, /Not enough credits/);
  });

  it("never lets two changes at once spend the same points", async () => {
    // balance is 200: five parallel −60s → only 3 can succeed
    const results = await Promise.all(
      Array.from({ length: 5 }, () => manager.post(`/vendors/${vendorId}/points`).send({ kind: "ADJUSTMENT", change: -60, note: "race" })),
    );
    const ok = results.filter((r) => r.status === 201).length;
    assert.equal(ok, 3);
    assert.equal(results.filter((r) => r.status === 409).length, 2);
    const detail = (await manager.get(`/vendors/${vendorId}`)).body.vendor;
    assert.equal(detail.pointsBalance, 20);
    assert.equal(detail.ledger[0].balanceAfter, 20, "latest ledger row matches the real balance");
  });

  it("expires remaining points when the plan ends", async () => {
    await db.update(s.vendorSubscriptions).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(s.vendorSubscriptions.vendorId, vendorId));
    assert.equal(await expireSubscriptions(), 1);
    assert.equal(await expireSubscriptions(), 0, "running again changes nothing");
    const detail = (await manager.get(`/vendors/${vendorId}`)).body.vendor;
    assert.equal(detail.pointsBalance, 0);
    assert.equal(detail.activeSubscription, null);
    assert.equal(detail.ledger[0].reason, "EXPIRY");
    const recharge = await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: 10, note: "after expiry" });
    assert.equal(recharge.status, 409, "no recharge without an active plan");
  });

  it("logs who changed points", async () => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.auditLogs)
      .where(eq(s.auditLogs.entityId, vendorId));
    assert.ok((row?.n ?? 0) >= 5);
  });
});

describe("catalog", () => {
  it("lets editors change a service's point cost", async () => {
    const res = await manager.patch(`/services/${ids.services.AC}`).send({ leadPointCost: 25 });
    assert.equal(res.status, 200);
    assert.equal(res.body.service.leadPointCost, 25);
    assert.equal((await agent.patch(`/services/${ids.services.AC}`).send({ leadPointCost: 1 })).status, 403);
    assert.equal((await manager.patch(`/services/${ids.services.AC}`).send({ leadPointCost: 0 })).status, 400);
  });
  it("adds areas and refuses duplicates", async () => {
    assert.equal((await manager.post("/areas").send({ name: "Whitefield", pincode: "560066" })).status, 201);
    assert.equal((await manager.post("/areas").send({ name: "Whitefield", pincode: "560066" })).status, 409);
    assert.equal((await manager.post("/areas").send({ name: "Bad", pincode: "5600" })).status, 400);
  });
  it("creates and edits plans and in-house technicians", async () => {
    const p = await manager.post("/plans").send({ name: "Pro", pricePaise: 249900, points: 300, validityDays: 30 });
    assert.equal(p.status, 201);
    assert.equal((await manager.patch(`/plans/${p.body.plan.id}`).send({ isActive: false })).body.plan.isActive, false);
    const t = await manager.post("/technicians").send({ name: "Arjun", phone: "9222222222", serviceIds: [ids.services.AC] });
    assert.equal(t.status, 201);
    assert.deepEqual(t.body.technician.serviceIds, [ids.services.AC]);
  });
});

describe("team and settings", () => {
  it("only admins manage the team", async () => {
    assert.equal((await manager.get("/staff")).status, 403);
    assert.equal((await admin.get("/staff")).status, 200);
  });

  it("creates members, refuses duplicate emails, protects the last admin", async () => {
    const res = await admin.post("/staff").send({ name: "Neha", email: "Neha@Test.local", role: "OPS_AGENT", password: "A-long-passw0rd" });
    assert.equal(res.status, 201);
    assert.equal(res.body.staff.email, "neha@test.local");
    assert.equal((await admin.post("/staff").send({ name: "Neha 2", email: "neha@test.local", role: "OPS_AGENT", password: "A-long-passw0rd" })).status, 409);
    const me = (await admin.get("/auth/staff/me")).body.staff;
    assert.equal((await admin.patch(`/staff/${me.id}`).send({ role: "OPS_AGENT" })).status, 400);
    assert.equal((await admin.patch(`/staff/${me.id}`).send({ isActive: false })).status, 400);
  });

  it("logs a member out everywhere when switched off", async () => {
    const neha = await loginAs("neha@test.local", "A-long-passw0rd");
    assert.equal((await neha.get("/auth/staff/me")).status, 200);
    const list = (await admin.get("/staff")).body.staff as { id: string; email: string }[];
    const id = list.find((u) => u.email === "neha@test.local")!.id;
    assert.equal((await admin.patch(`/staff/${id}`).send({ isActive: false })).status, 200);
    assert.equal((await neha.get("/auth/staff/me")).status, 401);
    const relogin = await request(app).post("/auth/staff/login").send({ email: "neha@test.local", password: "A-long-passw0rd" });
    assert.equal(relogin.status, 401);
  });

  it("lets admins change the lead timer within limits", async () => {
    assert.equal((await agent.patch("/settings").send({ leadTimerMinutes: 30 })).status, 403);
    assert.equal((await admin.patch("/settings").send({ leadTimerMinutes: 3 })).status, 400);
    const ok = await admin.patch("/settings").send({ leadTimerMinutes: 30 });
    assert.equal(ok.status, 200);
    assert.equal((await agent.get("/settings")).body.settings.leadTimerMinutes, 30);
    assert.equal((await agent.get("/settings")).body.settings.lowPointsThreshold, 20, "default kept");
  });
});
