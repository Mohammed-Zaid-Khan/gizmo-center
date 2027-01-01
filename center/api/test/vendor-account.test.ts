import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, loginVendor, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const json = { "content-type": "application/json" };
const PHONE = "+919004000001";
const OTHER = "+919004000002";
const NEW_PHONE = "+919004000003";
const skipWait = (phone: string) => db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);

// the smallest valid pictures: a 1×1 PNG and a JPEG header
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f0b5e40000000049454e44ae426082", "hex");

let manager: Agent;
before(async () => {
  await resetDatabase();
  manager = await loginAs("manager@test.local");
  for (const [phone, name] of [
    [PHONE, "Reset Repairs"],
    [OTHER, "Other Repairs"],
  ]) {
    const r = await manager.post("/vendors").send({ businessName: name, ownerName: "Owner", phone, type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
});
after(() => pool.end());

describe("forgot password", () => {
  it("sends a code only to registered numbers", async () => {
    assert.equal((await request(app).post("/vendor-auth/reset/otp").set(json).send({ phone: "+919004009999" })).status, 404);
    assert.equal((await request(app).post("/vendor-auth/reset/otp").set(json).send({ phone: PHONE })).status, 200);
  });

  it("a wrong code changes nothing; the right one sets the password, logs in and logs other phones out", async () => {
    const other = await loginVendor(PHONE);
    await skipWait(PHONE);
    await request(app).post("/vendor-auth/reset/otp").set(json).send({ phone: PHONE });
    const code = lastLoggedCode(PHONE)!;
    const wrong = await request(app).post("/vendor-auth/reset").set(json).send({ phone: PHONE, code: code === "000000" ? "111111" : "000000", password: "NewPass123" });
    assert.equal(wrong.status, 401);
    const weak = await request(app).post("/vendor-auth/reset").set(json).send({ phone: PHONE, code, password: "short" });
    assert.equal(weak.status, 400, "password rules apply");
    const ok = await request(app).post("/vendor-auth/reset").set(json).send({ phone: PHONE, code, password: "NewPass123", client: "mobile" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.token, "logged in");
    assert.equal(ok.body.vendor.hasPassword, true);
    assert.equal((await other.get("/vendor/me")).status, 401, "the other phone is logged out");
    const login = await request(app).post("/vendor-auth/password").set(json).send({ phone: PHONE, password: "NewPass123", client: "mobile" });
    assert.equal(login.status, 200, "the new password works");
    const again = await request(app).post("/vendor-auth/reset").set(json).send({ phone: PHONE, code, password: "Another123" });
    assert.equal(again.status, 401, "a code works once");
  });
});

describe("sign-up checks the code before the form", () => {
  const NEW = "+919004000010";
  it("a wrong code is refused; the right one passes and still creates the account afterwards", async () => {
    assert.equal((await request(app).post("/vendor-auth/signup/otp").set(json).send({ phone: NEW })).status, 200);
    const code = lastLoggedCode(NEW)!;
    const bad = await request(app).post("/vendor-auth/signup/check").set(json).send({ phone: NEW, code: code === "000000" ? "111111" : "000000" });
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.body.error.details.code, ["That code is wrong or has expired."]);
    assert.equal((await request(app).post("/vendor-auth/signup/check").set(json).send({ phone: NEW, code })).status, 200);
    const made = await request(app)
      .post("/vendor-auth/signup")
      .set(json)
      .send({ phone: NEW, code, businessName: "Fresh Fix", ownerName: "Asha", type: "SOLO", serviceIds: [ids.services.AC], areaIds: [ids.areas["HSR Layout"]], client: "mobile" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  });
});

describe("changing the mobile number", () => {
  let partner: Agent;
  before(async () => {
    partner = await loginVendor(PHONE);
  });

  it("refuses the current number and numbers other accounts use", async () => {
    assert.equal((await partner.post("/vendor/phone/otp").send({ phone: PHONE })).status, 409);
    assert.equal((await partner.post("/vendor/phone/otp").send({ phone: OTHER })).status, 409);
  });

  it("the code sent to the new number moves the login to it", async () => {
    assert.equal((await partner.post("/vendor/phone/otp").send({ phone: NEW_PHONE })).status, 200);
    const code = lastLoggedCode(NEW_PHONE)!;
    assert.equal((await partner.post("/vendor/phone").send({ phone: NEW_PHONE, code: code === "000000" ? "111111" : "000000" })).status, 401);
    const ok = await partner.post("/vendor/phone").send({ phone: NEW_PHONE, code });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.vendor.phone, NEW_PHONE);
    assert.equal((await partner.get("/vendor/me")).body.vendor.phone, NEW_PHONE);
    assert.equal((await request(app).post("/vendor-auth/password").set(json).send({ phone: NEW_PHONE, password: "NewPass123" })).status, 200, "logs in with the new number");
    assert.equal((await request(app).post("/vendor-auth/password").set(json).send({ phone: PHONE, password: "NewPass123" })).status, 401, "the old number no longer logs in");
  });
});

describe("profile photo", () => {
  let partner: Agent;
  before(async () => {
    partner = await loginVendor(OTHER);
  });

  it("uploads a small picture, shows it, replaces and removes it", async () => {
    assert.equal((await partner.get("/vendor/me")).body.vendor.avatarVersion, null);
    const up = await partner.put("/vendor/avatar").set("content-type", "image/png").send(PNG);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const v1 = up.body.vendor.avatarVersion as string;
    assert.ok(v1);
    const file = await partner.get("/vendor/avatar");
    assert.equal(file.status, 200);
    assert.equal(file.headers["content-type"], "image/png");
    const again = await partner.put("/vendor/avatar").set("content-type", "image/png").send(PNG);
    assert.notEqual(again.body.vendor.avatarVersion, v1, "a new version, so the app loads the new picture");
    const gone = await partner.delete("/vendor/avatar").send({});
    assert.equal(gone.status, 200);
    assert.equal(gone.body.vendor.avatarVersion, null);
    assert.equal((await partner.get("/vendor/avatar")).status, 404);
  });

  it("refuses pictures over 50 KB and files that aren't pictures", async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(51 * 1024)]);
    const r = await partner.put("/vendor/avatar").set("content-type", "image/png").send(big);
    assert.equal(r.status, 413);
    assert.match(r.body.error.message, /50 KB/);
    const fake = await partner.put("/vendor/avatar").set("content-type", "image/jpeg").send(Buffer.from("%PDF-1.4 not a picture at all"));
    assert.equal(fake.status, 400);
    assert.equal((await partner.put("/vendor/avatar").set("content-type", "text/plain").send("hello")).status, 415, "only picture types get past the JSON guard");
  });
});
