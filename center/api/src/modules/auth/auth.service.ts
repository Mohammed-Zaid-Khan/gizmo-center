import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { StaffMe } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { staffSessions, staffUsers } from "../../db/schema.js";
import { env } from "../../lib/env.js";
import { forbidden } from "../../lib/errors.js";

export const SESSION_COOKIE = "gc_staff_session";

// Used when the email doesn't exist, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const toMe = (u: typeof staffUsers.$inferSelect): StaffMe => ({ id: u.id, name: u.name, email: u.email, role: u.role });

/** Returns the staff user if the email + password are right and the account is active. */
export async function verifyStaffLogin(email: string, password: string) {
  const user = await db.query.staffUsers.findFirst({ where: sql`lower(${staffUsers.email}) = ${email.toLowerCase()}` });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return null;
  // only someone who knows the password learns that the account is waiting
  if (user.pendingApproval && !user.emailVerifiedAt) throw forbidden("Confirm your email first: open the link we sent you.");
  if (user.pendingApproval) throw forbidden("Confirm your email first: open the link we sent you.");
  if (!user.isActive) return null;
  return user;
}

/** Creates a session and returns the raw token for the cookie. Only the token's hash is saved. */
export async function createSession(staffId: string, meta: { ip?: string; userAgent?: string }) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + env.SESSION_DAYS * 86_400_000);
  await db.insert(staffSessions).values({
    staffId,
    tokenHash: hashToken(token),
    expiresAt,
    ip: meta.ip,
    userAgent: meta.userAgent?.slice(0, 300),
  });
  await db.update(staffUsers).set({ lastLoginAt: new Date() }).where(eq(staffUsers.id, staffId));
  // tidy up this user's expired sessions
  await db.delete(staffSessions).where(and(eq(staffSessions.staffId, staffId), lt(staffSessions.expiresAt, new Date())));
  return { token, expiresAt };
}

/** Looks up the logged-in staff user from a cookie token. */
export async function getStaffBySessionToken(token: string): Promise<StaffMe | null> {
  const rows = await db
    .select({ user: staffUsers })
    .from(staffSessions)
    .innerJoin(staffUsers, eq(staffSessions.staffId, staffUsers.id))
    .where(and(eq(staffSessions.tokenHash, hashToken(token)), gt(staffSessions.expiresAt, new Date())))
    .limit(1);
  const user = rows[0]?.user;
  if (!user || !user.isActive) return null;
  return toMe(user);
}

export async function deleteSession(token: string) {
  await db.delete(staffSessions).where(eq(staffSessions.tokenHash, hashToken(token)));
}

export { toMe };
