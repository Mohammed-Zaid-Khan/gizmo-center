import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Constants shared by the API and every app                           */
/* ------------------------------------------------------------------ */

export const STAFF_ROLES = ["ADMIN", "OPS_MANAGER", "OPS_AGENT"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const SERVICE_CODES = ["MOBILE", "COMPUTER", "AC", "REFRIGERATOR"] as const;
export type ServiceCode = (typeof SERVICE_CODES)[number];

export const VENDOR_TYPES = ["SOLO", "SHOP"] as const;
export type VendorType = (typeof VENDOR_TYPES)[number];

export const VENDOR_STATUSES = ["PENDING", "APPROVED", "SUSPENDED", "REJECTED"] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ["ACTIVE", "EXPIRED", "CANCELLED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const POINTS_REASONS = ["PLAN_PURCHASE", "RECHARGE", "LEAD_TRANSFER", "EXPIRY", "ADJUSTMENT"] as const;
export type PointsReason = (typeof POINTS_REASONS)[number];

export const LEAD_STATUSES = ["NEW", "TRANSFERRED", "IN_HOUSE", "CANCELLED", "EXPIRED"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_SOURCES = ["WEB", "APP", "PHONE"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const TIME_SLOTS = ["09-12", "12-15", "15-18", "18-21"] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

export const TIME_SLOT_LABELS: Record<TimeSlot, string> = {
  "09-12": "9 – 12 am",
  "12-15": "12 – 3 pm",
  "15-18": "3 – 6 pm",
  "18-21": "6 – 9 pm",
};

/* ------------------------------------------------------------------ */
/* Request schemas                                                     */
/* ------------------------------------------------------------------ */

export const staffLoginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1, "Password is required").max(200),
});
export type StaffLoginInput = z.infer<typeof staffLoginSchema>;

/* ------------------------------------------------------------------ */
/* Response shapes                                                     */
/* ------------------------------------------------------------------ */

export type StaffMe = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
};

/** One row in the Center sidebar vendor list. Never contains customer data. */
export type VendorListItem = {
  id: string;
  businessName: string;
  type: VendorType;
  status: VendorStatus;
  services: ServiceCode[];
  pointsBalance: number;
};

export type ApiError = { error: { code: string; message: string; details?: unknown } };

/** Money is always stored as integer paise. */
export function formatRupees(paise: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
}

/* ================================================================== */
/* Step 2: records (services, areas, vendors, technicians, plans, …)  */
/* ================================================================== */

const name = (label: string, max = 80) =>
  z.string().trim().min(2, `${label} needs at least 2 characters`).max(max, `${label} is too long`);

/** Indian mobile number. Accepts "98765 43210", "+91-98765-43210", etc. Saved as "+91XXXXXXXXXX". */
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, ""))
  .refine((v) => /^\d{10}$/.test(v), "Enter a 10-digit mobile number")
  .transform((v) => `+91${v}`);

const optionalEmail = z
  .union([z.literal(""), z.email("Enter a valid email")])
  .optional()
  .transform((v) => (v ? v.toLowerCase() : null));

const uuidList = (label: string) => z.array(z.uuid()).min(1, `Pick at least one ${label}`).max(50);
const paise = (max: number) => z.number().int("Use whole rupees").min(0, "Can't be negative").max(max, "That amount is too high");

export const LEDGER_REASON_LABELS: Record<PointsReason, string> = {
  PLAN_PURCHASE: "Plan purchase",
  RECHARGE: "Recharge",
  LEAD_TRANSFER: "Lead transfer",
  EXPIRY: "Points expired",
  ADJUSTMENT: "Adjustment",
};

export const ROLE_LABELS: Record<StaffRole, string> = { ADMIN: "Admin", OPS_MANAGER: "Ops manager", OPS_AGENT: "Ops agent" };
export const SERVICE_LABELS: Record<ServiceCode, string> = {
  MOBILE: "Mobile phones",
  COMPUTER: "Laptops & computers",
  AC: "Air conditioners",
  REFRIGERATOR: "Refrigerators",
};

/** Roles that can edit records (services, vendors, plans, points, areas, technicians). */
export const EDITOR_ROLES: StaffRole[] = ["ADMIN", "OPS_MANAGER"];

// ---------- services ----------
export const serviceUpdateSchema = z
  .object({
    name: name("Name"),
    leadPointCost: z.number().int().min(1, "At least 1 point").max(1000),
    visitChargePaise: paise(10_000_00),
    isActive: z.boolean(),
  })
  .partial();
export type ServiceUpdateInput = z.infer<typeof serviceUpdateSchema>;

// ---------- areas ----------
export const areaCreateSchema = z.object({
  name: name("Area name"),
  pincode: z.string().trim().regex(/^\d{6}$/, "Pincode must be 6 digits"),
  city: name("City").default("Bengaluru"),
});
export const areaUpdateSchema = areaCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type AreaCreateInput = z.infer<typeof areaCreateSchema>;
export type AreaUpdateInput = z.infer<typeof areaUpdateSchema>;

