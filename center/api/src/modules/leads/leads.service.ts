import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  indiaNow,
  LEADS_PAGE_SIZE,
  MAX_BOOKING_DAYS_AHEAD,
  TIME_SLOT_HOURS,
  type LeadCreateInput,
  type LeadDetail,
  type LeadEventRow,
  type LeadEventType,
  type LeadListItem,
  type LeadListQuery,
  type LeadView,
  type TimeSlot,
  type AlertDelivery,
  type VendorAlertKind,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { amcContracts, areas, customers, inHouseTechnicians, leadEvents, leads, pointsLedger, services, staffUsers, vendorAlerts, vendors, vendorTechnicians } from "../../db/schema.js";
import { findOrCreateArea } from "../../lib/checks.js";
import { AppError, badRequest, notFound } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { iso } from "../../lib/params.js";
import { getSettings } from "../../lib/settings.js";
import { flagsForCustomer } from "../flags/flags.routes.js";
import { complaintForLead } from "../complaints/complaints.routes.js";
import { getBill } from "./jobs.service.js";
import { onlinePaymentsFor } from "../payments/payments.service.js";
import type { Tx } from "../../lib/points.js";

/* ---------- booking time rules ---------- */

const dayNumber = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/** The booked day must be today (with the slot not yet over) or up to 30 days ahead, in India time. */
export function checkBookingTime(requestedDate: string, slot: TimeSlot, now = new Date()) {
  if (Number.isNaN(Date.parse(`${requestedDate}T00:00:00Z`))) throw badRequest("Some fields are not valid", { requestedDate: ["Pick a valid date"] });
  const today = indiaNow(now);
  const diff = dayNumber(requestedDate) - dayNumber(today.date);
  if (diff < 0) throw badRequest("Some fields are not valid", { requestedDate: ["This date has already passed"] });
  if (diff > MAX_BOOKING_DAYS_AHEAD) throw badRequest("Some fields are not valid", { requestedDate: [`Bookings can be at most ${MAX_BOOKING_DAYS_AHEAD} days ahead`] });
  if (diff === 0 && TIME_SLOT_HOURS[slot].end <= today.hour) {
    throw badRequest("Some fields are not valid", { timeSlot: ["This time slot has already passed today. Pick a later slot or another day."] });
  }
}

/** Service and area must exist and be switched on to take new bookings. */
export async function checkServiceAndArea(tx: Tx | typeof db, serviceId: string | undefined, areaId: string | undefined) {
  if (serviceId) {
    const [s] = await tx.select({ isActive: services.isActive, name: services.name }).from(services).where(eq(services.id, serviceId));
    if (!s) throw badRequest("Some fields are not valid", { serviceId: ["This service doesn't exist"] });
    if (!s.isActive) throw badRequest("Some fields are not valid", { serviceId: [`${s.name} bookings are switched off right now`] });
  }
  if (areaId) {
    const [a] = await tx.select({ isActive: areas.isActive, name: areas.name }).from(areas).where(eq(areas.id, areaId));
    if (!a) throw badRequest("Some fields are not valid", { areaId: ["This area doesn't exist"] });
    if (!a.isActive) throw badRequest("Some fields are not valid", { areaId: [`We don't serve ${a.name} right now`] });
  }
}

export async function addLeadEvent(
  tx: Tx | typeof db,
  e: { leadId: string; type: LeadEventType; payload?: Record<string, unknown>; staffId?: string | null; vendorId?: string | null; customer?: boolean },
) {
  await tx.insert(leadEvents).values({
    leadId: e.leadId,
    type: e.type,
    payload: e.payload ?? {},
    actorType: e.customer ? "CUSTOMER" : e.vendorId ? "VENDOR" : e.staffId ? "STAFF" : "SYSTEM",
    actorStaffId: e.staffId ?? null,
    actorVendorId: e.vendorId ?? null,
  });
}

/* ---------- creating ---------- */

/**
 * Makes a new waiting lead (phone call in Center, or the customer's own website booking).
 * Same phone = same customer: their saved name is kept and the one given this time is noted (rule 4d).
 * The assign timer starts from the lead-timer setting now.
 */
