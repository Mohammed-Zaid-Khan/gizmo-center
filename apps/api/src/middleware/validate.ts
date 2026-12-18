import type { RequestHandler } from "express";
import { z } from "zod";
import { badRequest } from "../lib/errors.js";

/**
 * Field errors keyed by field path, e.g. { phone: [...], "customer.phone": [...] }.
 * Array positions are dropped ("serviceIds.0" → "serviceIds") so a list shows one message.
 */
function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.filter((p) => typeof p === "string").join(".") || "_";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

/**
 * Checks req.body / req.query against a Zod schema.
 * The cleaned value is put on res.locals.body / res.locals.query (Express 5 makes req.query read-only).
 */
export function validate<B extends z.ZodType, Q extends z.ZodType>(schemas: { body?: B; query?: Q }): RequestHandler {
  return (req, res, next) => {
    if (schemas.body) {
      const r = schemas.body.safeParse(req.body ?? {});
      if (!r.success) throw badRequest("Some fields are not valid", fieldErrors(r.error));
      res.locals.body = r.data;
    }
    if (schemas.query) {
      const r = schemas.query.safeParse(req.query);
      if (!r.success) throw badRequest("Some filters are not valid", fieldErrors(r.error));
      res.locals.query = r.data;
    }
    next();
  };
}
