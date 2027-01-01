/**
 * GizmoCare database schema (Drizzle ORM, PostgreSQL).
 *
 * Rules that apply everywhere:
 * - ids are UUIDs, every table has createdAt / updatedAt
 * - money is integer paise (₹1 = 100 paise)
 * - a vendor's points balance is NEVER stored as an editable number;
 *   it always comes from the points_ledger table
 */
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  COMPLAINT_REASONS,
  FLAG_STATUSES,
  BILL_ITEM_KINDS,
  JOB_STATUSES,
  PART_QUALITIES,
  PAYMENT_METHODS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  POINTS_REASONS,
  SERVICE_CODES,
  STAFF_ROLES,
  SUBSCRIPTION_STATUSES,
  TIME_SLOTS,
  VENDOR_SOURCES,
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  VENDOR_STATUSES,
  VENDOR_TYPES,
} from "@gizmocare/shared";

/* ---------- enums ---------- */

export const staffRole = pgEnum("staff_role", STAFF_ROLES);
export const serviceCode = pgEnum("service_code", SERVICE_CODES);
export const vendorType = pgEnum("vendor_type", VENDOR_TYPES);
export const vendorStatus = pgEnum("vendor_status", VENDOR_STATUSES);
export const subscriptionStatus = pgEnum("subscription_status", SUBSCRIPTION_STATUSES);
export const pointsReason = pgEnum("points_reason", POINTS_REASONS);
export const leadStatus = pgEnum("lead_status", LEAD_STATUSES);
export const leadSource = pgEnum("lead_source", LEAD_SOURCES);
export const timeSlot = pgEnum("time_slot", TIME_SLOTS);
export const actorType = pgEnum("actor_type", ["STAFF", "SYSTEM", "VENDOR", "CUSTOMER"]);
export const jobStatus = pgEnum("job_status", JOB_STATUSES);
export const partQuality = pgEnum("part_quality", PART_QUALITIES);
export const billItemKind = pgEnum("bill_item_kind", BILL_ITEM_KINDS);
export const paymentMethod = pgEnum("payment_method", PAYMENT_METHODS);
export const flagStatus = pgEnum("flag_status", FLAG_STATUSES);
export const complaintReason = pgEnum("complaint_reason", COMPLAINT_REASONS);
export const vendorSource = pgEnum("vendor_source", VENDOR_SOURCES);
export const documentKind = pgEnum("document_kind", DOCUMENT_KINDS);
export const documentStatus = pgEnum("document_status", DOCUMENT_STATUSES);

/* ---------- helpers ---------- */

const id = () => uuid().primaryKey().defaultRandom();
const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/* ---------- staff (GizmoCare team) ---------- */