export async function createLead(
  body: LeadCreateInput,
  by: {
    staffId?: string | null;
    customer?: boolean;
    maxOpenForCustomer?: number;
    /** an AMC service visit: checked (and the plan row locked) inside the same transaction */
    amc?: { contractId: string; check: (tx: Tx, customerId: string) => Promise<void> };
  },
): Promise<string> {
  checkBookingTime(body.requestedDate, body.timeSlot);
  const { leadTimerMinutes } = await getSettings();

  return db.transaction(async (tx) => {
    // an area that isn't listed yet: reuse it if someone added it already, else add it
    let areaId = body.areaId;
    if (!areaId && body.otherArea) {
      areaId = await findOrCreateArea(tx, body.otherArea);
    }
    await checkServiceAndArea(tx, body.serviceId, areaId);

    // same phone = same customer; we keep their saved name and note the one given this time
    await tx.insert(customers).values({ ...body.customer }).onConflictDoNothing({ target: customers.phone });
    // the row is locked, so two bookings sent at once can't both slip under the waiting limit below
    let [customer] = await tx.select().from(customers).where(eq(customers.phone, body.customer.phone)).for("update");
    if (!customer!.email && body.customer.email) {
      [customer] = await tx.update(customers).set({ email: body.customer.email }).where(eq(customers.id, customer!.id)).returning();
    }

    if (by.amc) await by.amc.check(tx, customer!.id);
    if (by.maxOpenForCustomer !== undefined) {
      // the customer row is locked above, so two bookings sent at once can't both slip under the limit
      const [{ open }] = (await tx.select({ open: count() }).from(leads).where(and(eq(leads.customerId, customer!.id), eq(leads.status, "NEW")))) as [{ open: number }];
      if (open >= by.maxOpenForCustomer) {
        throw new AppError(409, "TOO_MANY_OPEN", `You already have ${open} bookings waiting for a technician. Please wait for them to be confirmed, or call us.`);
      }
    }

    const [lead] = await tx
      .insert(leads)
      .values({
        customerId: customer!.id,
        serviceId: body.serviceId,
        areaId: areaId!,
        problemText: body.problemText || "Not specified",
        addressLine: body.addressLine,
        requestedDate: body.requestedDate,
        timeSlot: body.timeSlot,
        source: body.source,
        assignDeadlineAt: new Date(Date.now() + leadTimerMinutes * 60_000),
        amcContractId: by.amc?.contractId ?? null,
      })
      .returning();
    const nameGiven = body.customer.name !== customer!.name ? { nameGiven: body.customer.name } : {};
    await addLeadEvent(tx, {
      leadId: lead!.id,
      type: "CREATED",
      payload: { source: body.source, timerMinutes: leadTimerMinutes, ...nameGiven },
      staffId: by.staffId ?? undefined,
      customer: by.customer ?? !by.staffId,
    });
    return lead!.id;
  });
}

/* ---------- cancelling and changing the time (staff in Center, or the customer on the website) ---------- */

type LeadActor = { staffId?: string | null; customer?: boolean };

async function addActorEvent(tx: Tx, leadId: string, type: LeadEventType, payload: Record<string, unknown>, by: LeadActor) {
  if (by.customer) await tx.insert(leadEvents).values({ leadId, type, payload, actorType: "CUSTOMER" });
  else await addLeadEvent(tx, { leadId, type, payload, staffId: by.staffId });
}

/** Only waiting leads can be cancelled (after transfer the vendor has paid for it: the team handles it). */
export async function cancelWaitingLead(id: string, reason: string, by: LeadActor, check?: (lead: typeof leads.$inferSelect) => void | Promise<void>) {
  await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw notFound("Lead not found");
    await check?.(lead);
    if (lead.status !== "NEW") {
      throw new AppError(409, "CONFLICT", by.customer ? "A technician is already booked, so this can't be cancelled online. Please call us." : "Only waiting leads can be cancelled here.");
    }
    await tx.update(leads).set({ status: "CANCELLED" }).where(eq(leads.id, id));
    await addActorEvent(tx, id, "CANCELLED", { reason, ...(by.customer ? { byCustomer: true } : {}) }, by);
    if (!by.customer) await audit(tx, { staffId: by.staffId ?? undefined, entity: "lead", entityId: id, action: "cancel", data: { reason } });
  });
}

