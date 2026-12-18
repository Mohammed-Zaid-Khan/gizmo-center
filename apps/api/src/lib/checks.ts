import { inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { areas, services } from "../db/schema.js";
import { badRequest } from "./errors.js";
import type { Tx } from "./points.js";

/** Stops a PATCH with an empty body from looking like a successful save. */
export function requireSomeChange(body: object) {
  if (Object.values(body).every((v) => v === undefined)) throw badRequest("Nothing to change");
}

/** Every id must be a real service; otherwise a clear 400 instead of a database error. */
export async function assertServicesExist(tx: Tx | typeof db, ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await tx.select({ id: services.id }).from(services).where(inArray(services.id, unique));
  if (found.length !== unique.length) throw badRequest("One or more services don't exist");
  return unique;
}

/** Every id must be a real area. */
export async function assertAreasExist(tx: Tx | typeof db, ids: string[]) {
  const unique = [...new Set(ids)];
  const found = await tx.select({ id: areas.id }).from(areas).where(inArray(areas.id, unique));
  if (found.length !== unique.length) throw badRequest("One or more areas don't exist");
  return unique;
}