export const staffUsers = pgTable(
  "staff_users",
  {
    id: id(),
    name: text().notNull(),
    email: text().notNull(),
    phone: text(),
    passwordHash: text().notNull(),
    role: staffRole().notNull().default("OPS_AGENT"),
    isActive: boolean().notNull().default(true),
    /** Created from the sign-up page; stays switched off until an admin approves it. */
    pendingApproval: boolean().notNull().default(false),
    /** Empty only for a sign-up that hasn't opened the emailed link yet. Admin-made accounts count as confirmed. */
    emailVerifiedAt: timestamp({ withTimezone: true }).defaultNow(),
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_users_email_uq").on(sql`lower(${t.email})`)],
);

/** "Forgot password" links. Only the hash of the emailed token is stored; each works once. */
export const passwordResets = pgTable(
  "password_resets",
  {
    id: id(),
    staffId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("password_resets_token_uq").on(t.tokenHash), index("password_resets_staff_idx").on(t.staffId)],
);

/**
 * "Confirm your email" links for sign-ups. Each link keeps the password typed with it, so opening your
 * own link can't activate a password somebody else typed for your address.
 */
export const emailVerifications = pgTable(
  "email_verifications",
  {
    id: id(),
    staffId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(),
    passwordHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("email_verifications_token_uq").on(t.tokenHash), index("email_verifications_staff_idx").on(t.staffId)],
);

/** Login sessions. The cookie holds a random token; only its SHA-256 hash is stored here. */
export const staffSessions = pgTable(
  "staff_sessions",
  {
    id: id(),
    staffId: uuid()
      .notNull()
      .references(() => staffUsers.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ip: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_sessions_token_uq").on(t.tokenHash), index("staff_sessions_staff_idx").on(t.staffId)],
);

/* ---------- master data ---------- */

export const services = pgTable(
  "services",
  {
    id: id(),
    code: serviceCode().notNull(),
    name: text().notNull(),
    leadPointCost: integer().notNull(),
    visitChargePaise: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("services_code_uq").on(t.code),
    check("services_point_cost_positive", sql`${t.leadPointCost} > 0`),
    check("services_visit_charge_non_negative", sql`${t.visitChargePaise} >= 0`),
  ],
);

export const areas = pgTable(
  "areas",
  {
    id: id(),
    name: text().notNull(),
    pincode: text().notNull(),
    city: text().notNull().default("Bengaluru"),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("areas_name_pincode_uq").on(t.name, t.pincode), index("areas_pincode_idx").on(t.pincode)],
);

/* ---------- vendors ---------- */

export const vendors = pgTable(
  "vendors",
  {
    id: id(),
    businessName: text().notNull(),
    ownerName: text().notNull(),
    phone: text().notNull(),
    email: text(),
    /** GST number, if the vendor is registered. */
    gstin: text(),
    type: vendorType().notNull(),
    status: vendorStatus().notNull().default("PENDING"),
    /** Optional: vendors log in with an SMS code, or with a password they set themselves. bcrypt hash. */
    passwordHash: text(),
    /** Where the vendor came from: added in Center, or signed up in the vendor app (needs approved documents). */
    source: vendorSource().notNull().default("CENTER"),
    /** App language; only "en" until translations are checked (see packages/i18n). */
    language: text().notNull().default("en"),
    /** profile photo (50 KB at most), in private storage */
    avatarKey: text(),
    avatarUpdatedAt: timestamp({ withTimezone: true }),
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("vendors_phone_uq").on(t.phone), index("vendors_status_idx").on(t.status)],
);

/**
 * Onboarding documents (one current file per kind). Files live in private storage (lib/storage.ts),
 * never in a public folder; only the vendor and staff can fetch them through the API.
 */
export const vendorDocuments = pgTable(
  "vendor_documents",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    kind: documentKind().notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    status: documentStatus().notNull().default("PENDING"),
    reviewNote: text(),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("vendor_documents_vendor_kind_uq").on(t.vendorId, t.kind)],
);

/** Phones that can get push notifications (Expo push tokens), one row per phone. */
export const vendorPushTokens = pgTable(
  "vendor_push_tokens",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    token: text().notNull(),
    platform: text().notNull(), // ios | android
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [uniqueIndex("vendor_push_tokens_token_uq").on(t.token), index("vendor_push_tokens_vendor_idx").on(t.vendorId)],
);

/**
 * Alerts for vendors: the in-app list AND the outbox for push/SMS. A row is written in the same
 * transaction as the change it reports (so no alert for a change that was rolled back); a background
 * sender delivers it (lib/alerts.ts). Texts are not stored: apps and the sender build them from kind + data.
 */
export const vendorAlerts = pgTable(
  "vendor_alerts",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    data: jsonb().$type<Record<string, string | number | null>>().notNull().default({}),
    leadId: uuid().references(() => leads.id, { onDelete: "set null" }),
    readAt: timestamp({ withTimezone: true }),
    pushStatus: text().notNull().default("PENDING"),
    smsStatus: text().notNull().default("NONE"),
    attempts: integer().notNull().default(0),
    lastError: text(),
    deliveredAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("vendor_alerts_vendor_idx").on(t.vendorId, t.createdAt),
    index("vendor_alerts_pending_idx").on(t.pushStatus, t.smsStatus),
    index("vendor_alerts_lead_idx").on(t.leadId),
  ],
);

/** Vendor app logins. Web keeps the token in an httpOnly cookie, the mobile app in secure storage. Only the hash is stored. */
export const vendorSessions = pgTable(
  "vendor_sessions",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(),
    client: text().notNull(), // "web" | "mobile"
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ip: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex("vendor_sessions_token_uq").on(t.tokenHash), index("vendor_sessions_vendor_idx").on(t.vendorId)],
);

