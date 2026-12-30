/**
 * Test helpers. Tests run against TEST_DATABASE_URL (never the dev database):
 * every test file starts from an empty database with fresh migrations and small fixtures.
 */
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import request from "supertest";
import type { StaffRole } from "@gizmocare/shared";
import { createApp } from "../src/app.js";
import { db } from "../src/db/client.js";
import * as s from "../src/db/schema.js";

if (!process.env.DATABASE_URL?.includes("test")) {
  throw new Error("Refusing to run tests: DATABASE_URL must point at a test database (name containing 'test').");
}

export const app = createApp();
export const PASSWORD = "test-password-123";

export const ids = { services: {} as Record<string, string>, areas: {} as Record<string, string>, plans: {} as Record<string, string> };

export async function resetDatabase() {
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

  const hash = bcrypt.hashSync(PASSWORD, 4); // low cost: tests only
  const staff: { name: string; email: string; role: StaffRole }[] = [
    { name: "Asha Admin", email: "admin@test.local", role: "ADMIN" },
    { name: "Manoj Manager", email: "manager@test.local", role: "OPS_MANAGER" },
    { name: "Arun Agent", email: "agent@test.local", role: "OPS_AGENT" },
  ];
  await db.insert(s.staffUsers).values(staff.map((u) => ({ ...u, passwordHash: hash })));

  const svc = await db
    .insert(s.services)
    .values([
      { code: "MOBILE", name: "Mobile phones", leadPointCost: 10, visitChargePaise: 19900 },
      { code: "AC", name: "Air conditioners", leadPointCost: 20, visitChargePaise: 29900 },
    ])
    .returning();
  svc.forEach((r) => (ids.services[r.code] = r.id));
  const ars = await db.insert(s.areas).values([{ name: "HSR Layout", pincode: "560102" }, { name: "Koramangala", pincode: "560034" }]).returning();
  ars.forEach((r) => (ids.areas[r.name] = r.id));
  const pl = await db.insert(s.plans).values([{ name: "Starter", pricePaise: 99900, points: 150, validityDays: 30 }]).returning();
  pl.forEach((r) => (ids.plans[r.name] = r.id));
}

/** A logged-in client (keeps the session cookie between requests). */
export async function loginAs(email: string, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post("/auth/staff/login").set("content-type", "application/json").send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export const vendorInput = (over: Record<string, unknown> = {}) => ({
  businessName: "Test Mobiles",
  ownerName: "Ravi",
  phone: "98450 12345",
  type: "SOLO",
  serviceIds: [ids.services.MOBILE],
  areaIds: [ids.areas["HSR Layout"]],
  ...over,
});

/** A vendor logged in to the vendor web app (SMS code from the test log; skips the 30-second / hourly code limits). */
export async function loginVendor(phone: string) {
  const { sql: q } = await import("drizzle-orm");
  const { lastLoggedCode } = await import("../src/lib/sms.js");
  await db.execute(q`update otp_codes set created_at = created_at - interval '61 minutes' where phone = ${phone}`);
  const agent = request.agent(app);
  const sent = await agent.post("/vendor-auth/otp").set("content-type", "application/json").send({ phone });
  if (sent.status !== 200) throw new Error(`code for ${phone} failed: ${sent.status} ${JSON.stringify(sent.body)}`);
  const r = await agent.post("/vendor-auth/verify").set("content-type", "application/json").send({ phone, code: lastLoggedCode(phone) });
  if (r.status !== 200) throw new Error(`vendor login failed: ${r.status} ${JSON.stringify(r.body)}`);
  return agent;
}
