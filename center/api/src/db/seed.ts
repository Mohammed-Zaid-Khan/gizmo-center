/**
 * Seeds the database with starter data.
 * Safe to run more than once: it skips anything that already exists.
 *
 * Point costs, visit charges, plan prices and all vendors/technicians/leads below are
 * SAMPLE values for development. Replace them with real ones before launch.
 */
import bcrypt from "bcryptjs";
import { eq, like, sql } from "drizzle-orm";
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
  for (const a of DEMO_ACCOUNTS) await db.update(s.staffUsers).set({ name: a.name }).where(sql`lower(${s.staffUsers.email}) = ${a.email}`);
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
  { businessName: "QuickFix Mobiles", ownerName: "Ravi Kumar", phone: "+910000000101", type: "SOLO", status: "APPROVED", services: ["MOBILE"], areas: ["HSR Layout", "Koramangala", "BTM Layout"], plan: "Starter" },
  { businessName: "CoolAir Services", ownerName: "Manjunath Shetty", phone: "+910000000102", type: "SHOP", status: "APPROVED", services: ["AC", "REFRIGERATOR"], areas: ["Whitefield", "Marathahalli", "Indiranagar"], plan: "Shop", technicians: ["Suresh Babu", "Imran Pasha", "Prakash Reddy"] },
  { businessName: "ByteCare Laptops", ownerName: "Anita Rao", phone: "+910000000103", type: "SHOP", status: "APPROVED", services: ["COMPUTER", "MOBILE"], areas: ["Koramangala", "Indiranagar", "HSR Layout"], plan: "Pro", technicians: ["Kiran Hegde", "Faisal Khan"] },
  { businessName: "Frost Fix", ownerName: "Naveen Gowda", phone: "+910000000104", type: "SOLO", status: "APPROVED", services: ["REFRIGERATOR"], areas: ["Electronic City", "BTM Layout"], plan: "Starter" },
  { businessName: "PhoneDoc", ownerName: "Salma Begum", phone: "+910000000105", type: "SOLO", status: "PENDING", services: ["MOBILE"], areas: ["Whitefield"] },
];

// SAMPLE in-house technicians
const IN_HOUSE = [
  { name: "Arjun Nair", phone: "+910000000201", services: ["AC", "REFRIGERATOR"] as ServiceCode[] },
  { name: "Deepa Menon", phone: "+910000000202", services: ["MOBILE", "COMPUTER"] as ServiceCode[] },
];

/** Sample vendors, technicians and leads are only added when asked for, so a fresh database starts empty. */
const SAMPLE_DATA = process.env.SEED_SAMPLE_DATA;

const CUSTOMER_NAMES = [
  "Rahul Verma", "Sneha Patil", "Karthik Subramanian", "Divya Nambiar", "Amit Joshi", "Pooja Reddy", "Vikram Singh", "Neha Kapoor",
  "Suresh Iyer", "Meera Krishnan", "Arvind Menon", "Lakshmi Prasad", "Imran Sheikh", "Ritu Agarwal", "Harish Gowda", "Ananya Bhat",
  "Deepak Chauhan", "Shruti Hegde", "Mohan Raj", "Farhan Qureshi", "Kavya Shetty", "Nikhil Desai", "Swathi Rao", "Prakash Nayak",
];
const PROBLEMS: Record<ServiceCode, string[]> = {
  MOBILE: ["Screen cracked after a fall", "Battery drains within two hours", "Phone not charging", "Water damage, will not switch on"],
  COMPUTER: ["Laptop very slow and heating up", "Windows not booting", "Keyboard keys not working", "Screen flickering"],
  AC: ["AC not cooling properly", "Water leaking from the indoor unit", "Strange noise from outdoor unit", "Needs gas refill and service"],
  REFRIGERATOR: ["Fridge not cooling", "Freezer has too much ice", "Compressor making loud noise", "Water collecting at the bottom"],
};
const STREETS = ["4th Cross, 2nd Main", "12th Main Road", "Service Road", "5th Block", "Near the metro station", "Lake View Road"];