/** Customer website logins (customer Step 1). Tied to the verified phone number: the customer row is made on first booking. */
export const customerSessions = pgTable(
  "customer_sessions",
  {
    id: id(),
    phone: text().notNull(),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ip: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex("customer_sessions_token_uq").on(t.tokenHash), index("customer_sessions_phone_idx").on(t.phone)],
);

/** One-time SMS codes. The code itself is never stored, only a keyed hash. */
export const otpCodes = pgTable(
  "otp_codes",
  {
    id: id(),
    phone: text().notNull(),
    purpose: text().notNull(), // VENDOR_LOGIN, VENDOR_SIGNUP, VENDOR_RESET, VENDOR_PHONE, CUSTOMER_LOGIN
    codeHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    attempts: integer().notNull().default(0),
    usedAt: timestamp({ withTimezone: true }),
    ip: text(),
    ...timestamps,
  },
  (t) => [index("otp_codes_phone_idx").on(t.phone, t.purpose, t.createdAt)],
);

export const vendorServices = pgTable(
  "vendor_services",
  {
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    serviceId: uuid()
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.vendorId, t.serviceId] })],
);

export const vendorAreas = pgTable(
  "vendor_areas",
  {
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    areaId: uuid()
      .notNull()
      .references(() => areas.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.vendorId, t.areaId] })],
);

export const vendorTechnicians = pgTable(
  "vendor_technicians",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    name: text().notNull(),
    phone: text().notNull(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [index("vendor_technicians_vendor_idx").on(t.vendorId)],
);

/* ---------- GizmoCare's own technicians ---------- */

export const inHouseTechnicians = pgTable("in_house_technicians", {
  id: id(),
  name: text().notNull(),
  phone: text().notNull(),
  isActive: boolean().notNull().default(true),
  ...timestamps,
});

export const inHouseTechnicianServices = pgTable(
  "in_house_technician_services",
  {
    technicianId: uuid()
      .notNull()
      .references(() => inHouseTechnicians.id, { onDelete: "cascade" }),
    serviceId: uuid()
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.technicianId, t.serviceId] })],
);

/* ---------- plans & points ---------- */

export const plans = pgTable(
  "plans",
  {
    id: id(),
    name: text().notNull(),
    pricePaise: integer().notNull(),
    points: integer().notNull(),
    validityDays: integer().notNull(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    check("plans_price_non_negative", sql`${t.pricePaise} >= 0`),
    check("plans_points_positive", sql`${t.points} > 0`),
    check("plans_validity_positive", sql`${t.validityDays} > 0`),
  ],
);

export const vendorSubscriptions = pgTable(
  "vendor_subscriptions",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    planId: uuid()
      .notNull()
      .references(() => plans.id, { onDelete: "restrict" }),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    pointsGranted: integer().notNull(),
    status: subscriptionStatus().notNull().default("ACTIVE"),
    ...timestamps,
  },
  (t) => [index("vendor_subscriptions_vendor_idx").on(t.vendorId, t.status)],
);

/**
 * A partner asking, from their app, for a plan (or to switch to another one). The team sees it in Center and
 * adds the plan after payment: that closes it (DONE). The partner can take it back (CANCELLED). One open at a time.
 */
export const planRequests = pgTable(
  "plan_requests",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    planId: uuid()
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    status: text().$type<"OPEN" | "DONE" | "CANCELLED">().notNull().default("OPEN"),
    closedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("plan_requests_one_open").on(t.vendorId).where(sql`${t.status} = 'OPEN'`),
    check("plan_requests_status_valid", sql`${t.status} in ('OPEN', 'DONE', 'CANCELLED')`),
  ],
);

