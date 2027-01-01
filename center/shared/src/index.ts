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
  /** signed up in the vendor app, with documents still waiting for review */
  docsToReview: number;
  source: "CENTER" | "APP";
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
  EXPIRY: "Credits expired",
  ADJUSTMENT: "Adjustment",
};

export const ROLE_LABELS: Record<StaffRole, string> = { ADMIN: "Admin", OPS_MANAGER: "Ops manager", OPS_AGENT: "Ops agent" };
export const SERVICE_LABELS: Record<ServiceCode, string> = {
  MOBILE: "Mobile phones",
  COMPUTER: "Laptops & computers",
  AC: "Air conditioners",
  REFRIGERATOR: "Refrigerators",
};

/** Roles that can edit records (services, vendors, plans, credits, areas, technicians). */
export const EDITOR_ROLES: StaffRole[] = ["ADMIN", "OPS_MANAGER"];

// ---------- services ----------
export const serviceUpdateSchema = z
  .object({
    name: name("Name"),
    leadPointCost: z.number().int().min(1, "At least 1 credit").max(1000),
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
/** Indian GST number (GSTIN), 15 characters. Optional: many small vendors aren't registered. */
export const gstinSchema = z
  .union([z.literal(""), z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter a valid 15-character GST number")])
  .optional()
  .transform((v) => v || null);

/** An area that isn't in the list yet. It is added to the area list when saved. */
export const otherAreaSchema = z.object({
  name: name("Area name", 60),
  pincode: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit pincode"),
});
export type OtherAreaInput = z.infer<typeof otherAreaSchema>;

const vendorBase = z.object({
  businessName: name("Business name", 120),
  ownerName: name("Owner name"),
  phone: phoneSchema,
  email: optionalEmail,
  gstin: gstinSchema,
  type: z.enum(VENDOR_TYPES),
  serviceIds: uuidList("service"),
});
/** Listed areas the vendor covers. Together with `otherAreas` there must be at least one. */
const vendorAreaIds = z.array(z.uuid()).max(50);
const vendorOtherAreas = z.array(otherAreaSchema).max(10);
export const vendorCreateSchema = vendorBase.extend({ areaIds: vendorAreaIds.default([]), otherAreas: vendorOtherAreas.default([]) }).refine((v) => v.areaIds.length + v.otherAreas.length > 0, {
  message: "Pick at least one area",
  path: ["areaIds"],
});
// no defaults here: a change that leaves the areas out must not touch them
export const vendorUpdateSchema = vendorBase.partial().extend({ areaIds: vendorAreaIds.optional(), otherAreas: vendorOtherAreas.optional() });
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
  points: z.number().int().min(1, "At least 1 credit").max(100_000),
  validityDays: z.number().int().min(1, "At least 1 day").max(366, "At most 366 days"),
});
export const planUpdateSchema = planCreateSchema.partial().extend({ isActive: z.boolean().optional() });
export type PlanCreateInput = z.infer<typeof planCreateSchema>;
export type PlanUpdateInput = z.infer<typeof planUpdateSchema>;

// ---------- credits ----------
export const assignPlanSchema = z.object({
  planId: z.uuid("Pick a plan"),
  note: z.string().trim().max(300).optional(),
  /** the vendor already has a plan: end it now and start this one (their credits left carry over) */
  switchNow: z.boolean().optional(),
});
export type AssignPlanInput = z.infer<typeof assignPlanSchema>;

export const pointsChangeSchema = z
  .object({
    kind: z.enum(["RECHARGE", "ADJUSTMENT"]),
    change: z.number().int("Whole credits only").min(-100_000).max(100_000).refine((n) => n !== 0, "Can't be 0"),
    note: z.string().trim().min(3, "Write a short reason").max(300),
  })
  .refine((v) => v.kind !== "RECHARGE" || v.change > 0, { message: "A recharge must add credits", path: ["change"] });
export type PointsChangeInput = z.infer<typeof pointsChangeSchema>;

// ---------- create account, forgotten password ----------
/** What every new password must have. The forms tick these off while the person types. */
export const PASSWORD_RULES = [
  { label: "At least 10 characters", ok: (v: string) => v.length >= 10 },
  { label: "A capital letter (A–Z)", ok: (v: string) => /[A-Z]/.test(v) },
  { label: "A small letter (a–z)", ok: (v: string) => /[a-z]/.test(v) },
  { label: "A number (0–9)", ok: (v: string) => /[0-9]/.test(v) },
  { label: "A symbol, like @ # ! ?", ok: (v: string) => /[^A-Za-z0-9\s]/.test(v) },
];
const newPassword = z
  .string()
  .max(200)
  .superRefine((v, ctx) => {
    const missing = PASSWORD_RULES.find((r) => !r.ok(v));
    if (missing) ctx.addIssue({ code: "custom", message: `Password needs: ${missing.label.toLowerCase()}` });
  });
/** Format only: it can't tell whether the mailbox exists. */
export const isEmail = (v: string) => z.email().safeParse(v.trim()).success;
/** Anyone can ask for an account; it can't log in until an admin approves it. */
export const signupSchema = z.object({
  name: name("Name"),
  email: z.email("Enter a valid email").trim().toLowerCase(),
  password: newPassword,
});
export const forgotPasswordSchema = z.object({ email: z.email("Enter a valid email").trim().toLowerCase() });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password: newPassword });
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
// Center is for admins only: every account is ADMIN, so the role is optional and defaults to it
export const staffApproveSchema = z.object({ role: z.enum(STAFF_ROLES).default("ADMIN") });
export type SignupInput = z.infer<typeof signupSchema>;

// ---------- team ----------
export const staffCreateSchema = z.object({
  name: name("Name"),
  email: z.email("Enter a valid email").trim().toLowerCase(),
  phone: phoneSchema.optional(),
  role: z.enum(STAFF_ROLES).default("ADMIN"),
  password: newPassword,
});
export const staffUpdateSchema = z
  .object({ name: name("Name"), phone: phoneSchema.nullable(), role: z.enum(STAFF_ROLES), isActive: z.boolean() })
  .partial();
export const staffPasswordSchema = z.object({ password: newPassword });
export type StaffCreateInput = z.infer<typeof staffCreateSchema>;
export type StaffUpdateInput = z.infer<typeof staffUpdateSchema>;

