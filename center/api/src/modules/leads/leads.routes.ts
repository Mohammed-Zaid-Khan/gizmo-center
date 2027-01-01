import { Router } from "express";
import { and, count, eq } from "drizzle-orm";
import {
  billSchema,
  flagCreateSchema,
  complaintCreateSchema,
  type ComplaintCreateInput,
  jobActionSchema,
  paymentSchema,
  reassignSchema,
  type BillInput,
  type JobActionInput,
  type PaymentInput,
  type ReassignInput,
  leadInHouseSchema,
  leadTransferSchema,
  type LeadInHouseInput,
  type LeadTransferInput,
  leadCancelSchema,
  leadCreateSchema,
  leadListQuerySchema,
  leadNoteSchema,
  leadUpdateSchema,
  phoneSchema,
  type CustomerLookup,
  type LeadCreateInput,
  type LeadListQuery,
  type LeadUpdateInput,
} from "@gizmocare/shared";
import { z } from "zod";
import { db } from "../../db/client.js";
import { customerFlags, customers, leads } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { requireSomeChange } from "../../lib/checks.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { assignInHouse, getSuggestions, transferLead } from "./assign.service.js";
import { createFlagForLead } from "../flags/flags.routes.js";
import { createComplaint } from "../complaints/complaints.routes.js";
import { reassignLead, recordPayment, saveBill, updateJob } from "./jobs.service.js";
import { addLeadEvent, cancelWaitingLead, checkBookingTime, checkServiceAndArea, createLead, getLeadDetail, listLeads } from "./leads.service.js";

/**
 * Leads are handled by the whole ops team, so every staff role can create, edit, cancel and note them.
 * Staff see the customer's phone and address. VENDOR-facing routes (later) must hide them until transfer.
 */
export const leadsRouter = Router();
leadsRouter.use(requireStaff);

leadsRouter.get("/", validate({ query: leadListQuerySchema }), async (_req, res) => {
  const result = await listLeads(res.locals.query as LeadListQuery);
  res.json({ ...result, now: new Date().toISOString() });
});

/** POST /leads — a new booking (for now: typed in by the team from a phone call). */
leadsRouter.post("/", validate({ body: leadCreateSchema }), async (_req, res) => {
  const id = await createLead(res.locals.body as LeadCreateInput, { staffId: res.locals.staff?.id });
  res.status(201).json({ lead: await getLeadDetail(id) });
});

leadsRouter.get("/:id", async (req, res) => {
  res.json({ lead: await getLeadDetail(idParam(req)), now: new Date().toISOString() });
});

/** PATCH /leads/:id — fix details while the lead is still waiting. The timer is not reset. */
leadsRouter.patch("/:id", validate({ body: leadUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as LeadUpdateInput;
  requireSomeChange(body);
  await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw notFound("Lead not found");
    if (lead.status !== "NEW") throw conflict("Only waiting leads can be edited.");
    if (body.requestedDate || body.timeSlot) checkBookingTime(body.requestedDate ?? lead.requestedDate, body.timeSlot ?? lead.timeSlot);
    await checkServiceAndArea(tx, body.serviceId !== lead.serviceId ? body.serviceId : undefined, body.areaId !== lead.areaId ? body.areaId : undefined);

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(body) as [keyof LeadUpdateInput, unknown][]) {
      if (v !== undefined && v !== lead[k]) changes[k] = { from: lead[k], to: v };
    }
    if (!Object.keys(changes).length) throw badRequest("Nothing changed");
    await tx.update(leads).set(body).where(eq(leads.id, id));
    await addLeadEvent(tx, { leadId: id, type: "UPDATED", payload: { changes }, staffId: res.locals.staff?.id });
  });
  res.json({ lead: await getLeadDetail(id) });
});

leadsRouter.post("/:id/cancel", validate({ body: leadCancelSchema }), async (req, res) => {
  const id = idParam(req);
  await cancelWaitingLead(id, (res.locals.body as { reason: string }).reason, { staffId: res.locals.staff?.id });
  res.json({ lead: await getLeadDetail(id) });
});