/**
 * Every change to a vendor's points is one row here.
 * Balance = SUM(change) for the vendor. balanceAfter is a snapshot for easy reading/auditing.
 */
export const pointsLedger = pgTable(
  "points_ledger",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    change: integer().notNull(),
    reason: pointsReason().notNull(),
    leadId: uuid().references(() => leads.id, { onDelete: "restrict" }),
    subscriptionId: uuid().references(() => vendorSubscriptions.id, { onDelete: "restrict" }),
    balanceAfter: integer().notNull(),
    note: text(),
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("points_ledger_vendor_idx").on(t.vendorId, t.createdAt),
    check("points_ledger_change_not_zero", sql`${t.change} <> 0`),
    check("points_ledger_balance_non_negative", sql`${t.balanceAfter} >= 0`),
  ],
);

/* ---------- customers & leads ---------- */

export const customers = pgTable(
  "customers",
  {
    id: id(),
    name: text().notNull(),
    phone: text().notNull(),
    email: text(),
    ...timestamps,
  },
  (t) => [uniqueIndex("customers_phone_uq").on(t.phone)],
);

export const leads = pgTable(
  "leads",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    serviceId: uuid()
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
    areaId: uuid()
      .notNull()
      .references(() => areas.id, { onDelete: "restrict" }),
    problemText: text().notNull(),
    // PRIVATE: never send addressLine or the customer's phone to a vendor
    // until the lead is transferred to that vendor.
    addressLine: text().notNull(),
    requestedDate: date().notNull(),
    timeSlot: timeSlot().notNull(),
    status: leadStatus().notNull().default("NEW"),
    assignDeadlineAt: timestamp({ withTimezone: true }).notNull(),
    assignedVendorId: uuid().references(() => vendors.id, { onDelete: "restrict" }),
    assignedInHouseTechId: uuid().references(() => inHouseTechnicians.id, { onDelete: "restrict" }),
    /** a shop's own technician doing this job (set by the shop in the vendor app) */
    vendorTechnicianId: uuid().references(() => vendorTechnicians.id, { onDelete: "set null" }),
    assignedAt: timestamp({ withTimezone: true }),
    assignedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    /** Where the assigned job is (null while waiting, cancelled or expired). */
    jobStatus: jobStatus(),
    /** the vendor first called the customer from their app (job in progress) */
    contactedAt: timestamp({ withTimezone: true }),
    /** what the vendor said they charged when marking the job completed (vendor jobs without a bill) */
    vendorAmountPaise: integer(),
    source: leadSource().notNull().default("WEB"),
    /** an AMC service visit (customer Step 4): no visit charge, no points, GizmoCare pays the vendor the plan's fee */
    amcContractId: uuid().references((): AnyPgColumn => amcContracts.id, { onDelete: "restrict" }),
    ...timestamps,
  },
  (t) => [
    index("leads_status_deadline_idx").on(t.status, t.assignDeadlineAt),
    index("leads_vendor_idx").on(t.assignedVendorId),
    index("leads_customer_idx").on(t.customerId),
    // a lead goes to a vendor OR in-house, never both
    check("leads_single_assignee", sql`NOT (${t.assignedVendorId} IS NOT NULL AND ${t.assignedInHouseTechId} IS NOT NULL)`),
    // only assigned leads have a job
    check("leads_vendor_tech_needs_vendor", sql`${t.vendorTechnicianId} IS NULL OR ${t.assignedVendorId} IS NOT NULL`),
    check("leads_job_only_when_assigned", sql`(${t.jobStatus} IS NULL) = (${t.status} NOT IN ('TRANSFERRED', 'IN_HOUSE'))`),
  ],
);

/**
 * Online payments (customer Step 3). One row per payment window opened: the order made with the
 * payment provider, then what happened. The bill is marked paid only when a verified payment for the
 * CURRENT bill total arrives; anything else is NEEDS_REVIEW for the team (refund or adjust).
 */