// ---------- settings ----------
export const settingsSchema = z.object({
  leadTimerMinutes: z.number().int().min(5, "At least 5 minutes").max(240, "At most 240 minutes"),
  lowPointsThreshold: z.number().int().min(0).max(10_000),
  /** GizmoCare's cut when a customer pays a vendor's bill in the app (rule 16). */
  commissionPercent: z.number().min(0, "Can't be negative").max(30, "At most 30%"),
  /** The number vendors call from the apps ("Call GizmoCare"). Empty = no call button. */
  supportPhone: z.union([z.literal(""), phoneSchema]),
  /** Store delivery charge per order, and the order total above which delivery is free (0 = never free). */
  storeShippingPaise: z.number().int().min(0).max(100_000),
  storeFreeShippingAbovePaise: z.number().int().min(0).max(10_000_000),
  /** Shown on the website's legal and contact pages (Razorpay needs these before live payments). */
  companyLegalName: z.string().trim().max(120),
  companyAddress: z.string().trim().max(300),
  supportEmail: z.union([z.literal(""), z.email("Enter a valid email").max(200)]),
});
export const settingsUpdateSchema = settingsSchema.partial();
export type AppSettings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: AppSettings = { leadTimerMinutes: 15, lowPointsThreshold: 20, commissionPercent: 10, supportPhone: "", storeShippingPaise: 4900, storeFreeShippingAbovePaise: 49900, companyLegalName: "", companyAddress: "", supportEmail: "" };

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
  leadId: string | null;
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
  gstin: string | null;
  type: VendorType;
  status: VendorStatus;
  source: VendorSource;
  documents: VendorDocument[];
  createdAt: string;
  serviceIds: string[];
  areaIds: string[];
  technicians: TechnicianRow[];
  pointsBalance: number;
  activeSubscription: SubscriptionRow | null;
  subscriptions: SubscriptionRow[];
  ledger: LedgerRow[];
  /** the partner asked for this plan in their app and is waiting for the team */
  planRequest: PlanRequest | null;
};
export type PlanRequest = { id: string; planId: string; planName: string; createdAt: string };
export type StaffRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: StaffRole;
  isActive: boolean;
  /** Asked for an account and is waiting for an admin. */
  pendingApproval: boolean;
  /** False until a sign-up opens the emailed link; it can't be approved before that. */
  emailVerified: boolean;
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
export const LEAD_EVENT_TYPES = [
  "CREATED",
  "UPDATED",
  "NOTE",
  "CANCELLED",
  "TIMER_ENDED",
  "EXPIRED",
  "TRANSFERRED",
  "IN_HOUSE",
  "REASSIGNED",
  "JOB_UPDATED",
  "BILL_SAVED",
  "PAID",
  "FLAGGED",
  "TECH_ASSIGNED",
  "FLAG_REVIEWED",
  "COMPLAINED",
  "COMPLAINT_REVIEWED",
  /** the vendor tapped Call in their app: the job is now in progress */
  "CUSTOMER_CALLED",
  /** the vendor marked the job completed in their app (with what they charged, if they said) */
  "JOB_COMPLETED",
] as const;
export type LeadEventType = (typeof LEAD_EVENT_TYPES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const leadFields = z.object({
  customer: z.object({
    name: name("Customer name"),
    phone: phoneSchema,
    email: optionalEmail,
  }),
  serviceId: z.uuid("Pick a service"),
  /** Pick one of the known areas, or give `otherArea` for one that isn't listed yet. */
  areaId: z.uuid("Pick an area").optional(),
  otherArea: z
    .object({
      name: name("Area name", 60),
      pincode: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit pincode"),
    })
    .optional(),
  /** Optional: phone bookings usually don't note the problem. */
  problemText: z.string().trim().max(1000).optional(),
  addressLine: z.string().trim().min(5, "Enter the full address").max(500),
  requestedDate: isoDate,
  timeSlot: z.enum(TIME_SLOTS, "Pick a time slot"),
  source: z.enum(LEAD_SOURCES).default("PHONE"),
});
export const leadCreateSchema = leadFields.refine((v) => v.areaId || v.otherArea, { message: "Pick an area", path: ["areaId"] });
export type LeadCreateInput = z.infer<typeof leadCreateSchema>;

/** Fix a lead's details while it is still waiting (customer contact is edited on the customer). */
export const leadUpdateSchema = leadFields
  .pick({ serviceId: true, areaId: true, problemText: true, addressLine: true, requestedDate: true, timeSlot: true })
  .partial();
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>;

export const leadCancelSchema = z.object({ reason: z.string().trim().min(3, "Write a short reason").max(500) });
export const leadNoteSchema = z.object({ note: z.string().trim().min(1, "Write a note").max(1000) });

/** Inbox tabs. Center's job is handing leads out: vendor leads aren't tracked past the handover; in-house jobs are GizmoCare's own work. */
export const LEAD_VIEWS = ["waiting", "vendor", "in_house", "closed", "all"] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];

