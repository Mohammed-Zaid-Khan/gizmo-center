import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
};

/** Friendly messages for database "already exists" errors, by unique index name. */
const UNIQUE_MESSAGES: Record<string, string> = {
  vendors_phone_uq: "A vendor with this phone number already exists.",
  staff_users_email_uq: "A team member with this email already exists.",
  areas_name_pincode_uq: "This area with this pincode already exists.",
  customers_phone_uq: "A customer with this phone number already exists.",
};

/** Postgres error details, whether Drizzle wrapped the error or not. */
function pgError(err: unknown): { code?: string; constraint?: string } | null {
  const e = err as { code?: unknown; constraint?: unknown; cause?: { code?: unknown; constraint?: unknown } };
  const src = typeof e?.code === "string" && /^\d{5}$|^[0-9A-Z]{5}$/.test(e.code) ? e : e?.cause;
  if (!src || typeof src.code !== "string") return null;
  return { code: src.code, constraint: typeof src.constraint === "string" ? src.constraint : undefined };
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "BAD_JSON", message: "Request body is not valid JSON" } });
    return;
  }
  if (err?.type === "entity.too.large") {
    const upload = req.path.startsWith("/vendor/documents/");
    const avatar = req.path === "/vendor/avatar";
    res.status(413).json({ error: { code: "TOO_LARGE", message: avatar ? "The photo is too big. Use one under 50 KB." : upload ? "The file is too big. Use a file under 8 MB." : "That's too much to send at once." } });
    return;
  }
  const pg = pgError(err);
  if (pg?.code === "23505") {
    const message = (pg.constraint && UNIQUE_MESSAGES[pg.constraint]) ?? "This already exists.";
    res.status(409).json({ error: { code: "ALREADY_EXISTS", message } });
    return;
  }
  if (pg?.code === "23503") {
    res.status(409).json({ error: { code: "IN_USE", message: "This is linked to other records, so it can't be changed this way." } });
    return;
  }
  logger.error({ err, path: req.path }, "Unhandled error");
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
};
