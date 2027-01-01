/**
 * Step 5: after a lead is assigned. Job stages, the bill, payment, and reassigning.
 * Until the vendor app exists, the ops team records these after talking to the vendor or technician.
 */
import { asc, and, eq, sql } from "drizzle-orm";
import {
  billTotals,
  indiaNow,
  JOB_ACTION_LABELS,
  JOB_MOVES,
  JOB_STATUS_LABELS,
  TIME_SLOT_HOURS,
  type BillInput,
  type BillRow,
  type JobActionInput,
  type PaymentInput,
  type ReassignInput,
  type TimeSlot,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { amcContracts, billItems, bills, inHouseTechnicians, invoiceCounters, leads, paymentOrders, pointsLedger, services, vendors } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";
import { getSettings } from "../../lib/settings.js";
import { kickDelivery, queueAlert } from "../../lib/alerts.js";
import { addLeadEvent, checkBookingTime } from "./leads.service.js";

/**
 * Who is doing it: a staff member (Center) or, from the vendor app, the vendor.
 * A vendor may only act on a job transferred to them (checked after the lead row is locked, so a
 * reassignment at the same moment can't slip through). Anything else looks like "not found".
 */
export type JobActor = { staffId?: string; vendorId?: string; customer?: boolean };
const actorOf = (a: string | undefined | JobActor): JobActor => (typeof a === "object" ? a : { staffId: a });

async function lockAssignedLead(tx: Tx, leadId: string, actor: JobActor = {}) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
  if (!lead) throw notFound("Lead not found");
  if (actor.vendorId && (lead.status !== "TRANSFERRED" || lead.assignedVendorId !== actor.vendorId)) throw notFound("Job not found");
  if (lead.status !== "TRANSFERRED" && lead.status !== "IN_HOUSE") throw conflict("This lead isn't assigned yet.");
  return lead;
}

/* ---------- job stages ---------- */

export async function updateJob(leadId: string, input: JobActionInput, by: string | undefined | JobActor) {
  const actor = actorOf(by);
  const staffId = actor.staffId;
  await db.transaction(async (tx) => {
    const lead = await lockAssignedLead(tx, leadId, actor);
    const from = lead.jobStatus!;
    const to = JOB_MOVES[from]?.[input.action];
    if (!to) throw conflict(`Can't mark "${JOB_ACTION_LABELS[input.action]}" while the job is "${JOB_STATUS_LABELS[from].toLowerCase()}".`);
    await tx.update(leads).set({ jobStatus: to }).where(eq(leads.id, leadId));
    await addLeadEvent(tx, { leadId, type: "JOB_UPDATED", payload: { action: input.action, from, to, ...(input.note ? { note: input.note } : {}) }, staffId, vendorId: actor.vendorId });
  });
}

/* ---------- bill ---------- */

export async function getBill(tx: Tx | typeof db, leadId: string): Promise<BillRow | null> {
  const [bill] = await tx.select().from(bills).where(eq(bills.leadId, leadId));
  if (!bill) return null;
  const items = await tx.select().from(billItems).where(eq(billItems.billId, bill.id)).orderBy(asc(billItems.position));
  return {
    id: bill.id,
    invoiceNumber: bill.invoiceNumber,
    repaired: bill.repaired,
    visitChargePaise: bill.visitChargePaise,
    itemsTotalPaise: bill.itemsTotalPaise,
    totalPaise: bill.totalPaise,
    warrantyDays: bill.warrantyDays,
    warrantyNote: bill.warrantyNote,
    items: items.map((i) => ({
      id: i.id,
      kind: i.kind,
      description: i.description,
      quantity: i.quantity,
      unitPricePaise: i.unitPricePaise,
      partQuality: i.partQuality,
      lineTotalPaise: i.lineTotalPaise,
    })),
    paymentMethod: bill.paymentMethod,
    paymentReference: bill.paymentReference,
    paidAt: iso(bill.paidAt),
    commissionPercent: bill.commissionBps === null ? null : bill.commissionBps / 100,
    commissionPaise: bill.commissionPaise,
    updatedAt: iso(bill.updatedAt)!,
  };
}