export const leadListQuerySchema = z.object({
  view: z.enum(LEAD_VIEWS).default("waiting"),
  serviceId: z.uuid().optional(),
  areaId: z.uuid().optional(),
  /** Only the leads handed to this vendor. */
  vendorId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;
export const LEADS_PAGE_SIZE = 50;

export type LeadListItem = {
  id: string;
  /** set for AMC service visits */
  amcPlanName: string | null;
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
  jobStatus: JobStatus | null;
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
  assignedByName: string | null;
  assignedVendor: { id: string; businessName: string; phone: string } | null;
  assignedTechnician: { id: string; name: string; phone: string } | null;
  /** the shop's own technician on this job (set in the vendor app) */
  vendorTechnician: { name: string; phone: string } | null;
  /** push / SMS alerts sent to vendors about this lead (newest first) */
  vendorAlerts: LeadAlertRow[];
  /** online payments started by the customer (customer Step 3); NEEDS_REVIEW = money received but not applied */
  onlinePayments: OnlinePaymentRow[];
  /** Credits taken from the vendor at transfer (null if not transferred). */
  pointsCharged: number | null;
  bill: BillRow | null;
  /** Every flag on this customer (any lead), newest first. */
  customerFlags: FlagRow[];
  /** The customer's complaint about the vendor on this job, if any (one per job). */
  complaint: ComplaintRow | null;
  events: LeadEventRow[];
};

export type CustomerLookup = { id: string; name: string; phone: string; email: string | null; leadCount: number; upheldFlags: number } | null;

/* ================================================================== */
/* Step 4: assigning leads                                             */
/* ================================================================== */

export const leadTransferSchema = z
  .object({
    vendorId: z.uuid("Pick a vendor"),
    note: z.string().trim().max(500).optional(),
    /** The vendor doesn't normally cover this area; ops confirms they'll go anyway. */
    outsideArea: z.boolean().default(false),
  })
  .refine((v) => !v.outsideArea || (v.note?.length ?? 0) >= 3, {
    message: "Say why this vendor can go outside their usual area",
    path: ["note"],
  });
export type LeadTransferInput = z.infer<typeof leadTransferSchema>;

export const leadInHouseSchema = z.object({
  technicianId: z.uuid("Pick a technician"),
  note: z.string().trim().max(500).optional(),
});
export type LeadInHouseInput = z.infer<typeof leadInHouseSchema>;

/** Why a vendor can't be picked right now. */
export const VENDOR_BLOCKERS = ["NO_ACTIVE_PLAN", "NOT_ENOUGH_POINTS"] as const;
export type VendorBlocker = (typeof VENDOR_BLOCKERS)[number];

export type VendorSuggestion = {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  type: VendorType;
  pointsBalance: number;
  hasActivePlan: boolean;
  coversArea: boolean;
  activeTechnicians: number;
  leadsLast7Days: number;
  lastLeadAt: string | null;
  /** This vendor was given this lead before (then it was reassigned). Transferring again charges again. */
  hadThisLead: boolean;
  /** Can be transferred to now (may still need the outside-area note). */
  eligible: boolean;
  blockers: VendorBlocker[];
  /** One plain sentence explaining the position in the list. */
  reason: string;
};

export type TechnicianSuggestion = {
  id: string;
  name: string;
  phone: string;
  jobsThatDay: number;
};

export type LeadSuggestions = {
  costPoints: number;
  vendors: VendorSuggestion[];
  technicians: TechnicianSuggestion[];
};

/**
 * What a VENDOR may see of a lead. Phone and address only once it is transferred to them (rule 12).
 * Every vendor-facing response must be built with toVendorLeadView in the API.
 */
export type VendorLeadView = {
  id: string;
  serviceName: string;
  problemText: string;
  areaName: string;
  areaPincode: string;
  requestedDate: string;
  timeSlot: TimeSlot;
  /** Name, phone and address are null until the lead is transferred to this vendor. */
  customerName: string | null;
  customerPhone: string | null;
  addressLine: string | null;
  contactUnlocked: boolean;
};
/** Demo logins for local development only. Seeded when SEED_DEMO_USERS=true; never shown in production. */
export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_ACCOUNTS = [
  { label: "Admin", hint: "Everything", name: "Aarav Sharma", email: "demo.admin@gizmocare.local", role: "ADMIN" },
] as const;

/* ================================================================== */
/* Step 5: job tracking, bills, payment, reassign                      */
/* ================================================================== */

/**
 * Where an assigned job is:
 * SCHEDULED → (visit) REPAIRED | IN_WORKSHOP | NOT_REPAIRED;  IN_WORKSHOP → REPAIRED | NOT_REPAIRED;
 * REPAIRED / NOT_REPAIRED → bill → payment → COMPLETED.
 */
export const JOB_STATUSES = ["SCHEDULED", "IN_WORKSHOP", "REPAIRED", "NOT_REPAIRED", "COMPLETED"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  SCHEDULED: "Visit pending",
  IN_WORKSHOP: "In workshop",
  REPAIRED: "Repaired, bill pending",
  NOT_REPAIRED: "Not repaired, bill pending",
  COMPLETED: "Completed",
};

export const JOB_ACTIONS = ["FIXED_ON_SPOT", "TAKEN_TO_WORKSHOP", "DELIVERED", "NOT_REPAIRED"] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];
/** Which actions are allowed from which status, and where they lead. */
export const JOB_MOVES: Partial<Record<JobStatus, Partial<Record<JobAction, JobStatus>>>> = {
  SCHEDULED: { FIXED_ON_SPOT: "REPAIRED", TAKEN_TO_WORKSHOP: "IN_WORKSHOP", NOT_REPAIRED: "NOT_REPAIRED" },
  IN_WORKSHOP: { DELIVERED: "REPAIRED", NOT_REPAIRED: "NOT_REPAIRED" },
};
export const JOB_ACTION_LABELS: Record<JobAction, string> = {
  FIXED_ON_SPOT: "Fixed on the spot",
  TAKEN_TO_WORKSHOP: "Taken to workshop",
  DELIVERED: "Repaired and delivered back",
  NOT_REPAIRED: "Couldn't be repaired",
};

export const jobActionSchema = z
  .object({ action: z.enum(JOB_ACTIONS), note: z.string().trim().max(500).optional() })
  .refine((v) => v.action !== "NOT_REPAIRED" || (v.note?.length ?? 0) >= 3, { message: "Say why it couldn't be repaired", path: ["note"] });
export type JobActionInput = z.infer<typeof jobActionSchema>;

export const PART_QUALITIES = ["ORIGINAL", "COMPATIBLE", "REFURBISHED"] as const;
export type PartQuality = (typeof PART_QUALITIES)[number];
export const PART_QUALITY_LABELS: Record<PartQuality, string> = { ORIGINAL: "Original", COMPATIBLE: "Compatible", REFURBISHED: "Refurbished" };

export const BILL_ITEM_KINDS = ["PART", "LABOUR"] as const;
export type BillItemKind = (typeof BILL_ITEM_KINDS)[number];

export const PAYMENT_METHODS = ["IN_APP", "DIRECT_TO_VENDOR", "DIRECT_TO_GIZMOCARE", "AMC_COVERED"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  IN_APP: "Paid in the app",
  DIRECT_TO_VENDOR: "Paid directly to the vendor",
  DIRECT_TO_GIZMOCARE: "Paid directly to GizmoCare",
  AMC_COVERED: "Covered by the AMC plan",
};

export const billItemSchema = z
  .object({
    kind: z.enum(BILL_ITEM_KINDS),
    description: z.string().trim().min(2, "Describe the item").max(200),
    quantity: z.number().int().min(1, "At least 1").max(100),
    unitPricePaise: z.number().int().min(0, "Can't be negative").max(10_00_000_00),
    partQuality: z.enum(PART_QUALITIES).nullable().optional(),
  })
  .refine((i) => i.kind !== "PART" || Boolean(i.partQuality), { message: "Pick the part quality", path: ["partQuality"] });
export type BillItemInput = z.infer<typeof billItemSchema>;

export const billSchema = z.object({
  items: z.array(billItemSchema).max(50),
  /** The vendor's own visit charge for this job (GizmoCare doesn't set it). Ignored on AMC visits, which the plan covers. */
  visitChargePaise: paise(10_000_00).optional(),
  /** Vendor's warranty in days. 0 = no warranty, but it must be stated (rule 15). */
  warrantyDays: z.number().int().min(0).max(730).nullable().optional(),
  warrantyNote: z.string().trim().max(300).optional(),
});
export type BillInput = z.infer<typeof billSchema>;

export const paymentSchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().max(120).optional(),
});
export type PaymentInput = z.infer<typeof paymentSchema>;

export const reassignSchema = z.object({
  reason: z.string().trim().min(3, "Say why the lead is being reassigned").max(500),
  /** Needed when the booked slot has already passed. */
  requestedDate: isoDate.optional(),
  timeSlot: z.enum(TIME_SLOTS).optional(),
});
export type ReassignInput = z.infer<typeof reassignSchema>;

/**
 * Bill total (rule 14). Repaired: the visit charge is adjusted into the bill, so the customer pays the
 * parts + labour, but never less than the visit charge. Not repaired: the customer pays the visit charge only.
 */
export function billTotals(input: { repaired: boolean; visitChargePaise: number; items: { quantity: number; unitPricePaise: number }[] }) {
  const itemsTotalPaise = input.items.reduce((t, i) => t + i.quantity * i.unitPricePaise, 0);
  const totalPaise = input.repaired ? Math.max(itemsTotalPaise, input.visitChargePaise) : input.visitChargePaise;
  return {
    itemsTotalPaise,
    totalPaise,
    /** How much of the visit charge is covered by the repair (shown as "adjusted"). */
    visitChargeAdjustedPaise: input.repaired ? Math.min(itemsTotalPaise, input.visitChargePaise) : 0,
  };
}

export type BillItemRow = {
  id: string;
  kind: BillItemKind;
  description: string;
  quantity: number;
  unitPricePaise: number;
  partQuality: PartQuality | null;
  lineTotalPaise: number;
};

export type BillRow = {
  id: string;
  /** GizmoCare's bill number, given when payment is recorded, e.g. GC/2026-27/000042. */
  invoiceNumber: string | null;
  repaired: boolean;
  visitChargePaise: number;
  itemsTotalPaise: number;
  totalPaise: number;
  warrantyDays: number | null;
  warrantyNote: string | null;
  items: BillItemRow[];
  paymentMethod: PaymentMethod | null;
  paymentReference: string | null;
  paidAt: string | null;
  commissionPercent: number | null;
  commissionPaise: number | null;
  updatedAt: string;
};

/* ================================================================== */
/* Step 6: live updates, flags, payouts, reports, activity             */
/* ================================================================== */

/** Something changed; screens refresh themselves. Sent over /live (server-sent events). */
export type LiveEvent =
  | { kind: "lead"; leadId: string; type: LeadEventType }
  | { kind: "flag"; flagId: string }
  | { kind: "complaint"; complaintId: string }
  | { kind: "vendor"; vendorId: string }
  | { kind: "staff"; staffId: string };