/** The customer moves their visit while we're still finding a technician. The assign timer isn't reset (rule 4). */
export async function rescheduleWaitingLead(id: string, to: { requestedDate: string; timeSlot: TimeSlot }, by: LeadActor, check?: (lead: typeof leads.$inferSelect) => void | Promise<void>) {
  await db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw notFound("Lead not found");
    await check?.(lead);
    if (lead.status !== "NEW") throw new AppError(409, "CONFLICT", "A technician is already booked for this time. Please call us to change it.");
    checkBookingTime(to.requestedDate, to.timeSlot);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (to.requestedDate !== lead.requestedDate) changes.requestedDate = { from: lead.requestedDate, to: to.requestedDate };
    if (to.timeSlot !== lead.timeSlot) changes.timeSlot = { from: lead.timeSlot, to: to.timeSlot };
    if (!Object.keys(changes).length) throw badRequest("That's the time you already have.");
    await tx.update(leads).set({ requestedDate: to.requestedDate, timeSlot: to.timeSlot }).where(eq(leads.id, id));
    await addActorEvent(tx, id, "UPDATED", { changes }, by);
  });
}

/* ---------- reading ---------- */

const assignedTech = alias(inHouseTechnicians, "assigned_tech");
const eventVendor = alias(vendors, "event_vendor");

/** Which leads each inbox tab shows. */
function viewFilter(view: LeadView): SQL | undefined {
  switch (view) {
    case "waiting":
      return eq(leads.status, "NEW");
    case "vendor":
      return eq(leads.status, "TRANSFERRED");
    case "in_house":
      return eq(leads.status, "IN_HOUSE");
    case "closed":
      return inArray(leads.status, ["CANCELLED", "EXPIRED"]);
    default:
      return undefined;
  }
}

function listSelect() {
  return db
    .select({
      id: leads.id,
      status: leads.status,
      source: leads.source,
      customerName: customers.name,
      customerPhone: customers.phone,
      serviceCode: services.code,
      serviceName: services.name,
      areaName: areas.name,
      areaPincode: areas.pincode,
      problemText: leads.problemText,
      requestedDate: leads.requestedDate,
      timeSlot: leads.timeSlot,
      assignDeadlineAt: leads.assignDeadlineAt,
      createdAt: leads.createdAt,
      jobStatus: leads.jobStatus,
      assignedVendorName: vendors.businessName,
      assignedTechName: assignedTech.name,
      amcPlanName: amcContracts.planName,
    })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .leftJoin(vendors, eq(vendors.id, leads.assignedVendorId))
    .leftJoin(assignedTech, eq(assignedTech.id, leads.assignedInHouseTechId))
    .leftJoin(amcContracts, eq(amcContracts.id, leads.amcContractId));
}

type ListRow = Awaited<ReturnType<ReturnType<typeof listSelect>["execute"]>>[number];

const toListItem = (r: ListRow): LeadListItem => ({
  id: r.id,
  amcPlanName: r.amcPlanName ?? null,
  status: r.status,
  source: r.source,
  customerName: r.customerName,
  customerPhone: r.customerPhone,
  serviceCode: r.serviceCode,
  serviceName: r.serviceName,
  areaName: r.areaName,
  areaPincode: r.areaPincode,
  problemText: r.problemText,
  requestedDate: r.requestedDate,
  timeSlot: r.timeSlot,
  assignDeadlineAt: iso(r.assignDeadlineAt)!,
  createdAt: iso(r.createdAt)!,
  assignedTo: r.assignedVendorName ?? (r.assignedTechName ? `${r.assignedTechName} (in-house)` : null),
  jobStatus: r.jobStatus,
});