/** Creates or replaces the bill while it is unpaid. Rules 14 and 15. */
export async function saveBill(leadId: string, input: BillInput, by: string | undefined | JobActor) {
  const actor = actorOf(by);
  const staffId = actor.staffId;
  await db.transaction(async (tx) => {
    const lead = await lockAssignedLead(tx, leadId, actor);
    if (lead.jobStatus === "COMPLETED") throw conflict("This bill is paid and can't be changed.");
    if (lead.jobStatus !== "REPAIRED" && lead.jobStatus !== "NOT_REPAIRED") {
      throw conflict("Record the visit outcome first (repaired or not repaired), then make the bill.");
    }
    const repaired = lead.jobStatus === "REPAIRED";
    if (!repaired && input.items.length) {
      throw badRequest("Some fields are not valid", { items: ["The device wasn't repaired, so the bill is the visit charge only. Remove the parts and labour."] });
    }
    if (repaired && (input.warrantyDays === null || input.warrantyDays === undefined)) {
      throw badRequest("Some fields are not valid", { warrantyDays: ["State the vendor's warranty (0 days if there is none)"] });
    }

    const [existing] = await tx.select().from(bills).where(eq(bills.leadId, leadId));
    // The vendor types their own visit charge on the bill. AMC service visits: the plan covers the visit (parts only, if any).
    // An older app that doesn't send it keeps the bill's earlier charge, or the service's old default on a first bill.
    let visitChargePaise: number;
    if (lead.amcContractId) visitChargePaise = 0;
    else if (input.visitChargePaise !== undefined) visitChargePaise = input.visitChargePaise;
    else if (existing) visitChargePaise = existing.visitChargePaise;
    else {
      const [svc] = await tx.select({ v: services.visitChargePaise }).from(services).where(eq(services.id, lead.serviceId));
      visitChargePaise = svc!.v;
    }
    const totals = billTotals({ repaired, visitChargePaise, items: input.items });
    const values = {
      leadId,
      vendorId: lead.assignedVendorId,
      inHouseTechId: lead.assignedInHouseTechId,
      repaired,
      visitChargePaise,
      itemsTotalPaise: totals.itemsTotalPaise,
      totalPaise: totals.totalPaise,
      warrantyDays: repaired ? (input.warrantyDays ?? null) : null,
      warrantyNote: repaired ? input.warrantyNote || null : null,
      createdByStaffId: staffId ?? null,
    };

    let billId: string;
    if (existing) {
      billId = existing.id;
      await tx.update(bills).set(values).where(eq(bills.id, billId));
      await tx.delete(billItems).where(eq(billItems.billId, billId));
    } else {
      const [b] = await tx.insert(bills).values(values).returning({ id: bills.id });
      billId = b!.id;
    }
    if (input.items.length) {
      await tx.insert(billItems).values(
        input.items.map((i, position) => ({
          billId,
          position,
          kind: i.kind,
          description: i.description,
          quantity: i.quantity,
          unitPricePaise: i.unitPricePaise,
          partQuality: i.kind === "PART" ? (i.partQuality ?? null) : null,
          lineTotalPaise: i.quantity * i.unitPricePaise,
        })),
      );
    }
    await addLeadEvent(tx, {
      leadId,
      type: "BILL_SAVED",
      payload: { totalPaise: totals.totalPaise, items: input.items.length, edited: Boolean(existing) },
      staffId,
      vendorId: actor.vendorId,
    });
    // a payment window opened for the old total must not pay the new bill
    await tx
      .update(paymentOrders)
      .set({ status: "STALE", updatedAt: new Date() })
      .where(and(eq(paymentOrders.leadId, leadId), eq(paymentOrders.status, "CREATED")));
  });
}

/* ---------- payment ---------- */

