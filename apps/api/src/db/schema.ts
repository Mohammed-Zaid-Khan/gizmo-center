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
import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  POINTS_REASONS,
  SERVICE_CODES,
  STAFF_ROLES,
  SUBSCRIPTION_STATUSES,
  TIME_SLOTS,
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
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_users_email_uq").on(sql`lower(${t.email})`)],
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
    type: vendorType().notNull(),
    status: vendorStatus().notNull().default("PENDING"),
    ...timestamps,
  },
  (t) => [uniqueIndex("vendors_phone_uq").on(t.phone), index("vendors_status_idx").on(t.status)],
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
    assignedAt: timestamp({ withTimezone: true }),
    assignedByStaffId: uuid().references(() => staffUsers.id, { onDelete: "set null" }),
    source: leadSource().notNull().default("WEB"),
    ...timestamps,
  },
  (t) => [
    index("leads_status_deadline_idx").on(t.status, t.assignDeadlineAt),
    index("leads_vendor_idx").on(t.assignedVendorId),
    index("leads_customer_idx").on(t.customerId),
    // a lead goes to a vendor OR in-house, never both
    check("leads_single_assignee", sql`NOT (${t.assignedVendorId} IS NOT NULL AND ${t.assignedInHouseTechId} IS NOT NULL)`),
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
    ...timestamps,
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.createdAt)],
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