export async function listLeads(q: LeadListQuery) {
  const base: SQL[] = [];
  if (q.serviceId) base.push(eq(leads.serviceId, q.serviceId));
  if (q.areaId) base.push(eq(leads.areaId, q.areaId));
  if (q.vendorId) base.push(eq(leads.assignedVendorId, q.vendorId));
  if (q.q) {
    const term = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
    const digits = q.q.replace(/\D/g, "");
    base.push(or(ilike(customers.name, term), ...(digits.length >= 3 ? [ilike(customers.phone, `%${digits}%`)] : []))!);
  }

  const vf = viewFilter(q.view);
  const where = and(...base, ...(vf ? [vf] : []));
  const order =
    q.view === "waiting"
      ? [asc(leads.assignDeadlineAt)] // most urgent first
      : q.view === "all"
        ? [desc(leads.createdAt)]
        : [desc(leads.updatedAt)];

  const rows = await listSelect()
    .where(where)
    .orderBy(...order)
    .limit(LEADS_PAGE_SIZE + 1)
    .offset((q.page - 1) * LEADS_PAGE_SIZE);

  // tab counts use the same filters (service, area, search) but every status
  const countRows = await db
    .select({ status: leads.status, job: leads.jobStatus, n: count() })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .where(base.length ? and(...base) : undefined)
    .groupBy(leads.status, leads.jobStatus);
  const sum = (pred: (r: (typeof countRows)[number]) => boolean) => countRows.filter(pred).reduce((t, r) => t + r.n, 0);

  return {
    leads: rows.slice(0, LEADS_PAGE_SIZE).map(toListItem),
    hasMore: rows.length > LEADS_PAGE_SIZE,
    counts: {
      waiting: sum((r) => r.status === "NEW"),
      vendor: sum((r) => r.status === "TRANSFERRED"),
      in_house: sum((r) => r.status === "IN_HOUSE"),
      closed: sum((r) => r.status === "CANCELLED" || r.status === "EXPIRED"),
      all: sum(() => true),
    },
  };
}

export async function getLeadDetail(id: string): Promise<LeadDetail> {
  const [row] = await listSelect().where(eq(leads.id, id));
  if (!row) throw notFound("Lead not found");
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  const [customer] = await db.select().from(customers).where(eq(customers.id, lead!.customerId));
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(leads).where(eq(leads.customerId, lead!.customerId));
  const [assignedBy] = lead!.assignedByStaffId
    ? await db.select({ name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.id, lead!.assignedByStaffId))
    : [];
  const [vendor] = lead!.assignedVendorId
    ? await db.select({ id: vendors.id, businessName: vendors.businessName, phone: vendors.phone }).from(vendors).where(eq(vendors.id, lead!.assignedVendorId))
    : [];
  const [tech] = lead!.assignedInHouseTechId
    ? await db
        .select({ id: inHouseTechnicians.id, name: inHouseTechnicians.name, phone: inHouseTechnicians.phone })
        .from(inHouseTechnicians)
        .where(eq(inHouseTechnicians.id, lead!.assignedInHouseTechId))
    : [];
  // a reassigned lead can have several charges; show the current vendor's
  const [charged] = lead!.assignedVendorId
    ? await db
        .select({ change: pointsLedger.change })
        .from(pointsLedger)
        .where(and(eq(pointsLedger.leadId, id), eq(pointsLedger.vendorId, lead!.assignedVendorId), eq(pointsLedger.reason, "LEAD_TRANSFER")))
    : [];
  const bill = await getBill(db, id);
  const customerFlags = await flagsForCustomer(lead!.customerId);
  const alerts = await db
    .select({ kind: vendorAlerts.kind, push: vendorAlerts.pushStatus, sms: vendorAlerts.smsStatus, createdAt: vendorAlerts.createdAt, vendorName: vendors.businessName })
    .from(vendorAlerts)
    .innerJoin(vendors, eq(vendors.id, vendorAlerts.vendorId))
    .where(eq(vendorAlerts.leadId, id))
    .orderBy(desc(vendorAlerts.createdAt));
  const [vendorTech] = lead!.vendorTechnicianId
    ? await db.select({ name: vendorTechnicians.name, phone: vendorTechnicians.phone }).from(vendorTechnicians).where(eq(vendorTechnicians.id, lead!.vendorTechnicianId))
    : [];
  const events = await db
    .select({ e: leadEvents, by: staffUsers.name, byVendor: eventVendor.businessName })
    .from(leadEvents)
    .leftJoin(staffUsers, eq(staffUsers.id, leadEvents.actorStaffId))
    .leftJoin(eventVendor, eq(eventVendor.id, leadEvents.actorVendorId))
    .where(eq(leadEvents.leadId, id))
    .orderBy(desc(leadEvents.createdAt));

  return {
    ...toListItem(row),
    customerId: customer!.id,
    customerEmail: customer!.email,
    customerLeadCount: n,
    serviceId: lead!.serviceId,
    areaId: lead!.areaId,
    addressLine: lead!.addressLine,
    assignedAt: iso(lead!.assignedAt),
    assignedByName: assignedBy?.name ?? null,
    assignedVendor: vendor ?? null,
    assignedTechnician: tech ?? null,
    vendorTechnician: vendorTech ?? null,
    vendorAlerts: alerts.map((a) => ({ kind: a.kind as VendorAlertKind, vendorName: a.vendorName, push: a.push as AlertDelivery, sms: a.sms as AlertDelivery, createdAt: iso(a.createdAt)! })),
    pointsCharged: charged ? -charged.change : null,
    bill,
    customerFlags,
    complaint: await complaintForLead(id),
    onlinePayments: await onlinePaymentsFor(id),
    events: events.map(
      ({ e, by, byVendor }): LeadEventRow => ({
        id: e.id,
        type: e.type as LeadEventType,
        payload: e.payload,
        actorType: e.actorType,
        actorName: by ?? (byVendor ? `${byVendor} (vendor app)` : e.actorType === "CUSTOMER" ? "Customer (website)" : null),
        createdAt: iso(e.createdAt)!,
      }),
    ),
  };
}

