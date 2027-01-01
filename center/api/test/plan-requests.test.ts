import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { VendorDetail, VendorWallet } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import * as s from "../src/db/schema.js";
import { ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let manager: Agent, partner: Agent, pending: Agent;
let vendorId: string, proId: string;
const PHONE = "+919003000001";

before(async () => {
  await resetDatabase();
  manager = await loginAs("manager@test.local");
  const [pro] = await db.insert(s.plans).values({ name: "Pro", pricePaise: 299900, points: 600, validityDays: 30 }).returning();
  proId = pro!.id;
  const r = await manager.post("/vendors").send({ businessName: "Ask Cooling", ownerName: "Owner", phone: PHONE, type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
  vendorId = r.body.vendor.id;
  await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
  const w = await manager.post("/vendors").send({ businessName: "Waiting Fix", ownerName: "Owner", phone: "+919003000002", type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
  assert.equal(w.status, 201);
  [partner, pending] = await Promise.all([loginVendor(PHONE), loginVendor("+919003000002")]);
});
after(() => pool.end());

const wallet = async () => (await partner.get("/vendor/wallet")).body.wallet as VendorWallet;
const detail = async () => (await manager.get(`/vendors/${vendorId}`)).body.vendor as VendorDetail;

describe("asking for a plan from the app", () => {
  it("the partner asks; Center sees it on the vendor and in the bell", async () => {
    assert.equal((await wallet()).planRequest, null);
    const r = await partner.post("/vendor/plan-requests").send({ planId: ids.plans.Starter });
    assert.equal(r.status, 201);
    assert.equal(r.body.wallet.planRequest.planName, "Starter");
    assert.equal((await detail()).planRequest?.planName, "Starter");
    const bell = (await manager.get("/live/notifications")).body.notifications as { title: string; body: string; href: string }[];
    const ask = bell.find((n) => n.title === "Plan request");
    assert.ok(ask, "shows under the bell");
    assert.equal(ask.body, "Ask Cooling wants the Starter plan");
    assert.equal(ask.href, `/vendors/${vendorId}`);
  });

  it("asking again replaces the request; the partner can take it back", async () => {
    await partner.post("/vendor/plan-requests").send({ planId: proId });
    assert.equal((await wallet()).planRequest?.planName, "Pro");
    const open = await db.$count(s.planRequests, (await import("drizzle-orm")).sql`status = 'OPEN'`);
    assert.equal(open, 1, "only one open request");
    const del = await partner.delete("/vendor/plan-requests").send({});
    assert.equal(del.status, 200);
    assert.equal(del.body.wallet.planRequest, null);
    assert.equal((await detail()).planRequest, null);
  });

  it("adding the plan in Center closes the request", async () => {
    await partner.post("/vendor/plan-requests").send({ planId: ids.plans.Starter });
    assert.equal((await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter })).status, 201);
    const w = await wallet();
    assert.equal(w.planRequest, null);
    assert.equal(w.activePlan?.name, "Starter");
    assert.equal(w.pointsBalance, 150);
    const again = await partner.post("/vendor/plan-requests").send({ planId: ids.plans.Starter });
    assert.equal(again.status, 409, "already on this plan");
  });

  it("upgrading: the team switches the plan now and the credits left carry over", async () => {
    await partner.post("/vendor/plan-requests").send({ planId: proId });
    const plain = await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: proId });
    assert.equal(plain.status, 409, "without switchNow an active plan blocks it");
    assert.match(plain.body.error.message, /Switch plans/);
    const sw = await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: proId, switchNow: true });
    assert.equal(sw.status, 201);
    const v = sw.body.vendor as VendorDetail;
    assert.equal(v.activeSubscription?.planName, "Pro");
    assert.equal(v.pointsBalance, 750, "150 left + 600 from Pro");
    assert.equal(v.subscriptions.find((x) => x.planName === "Starter")?.status, "CANCELLED");
    assert.equal(v.planRequest, null);
  });

  it("partners waiting for approval can't ask; unknown plans are refused", async () => {
    assert.equal((await pending.post("/vendor/plan-requests").send({ planId: proId })).status, 403);
    assert.equal((await partner.post("/vendor/plan-requests").send({ planId: "00000000-0000-4000-8000-000000000000" })).status, 400);
    assert.equal((await partner.post("/vendor/plan-requests").send({})).status, 400);
  });
});