/** One entry under the bell. `detail` is a second line (what the customer needs, and when). */
export const NOTIFICATION_KINDS = ["bookings", "overdue", "flags", "complaints"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = { bookings: "New bookings", overdue: "Overdue leads", flags: "Flagged customers", complaints: "Complaints" };
export type NotificationRow = { id: string; tone: "info" | "alert"; title: string; body: string; detail?: string; href: string; at: string };

/** One hit in the header search. */
export type SearchResult = { kind: "lead" | "vendor" | "technician"; id: string; title: string; subtitle: string; href: string };

/** The period the dashboard charts cover. "year" is the last 12 months, shown month by month. */
export const DASHBOARD_RANGES = ["week", "month", "year"] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** Everything the dashboard charts need. Dates are India time; "daily" is one row per day, or per month when granularity is "month". */
export type DashboardAnalytics = {
  range: DashboardRange;
  granularity: "day" | "month";
  totals: {
    leadsThisMonth: number;
    leadsLastMonth: number;
    vendorsApproved: number;
    vendorsPending: number;
    vendorsLowPoints: number;
    technicians: number;
    activePlans: number;
    openFlags: number;
    jobsInProgress: number;
    jobsCompleted: number;
  };
  daily: { date: string; created: number; assigned: number }[];
  byStatus: { status: LeadStatus; count: number }[];
  byService: { name: string; count: number }[];
  topAreas: { name: string; count: number }[];
  topVendors: { id: string; name: string; count: number }[];
};

/** Numbers in the sidebar. */
/** docsToReview: app sign-ups with documents waiting for a decision. */
export type NavCounts = { waiting: number; overdue: number; openFlags: number; openComplaints: number; docsToReview: number };

export const FLAG_STATUSES = ["OPEN", "UPHELD", "DISMISSED"] as const;
export type FlagStatus = (typeof FLAG_STATUSES)[number];
export const FLAG_STATUS_LABELS: Record<FlagStatus, string> = { OPEN: "Waiting for review", UPHELD: "Upheld", DISMISSED: "Dismissed" };

/** A vendor (usually by phone, until the vendor app) reports a problem customer on a lead. */
export const flagCreateSchema = z.object({
  reason: z.string().trim().min(5, "Describe what happened").max(1000),
});
export const flagReviewSchema = z.object({
  decision: z.enum(["UPHELD", "DISMISSED"]),
  note: z.string().trim().min(3, "Write a short note about your decision").max(1000),
});
export type FlagReviewInput = z.infer<typeof flagReviewSchema>;

export type FlagRow = {
  id: string;
  status: FlagStatus;
  reason: string;
  leadId: string | null;
  leadServiceName: string | null;
  customerId: string;
  customerName: string;
  customerPhone: string;
  vendorId: string | null;
  vendorName: string | null;
  createdAt: string;
  createdByName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
};

/* ---------- complaints: a customer reports a problem with the vendor's work ---------- */

export const COMPLAINT_REASONS = ["LATE", "POOR_QUALITY", "WRONG_PART", "OVERCHARGED", "RUDE", "OTHER"] as const;
export type ComplaintReason = (typeof COMPLAINT_REASONS)[number];
export const COMPLAINT_REASON_LABELS: Record<ComplaintReason, string> = {
  LATE: "Technician was late or didn't come",
  POOR_QUALITY: "Poor repair, or the problem came back",
  WRONG_PART: "Wrong or low-quality part fitted",
  OVERCHARGED: "Charged more than agreed",
  RUDE: "Rude or unprofessional behaviour",
  OTHER: "Something else",
};
/** Same three states as flags: waiting for review, upheld, dismissed. */
export const COMPLAINT_STATUS_LABELS: Record<FlagStatus, string> = FLAG_STATUS_LABELS;

export const complaintCreateSchema = z.object({
  reason: z.enum(COMPLAINT_REASONS, "Pick what went wrong"),
  note: z.string().trim().min(5, "Tell us what happened").max(1000),
});
export type ComplaintCreateInput = z.infer<typeof complaintCreateSchema>;
export const complaintReviewSchema = flagReviewSchema;

export type ComplaintRow = {
  id: string;
  status: FlagStatus;
  reason: ComplaintReason;
  note: string;
  leadId: string;
  leadServiceName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  vendorId: string;
  vendorName: string;
  /** "website" when the customer sent it themselves; otherwise the staff member who logged their call */
  createdByName: string | null;
  createdAt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
};

/** Money GizmoCare passes on to a vendor after an in-app payment. */
export const payoutSchema = z.object({
  amountPaise: z.number().int().min(100, "At least ₹1").max(10_00_00_000_00),
  reference: z.string().trim().min(2, "Add the payment reference (e.g. UTR / UPI ref)").max(120),
  note: z.string().trim().max(300).optional(),
});
export type PayoutInput = z.infer<typeof payoutSchema>;

export type PayoutRow = { id: string; amountPaise: number; reference: string; note: string | null; paidAt: string; createdByName: string | null };

export type VendorMoney = {
  /** Bills customers paid in the app for this vendor's jobs. */
  inAppTotalPaise: number;
  commissionPaise: number;
  /** fees GizmoCare owes for AMC visits the vendor completed */
  amcFeesPaise: number;
  /** inAppTotal − commission + AMC fees: what GizmoCare must pass on. */
  earnedPaise: number;
  paidOutPaise: number;
  owedPaise: number;
  inAppBills: number;
  payouts: PayoutRow[];
};

/* ================================================================== */
/* Vendor app — Step 1: login                                          */
/* ================================================================== */

export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 5;
/** Wrong guesses allowed per code before it stops working. */
export const OTP_MAX_ATTEMPTS = 5;
/** Seconds before another code can be sent to the same number. */
export const OTP_RESEND_SECONDS = 30;
/** Codes per number per hour (protects SMS costs and the vendor's phone). */
export const OTP_MAX_PER_HOUR = 5;

export const VENDOR_CLIENTS = ["web", "mobile"] as const;
export type VendorClient = (typeof VENDOR_CLIENTS)[number];

/** Languages the vendor apps can show. Add "hi" / "kn" here once their translation files are checked. */
export const APP_LANGUAGES = ["en"] as const;
export type AppLanguage = (typeof APP_LANGUAGES)[number];

export const vendorOtpRequestSchema = z.object({ phone: phoneSchema });
export type VendorOtpRequest = z.infer<typeof vendorOtpRequestSchema>;

export const vendorOtpVerifySchema = z.object({
  phone: phoneSchema,
  code: z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code`),
  client: z.enum(VENDOR_CLIENTS).default("web"),
});
export type VendorOtpVerifyInput = z.infer<typeof vendorOtpVerifySchema>;

export const vendorPasswordLoginSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1, "Enter your password").max(200),
  client: z.enum(VENDOR_CLIENTS).default("web"),
});
export type VendorPasswordLoginInput = z.infer<typeof vendorPasswordLoginSchema>;

export const vendorSetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, "Use at least 8 characters")
    .max(200)
    .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), "Use letters and numbers"),
});

export const vendorPrefsSchema = z.object({ language: z.enum(APP_LANGUAGES) });

const vendorCode = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code`);

/** Forgot password: a code to the registered number, then the code and a new password (logs them in). */
export const vendorResetOtpSchema = z.object({ phone: phoneSchema });
export const vendorResetPasswordSchema = z.object({
  phone: phoneSchema,
  code: vendorCode,
  password: vendorSetPasswordSchema.shape.password,
  client: z.enum(VENDOR_CLIENTS).default("web"),
});
export type VendorResetPasswordInput = z.infer<typeof vendorResetPasswordSchema>;

/** Sign-up: check the code right after the number is entered (it is used up when the account is created). */
export const vendorSignupCheckSchema = z.object({ phone: phoneSchema, code: vendorCode });

/** Changing the mobile number from the profile: a code to the new number proves it. */
export const vendorPhoneOtpSchema = z.object({ phone: phoneSchema });
export const vendorPhoneChangeSchema = z.object({ phone: phoneSchema, code: vendorCode });

/** Profile photo: a small square picture (the app shrinks it first). */
export const VENDOR_AVATAR_MAX_BYTES = 50 * 1024;
export const VENDOR_AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** The logged-in vendor, as the vendor apps see themselves. */
export type VendorMe = {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  email: string | null;
  type: VendorType;
  status: VendorStatus;
  language: AppLanguage;
  hasPassword: boolean;
  /** changes whenever the profile photo changes (null: no photo); add it to the photo's address so a new one shows */
  avatarVersion: string | null;
};

/** Home screen numbers. Filled in more in later vendor steps. */
export type VendorHome = {
  vendor: VendorMe;
  source: VendorSource;
  documents: VendorDocument[];
  pointsBalance: number;
  /**
   * The running plan. pointsUsed = credits spent on leads since it started; used + balance is shown as the total,
   * so "196 of 280 used" always matches "84 credits left", even after a recharge.
   */
  activePlan: { name: string; startsAt: string; endsAt: string; pointsUsed: number } | null;
  serviceNames: string[];
  areaNames: string[];
  /** jobs given to this vendor that aren't completed yet */
  activeJobs: number;
  supportPhone: string | null;
};

/** "+919845012345" or "98450 12345" → "+91 98450 12345", for showing a number (not for saving). */
export function formatPhone(v: string) {
  const d = v.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : v;
}

/* ================================================================== */
/* Vendor app — Step 2: sign-up and documents                          */
/* ================================================================== */

/** CENTER = added by the team (documents checked outside the app); APP = signed up in the vendor app. */
export const VENDOR_SOURCES = ["CENTER", "APP"] as const;
export type VendorSource = (typeof VENDOR_SOURCES)[number];

export const DOCUMENT_KINDS = ["GOV_ID", "SELFIE", "ADDRESS_PROOF"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = { GOV_ID: "Government ID", SELFIE: "Live selfie", ADDRESS_PROOF: "Address proof" };

export const DOCUMENT_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/** What can be uploaded. The selfie must be a photo. */
export const DOCUMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type DocumentContentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_TYPES_FOR: Record<DocumentKind, readonly DocumentContentType[]> = {
  GOV_ID: DOCUMENT_TYPES,
  SELFIE: ["image/jpeg", "image/png", "image/webp"],
  ADDRESS_PROOF: DOCUMENT_TYPES,
};
export const DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;

export const vendorSignupOtpSchema = z.object({ phone: phoneSchema });

/** Self sign-up: the SMS code proves the number, then the business details. */
export const vendorSignupSchema = z.object({
  phone: phoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
  businessName: name("Business name", 120),
  ownerName: name("Owner name"),
  email: optionalEmail,
  gstin: gstinSchema,
  type: z.enum(VENDOR_TYPES),
  serviceIds: uuidList("service"),
  areaIds: uuidList("area"),
  client: z.enum(VENDOR_CLIENTS).default("web"),
});
export type VendorSignupInput = z.infer<typeof vendorSignupSchema>;

export type SignupOptions = { services: { id: string; name: string }[]; areas: { id: string; name: string; pincode: string }[] };

export type VendorDocument = {
  kind: DocumentKind;
  status: DocumentStatus;
  contentType: DocumentContentType;
  sizeBytes: number;
  uploadedAt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  /** staff view only */
  reviewedByName?: string | null;
};

export const documentReviewSchema = z
  .object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().trim().max(500).optional() })
  .refine((v) => v.decision === "APPROVED" || (v.note?.length ?? 0) >= 3, { message: "Tell the vendor what's wrong, so they can upload it again", path: ["note"] });
export type DocumentReviewInput = z.infer<typeof documentReviewSchema>;

/** True when all three documents are uploaded and approved. */
export const documentsAllApproved = (docs: Pick<VendorDocument, "kind" | "status">[]) => DOCUMENT_KINDS.every((k) => docs.some((d) => d.kind === k && d.status === "APPROVED"));

/* ================================================================== */
/* Vendor app — Step 3: jobs                                           */
/* ================================================================== */

export const VENDOR_JOB_VIEWS = ["active", "done", "all"] as const;
export type VendorJobView = (typeof VENDOR_JOB_VIEWS)[number];
export const vendorJobsQuerySchema = z.object({ view: z.enum(VENDOR_JOB_VIEWS).default("active") });

/**
 * The vendor marks a job completed in one tap, after calling the customer.
 * The amount (what they charged the customer, in rupees) is optional: it only feeds "You earned".
 */
export const vendorJobCompleteSchema = z.object({
  amountRupees: z.coerce.number({ error: "Type the amount in rupees" }).int("Whole rupees only").min(0, "Can't be below 0").max(500_000, "That looks too high").optional(),
  note: z.string().trim().max(500).optional(),
});
export type VendorJobCompleteInput = z.infer<typeof vendorJobCompleteSchema>;

/** The Leads tab: every job sent to the vendor between two days (India time, both included), at most about 13 months. */
const isoDay = z.iso.date({ error: "Use a date like 2026-12-31" });
export const vendorJobsRangeQuerySchema = z
  .object({ from: isoDay, to: isoDay })
  .refine((q) => q.from <= q.to, { message: "The start date must be on or before the end date", path: ["to"] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 400, { message: "Pick at most about 13 months", path: ["from"] });
export type VendorJobsRangeQuery = z.infer<typeof vendorJobsRangeQuerySchema>;

/** A job in the vendor's list. Built from toVendorLeadView(), so contact details follow rule 12. */
export type VendorJobItem = VendorLeadView & {
  jobStatus: JobStatus;
  /** shops: which of their technicians is doing it */
  technicianId: string | null;
  technicianName: string | null;
  assignedAt: string;
  /** what the job earned: the bill total, or the amount the vendor typed when completing it */
  billTotalPaise: number | null;
  /** when the vendor first called the customer from the app: Transferred → In progress */
  contactedAt: string | null;
  /** credits this lead cost the vendor (null for AMC visits and older leads without a record) */
  pointsUsed: number | null;
};

/** What the vendor sees in a job's history: no staff names, no internal notes. */
export type VendorJobEvent = {
  id: string;
  type: "TRANSFERRED" | "JOB_UPDATED" | "BILL_SAVED" | "PAID" | "FLAGGED" | "TECH_ASSIGNED" | "CUSTOMER_CALLED" | "JOB_COMPLETED";
  /** "you" = this vendor did it in the app; "gizmocare" = the GizmoCare team */
  by: "you" | "gizmocare";
  action: JobAction | null;
  note: string | null;
  amountPaise: number | null;
  /** TECH_ASSIGNED: the technician's name, or null when taken off */
  technicianName: string | null;
  createdAt: string;
};

export type VendorJobDetail = VendorJobItem & {
  /** an AMC service visit: no visit charge for the customer, no credits, GizmoCare pays the vendor this fee */
  amc: { planName: string; vendorFeePaise: number } | null;
  /** the service's visit charge (copied onto the bill when it is first made) */
  visitChargePaise: number;
  pointsCharged: number | null;
  bill: BillRow | null;
  /** true when this vendor already flagged this customer on this job and the team hasn't decided yet */
  flagOpen: boolean;
  events: VendorJobEvent[];
};

/**
 * Payment a vendor can record from the app: only "the customer paid me directly".
 * In-app payments come from the payment gateway (later); GizmoCare records the rest.
 */
export const vendorPaymentSchema = z.object({
  method: z.enum(["DIRECT_TO_VENDOR", "AMC_COVERED"]),
  reference: z.string().trim().max(120).optional(),
});
export type VendorPaymentInput = z.infer<typeof vendorPaymentSchema>;

/* ================================================================== */
/* Vendor app — Step 4: credits, plan, money, shop technicians          */
/* ================================================================== */

/** One credits change, as the vendor sees it (no staff names). */
export type VendorPointsRow = {
  id: string;
  change: number;
  reason: PointsReason;
  balanceAfter: number;
  note: string | null;
  leadId: string | null;
  serviceName: string | null;
  createdAt: string;
};

export type VendorWallet = {
  pointsBalance: number;
  /** below this, the apps show a "running low" warning (Center's low-points setting) */
  lowPointsThreshold: number;
  /** GizmoCare's support number for "Call GizmoCare" (null until an admin sets it) */
  supportPhone: string | null;
  /** points: what the plan itself gave; pointsUsed: spent on leads since it started (same number as Home). Total = used + balance. */
  activePlan: { name: string; points: number; pointsUsed: number; startsAt: string; endsAt: string; daysLeft: number } | null;
  /** plans GizmoCare sells now (asked for in the app; the team adds it after payment) */
  plans: { id: string; name: string; pricePaise: number; points: number; validityDays: number }[];
  /** the plan this partner asked for, waiting for the team */
  planRequest: PlanRequest | null;
  /** newest first, last 100 */
  points: VendorPointsRow[];
  money: {
    inAppBills: number;
    inAppTotalPaise: number;
    commissionPaise: number;
    earnedPaise: number;
    paidOutPaise: number;
    owedPaise: number;
    payouts: { id: string; amountPaise: number; reference: string; paidAt: string }[];
  };
};

/** The partner asks for a plan (or to switch plans) from their app. */
export const vendorPlanRequestSchema = z.object({ planId: z.uuid("Pick a plan") });
export type VendorPlanRequestInput = z.infer<typeof vendorPlanRequestSchema>;

/** Shops: a technician and how many unfinished jobs they have. */
export type VendorTechnician = TechnicianRow & { activeJobs: number };

export const vendorJobTechnicianSchema = z.object({ technicianId: z.uuid("Pick a technician").nullable() });

/* ================================================================== */
/* Vendor app — Step 5: alerts and live updates                         */
/* ================================================================== */

/** What a vendor is told about. Texts live in packages/i18n (alerts.<KIND>.title / .body), filled from `data`. */
export const VENDOR_ALERT_KINDS = ["NEW_JOB", "JOB_REMOVED", "DOCUMENT_REJECTED", "ACCOUNT_APPROVED", "ACCOUNT_SUSPENDED", "PAYOUT", "LOW_POINTS", "PLAN_ENDING", "CUSTOMER_PAID"] as const;
export type VendorAlertKind = (typeof VENDOR_ALERT_KINDS)[number];

/** How a push or SMS went. NONE = this alert doesn't use that channel; OFF = channel not set up; NO_DEVICE = no phone registered. */
export const ALERT_DELIVERY = ["PENDING", "SENT", "FAILED", "NONE", "OFF", "NO_DEVICE"] as const;
export type AlertDelivery = (typeof ALERT_DELIVERY)[number];

export type VendorAlert = {
  id: string;
  kind: VendorAlertKind;
  /** values for the text, e.g. { service, area, when, amount } */
  data: Record<string, string | number | null>;
  leadId: string | null;
  read: boolean;
  createdAt: string;
};

export const pushTokenSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/, "Not an Expo push token"),
  platform: z.enum(["ios", "android"]),
});
export type PushTokenInput = z.infer<typeof pushTokenSchema>;

