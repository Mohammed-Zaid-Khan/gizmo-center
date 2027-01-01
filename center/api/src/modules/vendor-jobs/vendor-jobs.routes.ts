/**
 * Vendor Step 3: jobs in the vendor apps. Every job is a lead TRANSFERRED to this vendor.
 * The rules live in the same functions Center uses (jobs.service, flags); here we only check
 * ownership, shape what a vendor may see, and limit what they may do:
 * - no reassigning, no in-app payment recording (that comes from the payment gateway later),
 * - customer details only through toVendorLeadView() (rule 12),
 * - history without staff names or internal notes.
 */
import { Router } from "express";
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import {
  billSchema,
  flagCreateSchema,
  jobActionSchema,
  vendorJobCompleteSchema,
  vendorJobsQuerySchema,
  vendorJobsRangeQuerySchema,
  vendorJobTechnicianSchema,
  vendorPaymentSchema,
  type BillInput,
  type JobActionInput,
  type JobStatus,
  type VendorJobDetail,
  type VendorJobEvent,
  type VendorJobCompleteInput,
  type VendorJobItem,
  type VendorJobView,
  type VendorJobsRangeQuery,
  type VendorPaymentInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { amcContracts, areas, bills, customerFlags, customers, leadEvents, leads, pointsLedger, services, vendorTechnicians } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { addLeadEvent } from "../leads/leads.service.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import { requireVendor } from "../../middleware/vendorAuth.js";
import { validate } from "../../middleware/validate.js";
import { createFlagForLead } from "../flags/flags.routes.js";
import { toVendorLeadView } from "../leads/assign.service.js";
import { getBill, recordPayment, saveBill, updateJob } from "../leads/jobs.service.js";

const jobSelect = {
  id: leads.id,
  status: leads.status,
  assignedVendorId: leads.assignedVendorId,
  jobStatus: leads.jobStatus,
  contactedAt: leads.contactedAt,
  vendorAmountPaise: leads.vendorAmountPaise,
  assignedAt: leads.assignedAt,
  problemText: leads.problemText,
  requestedDate: leads.requestedDate,
  timeSlot: leads.timeSlot,
  addressLine: leads.addressLine,
  serviceName: services.name,
  visitChargePaise: services.visitChargePaise,
  areaName: areas.name,
  areaPincode: areas.pincode,
  customerName: customers.name,
  customerPhone: customers.phone,
  billTotalPaise: bills.totalPaise,
  technicianId: leads.vendorTechnicianId,
  technicianName: vendorTechnicians.name,
  amcContractId: leads.amcContractId,
  // the latest credits charge for this lead to its vendor
  pointsUsed: sql<number | null>`(select -pl.change from points_ledger pl where pl.lead_id = ${leads.id} and pl.vendor_id = ${leads.assignedVendorId} and pl.reason = 'LEAD_TRANSFER' order by pl.created_at desc limit 1)`,
};

const baseQuery = () =>
  db
    .select(jobSelect)
    .from(leads)
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .leftJoin(bills, eq(bills.leadId, leads.id))
    .leftJoin(vendorTechnicians, eq(vendorTechnicians.id, leads.vendorTechnicianId));

type Row = Awaited<ReturnType<ReturnType<typeof baseQuery>["execute"]>>[number];

function toItem(r: Row, vendorId: string): VendorJobItem {
  return {
    ...toVendorLeadView(r, vendorId),
    jobStatus: r.jobStatus as JobStatus,
    assignedAt: iso(r.assignedAt)!,
    billTotalPaise: r.billTotalPaise ?? r.vendorAmountPaise ?? null,
    contactedAt: iso(r.contactedAt),
    pointsUsed: r.pointsUsed === null ? null : Number(r.pointsUsed),
    technicianId: r.technicianId ?? null,
    technicianName: r.technicianName ?? null,
  };
}

const mine = (vendorId: string) => and(eq(leads.status, "TRANSFERRED"), eq(leads.assignedVendorId, vendorId));

export async function listVendorJobs(vendorId: string, view: VendorJobView): Promise<VendorJobItem[]> {
  const status = view === "active" ? ne(leads.jobStatus, "COMPLETED") : view === "done" ? eq(leads.jobStatus, "COMPLETED") : undefined;
  const rows = await baseQuery()
    .where(and(mine(vendorId), status))
    // active: soonest visit first; done and all: newest first
    .orderBy(...(view === "active" ? [leads.requestedDate, leads.timeSlot] : [desc(leads.assignedAt)]))
    .limit(view === "active" ? 200 : view === "all" ? 500 : 50);
  return rows.map((r) => toItem(r, vendorId));
}

/**
 * Jobs sent to this vendor between two days, India time (the Leads tab). Newest first.
 * "Sent" = when the lead was transferred to them (assignedAt).
 */
export async function listVendorJobsInRange(vendorId: string, { from, to }: VendorJobsRangeQuery): Promise<VendorJobItem[]> {
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86_400_000);
  const rows = await baseQuery()
    .where(and(mine(vendorId), gte(leads.assignedAt, start), lt(leads.assignedAt, end)))
    .orderBy(desc(leads.assignedAt))
    .limit(2000);
  return rows.map((r) => toItem(r, vendorId));
}