/** 10 sample leads over the last 10 days so the dashboard charts have something to show. Opt-in: run with SEED_SAMPLE_DATA=true. Skipped once they exist. */
async function seedLeads(serviceIds: Record<ServiceCode, string>, areaIds: Record<string, string>) {
  if (SAMPLE_DATA !== "true") return console.log("• Sample leads skipped (set SEED_SAMPLE_DATA=true to add them)");
  const have = await db.$count(s.customers, like(s.customers.phone, "+9190000%"));
  if (have > 0) return console.log("• Sample leads already there");

  const vendorRows = await db.select().from(s.vendors).where(eq(s.vendors.status, "APPROVED"));
  const vendorServices = await db.select().from(s.vendorServices);
  const svcCodeById = Object.fromEntries(Object.entries(serviceIds).map(([code, id]) => [id, code as ServiceCode]));
  const vendorsFor = (code: ServiceCode) =>
    vendorRows.filter((v) => vendorServices.some((vs) => vs.vendorId === v.id && svcCodeById[vs.serviceId] === code));
  const houseTechs = await db.select().from(s.inHouseTechnicians);
  const codes = Object.keys(serviceIds) as ServiceCode[];
  const areaNames = Object.keys(areaIds);
  const slots = ["09-12", "12-15", "15-18", "18-21"] as const;

  let seed = 42; // fixed seed → the same sample data every time
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;

  const customerRows = await db
    .insert(s.customers)
    .values(CUSTOMER_NAMES.map((name, i) => ({ name, phone: `+91900000${String(1000 + i)}` })))
    .returning();

  const now = Date.now();
  const istDate = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

  // the lead_events trigger would pop up a notification for every old lead, so switch it off while seeding
  await db.transaction(async (tx) => {
    await tx.execute(sql`alter table lead_events disable trigger lead_events_notify`);
    try {
      // 10 sample leads, one a day over the last 10 days, with a mix of outcomes (today's is still waiting)
      const PLAN = ["NEW", "TRANSFERRED", "EXPIRED", "TRANSFERRED", "IN_HOUSE", "TRANSFERRED", "CANCELLED", "TRANSFERRED", "IN_HOUSE", "TRANSFERRED"] as const;
      for (let day = PLAN.length - 1; day >= 0; day--) {
        {
          const code = pick(codes);
          const createdAt = new Date(now - day * 86_400_000 - (1 + rnd() * 9) * 3_600_000);
          const planned = PLAN[day]!;
          const status = planned === "IN_HOUSE" && !houseTechs.length ? "TRANSFERRED" : planned;
          const vendor = status === "TRANSFERRED" ? pick(vendorsFor(code).length ? vendorsFor(code) : vendorRows) : undefined;
          const tech = status === "IN_HOUSE" ? pick(houseTechs) : undefined;
          const assignedAt = vendor || tech ? new Date(createdAt.getTime() + (3 + rnd() * 11) * 60_000) : null;
          const jobStatus = assignedAt ? (day >= 3 ? "COMPLETED" : pick(["SCHEDULED", "IN_WORKSHOP", "REPAIRED", "COMPLETED"] as const)) : null;
          const customer = pick(customerRows);

          const [lead] = await tx
            .insert(s.leads)
            .values({
              customerId: customer.id,
              serviceId: serviceIds[code],
              areaId: areaIds[pick(areaNames)]!,
              problemText: pick(PROBLEMS[code]),
              addressLine: `${10 + Math.floor(rnd() * 90)}, ${pick(STREETS)}`,
              requestedDate: istDate(createdAt.getTime()),
              timeSlot: pick(slots),
              status,
              assignDeadlineAt: new Date(createdAt.getTime() + 15 * 60_000),
              assignedVendorId: vendor?.id ?? null,
              assignedInHouseTechId: tech?.id ?? null,
              assignedAt,
              jobStatus,
              source: pick(["WEB", "WEB", "WEB", "PHONE"] as const),
              createdAt,
              updatedAt: assignedAt ?? createdAt,
            })
            .returning();
          const events: { type: string; at: Date; actorType: "SYSTEM" | "CUSTOMER" | "STAFF"; payload?: Record<string, unknown> }[] = [
            { type: "CREATED", at: createdAt, actorType: "CUSTOMER", payload: { source: lead!.source, timerMinutes: 15 } },
          ];
          if (assignedAt) events.push({ type: vendor ? "TRANSFERRED" : "IN_HOUSE", at: assignedAt, actorType: "STAFF" });
          if (status === "EXPIRED") events.push({ type: "EXPIRED", at: new Date(createdAt.getTime() + 15 * 60_000), actorType: "SYSTEM" });
          if (status === "CANCELLED") events.push({ type: "CANCELLED", at: new Date(createdAt.getTime() + 20 * 60_000), actorType: "STAFF" });
          await tx.insert(s.leadEvents).values(events.map((e) => ({ leadId: lead!.id, type: e.type, actorType: e.actorType, payload: e.payload ?? {}, createdAt: e.at })));
        }
      }
    } finally {
      await tx.execute(sql`alter table lead_events enable trigger lead_events_notify`);
    }
  });
  console.log("• Sample leads ready");
}