/** Center: what was sent to the vendor about this lead. */
export type LeadAlertRow = { kind: VendorAlertKind; vendorName: string; push: AlertDelivery; sms: AlertDelivery; createdAt: string };

/** Vendor live stream message: something changed for this vendor (ids only). */
export type VendorLiveEvent = { kind: "alert"; alertKind: VendorAlertKind; leadId: string | null } | { kind: "job"; leadId: string };

/* ---------- customer website (customer Step 1) ---------- */

/** A phone number can have at most this many bookings waiting for a technician at once (stops spam). */
export const MAX_OPEN_BOOKINGS = 3;

export const customerOtpRequestSchema = z.object({ phone: phoneSchema });
export const customerOtpVerifySchema = vendorOtpVerifySchema.omit({ client: true });
export type CustomerOtpVerifyInput = z.infer<typeof customerOtpVerifySchema>;

/** A booking made by the customer on the website. Their phone comes from the verified login, never from the form. */
export const customerBookingSchema = leadFields.omit({ customer: true, source: true }).extend({
  areaId: z.uuid("Pick an area"),
  problemText: z.string().trim().min(5, "Describe the problem in a few words").max(1000),
  name: name("Your name"),
  email: optionalEmail,
});
export type CustomerBookingInput = z.infer<typeof customerBookingSchema>;