export const paymentOrders = pgTable(
  "payment_orders",
  {
    id: id(),
    /** a bill payment (leadId + billId) OR an AMC plan purchase (amcContractId) */
    leadId: uuid().references(() => leads.id, { onDelete: "restrict" }),
    billId: uuid().references(() => bills.id, { onDelete: "restrict" }),
    amcContractId: uuid().references((): AnyPgColumn => amcContracts.id, { onDelete: "restrict" }),
    storeOrderId: uuid().references((): AnyPgColumn => storeOrders.id, { onDelete: "restrict" }),
    amountPaise: integer().notNull(),
    provider: text().notNull(), // razorpay | test
    providerOrderId: text().notNull(),
    status: text().notNull().default("CREATED"),
    providerPaymentId: text(),
    reviewReason: text(),
    paidAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("payment_orders_provider_order_uq").on(t.providerOrderId),
    index("payment_orders_lead_idx").on(t.leadId),
    check("payment_orders_amount_positive", sql`${t.amountPaise} > 0`),
    // exactly one thing is being paid for: a bill (lead + bill), an AMC plan, or a store order
    check(
      "payment_orders_one_target",
      sql`(CASE WHEN ${t.billId} IS NOT NULL AND ${t.leadId} IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN ${t.amcContractId} IS NOT NULL THEN 1 ELSE 0 END) + (CASE WHEN ${t.storeOrderId} IS NOT NULL THEN 1 ELSE 0 END) = 1`,
    ),
    index("payment_orders_store_idx").on(t.storeOrderId),
    index("payment_orders_amc_idx").on(t.amcContractId),
  ],
);

/** History of everything that happens to a lead (created, suggested, transferred, …). */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: id(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    type: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    actorType: actorType().notNull(),
    actorStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    /** set when the vendor did it in the vendor app (actorType VENDOR) */
    actorVendorId: uuid().references(() => vendors.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.createdAt)],
);

/* ---------- bills ---------- */

/** One bill per lead (rule 15). Locked once paid. Totals are worked out by billTotals() in shared. */
export const bills = pgTable(
  "bills",
  {
    id: id(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "restrict" }),
    vendorId: uuid().references(() => vendors.id, { onDelete: "restrict" }),
    inHouseTechId: uuid().references(() => inHouseTechnicians.id, { onDelete: "restrict" }),
    repaired: boolean().notNull(),
    visitChargePaise: integer().notNull(),
    itemsTotalPaise: integer().notNull(),
    totalPaise: integer().notNull(),
    warrantyDays: integer(),
    warrantyNote: text(),
    /** GizmoCare's bill number, given at payment: GC/<financial year>/<6 digits>. */
    invoiceNumber: text(),
    paymentMethod: paymentMethod(),
    paymentReference: text(),
    paidAt: timestamp({ withTimezone: true }),
    /** Commission in basis points (1000 = 10%), copied from settings when paid in the app. */
    commissionBps: integer(),
    commissionPaise: integer(),
    /** AMC visits done by a vendor: what GizmoCare owes them for the visit (the plan's fee, copied when completed) */
    amcVendorFeePaise: integer(),
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bills_lead_uq").on(t.leadId),
    uniqueIndex("bills_invoice_number_uq").on(t.invoiceNumber),
    check("bills_totals_non_negative", sql`${t.itemsTotalPaise} >= 0 AND ${t.totalPaise} >= 0 AND ${t.visitChargePaise} >= 0`),
    check("bills_paid_has_method", sql`(${t.paidAt} IS NULL) = (${t.paymentMethod} IS NULL)`),
    // a repaired job must state the warranty (0 days = none, but stated)
    check("bills_repaired_has_warranty", sql`NOT ${t.repaired} OR ${t.warrantyDays} IS NOT NULL`),
  ],
);

