import { asc, eq } from "drizzle-orm";
import type { CustomerBill, CustomerTechnician, CustomerTimelineItem, JobStatus, LeadEventType, TimeSlot } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { inHouseTechnicians, leadEvents, vendors, vendorTechnicians } from "../../db/schema.js";
import { iso } from "../../lib/params.js";
import { getBill } from "../leads/jobs.service.js";

/**
 * What a customer may see about their own booking. Built from scratch (never from Center's lead detail),
 * so staff names, internal notes, flags, credits and commission can't leak by accident.
 */

export async function technicianFor(lead: { assignedVendorId: string | null; assignedInHouseTechId: string | null; vendorTechnicianId: string | null }): Promise<CustomerTechnician | null> {
  if (lead.assignedVendorId) {
    const [v] = await db.select({ name: vendors.businessName }).from(vendors).where(eq(vendors.id, lead.assignedVendorId));
    const [tech] = lead.vendorTechnicianId ? await db.select({ name: vendorTechnicians.name }).from(vendorTechnicians).where(eq(vendorTechnicians.id, lead.vendorTechnicianId)) : [];
    return v ? { kind: "VENDOR", businessName: v.name, personName: tech?.name ?? null } : null;
  }
  if (lead.assignedInHouseTechId) {
    const [t] = await db.select({ name: inHouseTechnicians.name }).from(inHouseTechnicians).where(eq(inHouseTechnicians.id, lead.assignedInHouseTechId));
    return { kind: "IN_HOUSE", businessName: "GizmoCare", personName: t?.name ?? null };
  }
  return null;
}

export async function billFor(leadId: string): Promise<CustomerBill | null> {
  const b = await getBill(db, leadId);
  if (!b) return null;
  return {
    invoiceNumber: b.invoiceNumber,
    repaired: b.repaired,
    items: b.items.map((i) => ({ description: i.description, kind: i.kind, quantity: i.quantity, unitPricePaise: i.unitPricePaise, partQuality: i.partQuality, lineTotalPaise: i.lineTotalPaise })),
    visitChargePaise: b.visitChargePaise,
    itemsTotalPaise: b.itemsTotalPaise,
    totalPaise: b.totalPaise,
    warrantyDays: b.warrantyDays,
    warrantyNote: b.warrantyNote,
    paid: Boolean(b.paidAt),
    paidAt: b.paidAt,
    paidHow: b.paymentMethod === "IN_APP" ? "ONLINE" : b.paymentMethod === "DIRECT_TO_VENDOR" ? "TECHNICIAN" : b.paymentMethod === "DIRECT_TO_GIZMOCARE" ? "GIZMOCARE" : null,
  };
}

/** History in customer words. Anything not listed here (notes, timers, flags, technician hand-overs) stays private. */
export async function timelineFor(leadId: string): Promise<CustomerTimelineItem[]> {
  const rows = await db
    .select({ type: leadEvents.type, payload: leadEvents.payload, at: leadEvents.createdAt })
    .from(leadEvents)
    .where(eq(leadEvents.leadId, leadId))
    .orderBy(asc(leadEvents.createdAt), asc(leadEvents.id));
  const out: CustomerTimelineItem[] = [];
  let billSeen = false;
  for (const r of rows) {
    const at = iso(r.at)!;
    const p = (r.payload ?? {}) as Record<string, unknown>;
    switch (r.type as LeadEventType) {
      case "CREATED":
        out.push({ kind: "BOOKED", at });
        break;
      case "UPDATED": {
        const ch = (p.changes ?? {}) as Record<string, { to?: unknown }>;
        if (ch.requestedDate || ch.timeSlot) {
          // the new time, read from the change itself (the lead may have moved again since)
          const date = (ch.requestedDate?.to as string | undefined) ?? undefined;
          const slot = (ch.timeSlot?.to as TimeSlot | undefined) ?? undefined;
          out.push({ kind: "TIME_CHANGED", at, ...(date ? { date } : {}), ...(slot ? { timeSlot: slot } : {}) });
        } else out.push({ kind: "DETAILS_CHANGED", at });
        break;
      }
      case "TRANSFERRED":
      case "IN_HOUSE":
        out.push({ kind: "TECHNICIAN_CONFIRMED", at });
        break;
      case "REASSIGNED":
        out.push({ kind: "FINDING_AGAIN", at });
        break;
      case "JOB_UPDATED": {
        const to = p.to as JobStatus | undefined;
        if (to === "IN_WORKSHOP") out.push({ kind: "IN_WORKSHOP", at });
        else if (to === "REPAIRED") out.push({ kind: p.from === "IN_WORKSHOP" ? "REPAIRED_WORKSHOP" : "REPAIRED_HOME", at });
        else if (to === "NOT_REPAIRED") out.push({ kind: "NOT_REPAIRED", at });
        break;
      }
      case "BILL_SAVED":
        out.push({ kind: billSeen ? "BILL_UPDATED" : "BILL_READY", at });
        billSeen = true;
        break;
      case "PAID":
        out.push({ kind: "PAID", at });
        break;
      case "CANCELLED":
        out.push({ kind: "CANCELLED", at });
        break;
      case "EXPIRED":
        out.push({ kind: "NOT_BOOKED", at });
        break;
      default:
        break;
    }
  }
  return out;
}
