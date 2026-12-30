/**
 * Complaints: a customer reports a problem with the vendor's work on a job (late, poor repair, wrong part,
 * overcharged, rude). The customer sends it from the booking page, or the team logs it from a phone call.
 * Editors review each one (upheld / dismissed). Upheld complaints count against the vendor on their page.
 * One complaint per job. The review note is internal; the customer only sees where it stands.
 */
import { Router } from "express";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { EDITOR_ROLES, FLAG_STATUSES, complaintReviewSchema, type ComplaintCreateInput, type ComplaintRow, type FlagReviewInput } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { customers, leads, services, staffUsers, vendorComplaints, vendors } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { notifyLive } from "../live/live.js";
import { addLeadEvent } from "../leads/leads.service.js";

const creator = alias(staffUsers, "complaint_creator");
const reviewer = alias(staffUsers, "complaint_reviewer");

function complaintSelect() {
  return db
    .select({
      c: vendorComplaints,
      customerName: customers.name,
      customerPhone: customers.phone,
      vendorName: vendors.businessName,
      serviceName: services.name,
      createdByName: creator.name,
      reviewedByName: reviewer.name,
    })
    .from(vendorComplaints)
    .innerJoin(customers, eq(customers.id, vendorComplaints.customerId))
    .innerJoin(vendors, eq(vendors.id, vendorComplaints.vendorId))
    .innerJoin(leads, eq(leads.id, vendorComplaints.leadId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .leftJoin(creator, eq(creator.id, vendorComplaints.createdByStaffId))
    .leftJoin(reviewer, eq(reviewer.id, vendorComplaints.reviewedByStaffId));
}

type Row = Awaited<ReturnType<ReturnType<typeof complaintSelect>["execute"]>>[number];

const toComplaintRow = (r: Row): ComplaintRow => ({
  id: r.c.id,
  status: r.c.status,
  reason: r.c.reason,
  note: r.c.note,
  leadId: r.c.leadId,
  leadServiceName: r.serviceName,
  customerId: r.c.customerId,
  customerName: r.customerName,
  customerPhone: r.customerPhone,
  vendorId: r.c.vendorId,
  vendorName: r.vendorName,
  createdByName: r.createdByName,
  createdAt: iso(r.c.createdAt)!,
  reviewNote: r.c.reviewNote,
  reviewedAt: iso(r.c.reviewedAt),
  reviewedByName: r.reviewedByName,
});

async function list(where: SQL | undefined, limit = 200): Promise<ComplaintRow[]> {
  const rows = await complaintSelect().where(where).orderBy(desc(vendorComplaints.createdAt)).limit(limit);
  return rows.map(toComplaintRow);
}

export async function complaintForLead(leadId: string): Promise<ComplaintRow | null> {
  return (await list(eq(vendorComplaints.leadId, leadId), 1))[0] ?? null;
}

/**
 * Record a complaint about the vendor on this job. Only once a vendor has the job, and once per job.
 * `check` lets the caller refuse first (the customer route checks it's their own booking).
 */
export async function createComplaint(
  leadId: string,
  input: ComplaintCreateInput,
  actor: { staffId?: string; customer?: boolean },
  check?: (lead: typeof leads.$inferSelect) => Promise<void>,
): Promise<string> {
  const id = await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
    if (!lead) throw notFound("Booking not found");
    if (check) await check(lead);
    if (lead.status !== "TRANSFERRED" || !lead.assignedVendorId) throw conflict("A complaint can only be made once a vendor has the job.");
    const [had] = await tx.select({ id: vendorComplaints.id }).from(vendorComplaints).where(eq(vendorComplaints.leadId, leadId));
    if (had) throw conflict(actor.customer ? "You already reported a problem with this booking. We're looking into it." : "This job already has a complaint.");
    const [row] = await tx
      .insert(vendorComplaints)
      .values({ leadId, vendorId: lead.assignedVendorId, customerId: lead.customerId, reason: input.reason, note: input.note, createdByStaffId: actor.staffId ?? null })
      .returning({ id: vendorComplaints.id });
    await addLeadEvent(tx, { leadId, type: "COMPLAINED", payload: { complaintId: row!.id, reason: input.reason, note: input.note }, staffId: actor.staffId, customer: actor.customer });
    await audit(tx, { staffId: actor.staffId, entity: "complaint", entityId: row!.id, action: "create", data: { leadId, reason: input.reason } });
    return row!.id;
  });
  await notifyLive({ kind: "complaint", complaintId: id });
  return id;
}

export const complaintsRouter = Router();
complaintsRouter.use(requireStaff);

complaintsRouter.get(
  "/",
  validate({ query: z.object({ status: z.enum([...FLAG_STATUSES, "all"]).default("OPEN"), vendorId: z.uuid().optional() }) }),
  async (_req, res) => {
    const { status, vendorId } = res.locals.query as { status: (typeof FLAG_STATUSES)[number] | "all"; vendorId?: string };
    const where = and(status === "all" ? undefined : eq(vendorComplaints.status, status), vendorId ? eq(vendorComplaints.vendorId, vendorId) : undefined);
    res.json({ complaints: await list(where) });
  },
);

/** POST /complaints/:id/review — uphold or dismiss (admins and ops managers). */
complaintsRouter.post("/:id/review", requireRole(...EDITOR_ROLES), validate({ body: complaintReviewSchema }), async (req, res) => {
  const id = idParam(req);
  const { decision, note } = res.locals.body as FlagReviewInput;
  const staffId = res.locals.staff?.id;
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(vendorComplaints).where(eq(vendorComplaints.id, id)).for("update");
    if (!c) throw notFound("Complaint not found");
    if (c.status !== "OPEN") throw conflict("This complaint has already been reviewed.");
    await tx.update(vendorComplaints).set({ status: decision, reviewNote: note, reviewedAt: new Date(), reviewedByStaffId: staffId ?? null }).where(eq(vendorComplaints.id, id));
    await addLeadEvent(tx, { leadId: c.leadId, type: "COMPLAINT_REVIEWED", payload: { complaintId: id, decision, note }, staffId });
    await audit(tx, { staffId, entity: "complaint", entityId: id, action: "review", data: { decision } });
  });
  await notifyLive({ kind: "complaint", complaintId: id });
  const [row] = await complaintSelect().where(eq(vendorComplaints.id, id));
  res.json({ complaint: toComplaintRow(row!) });
});