export async function countActiveJobs(vendorId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(leads).where(and(mine(vendorId), ne(leads.jobStatus, "COMPLETED")));
  return r?.n ?? 0;
}

const VENDOR_EVENT_TYPES = ["TRANSFERRED", "JOB_UPDATED", "BILL_SAVED", "PAID", "FLAGGED", "TECH_ASSIGNED", "CUSTOMER_CALLED", "JOB_COMPLETED"] as const;

export async function getVendorJob(vendorId: string, leadId: string): Promise<VendorJobDetail> {
  const [r] = await baseQuery().where(and(eq(leads.id, leadId), mine(vendorId)));
  if (!r) throw notFound("Job not found");
  const [bill, events, charged, openFlag] = await Promise.all([
    getBill(db, leadId),
    db
      .select()
      .from(leadEvents)
      .where(and(eq(leadEvents.leadId, leadId), inArray(leadEvents.type, [...VENDOR_EVENT_TYPES])))
      .orderBy(desc(leadEvents.createdAt)),
    db
      .select({ change: pointsLedger.change })
      .from(pointsLedger)
      .where(and(eq(pointsLedger.leadId, leadId), eq(pointsLedger.vendorId, vendorId), eq(pointsLedger.reason, "LEAD_TRANSFER")))
      .orderBy(desc(pointsLedger.createdAt))
      .limit(1),
    db
      .select({ id: customerFlags.id })
      .from(customerFlags)
      .where(and(eq(customerFlags.leadId, leadId), eq(customerFlags.vendorId, vendorId), eq(customerFlags.status, "OPEN"))),
  ]);
  // A reassigned lead could come back to the same vendor; only show history from this vendor's latest transfer on.
  const lastTransfer = events.find((e) => e.type === "TRANSFERRED" && e.payload.vendorId === vendorId);
  const visible = lastTransfer ? events.filter((e) => e.createdAt >= lastTransfer.createdAt) : [];
  const [amc] = r.amcContractId ? await db.select({ planName: amcContracts.planName, vendorFeePaise: amcContracts.vendorFeePaise }).from(amcContracts).where(eq(amcContracts.id, r.amcContractId)) : [];
  return {
    ...toItem(r, vendorId),
    // AMC visits: the plan covers the visit charge (rule 21l)
    visitChargePaise: r.amcContractId ? 0 : r.visitChargePaise,
    amc: amc ?? null,
    pointsCharged: charged[0] ? -charged[0].change : null,
    bill,
    flagOpen: openFlag.length > 0,
    events: visible.map(
      (e): VendorJobEvent => ({
        id: e.id,
        type: e.type as VendorJobEvent["type"],
        by: e.actorVendorId === vendorId ? "you" : "gizmocare",
        action: e.type === "JOB_UPDATED" ? (e.payload.action as VendorJobEvent["action"]) : null,
        // only notes vendors wrote themselves or job notes; never staff-only notes (those are NOTE events, not shown)
        note: e.type === "JOB_UPDATED" || e.type === "FLAGGED" || e.type === "JOB_COMPLETED" ? ((e.payload.note ?? e.payload.reason ?? null) as string | null) : null,
        amountPaise:
          e.type === "BILL_SAVED" || e.type === "PAID"
            ? Number(e.payload.totalPaise)
            : e.type === "JOB_COMPLETED" && typeof e.payload.amountPaise === "number"
              ? e.payload.amountPaise
              : null,
        technicianName: e.type === "TECH_ASSIGNED" ? ((e.payload.technicianName as string | null) ?? null) : null,
        createdAt: iso(e.createdAt)!,
      }),
    ),
  };
}

export const vendorJobsRouter = Router();
vendorJobsRouter.use(requireVendor);

vendorJobsRouter.get("/", validate({ query: vendorJobsQuerySchema }), async (_req, res) => {
  const { view } = res.locals.query as { view: VendorJobView };
  res.json({ jobs: await listVendorJobs(res.locals.vendor!.id, view) });
});

/** GET /vendor/jobs/range?from=2026-12-01&to=2026-12-31 (before "/:id", which would take "range" as an id) */
vendorJobsRouter.get("/range", validate({ query: vendorJobsRangeQuerySchema }), async (_req, res) => {
  res.json({ jobs: await listVendorJobsInRange(res.locals.vendor!.id, res.locals.query as VendorJobsRangeQuery) });
});

vendorJobsRouter.get("/:id", async (req, res) => {
  res.json({ job: await getVendorJob(res.locals.vendor!.id, idParam(req)) });
});

