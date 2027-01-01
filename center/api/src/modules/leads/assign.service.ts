/**
 * Step 4: suggesting vendors and assigning a lead (transfer to a vendor, or in-house).
 * The ranking lives in rankVendors() so it is easy to change once the business decides (Agent.md §14).
 */
import { and, eq, gt, sql } from "drizzle-orm";
import {
  LEAD_STATUS_LABELS,
  type LeadInHouseInput,
  type LeadSuggestions,
  type LeadTransferInput,
  type TimeSlot,
  type TechnicianSuggestion,
  type VendorBlocker,
  type VendorLeadView,
  type VendorSuggestion,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import {
  areas,
  inHouseTechnicians,
  inHouseTechnicianServices,
  leads,
  pointsLedger,
  services,
  staffUsers,
  vendorAreas,
  vendors,
  vendorServices,
  vendorSubscriptions,
  vendorTechnicians,
  leadEvents,
} from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { fmtVisit, kickDelivery, queueAlert } from "../../lib/alerts.js";
import { getSettings } from "../../lib/settings.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { changePoints, type Tx } from "../../lib/points.js";
import { addLeadEvent } from "./leads.service.js";

/* ---------- suggestions ---------- */

type Candidate = Omit<VendorSuggestion, "eligible" | "blockers" | "reason">;

/**
 * Default ranking (until the business picks one):
 * 1. can take it now and covers the area, 2. can take it but is outside their area, 3. blocked;
 * then fewest leads in the last 7 days (shares work fairly), then longest since their last lead, then most credits.
 */
export function rankVendors(list: Candidate[], costPoints: number, areaName: string, amc = false): VendorSuggestion[] {
  const scored = list.map((v) => {
    const blockers: VendorBlocker[] = [];
    if (!v.hasActivePlan && !amc) blockers.push("NO_ACTIVE_PLAN");
    if (v.pointsBalance < costPoints) blockers.push("NOT_ENOUGH_POINTS");
    const eligible = blockers.length === 0;
    const reason = !v.hasActivePlan && !amc
      ? "No active plan: add a plan before transferring."
      : v.pointsBalance < costPoints
        ? `Has ${v.pointsBalance} credits, needs ${costPoints}. Recharge to transfer.`
        : v.hadThisLead
          ? "Had this lead before. Transferring again takes credits again."
        : !v.coversArea
          ? `Doesn't usually cover ${areaName}. ${v.leadsLast7Days} lead${v.leadsLast7Days === 1 ? "" : "s"} this week.`
          : `${v.leadsLast7Days} lead${v.leadsLast7Days === 1 ? "" : "s"} in the last 7 days.`;
    // a lead taken back from a vendor goes to someone else first: they would pay for it twice
    const group = !eligible ? 3 : v.hadThisLead ? 2 : v.coversArea ? 0 : 1;
    return { ...v, eligible, blockers, reason, group };
  });
  scored.sort(
    (a, b) =>
      a.group - b.group ||
      a.leadsLast7Days - b.leadsLast7Days ||
      (a.lastLeadAt ? Date.parse(a.lastLeadAt) : 0) - (b.lastLeadAt ? Date.parse(b.lastLeadAt) : 0) ||
      b.pointsBalance - a.pointsBalance,
  );
  return scored.map(({ group: _group, ...v }) => v);
}

export async function getSuggestions(leadId: string): Promise<LeadSuggestions> {
  const [lead] = await db
    .select({ lead: leads, cost: services.leadPointCost, areaName: areas.name })
    .from(leads)
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .where(eq(leads.id, leadId));
  if (!lead) throw notFound("Lead not found");
  const { serviceId, areaId, requestedDate } = lead.lead;

  // approved vendors who do this service
  const rows = await db
    .select({
      id: vendors.id,
      businessName: vendors.businessName,
      ownerName: vendors.ownerName,
      phone: vendors.phone,
      type: vendors.type,
      pointsBalance: sql<number>`coalesce((select sum(${pointsLedger.change}) from ${pointsLedger} where ${pointsLedger.vendorId} = ${vendors.id}), 0)::int`,
      hasActivePlan: sql<boolean>`exists (select 1 from ${vendorSubscriptions} s where s.vendor_id = ${vendors.id} and s.status = 'ACTIVE' and s.ends_at > now())`,
      coversArea: sql<boolean>`exists (select 1 from ${vendorAreas} va where va.vendor_id = ${vendors.id} and va.area_id = ${areaId})`,
      activeTechnicians: sql<number>`(select count(*) from ${vendorTechnicians} t where t.vendor_id = ${vendors.id} and t.is_active)::int`,
      leadsLast7Days: sql<number>`(select count(*) from ${leads} l where l.assigned_vendor_id = ${vendors.id} and l.assigned_at > now() - interval '7 days')::int`,
      lastLeadAt: sql<Date | null>`(select max(l.assigned_at) from ${leads} l where l.assigned_vendor_id = ${vendors.id})`,
      hadThisLead: sql<boolean>`exists (select 1 from ${leadEvents} le where le.lead_id = ${leadId} and le.type = 'TRANSFERRED' and le.payload->>'vendorId' = ${vendors.id}::text)`,
    })
    .from(vendors)
    .innerJoin(vendorServices, and(eq(vendorServices.vendorId, vendors.id), eq(vendorServices.serviceId, serviceId)))
    .where(eq(vendors.status, "APPROVED"));

  const candidates: Candidate[] = rows.map((r) => ({
    ...r,
    // raw sql max() comes back as a string from the driver
    lastLeadAt: r.lastLeadAt ? new Date(r.lastLeadAt).toISOString() : null,
  }));

  const techRows = await db
    .select({
      id: inHouseTechnicians.id,
      name: inHouseTechnicians.name,
      phone: inHouseTechnicians.phone,
      jobsThatDay: sql<number>`(select count(*) from ${leads} l where l.assigned_in_house_tech_id = ${inHouseTechnicians.id}
                                and l.status = 'IN_HOUSE' and l.requested_date = ${requestedDate})::int`,
    })
    .from(inHouseTechnicians)
    .innerJoin(
      inHouseTechnicianServices,
      and(eq(inHouseTechnicianServices.technicianId, inHouseTechnicians.id), eq(inHouseTechnicianServices.serviceId, serviceId)),
    )
    .where(eq(inHouseTechnicians.isActive, true));
  const technicians: TechnicianSuggestion[] = techRows.sort((a, b) => a.jobsThatDay - b.jobsThatDay || a.name.localeCompare(b.name));

  const cost = lead.lead.amcContractId ? 0 : lead.cost; // AMC visits cost no credits (rule 21l)
  return { costPoints: cost, vendors: rankVendors(candidates, cost, lead.areaName, Boolean(lead.lead.amcContractId)), technicians };
}

/* ---------- assigning ---------- */

/** Locks the lead and makes sure it is still waiting. Always lock the lead BEFORE the vendor (avoids deadlocks). */
async function lockWaitingLead(tx: Tx, leadId: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
  if (!lead) throw notFound("Lead not found");
  if (lead.status !== "NEW") {
    let by = "";
    if (lead.assignedByStaffId) {
      const [s] = await tx.select({ name: staffUsers.name }).from(staffUsers).where(eq(staffUsers.id, lead.assignedByStaffId));
      if (s) by = ` by ${s.name}`;
    }
    throw conflict(`This lead is already ${LEAD_STATUS_LABELS[lead.status].toLowerCase()}${by}. Refresh to see the latest.`);
  }
  return lead;
}

export async function transferLead(leadId: string, input: LeadTransferInput, staffId: string | undefined) {
  await db.transaction(async (tx) => {
    const lead = await lockWaitingLead(tx, leadId);
    const [svc] = await tx.select().from(services).where(eq(services.id, lead.serviceId));
    const [area] = await tx.select({ name: areas.name }).from(areas).where(eq(areas.id, lead.areaId));
    const [vendor] = await tx.select().from(vendors).where(eq(vendors.id, input.vendorId));
    if (!vendor) throw badRequest("This vendor doesn't exist");
    if (vendor.status !== "APPROVED") throw conflict(`${vendor.businessName} is ${vendor.status.toLowerCase()}, so they can't get leads.`);

    const [offers] = await tx
      .select({ id: vendorServices.vendorId })
      .from(vendorServices)
      .where(and(eq(vendorServices.vendorId, vendor.id), eq(vendorServices.serviceId, lead.serviceId)));
    if (!offers) throw conflict(`${vendor.businessName} doesn't do ${svc!.name.toLowerCase()}.`);

    const [covers] = await tx
      .select({ id: vendorAreas.vendorId })
      .from(vendorAreas)
      .where(and(eq(vendorAreas.vendorId, vendor.id), eq(vendorAreas.areaId, lead.areaId)));
    if (!covers && !input.outsideArea) {
      throw conflict(`${vendor.businessName} doesn't usually cover ${area!.name}. Confirm they'll go there and add a note to transfer anyway.`);
    }

    // AMC visits: GizmoCare pays the vendor a fee instead, so no plan or credits are needed
    const isAmc = Boolean(lead.amcContractId);
    const cost = isAmc ? 0 : svc!.leadPointCost;
    let ledger: { balanceAfter: number } | null = null;
    if (!isAmc) {
      const [sub] = await tx
        .select({ id: vendorSubscriptions.id })
        .from(vendorSubscriptions)
        // an ended plan stays ACTIVE until the expiry job runs, so check the date too
        .where(and(eq(vendorSubscriptions.vendorId, vendor.id), eq(vendorSubscriptions.status, "ACTIVE"), gt(vendorSubscriptions.endsAt, new Date())));
      if (!sub) throw conflict(`${vendor.businessName} has no active plan. Add a plan first.`);
      // takes the credits (locks the vendor; throws "Not enough credits")
      ledger = await changePoints(tx, {
        vendorId: vendor.id,
        change: -cost,
        reason: "LEAD_TRANSFER",
        leadId: lead.id,
        subscriptionId: sub.id,
        note: `${svc!.name} lead · ${area!.name}`,
        staffId,
      });
    }

    await tx
      .update(leads)
      .set({ status: "TRANSFERRED", jobStatus: "SCHEDULED", assignedVendorId: vendor.id, assignedAt: new Date(), assignedByStaffId: staffId ?? null })
      .where(eq(leads.id, lead.id));
    await addLeadEvent(tx, {
      leadId: lead.id,
      type: "TRANSFERRED",
      payload: {
        vendorId: vendor.id,
        vendorName: vendor.businessName,
        points: cost,
        ...(ledger ? { balanceAfter: ledger.balanceAfter } : { amc: true }),
        outsideArea: !covers,
        ...(input.note ? { note: input.note } : {}),
      },
      staffId,
    });
    await audit(tx, {
      staffId,
      entity: "lead",
      entityId: lead.id,
      action: "transfer",
      data: { vendorId: vendor.id, points: cost, outsideArea: !covers, ...(isAmc ? { amc: true } : {}) },
    });
    // tell the vendor (push / SMS / in-app); no customer details in the alert
    await queueAlert(tx, { vendorId: vendor.id, kind: "NEW_JOB", leadId: lead.id, data: { service: svc!.name, area: area!.name, when: fmtVisit(lead.requestedDate, lead.timeSlot as TimeSlot) } });
    const { lowPointsThreshold } = await getSettings();
    const before = ledger ? ledger.balanceAfter + cost : 0;
    if (ledger && ledger.balanceAfter <= lowPointsThreshold && before > lowPointsThreshold) {
      await queueAlert(tx, { vendorId: vendor.id, kind: "LOW_POINTS", data: { balance: ledger.balanceAfter } });
    }
  });
  kickDelivery();
}

export async function assignInHouse(leadId: string, input: LeadInHouseInput, staffId: string | undefined) {
  await db.transaction(async (tx) => {
    const lead = await lockWaitingLead(tx, leadId);
    const [tech] = await tx.select().from(inHouseTechnicians).where(eq(inHouseTechnicians.id, input.technicianId));
    if (!tech) throw badRequest("This technician doesn't exist");
    if (!tech.isActive) throw conflict(`${tech.name} is switched off.`);
    const [can] = await tx
      .select({ id: inHouseTechnicianServices.technicianId })
      .from(inHouseTechnicianServices)
      .where(and(eq(inHouseTechnicianServices.technicianId, tech.id), eq(inHouseTechnicianServices.serviceId, lead.serviceId)));
    if (!can) throw conflict(`${tech.name} isn't set up for this service.`);

    await tx
      .update(leads)
      .set({ status: "IN_HOUSE", jobStatus: "SCHEDULED", assignedInHouseTechId: tech.id, assignedAt: new Date(), assignedByStaffId: staffId ?? null })
      .where(eq(leads.id, lead.id));
    await addLeadEvent(tx, {
      leadId: lead.id,
      type: "IN_HOUSE",
      payload: { technicianId: tech.id, technicianName: tech.name, ...(input.note ? { note: input.note } : {}) },
      staffId,
    });
    await audit(tx, { staffId, entity: "lead", entityId: lead.id, action: "in_house", data: { technicianId: tech.id } });
  });
}

/* ---------- what a vendor may see (rule 12) ---------- */

/**
 * The ONLY way to build a lead for a vendor. Customer name, phone and address are hidden
 * unless this lead has been transferred to this vendor.
 */
export function toVendorLeadView(
  lead: {
    id: string;
    status: string;
    assignedVendorId: string | null;
    serviceName: string;
    problemText: string;
    areaName: string;
    areaPincode: string;
    requestedDate: string;
    timeSlot: VendorLeadView["timeSlot"];
    customerName: string;
    customerPhone: string;
    addressLine: string;
  },
  vendorId: string,
): VendorLeadView {
  const unlocked = lead.status === "TRANSFERRED" && lead.assignedVendorId === vendorId;
  return {
    id: lead.id,
    serviceName: lead.serviceName,
    problemText: lead.problemText,
    areaName: lead.areaName,
    areaPincode: lead.areaPincode,
    requestedDate: lead.requestedDate,
    timeSlot: lead.timeSlot,
    customerName: unlocked ? lead.customerName : null,
    customerPhone: unlocked ? lead.customerPhone : null,
    addressLine: unlocked ? lead.addressLine : null,
    contactUnlocked: unlocked,
  };
}

