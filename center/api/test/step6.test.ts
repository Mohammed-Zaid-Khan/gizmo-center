import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import request from "supertest";
import { indiaNow, type LeadDetail } from "@gizmocare/shared";
import { pool } from "../src/db/client.js";
import { env } from "../src/lib/env.js";
import { financialYear } from "../src/modules/leads/jobs.service.js";
import { listenUrl, startLiveListener, stopLiveListener } from "../src/modules/live/live.js";
import { app, ids, loginAs, PASSWORD, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent, agent: Agent;
let vendorId: string;
let seq = 0;
const day = (n: number) => new Date(Date.parse(`${indiaNow().date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function newLead(phone?: string): Promise<LeadDetail> {
  seq++;
  const res = await agent.post("/leads").send({
    customer: { name: "Meena Rao", phone: phone ?? `98880${String(10000 + seq)}` },
    serviceId: ids.services.AC,
    areaId: ids.areas["HSR Layout"],
    problemText: "Split AC not cooling",
    addressLine: "Flat 402, Lakeview Apartments, HSR Layout",
    requestedDate: day(1),
    timeSlot: "12-15",
  });
  assert.equal(res.status, 201);
  return res.body.lead;
}

/** A vendor job, repaired and billed ₹2,000 (parts ₹1,500 + labour ₹500), not yet paid. */
async function billedVendorJob() {
  const l = await newLead();
  assert.equal((await agent.post(`/leads/${l.id}/transfer`).send({ vendorId })).status, 200);
  await agent.post(`/leads/${l.id}/job`).send({ action: "FIXED_ON_SPOT" });
  await agent.put(`/leads/${l.id}/bill`).send({
    items: [
      { kind: "PART", description: "Capacitor", quantity: 1, unitPricePaise: 150000, partQuality: "ORIGINAL" },
      { kind: "LABOUR", description: "Service", quantity: 1, unitPricePaise: 50000 },
    ],
    warrantyDays: 90,
  });
  return l.id;
}

before(async () => {
  await resetDatabase();
  [admin, manager, agent] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local"), loginAs("agent@test.local")]);
  const v = await manager.post("/vendors").send({
    businessName: "Alpha AC",
    ownerName: "Owner",
    phone: "9002010001",
    type: "SHOP",
    gstin: "29abcde1234f1z5",
    serviceIds: [ids.services.AC],
    areaIds: [ids.areas["HSR Layout"]],
  });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  vendorId = v.body.vendor.id;
  await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
  await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
  await manager.post(`/vendors/${vendorId}/points`).send({ kind: "RECHARGE", change: 1000, note: "test points" });
});
after(async () => {
  await stopLiveListener();
  await pool.end();
});

describe("vendor GST number", () => {
  it("is optional, checked, and saved in capitals", async () => {
    const d = (await manager.get(`/vendors/${vendorId}`)).body.vendor;
    assert.equal(d.gstin, "29ABCDE1234F1Z5");
    const bad = await manager.patch(`/vendors/${vendorId}`).send({ gstin: "12345" });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.gstin);
  });
});

describe("live updates", () => {
  it("listens on a direct connection, not the pooler", () => {
    assert.equal(listenUrl("postgresql://u:p@ep-x-pooler.c-4.aws.neon.tech/db", ""), "postgresql://u:p@ep-x.c-4.aws.neon.tech/db");
    assert.equal(listenUrl("postgresql://u:p@localhost:5432/db", ""), "postgresql://u:p@localhost:5432/db");
  });

  it("the database announces every lead change", async () => {
    const client = new pg.Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    await client.query("LISTEN gizmocare_live");
    const got = new Promise<string>((resolve) => client.on("notification", (m) => resolve(m.payload ?? "")));
    const lead = await newLead();
    const payload = JSON.parse(await got);
    await client.end();
    assert.deepEqual(payload, { kind: "lead", leadId: lead.id, type: "CREATED" });
    assert.ok(!JSON.stringify(payload).includes("9888"), "no customer details in the message");
  });

  it("open screens receive it over /live", async () => {
    await startLiveListener();
    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    try {
      const login = await fetch(`http://localhost:${port}/auth/staff/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "agent@test.local", password: PASSWORD }),
      });
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      const ctrl = new AbortController();
      const res = await fetch(`http://localhost:${port}/live`, { headers: { cookie }, signal: ctrl.signal });
      assert.equal(res.headers.get("content-type"), "text/event-stream");
      const reader = res.body!.getReader();
      const lead = await newLead();
      let text = "";
      const deadline = Date.now() + 5000;
      while (!text.includes(lead.id) && Date.now() < deadline) {
        const { value } = await reader.read();
        text += new TextDecoder().decode(value);
      }
      ctrl.abort();
      assert.match(text, /event: change/);
      assert.ok(text.includes(lead.id));
      const noLogin = await fetch(`http://localhost:${port}/live`);
      assert.equal(noLogin.status, 401);
    } finally {
      server.close();
    }
  });

  it("lists new leads for the bell with the details the team needs (staff only)", async () => {
    const r = await agent.get("/live/notifications");
    const n = r.body.notifications[0];
    assert.equal(n.title, "New phone booking");
    assert.match(n.body, /Meena Rao · .* · HSR Layout/);
    assert.match(n.detail, /Split AC not cooling/);
    // the endpoint is behind the staff login; the open /live stream still carries ids only
    assert.equal((await request(app).get("/live/notifications")).status, 401);
  });

  it("gives the sidebar counts", async () => {
    const r = await agent.get("/live/counts");
    assert.equal(r.status, 200);
    assert.ok(r.body.counts.waiting >= 2);
    assert.equal(typeof r.body.counts.overdue, "number");
  });
});

