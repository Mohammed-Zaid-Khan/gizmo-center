/**
 * Vendor Step 4: the vendor's credits, plan and money (one "wallet" call) and, for shops, their technicians.
 * Read-only for money and points: plans, recharges and payouts are still recorded by GizmoCare in Center.
 */
import { Router, type RequestHandler } from "express";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import {
  pushTokenSchema,
  technicianCreateSchema,
  type PushTokenInput,
  type VendorAlert,
  type VendorAlertKind,
  technicianUpdateSchema,
  type PointsReason,
  type TechnicianCreateInput,
  type TechnicianUpdateInput,
  type VendorTechnician,
  type VendorWallet,
  vendorPlanRequestSchema,
  type VendorPlanRequestInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { leads, planRequests, plans, pointsLedger, services, vendorAlerts, vendorPushTokens, vendorSubscriptions, vendorTechnicians } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { AppError, forbidden, notFound } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import { creditsUsedThisPlan, getBalance } from "../../lib/points.js";
import { requireSomeChange } from "../../lib/checks.js";
import { getSettings } from "../../lib/settings.js";
import { requireVendor } from "../../middleware/vendorAuth.js";
import { validate } from "../../middleware/validate.js";
import { getVendorMoney } from "../vendors/money.service.js";
import { closePlanRequests, getOpenPlanRequest } from "../vendors/planRequests.js";
import { notifyLive } from "../live/live.js";

const DAY = 86_400_000;

export async function getWallet(vendorId: string): Promise<VendorWallet> {
  const [balance, settings, active, plansOnSale, ledger, money, planRequest, used] = await Promise.all([
    getBalance(db, vendorId),
    getSettings(),
    db
      .select({ name: plans.name, points: vendorSubscriptions.pointsGranted, startsAt: vendorSubscriptions.startsAt, endsAt: vendorSubscriptions.endsAt })
      .from(vendorSubscriptions)
      .innerJoin(plans, eq(plans.id, vendorSubscriptions.planId))
      .where(and(eq(vendorSubscriptions.vendorId, vendorId), eq(vendorSubscriptions.status, "ACTIVE")))
      .limit(1),
    db
      .select({ id: plans.id, name: plans.name, pricePaise: plans.pricePaise, points: plans.points, validityDays: plans.validityDays })
      .from(plans)
      .where(eq(plans.isActive, true))
      .orderBy(asc(plans.pricePaise)),
    db
      .select({ r: pointsLedger, serviceName: services.name })
      .from(pointsLedger)
      .leftJoin(leads, eq(leads.id, pointsLedger.leadId))
      .leftJoin(services, eq(services.id, leads.serviceId))
      .where(eq(pointsLedger.vendorId, vendorId))
      .orderBy(desc(pointsLedger.createdAt))
      .limit(100),
    getVendorMoney(vendorId),
    getOpenPlanRequest(db, vendorId),
    creditsUsedThisPlan(db, vendorId),
  ]);
  const plan = active[0];
  return {
    pointsBalance: balance,
    lowPointsThreshold: settings.lowPointsThreshold,
    supportPhone: settings.supportPhone || null,
    activePlan: plan
      ? { name: plan.name, points: plan.points, pointsUsed: used, startsAt: iso(plan.startsAt)!, endsAt: iso(plan.endsAt)!, daysLeft: Math.max(0, Math.ceil((plan.endsAt.getTime() - Date.now()) / DAY)) }
      : null,
    plans: plansOnSale,
    planRequest,
    points: ledger.map(({ r, serviceName }) => ({
      id: r.id,
      change: r.change,
      reason: r.reason as PointsReason,
      balanceAfter: r.balanceAfter,
      note: r.note,
      leadId: r.leadId,
      serviceName,
      createdAt: iso(r.createdAt)!,
    })),
    money: {
      inAppBills: money.inAppBills,
      inAppTotalPaise: money.inAppTotalPaise,
      commissionPaise: money.commissionPaise,
      earnedPaise: money.earnedPaise,
      paidOutPaise: money.paidOutPaise,
      owedPaise: money.owedPaise,
      // no staff names or internal notes for the vendor
      payouts: money.payouts.map((p) => ({ id: p.id, amountPaise: p.amountPaise, reference: p.reference, paidAt: p.paidAt })),
    },
  };
}

export async function listTechnicians(vendorId: string): Promise<VendorTechnician[]> {
  const rows = await db
    .select({
      id: vendorTechnicians.id,
      name: vendorTechnicians.name,
      phone: vendorTechnicians.phone,
      isActive: vendorTechnicians.isActive,
      // the outer column is written out in full: in a one-table query a bare "id" would mean the sub-query's own lead id
      activeJobs: sql<number>`(select count(*) from ${leads} l where l.vendor_technician_id = "vendor_technicians"."id" and l.status = 'TRANSFERRED' and l.assigned_vendor_id = ${vendorId} and l.job_status <> 'COMPLETED')::int`,
    })
    .from(vendorTechnicians)
    .where(eq(vendorTechnicians.vendorId, vendorId))
    .orderBy(desc(vendorTechnicians.isActive), asc(vendorTechnicians.name));
  return rows;
}

/** The same phone number twice in one shop is almost always a mistake. */
async function assertPhoneFree(vendorId: string, phone: string, exceptId?: string) {
  const [dup] = await db
    .select({ id: vendorTechnicians.id })
    .from(vendorTechnicians)
    .where(and(eq(vendorTechnicians.vendorId, vendorId), eq(vendorTechnicians.phone, phone), exceptId ? ne(vendorTechnicians.id, exceptId) : undefined));
  if (dup) throw new AppError(409, "CONFLICT", "You already have a technician with this mobile number.", { phone: ["Already added"] });
}

export const vendorShopRouter = Router();
vendorShopRouter.use(requireVendor);

vendorShopRouter.get("/wallet", async (_req, res) => {
  res.json({ wallet: await getWallet(res.locals.vendor!.id) });
});

/** Technicians are for shops; solo technicians are the job themselves. */
const shopOnly: RequestHandler = (_req, res, next) => {
  if (res.locals.vendor!.type !== "SHOP") throw forbidden("Technicians are for shops. Call GizmoCare if you now work as a shop.");
  next();
};

vendorShopRouter.get("/technicians", shopOnly, async (_req, res) => {
  res.json({ technicians: await listTechnicians(res.locals.vendor!.id) });
});

vendorShopRouter.post("/technicians", shopOnly, validate({ body: technicianCreateSchema }), async (_req, res) => {
  const vendorId = res.locals.vendor!.id;
  const body = res.locals.body as TechnicianCreateInput;
  await assertPhoneFree(vendorId, body.phone);
  const [tech] = await db.insert(vendorTechnicians).values({ vendorId, ...body }).returning();
  await audit(db, { vendorId, entity: "vendor_technician", entityId: tech!.id, action: "create", data: { vendorId, name: body.name } });
  res.status(201).json({ technicians: await listTechnicians(vendorId) });
});

vendorShopRouter.patch("/technicians/:techId", shopOnly, validate({ body: technicianUpdateSchema }), async (req, res) => {
  const vendorId = res.locals.vendor!.id;
  const techId = idParam(req, "techId");
  const body = res.locals.body as TechnicianUpdateInput;
  requireSomeChange(body);
  if (body.phone) await assertPhoneFree(vendorId, body.phone, techId);
  const [tech] = await db
    .update(vendorTechnicians)
    .set({ ...body, updatedAt: new Date() })
    .where(and(eq(vendorTechnicians.id, techId), eq(vendorTechnicians.vendorId, vendorId)))
    .returning();
  if (!tech) throw notFound("Technician not found");
  await audit(db, { vendorId, entity: "vendor_technician", entityId: techId, action: "update", data: body });
  res.json({ technicians: await listTechnicians(vendorId) });
});

/* ---------- asking for a plan ---------- */

/**
 * POST /vendor/plan-requests — the partner asks for a plan (a first one, or to switch). It replaces an earlier open
 * request. The team sees it in Center and adds the plan once it's paid for, which closes the request.
 */
vendorShopRouter.post("/plan-requests", validate({ body: vendorPlanRequestSchema }), async (_req, res) => {
  const me = res.locals.vendor!;
  if (me.status !== "APPROVED") throw forbidden("Plans are for approved partners. GizmoCare will call you once your account is checked.");
  const { planId } = res.locals.body as VendorPlanRequestInput;
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
    if (!plan || !plan.isActive) throw new AppError(400, "BAD_REQUEST", "This plan isn't available any more.", { planId: ["Not available"] });
    const [current] = await tx
      .select({ planId: vendorSubscriptions.planId })
      .from(vendorSubscriptions)
      .where(and(eq(vendorSubscriptions.vendorId, me.id), eq(vendorSubscriptions.status, "ACTIVE")))
      .limit(1);
    if (current?.planId === planId) throw new AppError(409, "CONFLICT", "You're already on this plan.");
    await closePlanRequests(tx, me.id, "CANCELLED");
    await tx.insert(planRequests).values({ vendorId: me.id, planId });
    await audit(tx, { vendorId: me.id, entity: "vendor", entityId: me.id, action: "plan_requested", data: { planId, planName: plan.name } });
  });
  await notifyLive({ kind: "vendor", vendorId: me.id }).catch(() => undefined);
  res.status(201).json({ wallet: await getWallet(me.id) });
});

