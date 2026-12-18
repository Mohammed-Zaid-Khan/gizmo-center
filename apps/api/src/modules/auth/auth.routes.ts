import { Router, type CookieOptions } from "express";
import rateLimit from "express-rate-limit";
import { staffLoginSchema, type StaffLoginInput } from "@gizmocare/shared";
import { isProd } from "../../lib/env.js";
import { unauthorized } from "../../lib/errors.js";
import { requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { createSession, deleteSession, SESSION_COOKIE, toMe, verifyStaffLogin } from "./auth.service.js";

export const authRouter = Router();

const cookieOptions: CookieOptions = {
  httpOnly: true, // page scripts can't read it
  secure: isProd, // HTTPS only in production
  sameSite: "lax",
  path: "/",
};

// 10 login tries per 15 minutes per IP
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "TOO_MANY_ATTEMPTS", message: "Too many login attempts. Try again in 15 minutes." } },
});

authRouter.post("/staff/login", loginLimiter, validate({ body: staffLoginSchema }), async (req, res) => {
  const { email, password } = res.locals.body as StaffLoginInput;
  const user = await verifyStaffLogin(email, password);
  if (!user) throw unauthorized("Email or password is wrong");
  const { token, expiresAt } = await createSession(user.id, { ip: req.ip, userAgent: req.get("user-agent") });
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
  res.json({ staff: toMe(user) });
});

authRouter.post("/staff/logout", async (req, res) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") await deleteSession(token);
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.json({ ok: true });
});

authRouter.get("/staff/me", requireStaff, (_req, res) => {
  res.json({ staff: res.locals.staff });
});
