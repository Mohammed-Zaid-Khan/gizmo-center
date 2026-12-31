import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import { passwordResets } from "../src/db/schema.js";
import { outbox } from "../src/lib/mail.js";
import { app, loginAs, PASSWORD, resetDatabase } from "./helpers.js";

type Agent = Awaited<ReturnType<typeof loginAs>>;
let admin: Agent, manager: Agent;
const NEW = { name: "Nisha New", email: "nisha@test.local", password: "A-long-passw0rd" };
const post = (path: string, body: object) => request(app).post(`/auth/staff/${path}`).send(body);
const login = (email: string, password: string) => post("login", { email, password });
// every request here comes from one address, so give each group its own to stay under the rate limit
const from = (ip: string, path: string, body: object) => post(path, body).set("x-forwarded-for", ip);
const pending = async () => (await admin.get("/staff")).body.staff.filter((s: { pendingApproval: boolean }) => s.pendingApproval);
const tokenFromMail = () => outbox.at(-1)!.text.match(/(?:reset-password|verify-email)#(\S+)/)![1]!;

before(async () => {
  await resetDatabase();
  [admin, manager] = await Promise.all([loginAs("admin@test.local"), loginAs("manager@test.local")]);
});
after(() => pool.end());

describe("create account", () => {
  it("requires every field", async () => {
    const r = await from("10.0.0.1", "signup", {});
    assert.equal(r.status, 400);
    assert.deepEqual(Object.keys(r.body.error.details).sort(), ["email", "name", "password"]);
  });

  it("creates the account and logs in at once, as an Admin, with no email to confirm", async () => {
    const r = await from("10.0.0.1", "signup", { ...NEW, role: "ADMIN" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.staff.role, "ADMIN", "Center is admins only");
    const cookie = r.headers["set-cookie"];
    assert.ok(cookie, "logged in straight away");
    assert.equal((await request(app).get("/auth/staff/me").set("Cookie", cookie)).body.staff.email, NEW.email);
    assert.ok(!outbox.some((m) => m.to === NEW.email), "no confirmation email");
    assert.equal((await login(NEW.email, NEW.password)).status, 200);
    const me = (await admin.get("/staff")).body.staff.find((s: { email: string }) => s.email === NEW.email);
    assert.deepEqual([me.isActive, me.pendingApproval, me.role], [true, false, "ADMIN"]);
    assert.equal((await pending()).length, 0);
  });

  it("an admin can still switch a new member off, which locks them out", async () => {
    const me = (await admin.get("/staff")).body.staff.find((s: { email: string }) => s.email === NEW.email);
    assert.equal((await manager.patch(`/staff/${me.id}`).send({ isActive: false })).status, 403);
    assert.equal((await admin.patch(`/staff/${me.id}`).send({ isActive: false })).status, 200);
    assert.equal((await login(NEW.email, NEW.password)).status, 401);
  });

  it("refuses an email that already has an account, and changes nothing", async () => {
    const r = await from("10.0.0.2", "signup", { ...NEW, email: "admin@test.local", password: "Someone-else-1" });
    assert.equal(r.status, 409);
    assert.match(r.body.error.message, /already exists/);
    assert.equal(r.headers["set-cookie"], undefined);
    assert.equal((await login("admin@test.local", PASSWORD)).status, 200);
    assert.equal((await login("admin@test.local", "Someone-else-1")).status, 401);
  });
});

describe("notifications", () => {
  it("a new member doesn't wait in the bell, and the bell needs a login", async () => {
    assert.equal((await from("10.0.0.5", "signup", { ...NEW, email: "bell@test.local" })).status, 201);
    const mine = (await admin.get("/live/notifications")).body.notifications;
    assert.ok(!mine.some((n: { title: string }) => n.title === "Account waiting for approval"));
    assert.equal((await request(app).get("/live/notifications")).status, 401);
  });
});

describe("forgot password", () => {
  it("says the same thing for an unknown email and sends nothing", async () => {
    const sent = outbox.length;
    assert.equal((await from("10.0.0.3", "forgot-password", { email: "nobody@test.local" })).status, 202);
    assert.equal(outbox.length, sent);
  });

  it("emails a link that works once and logs out other devices", async () => {
    const device = await loginAs("agent@test.local");
    assert.equal((await from("10.0.0.3", "forgot-password", { email: "agent@test.local" })).status, 202);
    const token = tokenFromMail();
    assert.equal((await from("10.0.0.3", "reset-password", { token, password: "short" })).status, 400);
    assert.equal((await from("10.0.0.3", "reset-password", { token, password: "Brand-new-passw0rd" })).status, 200);
    assert.equal((await device.get("/auth/staff/me")).status, 401);
    assert.equal((await login("agent@test.local", PASSWORD)).status, 401);
    assert.equal((await login("agent@test.local", "Brand-new-passw0rd")).status, 200);
    assert.equal((await from("10.0.0.3", "reset-password", { token, password: "Another-passw0rd" })).status, 400);
  });

  it("refuses an expired link", async () => {
    await from("10.0.0.4", "forgot-password", { email: "manager@test.local" });
    await db.update(passwordResets).set({ expiresAt: new Date(Date.now() - 1000) });
    const r = await from("10.0.0.4", "reset-password", { token: tokenFromMail(), password: "Brand-new-passw0rd" });
    assert.equal(r.status, 400);
  });
});
