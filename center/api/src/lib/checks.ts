import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { areas, services } from "../db/schema.js";
import { badRequest } from "./errors.js";
import type { Tx } from "./points.js";

/** Stops a PATCH with an empty body from looking like a successful save. */
export function requireSomeChange(body: object) {
  if (Object.values(body).every((v) => v === undefined)) throw badRequest("Nothing to change");
}

/** Every id must be a real service; otherwise a clear 400 instead of a database error. */
export async function assertServicesExist(tx: Tx | typeof db, ids: string[], onlyActive = false) {
  const unique = [...new Set(ids)];
  const found = await tx.select({ id: services.id }).from(services).where(onlyActive ? and(inArray(services.id, unique), eq(services.isActive, true)) : inArray(services.id, unique));
  if (found.length !== unique.length) throw badRequest("One or more services don't exist");
  return unique;
}

/** Finds an area by name + pincode (any letter case), or adds it. Returns its id. */
export async function findOrCreateArea(tx: Tx | typeof db, area: { name: string; pincode: string }) {
  const [known] = await tx
    .select({ id: areas.id })
    .from(areas)
    .where(and(sql`lower(${areas.name}) = ${area.name.toLowerCase()}`, eq(areas.pincode, area.pincode)));
  if (known) return known.id;
  const [added] = await tx.insert(areas).values({ name: area.name, pincode: area.pincode }).returning({ id: areas.id });
  return added!.id;
}

/** Listed areas plus any new ones typed in, as one list of area ids (at least one). */
export async function resolveAreas(tx: Tx | typeof db, areaIds: string[], otherAreas: { name: string; pincode: string }[]) {
  const ids = areaIds.length ? await assertAreasExist(tx, areaIds) : [];
  for (const o of otherAreas) ids.push(await findOrCreateArea(tx, o));
  const unique = [...new Set(ids)];
  if (!unique.length) throw badRequest("Some fields are not valid", { areaIds: ["Pick at least one area"] });
  return unique;
}

/** Every id must be a real area. */
export async function assertAreasExist(tx: Tx | typeof db, ids: string[], onlyActive = false) {
  const unique = [...new Set(ids)];
  const found = await tx.select({ id: areas.id }).from(areas).where(onlyActive ? and(inArray(areas.id, unique), eq(areas.isActive, true)) : inArray(areas.id, unique));
  if (found.length !== unique.length) throw badRequest("One or more areas don't exist");
  return unique;
}