// ---------- vendors ----------
export const vendorCreateSchema = z.object({
  businessName: name("Business name", 120),
  ownerName: name("Owner name"),
  phone: phoneSchema,
  email: optionalEmail,
  type: z.enum(VENDOR_TYPES),
  serviceIds: uuidList("service"),
  areaIds: uuidList("area"),
});
export const vendorUpdateSchema = vendorCreateSchema.partial();
export type VendorCreateInput = z.infer<typeof vendorCreateSchema>;
export type VendorUpdateInput = z.infer<typeof vendorUpdateSchema>;

export const vendorStatusSchema = z
  .object({ status: z.enum(VENDOR_STATUSES), note: z.string().trim().max(500).optional() })
  .refine((v) => !["SUSPENDED", "REJECTED"].includes(v.status) || (v.note?.length ?? 0) >= 3, {
    message: "Write a short reason",
    path: ["note"],
  });
export type VendorStatusInput = z.infer<typeof vendorStatusSchema>;

export const technicianCreateSchema = z.object({ name: name("Name"), phone: phoneSchema });
export const technicianUpdateSchema = technicianCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type TechnicianCreateInput = z.infer<typeof technicianCreateSchema>;
export type TechnicianUpdateInput = z.infer<typeof technicianUpdateSchema>;

// ---------- in-house technicians ----------
export const inHouseTechCreateSchema = z.object({ name: name("Name"), phone: phoneSchema, serviceIds: uuidList("service") });
export const inHouseTechUpdateSchema = inHouseTechCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type InHouseTechCreateInput = z.infer<typeof inHouseTechCreateSchema>;
export type InHouseTechUpdateInput = z.infer<typeof inHouseTechUpdateSchema>;

// ---------- plans ----------
export const planCreateSchema = z.object({
  name: name("Plan name", 60),
  pricePaise: paise(10_00_000_00),
  points: z.number().int().min(1, "At least 1 point").max(100_000),
  validityDays: z.number().int().min(1, "At least 1 day").max(366, "At most 366 days"),
});
export const planUpdateSchema = planCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type PlanCreateInput = z.infer<typeof planCreateSchema>;
export type PlanUpdateInput = z.infer<typeof planUpdateSchema>;

// ---------- points ----------
export const assignPlanSchema = z.object({ planId: z.uuid("Pick a plan"), note: z.string().trim().max(300).optional() });
export type AssignPlanInput = z.infer<typeof assignPlanSchema>;

export const pointsChangeSchema = z
  .object({
    kind: z.enum(["RECHARGE", "ADJUSTMENT"]),
    change: z.number().int("Whole points only").min(-100_000).max(100_000).refine((n) => n !== 0, "Can't be 0"),
    note: z.string().trim().min(3, "Write a short reason").max(300),
  })
  .refine((v) => v.kind !== "RECHARGE" || v.change > 0, { message: "A recharge must add points", path: ["change"] });
export type PointsChangeInput = z.infer<typeof pointsChangeSchema>;

// ---------- team ----------
export const staffCreateSchema = z.object({
  name: name("Name"),
  email: z.email("Enter a valid email").trim().toLowerCase(),
  phone: phoneSchema.optional(),
  role: z.enum(STAFF_ROLES),
  password: z.string().min(10, "Password needs at least 10 characters").max(200),
});
export const staffUpdateSchema = z
  .object({ name: name("Name"), phone: phoneSchema.nullable(), role: z.enum(STAFF_ROLES), isActive: z.boolean() })
  .partial();
export const staffPasswordSchema = z.object({ password: z.string().min(10, "Password needs at least 10 characters").max(200) });
export type StaffCreateInput = z.infer<typeof staffCreateSchema>;
export type StaffUpdateInput = z.infer<typeof staffUpdateSchema>;

// ---------- settings ----------
export const settingsSchema = z.object({
  leadTimerMinutes: z.number().int().min(5, "At least 5 minutes").max(240, "At most 240 minutes"),
  lowPointsThreshold: z.number().int().min(0).max(10_000),
});
export const settingsUpdateSchema = settingsSchema.partial();
export type AppSettings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: AppSettings = { leadTimerMinutes: 15, lowPointsThreshold: 20 };

/* ---------- response shapes ---------- */

export type ServiceRow = {
  id: string;
  code: ServiceCode;
  name: string;
  leadPointCost: number;
  visitChargePaise: number;
  isActive: boolean;
};
export type AreaRow = { id: string; name: string; pincode: string; city: string; isActive: boolean };
export type PlanRow = { id: string; name: string; pricePaise: number; points: number; validityDays: number; isActive: boolean };
export type TechnicianRow = { id: string; name: string; phone: string; isActive: boolean };
export type InHouseTechRow = TechnicianRow & { serviceIds: string[] };
export type LedgerRow = {
  id: string;
  change: number;
  reason: PointsReason;
  balanceAfter: number;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
};
export type SubscriptionRow = {
  id: string;
  planName: string;
  startsAt: string;
  endsAt: string;
  pointsGranted: number;
  status: SubscriptionStatus;
};
export type VendorDetail = {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  email: string | null;
  type: VendorType;
  status: VendorStatus;
  createdAt: string;
  serviceIds: string[];
  areaIds: string[];
  technicians: TechnicianRow[];
  pointsBalance: number;
  activeSubscription: SubscriptionRow | null;
  subscriptions: SubscriptionRow[];
  ledger: LedgerRow[];
};
export type StaffRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: StaffRole;
  isActive: boolean;
  lastLoginAt: string | null;
};

