import assert from "node:assert/strict";
import { after, before, describe, it, mock } from "node:test";
import { eq } from "drizzle-orm";
import request from "supertest";
import { db, pool } from "../src/db/client.js";
import { staffUsers } from "../src/db/schema.js";
import { env } from "../src/lib/env.js";
import { app, resetDatabase } from "./helpers.js";

/** Runs the whole flow, answering for Google's token address. */
async function signInAs(email: string, claims: Record<string, unknown> = {}, query: Record<string, string> = {}) {
  const agent = request.agent(app);
  const start = await agent.get("/auth/staff/google").query({ next: "/leads", ...query });
  const google = new URL(start.headers.location!);
  const token = {
    iss: "https://accounts.google.com",
    aud: "test-client",
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: google.searchParams.get("nonce"),
    email,
    email_verified: true,
    name: "Gita Google",
    ...claims,
  };
  const fake = mock.method(globalThis, "fetch", async () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(token)).toString("base64url")}.y` }));
  const done = await agent.get("/auth/staff/google/callback").query({ code: "c", state: google.searchParams.get("state")! });
  fake.mock.restore();
  return { agent, to: done.headers.location!, google };
}
const site = env.CENTER_WEB_ORIGIN;

before(async () => {
  await resetDatabase();
  env.GOOGLE_CLIENT_ID = "test-client";
  env.GOOGLE_CLIENT_SECRET = "test-secret";
});
after(() => pool.end());

describe("Google sign-in", () => {
  it("sends the browser to Google with our return address", async () => {
    const { google } = await signInAs("agent@test.local");
    assert.equal(google.host, "accounts.google.com");
    assert.equal(google.searchParams.get("redirect_uri"), `${site}/api/auth/staff/google/callback`);
    assert.ok(google.searchParams.get("code_challenge"));
  });

  it("logs in a team member with the same email", async () => {
    const { agent, to } = await signInAs("Agent@test.local");
    assert.equal(to, `${site}/leads`);
    assert.equal((await agent.get("/auth/staff/me")).body.staff.email, "agent@test.local");
  });

  it("never sends people to another website", async () => {
    assert.equal((await signInAs("agent@test.local", {}, { next: "//evil.example" })).to, `${site}/`);
  });

  it("lets someone new straight in as an Admin, no approval needed", async () => {
    const { agent, to } = await signInAs("new.person@test.local");
    assert.equal(to, `${site}/leads`);
    assert.equal((await agent.get("/auth/staff/me")).status, 200);
    const [u] = await db.select().from(staffUsers).where(eq(staffUsers.email, "new.person@test.local"));
    assert.deepEqual([u!.name, u!.isActive, u!.pendingApproval, u!.role], ["Gita Google", true, false, "ADMIN"]);
  });

  it("refuses a switched-off account", async () => {
    await db.update(staffUsers).set({ isActive: false }).where(eq(staffUsers.email, "manager@test.local"));
    assert.equal((await signInAs("manager@test.local")).to, `${site}/login?google=disabled`);
  });

  it("refuses unverified emails and tokens meant for something else", async () => {
    for (const bad of [{ email_verified: false }, { aud: "other-app" }, { nonce: "wrong" }, { exp: 1 }, { iss: "https://evil.example" }]) {
      assert.equal((await signInAs("agent@test.local", bad)).to, `${site}/login?google=failed`, JSON.stringify(bad));
    }
  });

  it("refuses a reply this browser didn't ask for", async () => {
    const r = await request(app).get("/auth/staff/google/callback").query({ code: "c", state: "made-up" });
    assert.equal(r.headers.location, `${site}/login?google=failed`);
  });

  it("says so when it isn't set up", async () => {
    env.GOOGLE_CLIENT_SECRET = undefined;
    assert.equal((await request(app).get("/auth/staff/google")).headers.location, `${site}/login?google=off`);
  });
});
