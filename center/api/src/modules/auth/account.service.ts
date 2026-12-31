/**
 * Create account and forgotten password. No admin approval and, for now, no email confirmation: anyone who
 * creates an account (with a password or with Google) is in at once. Center is for admins only, so everyone joins as Admin; another admin can switch
 * the account off in Settings → Team, and gets an email when someone joins.
 */
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, count, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { SignupInput } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { emailVerifications, passwordResets, staffSessions, staffUsers } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { env } from "../../lib/env.js";
import { badRequest, conflict } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { sendMail } from "../../lib/mail.js";
import { notifyLive } from "../live/live.js";

const RESET_MINUTES = 30;
const MAX_PENDING = 50; // stops a script filling the team list
const MAX_LINKS = 3; // unopened confirmation emails per address
const VERIFY_MS = 24 * 60 * 60_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const byEmail = (email: string) => sql`lower(${staffUsers.email}) = ${email.toLowerCase()}`;

/**
 * Says nothing about whether the email is already used, so nobody can probe for staff addresses.
 * `verified` is for Google, which has already proved the person owns the address.
 */
export async function requestAccount({ name, email, password }: SignupInput, { verified = false } = {}) {
  const passwordHash = await bcrypt.hash(password, 12);
  // requests never confirmed are dropped, so they can't fill the list or hold on to an address
  await db
    .delete(staffUsers)
    .where(and(eq(staffUsers.pendingApproval, true), isNull(staffUsers.emailVerifiedAt), lt(staffUsers.createdAt, new Date(Date.now() - VERIFY_MS))));

  const existing = await db.query.staffUsers.findFirst({ where: byEmail(email) });
  if (existing) {
    // signing up again before confirming sends a fresh link; anything else is left alone
    if (!verified && existing.pendingApproval && !existing.emailVerifiedAt) await sendVerifyLink(existing, passwordHash);
    return;
  }
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(staffUsers).where(eq(staffUsers.pendingApproval, true));
  if (n >= MAX_PENDING) return;
  const [user] = await db
    .insert(staffUsers)
    .values({ name, email, passwordHash, role: "ADMIN", isActive: verified, pendingApproval: !verified, emailVerifiedAt: verified ? new Date() : null })
    .onConflictDoNothing()
    .returning();
  if (!user) return;
  await audit(db, { staffId: undefined, entity: "staff", entityId: user.id, action: "signup" });
  await notifyLive({ kind: "staff", staffId: user.id });
  if (verified) tellAdmins(user);
  else await sendVerifyLink(user, passwordHash);
}

/**
 * Create account with a password: the account is active straight away (no confirmation email yet) and the
 * caller logs the person in. An address that is already a team account is refused; one left over from the
 * old confirm-by-email flow, never confirmed, is taken over.
 */
export async function createAccount({ name, email, password }: SignupInput) {
  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await db.query.staffUsers.findFirst({ where: byEmail(email) });
  if (existing && !(existing.pendingApproval && !existing.emailVerifiedAt)) {
    throw conflict("An account with this email already exists. Log in, or use Forgot password.");
  }
  const values = { name, passwordHash, role: "ADMIN" as const, isActive: true, pendingApproval: false, emailVerifiedAt: new Date() };
  const [user] = existing
    ? await db.update(staffUsers).set(values).where(eq(staffUsers.id, existing.id)).returning()
    : await db.insert(staffUsers).values({ ...values, email }).onConflictDoNothing().returning();
  if (!user) throw conflict("An account with this email already exists. Log in, or use Forgot password.");
  await db.delete(emailVerifications).where(eq(emailVerifications.staffId, user.id));
  await audit(db, { staffId: user.id, entity: "staff", entityId: user.id, action: "signup" });
  await notifyLive({ kind: "staff", staffId: user.id });
  tellAdmins(user);
  return user;
}

/** Emails ADMIN_NOTIFICATION_EMAILS that someone joined the team. */
export function tellAdmins(user: { name: string; email: string }) {
  for (const to of env.ADMIN_NOTIFICATION_EMAILS.split(",").map((a) => a.trim()).filter(Boolean)) {
    void sendMail({
      to,
      subject: "GizmoCare Center: a new team member joined",
      text: `${user.name} (${user.email}) joined GizmoCare Center as an Ops agent.\n\nIf you don't know them, switch the account off in Settings → Team:\n${env.CENTER_WEB_ORIGIN}/settings?tab=team`,
    }).catch((err) => logger.error({ err }, "Could not send the admin notification email"));
  }
}

