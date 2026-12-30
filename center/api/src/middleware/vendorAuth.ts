import type { RequestHandler } from "express";
import type { VendorMe } from "@gizmocare/shared";
import { forbidden, unauthorized } from "../lib/errors.js";
import { getVendorBySessionToken, toVendorMe, VENDOR_COOKIE } from "../modules/vendor-auth/vendor-auth.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      vendor?: VendorMe;
      vendorSessionId?: string;
    }
  }
}

/** The vendor web app sends a cookie; the mobile app sends "Authorization: Bearer <token>". */
export function vendorTokenFrom(req: Parameters<RequestHandler>[0]): string | null {
  const auth = req.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  const c: unknown = req.cookies?.[VENDOR_COOKIE];
  return typeof c === "string" ? c : null;
}

/** Only logged-in vendors can pass. Staff cookies don't count here, and vendor tokens don't work on staff routes. */
export const requireVendor: RequestHandler = async (req, res, next) => {
  const token = vendorTokenFrom(req);
  if (!token || token.length < 20) throw unauthorized();
  const found = await getVendorBySessionToken(token);
  if (!found) throw unauthorized("Your session has ended. Please log in again.");
  res.locals.vendor = toVendorMe(found.vendor);
  res.locals.vendorSessionId = found.sessionId;
  next();
};

/** Use after requireVendor, for anything that handles jobs or customers. */
export const requireApprovedVendor: RequestHandler = (_req, res, next) => {
  const v = res.locals.vendor;
  if (!v) throw unauthorized();
  if (v.status !== "APPROVED") throw forbidden(v.status === "SUSPENDED" ? "Your account is paused. Please call GizmoCare." : "Your account is waiting for approval.");
  next();
};
