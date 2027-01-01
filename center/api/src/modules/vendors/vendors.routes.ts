import { Router } from "express";
import { and, asc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  payoutSchema,
  type PayoutInput,
  assignPlanSchema,
  EDITOR_ROLES,
  pointsChangeSchema,
  SERVICE_CODES,
  technicianCreateSchema,
  technicianUpdateSchema,
  vendorCreateSchema,
  vendorStatusSchema,
  vendorUpdateSchema,
  VENDOR_STATUSES,
  type AssignPlanInput,
  type PointsChangeInput,
  type ServiceCode,
  DOCUMENT_KINDS,
  documentReviewSchema,
  documentsAllApproved,
  type DocumentKind,
  type DocumentReviewInput,
  type TechnicianCreateInput,
  type TechnicianUpdateInput,
  type VendorCreateInput,
  type VendorListItem,
  type VendorStatusInput,
  type VendorUpdateInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import {
  plans,
  pointsLedger,
  services,
  vendorAreas,
  vendors,
  vendorServices,
  vendorSessions,
  vendorDocuments,
  vendorSubscriptions,
  vendorTechnicians,
} from "../../db/schema.js";
import { readDocumentFile, reviewDocument } from "../documents/documents.service.js";
import { sendPrivateFile } from "../../lib/files.js";
import { kickDelivery, queueAlert } from "../../lib/alerts.js";
import { audit } from "../../lib/audit.js";
import { assertServicesExist, requireSomeChange, resolveAreas } from "../../lib/checks.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { changePoints } from "../../lib/points.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { notifyLive } from "../live/live.js";
import { getVendorMoney, recordPayout } from "./money.service.js";
import { getActiveSubscription, getVendorDetail } from "./vendors.service.js";
import { closePlanRequests } from "./planRequests.js";

export const vendorsRouter = Router();
vendorsRouter.use(requireStaff);
const editors = requireRole(...EDITOR_ROLES);

const listQuery = z.object({
  status: z.enum(VENDOR_STATUSES).optional(),
  service: z.enum(SERVICE_CODES).optional(),
  q: z.string().trim().max(100).optional(),
});

/** GET /vendors — vendor list (sidebar + vendors page). No customer data. */
vendorsRouter.get("/", validate({ query: listQuery }), async (_req, res) => {
  const { status, service, q } = res.locals.query as z.infer<typeof listQuery>;

  const filters: SQL[] = [];
  if (status) filters.push(eq(vendors.status, status));
  if (q) filters.push(ilike(vendors.businessName, `%${q.replace(/[%_\\]/g, "\\$&")}%`));
  if (service) {
    filters.push(
      sql`exists (select 1 from ${vendorServices} vs join ${services} s on s.id = vs.service_id
                  where vs.vendor_id = ${vendors.id} and s.code = ${service})`,
    );
  }

  const rows = await db
    .select({
      id: vendors.id,
      businessName: vendors.businessName,
      type: vendors.type,
      status: vendors.status,
      source: vendors.source,
      docsToReview: sql<number>`(select count(*) from ${vendorDocuments} vd where vd.vendor_id = ${vendors.id} and vd.status = 'PENDING')::int`,
      services: sql<ServiceCode[]>`coalesce(array_agg(distinct ${services.code}::text) filter (where ${services.code} is not null), '{}')`,
      pointsBalance: sql<number>`coalesce((select sum(${pointsLedger.change}) from ${pointsLedger} where ${pointsLedger.vendorId} = ${vendors.id}), 0)::int`,
    })
    .from(vendors)
    .leftJoin(vendorServices, eq(vendorServices.vendorId, vendors.id))
    .leftJoin(services, eq(services.id, vendorServices.serviceId))
    .where(filters.length ? and(...filters) : undefined)
    .groupBy(vendors.id)
    .orderBy(asc(vendors.businessName));

  const items: VendorListItem[] = rows;
  res.json({ vendors: items });
});

/** POST /vendors — add a vendor. New vendors start as PENDING until approved. */
vendorsRouter.post("/", editors, validate({ body: vendorCreateSchema }), async (_req, res) => {
  const { serviceIds, areaIds, otherAreas, ...fields } = res.locals.body as VendorCreateInput;
  const id = await db.transaction(async (tx) => {
    const sIds = await assertServicesExist(tx, serviceIds);
    const aIds = await resolveAreas(tx, areaIds, otherAreas);
    const [vendor] = await tx.insert(vendors).values({ ...fields, status: "PENDING" }).returning();
    await tx.insert(vendorServices).values(sIds.map((serviceId) => ({ vendorId: vendor!.id, serviceId })));
    await tx.insert(vendorAreas).values(aIds.map((areaId) => ({ vendorId: vendor!.id, areaId })));
    await audit(tx, {
      staffId: res.locals.staff?.id,
      entity: "vendor",
      entityId: vendor!.id,
      action: "create",
      data: { businessName: fields.businessName, type: fields.type, serviceIds: sIds, areaIds: aIds },
    });
    return vendor!.id;
  });
  res.status(201).json({ vendor: await getVendorDetail(id) });
});

vendorsRouter.get("/:id", async (req, res) => {
  res.json({ vendor: await getVendorDetail(idParam(req)) });
});

vendorsRouter.patch("/:id", editors, validate({ body: vendorUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const { serviceIds, areaIds, otherAreas, ...fields } = res.locals.body as VendorUpdateInput;
  requireSomeChange({ serviceIds, areaIds, otherAreas, ...fields });
  await db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, id));
    if (!exists) throw notFound("Vendor not found");
    if (Object.keys(fields).length) await tx.update(vendors).set(fields).where(eq(vendors.id, id));
    if (serviceIds) {
      const ids = await assertServicesExist(tx, serviceIds);
      await tx.delete(vendorServices).where(eq(vendorServices.vendorId, id));
      await tx.insert(vendorServices).values(ids.map((serviceId) => ({ vendorId: id, serviceId })));
    }
    if (areaIds || otherAreas?.length) {
      const ids = await resolveAreas(tx, areaIds ?? [], otherAreas ?? []);
      await tx.delete(vendorAreas).where(eq(vendorAreas.vendorId, id));
      await tx.insert(vendorAreas).values(ids.map((areaId) => ({ vendorId: id, areaId })));
    }
    await audit(tx, { staffId: res.locals.staff?.id, entity: "vendor", entityId: id, action: "update", data: { ...fields, serviceIds, areaIds, otherAreas } });
  });
  res.json({ vendor: await getVendorDetail(id) });
});

