import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  indiaNow,
  LEADS_PAGE_SIZE,
  MAX_BOOKING_DAYS_AHEAD,
  TIME_SLOT_HOURS,
  type LeadDetail,
  type LeadEventRow,
  type LeadEventType,
  type LeadListItem,
  type LeadListQuery,
  type LeadStatus,
  type LeadView,
  type TimeSlot,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { areas, customers, inHouseTechnicians, leadEvents, leads, services, staffUsers, vendors } from "../../db/schema.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { iso } from "../../lib/params.js";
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
  e: { leadId: string; type: LeadEventType; payload?: Record<string, unknown>; staffId?: string | null },
) {
  await tx.insert(leadEvents).values({
    leadId: e.leadId,
    type: e.type,
    payload: e.payload ?? {},
    actorType: e.staffId ? "STAFF" : "SYSTEM",
    actorStaffId: e.staffId ?? null,
  });
}

/* ---------- reading ---------- */

const assignedTech = alias(inHouseTechnicians, "assigned_tech");

const VIEW_STATUSES: Record<LeadView, LeadStatus[] | null> = {
  waiting: ["NEW"],
  assigned: ["TRANSFERRED", "IN_HOUSE"],
  closed: ["CANCELLED", "EXPIRED"],
  all: null,
};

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
      assignedVendorName: vendors.businessName,
      assignedTechName: assignedTech.name,
    })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .leftJoin(vendors, eq(vendors.id, leads.assignedVendorId))
    .leftJoin(assignedTech, eq(assignedTech.id, leads.assignedInHouseTechId));
}

type ListRow = Awaited<ReturnType<ReturnType<typeof listSelect>["execute"]>>[number];

const toListItem = (r: ListRow): LeadListItem => ({
  id: r.id,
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
});

export async function listLeads(q: LeadListQuery) {
  const base: SQL[] = [];
  if (q.serviceId) base.push(eq(leads.serviceId, q.serviceId));
  if (q.areaId) base.push(eq(leads.areaId, q.areaId));
  if (q.q) {
    const term = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
    const digits = q.q.replace(/\D/g, "");
    base.push(or(ilike(customers.name, term), ...(digits.length >= 3 ? [ilike(customers.phone, `%${digits}%`)] : []))!);
  }

  const statuses = VIEW_STATUSES[q.view];
  const where = and(...base, ...(statuses ? [inArray(leads.status, statuses)] : []));
  const order =
    q.view === "waiting"
      ? [asc(leads.assignDeadlineAt)] // most urgent first
      : q.view === "assigned"
        ? [desc(leads.assignedAt)]
        : q.view === "closed"
          ? [desc(leads.updatedAt)]
          : [desc(leads.createdAt)];

  const rows = await listSelect()
    .where(where)
    .orderBy(...order)
    .limit(LEADS_PAGE_SIZE + 1)
    .offset((q.page - 1) * LEADS_PAGE_SIZE);

  // tab counts use the same filters (service, area, search) but every status
  const countRows = await db
    .select({ status: leads.status, n: count() })
    .from(leads)
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .where(base.length ? and(...base) : undefined)
    .groupBy(leads.status);
  const by = Object.fromEntries(countRows.map((r) => [r.status, r.n])) as Partial<Record<LeadStatus, number>>;
  const sum = (s: LeadStatus[]) => s.reduce((t, x) => t + (by[x] ?? 0), 0);

  return {
    leads: rows.slice(0, LEADS_PAGE_SIZE).map(toListItem),
    hasMore: rows.length > LEADS_PAGE_SIZE,
    counts: {
      waiting: sum(["NEW"]),
      assigned: sum(["TRANSFERRED", "IN_HOUSE"]),
      closed: sum(["CANCELLED", "EXPIRED"]),
      all: sum(["NEW", "TRANSFERRED", "IN_HOUSE", "CANCELLED", "EXPIRED"]),
    },
  };
}

export async function getLeadDetail(id: string): Promise<LeadDetail> {
  const [row] = await listSelect().where(eq(leads.id, id));
  if (!row) throw notFound("Lead not found");
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  const [customer] = await db.select().from(customers).where(eq(customers.id, lead!.customerId));
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(leads).where(eq(leads.customerId, lead!.customerId));
  const events = await db
    .select({ e: leadEvents, by: staffUsers.name })
    .from(leadEvents)
    .leftJoin(staffUsers, eq(staffUsers.id, leadEvents.actorStaffId))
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
    events: events.map(
      ({ e, by }): LeadEventRow => ({
        id: e.id,
        type: e.type as LeadEventType,
        payload: e.payload,
        actorType: e.actorType,
        actorName: by,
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
  const timerEnded = await db.execute<{ id: string }>(sql`
    insert into ${leadEvents} (lead_id, type, payload, actor_type)
    select l.id, 'TIMER_ENDED', '{}'::jsonb, 'SYSTEM'
    from ${leads} l
    where l.status = 'NEW' and l.assign_deadline_at < ${now}
      and not exists (select 1 from ${leadEvents} e where e.lead_id = l.id and e.type = 'TIMER_ENDED')
    returning lead_id as id`);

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
