import { Router } from "express";
import { count, eq } from "drizzle-orm";
import {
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
import { customers, leads } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { requireSomeChange } from "../../lib/checks.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { getSettings } from "../../lib/settings.js";
import { requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { addLeadEvent, checkBookingTime, checkServiceAndArea, getLeadDetail, listLeads } from "./leads.service.js";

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
  const body = res.locals.body as LeadCreateInput;
  checkBookingTime(body.requestedDate, body.timeSlot);
  const { leadTimerMinutes } = await getSettings();
  const staffId = res.locals.staff?.id;

  const id = await db.transaction(async (tx) => {
    await checkServiceAndArea(tx, body.serviceId, body.areaId);

    // same phone = same customer; we keep their saved name and note the one given this time
    let [customer] = await tx.select().from(customers).where(eq(customers.phone, body.customer.phone));
    if (!customer) {
      [customer] = await tx.insert(customers).values({ ...body.customer }).returning();
    } else if (!customer.email && body.customer.email) {
      [customer] = await tx.update(customers).set({ email: body.customer.email }).where(eq(customers.id, customer.id)).returning();
    }

    const [lead] = await tx
      .insert(leads)
      .values({
        customerId: customer!.id,
        serviceId: body.serviceId,
        areaId: body.areaId,
        problemText: body.problemText,
        addressLine: body.addressLine,
        requestedDate: body.requestedDate,
        timeSlot: body.timeSlot,
        source: body.source,
        assignDeadlineAt: new Date(Date.now() + leadTimerMinutes * 60_000),
      })
      .returning();
    const nameGiven = body.customer.name !== customer!.name ? { nameGiven: body.customer.name } : {};
    await addLeadEvent(tx, { leadId: lead!.id, type: "CREATED", payload: { source: body.source, timerMinutes: leadTimerMinutes, ...nameGiven }, staffId });
    return lead!.id;
  });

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
  const { reason } = res.locals.body as { reason: string };
  await db.transaction(async (tx) => {
    const [lead] = await tx.select({ status: leads.status }).from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw notFound("Lead not found");
    if (lead.status !== "NEW") throw conflict("Only waiting leads can be cancelled here.");
    await tx.update(leads).set({ status: "CANCELLED" }).where(eq(leads.id, id));
    await addLeadEvent(tx, { leadId: id, type: "CANCELLED", payload: { reason }, staffId: res.locals.staff?.id });
    await audit(tx, { staffId: res.locals.staff?.id, entity: "lead", entityId: id, action: "cancel", data: { reason } });
  });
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
    customer = { id: c.id, name: c.name, phone: c.phone, email: c.email, leadCount: n };
  }
  res.json({ customer });
});
