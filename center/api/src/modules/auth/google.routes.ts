/**
 * "Continue with Google" (OpenID Connect, code flow with PKCE).
 * An active team member with the same email is logged in. Anyone else only creates a request
 * that an admin has to approve, exactly like the sign-up form.
 */
import { createHash, randomBytes } from "node:crypto";
import { Router, type CookieOptions } from "express";
import { limiter } from "../../lib/rateLimits.js";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/client.js";
import { staffUsers } from "../../db/schema.js";
import { env, isProd } from "../../lib/env.js";
import { logger } from "../../lib/logger.js";
import { requestAccount, tellAdmins } from "./account.service.js";
import { createSession, deleteSession, SESSION_COOKIE } from "./auth.service.js";

const FLOW_COOKIE = "gc_google_flow";
const cookieOptions: CookieOptions = { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" };

const random = () => randomBytes(32).toString("base64url");
const redirectUri = () => `${env.CENTER_WEB_ORIGIN}/api/auth/staff/google/callback`;
/** Only a page on this site (blocks ?next=https://evil.com). */
const safeNext = (next: unknown) => (typeof next === "string" && /^\/(?![\/\\])/.test(next) ? next : "/");
/** Back to the login page, which explains what happened. */
const toLogin = (why: "off" | "failed" | "disabled") => `${env.CENTER_WEB_ORIGIN}/login?google=${why}`;

const flowSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), next: z.string() });
const claimsSchema = z.object({
  iss: z.enum(["https://accounts.google.com", "accounts.google.com"]),
  aud: z.string(),
  exp: z.number(),
  nonce: z.string(),
  email: z.email(),
  email_verified: z.literal(true),
  name: z.string().optional(),
});

/**
 * Swaps the code for the person's verified details. The ID token comes straight from Google over HTTPS
 * in reply to our secret, so its signature doesn't need checking again; its contents still do.
 */
async function readGoogleUser(code: string, flow: z.infer<typeof flowSchema>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
      code_verifier: flow.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { id_token?: string; error?: string };
  if (!res.ok || !body.id_token) throw new Error(`Google refused the sign-in: ${body.error ?? res.status}`);
  const claims = claimsSchema.parse(JSON.parse(Buffer.from(body.id_token.split(".")[1] ?? "", "base64url").toString()));
  if (claims.aud !== env.GOOGLE_CLIENT_ID || claims.nonce !== flow.nonce || claims.exp * 1000 < Date.now()) {
    throw new Error("The Google sign-in token doesn't match this request");
  }
  return { email: claims.email.toLowerCase(), name: claims.name ?? "" };
}

export const googleRouter = Router();
googleRouter.use(limiter({ windowMinutes: 15, limit: 30, message: "Too many sign-in tries. Try again in 15 minutes." }));

googleRouter.get("/", (req, res) => {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return res.redirect(toLogin("off"));
  const flow = { state: random(), nonce: random(), verifier: random(), next: safeNext(req.query.next) };
  res.cookie(FLOW_COOKIE, JSON.stringify(flow), { ...cookieOptions, maxAge: 10 * 60_000 });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

googleRouter.get("/callback", async (req, res) => {
  res.clearCookie(FLOW_COOKIE, cookieOptions);
  try {
    // the state must match the cookie, so nobody can log a visitor into someone else's account
    const flow = flowSchema.parse(JSON.parse(String(req.cookies?.[FLOW_COOKIE] ?? "null")));
    const { code, state } = req.query;
    if (typeof code !== "string" || state !== flow.state) return res.redirect(toLogin("failed"));
    const google = await readGoogleUser(code, flow);

    const find = () => db.query.staffUsers.findFirst({ where: sql`lower(${staffUsers.email}) = ${google.email}` });
    let user = await find();
    if (!user) {
      // new here: Google has proved the address, so the account is created switched on (no password yet; "Forgot password" can set one)
      const name = google.name.trim().slice(0, 80);
      await requestAccount({ name: name.length >= 2 ? name : google.email.slice(0, 80), email: google.email, password: random() }, { verified: true });
      user = await find();
      if (!user) return res.redirect(toLogin("failed"));
    } else if (user.pendingApproval) {
      // signed up with the email form earlier but never confirmed: Google confirms it. The password typed then is thrown away.
      await db
        .update(staffUsers)
        .set({ isActive: true, pendingApproval: false, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), ...(user.emailVerifiedAt ? {} : { passwordHash: await bcrypt.hash(random(), 12) }) })
        .where(eq(staffUsers.id, user.id));
      tellAdmins(user);
      user = await find();
      if (!user) return res.redirect(toLogin("failed"));
    }
    // switched off by an admin
    if (!user.isActive) return res.redirect(toLogin("disabled"));

    // someone else was logged in on this browser: end their session, don't just overwrite the cookie
    const earlier: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof earlier === "string") await deleteSession(earlier);
    const { token, expiresAt } = await createSession(user.id, { ip: req.ip, userAgent: req.get("user-agent") });
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
    res.redirect(`${env.CENTER_WEB_ORIGIN}${flow.next}`);
  } catch (err) {
    logger.warn({ reason: err instanceof Error ? err.message : "unknown" }, "Google sign-in failed");
    res.redirect(toLogin("failed"));
  }
});