export const billItems = pgTable(
  "bill_items",
  {
    id: id(),
    billId: uuid()
      .notNull()
      .references(() => bills.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    kind: billItemKind().notNull(),
    description: text().notNull(),
    quantity: integer().notNull(),
    unitPricePaise: integer().notNull(),
    partQuality: partQuality(),
    lineTotalPaise: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    index("bill_items_bill_idx").on(t.billId, t.position),
    // every part must say if it is original, compatible or refurbished
    check("bill_items_part_has_quality", sql`${t.kind} <> 'PART' OR ${t.partQuality} IS NOT NULL`),
    check("bill_items_positive", sql`${t.quantity} > 0 AND ${t.unitPricePaise} >= 0`),
  ],
);

/** Next bill number per financial year (April–March). Incremented inside the payment transaction. */
export const invoiceCounters = pgTable("invoice_counters", {
  financialYear: text().primaryKey(),
  lastNumber: integer().notNull(),
  ...timestamps,
});

/* ---------- vendor payouts ---------- */

/** Money GizmoCare has passed on to a vendor for bills customers paid in the app. */
export const vendorPayouts = pgTable(
  "vendor_payouts",
  {
    id: id(),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    amountPaise: integer().notNull(),
    reference: text().notNull(),
    note: text(),
    paidAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("vendor_payouts_vendor_idx").on(t.vendorId, t.paidAt), check("vendor_payouts_positive", sql`${t.amountPaise} > 0`)],
);

/* ---------- customer flags ---------- */

/** A vendor reports a problem customer. The team reviews it (upheld / dismissed). No point refunds either way. */
export const customerFlags = pgTable(
  "customer_flags",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    leadId: uuid().references(() => leads.id, { onDelete: "restrict" }),
    vendorId: uuid().references(() => vendors.id, { onDelete: "restrict" }),
    reason: text().notNull(),
    status: flagStatus().notNull().default("OPEN"),
    reviewNote: text(),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("customer_flags_status_idx").on(t.status, t.createdAt),
    index("customer_flags_customer_idx").on(t.customerId),
    // one open flag per lead at a time
    uniqueIndex("customer_flags_open_lead_uq").on(t.leadId).where(sql`${t.status} = 'OPEN'`),
  ],
);

/* ---------- customer complaints ---------- */

/** A customer reports a problem with the vendor's work (late, poor repair, overcharged…). The team reviews it. One per job. */
export const vendorComplaints = pgTable(
  "vendor_complaints",
  {
    id: id(),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "restrict" }),
    vendorId: uuid()
      .notNull()
      .references(() => vendors.id, { onDelete: "restrict" }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    reason: complaintReason().notNull(),
    note: text().notNull(),
    status: flagStatus().notNull().default("OPEN"),
    reviewNote: text(),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    /** set when the team logged it from the customer's phone call; empty when the customer sent it on the website */
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("vendor_complaints_status_idx").on(t.status, t.createdAt),
    index("vendor_complaints_vendor_idx").on(t.vendorId),
    uniqueIndex("vendor_complaints_lead_uq").on(t.leadId),
  ],
);

/* ---------- settings & audit ---------- */

/** App-wide settings the admin can change (lead timer, low-points warning, …). One row per key. */
export const appSettings = pgTable("app_settings", {
  key: text().primaryKey(),
  value: jsonb().$type<unknown>().notNull(),
  updatedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
  ...timestamps,
});

/** Who changed what in Center (vendors, plans, settings, team, …). Append-only. */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    actorStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    /** Set when a vendor did it from the vendor app. */
    actorVendorId: uuid().references(() => vendors.id, { onDelete: "set null" }),
    entity: text().notNull(),
    entityId: text(),
    action: text().notNull(),
    data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_entity_idx").on(t.entity, t.entityId, t.createdAt)],
);

/* ---------- relations (for db.query.*) ---------- */

export const staffUsersRelations = relations(staffUsers, ({ many }) => ({ sessions: many(staffSessions) }));
export const staffSessionsRelations = relations(staffSessions, ({ one }) => ({
  staff: one(staffUsers, { fields: [staffSessions.staffId], references: [staffUsers.id] }),
}));

