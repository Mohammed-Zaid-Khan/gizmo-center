import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { indiaNow, type LeadDetail, type VendorAlert } from "@gizmocare/shared";
import { db, pool } from "../src/db/client.js";
import { vendorAlerts, vendorPushTokens, vendorSubscriptions } from "../src/db/schema.js";
import { alertPlansEnding, deliverPendingAlerts, sentPushes } from "../src/lib/alerts.js";
import { lastLoggedCode, sentJobSms } from "../src/lib/sms.js";
import { startLiveListener, stopLiveListener } from "../src/modules/live/live.js";
import { app, ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent, agent: Agent, alpha: Agent, beta: Agent;
const v: Record<string, string> = {};
const PHONES = { Alpha: "+919004000001", Beta: "+919004000002" };
const TOKEN_A = "ExponentPushToken[alphaPhone1234567]";
let seq = 0;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Runs delivery until nothing is waiting (a delivery round may already be running from the request). */
async function settle() {
  for (let i = 0; i < 20; i++) {
    await deliverPendingAlerts();
    const [p] = await db.select({ n: sql<number>`count(*)::int` }).from(vendorAlerts).where(sql`(push_status = 'PENDING' or sms_status = 'PENDING') and attempts < 3`);
    if (!p?.n) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("alerts still pending");
}

async function transferTo(vendor: "Alpha" | "Beta") {
  seq++;
  const l = await agent.post("/leads").send({
    customer: { name: "Secret Customer", phone: `98892${String(10000 + seq)}` },
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "AC not cooling",
    addressLine: "99, Hidden Street, HSR Layout",
    requestedDate: day(1),
    timeSlot: "12-15",
  });
  const r = await agent.post(`/leads/${l.body.lead.id}/transfer`).send({ vendorId: v[vendor] });
  return { id: l.body.lead.id as string, status: r.status };
}
const alertsOf = async (a: Agent) => (await a.get("/vendor/alerts")).body as { alerts: VendorAlert[]; unread: number };

before(async () => {
  await resetDatabase();
  [admin, manager, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local"), loginAs("agent@test.local")]);
  for (const name of ["Alpha", "Beta"] as const) {
    const r = await manager.post("/vendors").send({ businessName: `${name} Cooling`, ownerName: "Owner", phone: PHONES[name], type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
    v[name] = r.body.vendor.id;
    await manager.post(`/vendors/${v[name]}/status`).send({ status: "APPROVED" });
    await manager.post(`/vendors/${v[name]}/subscriptions`).send({ planId: ids.plans.Starter }); // 150 points
  }
  [alpha, beta] = await Promise.all([loginVendor(PHONES.Alpha), loginVendor(PHONES.Beta)]);
  await settle();
});
after(async () => {
  await stopLiveListener();
  await pool.end();
});

describe("approval", () => {
  it("approving a vendor tells them", async () => {
    const { alerts } = await alertsOf(alpha);
    assert.equal(alerts[0]!.kind, "ACCOUNT_APPROVED");
  });
});

describe("new job alerts", () => {
  it("a phone-less vendor gets the in-app alert and an SMS backup, without customer details", async () => {
    await alpha.post("/vendor/alerts/read").send({});
    const smsBefore = sentJobSms().length;
    const { id } = await transferTo("Alpha");
    await settle();
    const { alerts, unread } = await alertsOf(alpha);
    assert.equal(unread, 1);
    assert.equal(alerts[0]!.kind, "NEW_JOB");
    assert.equal(alerts[0]!.leadId, id);
    assert.equal(alerts[0]!.data.service, "Air conditioners");
    assert.equal(alerts[0]!.data.area, "HSR Layout");
    assert.match(String(alerts[0]!.data.when), /12 – 3 pm$/);
    const sms = sentJobSms().slice(smsBefore);
    assert.equal(sms.length, 1);
    assert.equal(sms[0]!.phone, PHONES.Alpha);
    assert.ok(!JSON.stringify({ alerts, sms }).match(/Secret|Hidden|98892/), "no customer name, address or phone");
    const lead = (await agent.get(`/leads/${id}`)).body.lead as LeadDetail;
    assert.deepEqual(
      lead.vendorAlerts.map((a) => `${a.kind}:${a.push}:${a.sms}`),
      ["NEW_JOB:NO_DEVICE:SENT"],
    );
  });

  it("with a phone registered, it's a push and no SMS", async () => {
    assert.equal((await alpha.post("/vendor/push-tokens").send({ token: "not-a-token", platform: "android" })).status, 400);
    assert.equal((await alpha.post("/vendor/push-tokens").send({ token: TOKEN_A, platform: "android" })).status, 200);
    const smsBefore = sentJobSms().length;
    const pushBefore = sentPushes().length;
    const { id } = await transferTo("Alpha");
    await settle();
    const push = sentPushes().slice(pushBefore);
    assert.equal(push.length, 1);
    assert.equal(push[0]!.to, TOKEN_A);
    assert.equal(push[0]!.title, "New job: Air conditioners");
    assert.equal(push[0]!.data.leadId, id);
    assert.equal(push[0]!.channelId, "jobs");
    assert.equal(sentJobSms().length, smsBefore, "no SMS when the push went out");
    const lead = (await agent.get(`/leads/${id}`)).body.lead as LeadDetail;
    assert.equal(lead.vendorAlerts[0]!.push, "SENT");
    assert.equal(lead.vendorAlerts[0]!.sms, "NONE");
  });

  it("a failed transfer sends nothing", async () => {
    const before = (await alertsOf(beta)).alerts.length;
    await manager.post(`/vendors/${v.Beta}/points`).send({ kind: "ADJUSTMENT", change: -150, note: "test: empty" });
    const { status } = await transferTo("Beta");
    assert.equal(status, 409);
    assert.equal((await alertsOf(beta)).alerts.length, before);
    await manager.post(`/vendors/${v.Beta}/points`).send({ kind: "ADJUSTMENT", change: 150, note: "test: back" });
  });

  it("warns once when points drop below the low-points line", async () => {
    // Alpha: 150 - 20 - 20 = 110; low line 20 → needs 5 more jobs to cross it
    for (let i = 0; i < 5; i++) await transferTo("Alpha");
    await settle();
    const low = (await alertsOf(alpha)).alerts.filter((a) => a.kind === "LOW_POINTS");
    assert.equal(low.length, 1);
    assert.equal(low[0]!.data.balance, 10);
  });
});

describe("other alerts", () => {
  it("job taken back", async () => {
    const { id } = await transferTo("Beta");
    await agent.post(`/leads/${id}/reassign`).send({ reason: "Customer changed the time" });
    await settle();
    const a = (await alertsOf(beta)).alerts[0]!;
    assert.equal(a.kind, "JOB_REMOVED");
    assert.equal(a.leadId, id);
  });

  it("payout, pause", async () => {
    await admin.patch("/settings").send({ commissionPercent: 10 });
    const { id } = await transferTo("Beta");
    await beta.post(`/vendor/jobs/${id}/stage`).send({ action: "FIXED_ON_SPOT" });
    await beta.put(`/vendor/jobs/${id}/bill`).send({ items: [{ kind: "LABOUR", description: "Service", quantity: 1, unitPricePaise: 100000 }], warrantyDays: 30 });
    await agent.post(`/leads/${id}/payment`).send({ method: "IN_APP" });
    await admin.post(`/vendors/${v.Beta}/payouts`).send({ amountPaise: 90000, reference: "UTR 1122" });
    await manager.post(`/vendors/${v.Beta}/status`).send({ status: "SUSPENDED", note: "Late twice" });
    await settle();
    const kinds = (await alertsOf(beta)).alerts.slice(0, 2).map((a) => a.kind);
    assert.deepEqual(kinds, ["ACCOUNT_SUSPENDED", "PAYOUT"]);
    const payout = (await alertsOf(beta)).alerts[1]!;
    assert.equal(payout.data.amount, "₹900");
    assert.equal(payout.data.reference, "UTR 1122");
  });

  it("plan ending in 3 days: once per plan", async () => {
    await db
      .update(vendorSubscriptions)
      .set({ endsAt: new Date(Date.now() + 2 * 86_400_000 + 3_600_000) })
      .where(and(eq(vendorSubscriptions.vendorId, v.Alpha!), eq(vendorSubscriptions.status, "ACTIVE")));
    assert.equal(await alertPlansEnding(), 1);
    assert.equal(await alertPlansEnding(), 0, "not again for the same plan");
    const a = (await alertsOf(alpha)).alerts.find((x) => x.kind === "PLAN_ENDING")!;
    assert.equal(a.data.days, 3);
    assert.equal(a.data.plan, "Starter");
  });

  it("document rejected (app sign-up)", async () => {
    // reuse Alpha: a rejection note reaches the vendor; it's the vendor's own document
    await db.execute(sql`insert into vendor_documents (vendor_id, kind, storage_key, content_type, size_bytes) values (${v.Alpha}, 'GOV_ID', 'vendor-docs/00000000-0000-0000-0000-000000000000', 'image/jpeg', 10)`);
    await manager.post(`/vendors/${v.Alpha}/documents/GOV_ID/review`).send({ decision: "REJECTED", note: "Blurry photo" });
    await settle();
    const a = (await alertsOf(alpha)).alerts[0]!;
    assert.equal(a.kind, "DOCUMENT_REJECTED");
    assert.deepEqual(a.data, { document: "GOV_ID", note: "Blurry photo" });
  });
});

describe("alert list and phones", () => {
  it("mark all read; each vendor sees only their own", async () => {
    assert.ok((await alertsOf(alpha)).unread > 0);
    await alpha.post("/vendor/alerts/read").send({});
    assert.equal((await alertsOf(alpha)).unread, 0);
    assert.ok((await alertsOf(beta)).unread > 0, "Beta's alerts untouched");
    assert.ok((await alertsOf(beta)).alerts.every((a) => !["NEW_JOB"].includes(a.kind) || a.leadId !== null));
    assert.equal((await manager.get("/vendor/alerts")).status, 401);
  });

  it("a phone moves to whoever logs in on it; logging out removes it", async () => {
    await beta.post("/vendor/push-tokens").send({ token: TOKEN_A, platform: "android" });
    const pushBefore = sentPushes().length;
    await manager.post(`/vendors/${v.Beta}/status`).send({ status: "APPROVED" });
    await settle();
    assert.equal(sentPushes().slice(pushBefore).length, 1, "Beta's alert went to the phone");
    assert.equal((await alpha.delete("/vendor/push-tokens").send({ token: TOKEN_A })).status, 200);
    await beta.delete("/vendor/push-tokens").send({ token: TOKEN_A });
    await transferTo("Beta");
    await settle();
    const lead = (await alertsOf(beta)).alerts[0]!;
    assert.equal(lead.kind, "NEW_JOB");
    const [row] = await db.select().from(vendorAlerts).where(eq(vendorAlerts.vendorId, v.Beta!)).orderBy(sql`created_at desc`).limit(1);
    assert.equal(row!.pushStatus, "NO_DEVICE");
  });

  it("keeps at most 10 phones per vendor", async () => {
    for (let i = 0; i < 12; i++) assert.equal((await beta.post("/vendor/push-tokens").send({ token: `ExponentPushToken[betaPhone${String(i).padStart(4, "0")}]`, platform: "ios" })).status, 200);
    const rows = await db.select().from(vendorPushTokens).where(eq(vendorPushTokens.vendorId, v.Beta!));
    assert.equal(rows.length, 10);
    assert.ok(rows.some((r) => r.token.endsWith("0011]")), "the newest phone is kept");
    assert.ok(!rows.some((r) => r.token.endsWith("0000]")), "the oldest phone is dropped");
    await db.delete(vendorPushTokens).where(eq(vendorPushTokens.vendorId, v.Beta!));
  });

  it("gives up after 3 tries", async () => {
    await db.update(vendorAlerts).set({ pushStatus: "PENDING", attempts: 3 }).where(eq(vendorAlerts.vendorId, v.Alpha!));
    await deliverPendingAlerts();
    const [still] = await db.select({ n: sql<number>`count(*)::int` }).from(vendorAlerts).where(and(eq(vendorAlerts.vendorId, v.Alpha!), eq(vendorAlerts.pushStatus, "PENDING")));
    assert.ok(still!.n > 0, "not picked up again");
    await db.update(vendorAlerts).set({ pushStatus: "FAILED" }).where(eq(vendorAlerts.vendorId, v.Alpha!));
  });
});

describe("vendor live updates", () => {
  it("an open vendor web app hears about its own new job, and only its own", async () => {
    await manager.post(`/vendors/${v.Alpha}/points`).send({ kind: "RECHARGE", change: 100, note: "test: more points" });
    await startLiveListener();
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    const open = async (agentCookie: string) => {
      const ctrl = new AbortController();
      const res = await fetch(`http://localhost:${port}/vendor/live`, { headers: { cookie: agentCookie }, signal: ctrl.signal });
      return { res, ctrl, reader: res.body!.getReader() };
    };
    try {
      const cookieOf = async (phone: string) => {
        await db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
        const json = { "content-type": "application/json" };
        await fetch(`http://localhost:${port}/vendor-auth/otp`, { method: "POST", headers: json, body: JSON.stringify({ phone }) });
        const r = await fetch(`http://localhost:${port}/vendor-auth/verify`, { method: "POST", headers: json, body: JSON.stringify({ phone, code: lastLoggedCode(phone) }) });
        return r.headers.get("set-cookie")!.split(";")[0]!;
      };
      const alphaCookie = await cookieOf(PHONES.Alpha);
      const betaCookie = await cookieOf(PHONES.Beta);
      const a = await open(alphaCookie);
      const b = await open(betaCookie);
      assert.equal(a.res.headers.get("content-type"), "text/event-stream");
      const { id, status } = await transferTo("Alpha");
      assert.equal(status, 200);
      let text = "";
      const deadline = Date.now() + 5000;
      while (!text.includes(id) && Date.now() < deadline) text += new TextDecoder().decode((await a.reader.read()).value);
      assert.match(text, /"kind":"alert","alertKind":"NEW_JOB"/);
      // Beta: give it a moment, then make sure nothing about Alpha's job arrived
      const betaRead = Promise.race([b.reader.read().then((r) => new TextDecoder().decode(r.value)), new Promise<string>((r) => setTimeout(() => r(""), 700))]);
      const betaText = await betaRead;
      assert.ok(!betaText.includes(id));
      a.ctrl.abort();
      b.ctrl.abort();
      assert.equal((await fetch(`http://localhost:${port}/vendor/live`)).status, 401);
    } finally {
      server.close();
    }
  });
});