/** DELETE /vendor/plan-requests — the partner takes their request back. */
vendorShopRouter.delete("/plan-requests", async (_req, res) => {
  const me = res.locals.vendor!;
  const closed = await closePlanRequests(db, me.id, "CANCELLED");
  if (closed.length) {
    await audit(db, { vendorId: me.id, entity: "vendor", entityId: me.id, action: "plan_request_cancelled", data: {} });
    await notifyLive({ kind: "vendor", vendorId: me.id }).catch(() => undefined);
  }
  res.json({ wallet: await getWallet(me.id) });
});

/* ---------- alerts and push tokens (vendor Step 5) ---------- */

vendorShopRouter.get("/alerts", async (_req, res) => {
  const vendorId = res.locals.vendor!.id;
  const rows = await db.select().from(vendorAlerts).where(eq(vendorAlerts.vendorId, vendorId)).orderBy(desc(vendorAlerts.createdAt)).limit(50);
  const [unread] = await db.select({ n: sql<number>`count(*)::int` }).from(vendorAlerts).where(and(eq(vendorAlerts.vendorId, vendorId), isNull(vendorAlerts.readAt)));
  const alerts: VendorAlert[] = rows.map((r) => ({ id: r.id, kind: r.kind as VendorAlertKind, data: r.data, leadId: r.leadId, read: Boolean(r.readAt), createdAt: iso(r.createdAt)! }));
  res.json({ alerts, unread: unread?.n ?? 0 });
});

