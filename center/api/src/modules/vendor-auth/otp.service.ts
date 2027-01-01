import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { OTP_LENGTH, OTP_MAX_ATTEMPTS, OTP_MAX_PER_HOUR, OTP_RESEND_SECONDS, OTP_TTL_MINUTES } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { otpCodes } from "../../db/schema.js";
import { env } from "../../lib/env.js";
import { AppError } from "../../lib/errors.js";
import { sendOtpSms } from "../../lib/sms.js";

export type OtpPurpose = "VENDOR_LOGIN" | "VENDOR_SIGNUP" | "VENDOR_RESET" | "VENDOR_PHONE" | "CUSTOMER_LOGIN";

/** Keyed hash: a leaked database alone can't be used to try all million codes. */
const hashCode = (phone: string, purpose: string, code: string) => createHmac("sha256", env.OTP_SECRET).update(`${purpose}:${phone}:${code}`).digest("hex");

const tooMany = (message: string, retryAfterSeconds: number) => new AppError(429, "TOO_MANY_CODES", message, { retryAfterSeconds });

/** Creates and sends a new code. Older unused codes for the same number stop working. */
export async function issueOtp(phone: string, purpose: OtpPurpose, ip?: string) {
  const recent = await db
    .select({ createdAt: otpCodes.createdAt })
    .from(otpCodes)
    .where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), gt(otpCodes.createdAt, sql`now() - interval '1 hour'`)))
    .orderBy(desc(otpCodes.createdAt));
  const last = recent[0];
  if (last) {
    const wait = OTP_RESEND_SECONDS - Math.floor((Date.now() - last.createdAt.getTime()) / 1000);
    if (wait > 0) throw tooMany(`Please wait ${wait} seconds before asking for another code.`, wait);
  }
  if (recent.length >= OTP_MAX_PER_HOUR) {
    const oldest = recent[recent.length - 1]!.createdAt.getTime();
    const wait = Math.max(60, Math.ceil((oldest + 3_600_000 - Date.now()) / 1000));
    throw tooMany(`Too many codes for this number. Try again in ${Math.ceil(wait / 60)} minutes.`, wait);
  }

  const code = String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
  await db.transaction(async (tx) => {
    await tx
      .update(otpCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt)));
    await tx.insert(otpCodes).values({ phone, purpose, codeHash: hashCode(phone, purpose, code), expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000), ip });
  });
  await sendOtpSms(phone, code);
}

/** True if the code is right. Each wrong guess counts; after OTP_MAX_ATTEMPTS the code is dead. A right code works once. */
export async function checkOtp(phone: string, purpose: OtpPurpose, code: string, opts: { keep?: boolean } = {}): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), eq(otpCodes.purpose, purpose), isNull(otpCodes.usedAt), gt(otpCodes.expiresAt, new Date())))
      .orderBy(desc(otpCodes.createdAt))
      .limit(1)
      .for("update");
    if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return false;
    const a = Buffer.from(row.codeHash, "hex");
    const b = Buffer.from(hashCode(phone, purpose, code), "hex");
    if (a.length === b.length && timingSafeEqual(a, b)) {
      if (opts.keep) return true; // only checking (sign-up checks the code before the form; creating the account uses it up)
      await tx.update(otpCodes).set({ usedAt: new Date() }).where(eq(otpCodes.id, row.id));
      return true;
    }
    await tx
      .update(otpCodes)
      .set({ attempts: row.attempts + 1 })
      .where(eq(otpCodes.id, row.id));
    return false;
  });
}

/** Removes codes older than a day (called by the background job). */
export async function cleanOldOtps() {
  await db.delete(otpCodes).where(sql`${otpCodes.createdAt} < now() - interval '1 day'`);
}
