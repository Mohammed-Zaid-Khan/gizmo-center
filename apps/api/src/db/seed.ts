/**
 * Seeds the database with starter data.
 * Safe to run more than once: it skips anything that already exists.
 *
 * Point costs, visit charges, plan prices and all vendors/technicians below are
 * SAMPLE values for development. Replace them with real ones before launch.
 */
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { DEFAULT_SETTINGS, DEMO_ACCOUNTS, DEMO_PASSWORD, type ServiceCode } from "@gizmocare/shared";
import { env } from "../lib/env.js";
import { db, pool } from "./client.js";
import * as s from "./schema.js";

async function seedAdmin() {
  if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) {
    console.log("• Skipping admin: set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create one.");
    return;
  }
  const existing = await db.query.staffUsers.findFirst({
    where: sql`lower(${s.staffUsers.email}) = ${env.SEED_ADMIN_EMAIL.toLowerCase()}`,
  });
  if (existing) return console.log(`• Admin ${env.SEED_ADMIN_EMAIL} already exists`);
  await db.insert(s.staffUsers).values({
    name: env.SEED_ADMIN_NAME,
    email: env.SEED_ADMIN_EMAIL.toLowerCase(),
    passwordHash: await bcrypt.hash(env.SEED_ADMIN_PASSWORD, 12),
    role: "ADMIN",
  });
  console.log(`• Admin created: ${env.SEED_ADMIN_EMAIL}`);
}

/** Accounts behind the login page's demo buttons. Opt-in, and never in production. */
async function seedDemoUsers() {
  if (env.SEED_DEMO_USERS !== "true" || env.NODE_ENV === "production") return;
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  await db
    .insert(s.staffUsers)
    .values(DEMO_ACCOUNTS.map(({ name, email, role }) => ({ name, email, role, passwordHash })))
    .onConflictDoNothing();
  console.log("• Demo accounts ready");
}

// SAMPLE values
const SERVICES: { code: ServiceCode; name: string; leadPointCost: number; visitChargePaise: number }[] = [
  { code: "MOBILE", name: "Mobile phones", leadPointCost: 10, visitChargePaise: 19900 },
  { code: "COMPUTER", name: "Laptops & computers", leadPointCost: 15, visitChargePaise: 29900 },
  { code: "AC", name: "Air conditioners", leadPointCost: 20, visitChargePaise: 29900 },
  { code: "REFRIGERATOR", name: "Refrigerators", leadPointCost: 20, visitChargePaise: 29900 },
];

const AREAS = [
  { name: "HSR Layout", pincode: "560102" },
  { name: "Koramangala", pincode: "560034" },
  { name: "Indiranagar", pincode: "560038" },
  { name: "Whitefield", pincode: "560066" },
  { name: "BTM Layout", pincode: "560076" },
  { name: "Marathahalli", pincode: "560037" },
  { name: "Electronic City", pincode: "560100" },
];

// SAMPLE values
const PLANS = [
  { name: "Starter", pricePaise: 99900, points: 100, validityDays: 30 },
  { name: "Pro", pricePaise: 249900, points: 300, validityDays: 30 },
  { name: "Shop", pricePaise: 599900, points: 800, validityDays: 30 },
];

// SAMPLE vendors (fake names and numbers)
const VENDORS: {
  businessName: string;
  ownerName: string;
  phone: string;
  type: "SOLO" | "SHOP";
  status: "APPROVED" | "PENDING";
  services: ServiceCode[];
  areas: string[];
  plan?: string;
  technicians?: string[];
}[] = [
  { businessName: "Sample · QuickFix Mobiles", ownerName: "Ravi K", phone: "+910000000101", type: "SOLO", status: "APPROVED", services: ["MOBILE"], areas: ["HSR Layout", "Koramangala", "BTM Layout"], plan: "Starter" },
  { businessName: "Sample · CoolAir Services", ownerName: "Manjunath S", phone: "+910000000102", type: "SHOP", status: "APPROVED", services: ["AC", "REFRIGERATOR"], areas: ["Whitefield", "Marathahalli", "Indiranagar"], plan: "Shop", technicians: ["Suresh", "Imran", "Prakash"] },
  { businessName: "Sample · ByteCare Laptops", ownerName: "Anita R", phone: "+910000000103", type: "SHOP", status: "APPROVED", services: ["COMPUTER", "MOBILE"], areas: ["Koramangala", "Indiranagar", "HSR Layout"], plan: "Pro", technicians: ["Kiran", "Faisal"] },
  { businessName: "Sample · Frost Fix", ownerName: "Naveen G", phone: "+910000000104", type: "SOLO", status: "APPROVED", services: ["REFRIGERATOR"], areas: ["Electronic City", "BTM Layout"], plan: "Starter" },
  { businessName: "Sample · PhoneDoc", ownerName: "Salma B", phone: "+910000000105", type: "SOLO", status: "PENDING", services: ["MOBILE"], areas: ["Whitefield"] },
];