vendorShopRouter.post("/alerts/read", async (_req, res) => {
  await db.update(vendorAlerts).set({ readAt: new Date() }).where(and(eq(vendorAlerts.vendorId, res.locals.vendor!.id), isNull(vendorAlerts.readAt)));
  res.json({ ok: true });
});

const MAX_PHONES = 10;

/** The phone app registers its push token after login (and on every start: tokens can change). */
vendorShopRouter.post("/push-tokens", validate({ body: pushTokenSchema }), async (_req, res) => {
  const vendorId = res.locals.vendor!.id;
  const { token, platform } = res.locals.body as PushTokenInput;
  // a phone that changes hands (logout → another vendor logs in) moves to the new vendor
  await db
    .insert(vendorPushTokens)
    .values({ vendorId, token, platform })
    .onConflictDoUpdate({ target: vendorPushTokens.token, set: { vendorId, platform, lastSeenAt: new Date(), updatedAt: new Date() } });
  // at most MAX_PHONES per vendor: the least recently used ones are dropped
  await db.execute(sql`
    delete from vendor_push_tokens where vendor_id = ${vendorId} and id not in (
      select id from vendor_push_tokens where vendor_id = ${vendorId} order by last_seen_at desc limit ${MAX_PHONES}
    )`);
  res.json({ ok: true });
});

/** Logging out on a phone: stop sending alerts there. */
vendorShopRouter.delete("/push-tokens", validate({ body: pushTokenSchema.pick({ token: true }) }), async (_req, res) => {
  const { token } = res.locals.body as { token: string };
  await db.delete(vendorPushTokens).where(and(eq(vendorPushTokens.token, token), eq(vendorPushTokens.vendorId, res.locals.vendor!.id)));
  res.json({ ok: true });
});