export const vendorsRelations = relations(vendors, ({ many }) => ({
  services: many(vendorServices),
  areas: many(vendorAreas),
  technicians: many(vendorTechnicians),
  subscriptions: many(vendorSubscriptions),
  ledger: many(pointsLedger),
}));
export const vendorServicesRelations = relations(vendorServices, ({ one }) => ({
  vendor: one(vendors, { fields: [vendorServices.vendorId], references: [vendors.id] }),
  service: one(services, { fields: [vendorServices.serviceId], references: [services.id] }),
}));
export const vendorAreasRelations = relations(vendorAreas, ({ one }) => ({
  vendor: one(vendors, { fields: [vendorAreas.vendorId], references: [vendors.id] }),
  area: one(areas, { fields: [vendorAreas.areaId], references: [areas.id] }),
}));
export const vendorTechniciansRelations = relations(vendorTechnicians, ({ one }) => ({
  vendor: one(vendors, { fields: [vendorTechnicians.vendorId], references: [vendors.id] }),
}));
export const inHouseTechniciansRelations = relations(inHouseTechnicians, ({ many }) => ({
  services: many(inHouseTechnicianServices),
}));
export const inHouseTechnicianServicesRelations = relations(inHouseTechnicianServices, ({ one }) => ({
  technician: one(inHouseTechnicians, { fields: [inHouseTechnicianServices.technicianId], references: [inHouseTechnicians.id] }),
  service: one(services, { fields: [inHouseTechnicianServices.serviceId], references: [services.id] }),
}));
export const vendorSubscriptionsRelations = relations(vendorSubscriptions, ({ one }) => ({
  vendor: one(vendors, { fields: [vendorSubscriptions.vendorId], references: [vendors.id] }),
  plan: one(plans, { fields: [vendorSubscriptions.planId], references: [plans.id] }),
}));
export const pointsLedgerRelations = relations(pointsLedger, ({ one }) => ({
  vendor: one(vendors, { fields: [pointsLedger.vendorId], references: [vendors.id] }),
  lead: one(leads, { fields: [pointsLedger.leadId], references: [leads.id] }),
}));
export const customersRelations = relations(customers, ({ many }) => ({ leads: many(leads) }));
export const leadsRelations = relations(leads, ({ one, many }) => ({
  customer: one(customers, { fields: [leads.customerId], references: [customers.id] }),
  service: one(services, { fields: [leads.serviceId], references: [services.id] }),
  area: one(areas, { fields: [leads.areaId], references: [areas.id] }),
  assignedVendor: one(vendors, { fields: [leads.assignedVendorId], references: [vendors.id] }),
  assignedInHouseTech: one(inHouseTechnicians, { fields: [leads.assignedInHouseTechId], references: [inHouseTechnicians.id] }),
  events: many(leadEvents),
}));
export const leadEventsRelations = relations(leadEvents, ({ one }) => ({
  lead: one(leads, { fields: [leadEvents.leadId], references: [leads.id] }),
}));

export const billsRelations = relations(bills, ({ one, many }) => ({
  lead: one(leads, { fields: [bills.leadId], references: [leads.id] }),
  items: many(billItems),
}));
export const billItemsRelations = relations(billItems, ({ one }) => ({
  bill: one(bills, { fields: [billItems.billId], references: [bills.id] }),
}));

/* ---------- AMC plans (customer Step 4) ---------- */

