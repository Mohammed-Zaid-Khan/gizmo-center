import type { Request } from "express";
import { notFound } from "./errors.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a UUID from the URL (e.g. /vendors/:id). A malformed id is treated as "not found". */
export function idParam(req: Request, key = "id"): string {
  const v = req.params[key];
  if (typeof v !== "string" || !UUID.test(v)) throw notFound();
  return v;
}

/** Turns a Date (or null) into an ISO string for JSON responses. */
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
