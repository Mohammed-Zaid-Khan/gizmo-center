import { Router, type CookieOptions } from "express";
import { rateLimit } from "express-rate-limit";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signupSchema,
  staffLoginSchema,
  verifyEmailSchema,
  type SignupInput,
  type StaffLoginInput,
} from "@gizmocare/shared";
import { isProd } from "../../lib/env.js";
import { unauthorized } from "../../lib/errors.js";
import { requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { createAccount, resetPassword, sendResetLink, verifyEmail } from "./account.service.js";
import { googleRouter } from "./google.routes.js";
import { createSession, deleteSession, SESSION_COOKIE, toMe, verifyStaffLogin } from "./auth.service.js";

export const authRouter = Router();

const cookieOptions: CookieOptions = {
  httpOnly: true, // page scripts can't read it
  secure: isProd, // HTTPS only in production
  sameSite: "lax",
  path: "/",
};

// production: 10 login tries per 15 minutes per IP. Local development: 7 per second, so testing never locks you out.
const loginLimiter = rateLimit({
  windowMs: isProd ? 15 * 60 * 1000 : 1000,
  limit: isProd ? 10 : 7,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "TOO_MANY_ATTEMPTS", message: "Too many login attempts. Try again in 15 minutes." } },
});

authRouter.post("/staff/login", loginLimiter, validate({ body: staffLoginSchema }), async (req, res) => {
  const { email, password } = res.locals.body as StaffLoginInput;
  const user = await verifyStaffLogin(email, password);
  if (!user) throw unauthorized("Email or password is wrong");
  // someone else was logged in on this browser: end their session, don't just overwrite the cookie
  const earlier: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof earlier === "string") await deleteSession(earlier);
  const { token, expiresAt } = await createSession(user.id, { ip: req.ip, userAgent: req.get("user-agent") });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
  res.json({ staff: toMe(user) });
});

// sign-up and password forms: 10 sends per 15 minutes per IP
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "TOO_MANY_ATTEMPTS", message: "Too many tries. Please wait 15 minutes." } },
});

/** POST /auth/staff/signup — create the account and log in at once (no confirmation email for now). */
authRouter.post("/staff/signup", accountLimiter, validate({ body: signupSchema }), async (req, res) => {
  const user = await createAccount(res.locals.body as SignupInput);
  const earlier: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof earlier === "string") await deleteSession(earlier);
  const { token, expiresAt } = await createSession(user.id, { ip: req.ip, userAgent: req.get("user-agent") });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
  res.status(201).json({ staff: toMe(user) });
});

authRouter.post("/staff/verify-email", accountLimiter, validate({ body: verifyEmailSchema }), async (_req, res) => {
  await verifyEmail((res.locals.body as { token: string }).token);
  res.json({ ok: true });
});

authRouter.post("/staff/forgot-password", accountLimiter, validate({ body: forgotPasswordSchema }), async (_req, res) => {
  await sendResetLink((res.locals.body as { email: string }).email);
  res.status(202).json({ received: true });
});

authRouter.post("/staff/reset-password", accountLimiter, validate({ body: resetPasswordSchema }), async (_req, res) => {
  const { token, password } = res.locals.body as { token: string; password: string };
  await resetPassword(token, password);
  res.json({ ok: true });
});

authRouter.use("/staff/google", googleRouter);

authRouter.post("/staff/logout", async (req, res) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") await deleteSession(token);
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.json({ ok: true });
});

authRouter.get("/staff/me", requireStaff, (_req, res) => {
  res.json({ staff: res.locals.staff });
});