export type CustomerMe = { phone: string; name: string | null; email: string | null };

export type PublicCatalog = {
  services: { id: string; code: ServiceCode; name: string; visitChargePaise: number }[];
  areas: { id: string; name: string; pincode: string }[];
  maxDaysAhead: number;
  supportPhone: string;
  /** for the legal and contact pages; empty strings until an admin fills them in */
  company: { legalName: string; address: string; email: string };
  /** server time, so the booking form greys out slots that are over (India time) */
  now: string;
};

/** Where a booking is, in words a customer understands (one value per screen label). */
export const CUSTOMER_STAGES = ["FINDING", "ASSIGNED", "IN_WORKSHOP", "REPAIRED", "NOT_REPAIRED", "COMPLETED", "CANCELLED", "NOT_BOOKED"] as const;
export type CustomerStage = (typeof CUSTOMER_STAGES)[number];

export function customerStage(status: LeadStatus, jobStatus: JobStatus | null): CustomerStage {
  if (status === "NEW") return "FINDING";
  if (status === "CANCELLED") return "CANCELLED";
  if (status === "EXPIRED") return "NOT_BOOKED";
  switch (jobStatus) {
    case "IN_WORKSHOP":
      return "IN_WORKSHOP";
    case "REPAIRED":
      return "REPAIRED";
    case "NOT_REPAIRED":
      return "NOT_REPAIRED";
    case "COMPLETED":
      return "COMPLETED";
    default:
      return "ASSIGNED";
  }
}