vendorJobsRouter.post("/:id/stage", validate({ body: jobActionSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  await updateJob(id, res.locals.body as JobActionInput, { vendorId });
  res.json({ job: await getVendorJob(vendorId, id) });
});

vendorJobsRouter.put("/:id/bill", validate({ body: billSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  await saveBill(id, res.locals.body as BillInput, { vendorId });
  res.json({ job: await getVendorJob(vendorId, id) });
});

/** The customer paid the vendor directly (cash/UPI). Completes the job. */
vendorJobsRouter.post("/:id/payment", validate({ body: vendorPaymentSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  await recordPayment(id, res.locals.body as VendorPaymentInput, { vendorId });
  res.json({ job: await getVendorJob(vendorId, id) });
});

/** Locks one of this vendor's jobs for a change. */
async function lockMyJob(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], vendorId: string, id: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
  if (!lead || lead.status !== "TRANSFERRED" || lead.assignedVendorId !== vendorId) throw notFound("Job not found");
  return lead;
}

/**
 * The vendor tapped Call: the job moves from Transferred to In progress. Only the first call counts;
 * calling again changes nothing.
 */
vendorJobsRouter.post("/:id/called", async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  await db.transaction(async (tx) => {
    const lead = await lockMyJob(tx, vendorId, id);
    if (lead.contactedAt || lead.jobStatus === "COMPLETED") return;
    await tx.update(leads).set({ contactedAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));
    await addLeadEvent(tx, { leadId: id, type: "CUSTOMER_CALLED", payload: {}, vendorId });
  });
  res.json({ job: await getVendorJob(vendorId, id) });
});

/** The vendor marks the job completed, optionally with what they charged the customer. */
vendorJobsRouter.post("/:id/complete", validate({ body: vendorJobCompleteSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  const { amountRupees, note } = res.locals.body as VendorJobCompleteInput;
  await db.transaction(async (tx) => {
    const lead = await lockMyJob(tx, vendorId, id);
    if (lead.jobStatus === "COMPLETED") throw conflict("This job is already completed.");
    // older jobs already past the visit (workshop, repaired) count as in progress without a recorded call
    if (!lead.contactedAt && lead.jobStatus === "SCHEDULED") throw conflict("Call the customer first, then mark the job completed.");
    const amountPaise = amountRupees === undefined ? null : amountRupees * 100;
    await tx.update(leads).set({ jobStatus: "COMPLETED", vendorAmountPaise: amountPaise, updatedAt: new Date() }).where(eq(leads.id, id));
    await addLeadEvent(tx, { leadId: id, type: "JOB_COMPLETED", payload: { from: lead.jobStatus, amountPaise, ...(note ? { note } : {}) }, vendorId });
    await audit(tx, { vendorId, entity: "lead", entityId: id, action: "vendor_job_completed", data: { amountPaise } });
  });
  res.json({ job: await getVendorJob(vendorId, id) });
});

vendorJobsRouter.post("/:id/flag", validate({ body: flagCreateSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const id = idParam(req);
  await createFlagForLead(id, (res.locals.body as { reason: string }).reason, undefined, vendorId);
  res.status(201).json({ job: await getVendorJob(vendorId, id) });
});

/**
 * Shops: give the job to one of their technicians (or take it off them).
 * Only active technicians of this shop, only while the job isn't completed. Recorded in the job's history.
 */
vendorJobsRouter.post("/:id/technician", validate({ body: vendorJobTechnicianSchema }), async (req, res) => {
  const me = res.locals.vendor!;
  if (me.type !== "SHOP") throw forbidden("Technicians are for shops.");
  const id = idParam(req);
  const { technicianId } = res.locals.body as { technicianId: string | null };
  await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!lead || lead.status !== "TRANSFERRED" || lead.assignedVendorId !== me.id) throw notFound("Job not found");
    if (lead.jobStatus === "COMPLETED") throw conflict("This job is already completed.");
    if (lead.vendorTechnicianId === technicianId) throw badRequest(technicianId ? "This technician already has the job." : "No technician has this job.");
    let technicianName: string | null = null;
    if (technicianId) {
      const [tech] = await tx
        .select()
        .from(vendorTechnicians)
        .where(and(eq(vendorTechnicians.id, technicianId), eq(vendorTechnicians.vendorId, me.id)));
      if (!tech) throw badRequest("Pick one of your technicians.", { technicianId: ["Pick one of your technicians"] });
      if (!tech.isActive) throw badRequest("This technician is switched off. Switch them on first.", { technicianId: ["Switched off"] });
      technicianName = tech.name;
    }
    await tx.update(leads).set({ vendorTechnicianId: technicianId, updatedAt: new Date() }).where(eq(leads.id, id));
    await addLeadEvent(tx, { leadId: id, type: "TECH_ASSIGNED", payload: { technicianId, technicianName }, vendorId: me.id });
    await audit(tx, { vendorId: me.id, entity: "lead", entityId: id, action: "vendor_tech_assigned", data: { technicianId, technicianName } });
  });
  res.json({ job: await getVendorJob(me.id, id) });
});

