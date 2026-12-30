import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import type { CustomerMe } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { customers, customerSessions } from "../../db/schema.js";
import { env } from "../../lib/env.js";

/**
 * Customer website logins. A session belongs to a verified phone number (SMS code), not to a customer row:
 * anyone may log in to book, and the customer row is made with their first booking.
 */
export const CUSTOMER_COOKIE = "gc_customer_session";
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const HOUR = 3_600_000;
const sessionLength = () => env.CUSTOMER_SESSION_DAYS * 86_400_000;

export async function createCustomerSession(phone: string, meta: { ip?: string; userAgent?: string }) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + sessionLength());
  await db.insert(customerSessions).values({ phone, tokenHash: hashToken(token), expiresAt, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) });
  await db.delete(customerSessions).where(and(eq(customerSessions.phone, phone), lt(customerSessions.expiresAt, new Date())));
  return { token, expiresAt };
}

/** The phone number for a session token, or null. Sessions slide like vendor sessions. */
export async function getCustomerPhoneBySessionToken(token: string): Promise<string | null> {
  const [row] = await db
    .select()
    .from(customerSessions)
    .where(and(eq(customerSessions.tokenHash, hashToken(token)), gt(customerSessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  if (Date.now() - row.lastSeenAt.getTime() > HOUR) {
    await db
      .update(customerSessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + sessionLength()) })
      .where(eq(customerSessions.id, row.id));
  }
  return row.phone;
}

export async function deleteCustomerSession(token: string) {
  await db.delete(customerSessions).where(eq(customerSessions.tokenHash, hashToken(token)));
}

export async function findCustomerByPhone(phone: string) {
  return (await db.select().from(customers).where(eq(customers.phone, phone)).limit(1))[0] ?? null;
}

export async function customerMe(phone: string): Promise<CustomerMe> {
  const c = await findCustomerByPhone(phone);
  return { phone, name: c?.name ?? null, email: c?.email ?? null };
}