/** Short booking number shown to customers and readable on a phone call ("GC-1A2B3C"). */
export const bookingRef = (leadId: string) => `GC-${leadId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

export type CustomerBookingItem = {
  id: string;
  ref: string;
  serviceCode: ServiceCode;
  serviceName: string;
  areaName: string;
  requestedDate: string;
  timeSlot: TimeSlot;
  stage: CustomerStage;
  createdAt: string;
};

export type CustomerBookingDetail = CustomerBookingItem & {
  problemText: string;
  addressLine: string;
  pincode: string;
  visitChargePaise: number;
  /** set for an AMC service visit (no visit charge) */
  amcPlanName: string | null;
  /** cancelling and changing the slot online: only while we're still finding a technician */
  canCancel: boolean;
  canReschedule: boolean;
  /** the bill is ready, unpaid, and online payment is switched on */
  canPayOnline: boolean;
  /** a payment came in that couldn't be applied (e.g. the bill changed while paying): the team will contact them */
  paymentNeedsReview: boolean;
  technician: CustomerTechnician | null;
  bill: CustomerBill | null;
  timeline: CustomerTimelineItem[];
  /** a vendor has the job and no complaint was made yet */
  canComplain: boolean;
  /** what they reported about the vendor, and where the review stands (the team's note stays internal) */
  complaint: { reason: ComplaintReason; status: FlagStatus; createdAt: string } | null;
};

/* ---------- customer Step 2: track and manage ---------- */

/** Why the customer cancels (the website shows these as choices; the team sees the words). */
export const CUSTOMER_CANCEL_REASONS = ["FIXED", "MISTAKE", "OTHER_SERVICE", "TIME", "OTHER"] as const;
export type CustomerCancelReason = (typeof CUSTOMER_CANCEL_REASONS)[number];
export const CUSTOMER_CANCEL_REASON_LABELS: Record<CustomerCancelReason, string> = {
  FIXED: "Fixed it myself",
  MISTAKE: "Booked by mistake",
  OTHER_SERVICE: "Found another repair service",
  TIME: "The time doesn't suit me",
  OTHER: "Other reason",
};
export const customerCancelSchema = z.object({
  reason: z.enum(CUSTOMER_CANCEL_REASONS, "Pick a reason"),
  note: z.string().trim().max(300).optional(),
});
export type CustomerCancelInput = z.infer<typeof customerCancelSchema>;

export const customerRescheduleSchema = z.object({ requestedDate: isoDate, timeSlot: z.enum(TIME_SLOTS, "Pick a time slot") });
export type CustomerRescheduleInput = z.infer<typeof customerRescheduleSchema>;

export const customerProfileSchema = z.object({ name: name("Your name"), email: optionalEmail });
export type CustomerProfileInput = z.infer<typeof customerProfileSchema>;

/** Things that happened to a booking, in customer words. Notes, staff names, flags and credits are never included. */
export const CUSTOMER_TIMELINE_KINDS = [
  "BOOKED",
  "TIME_CHANGED",
  "DETAILS_CHANGED",
  "TECHNICIAN_CONFIRMED",
  "FINDING_AGAIN",
  "IN_WORKSHOP",
  "REPAIRED_HOME",
  "REPAIRED_WORKSHOP",
  "NOT_REPAIRED",
  "BILL_READY",
  "BILL_UPDATED",
  "PAID",
  "CANCELLED",
  "NOT_BOOKED",
] as const;
export type CustomerTimelineKind = (typeof CUSTOMER_TIMELINE_KINDS)[number];
export type CustomerTimelineItem = { kind: CustomerTimelineKind; at: string; date?: string; timeSlot?: TimeSlot };

/** Who is doing the job. Names only: the technician calls the customer (no technician phone on the site). */
export type CustomerTechnician = { kind: "VENDOR" | "IN_HOUSE"; businessName: string; personName: string | null };

/** The bill as the customer sees it (no commission, no internal reference). */
export type CustomerBill = {
  invoiceNumber: string | null;
  repaired: boolean;
  items: { description: string; kind: BillItemKind; quantity: number; unitPricePaise: number; partQuality: PartQuality | null; lineTotalPaise: number }[];
  visitChargePaise: number;
  itemsTotalPaise: number;
  totalPaise: number;
  warrantyDays: number | null;
  warrantyNote: string | null;
  paid: boolean;
  paidAt: string | null;
  paidHow: "ONLINE" | "TECHNICIAN" | "GIZMOCARE" | null;
};

export type CustomerLiveEvent = { kind: "booking"; leadId: string };

/* ---------- customer Step 3: online payment ---------- */

export const ONLINE_PAYMENT_STATUSES = ["CREATED", "PAID", "STALE", "NEEDS_REVIEW", "FAILED"] as const;
export type OnlinePaymentStatus = (typeof ONLINE_PAYMENT_STATUSES)[number];
export type OnlinePaymentRow = { amountPaise: number; status: OnlinePaymentStatus; provider: string; providerPaymentId: string | null; reviewReason: string | null; createdAt: string };

/** What the website needs to open the payment window. provider "test" = development only (no real money). */
export type CheckoutStart = {
  provider: "razorpay" | "test";
  keyId: string | null;
  orderId: string;
  amountPaise: number;
  currency: "INR";
  description: string;
  prefill: { name: string | null; contact: string };
};

export const paymentVerifySchema = z.object({
  orderId: z.string().trim().min(5).max(80),
  paymentId: z.string().trim().min(5).max(80),
  signature: z.string().trim().regex(/^[a-f0-9]{64}$/, "Invalid signature"),
});
export type PaymentVerifyInput = z.infer<typeof paymentVerifySchema>;

export const testPaymentSchema = z.object({ orderId: z.string().trim().min(5).max(80), outcome: z.enum(["success", "fail"]) });

/* ---------- customer Step 4: AMC plans ---------- */

export const AMC_AUDIENCES = ["HOME", "OFFICE"] as const;
export type AmcAudience = (typeof AMC_AUDIENCES)[number];
export const AMC_AUDIENCE_LABELS: Record<AmcAudience, string> = { HOME: "Homes", OFFICE: "Offices" };

export const amcPlanSchema = z.object({
  name: name("Plan name"),
  serviceId: z.uuid("Pick a service"),
  audience: z.enum(AMC_AUDIENCES, "Pick homes or offices"),
  pricePaise: z.number().int("Enter a whole amount").min(100, "Enter the yearly price").max(100_000_000),
  visitsPerYear: z.number().int().min(1, "At least 1 visit").max(24, "At most 24 visits"),
  durationMonths: z.number().int().min(1).max(36).default(12),
  vendorFeePaise: z.number().int().min(0, "Can't be negative").max(10_000_000),
  description: z.string().trim().min(10, "Say what the plan covers").max(500),
  isActive: z.boolean().default(true),
});
export type AmcPlanInput = z.infer<typeof amcPlanSchema>;

export type AmcPlanRow = {
  id: string;
  name: string;
  serviceId: string;
  serviceCode: ServiceCode;
  serviceName: string;
  audience: AmcAudience;
  pricePaise: number;
  visitsPerYear: number;
  durationMonths: number;
  vendorFeePaise: number;
  description: string;
  isActive: boolean;
  activeContracts: number;
};
/** What the public site shows (no vendor fee). */
export type PublicAmcPlan = Omit<AmcPlanRow, "vendorFeePaise" | "isActive" | "activeContracts">;

export const AMC_CONTRACT_STATUSES = ["PENDING_PAYMENT", "ACTIVE", "EXPIRED", "CANCELLED"] as const;
export type AmcContractStatus = (typeof AMC_CONTRACT_STATUSES)[number];
export const AMC_CONTRACT_STATUS_LABELS: Record<AmcContractStatus, string> = { PENDING_PAYMENT: "Waiting for payment", ACTIVE: "Active", EXPIRED: "Ended", CANCELLED: "Cancelled" };

export const customerAmcBuySchema = z.object({
  planId: z.uuid("Pick a plan"),
  name: name("Your name"),
  areaId: z.uuid("Pick an area"),
  addressLine: z.string().trim().min(5, "Enter the full address").max(500),
  deviceNote: z.string().trim().min(3, "Say which devices (e.g. 2 split ACs, LG)").max(300),
});
export type CustomerAmcBuyInput = z.infer<typeof customerAmcBuySchema>;

export const amcVisitSchema = z.object({
  requestedDate: isoDate,
  timeSlot: z.enum(TIME_SLOTS, "Pick a time slot"),
  note: z.string().trim().max(500).optional(),
});
export type AmcVisitInput = z.infer<typeof amcVisitSchema>;

/** Center: sell a plan on a phone call (paid in cash / UPI to GizmoCare). */
export const amcSellSchema = customerAmcBuySchema.extend({ deviceNote: z.string().trim().max(300).default(""), phone: phoneSchema, reference: z.string().trim().min(2, "Enter the payment reference").max(120) });
export type AmcSellInput = z.infer<typeof amcSellSchema>;
export const amcActivateSchema = z.object({ reference: z.string().trim().min(2, "Enter the payment reference").max(120) });
export const amcCancelSchema = z.object({ reason: z.string().trim().min(3, "Say why").max(500) });

export type AmcContractRow = {
  id: string;
  ref: string;
  status: AmcContractStatus;
  planName: string;
  serviceCode: ServiceCode;
  serviceName: string;
  pricePaise: number;
  visitsPerYear: number;
  visitsUsed: number;
  vendorFeePaise: number;
  customerName: string;
  customerPhone: string;
  areaName: string;
  addressLine: string;
  deviceNote: string;
  startDate: string | null;
  endDate: string | null;
  paidHow: "ONLINE" | "OFFLINE" | null;
  paymentReference: string | null;
  cancelReason: string | null;
  createdAt: string;
};

/** The customer's view of their plan (no vendor fee, no internal references). */
export type CustomerAmcContract = Omit<AmcContractRow, "vendorFeePaise" | "customerName" | "customerPhone" | "paymentReference" | "cancelReason"> & {
  visitsLeft: number;
  /** a visit can be booked now (active, visits left, no visit already open) */
  canBookVisit: boolean;
  openVisitId: string | null;
  visits: CustomerBookingItem[];
};

/** "AMC-1A2B3C": readable on a phone call. */
export const amcRef = (id: string) => `AMC-${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;

/* ---------- customer Step 5: store ---------- */

export const STORE_CATEGORIES = ["CHARGERS_CABLES", "TOOLS", "SPARE_PARTS", "ACCESSORIES"] as const;
export type StoreCategory = (typeof STORE_CATEGORIES)[number];
export const STORE_CATEGORY_LABELS: Record<StoreCategory, string> = { CHARGERS_CABLES: "Chargers & cables", TOOLS: "Tools", SPARE_PARTS: "Spare parts", ACCESSORIES: "Accessories" };

export const STORE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const STORE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const STORE_MAX_QTY = 10;
export const STORE_MAX_LINES = 20;

export const storeProductSchema = z
  .object({
    name: name("Product name", 120),
    category: z.enum(STORE_CATEGORIES, "Pick a category"),
    serviceId: z.uuid().nullable().default(null),
    description: z.string().trim().min(10, "Describe the product in a sentence or two").max(1000),
    pricePaise: z.number().int("Enter a whole amount").min(100, "Enter the price").max(10_000_000),
    mrpPaise: z.number().int().min(100).max(10_000_000).nullable().default(null),
    partQuality: z.enum(PART_QUALITIES).nullable().default(null),
    warrantyDays: z.number().int().min(0).max(3650).default(0),
    stockQty: z.number().int().min(0, "Can't be negative").max(100_000),
    isActive: z.boolean().default(true),
  })
  .refine((p) => p.mrpPaise === null || p.mrpPaise >= p.pricePaise, { path: ["mrpPaise"], message: "MRP can't be below the price" });
export type StoreProductInput = z.infer<typeof storeProductSchema>;

export type StoreProductRow = {
  id: string;
  name: string;
  category: StoreCategory;
  serviceId: string | null;
  serviceCode: ServiceCode | null;
  description: string;
  pricePaise: number;
  mrpPaise: number | null;
  partQuality: PartQuality | null;
  warrantyDays: number;
  stockQty: number;
  hasImage: boolean;
  /** changes when a new photo is uploaded (added to the photo address so caches show the new one) */
  imageVersion: string | null;
  isActive: boolean;
  soldQty: number;
};
/** What the public site shows: no sales numbers; stock only as "in stock / only N left / out of stock". */
export type PublicStoreProduct = Omit<StoreProductRow, "stockQty" | "soldQty" | "isActive" | "serviceId"> & { inStock: boolean; fewLeft: number | null; imageVersion: string | null };

export type StoreConfig = { shippingPaise: number; freeShippingAbovePaise: number };
export const storeShipping = (itemsTotalPaise: number, c: StoreConfig) => (c.freeShippingAbovePaise > 0 && itemsTotalPaise >= c.freeShippingAbovePaise ? 0 : c.shippingPaise);

export const pincodeSchema = z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a 6-digit pincode");
export const shippingAddressSchema = z.object({
  name: name("Name"),
  phone: phoneSchema,
  addressLine: z.string().trim().min(5, "Enter the full address").max(500),
  city: z.string().trim().min(2, "Enter the city").max(80),
  state: z.string().trim().min(2, "Enter the state").max(80),
  pincode: pincodeSchema,
});
export type ShippingAddress = z.infer<typeof shippingAddressSchema>;

export const storeOrderCreateSchema = z.object({
  items: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(STORE_MAX_QTY, `At most ${STORE_MAX_QTY} of one item`) }))
    .min(1, "Your cart is empty")
    .max(STORE_MAX_LINES, `At most ${STORE_MAX_LINES} different items in one order`),
  shipping: shippingAddressSchema,
});
export type StoreOrderCreateInput = z.infer<typeof storeOrderCreateSchema>;

