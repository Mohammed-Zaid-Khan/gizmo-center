import { and, desc, eq } from "drizzle-orm";
import type { LedgerRow, SubscriptionRow, VendorDetail } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import {
  plans,
  pointsLedger,
  staffUsers,
  vendorAreas,
  vendors,
  vendorServices,
  vendorSubscriptions,
  vendorTechnicians,
} from "../../db/schema.js";
import { notFound } from "../../lib/errors.js";
import { iso } from "../../lib/params.js";
import { listDocuments } from "../documents/documents.service.js";
import { getBalance, type Tx } from "../../lib/points.js";
import { getOpenPlanRequest } from "./planRequests.js";

export async function getActiveSubscription(tx: Tx | typeof db, vendorId: string) {
  const [row] = await tx
    .select()
    .from(vendorSubscriptions)
    .where(and(eq(vendorSubscriptions.vendorId, vendorId), eq(vendorSubscriptions.status, "ACTIVE")))
    .limit(1);
  return row ?? null;
}

/** Everything the vendor page needs. Staff only — this is not a vendor-facing shape. */
export async function getVendorDetail(id: string): Promise<VendorDetail> {
  const vendor = await db.query.vendors.findFirst({ where: eq(vendors.id, id) });
  if (!vendor) throw notFound("Vendor not found");

  const [svc, ars, techs, subs, ledger, balance, planRequest] = await Promise.all([
    db.select({ id: vendorServices.serviceId }).from(vendorServices).where(eq(vendorServices.vendorId, id)),
    db.select({ id: vendorAreas.areaId }).from(vendorAreas).where(eq(vendorAreas.vendorId, id)),
    db.select().from(vendorTechnicians).where(eq(vendorTechnicians.vendorId, id)).orderBy(vendorTechnicians.name),
    db
      .select({ sub: vendorSubscriptions, planName: plans.name })
      .from(vendorSubscriptions)
      .innerJoin(plans, eq(plans.id, vendorSubscriptions.planId))
      .where(eq(vendorSubscriptions.vendorId, id))
      .orderBy(desc(vendorSubscriptions.startsAt)),
    db
      .select({ row: pointsLedger, by: staffUsers.name })
      .from(pointsLedger)
      .leftJoin(staffUsers, eq(staffUsers.id, pointsLedger.createdByStaffId))
      .where(eq(pointsLedger.vendorId, id))
      .orderBy(desc(pointsLedger.createdAt))
      .limit(50),
    getBalance(db, id),
    getOpenPlanRequest(db, id),
  ]);

  const subscriptions: SubscriptionRow[] = subs.map(({ sub, planName }) => ({
    id: sub.id,
    planName,
    startsAt: iso(sub.startsAt)!,
    endsAt: iso(sub.endsAt)!,
    pointsGranted: sub.pointsGranted,
    status: sub.status,
  }));
  const ledgerRows: LedgerRow[] = ledger.map(({ row, by }) => ({
    id: row.id,
    leadId: row.leadId,
    change: row.change,
    reason: row.reason,
    balanceAfter: row.balanceAfter,
    note: row.note,
    createdAt: iso(row.createdAt)!,
    createdByName: by,
  }));

  return {
    id: vendor.id,
    businessName: vendor.businessName,
    ownerName: vendor.ownerName,
    phone: vendor.phone,
    email: vendor.email,
    gstin: vendor.gstin,
    type: vendor.type,
    status: vendor.status,
    source: vendor.source,
    documents: await listDocuments(id, true),
    createdAt: iso(vendor.createdAt)!,
    serviceIds: svc.map((s) => s.id),
    areaIds: ars.map((a) => a.id),
    technicians: techs.map((t) => ({ id: t.id, name: t.name, phone: t.phone, isActive: t.isActive })),
    pointsBalance: balance,
    activeSubscription: subscriptions.find((s) => s.status === "ACTIVE") ?? null,
    subscriptions,
    ledger: ledgerRows,
    planRequest,
  };
}