leadsRouter.post("/:id/notes", validate({ body: leadNoteSchema }), async (req, res) => {
  const id = idParam(req);
  const { note } = res.locals.body as { note: string };
  const [lead] = await db.select({ id: leads.id }).from(leads).where(eq(leads.id, id));
  if (!lead) throw notFound("Lead not found");
  await addLeadEvent(db, { leadId: id, type: "NOTE", payload: { note }, staffId: res.locals.staff?.id });
  res.status(201).json({ lead: await getLeadDetail(id) });
});

/* ---------- assigning (Step 4) ---------- */

/** GET /leads/:id/suggestions — vendors who do this service (ranked, with what blocks each) and in-house technicians. */
leadsRouter.get("/:id/suggestions", async (req, res) => {
  res.json({ suggestions: await getSuggestions(idParam(req)) });
});

/** POST /leads/:id/transfer — give the lead to a vendor. Takes the service's lead credits from them. No refunds. */
leadsRouter.post("/:id/transfer", validate({ body: leadTransferSchema }), async (req, res) => {
  const id = idParam(req);
  await transferLead(id, res.locals.body as LeadTransferInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/** POST /leads/:id/in-house — give the lead to one of GizmoCare's own technicians. No credits involved. */
leadsRouter.post("/:id/in-house", validate({ body: leadInHouseSchema }), async (req, res) => {
  const id = idParam(req);
  await assignInHouse(id, res.locals.body as LeadInHouseInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/* ---------- after assigning (Step 5) ---------- */

/** POST /leads/:id/job — record the visit outcome or delivery (allowed moves: JOB_MOVES in shared). */
leadsRouter.post("/:id/job", validate({ body: jobActionSchema }), async (req, res) => {
  const id = idParam(req);
  await updateJob(id, res.locals.body as JobActionInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/** PUT /leads/:id/bill — create or replace the bill (until paid). */
leadsRouter.put("/:id/bill", validate({ body: billSchema }), async (req, res) => {
  const id = idParam(req);
  await saveBill(id, res.locals.body as BillInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/** POST /leads/:id/payment — record how the customer paid; completes the job and locks the bill. */
leadsRouter.post("/:id/payment", validate({ body: paymentSchema }), async (req, res) => {
  const id = idParam(req);
  await recordPayment(id, res.locals.body as PaymentInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/** POST /leads/:id/reassign — take it back before the visit so it can be assigned again. No credits returned. */
leadsRouter.post("/:id/reassign", validate({ body: reassignSchema }), async (req, res) => {
  const id = idParam(req);
  await reassignLead(id, res.locals.body as ReassignInput, res.locals.staff?.id);
  res.json({ lead: await getLeadDetail(id) });
});

/** POST /leads/:id/flags — record a vendor's report about this lead's customer (Step 6). */
leadsRouter.post("/:id/flags", validate({ body: flagCreateSchema }), async (req, res) => {
  const id = idParam(req);
  await createFlagForLead(id, (res.locals.body as { reason: string }).reason, res.locals.staff?.id);
  res.status(201).json({ lead: await getLeadDetail(id) });
});

/** POST /leads/:id/complaints — log a customer's complaint about the vendor, taken on a phone call. */
leadsRouter.post("/:id/complaints", validate({ body: complaintCreateSchema }), async (req, res) => {
  const id = idParam(req);
  await createComplaint(id, res.locals.body as ComplaintCreateInput, { staffId: res.locals.staff?.id });
  res.status(201).json({ lead: await getLeadDetail(id) });
});

/* ---------- customers ---------- */

export const customersRouter = Router();
customersRouter.use(requireStaff);

/** GET /customers/lookup?phone= — find a returning customer while taking a phone booking. */
customersRouter.get("/lookup", validate({ query: z.object({ phone: phoneSchema }) }), async (_req, res) => {
  const { phone } = res.locals.query as { phone: string };
  const [c] = await db.select().from(customers).where(eq(customers.phone, phone));
  let customer: CustomerLookup = null;
  if (c) {
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(leads).where(eq(leads.customerId, c.id));
    const [{ f } = { f: 0 }] = await db
      .select({ f: count() })
      .from(customerFlags)
      .where(and(eq(customerFlags.customerId, c.id), eq(customerFlags.status, "UPHELD")));
    customer = { id: c.id, name: c.name, phone: c.phone, email: c.email, leadCount: n, upheldFlags: f };
  }
  res.json({ customer });
});
