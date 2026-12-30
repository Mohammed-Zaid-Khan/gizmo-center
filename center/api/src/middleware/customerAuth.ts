import type { RequestHandler } from "express";
import { unauthorized } from "../lib/errors.js";
import { CUSTOMER_COOKIE, getCustomerPhoneBySessionToken } from "../modules/customer/customer-auth.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** the verified phone number of the logged-in customer */
      customerPhone?: string;
    }
  }
}

export function customerTokenFrom(req: Parameters<RequestHandler>[0]): string | null {
  const auth = req.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim(); // the customer phone app (later)
  const c: unknown = req.cookies?.[CUSTOMER_COOKIE];
  return typeof c === "string" ? c : null;
}

/** Only customers with a verified phone pass. Staff and vendor logins don't count here. */
export const requireCustomer: RequestHandler = async (req, res, next) => {
  const token = customerTokenFrom(req);
  if (!token || token.length < 20) throw unauthorized("Please verify your mobile number first.");
  const phone = await getCustomerPhoneBySessionToken(token);
  if (!phone) throw unauthorized("Your session has ended. Please verify your mobile number again.");
  res.locals.customerPhone = phone;
  next();
};
