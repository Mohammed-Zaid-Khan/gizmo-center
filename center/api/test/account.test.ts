import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import { emailVerifications, passwordResets } from "../src/db/schema.js";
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

  it("can log in as soon as the email is confirmed, as an Ops agent", async () => {
    assert.equal((await from("10.0.0.1", "signup", { ...NEW, role: "ADMIN" })).status, 202);
    const [p] = await pending();
    assert.equal(p.role, "OPS_AGENT", "a role sent by the visitor is ignored");
    assert.equal(p.isActive, false);
    assert.equal(p.emailVerified, false);
    assert.match((await from("10.0.1.1", "login", { email: NEW.email, password: NEW.password })).body.error.message, /Confirm your email/);
    assert.equal((await admin.patch(`/staff/${p.id}`).send({ isActive: true })).status, 409, "an unconfirmed request can't be switched on by hand");
    const token = tokenFromMail();
    assert.equal((await from("10.0.0.1", "verify-email", { token })).status, 200);
    assert.equal((await from("10.0.0.1", "verify-email", { token })).status, 400, "works once");
    assert.equal((await login(NEW.email, NEW.password)).status, 200, "no admin approval needed");
    const me = (await admin.get("/staff")).body.staff.find((s: { email: string }) => s.email === NEW.email);
    assert.equal(me.isActive, true);
    assert.equal(me.pendingApproval, false);
    assert.equal(me.role, "OPS_AGENT");
    assert.equal((await pending()).length, 0);
  });

  it("an admin can still switch a new member off, which locks them out", async () => {
    const me = (await admin.get("/staff")).body.staff.find((s: { email: string }) => s.email === NEW.email);
    assert.equal((await manager.patch(`/staff/${me.id}`).send({ isActive: false })).status, 403);
    assert.equal((await admin.patch(`/staff/${me.id}`).send({ isActive: false })).status, 200);
    assert.equal((await login(NEW.email, NEW.password)).status, 401);
  });

  it("activates the password that was typed with the link you open", async () => {
    const email = "twice@test.local";
    await from("10.0.0.6", "signup", { ...NEW, email, password: "Somebody-elses-1" });
    await from("10.0.0.6", "signup", { ...NEW, email });
    await from("10.0.0.6", "verify-email", { token: tokenFromMail() });
    assert.equal((await from("10.0.1.2", "login", { email, password: "Somebody-elses-1" })).status, 401);
    assert.equal((await from("10.0.1.2", "login", { email, password: NEW.password })).status, 200);
  });

  it("drops a request that was never confirmed, and refuses its old link", async () => {
    const email = "late@test.local";
    await from("10.0.0.7", "signup", { ...NEW, email });
    const token = tokenFromMail();
    await db.update(emailVerifications).set({ expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await from("10.0.0.7", "verify-email", { token })).status, 400);
    assert.equal((await from("10.0.1.3", "login", { email, password: NEW.password })).status, 403, "still not confirmed");
    const p = (await pending()).find((s: { email: string }) => s.email === email);
    await admin.post(`/staff/${p.id}/reject`).send({});
  });

  it("answers the same for an email already in use, and changes nothing", async () => {
    const r = await from("10.0.0.2", "signup", { ...NEW, email: "admin@test.local" });
    assert.equal(r.status, 202);
    assert.equal((await pending()).length, 0);
    assert.equal((await login("admin@test.local", PASSWORD)).status, 200);
  });

  it("an unconfirmed request can be rejected, which removes the request only", async () => {
    await from("10.0.0.2", "signup", { ...NEW, email: "spam@test.local" });
    const [p] = await pending();
    assert.equal((await admin.post(`/staff/${p.id}/reject`).send({})).status, 200);
    assert.equal((await pending()).length, 0);
    const active = (await admin.get("/staff")).body.staff[0];
    assert.equal((await admin.post(`/staff/${active.id}/reject`).send({})).status, 404);
  });
});

describe("notifications", () => {
  it("a new member doesn't wait in the bell, and the bell needs a login", async () => {
    await from("10.0.0.5", "signup", { ...NEW, email: "bell@test.local" });
    await from("10.0.0.5", "verify-email", { token: tokenFromMail() });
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
