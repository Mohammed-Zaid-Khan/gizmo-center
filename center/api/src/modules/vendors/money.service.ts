/**
 * Vendor money: when a customer pays a vendor's bill IN THE APP, GizmoCare holds the money and owes the
 * vendor (total − commission). Payouts record what GizmoCare has passed on. Owed = earned − paid out.
 * (Payments made directly to the vendor never pass through GizmoCare, so they are not counted.)
 */
import { and, desc, eq, sql } from "drizzle-orm";
import type { PayoutInput, VendorMoney } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { bills, staffUsers, vendorPayouts, vendors } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { fmtMoney, kickDelivery, queueAlert } from "../../lib/alerts.js";
import { conflict, notFound } from "../../lib/errors.js";
import { iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";

async function totals(tx: Tx | typeof db, vendorId: string) {
  const [b] = await tx
    .select({
      bills: sql<number>`count(*)::int`,
      total: sql<number>`coalesce(sum(${bills.totalPaise}), 0)::int`,
      commission: sql<number>`coalesce(sum(${bills.commissionPaise}), 0)::int`,
    })
    .from(bills)
    .where(and(eq(bills.vendorId, vendorId), eq(bills.paymentMethod, "IN_APP")));
  // AMC visits: the plan's per-visit fee, whatever the customer paid (often nothing)
  const [f] = await tx
    .select({ fees: sql<number>`coalesce(sum(${bills.amcVendorFeePaise}), 0)::int` })
    .from(bills)
    .where(eq(bills.vendorId, vendorId));
  const [p] = await tx
    .select({ paid: sql<number>`coalesce(sum(${vendorPayouts.amountPaise}), 0)::int` })
    .from(vendorPayouts)
    .where(eq(vendorPayouts.vendorId, vendorId));
  const amcFeesPaise = f?.fees ?? 0;
  const earned = (b?.total ?? 0) - (b?.commission ?? 0) + amcFeesPaise;
  return { inAppBills: b?.bills ?? 0, inAppTotalPaise: b?.total ?? 0, commissionPaise: b?.commission ?? 0, amcFeesPaise, earnedPaise: earned, paidOutPaise: p?.paid ?? 0, owedPaise: earned - (p?.paid ?? 0) };
}

export async function getVendorMoney(vendorId: string): Promise<VendorMoney> {
  const [v] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, vendorId));
  if (!v) throw notFound("Vendor not found");
  const t = await totals(db, vendorId);
  const payouts = await db
    .select({ p: vendorPayouts, by: staffUsers.name })
    .from(vendorPayouts)
    .leftJoin(staffUsers, eq(staffUsers.id, vendorPayouts.createdByStaffId))
    .where(eq(vendorPayouts.vendorId, vendorId))
    .orderBy(desc(vendorPayouts.paidAt))
    .limit(50);
  return {
    ...t,
    payouts: payouts.map(({ p, by }) => ({ id: p.id, amountPaise: p.amountPaise, reference: p.reference, note: p.note, paidAt: iso(p.paidAt)!, createdByName: by })),
  };
}

/** Records money sent to a vendor. Can't pay more than is owed. Vendor row is locked so two payouts can't overpay. */
export async function recordPayout(vendorId: string, input: PayoutInput, staffId: string | undefined) {
  await db.transaction(async (tx) => {
    const [v] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, vendorId)).for("update");
    if (!v) throw notFound("Vendor not found");
    const t = await totals(tx, vendorId);
    if (input.amountPaise > t.owedPaise) {
      throw conflict(`That's more than GizmoCare owes this vendor (₹${(t.owedPaise / 100).toLocaleString("en-IN")}).`);
    }
    await tx.insert(vendorPayouts).values({ vendorId, amountPaise: input.amountPaise, reference: input.reference, note: input.note || null, createdByStaffId: staffId ?? null });
    await audit(tx, { staffId, entity: "vendor", entityId: vendorId, action: "payout", data: { amountPaise: input.amountPaise, reference: input.reference } });
    await queueAlert(tx, { vendorId, kind: "PAYOUT", data: { amount: fmtMoney(input.amountPaise), reference: input.reference } });
  });
  kickDelivery();
}

/** Owed amount for every vendor (for reports). */
export async function owedByVendor(): Promise<Map<string, number>> {
  const rows = await db.execute<{ id: string; owed: number }>(sql`
    select v.id,
      (coalesce((select sum(b.total_paise - coalesce(b.commission_paise, 0)) from bills b where b.vendor_id = v.id and b.payment_method = 'IN_APP'), 0)
       + coalesce((select sum(b.amc_vendor_fee_paise) from bills b where b.vendor_id = v.id), 0)
       - coalesce((select sum(p.amount_paise) from vendor_payouts p where p.vendor_id = v.id), 0))::int as owed
    from vendors v`);
  return new Map(rows.rows.map((r) => [r.id, r.owed]));
}
