import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import type { AppLanguage, VendorClient, VendorMe } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { vendors, vendorSessions } from "../../db/schema.js";
import { env } from "../../lib/env.js";

export const VENDOR_COOKIE = "gc_vendor_session";
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const HOUR = 3_600_000;

type VendorRow = typeof vendors.$inferSelect;

export const toVendorMe = (v: VendorRow): VendorMe => ({
  id: v.id,
  businessName: v.businessName,
  ownerName: v.ownerName,
  phone: v.phone,
  email: v.email,
  type: v.type,
  status: v.status,
  language: v.language as AppLanguage,
  hasPassword: Boolean(v.passwordHash),
  avatarVersion: v.avatarKey && v.avatarUpdatedAt ? String(v.avatarUpdatedAt.getTime()) : null,
});

export async function findVendorByPhone(phone: string) {
  return (await db.select().from(vendors).where(eq(vendors.phone, phone)).limit(1))[0] ?? null;
}

/** Phone + password. Same time taken whether the number exists or not. */
export async function verifyVendorPassword(phone: string, password: string) {
  const v = await findVendorByPhone(phone);
  const ok = await bcrypt.compare(password, v?.passwordHash ?? DUMMY_HASH);
  return v && v.passwordHash && ok ? v : null;
}

export async function createVendorSession(vendorId: string, client: VendorClient, meta: { ip?: string; userAgent?: string }) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.VENDOR_SESSION_DAYS * 86_400_000);
  await db.insert(vendorSessions).values({ vendorId, client, tokenHash: hashToken(token), expiresAt, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) });
  await db.update(vendors).set({ lastLoginAt: new Date() }).where(eq(vendors.id, vendorId));
  await db.delete(vendorSessions).where(and(eq(vendorSessions.vendorId, vendorId), lt(vendorSessions.expiresAt, new Date())));
  return { token, expiresAt };
}

/**
 * The vendor for a session token, or null. Rejected vendors are logged out.
 * Sessions slide: used at least an hour after the last check, they're extended to the full length again.
 */
export async function getVendorBySessionToken(token: string): Promise<{ vendor: VendorRow; sessionId: string } | null> {
  const rows = await db
    .select({ vendor: vendors, session: vendorSessions })
    .from(vendorSessions)
    .innerJoin(vendors, eq(vendors.id, vendorSessions.vendorId))
    .where(and(eq(vendorSessions.tokenHash, hashToken(token)), gt(vendorSessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || row.vendor.status === "REJECTED") return null;
  if (Date.now() - row.session.lastSeenAt.getTime() > HOUR) {
    await db
      .update(vendorSessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + env.VENDOR_SESSION_DAYS * 86_400_000) })
      .where(eq(vendorSessions.id, row.session.id));
  }
  return { vendor: row.vendor, sessionId: row.session.id };
}

export async function deleteVendorSession(token: string) {
  await db.delete(vendorSessions).where(eq(vendorSessions.tokenHash, hashToken(token)));
}

/** Logs the vendor out everywhere, except (optionally) the current session. */
export async function deleteOtherVendorSessions(vendorId: string, keepSessionId?: string) {
  await db.delete(vendorSessions).where(keepSessionId ? and(eq(vendorSessions.vendorId, vendorId), ne(vendorSessions.id, keepSessionId)) : eq(vendorSessions.vendorId, vendorId));
}

export async function setVendorPassword(vendorId: string, password: string) {
  await db.update(vendors).set({ passwordHash: await bcrypt.hash(password, 12), updatedAt: new Date() }).where(eq(vendors.id, vendorId));
}
