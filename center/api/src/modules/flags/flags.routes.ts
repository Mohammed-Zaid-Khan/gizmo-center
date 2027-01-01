/**
 * Customer flags: a vendor reports a problem customer (fake booking, abusive, refused to pay…).
 * Until the vendor app exists, the team records the flag when the vendor calls.
 * Editors review each flag. Upheld flags warn the team on that customer's future bookings.
 * Credits are never refunded (rule 9), whatever the decision.
 */
import { Router } from "express";
import { and, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { EDITOR_ROLES, FLAG_STATUSES, flagReviewSchema, type FlagReviewInput, type FlagRow } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { customerFlags, customers, leads, services, staffUsers, vendors } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { notifyLive } from "../live/live.js";
import { addLeadEvent } from "../leads/leads.service.js";

const creator = alias(staffUsers, "flag_creator");
const reviewer = alias(staffUsers, "flag_reviewer");

function flagSelect(tx: Tx | typeof db = db) {
  return tx
    .select({
      f: customerFlags,
      customerName: customers.name,
      customerPhone: customers.phone,
      vendorName: vendors.businessName,
      serviceName: services.name,
      createdByName: creator.name,
      reviewedByName: reviewer.name,
    })
    .from(customerFlags)
    .innerJoin(customers, eq(customers.id, customerFlags.customerId))
    .leftJoin(vendors, eq(vendors.id, customerFlags.vendorId))
    .leftJoin(leads, eq(leads.id, customerFlags.leadId))
    .leftJoin(services, eq(services.id, leads.serviceId))
    .leftJoin(creator, eq(creator.id, customerFlags.createdByStaffId))
    .leftJoin(reviewer, eq(reviewer.id, customerFlags.reviewedByStaffId));
}

type FlagSelectRow = Awaited<ReturnType<ReturnType<typeof flagSelect>["execute"]>>[number];

export const toFlagRow = (r: FlagSelectRow): FlagRow => ({
  id: r.f.id,
  status: r.f.status,
  reason: r.f.reason,
  leadId: r.f.leadId,
  leadServiceName: r.serviceName,
  customerId: r.f.customerId,
  customerName: r.customerName,
  customerPhone: r.customerPhone,
  vendorId: r.f.vendorId,
  vendorName: r.vendorName,
  createdAt: iso(r.f.createdAt)!,
  createdByName: r.createdByName,
  reviewNote: r.f.reviewNote,
  reviewedAt: iso(r.f.reviewedAt),
  reviewedByName: r.reviewedByName,
});

export async function flagsForCustomer(customerId: string): Promise<FlagRow[]> {
  const rows = await flagSelect().where(eq(customerFlags.customerId, customerId)).orderBy(desc(customerFlags.createdAt));
  return rows.map(toFlagRow);
}

export const flagsRouter = Router();
flagsRouter.use(requireStaff);

flagsRouter.get("/", validate({ query: z.object({ status: z.enum(FLAG_STATUSES).default("OPEN") }) }), async (_req, res) => {
  const { status } = res.locals.query as { status: (typeof FLAG_STATUSES)[number] };
  const rows = await flagSelect().where(eq(customerFlags.status, status)).orderBy(desc(customerFlags.createdAt)).limit(200);
  res.json({ flags: rows.map(toFlagRow) });
});

/** POST /flags/:id/review — uphold or dismiss (admins and ops managers). */
flagsRouter.post("/:id/review", requireRole(...EDITOR_ROLES), validate({ body: flagReviewSchema }), async (req, res) => {
  const id = idParam(req);
  const { decision, note } = res.locals.body as FlagReviewInput;
  const staffId = res.locals.staff?.id;
  await db.transaction(async (tx) => {
    const [flag] = await tx.select().from(customerFlags).where(eq(customerFlags.id, id)).for("update");
    if (!flag) throw notFound("Flag not found");
    if (flag.status !== "OPEN") throw conflict("This flag has already been reviewed.");
    await tx
      .update(customerFlags)
      .set({ status: decision, reviewNote: note, reviewedAt: new Date(), reviewedByStaffId: staffId ?? null })
      .where(eq(customerFlags.id, id));
    if (flag.leadId) await addLeadEvent(tx, { leadId: flag.leadId, type: "FLAG_REVIEWED", payload: { flagId: id, decision, note }, staffId });
    await audit(tx, { staffId, entity: "flag", entityId: id, action: "review", data: { decision, note } });
  });
  await notifyLive({ kind: "flag", flagId: id });
  const [row] = await flagSelect().where(eq(customerFlags.id, id));
  res.json({ flag: toFlagRow(row!) });
});

/** POST /leads/:id/flags — record a vendor's report about this lead's customer. Mounted on the leads router. */
export async function createFlagForLead(leadId: string, reason: string, staffId: string | undefined, vendorId?: string) {
  const id = await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
    if (!lead) throw notFound("Lead not found");
    // from the vendor app: only on a job transferred to this vendor
    if (vendorId && (lead.status !== "TRANSFERRED" || lead.assignedVendorId !== vendorId)) throw notFound("Job not found");
    const [open] = await tx
      .select({ id: customerFlags.id })
      .from(customerFlags)
      .where(and(eq(customerFlags.leadId, leadId), eq(customerFlags.status, "OPEN")));
    if (open) throw conflict(vendorId ? "You already reported this customer. GizmoCare is looking into it." : "This lead already has a flag waiting for review.");
    const [flag] = await tx
      .insert(customerFlags)
      .values({ customerId: lead.customerId, leadId, vendorId: lead.assignedVendorId, reason, createdByStaffId: staffId ?? null })
      .returning({ id: customerFlags.id });
    await addLeadEvent(tx, { leadId, type: "FLAGGED", payload: { flagId: flag!.id, reason }, staffId, vendorId });
    await audit(tx, { staffId, vendorId, entity: "flag", entityId: flag!.id, action: "create", data: { leadId } });
    return flag!.id;
  });
  return id;
}

