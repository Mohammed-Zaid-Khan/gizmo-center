/**
 * The ONLY place that changes vendor points. Every change is a new points_ledger row.
 * Used for plan purchases, recharges, adjustments, expiry and (Step 4) lead transfers.
 */
import { and, eq, lt, sql } from "drizzle-orm";
import type { PointsReason } from "@gizmocare/shared";
import { db } from "../db/client.js";
import { pointsLedger, vendors, vendorSubscriptions } from "../db/schema.js";
import { conflict, notFound } from "./errors.js";
import { logger } from "./logger.js";

/** A transaction handle (what db.transaction passes to its callback). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getBalance(tx: Tx | typeof db, vendorId: string): Promise<number> {
  const [row] = await tx
    .select({ balance: sql<number>`coalesce(sum(${pointsLedger.change}), 0)::int` })
    .from(pointsLedger)
    .where(eq(pointsLedger.vendorId, vendorId));
  return row?.balance ?? 0;
}

/**
 * Locks the vendor row so two changes can't run at the same time, then adds one ledger row.
 * Throws "Not enough credits" if the balance would go below 0.
 * MUST be called inside db.transaction().
 */
/**
 * Credits spent on leads since the vendor's active plan started (0 without a plan).
 * Home and the Credits screen both use this, so "used" and "left" always add up to the same total.
 */
export async function creditsUsedThisPlan(tx: Tx | typeof db, vendorId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(-sum(${pointsLedger.change}), 0)::int` })
    .from(pointsLedger)
    .where(
      and(
        eq(pointsLedger.vendorId, vendorId),
        eq(pointsLedger.reason, "LEAD_TRANSFER"),
        sql`${pointsLedger.createdAt} >= (select ${vendorSubscriptions.startsAt} from ${vendorSubscriptions} where ${vendorSubscriptions.vendorId} = ${vendorId} and ${vendorSubscriptions.status} = 'ACTIVE' limit 1)`,
      ),
    );
  return Math.max(0, row?.n ?? 0);
}

export async function changePoints(
  tx: Tx,
  input: {
    vendorId: string;
    change: number;
    reason: PointsReason;
    note?: string | null;
    leadId?: string | null;
    subscriptionId?: string | null;
    staffId?: string | null;
  },
) {
  if (!Number.isInteger(input.change) || input.change === 0) throw new Error("changePoints: change must be a non-zero integer");

  const locked = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, input.vendorId)).for("update");
  if (!locked.length) throw notFound("Vendor not found");

  const balance = await getBalance(tx, input.vendorId);
  const balanceAfter = balance + input.change;
  if (balanceAfter < 0) {
    throw conflict(`Not enough credits. The vendor has ${balance} and this needs ${-input.change}.`);
  }

  const [row] = await tx
    .insert(pointsLedger)
    .values({
      vendorId: input.vendorId,
      change: input.change,
      reason: input.reason,
      note: input.note ?? null,
      leadId: input.leadId ?? null,
      subscriptionId: input.subscriptionId ?? null,
      createdByStaffId: input.staffId ?? null,
      balanceAfter,
      // The default now() is when the transaction started. A change that started first but waited for the
      // lock would then sort before the one it followed, so stamp the row as it is saved.
      createdAt: sql`clock_timestamp()`,
    })
    .returning();
  return row!;
}

/**
 * Ends plans whose validity is over. When a vendor's plan ends, their remaining points expire
 * (business rule 8). Safe to run often; each vendor is handled in its own transaction.
 */
export async function expireSubscriptions(now = new Date()) {
  const due = await db
    .select({ id: vendorSubscriptions.id, vendorId: vendorSubscriptions.vendorId })
    .from(vendorSubscriptions)
    .where(and(eq(vendorSubscriptions.status, "ACTIVE"), lt(vendorSubscriptions.endsAt, now)));

  let expired = 0;
  for (const sub of due) {
    await db.transaction(async (tx) => {
      // lock first, then re-check: another run may have handled it already
      await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, sub.vendorId)).for("update");
      const [current] = await tx
        .select({ status: vendorSubscriptions.status })
        .from(vendorSubscriptions)
        .where(eq(vendorSubscriptions.id, sub.id));
      if (current?.status !== "ACTIVE") return;

      await tx.update(vendorSubscriptions).set({ status: "EXPIRED" }).where(eq(vendorSubscriptions.id, sub.id));
      const balance = await getBalance(tx, sub.vendorId);
      if (balance > 0) {
        await changePoints(tx, {
          vendorId: sub.vendorId,
          change: -balance,
          reason: "EXPIRY",
          subscriptionId: sub.id,
          note: "Plan ended: remaining points expired",
        });
      }
      expired++;
    });
  }
  if (expired) logger.info({ expired }, "Expired vendor plans");
  return expired;
}