export const STORE_ORDER_STATUSES = ["PENDING_PAYMENT", "PAID", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED"] as const;
export type StoreOrderStatus = (typeof STORE_ORDER_STATUSES)[number];
export const STORE_ORDER_STATUS_LABELS: Record<StoreOrderStatus, string> = {
  PENDING_PAYMENT: "Waiting for payment",
  PAID: "Paid, to pack",
  PACKED: "Packed",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
/** Which status can follow which (team actions in Center). */
export const STORE_ORDER_MOVES: Partial<Record<StoreOrderStatus, StoreOrderStatus[]>> = { PAID: ["PACKED", "SHIPPED"], PACKED: ["SHIPPED"], SHIPPED: ["DELIVERED"] };

export const storeOrderStatusSchema = z.object({
  to: z.enum(["PACKED", "SHIPPED", "DELIVERED"]),
  courierName: z.string().trim().min(2, "Enter the courier").max(80).optional(),
  trackingNumber: z.string().trim().min(3, "Enter the tracking number").max(80).optional(),
  trackingUrl: z.url("Enter a full link (https://…)").max(400).optional(),
});
export type StoreOrderStatusInput = z.infer<typeof storeOrderStatusSchema>;

export type StoreOrderItemRow = { productId: string; name: string; pricePaise: number; quantity: number; lineTotalPaise: number; partQuality: PartQuality | null; warrantyDays: number };
export type StoreOrderRow = {
  id: string;
  ref: string;
  status: StoreOrderStatus;
  items: StoreOrderItemRow[];
  itemsTotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  shipping: ShippingAddress;
  customerPhone: string;
  courierName: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  paymentReference: string | null;
  cancelReason: string | null;
  createdAt: string;
  paidAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
};
/** Center → Store: the numbers on the cards at the top. Low stock = on sale with 3 or fewer left. */
export const STORE_LOW_STOCK = 3;
export type StoreSummary = {
  toShip: number;
  inTransit: number;
  awaitingPayment: number;
  salesMonthPaise: number;
  ordersMonth: number;
  lowStock: number;
  outOfStock: number;
};

/** The customer's view (no internal payment reference). */
export type CustomerStoreOrder = Omit<StoreOrderRow, "paymentReference" | "customerPhone">;

export const storeOrderRef = (id: string) => `GCS-${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;


/* ---------- customer website languages (customer Step 6) ---------- */
/** English URLs have no prefix; Hindi and Kannada live under /hi and /kn. Labels are each language's own name. */
export const CUSTOMER_LANGUAGES = ["en", "hi", "kn"] as const;
export type CustomerLanguage = (typeof CUSTOMER_LANGUAGES)[number];
export const CUSTOMER_LANGUAGE_LABELS: Record<CustomerLanguage, string> = { en: "English", hi: "हिन्दी", kn: "ಕನ್ನಡ" };
export const isCustomerLanguage = (v: unknown): v is CustomerLanguage => typeof v === "string" && (CUSTOMER_LANGUAGES as readonly string[]).includes(v);

/** SEO pages, one per service (URL slug → service code). */
export const SERVICE_SLUGS = { "mobile-repair": "MOBILE", "laptop-repair": "COMPUTER", "ac-repair": "AC", "refrigerator-repair": "REFRIGERATOR" } as const satisfies Record<string, ServiceCode>;
export type ServiceSlug = keyof typeof SERVICE_SLUGS;
export const slugForService = (code: ServiceCode): ServiceSlug => (Object.keys(SERVICE_SLUGS) as ServiceSlug[]).find((k) => SERVICE_SLUGS[k] === code)!;

/* ---------- launch readiness (Center → Settings, admins) ---------- */