// SAMPLE in-house technicians
const IN_HOUSE = [
  { name: "Sample · Arjun (GizmoCare)", phone: "+910000000201", services: ["AC", "REFRIGERATOR"] as ServiceCode[] },
  { name: "Sample · Deepa (GizmoCare)", phone: "+910000000202", services: ["MOBILE", "COMPUTER"] as ServiceCode[] },
];

async function main() {
  await seedAdmin();
  await seedDemoUsers();

  await db
    .insert(s.appSettings)
    .values(Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })))
    .onConflictDoNothing();
  await db.insert(s.services).values(SERVICES).onConflictDoNothing();
  await db.insert(s.areas).values(AREAS).onConflictDoNothing();
  const planCount = await db.$count(s.plans);
  if (planCount === 0) await db.insert(s.plans).values(PLANS);
  console.log("• Services, areas and plans ready");

  const serviceIds = Object.fromEntries((await db.select().from(s.services)).map((r) => [r.code, r.id])) as Record<ServiceCode, string>;
  const areaIds = Object.fromEntries((await db.select().from(s.areas)).map((r) => [r.name, r.id]));
  const planRows = Object.fromEntries((await db.select().from(s.plans)).map((r) => [r.name, r]));

  for (const v of VENDORS) {
    const exists = await db.query.vendors.findFirst({ where: eq(s.vendors.phone, v.phone) });
    if (exists) continue;
    await db.transaction(async (tx) => {
      const [vendor] = await tx
        .insert(s.vendors)
        .values({ businessName: v.businessName, ownerName: v.ownerName, phone: v.phone, type: v.type, status: v.status })
        .returning();
      if (!vendor) throw new Error("vendor insert failed");
      await tx.insert(s.vendorServices).values(v.services.map((c) => ({ vendorId: vendor.id, serviceId: serviceIds[c] })));
      await tx.insert(s.vendorAreas).values(v.areas.map((a) => ({ vendorId: vendor.id, areaId: areaIds[a]! })));
      if (v.technicians?.length) {
        await tx.insert(s.vendorTechnicians).values(
          v.technicians.map((name, i) => ({ vendorId: vendor.id, name: `Sample · ${name}`, phone: `+91000000${300 + i}${vendor.phone.slice(-2)}` })),
        );
      }
      const plan = v.plan ? planRows[v.plan] : undefined;
      if (plan) {
        const now = new Date();
        const [sub] = await tx
          .insert(s.vendorSubscriptions)
          .values({
            vendorId: vendor.id,
            planId: plan.id,
            startsAt: now,
            endsAt: new Date(now.getTime() + plan.validityDays * 86_400_000),
            pointsGranted: plan.points,
          })
          .returning();
        await tx.insert(s.pointsLedger).values({
          vendorId: vendor.id,
          change: plan.points,
          reason: "PLAN_PURCHASE",
          subscriptionId: sub!.id,
          balanceAfter: plan.points,
          note: "Sample plan purchase (seed)",
        });
      }
    });
  }
  console.log("• Sample vendors ready");

  for (const t of IN_HOUSE) {
    const exists = await db.query.inHouseTechnicians.findFirst({ where: eq(s.inHouseTechnicians.phone, t.phone) });
    if (exists) continue;
    const [tech] = await db.insert(s.inHouseTechnicians).values({ name: t.name, phone: t.phone }).returning();
    await db.insert(s.inHouseTechnicianServices).values(t.services.map((c) => ({ technicianId: tech!.id, serviceId: serviceIds[c] })));
  }
  console.log("• Sample in-house technicians ready");
}

try {
  await main();
  console.log("Seed complete.");
} finally {
  await pool.end();
}