/** POST /vendors/:id/status — approve, suspend or reject. Rejection is final. */
vendorsRouter.post("/:id/status", editors, validate({ body: vendorStatusSchema }), async (req, res) => {
  const id = idParam(req);
  const { status, note } = res.locals.body as VendorStatusInput;
  await db.transaction(async (tx) => {
    const [v] = await tx.select({ status: vendors.status, source: vendors.source }).from(vendors).where(eq(vendors.id, id)).for("update");
    if (!v) throw notFound("Vendor not found");
    if (v.status === status) throw badRequest(`This vendor is already ${status.toLowerCase()}`);
    if (v.status === "REJECTED") throw conflict("This vendor was rejected. Rejection is final.");
    // rule 18: vendors who signed up in the app need all three documents approved first
    if (status === "APPROVED" && v.source === "APP") {
      const docs = await tx.select({ kind: vendorDocuments.kind, status: vendorDocuments.status }).from(vendorDocuments).where(eq(vendorDocuments.vendorId, id));
      if (!documentsAllApproved(docs)) throw conflict("Approve all three documents (government ID, live selfie and address proof) before approving this vendor.");
    }
    await tx.update(vendors).set({ status }).where(eq(vendors.id, id));
    // a rejected vendor is logged out of the vendor apps at once
    if (status === "REJECTED") await tx.delete(vendorSessions).where(eq(vendorSessions.vendorId, id));
    if (status === "APPROVED") await queueAlert(tx, { vendorId: id, kind: "ACCOUNT_APPROVED" });
    if (status === "SUSPENDED") await queueAlert(tx, { vendorId: id, kind: "ACCOUNT_SUSPENDED" });
    await audit(tx, { staffId: res.locals.staff?.id, entity: "vendor", entityId: id, action: "status", data: { from: v.status, to: status, note } });
  });
  kickDelivery();
  res.json({ vendor: await getVendorDetail(id) });
});

/* ---------- vendor's technicians ---------- */

vendorsRouter.post("/:id/technicians", editors, validate({ body: technicianCreateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as TechnicianCreateInput;
  const [v] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.id, id));
  if (!v) throw notFound("Vendor not found");
  const [tech] = await db.insert(vendorTechnicians).values({ vendorId: id, ...body }).returning();
  await audit(db, { staffId: res.locals.staff?.id, entity: "vendor_technician", entityId: tech!.id, action: "create", data: { vendorId: id, name: body.name } });
  res.status(201).json({ vendor: await getVendorDetail(id) });
});