/** Indian financial year (April–March) for a moment, in India time: "2026-27". */
export function financialYear(now = new Date()) {
  const { date } = indiaNow(now);
  const [y, m] = date.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Next bill number for this financial year, e.g. GC/2026-27/000042. Safe when two payments happen at once. */
async function nextInvoiceNumber(tx: Tx) {
  const fy = financialYear();
  const [row] = await tx
    .insert(invoiceCounters)
    .values({ financialYear: fy, lastNumber: 1 })
    .onConflictDoUpdate({ target: invoiceCounters.financialYear, set: { lastNumber: sql`${invoiceCounters.lastNumber} + 1`, updatedAt: new Date() } })
    .returning({ n: invoiceCounters.lastNumber });
  return `GC/${fy}/${String(row!.n).padStart(6, "0")}`;
}

export async function recordPayment(leadId: string, input: PaymentInput, by: string | undefined | JobActor) {
  const { commissionPercent } = await getSettings();
  await db.transaction((tx) => recordPaymentInTx(tx, leadId, input, actorOf(by), commissionPercent));
}

/**
 * Marks the bill paid and completes the job, inside the caller's transaction (the online-payment code
 * calls this with its payment row already locked). Returns the vendor and total for follow-up alerts.
 */
export async function recordPaymentInTx(tx: Tx, leadId: string, input: PaymentInput, actor: JobActor, commissionPercent: number) {
  const staffId = actor.staffId;
  const lead = await lockAssignedLead(tx, leadId, actor);
  if (lead.jobStatus === "COMPLETED") throw conflict("Payment is already recorded for this job.");
  const [bill] = await tx.select().from(bills).where(eq(bills.leadId, leadId)).for("update");
  if (!bill) throw conflict("Make the bill before recording payment.");

  const isVendorJob = lead.status === "TRANSFERRED";
  if (input.method === "AMC_COVERED") {
    // nothing for the customer to pay: an AMC visit with no parts
    if (!lead.amcContractId) throw badRequest("Some fields are not valid", { method: ["Only AMC visits can be covered by a plan."] });
    if (bill.totalPaise !== 0) throw badRequest("Some fields are not valid", { method: ["The bill has parts to pay for, so the customer pays for them (in the app or directly)."] });
  } else {
    const allowed = isVendorJob ? ["IN_APP", "DIRECT_TO_VENDOR"] : ["IN_APP", "DIRECT_TO_GIZMOCARE"];
    if (!allowed.includes(input.method)) {
      throw badRequest("Some fields are not valid", { method: [isVendorJob ? "For a vendor job, the customer pays in the app or to the vendor." : "For an in-house job, the customer pays in the app or to GizmoCare."] });
    }
    if (bill.totalPaise === 0) throw badRequest("Some fields are not valid", { method: ["Nothing to pay on this bill."] });
  }
  // AMC visit by a vendor: GizmoCare owes them the plan's per-visit fee (copied now, so plan edits don't change it)
  let amcVendorFeePaise: number | null = null;
  if (isVendorJob && lead.amcContractId) {
    const [c] = await tx.select({ fee: amcContracts.vendorFeePaise }).from(amcContracts).where(eq(amcContracts.id, lead.amcContractId));
    amcVendorFeePaise = c?.fee ?? 0;
  }

  // GizmoCare's commission only applies when a customer pays a VENDOR's bill through the app (rule 16)
  const commissionBps = isVendorJob && input.method === "IN_APP" ? Math.round(commissionPercent * 100) : null;
  const commissionPaise = commissionBps === null ? null : Math.round((bill.totalPaise * commissionBps) / 10_000);

  const invoiceNumber = await nextInvoiceNumber(tx);
  await tx
    .update(bills)
    .set({ invoiceNumber, paymentMethod: input.method, paymentReference: input.reference || null, paidAt: new Date(), commissionBps, commissionPaise, amcVendorFeePaise })
    .where(eq(bills.id, bill.id));
  await tx.update(leads).set({ jobStatus: "COMPLETED" }).where(eq(leads.id, leadId));
  await addLeadEvent(tx, {
    leadId,
    type: "PAID",
    payload: { method: input.method, totalPaise: bill.totalPaise, commissionPaise, invoiceNumber, ...(input.reference ? { reference: input.reference } : {}) },
    staffId,
    vendorId: actor.vendorId,
    customer: actor.customer,
  });
  await audit(tx, { staffId, vendorId: actor.vendorId, entity: "lead", entityId: leadId, action: "payment", data: { method: input.method, totalPaise: bill.totalPaise, commissionPaise } });
  return { vendorId: isVendorJob ? lead.assignedVendorId : null, totalPaise: bill.totalPaise, serviceId: lead.serviceId };
}

/* ---------- reassign ---------- */

/** When the booked slot ends, as a moment in time (India time). */
export function slotEndsAt(date: string, slot: TimeSlot) {
  const h = String(TIME_SLOT_HOURS[slot].end).padStart(2, "0");
  return new Date(`${date}T${h}:00:00+05:30`);
}

/**
 * Takes the lead back from a vendor or in-house technician BEFORE the visit, so the team can assign it again.
 * The first vendor keeps the charge: credits are NOT returned (owner's decision, 19 Dec 2026).
 * The lead waits again with a fresh assign timer.
 */
export async function reassignLead(leadId: string, input: ReassignInput, staffId: string | undefined) {
  const { leadTimerMinutes } = await getSettings();
  await db.transaction(async (tx) => {
    const lead = await lockAssignedLead(tx, leadId);
    if (lead.jobStatus !== "SCHEDULED") {
      throw conflict(`A lead can only be reassigned before the visit. This job is "${JOB_STATUS_LABELS[lead.jobStatus!].toLowerCase()}".`);
    }

    const newDate = input.requestedDate ?? lead.requestedDate;
    const newSlot = input.timeSlot ?? lead.timeSlot;
    if (input.requestedDate || input.timeSlot) {
      checkBookingTime(newDate, newSlot);
    } else if (slotEndsAt(lead.requestedDate, lead.timeSlot) <= new Date()) {
      throw badRequest("Some fields are not valid", { requestedDate: ["The booked slot has passed. Pick a new day and slot with the customer."] });
    }

    let fromName = "";
    let pointsKept: number | null = null;
    if (lead.assignedVendorId) {
      const [v] = await tx.select({ name: vendors.businessName }).from(vendors).where(eq(vendors.id, lead.assignedVendorId));
      fromName = v?.name ?? "";
      const [charge] = await tx
        .select({ change: pointsLedger.change })
        .from(pointsLedger)
        .where(and(eq(pointsLedger.leadId, leadId), eq(pointsLedger.vendorId, lead.assignedVendorId), eq(pointsLedger.reason, "LEAD_TRANSFER")));
      pointsKept = charge ? -charge.change : null;
    } else if (lead.assignedInHouseTechId) {
      const [t] = await tx.select({ name: inHouseTechnicians.name }).from(inHouseTechnicians).where(eq(inHouseTechnicians.id, lead.assignedInHouseTechId));
      fromName = t ? `${t.name} (in-house)` : "";
    }

    await tx
      .update(leads)
      .set({
        status: "NEW",
        jobStatus: null,
        assignedVendorId: null,
        vendorTechnicianId: null, // the shop's technician goes with the shop
        assignedInHouseTechId: null,
        assignedAt: null,
        assignedByStaffId: null,
        requestedDate: newDate,
        timeSlot: newSlot,
        assignDeadlineAt: new Date(Date.now() + leadTimerMinutes * 60_000),
      })
      .where(eq(leads.id, leadId));
    if (lead.assignedVendorId) {
      const [svc] = await tx.select({ name: services.name }).from(services).where(eq(services.id, lead.serviceId));
      await queueAlert(tx, { vendorId: lead.assignedVendorId, kind: "JOB_REMOVED", leadId, data: { service: svc?.name ?? "" } });
    }
    await addLeadEvent(tx, {
      leadId,
      type: "REASSIGNED",
      payload: {
        from: fromName,
        fromVendorId: lead.assignedVendorId,
        reason: input.reason,
        pointsKept,
        timerMinutes: leadTimerMinutes,
        ...(newDate !== lead.requestedDate || newSlot !== lead.timeSlot ? { newDate, newSlot } : {}),
      },
      staffId,
    });
    await audit(tx, { staffId, entity: "lead", entityId: leadId, action: "reassign", data: { from: fromName, reason: input.reason, pointsKept } });
  });
  kickDelivery();
}