/* ================================================================== */
/* Step 3: leads                                                       */
/* ================================================================== */

/** Start and end hour (India time) of each booking slot. */
export const TIME_SLOT_HOURS: Record<TimeSlot, { start: number; end: number }> = {
  "09-12": { start: 9, end: 12 },
  "12-15": { start: 12, end: 15 },
  "15-18": { start: 15, end: 18 },
  "18-21": { start: 18, end: 21 },
};

/** How far ahead a customer can book. */
export const MAX_BOOKING_DAYS_AHEAD = 30;

/** Today's date and the current hour in India time, e.g. { date: "2026-12-18", hour: 16 }. */
export function indiaNow(now = new Date()): { date: string; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: "Waiting to assign",
  TRANSFERRED: "Transferred",
  IN_HOUSE: "In-house",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};
export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = { WEB: "Website", APP: "App", PHONE: "Phone call" };

/** Names of lead history events, so the API and the screens agree. */
export const LEAD_EVENT_TYPES = ["CREATED", "UPDATED", "NOTE", "CANCELLED", "TIMER_ENDED", "EXPIRED", "TRANSFERRED", "IN_HOUSE"] as const;
export type LeadEventType = (typeof LEAD_EVENT_TYPES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const leadCreateSchema = z.object({
  customer: z.object({
    name: name("Customer name"),
    phone: phoneSchema,
    email: optionalEmail,
  }),
  serviceId: z.uuid("Pick a service"),
  areaId: z.uuid("Pick an area"),
  problemText: z.string().trim().min(5, "Describe the problem in a few words").max(1000),
  addressLine: z.string().trim().min(5, "Enter the full address").max(500),
  requestedDate: isoDate,
  timeSlot: z.enum(TIME_SLOTS, "Pick a time slot"),
  source: z.enum(LEAD_SOURCES).default("PHONE"),
});
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;

/** Fix a lead's details while it is still waiting (customer contact is edited on the customer). */
export const leadUpdateSchema = leadCreateSchema
  .pick({ serviceId: true, areaId: true, problemText: true, addressLine: true, requestedDate: true, timeSlot: true })
  .partial();
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>;

export const leadCancelSchema = z.object({ reason: z.string().trim().min(3, "Write a short reason").max(500) });
export const leadNoteSchema = z.object({ note: z.string().trim().min(1, "Write a note").max(1000) });

export const LEAD_VIEWS = ["waiting", "assigned", "closed", "all"] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];

export const leadListQuerySchema = z.object({
  view: z.enum(LEAD_VIEWS).default("waiting"),
  serviceId: z.uuid().optional(),
  areaId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
export const LEADS_PAGE_SIZE = 50;

export type LeadListItem = {
  id: string;
  status: LeadStatus;
  source: LeadSource;
  customerName: string;
  customerPhone: string;
  serviceCode: ServiceCode;
  serviceName: string;
  areaName: string;
  areaPincode: string;
  problemText: string;
  requestedDate: string;
  timeSlot: TimeSlot;
  assignDeadlineAt: string;
  createdAt: string;
  assignedTo: string | null;
};

export type LeadEventRow = {
  id: string;
  type: LeadEventType;
  payload: Record<string, unknown>;
  actorType: "STAFF" | "SYSTEM" | "VENDOR" | "CUSTOMER";
  actorName: string | null;
  createdAt: string;
};

export type LeadDetail = LeadListItem & {
  customerId: string;
  customerEmail: string | null;
  customerLeadCount: number;
  serviceId: string;
  areaId: string;
  addressLine: string;
  assignedAt: string | null;
  events: LeadEventRow[];
};

export type CustomerLookup = { id: string; name: string; phone: string; email: string | null; leadCount: number } | null;
/** Demo logins for local development only. Seeded when SEED_DEMO_USERS=true; never shown in production. */
export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_ACCOUNTS = [
  { label: "Admin", hint: "Everything", name: "Sample · Demo Admin", email: "demo.admin@gizmocare.local", role: "ADMIN" },
  { label: "Manager", hint: "Add and edit", name: "Sample · Demo Manager", email: "demo.manager@gizmocare.local", role: "OPS_MANAGER" },
  { label: "Agent", hint: "View only", name: "Sample · Demo Agent", email: "demo.agent@gizmocare.local", role: "OPS_AGENT" },
] as const;