vendorsRouter.patch("/:id/technicians/:techId", editors, validate({ body: technicianUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const techId = idParam(req, "techId");
  const body = res.locals.body as TechnicianUpdateInput;
  requireSomeChange(body);
  const [tech] = await db
    .update(vendorTechnicians)
    .set(body)
    .where(and(eq(vendorTechnicians.id, techId), eq(vendorTechnicians.vendorId, id)))
    .returning();
  if (!tech) throw notFound("Technician not found");
  await audit(db, { staffId: res.locals.staff?.id, entity: "vendor_technician", entityId: techId, action: "update", data: body });
  res.json({ vendor: await getVendorDetail(id) });
});

/* ---------- plans & credits ---------- */

/**
 * POST /vendors/:id/subscriptions — record a plan the vendor has bought.
 * One active plan at a time; use a recharge to add credits during a plan.
 */
vendorsRouter.post("/:id/subscriptions", editors, validate({ body: assignPlanSchema }), async (req, res) => {
  const id = idParam(req);
  const { planId, note, switchNow } = res.locals.body as AssignPlanInput;
  await db.transaction(async (tx) => {
    const [v] = await tx.select({ status: vendors.status }).from(vendors).where(eq(vendors.id, id)).for("update");
    if (!v) throw notFound("Vendor not found");
    if (v.status !== "APPROVED") throw conflict("Approve the vendor before adding a plan.");
    const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
    if (!plan || !plan.isActive) throw badRequest("This plan doesn't exist or is switched off.");
    const active = await getActiveSubscription(tx, id);
    if (active && !switchNow) {
      throw conflict(
        `This vendor already has an active plan until ${active.endsAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}. Switch plans to replace it, or use Recharge to add credits.`,
      );
    }
    // switching: the current plan ends now; the credits they have left stay (they aren't expired)
    if (active) await tx.update(vendorSubscriptions).set({ status: "CANCELLED", endsAt: new Date(), updatedAt: new Date() }).where(eq(vendorSubscriptions.id, active.id));
    // the partner's request from the app (if any) is done
    await closePlanRequests(tx, id, "DONE");
    const now = new Date();
    const [sub] = await tx
      .insert(vendorSubscriptions)
      .values({
        vendorId: id,
        planId,
        startsAt: now,
        endsAt: new Date(now.getTime() + plan.validityDays * 86_400_000),
        pointsGranted: plan.points,
      })
      .returning();
    await changePoints(tx, {
      vendorId: id,
      change: plan.points,
      reason: "PLAN_PURCHASE",
      subscriptionId: sub!.id,
      note: note || `${plan.name} plan`,
      staffId: res.locals.staff?.id,
    });
    await audit(tx, { staffId: res.locals.staff?.id, entity: "vendor", entityId: id, action: active ? "plan_switched" : "plan_added", data: { planId, planName: plan.name, points: plan.points, ...(active ? { replaced: active.id } : {}) } });
  });
  res.status(201).json({ vendor: await getVendorDetail(id) });
});

/** POST /vendors/:id/points — recharge (adds credits to the active plan) or adjustment (+/−, with a reason). */
vendorsRouter.post("/:id/points", editors, validate({ body: pointsChangeSchema }), async (req, res) => {
  const id = idParam(req);
  const { kind, change, note } = res.locals.body as PointsChangeInput;
  await db.transaction(async (tx) => {
    const [v] = await tx.select({ id: vendors.id, status: vendors.status }).from(vendors).where(eq(vendors.id, id));
    if (!v) throw notFound("Vendor not found");
    if (v.status === "REJECTED") throw conflict("This vendor was rejected, so their credits can't be changed.");
    let subscriptionId: string | null = null;
    if (kind === "RECHARGE") {
      const active = await getActiveSubscription(tx, id);
      // an ended plan the expiry job has not reached yet must not take new credits
      if (!active || active.endsAt <= new Date()) throw conflict("This vendor has no active plan. Add a plan first; recharged credits expire with the plan.");
      subscriptionId = active.id;
    }
    await changePoints(tx, { vendorId: id, change, reason: kind, note, subscriptionId, staffId: res.locals.staff?.id });
    await audit(tx, { staffId: res.locals.staff?.id, entity: "vendor", entityId: id, action: "points", data: { kind, change, note } });
  });
  res.status(201).json({ vendor: await getVendorDetail(id) });
});

/* ---------- money (Step 6) ---------- */

/** GET /vendors/:id/money — in-app earnings, commission, payouts and what GizmoCare still owes. */
vendorsRouter.get("/:id/money", async (req, res) => {
  res.json({ money: await getVendorMoney(idParam(req)) });
});

/** POST /vendors/:id/payouts — record money sent to the vendor (admins only). */
vendorsRouter.post("/:id/payouts", requireRole("ADMIN"), validate({ body: payoutSchema }), async (req, res) => {
  const id = idParam(req);
  await recordPayout(id, res.locals.body as PayoutInput, res.locals.staff?.id);
  await notifyLive({ kind: "vendor", vendorId: id });
  res.status(201).json({ money: await getVendorMoney(id) });
});

/* ---------- onboarding documents (vendor Step 2) ---------- */

const docKind = (req: { params: unknown }): DocumentKind => {
  const k = String((req.params as Record<string, unknown>).kind ?? "");
  if (!(DOCUMENT_KINDS as readonly string[]).includes(k)) throw notFound();
  return k as DocumentKind;
};

/** GET /vendors/:id/documents/:kind/file — the uploaded file, for any staff member. */
vendorsRouter.get("/:id/documents/:kind/file", async (req, res) => {
  const { data, contentType } = await readDocumentFile(idParam(req), docKind(req));
  sendPrivateFile(res, data, contentType);
});

/** POST /vendors/:id/documents/:kind/review — approve or reject one document (editors). */
vendorsRouter.post("/:id/documents/:kind/review", editors, validate({ body: documentReviewSchema }), async (req, res) => {
  const documents = await reviewDocument(idParam(req), docKind(req), res.locals.body as DocumentReviewInput, res.locals.staff?.id);
  res.json({ documents });
});
