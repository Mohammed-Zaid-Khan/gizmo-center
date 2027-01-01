import { and, desc, eq } from "drizzle-orm";
import type { PlanRequest } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { planRequests, plans, vendors } from "../../db/schema.js";
import { iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";

/** The plan a partner asked for in their app and is waiting on (at most one). */
export async function getOpenPlanRequest(tx: Tx | typeof db, vendorId: string): Promise<PlanRequest | null> {
  const [r] = await tx
    .select({ id: planRequests.id, planId: planRequests.planId, planName: plans.name, createdAt: planRequests.createdAt })
    .from(planRequests)
    .innerJoin(plans, eq(plans.id, planRequests.planId))
    .where(and(eq(planRequests.vendorId, vendorId), eq(planRequests.status, "OPEN")))
    .limit(1);
  return r ? { id: r.id, planId: r.planId, planName: r.planName, createdAt: iso(r.createdAt)! } : null;
}

/** The team added a plan (DONE) or the partner took the request back (CANCELLED). */
export async function closePlanRequests(tx: Tx | typeof db, vendorId: string, status: "DONE" | "CANCELLED") {
  const now = new Date();
  return tx
    .update(planRequests)
    .set({ status, closedAt: now, updatedAt: now })
    .where(and(eq(planRequests.vendorId, vendorId), eq(planRequests.status, "OPEN")))
    .returning({ id: planRequests.id });
}

/** Open requests from every partner, newest first (Center's bell). */
export async function listOpenPlanRequests(limit = 20) {
  return db
    .select({ id: planRequests.id, vendorId: vendors.id, vendorName: vendors.businessName, planName: plans.name, createdAt: planRequests.createdAt })
    .from(planRequests)
    .innerJoin(plans, eq(plans.id, planRequests.planId))
    .innerJoin(vendors, eq(vendors.id, planRequests.vendorId))
    .where(eq(planRequests.status, "OPEN"))
    .orderBy(desc(planRequests.createdAt))
    .limit(limit);
}