/* ---------- timers (background) ---------- */

/** SQL for the moment a lead's booked slot ends, in India time. */
const slotEndsAt = sql`((${leads.requestedDate}::timestamp + make_interval(hours => case ${leads.timeSlot}
    when '09-12' then 12 when '12-15' then 15 when '15-18' then 18 else 21 end)) at time zone 'Asia/Kolkata')`;

/**
 * Runs every minute:
 * 1. Leads whose assign timer just ran out get a TIMER_ENDED history entry (once). They stay assignable, shown as overdue.
 * 2. Leads still waiting after their booked slot has ended are EXPIRED: the customer's time has passed.
 */
export async function runLeadTimers(now = new Date()) {
  // Two copies of the API (two terminals, or old and new server during a deploy) run this every minute.
  // A lock makes them take turns, so the second one sees the first one's rows and doesn't note a timer twice.
  const timerEnded = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('gizmocare.lead_timers'))`);
    return tx.execute<{ id: string }>(sql`
    insert into ${leadEvents} (lead_id, type, payload, actor_type)
    select l.id, 'TIMER_ENDED', '{}'::jsonb, 'SYSTEM'
    from ${leads} l
    where l.status = 'NEW' and l.assign_deadline_at < ${now}
      -- once per waiting period: a reassigned lead gets a fresh timer, so it can run out again
      and not exists (
        select 1 from ${leadEvents} e
        where e.lead_id = l.id and e.type = 'TIMER_ENDED'
          and e.created_at >= coalesce((select max(r.created_at) from ${leadEvents} r where r.lead_id = l.id and r.type = 'REASSIGNED'), '-infinity')
      )
    returning lead_id as id`);
  });

  const expired = await db.transaction(async (tx) => {
    const rows = await tx
      .update(leads)
      .set({ status: "EXPIRED" })
      .where(and(eq(leads.status, "NEW"), sql`${slotEndsAt} < ${now}`))
      .returning({ id: leads.id });
    if (rows.length) {
      await tx.insert(leadEvents).values(
        rows.map((r) => ({ leadId: r.id, type: "EXPIRED", payload: { reason: "Booked slot ended before the lead was assigned" }, actorType: "SYSTEM" as const })),
      );
    }
    return rows.length;
  });

  const ended = timerEnded.rowCount ?? 0;
  if (ended || expired) logger.info({ timerEnded: ended, expired }, "Lead timers");
  return { timerEnded: ended, expired };
}