describe("customer flags", () => {
  let leadId: string;
  let flagId: string;
  before(async () => {
    leadId = (await newLead("9888099999")).id;
    await agent.post(`/leads/${leadId}/transfer`).send({ vendorId });
  });

  it("records a vendor's report on the lead, once at a time", async () => {
    const r = await agent.post(`/leads/${leadId}/flags`).send({ reason: "Customer was abusive and refused the visit charge" });
    assert.equal(r.status, 201);
    assert.equal(r.body.lead.events[0].type, "FLAGGED");
    assert.equal(r.body.lead.customerFlags[0].status, "OPEN");
    assert.equal(r.body.lead.customerFlags[0].vendorName, "Alpha AC");
    flagId = r.body.lead.customerFlags[0].id;
    assert.equal((await agent.post(`/leads/${leadId}/flags`).send({ reason: "Second report about the same thing" })).status, 409);
    assert.equal((await agent.get("/live/counts")).body.counts.openFlags, 1);
  });

  it("only editors review, with a note, once", async () => {
    assert.equal((await agent.post(`/flags/${flagId}/review`).send({ decision: "UPHELD", note: "ok" })).status, 403);
    assert.equal((await manager.post(`/flags/${flagId}/review`).send({ decision: "UPHELD" })).status, 400);
    const r = await manager.post(`/flags/${flagId}/review`).send({ decision: "UPHELD", note: "Two vendors reported the same behaviour" });
    assert.equal(r.status, 200);
    assert.equal(r.body.flag.status, "UPHELD");
    assert.equal(r.body.flag.reviewedByName, "Manoj Manager");
    assert.equal((await manager.post(`/flags/${flagId}/review`).send({ decision: "DISMISSED", note: "again" })).status, 409);
  });

  it("warns the team about that customer next time", async () => {
    const lookup = await agent.get("/customers/lookup").query({ phone: "9888099999" });
    assert.equal(lookup.body.customer.upheldFlags, 1);
    const next = await newLead("9888099999");
    assert.equal(next.customerFlags.length, 1);
    assert.equal(next.customerFlags[0]!.status, "UPHELD");
    assert.equal((await agent.get("/flags").query({ status: "UPHELD" })).body.flags.length, 1);
  });
});

describe("bill numbers", () => {
  it("follow the Indian financial year (April to March, India time)", () => {
    assert.equal(financialYear(new Date("2027-03-31T18:00:00Z")), "2026-27", "31 Mar 23:30 IST");
    assert.equal(financialYear(new Date("2027-03-31T18:31:00Z")), "2027-28", "1 Apr 00:01 IST");
    assert.equal(financialYear(new Date("2026-12-21T06:00:00Z")), "2026-27");
  });

  it("are given in order when payment is recorded", async () => {
    const a = await billedVendorJob();
    const b = await billedVendorJob();
    const ra = await agent.post(`/leads/${a}/payment`).send({ method: "IN_APP" });
    const rb = await agent.post(`/leads/${b}/payment`).send({ method: "DIRECT_TO_VENDOR" });
    const fy = financialYear();
    assert.equal(ra.body.lead.bill.invoiceNumber, `GC/${fy}/000001`);
    assert.equal(rb.body.lead.bill.invoiceNumber, `GC/${fy}/000002`);
  });
});

describe("vendor payouts", () => {
  it("owes the vendor in-app payments minus commission; direct payments don't count", async () => {
    // from the bill-number test: one ₹2,000 in-app (₹200 commission) and one direct payment
    const m = (await manager.get(`/vendors/${vendorId}/money`)).body.money;
    assert.equal(m.inAppBills, 1);
    assert.equal(m.inAppTotalPaise, 200000);
    assert.equal(m.commissionPaise, 20000);
    assert.equal(m.earnedPaise, 180000);
    assert.equal(m.owedPaise, 180000);
  });

  it("only admins record payouts, never more than owed, and two at once can't overpay", async () => {
    assert.equal((await manager.post(`/vendors/${vendorId}/payouts`).send({ amountPaise: 1000, reference: "UTR1" })).status, 403);
    const tooMuch = await admin.post(`/vendors/${vendorId}/payouts`).send({ amountPaise: 999999, reference: "UTR1" });
    assert.equal(tooMuch.status, 409);
    const ok = await admin.post(`/vendors/${vendorId}/payouts`).send({ amountPaise: 100000, reference: "UTR 556677", note: "Weekly payout" });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.money.owedPaise, 80000);
    assert.equal(ok.body.money.payouts[0].createdByName, "Asha Admin");
    const both = await Promise.all([
      admin.post(`/vendors/${vendorId}/payouts`).send({ amountPaise: 60000, reference: "UTR A" }),
      admin.post(`/vendors/${vendorId}/payouts`).send({ amountPaise: 60000, reference: "UTR B" }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await manager.get(`/vendors/${vendorId}/money`)).body.money.owedPaise, 20000);
  });
});

describe("audit log", () => {
  it("records who changed what", async () => {
    const all = await pool.query("select count(*)::int as n from audit_logs");
    assert.ok(all.rows[0].n > 5);
    const payouts = await pool.query("select s.name from audit_logs a join staff_users s on s.id = a.actor_staff_id where a.entity = 'vendor' and a.action = 'payout'");
    assert.ok(payouts.rows.some((r: { name: string }) => r.name === "Asha Admin"));
  });
});
