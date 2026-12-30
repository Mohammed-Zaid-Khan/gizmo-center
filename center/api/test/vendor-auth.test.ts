import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { db } from "../src/db/client.js";
import { pool } from "../src/db/client.js";
import { otpCodes } from "../src/db/schema.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let manager: Agent, admin: Agent;
const PHONE = "+919000011111";
const json = { "content-type": "application/json" };

/** Lets the next code be sent at once (skips the 30-second wait); earlier codes still count towards the hourly limit. */
const skipResendWait = (phone: string) => db.execute(sql`update otp_codes set created_at = created_at - interval '31 seconds' where phone = ${phone}`);
/** As if an hour has passed since earlier codes (they stop counting towards the hourly limit). */
const skipHour = (phone: string) => db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);

async function newCode(phone = PHONE, keepHourCount = false) {
  await (keepHourCount ? skipResendWait(phone) : skipHour(phone));
  const r = await request(app).post("/vendor-auth/otp").set(json).send({ phone });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return lastLoggedCode(phone)!;
}

async function webLogin(phone = PHONE) {
  const agent = request.agent(app);
  const code = await newCode(phone);
  const r = await agent.post("/vendor-auth/verify").set(json).send({ phone, code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return agent;
}

async function makeVendor(phone: string, name: string) {
  const r = await manager.post("/vendors").send({ businessName: name, ownerName: "Owner", phone, type: "SOLO", serviceIds: [ids.services.MOBILE], areaIds: [ids.areas["HSR Layout"]] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.vendor.id as string;
}

let vendorId: string;
before(async () => {
  await resetDatabase();
  [manager, admin] = await Promise.all([loginAs("manager@test.local"), loginAs("admin@test.local")]);
  vendorId = await makeVendor("90000 11111", "Kumar Mobiles"); // spaces are fine; saved as +91…
});
after(() => pool.end());

describe("sending a login code", () => {
  it("checks the number", async () => {
    assert.equal((await request(app).post("/vendor-auth/otp").set(json).send({ phone: "12345" })).status, 400);
    const unknown = await request(app).post("/vendor-auth/otp").set(json).send({ phone: "9888877777" });
    assert.equal(unknown.status, 404);
    assert.match(unknown.body.error.message, /isn't registered/);
  });

  it("sends a 6-digit code, stores only a hash, and makes you wait before the next one", async () => {
    const r = await request(app).post("/vendor-auth/otp").set(json).send({ phone: "9000011111" });
    assert.equal(r.status, 200);
    assert.equal(r.body.resendAfterSeconds, 30);
    const code = lastLoggedCode(PHONE)!;
    assert.match(code, /^\d{6}$/);
    const rows = await db.select().from(otpCodes).where(eq(otpCodes.phone, PHONE));
    assert.equal(rows.length, 1);
    assert.ok(!JSON.stringify(rows).includes(code), "the code itself is never saved");
    const again = await request(app).post("/vendor-auth/otp").set(json).send({ phone: PHONE });
    assert.equal(again.status, 429);
    assert.ok(again.body.error.details.retryAfterSeconds > 0);
  });

  it("allows at most 5 codes an hour per number", async () => {
    const phone = "+919000022222";
    await makeVendor(phone, "Hourly Test");
    for (let i = 0; i < 5; i++) await newCode(phone, true);
    await skipResendWait(phone);
    const r = await request(app).post("/vendor-auth/otp").set(json).send({ phone });
    assert.equal(r.status, 429);
    assert.match(r.body.error.message, /Too many codes/);
  });
});

describe("logging in with a code", () => {
  it("a wrong code fails; 5 wrong guesses kill the code", async () => {
    const code = await newCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) assert.equal((await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code: wrong })).status, 401);
    const late = await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code });
    assert.equal(late.status, 401, "the right code no longer works after 5 wrong guesses");
  });

  it("an expired code fails, and only the newest code works", async () => {
    const old = await newCode();
    const fresh = await newCode();
    if (old !== fresh) assert.equal((await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code: old })).status, 401);
    await db.execute(sql`update otp_codes set expires_at = now() - interval '1 second' where phone = ${PHONE} and used_at is null`);
    assert.equal((await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code: fresh })).status, 401);
  });

  it("web: the right code sets an httpOnly cookie, and works only once", async () => {
    const agent = request.agent(app);
    const code = await newCode();
    const r = await agent.post("/vendor-auth/verify").set(json).send({ phone: PHONE, code });
    assert.equal(r.status, 200);
    assert.equal(r.body.vendor.businessName, "Kumar Mobiles");
    assert.equal(r.body.vendor.status, "PENDING");
    assert.equal(r.body.token, undefined, "web never sees the token");
    const cookie = String(r.headers["set-cookie"]);
    assert.match(cookie, /gc_vendor_session=/);
    assert.match(cookie, /HttpOnly/);
    assert.equal((await agent.get("/vendor/me")).body.vendor.phone, PHONE);
    assert.equal((await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code })).status, 401);
  });

  it("mobile: gets a token to send as Bearer, and no cookie", async () => {
    const code = await newCode();
    const r = await request(app).post("/vendor-auth/verify").set(json).send({ phone: PHONE, code, client: "mobile" });
    assert.equal(r.status, 200);
    assert.ok(r.body.token.length > 30);
    assert.equal(r.headers["set-cookie"], undefined);
    const me = await request(app).get("/vendor/me").set("authorization", `Bearer ${r.body.token}`);
    assert.equal(me.status, 200);
    assert.equal((await request(app).get("/vendor/me").set("authorization", "Bearer not-a-real-token-1234567890")).status, 401);
  });
});

