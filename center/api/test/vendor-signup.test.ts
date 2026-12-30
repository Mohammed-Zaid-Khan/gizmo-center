import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { sql } from "drizzle-orm";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import { env } from "../src/lib/env.js";
import { lastLoggedCode } from "../src/lib/sms.js";
import { app, ids, loginAs, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let manager: Agent, agentStaff: Agent;
const json = { "content-type": "application/json" };
const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url));
const JPG = fixture("photo-with-location.jpg");
const PNG = fixture("photo-with-text.png");
const PDF = fixture("address.pdf");
const FAKE = fixture("not-a-photo.jpg");

const PHONE = "+919100000001";
const signupBody = (over: Record<string, unknown> = {}) => ({
  phone: PHONE,
  businessName: "Fresh Fix Mobiles",
  ownerName: "Ravi Kumar",
  type: "SOLO",
  serviceIds: [ids.services.MOBILE, ids.services.MOBILE], // a repeated pick is fine
  areaIds: [ids.areas["HSR Layout"]],
  ...over,
});
const skip = (phone: string) => db.execute(sql`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);

async function signUp(phone = PHONE, over: Record<string, unknown> = {}) {
  await skip(phone);
  assert.equal((await request(app).post("/vendor-auth/signup/otp").set(json).send({ phone })).status, 200);
  const agent = request.agent(app);
  const r = await agent.post("/vendor-auth/signup").set(json).send(signupBody({ phone, code: lastLoggedCode(phone), ...over }));
  return { agent, r };
}
const upload = (agent: ReturnType<typeof request.agent>, kind: string, body: Buffer, type: string) => agent.put(`/vendor/documents/${kind}`).set("content-type", type).send(body);

let vendor: ReturnType<typeof request.agent>;
let vendorId: string;

before(async () => {
  await resetDatabase();
  [manager, agentStaff] = await Promise.all([loginAs("manager@test.local"), loginAs("agent@test.local")]);
});
after(() => pool.end());

describe("sign-up", () => {
  it("lists only switched-on services and areas", async () => {
    await manager.patch(`/areas/${ids.areas.Koramangala}`).send({ isActive: false });
    const r = await request(app).get("/vendor-auth/options");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.options.areas.map((a: { name: string }) => a.name), ["HSR Layout"]);
    assert.equal(r.body.options.services.length, 2);
  });

  it("needs the right code and valid details", async () => {
    await request(app).post("/vendor-auth/signup/otp").set(json).send({ phone: PHONE });
    const bad = await request(app).post("/vendor-auth/signup").set(json).send(signupBody({ code: "123456", businessName: "" }));
    assert.equal(bad.status, 400, "details are checked before the code is used up");
    const wrong = await request(app).post("/vendor-auth/signup").set(json).send(signupBody({ code: lastLoggedCode(PHONE) === "000000" ? "111111" : "000000" }));
    assert.equal(wrong.status, 401);
    const closed = await request(app).post("/vendor-auth/signup").set(json).send(signupBody({ code: lastLoggedCode(PHONE), areaIds: [ids.areas.Koramangala] }));
    assert.equal(closed.status, 400, "switched-off area");
  });

  it("creates a pending app vendor and logs them in", async () => {
    const { agent, r } = await signUp();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.vendor.status, "PENDING");
    vendor = agent;
    vendorId = r.body.vendor.id;
    const home = (await vendor.get("/vendor/home")).body.home;
    assert.equal(home.source, "APP");
    assert.deepEqual(home.documents, []);
    assert.deepEqual(home.serviceNames, ["Mobile phones"]);
  });

  it("refuses a number that's already registered (both steps)", async () => {
    const r = await request(app).post("/vendor-auth/signup/otp").set(json).send({ phone: PHONE });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /already registered/);
  });

  it("shows up in Center as an app sign-up", async () => {
    const d = (await manager.get(`/vendors/${vendorId}`)).body.vendor;
    assert.equal(d.source, "APP");
    assert.equal(d.status, "PENDING");
    const act = await db.execute(sql`select 1 from audit_logs where action = 'vendor_signup' and actor_vendor_id = ${vendorId}`);
    assert.equal(act.rows.length, 1, "the sign-up is in the audit log");
  });
});

describe("uploading documents", () => {
  it("only accepts real photos and PDFs, and photos only for the selfie", async () => {
    const fake = await upload(vendor, "GOV_ID", FAKE, "image/jpeg");
    assert.equal(fake.status, 400, "a program renamed .jpg is refused by its content");
    assert.equal((await upload(vendor, "SELFIE", PDF, "application/pdf")).status, 400);
    assert.equal((await vendor.put("/vendor/documents/PASSPORT").set("content-type", "image/jpeg").send(JPG)).status, 404);
    const asText = await vendor.put("/vendor/documents/GOV_ID").set("content-type", "text/plain").send("hello");
    assert.equal(asText.status, 415, "other content types still hit the JSON-only guard");
    const empty = await vendor.put("/vendor/documents/GOV_ID").set("content-type", "image/jpeg").send(Buffer.alloc(0));
    assert.equal(empty.status, 400);
  });

  it("refuses files over 8 MB", async () => {
    const big = Buffer.concat([JPG.subarray(0, 4), Buffer.alloc(9 * 1024 * 1024)]);
    assert.equal((await upload(vendor, "GOV_ID", big, "image/jpeg")).status, 413);
  });

  it("saves the three documents, without photo location data", async () => {
    assert.equal((await upload(vendor, "GOV_ID", PNG, "image/png")).status, 200);
    assert.equal((await upload(vendor, "SELFIE", JPG, "image/jpeg")).status, 200);
    const r = await upload(vendor, "ADDRESS_PROOF", PDF, "application/pdf");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.documents.map((d: { kind: string; status: string }) => `${d.kind}:${d.status}`).sort(), ["ADDRESS_PROOF:PENDING", "GOV_ID:PENDING", "SELFIE:PENDING"]);

    const selfie = await vendor.get("/vendor/documents/SELFIE/file").buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on("data", (c: Buffer) => parts.push(c));
      res.on("end", () => cb(null, Buffer.concat(parts)));
    });
    assert.equal(selfie.headers["content-type"], "image/jpeg");
    assert.equal(selfie.headers["cache-control"], "private, no-store");
    assert.equal(selfie.headers["x-content-type-options"], "nosniff");
    const body = selfie.body as Buffer;
    assert.ok(!body.includes(Buffer.from("TestPhoneMaker")), "EXIF (phone + GPS) removed");
    assert.equal(body[0], 0xff, "still a JPEG");
    assert.ok(body.subarray(-2).equals(Buffer.from([0xff, 0xd9])), "picture data kept to the end");

    const id = await manager.get(`/vendors/${vendorId}/documents/GOV_ID/file`);
    assert.equal(id.status, 200);
    assert.ok(!Buffer.from(id.body).includes(Buffer.from("SECRET-NOTE-IN-PNG")), "PNG text removed");
  });

  it("stores files privately with random names, replacing the old file", async () => {
    const dir = path.resolve(env.UPLOAD_DIR, "vendor-docs");
    const before = (await readdir(dir)).length;
    await upload(vendor, "GOV_ID", JPG, "image/jpeg");
    const files = await readdir(dir);
    assert.equal(files.length, before, "the old ID file was deleted");
    assert.ok(files.every((f) => /^[a-f0-9-]{36}$/.test(f)), "no uploaded names or extensions");
  });

  it("files are only for this vendor and staff", async () => {
    assert.equal((await request(app).get(`/vendors/${vendorId}/documents/SELFIE/file`)).status, 401);
    const { agent: other } = await signUp("+919100000002", { businessName: "Other Shop" });
    assert.equal((await other.get("/vendor/documents/SELFIE/file")).status, 404, "another vendor only ever sees their own");
    assert.equal((await other.get(`/vendors/${vendorId}/documents/SELFIE/file`)).status, 401, "vendors can't use staff routes");
    assert.equal((await agentStaff.get(`/vendors/${vendorId}/documents/SELFIE/file`)).status, 200, "any staff member can view");
  });
});

describe("reviewing documents", () => {
  it("a vendor that signed up can't be approved before all three documents are", async () => {
    const r = await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /all three documents/);
  });

  it("only editors review; a rejection needs a note the vendor can read", async () => {
    assert.equal((await agentStaff.post(`/vendors/${vendorId}/documents/GOV_ID/review`).send({ decision: "APPROVED" })).status, 403);
    assert.equal((await manager.post(`/vendors/${vendorId}/documents/GOV_ID/review`).send({ decision: "REJECTED" })).status, 400);
    const r = await manager.post(`/vendors/${vendorId}/documents/ADDRESS_PROOF/review`).send({ decision: "REJECTED", note: "The bill is cut off; upload the full page" });
    assert.equal(r.status, 200);
    const mine = (await vendor.get("/vendor/documents")).body.documents.find((d: { kind: string }) => d.kind === "ADDRESS_PROOF");
    assert.equal(mine.status, "REJECTED");
    assert.equal(mine.reviewNote, "The bill is cut off; upload the full page");
    assert.equal(mine.reviewedByName, undefined, "vendors don't see staff names");
    assert.equal((await agentStaff.get("/live/counts")).body.counts.docsToReview, 1);
  });

  it("a re-upload goes back to review; approved documents are locked", async () => {
    const again = await upload(vendor, "ADDRESS_PROOF", PDF, "application/pdf");
    assert.equal(again.body.documents.find((d: { kind: string }) => d.kind === "ADDRESS_PROOF").status, "PENDING");
    for (const k of ["GOV_ID", "SELFIE", "ADDRESS_PROOF"]) assert.equal((await manager.post(`/vendors/${vendorId}/documents/${k}/review`).send({ decision: "APPROVED" })).status, 200);
    const locked = await upload(vendor, "SELFIE", JPG, "image/jpeg");
    assert.equal(locked.status, 409);
    assert.equal((await agentStaff.get("/live/counts")).body.counts.docsToReview, 0, "nothing left to review (the other sign-up uploaded nothing)");
  });

  it("then the vendor can be approved", async () => {
    const r = await manager.post(`/vendors/${vendorId}/status`).send({ status: "APPROVED" });
    assert.equal(r.status, 200);
    assert.equal(r.body.vendor.documents.every((d: { status: string; reviewedByName: string }) => d.status === "APPROVED" && d.reviewedByName === "Manoj Manager"), true);
  });

  it("vendors added in Center still don't need documents", async () => {
    const v = await manager.post("/vendors").send({ businessName: "Walk-in Repairs", ownerName: "Owner", phone: "9100000003", type: "SOLO", serviceIds: [ids.services.MOBILE], areaIds: [ids.areas["HSR Layout"]] });
    assert.equal((await manager.post(`/vendors/${v.body.vendor.id}/status`).send({ status: "APPROVED" })).status, 200);
  });
});