export const amcPlans = pgTable(
  "amc_plans",
  {
    id: id(),
    name: text().notNull(),
    serviceId: uuid()
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
    audience: text().notNull(), // HOME | OFFICE
    pricePaise: integer().notNull(),
    visitsPerYear: integer().notNull(),
    durationMonths: integer().notNull().default(12),
    /** what GizmoCare pays the vendor for each completed AMC visit */
    vendorFeePaise: integer().notNull().default(0),
    description: text().notNull(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    check("amc_plans_price_positive", sql`${t.pricePaise} > 0`),
    check("amc_plans_visits_positive", sql`${t.visitsPerYear} > 0`),
    check("amc_plans_fee_non_negative", sql`${t.vendorFeePaise} >= 0`),
  ],
);

/** A customer's plan. Price, visits and fee are copied from the plan when bought, so later plan edits don't change it. */
export const amcContracts = pgTable(
  "amc_contracts",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    planId: uuid()
      .notNull()
      .references(() => amcPlans.id, { onDelete: "restrict" }),
    planName: text().notNull(),
    serviceId: uuid()
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
    pricePaise: integer().notNull(),
    visitsPerYear: integer().notNull(),
    durationMonths: integer().notNull(),
    vendorFeePaise: integer().notNull(),
    areaId: uuid()
      .notNull()
      .references(() => areas.id, { onDelete: "restrict" }),
    addressLine: text().notNull(),
    deviceNote: text().notNull(),
    status: text().notNull().default("PENDING_PAYMENT"), // PENDING_PAYMENT | ACTIVE | CANCELLED (ended = derived from endDate)
    startDate: date(),
    endDate: date(),
    paidAt: timestamp({ withTimezone: true }),
    paidHow: text(), // ONLINE | OFFLINE
    paymentReference: text(),
    cancelReason: text(),
    createdByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("amc_contracts_customer_idx").on(t.customerId),
    check("amc_contracts_active_has_dates", sql`${t.status} <> 'ACTIVE' OR (${t.startDate} IS NOT NULL AND ${t.endDate} IS NOT NULL)`),
  ],
);

/* ---------- store (customer Step 5) ---------- */

export const storeProducts = pgTable(
  "store_products",
  {
    id: id(),
    name: text().notNull(),
    category: text().notNull(),
    serviceId: uuid().references(() => services.id, { onDelete: "set null" }),
    description: text().notNull(),
    pricePaise: integer().notNull(),
    mrpPaise: integer(),
    partQuality: partQuality(),
    warrantyDays: integer().notNull().default(0),
    stockQty: integer().notNull().default(0),
    imageKey: text(),
    imageType: text(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (t) => [
    check("store_products_price_positive", sql`${t.pricePaise} > 0`),
    check("store_products_stock_non_negative", sql`${t.stockQty} >= 0`),
    check("store_products_mrp", sql`${t.mrpPaise} IS NULL OR ${t.mrpPaise} >= ${t.pricePaise}`),
  ],
);

/** A customer's order. Names, prices and quality are copied into the items, so product edits never change an order. */
export const storeOrders = pgTable(
  "store_orders",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    status: text().notNull().default("PENDING_PAYMENT"),
    itemsTotalPaise: integer().notNull(),
    shippingPaise: integer().notNull(),
    totalPaise: integer().notNull(),
    shipName: text().notNull(),
    shipPhone: text().notNull(),
    addressLine: text().notNull(),
    city: text().notNull(),
    state: text().notNull(),
    pincode: text().notNull(),
    courierName: text(),
    trackingNumber: text(),
    trackingUrl: text(),
    paymentReference: text(),
    cancelReason: text(),
    paidAt: timestamp({ withTimezone: true }),
    packedAt: timestamp({ withTimezone: true }),
    shippedAt: timestamp({ withTimezone: true }),
    deliveredAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("store_orders_customer_idx").on(t.customerId),
    index("store_orders_status_idx").on(t.status, t.createdAt),
    check("store_orders_total", sql`${t.totalPaise} = ${t.itemsTotalPaise} + ${t.shippingPaise}`),
  ],
);

export const storeOrderItems = pgTable(
  "store_order_items",
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => storeOrders.id, { onDelete: "cascade" }),
    productId: uuid()
      .notNull()
      .references(() => storeProducts.id, { onDelete: "restrict" }),
    name: text().notNull(),
    pricePaise: integer().notNull(),
    quantity: integer().notNull(),
    lineTotalPaise: integer().notNull(),
    partQuality: partQuality(),
    warrantyDays: integer().notNull().default(0),
    position: integer().notNull(),
    ...timestamps,
  },
  (t) => [index("store_order_items_order_idx").on(t.orderId), check("store_order_items_qty", sql`${t.quantity} > 0`)],
);
