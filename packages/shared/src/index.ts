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
