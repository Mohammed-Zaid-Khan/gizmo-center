import express, { Router, type CookieOptions, type Request, type Response } from "express";
import { limiter } from "../../lib/rateLimits.js";
import { and, eq, sql } from "drizzle-orm";
import {
  DOCUMENT_KINDS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_TYPES,
  OTP_RESEND_SECONDS,
  vendorSignupOtpSchema,
  vendorSignupSchema,
  type DocumentKind,
  type SignupOptions,
  type VendorSignupInput,
  vendorOtpRequestSchema,
  vendorOtpVerifySchema,
  vendorPasswordLoginSchema,
  vendorPrefsSchema,
  vendorSetPasswordSchema,
  vendorPhoneChangeSchema,
  vendorPhoneOtpSchema,
  vendorResetOtpSchema,
  vendorResetPasswordSchema,
  vendorSignupCheckSchema,
  VENDOR_AVATAR_MAX_BYTES,
  VENDOR_AVATAR_TYPES,
  type VendorResetPasswordInput,
  type VendorClient,
  type VendorHome,
  type VendorOtpVerifyInput,
  type VendorPasswordLoginInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { areas, plans, pointsLedger, services, vendorAreas, vendorPushTokens, vendors, vendorServices, vendorSubscriptions } from "../../db/schema.js";
import { assertAreasExist, assertServicesExist } from "../../lib/checks.js";
import { listDocuments, readDocumentFile, saveDocument } from "../documents/documents.service.js";
import { notifyLive } from "../live/live.js";
import { countActiveJobs } from "../vendor-jobs/vendor-jobs.routes.js";
import { getSettings } from "../../lib/settings.js";
import { sendPrivateFile, sniffType, stripMetadata } from "../../lib/files.js";
import { storage } from "../../lib/storage.js";
import { audit } from "../../lib/audit.js";
import { env, isProd } from "../../lib/env.js";
import { AppError, badRequest, conflict, notFound, unauthorized } from "../../lib/errors.js";
import { getBalance } from "../../lib/points.js";
import { requireVendor, vendorTokenFrom } from "../../middleware/vendorAuth.js";
import { validate } from "../../middleware/validate.js";
import { checkOtp, issueOtp } from "./otp.service.js";
import {
  createVendorSession,
  deleteOtherVendorSessions,
  deleteVendorSession,
  findVendorByPhone,
  setVendorPassword,
  toVendorMe,
  VENDOR_COOKIE,
  verifyVendorPassword,
} from "./vendor-auth.service.js";

const cookieOptions: CookieOptions = { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" };

// tests send many codes from one address; the per-number limits (otp.service) still apply there
const sendLimiter = limiter({ windowMinutes: 15, limit: 20, testLimit: 100, message: "Too many code requests from this network. Try again in 15 minutes." });
const loginLimiter = limiter({ windowMinutes: 15, limit: 20, testLimit: 100, message: "Too many login attempts. Try again in 15 minutes." });

const rejectedMessage = "Your application wasn't approved, so this account can't log in. Please call GizmoCare if you think this is a mistake.";

/** Web gets an httpOnly cookie; the mobile app gets the token once, to keep in secure storage. */
async function startSession(req: Request, res: Response, vendor: typeof vendors.$inferSelect, client: VendorClient, how: "otp" | "password") {
  const { token, expiresAt } = await createVendorSession(vendor.id, client, { ip: req.ip, userAgent: req.get("user-agent") });
  await audit(db, { vendorId: vendor.id, entity: "vendor", entityId: vendor.id, action: "vendor_login", data: { how, client } });
  if (client === "web") {
    // someone else was logged in on this browser: end their session, don't just overwrite the cookie
    const earlier: unknown = req.cookies?.[VENDOR_COOKIE];
    if (typeof earlier === "string") await deleteVendorSession(earlier);
    res.cookie(VENDOR_COOKIE, token, { ...cookieOptions, expires: expiresAt });
    res.json({ vendor: toVendorMe(vendor) });
  } else {
    res.json({ vendor: toVendorMe(vendor), token, expiresAt: expiresAt.toISOString() });
  }
}

/* ---------- /vendor-auth: logging in ---------- */

export const vendorAuthRouter = Router();

vendorAuthRouter.post("/otp", sendLimiter, validate({ body: vendorOtpRequestSchema }), async (req, res) => {
  const { phone } = res.locals.body as { phone: string };
  const vendor = await findVendorByPhone(phone);
  // A friendly answer beats a silent wait for an SMS that never comes (decision 21 Dec 2026).
  if (!vendor) throw notFound("This number isn't registered with GizmoCare. Check the number, or sign up as a partner.");
  if (vendor.status === "REJECTED") throw new AppError(403, "REJECTED", rejectedMessage);
  await issueOtp(phone, "VENDOR_LOGIN", req.ip);
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

vendorAuthRouter.post("/verify", loginLimiter, validate({ body: vendorOtpVerifySchema }), async (req, res) => {
  const { phone, code, client } = res.locals.body as VendorOtpVerifyInput;
  const ok = await checkOtp(phone, "VENDOR_LOGIN", code);
  if (!ok) throw unauthorized("That code is wrong or has expired. Check the SMS, or ask for a new code.");
  const vendor = await findVendorByPhone(phone);
  if (!vendor) throw unauthorized();
  if (vendor.status === "REJECTED") throw new AppError(403, "REJECTED", rejectedMessage);
  await startSession(req, res, vendor, client, "otp");
});

vendorAuthRouter.post("/password", loginLimiter, validate({ body: vendorPasswordLoginSchema }), async (req, res) => {
  const { phone, password, client } = res.locals.body as VendorPasswordLoginInput;
  const vendor = await verifyVendorPassword(phone, password);
  if (!vendor) throw unauthorized("Mobile number or password is wrong. If you forgot it, tap 'Forgot password?'.");
  if (vendor.status === "REJECTED") throw new AppError(403, "REJECTED", rejectedMessage);
  await startSession(req, res, vendor, client, "password");
});

vendorAuthRouter.post("/logout", async (req, res) => {
  const token = vendorTokenFrom(req);
  if (token) await deleteVendorSession(token);
  res.clearCookie(VENDOR_COOKIE, cookieOptions);
  res.json({ ok: true });
});

/* ---------- sign-up (vendor Step 2) ---------- */

/** Services and areas a new vendor can pick (switched-on ones only). Public: needed before there's an account. */
vendorAuthRouter.get("/options", async (_req, res) => {
  const [svc, ars] = await Promise.all([
    db.select({ id: services.id, name: services.name }).from(services).where(eq(services.isActive, true)).orderBy(services.name),
    db.select({ id: areas.id, name: areas.name, pincode: areas.pincode }).from(areas).where(eq(areas.isActive, true)).orderBy(areas.name),
  ]);
  const options: SignupOptions = { services: svc, areas: ars };
  res.json({ options });
});

vendorAuthRouter.post("/signup/otp", sendLimiter, validate({ body: vendorSignupOtpSchema }), async (req, res) => {
  const { phone } = res.locals.body as { phone: string };
  if (await findVendorByPhone(phone)) throw conflict("This number is already registered. Log in instead.");
  await issueOtp(phone, "VENDOR_SIGNUP", req.ip);
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

const wrongCode = "That code is wrong or has expired. Check the message, or ask for a new code.";
const wrongCodeError = () => new AppError(401, "UNAUTHORIZED", wrongCode, { code: ["That code is wrong or has expired."] });

/** Checks the sign-up code straight after the number is entered, before the long form. The code stays valid until the account is made. */
vendorAuthRouter.post("/signup/check", loginLimiter, validate({ body: vendorSignupCheckSchema }), async (_req, res) => {
  const { phone, code } = res.locals.body as { phone: string; code: string };
  if (!(await checkOtp(phone, "VENDOR_SIGNUP", code, { keep: true }))) throw wrongCodeError();
  res.json({ ok: true });
});

/* ---------- forgot password ---------- */

vendorAuthRouter.post("/reset/otp", sendLimiter, validate({ body: vendorResetOtpSchema }), async (req, res) => {
  const { phone } = res.locals.body as { phone: string };
  const vendor = await findVendorByPhone(phone);
  if (!vendor) throw notFound("This number isn't registered with GizmoCare. Check the number, or sign up as a partner.");
  if (vendor.status === "REJECTED") throw new AppError(403, "REJECTED", rejectedMessage);
  await issueOtp(phone, "VENDOR_RESET", req.ip);
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

/** The code and a new password: saves it, logs out every other phone and logs this one in. */
vendorAuthRouter.post("/reset", loginLimiter, validate({ body: vendorResetPasswordSchema }), async (req, res) => {
  const { phone, code, password, client } = res.locals.body as VendorResetPasswordInput;
  const vendor = await findVendorByPhone(phone);
  if (!vendor || !(await checkOtp(phone, "VENDOR_RESET", code))) throw wrongCodeError();
  if (vendor.status === "REJECTED") throw new AppError(403, "REJECTED", rejectedMessage);
  await setVendorPassword(vendor.id, password);
  await deleteOtherVendorSessions(vendor.id);
  await audit(db, { vendorId: vendor.id, entity: "vendor", entityId: vendor.id, action: "vendor_password_reset", data: {} });
  await startSession(req, res, (await findVendorByPhone(phone))!, client, "otp");
});

/** Checks the code, creates the vendor (PENDING, source APP) and logs them in, so they can upload documents. */
vendorAuthRouter.post("/signup", loginLimiter, validate({ body: vendorSignupSchema }), async (req, res) => {
  const input = res.locals.body as VendorSignupInput;
  const serviceIds = await assertServicesExist(db, input.serviceIds, true);
  const areaIds = await assertAreasExist(db, input.areaIds, true);
  if (await findVendorByPhone(input.phone)) throw conflict("This number is already registered. Log in instead.");
  if (!(await checkOtp(input.phone, "VENDOR_SIGNUP", input.code))) throw new AppError(401, "UNAUTHORIZED", "That code is wrong or has expired. Check the SMS, or ask for a new code.", { code: ["That code is wrong or has expired."] });
  const vendor = await db.transaction(async (tx) => {
    const [v] = await tx
      .insert(vendors)
      .values({ businessName: input.businessName, ownerName: input.ownerName, phone: input.phone, email: input.email, gstin: input.gstin, type: input.type, status: "PENDING", source: "APP" })
      .onConflictDoNothing()
      .returning();
    if (!v) throw conflict("This number is already registered. Log in instead.");
    await tx.insert(vendorServices).values(serviceIds.map((serviceId) => ({ vendorId: v.id, serviceId })));
    await tx.insert(vendorAreas).values(areaIds.map((areaId) => ({ vendorId: v.id, areaId })));
    await audit(tx, { vendorId: v.id, entity: "vendor", entityId: v.id, action: "vendor_signup", data: { serviceIds, areaIds } });
    return v;
  });
  await notifyLive({ kind: "vendor", vendorId: vendor.id });
  res.status(201);
  await startSession(req, res, vendor, input.client, "otp");
});

/* ---------- /vendor: the logged-in vendor ---------- */

export const vendorMeRouter = Router();
vendorMeRouter.use(requireVendor);

vendorMeRouter.get("/me", (_req, res) => {
  res.json({ vendor: res.locals.vendor });
});

vendorMeRouter.get("/home", async (_req, res) => {
  const me = res.locals.vendor!;
  // one round of queries at once: the database is far away, so each extra round adds about a quarter second
  const [balance, plan, svc, ars, documents, row, activeJobs, settings, used] = await Promise.all([
    getBalance(db, me.id),
    db
      .select({ name: plans.name, startsAt: vendorSubscriptions.startsAt, endsAt: vendorSubscriptions.endsAt })
      .from(vendorSubscriptions)
      .innerJoin(plans, eq(plans.id, vendorSubscriptions.planId))
      .where(and(eq(vendorSubscriptions.vendorId, me.id), eq(vendorSubscriptions.status, "ACTIVE")))
      .limit(1),
    db.select({ name: services.name }).from(vendorServices).innerJoin(services, eq(services.id, vendorServices.serviceId)).where(eq(vendorServices.vendorId, me.id)).orderBy(services.name),
    db.select({ name: areas.name }).from(vendorAreas).innerJoin(areas, eq(areas.id, vendorAreas.areaId)).where(eq(vendorAreas.vendorId, me.id)).orderBy(areas.name),
    listDocuments(me.id),
    db.select({ source: vendors.source }).from(vendors).where(eq(vendors.id, me.id)),
    countActiveJobs(me.id),
    getSettings(),
    // credits spent on leads since the active plan started (lead charges are negative changes; no plan → 0)
    db
      .select({ n: sql<number>`coalesce(-sum(${pointsLedger.change}), 0)::int` })
      .from(pointsLedger)
      .where(
        and(
          eq(pointsLedger.vendorId, me.id),
          eq(pointsLedger.reason, "LEAD_TRANSFER"),
          sql`${pointsLedger.createdAt} >= (select ${vendorSubscriptions.startsAt} from ${vendorSubscriptions} where ${vendorSubscriptions.vendorId} = ${me.id} and ${vendorSubscriptions.status} = 'ACTIVE' limit 1)`,
        ),
      ),
  ]);
  const { supportPhone } = settings;
  const home: VendorHome = {
    vendor: me,
    source: row[0]!.source,
    documents,
    pointsBalance: balance,
    activePlan: plan[0] ? { name: plan[0].name, startsAt: plan[0].startsAt.toISOString(), endsAt: plan[0].endsAt.toISOString(), pointsUsed: Math.max(0, used[0]?.n ?? 0) } : null,
    serviceNames: svc.map((s) => s.name),
    areaNames: ars.map((a) => a.name),
    activeJobs,
    supportPhone: supportPhone || null,
  };
  res.json({ home });
});

/** Set or change the password. Logs out every other device. */
vendorMeRouter.put("/password", validate({ body: vendorSetPasswordSchema }), async (_req, res) => {
  const me = res.locals.vendor!;
  await setVendorPassword(me.id, (res.locals.body as { password: string }).password);
  await deleteOtherVendorSessions(me.id, res.locals.vendorSessionId);
  await audit(db, { vendorId: me.id, entity: "vendor", entityId: me.id, action: "vendor_password_set", data: {} });
  res.json({ vendor: { ...me, hasPassword: true } });
});

vendorMeRouter.patch("/prefs", validate({ body: vendorPrefsSchema }), async (_req, res) => {
  const me = res.locals.vendor!;
  const { language } = res.locals.body as { language: string };
  await db.update(vendors).set({ language, updatedAt: new Date() }).where(eq(vendors.id, me.id));
  res.json({ vendor: { ...me, language } });
});

/* ---------- changing the mobile number ---------- */

vendorMeRouter.post("/phone/otp", sendLimiter, validate({ body: vendorPhoneOtpSchema }), async (req, res) => {
  const me = res.locals.vendor!;
  const { phone } = res.locals.body as { phone: string };
  if (phone === me.phone) throw conflict("This is already your number.");
  if (await findVendorByPhone(phone)) throw conflict("This number is already used by another GizmoCare account.");
  await issueOtp(phone, "VENDOR_PHONE", req.ip);
  res.json({ ok: true, resendAfterSeconds: OTP_RESEND_SECONDS });
});

/** The code sent to the new number proves it; then it becomes the login number. */
vendorMeRouter.post("/phone", loginLimiter, validate({ body: vendorPhoneChangeSchema }), async (_req, res) => {
  const me = res.locals.vendor!;
  const { phone, code } = res.locals.body as { phone: string; code: string };
  if (!(await checkOtp(phone, "VENDOR_PHONE", code))) throw wrongCodeError();
  if (await findVendorByPhone(phone)) throw conflict("This number is already used by another GizmoCare account.");
  await db.update(vendors).set({ phone, updatedAt: new Date() }).where(eq(vendors.id, me.id)); // a race with another account hits the unique index (409)
  await audit(db, { vendorId: me.id, entity: "vendor", entityId: me.id, action: "vendor_phone_changed", data: { fromLast4: me.phone.slice(-4), toLast4: phone.slice(-4) } });
  await notifyLive({ kind: "vendor", vendorId: me.id });
  res.json({ vendor: { ...me, phone } });
});

/* ---------- profile photo ---------- */

/** PUT /vendor/avatar — the picture itself is the body (JPG, PNG or WebP, 50 KB at most). Let through the JSON-only guard in app.ts. */
vendorMeRouter.put("/avatar", express.raw({ type: [...VENDOR_AVATAR_TYPES], limit: VENDOR_AVATAR_MAX_BYTES + 512 }), async (req, res) => {
  const me = res.locals.vendor!;
  const body: unknown = req.body;
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest("Choose a photo.");
  if (body.length > VENDOR_AVATAR_MAX_BYTES) throw new AppError(413, "TOO_LARGE", "The photo is too big. Use one under 50 KB.");
  const type = sniffType(body);
  if (!type || type === "application/pdf") throw badRequest("The photo must be a JPG, PNG or WebP picture.");
  const key = storage.newKey("vendor-avatars");
  await storage.put(key, stripMetadata(body, type));
  const [before] = await db.select({ key: vendors.avatarKey }).from(vendors).where(eq(vendors.id, me.id));
  const now = new Date();
  const [row] = await db.update(vendors).set({ avatarKey: key, avatarUpdatedAt: now, updatedAt: now }).where(eq(vendors.id, me.id)).returning();
  if (before?.key) await storage.remove(before.key).catch(() => undefined);
  res.json({ vendor: toVendorMe(row!) });
});

vendorMeRouter.get("/avatar", async (_req, res) => {
  const [row] = await db.select({ key: vendors.avatarKey }).from(vendors).where(eq(vendors.id, res.locals.vendor!.id));
  if (!row?.key) throw notFound("No profile photo.");
  const data = await storage.get(row.key);
  if (!data) throw notFound("No profile photo.");
  sendPrivateFile(res, data, sniffType(data) ?? "image/jpeg");
});

vendorMeRouter.delete("/avatar", async (_req, res) => {
  const me = res.locals.vendor!;
  const [before] = await db.select({ key: vendors.avatarKey }).from(vendors).where(eq(vendors.id, me.id));
  const [row] = await db.update(vendors).set({ avatarKey: null, avatarUpdatedAt: null, updatedAt: new Date() }).where(eq(vendors.id, me.id)).returning();
  if (before?.key) await storage.remove(before.key).catch(() => undefined);
  res.json({ vendor: toVendorMe(row!) });
});

/** "Log out of all devices" (e.g. a lost phone). */
vendorMeRouter.post("/logout-all", async (_req, res) => {
  await deleteOtherVendorSessions(res.locals.vendor!.id);
  await db.delete(vendorPushTokens).where(eq(vendorPushTokens.vendorId, res.locals.vendor!.id)); // and stop alerts on every phone
  res.clearCookie(VENDOR_COOKIE, cookieOptions);
  res.json({ ok: true });
});

/* ---------- documents (vendor Step 2) ---------- */

const kindParam = (req: Request): DocumentKind => {
  const k = String(req.params.kind ?? "");
  if (!(DOCUMENT_KINDS as readonly string[]).includes(k)) throw notFound();
  return k as DocumentKind;
};

vendorMeRouter.get("/documents", async (_req, res) => {
  res.json({ documents: await listDocuments(res.locals.vendor!.id) });
});

/**
 * PUT /vendor/documents/:kind — the file itself is the request body (Content-Type: image/jpeg, image/png, image/webp or application/pdf).
 * Not JSON, so the app-wide JSON-only guard lets exactly this route through (see app.ts); a browser on another site
 * can't send these types with our cookie without a CORS check we don't allow.
 */
vendorMeRouter.put("/documents/:kind", express.raw({ type: [...DOCUMENT_TYPES], limit: DOCUMENT_MAX_BYTES + 1024 }), async (req, res) => {
  const kind = kindParam(req);
  res.json({ documents: await saveDocument(res.locals.vendor!.id, kind, req.body) });
});

vendorMeRouter.get("/documents/:kind/file", async (req, res) => {
  const { data, contentType } = await readDocumentFile(res.locals.vendor!.id, kindParam(req));
  sendPrivateFile(res, data, contentType);
});



