import type { RequestHandler } from "express";
import type { StaffMe, StaffRole } from "@gizmocare/shared";
import { forbidden, unauthorized } from "../lib/errors.js";
import { getStaffBySessionToken, SESSION_COOKIE } from "../modules/auth/auth.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      staff?: StaffMe;
    }
  }
}

/** Only logged-in GizmoCare staff can pass. */
export const requireStaff: RequestHandler = async (req, res, next) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || token.length < 20) throw unauthorized();
  const staff = await getStaffBySessionToken(token);
  if (!staff) throw unauthorized("Your session has ended. Please log in again.");
  res.locals.staff = staff;
  next();
};

/** Use after requireStaff. Example: requireRole("ADMIN", "OPS_MANAGER") */
export const requireRole =
  (...roles: StaffRole[]): RequestHandler =>
  (_req, res, next) => {
    const staff = res.locals.staff;
    if (!staff) throw unauthorized();
    if (!roles.includes(staff.role)) throw forbidden();
    next();
  };