async function sendVerifyLink(user: { id: string; name: string; email: string }, passwordHash: string) {
  const token = randomBytes(32).toString("base64url");
  // a few links may be open at once, never a pile of them
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(emailVerifications).where(eq(emailVerifications.staffId, user.id));
  if (n >= MAX_LINKS) return;
  await db.insert(emailVerifications).values({ staffId: user.id, tokenHash: hashToken(token), passwordHash, expiresAt: new Date(Date.now() + VERIFY_MS) });
  const link = `${env.CENTER_WEB_ORIGIN}/verify-email#${token}`;
  void sendMail({
    to: user.email,
    subject: "Confirm your email for GizmoCare Center",
    text: `Hi ${user.name},\n\nOpen this link to confirm your email. It works for 24 hours.\n\n${link}\n\nAfter that you can log in.\n\nIf you didn't ask for an account, ignore this email.`,
  }).catch((err) => logger.error({ err }, "Could not send the confirmation email"));
}

export async function verifyEmail(token: string) {
  const staffId = await db.transaction(async (tx) => {
    const [link] = await tx
      .select()
      .from(emailVerifications)
      .where(and(eq(emailVerifications.tokenHash, hashToken(token)), gt(emailVerifications.expiresAt, new Date())))
      .for("update");
    if (!link) throw badRequest("This link has expired or was already used. Create the account again to get a new one.");
    // a confirmed address is all it takes: the account is switched on (unless an admin already switched it off)
    await tx.update(staffUsers).set({ passwordHash: link.passwordHash, emailVerifiedAt: new Date() }).where(eq(staffUsers.id, link.staffId));
    await tx.update(staffUsers).set({ isActive: true, pendingApproval: false }).where(and(eq(staffUsers.id, link.staffId), eq(staffUsers.pendingApproval, true)));
    await tx.delete(emailVerifications).where(eq(emailVerifications.staffId, link.staffId));
    await audit(tx, { staffId: link.staffId, entity: "staff", entityId: link.staffId, action: "email_verified" });
    return link.staffId;
  });
  const user = await db.query.staffUsers.findFirst({ where: eq(staffUsers.id, staffId) });
  if (user?.isActive) tellAdmins(user);
  await notifyLive({ kind: "staff", staffId });
}

/** Emails a reset link if the address belongs to an active team member. */
export async function sendResetLink(email: string) {
  const user = await db.query.staffUsers.findFirst({ where: byEmail(email) });
  if (!user || !user.isActive) return;
  const token = randomBytes(32).toString("base64url");
  await db.insert(passwordResets).values({ staffId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) });
  // after "#", so the token never reaches a server log
  const link = `${env.CENTER_WEB_ORIGIN}/reset-password#${token}`;
  // not awaited: a slow mail server must not reveal that the address exists
  void sendMail({
    to: user.email,
    subject: "Reset your GizmoCare Center password",
    text: `Hi ${user.name},\n\nOpen this link to choose a new password. It works once, for ${RESET_MINUTES} minutes.\n\n${link}\n\nIf you didn't ask for this, ignore this email.`,
  }).catch((err) => logger.error({ err }, "Could not send the password reset email"));
}

export async function resetPassword(token: string, password: string) {
  const passwordHash = await bcrypt.hash(password, 12);
  await db.transaction(async (tx) => {
    const [reset] = await tx
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(and(eq(passwordResets.tokenHash, hashToken(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .returning();
    if (!reset) throw badRequest("This reset link has expired or was already used. Ask for a new one.");
    await tx.update(staffUsers).set({ passwordHash }).where(eq(staffUsers.id, reset.staffId));
    // the other links and every logged-in device stop working
    await tx.delete(passwordResets).where(eq(passwordResets.staffId, reset.staffId));
    await tx.delete(staffSessions).where(eq(staffSessions.staffId, reset.staffId));
    await audit(tx, { staffId: reset.staffId, entity: "staff", entityId: reset.staffId, action: "password_reset_by_email" });
  });
}