describe("staff and vendor logins stay separate", () => {
  it("staff can't use vendor routes, vendors can't use staff routes", async () => {
    assert.equal((await manager.get("/vendor/me")).status, 401);
    const vendor = await webLogin();
    assert.equal((await vendor.get("/leads")).status, 401);
    assert.equal((await vendor.get("/vendors")).status, 401);
  });
});

describe("home and settings", () => {
  it("shows plan, points, services and areas", async () => {
    await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
    await manager.post(`/vendors/${vendorId}/subscriptions`).send({ planId: ids.plans.Starter });
    const v = await webLogin();
    const home = (await v.get("/vendor/home")).body.home;
    assert.equal(home.pointsBalance, 150);
    assert.equal(home.activePlan.name, "Starter");
    assert.deepEqual(home.serviceNames, ["Mobile phones"]);
    assert.deepEqual(home.areaNames, ["HSR Layout"]);
    assert.equal(home.vendor.status, "APPROVED");
  });

  it("only offers languages that are ready", async () => {
    const v = await webLogin();
    assert.equal((await v.patch("/vendor/prefs").send({ language: "hi" })).status, 400);
    assert.equal((await v.patch("/vendor/prefs").send({ language: "en" })).status, 200);
  });
});

describe("password login", () => {
  it("doesn't work until a password is set", async () => {
    const r = await request(app).post("/vendor-auth/password").set(json).send({ phone: PHONE, password: "anything123" });
    assert.equal(r.status, 401);
  });

  it("setting a password needs letters and numbers, and logs out other devices", async () => {
    const phoneA = await webLogin();
    const phoneB = await webLogin();
    assert.equal((await phoneA.put("/vendor/password").send({ password: "short1" })).status, 400);
    assert.equal((await phoneA.put("/vendor/password").send({ password: "onlyletters" })).status, 400);
    const ok = await phoneA.put("/vendor/password").send({ password: "kumar2026" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.vendor.hasPassword, true);
    assert.equal((await phoneA.get("/vendor/me")).status, 200, "this device stays logged in");
    assert.equal((await phoneB.get("/vendor/me")).status, 401, "other devices are logged out");
  });

  it("then works with the right password only", async () => {
    assert.equal((await request(app).post("/vendor-auth/password").set(json).send({ phone: PHONE, password: "kumar2027" })).status, 401);
    const r = await request(app).post("/vendor-auth/password").set(json).send({ phone: "9000011111", password: "kumar2026", client: "mobile" });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
  });
});

describe("logging out", () => {
  it("logout ends this session; log out everywhere ends all", async () => {
    const a = await webLogin();
    const b = await webLogin();
    assert.equal((await a.post("/vendor-auth/logout").send({})).status, 200);
    assert.equal((await a.get("/vendor/me")).status, 401);
    assert.equal((await b.get("/vendor/me")).status, 200);
    const c = await webLogin();
    await c.post("/vendor/logout-all").send({});
    assert.equal((await b.get("/vendor/me")).status, 401);
    assert.equal((await c.get("/vendor/me")).status, 401);
  });
});

describe("rejected vendors", () => {
  it("are logged out at once and can't log in again", async () => {
    const phone = "+919000033333";
    const id = await makeVendor(phone, "Rejected Test");
    const v = await webLogin(phone);
    assert.equal((await manager.post(`/vendors/${id}/status`).send({ status: "REJECTED", note: "Documents didn't match" })).status, 200);
    assert.equal((await v.get("/vendor/me")).status, 401);
    await skipResendWait(phone);
    const r = await request(app).post("/vendor-auth/otp").set(json).send({ phone });
    assert.equal(r.status, 403);
    assert.match(r.body.error.message, /wasn't approved/);
  });
});

describe("audit log", () => {
  it("records vendor logins against the vendor", async () => {
    const r = await db.execute<{ entity_id: string; data: { how?: string } }>(sql`select entity_id, data from audit_logs where action = 'vendor_login' and actor_vendor_id = ${vendorId} order by created_at desc limit 1`);
    const row = r.rows[0]!;
    assert.equal(row.entity_id, vendorId);
    assert.ok(["otp", "password"].includes(row.data.how ?? ""));
  });
});