/** A few vendor flags, customer complaints and AMC plans sold to customers, so those two pages show something to read. Opt-in and skipped once they exist. */
async function seedFlagsAndAmc(areaIds: Record<string, string>) {
  if (SAMPLE_DATA !== "true") return;
  const admin = await db.query.staffUsers.findFirst({ where: eq(s.staffUsers.role, "ADMIN") });

  if ((await db.$count(s.customerFlags)) === 0) {
    // flags go on jobs that were given to a vendor; one lead can carry one open flag
    const rows = await db.select({ id: s.leads.id, customerId: s.leads.customerId, vendorId: s.leads.assignedVendorId }).from(s.leads).where(sql`assigned_vendor_id is not null`).orderBy(sql`created_at desc`).limit(40);
    const seen = new Set<string>();
    const picks = rows.filter((r) => (seen.has(r.customerId) ? false : (seen.add(r.customerId), true))).slice(0, 3);
    const flags = [
      { reason: "Customer was not at home at the booked time and did not pick up calls. The technician waited 40 minutes.", status: "OPEN" as const },
      { reason: "Customer refused to pay the visit charge after the technician diagnosed the problem.", status: "OPEN" as const },
      { reason: "Customer was abusive to the technician at the door and asked him to leave.", status: "OPEN" as const },
      { reason: "Customer cancelled on the spot after the technician had travelled across the city.", status: "UPHELD" as const, note: "Checked with the vendor and the call log. This is the second time, so we will warn the team." },
      { reason: "Vendor says the customer was not home. The customer says the technician arrived two hours late.", status: "DISMISSED" as const, note: "The customer's call history shows the technician came late. Not the customer's fault." },
    ];
    for (const [i, f] of flags.entries()) {
      const lead = picks[i];
      if (!lead) break;
      const reviewed = f.status !== "OPEN";
      await db.insert(s.customerFlags).values({
        customerId: lead.customerId,
        leadId: lead.id,
        vendorId: lead.vendorId,
        reason: f.reason,
        status: f.status,
        reviewNote: reviewed ? f.note : null,
        reviewedAt: reviewed ? new Date() : null,
        reviewedByStaffId: reviewed ? (admin?.id ?? null) : null,
      });
    }
    console.log("• Sample flags added");
  }

  if ((await db.$count(s.vendorComplaints)) === 0) {
    // complaints go on jobs a vendor has; skip the 3 newest jobs, which carry the flags
    const jobs = await db.select({ id: s.leads.id, customerId: s.leads.customerId, vendorId: s.leads.assignedVendorId }).from(s.leads).where(sql`status = 'TRANSFERRED' and assigned_vendor_id is not null`).orderBy(sql`created_at desc`).offset(3).limit(30);
    const seen = new Set<string>();
    const picks = jobs.filter((r) => (seen.has(r.customerId) ? false : (seen.add(r.customerId), true))).slice(0, 5);
    const list = [
      { reason: "LATE" as const, note: "The technician was booked for 12 to 3 but came at 6 pm. Nobody called to say he would be late.", status: "OPEN" as const, byPhone: false },
      { reason: "OVERCHARGED" as const, note: "I was told the gas refill would be about ₹2,500. The bill was ₹4,200 and he would not explain the extra charges.", status: "OPEN" as const, byPhone: true },
      { reason: "POOR_QUALITY" as const, note: "The phone screen was replaced but the touch stopped working after two days.", status: "OPEN" as const, byPhone: false },
      { reason: "WRONG_PART" as const, note: "A local charging port was fitted instead of the original one I paid for.", status: "UPHELD" as const, byPhone: true, review: "Spoke to the vendor. They admitted using a compatible part and will replace it free this week." },
      { reason: "RUDE" as const, note: "The technician argued with my father and left without finishing the job.", status: "DISMISSED" as const, byPhone: false, review: "The vendor shared photos and a call recording. The customer asked for extra free work; the technician stayed polite." },
    ];
    for (const [i, c] of list.entries()) {
      const job = picks[i];
      if (!job?.vendorId) break;
      const reviewed = c.status !== "OPEN";
      const [row] = await db
        .insert(s.vendorComplaints)
        .values({
          leadId: job.id,
          vendorId: job.vendorId,
          customerId: job.customerId,
          reason: c.reason,
          note: c.note,
          status: c.status,
          createdByStaffId: c.byPhone ? (admin?.id ?? null) : null,
          reviewNote: reviewed ? c.review : null,
          reviewedAt: reviewed ? new Date() : null,
          reviewedByStaffId: reviewed ? (admin?.id ?? null) : null,
        })
        .returning({ id: s.vendorComplaints.id });
      await db.insert(s.leadEvents).values({
        leadId: job.id,
        type: "COMPLAINED",
        payload: { complaintId: row!.id, reason: c.reason, note: c.note },
        actorType: c.byPhone ? "STAFF" : "CUSTOMER",
        actorStaffId: c.byPhone ? (admin?.id ?? null) : null,
      });
    }
    console.log("• Sample complaints added");
  }

  if ((await db.$count(s.storeOrders)) === 0) {
    const products = await db.select().from(s.storeProducts).orderBy(s.storeProducts.name);
    const buyers = await db.select().from(s.customers).orderBy(s.customers.phone).limit(12);
    const by = (word: string) => products.find((x) => x.name.includes(word));
    const day = 86_400_000;
    const now = Date.now();
    const cities = [
      ["Flat 402, Prestige Shantiniketan, Whitefield", "Bengaluru", "Karnataka", "560066"],
      ["12, 3rd Cross, Indiranagar 2nd Stage", "Bengaluru", "Karnataka", "560038"],
      ["B-17, Sobha Daffodil, HSR Layout Sector 2", "Bengaluru", "Karnataka", "560102"],
      ["21, Nehru Road, Kammanahalli", "Bengaluru", "Karnataka", "560084"],
      ["7/2, MG Road, near Trinity metro", "Bengaluru", "Karnataka", "560001"],
      ["Plot 88, Vijay Nagar", "Mysuru", "Karnataka", "570017"],
      ["33, Banjara Hills Road No. 12", "Hyderabad", "Telangana", "500034"],
      ["5, Anna Salai, Teynampet", "Chennai", "Tamil Nadu", "600018"],
      ["14, Koregaon Park Lane 6", "Pune", "Maharashtra", "411001"],
    ] as const;
    const orders: { status: string; daysAgo: number; items: [string, number][]; courier?: [string, string] }[] = [
      { status: "PAID", daysAgo: 0, items: [["fast charger", 1], ["Braided", 1]] },
      { status: "PAID", daysAgo: 0, items: [["Laptop battery", 1]] },
      { status: "PACKED", daysAgo: 1, items: [["screwdriver", 1]] },
      { status: "SHIPPED", daysAgo: 2, items: [["fast charger", 2]], courier: ["Delhivery", "DLV4471823905"] },
      { status: "SHIPPED", daysAgo: 3, items: [["Laptop battery", 1], ["screwdriver", 1]], courier: ["Blue Dart", "BD90233418"] },
      { status: "DELIVERED", daysAgo: 6, items: [["Braided", 2]], courier: ["Delhivery", "DLV4469012277"] },
      { status: "DELIVERED", daysAgo: 9, items: [["AC remote", 1]], courier: ["India Post", "EK512903377IN"] },
      { status: "PENDING_PAYMENT", daysAgo: 0, items: [["screwdriver", 1]] },
      { status: "CANCELLED", daysAgo: 4, items: [["fast charger", 1]] },
    ];
    for (const [i, o] of orders.entries()) {
      const buyer = buyers[i % buyers.length];
      const lines = o.items.map(([w, qty]) => ({ product: by(w), qty })).filter((l) => l.product);
      if (!buyer || lines.length === 0) continue;
      const itemsTotal = lines.reduce((n, l) => n + l.product!.pricePaise * l.qty, 0);
      const shipping = itemsTotal >= 49_900 ? 0 : 4_900;
      const at = new Date(now - o.daysAgo * day - (i + 1) * 3_600_000);
      const paid = o.status !== "PENDING_PAYMENT" && o.status !== "CANCELLED";
      const addr = cities[i % cities.length]!;
      const [order] = await db
        .insert(s.storeOrders)
        .values({
          customerId: buyer.id,
          status: o.status,
          itemsTotalPaise: itemsTotal,
          shippingPaise: shipping,
          totalPaise: itemsTotal + shipping,
          shipName: buyer.name,
          shipPhone: buyer.phone,
          addressLine: addr[0],
          city: addr[1],
          state: addr[2],
          pincode: addr[3],
          courierName: o.courier?.[0] ?? null,
          trackingNumber: o.courier?.[1] ?? null,
          paymentReference: paid ? `pay_sample_${String(i + 1).padStart(3, "0")}` : null,
          cancelReason: o.status === "CANCELLED" ? "Customer asked to cancel; ordered the wrong charger." : null,
          paidAt: paid ? new Date(at.getTime() + 120_000) : null,
          packedAt: ["PACKED", "SHIPPED", "DELIVERED"].includes(o.status) ? new Date(at.getTime() + 4 * 3_600_000) : null,
          shippedAt: o.courier ? new Date(at.getTime() + day) : null,
          deliveredAt: o.status === "DELIVERED" ? new Date(at.getTime() + 3 * day) : null,
          cancelledAt: o.status === "CANCELLED" ? new Date(at.getTime() + 3_600_000) : null,
          createdAt: at,
        })
        .returning({ id: s.storeOrders.id });
      await db.insert(s.storeOrderItems).values(
        lines.map((l, pos) => ({
          orderId: order!.id,
          productId: l.product!.id,
          name: l.product!.name,
          pricePaise: l.product!.pricePaise,
          quantity: l.qty,
          lineTotalPaise: l.product!.pricePaise * l.qty,
          partQuality: l.product!.partQuality,
          warrantyDays: l.product!.warrantyDays,
          position: pos,
        })),
      );
    }
    console.log("• Sample store orders added");
  }

  if ((await db.$count(s.amcContracts)) === 0) {
    const plans = await db.select().from(s.amcPlans);
    const customers = await db.select().from(s.customers).limit(8);
    const area = Object.values(areaIds);
    const day = (offset: number) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const sold = [
      { c: 0, p: 0, status: "ACTIVE", start: -40, how: "ONLINE", ref: "pay_sample_001", device: "2 split ACs, LG and Daikin" },
      { c: 1, p: 1, status: "ACTIVE", start: -120, how: "ONLINE", ref: "pay_sample_002", device: "Double-door fridge, Samsung" },
      { c: 2, p: 0, status: "ACTIVE", start: -10, how: "OFFLINE", ref: "Cash receipt 118", device: "1 split AC, Voltas" },
      { c: 3, p: 2, status: "PENDING_PAYMENT", start: 0, how: null, ref: null, device: "6 office desktops" },
      { c: 4, p: 1, status: "CANCELLED", start: -60, how: "ONLINE", ref: "pay_sample_005", device: "Single-door fridge", cancelReason: "Customer moved to another city." },
    ] as const;
    for (const x of sold) {
      const plan = plans[x.p];
      const customer = customers[x.c];
      if (!plan || !customer) continue;
      const active = x.status === "ACTIVE" || x.status === "CANCELLED";
      await db.insert(s.amcContracts).values({
        customerId: customer.id,
        planId: plan.id,
        planName: plan.name,
        serviceId: plan.serviceId,
        pricePaise: plan.pricePaise,
        visitsPerYear: plan.visitsPerYear,
        durationMonths: plan.durationMonths,
        vendorFeePaise: plan.vendorFeePaise,
        areaId: area[x.c % area.length]!,
        addressLine: `${20 + x.c * 7}, ${["4th Cross, 2nd Main", "Brigade Road", "Church Street", "100 Feet Road", "Outer Ring Road"][x.c % 5]}`,
        deviceNote: x.device,
        status: x.status,
        startDate: active ? day(x.start) : null,
        endDate: active ? day(x.start + plan.durationMonths * 30) : null,
        paidAt: active ? new Date(Date.now() + x.start * 86_400_000) : null,
        paidHow: x.how,
        paymentReference: x.ref,
        cancelReason: "cancelReason" in x ? x.cancelReason : null,
        createdByStaffId: x.how === "OFFLINE" ? (admin?.id ?? null) : null,
      });
    }
    console.log("• Sample AMC plans sold");
  }
}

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

  // sample store products (customer Step 5): placeholders; only with SEED_SAMPLE_DATA=true
  if (SAMPLE_DATA === "true" && (await db.$count(s.storeProducts)) === 0) {
    await db.insert(s.storeProducts).values([
      { name: "20W USB-C fast charger", category: "CHARGERS_CABLES", serviceId: serviceIds.MOBILE, description: "20W USB-C power adapter for phones that support fast charging. BIS certified.", pricePaise: 89900, mrpPaise: 129900, partQuality: "COMPATIBLE", warrantyDays: 180, stockQty: 40 },
      { name: "Braided USB-C to USB-C cable (1 m)", category: "CHARGERS_CABLES", serviceId: serviceIds.MOBILE, description: "1 metre nylon-braided cable, 60W charging and data.", pricePaise: 39900, mrpPaise: 59900, partQuality: "COMPATIBLE", warrantyDays: 180, stockQty: 3 },
      { name: "Precision screwdriver set (25 pcs)", category: "TOOLS", serviceId: null, description: "25 magnetic bits for phones, laptops and small appliances, with a carry case.", pricePaise: 64900, partQuality: null, warrantyDays: 0, stockQty: 15 },
      { name: "Laptop battery (Dell 3000 series)", category: "SPARE_PARTS", serviceId: serviceIds.COMPUTER, description: "Replacement 3-cell battery for Dell Inspiron 3000 series laptops. Check your model before ordering.", pricePaise: 349900, mrpPaise: 449900, partQuality: "ORIGINAL", warrantyDays: 180, stockQty: 6 },
      { name: "AC remote (universal)", category: "ACCESSORIES", serviceId: serviceIds.AC, description: "Universal remote for most split and window ACs. Set-up code card included.", pricePaise: 49900, partQuality: "COMPATIBLE", warrantyDays: 90, stockQty: 0 },
    ]);
    console.log("• Sample store products added");
  }

  // sample AMC plans (customer Step 4): prices are placeholders; only with SEED_SAMPLE_DATA=true
  if (SAMPLE_DATA === "true" && (await db.$count(s.amcPlans)) === 0) {
    await db.insert(s.amcPlans).values([
      { name: "AC care (home)", serviceId: serviceIds.AC, audience: "HOME", pricePaise: 199900, visitsPerYear: 3, vendorFeePaise: 30000, description: "3 service visits a year for one split or window AC: cleaning, gas check and a health report. Parts extra." },
      { name: "Fridge care (home)", serviceId: serviceIds.REFRIGERATOR, audience: "HOME", pricePaise: 99900, visitsPerYear: 2, vendorFeePaise: 25000, description: "2 check-ups a year for one refrigerator: cooling, door seal, compressor and wiring checks. Parts extra." },
      { name: "Office computers", serviceId: serviceIds.COMPUTER, audience: "OFFICE", pricePaise: 999900, visitsPerYear: 4, vendorFeePaise: 100000, description: "A quarterly visit for up to 10 office computers: clean-up, updates, backups check and small fixes. Parts extra." },
    ]);
    console.log("• Sample AMC plans added");
  }

  for (const v of SAMPLE_DATA === "true" ? VENDORS : []) {
    const exists = await db.query.vendors.findFirst({ where: eq(s.vendors.phone, v.phone) });
    if (exists) {
      await db.update(s.vendors).set({ businessName: v.businessName, ownerName: v.ownerName }).where(eq(s.vendors.id, exists.id));
      continue;
    }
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
          v.technicians.map((name, i) => ({ vendorId: vendor.id, name, phone: `+91000000${300 + i}${vendor.phone.slice(-2)}` })),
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
          note: "Plan purchase (seed)",
        });
      }
    });
  }
  await db.execute(sql`update vendor_technicians set name = replace(name, 'Sample · ', '') where name like 'Sample · %'`);
  console.log("• Vendors ready");

  for (const t of SAMPLE_DATA === "true" ? IN_HOUSE : []) {
    const exists = await db.query.inHouseTechnicians.findFirst({ where: eq(s.inHouseTechnicians.phone, t.phone) });
    if (exists) {
      await db.update(s.inHouseTechnicians).set({ name: t.name }).where(eq(s.inHouseTechnicians.id, exists.id));
      continue;
    }
    const [tech] = await db.insert(s.inHouseTechnicians).values({ name: t.name, phone: t.phone }).returning();
    await db.insert(s.inHouseTechnicianServices).values(t.services.map((c) => ({ technicianId: tech!.id, serviceId: serviceIds[c] })));
  }
  console.log("• In-house technicians ready");

  await seedLeads(serviceIds, areaIds);
  await seedFlagsAndAmc(areaIds);
}

try {
  await main();
  console.log("Seed complete.");
} finally {
  await pool.end();
}
