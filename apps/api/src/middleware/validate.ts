import type { RequestHandler } from "express";
import { z } from "zod";
import { badRequest } from "../lib/errors.js";

/**
 * Checks req.body / req.query against a Zod schema.
 * The cleaned value is put on res.locals.body / res.locals.query (Express 5 makes req.query read-only).
 */
export function validate<B extends z.ZodType, Q extends z.ZodType>(schemas: { body?: B; query?: Q }): RequestHandler {
  return (req, res, next) => {
    if (schemas.body) {
      const r = schemas.body.safeParse(req.body ?? {});
      if (!r.success) throw badRequest("Some fields are not valid", z.flattenError(r.error).fieldErrors);
      res.locals.body = r.data;
    }
    if (schemas.query) {
      const r = schemas.query.safeParse(req.query);
      if (!r.success) throw badRequest("Some filters are not valid", z.flattenError(r.error).fieldErrors);
      res.locals.query = r.data;
    }
    next();
  };
}
