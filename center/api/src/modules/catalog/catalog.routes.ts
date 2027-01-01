/**
 * Services (and their credit costs), areas and plans: the basic lists everything else uses.
 * Everyone on the team can read them; only admins and ops managers can change them.
 */
import { Router } from "express";
import { asc, eq } from "drizzle-orm";
import {
  areaCreateSchema,
  areaUpdateSchema,
  EDITOR_ROLES,
  planCreateSchema,
  planUpdateSchema,
  serviceUpdateSchema,
  type AreaCreateInput,
  type AreaRow,
  type AreaUpdateInput,
  type PlanCreateInput,
  type PlanRow,
  type PlanUpdateInput,
  type ServiceRow,
  type ServiceUpdateInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { areas, plans, services } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { requireSomeChange } from "../../lib/checks.js";
import { notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";

const editors = requireRole(...EDITOR_ROLES);

const serviceRow = (s: typeof services.$inferSelect): ServiceRow => ({
  id: s.id,
  code: s.code,
  name: s.name,
  leadPointCost: s.leadPointCost,
  visitChargePaise: s.visitChargePaise,
  isActive: s.isActive,
});
const areaRow = (a: typeof areas.$inferSelect): AreaRow => ({ id: a.id, name: a.name, pincode: a.pincode, city: a.city, isActive: a.isActive });
const planRow = (p: typeof plans.$inferSelect): PlanRow => ({
  id: p.id,
  name: p.name,
  pricePaise: p.pricePaise,
  points: p.points,
  validityDays: p.validityDays,
  isActive: p.isActive,
});

/* ---------- services ---------- */
export const servicesRouter = Router();
servicesRouter.use(requireStaff);

servicesRouter.get("/", async (_req, res) => {
  const rows = await db.select().from(services).orderBy(asc(services.name));
  res.json({ services: rows.map(serviceRow) });
});

servicesRouter.patch("/:id", editors, validate({ body: serviceUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as ServiceUpdateInput;
  requireSomeChange(body);
  const [before] = await db.select().from(services).where(eq(services.id, id));
  if (!before) throw notFound("Service not found");
  const [row] = await db.update(services).set(body).where(eq(services.id, id)).returning();
  await audit(db, {
    staffId: res.locals.staff?.id,
    entity: "service",
    entityId: id,
    action: "update",
    data: { before: serviceRow(before), changes: body },
  });
  res.json({ service: serviceRow(row!) });
});

/* ---------- areas ---------- */
export const areasRouter = Router();
areasRouter.use(requireStaff);

areasRouter.get("/", async (_req, res) => {
  const rows = await db.select().from(areas).orderBy(asc(areas.name));
  res.json({ areas: rows.map(areaRow) });
});

areasRouter.post("/", editors, validate({ body: areaCreateSchema }), async (_req, res) => {
  const body = res.locals.body as AreaCreateInput;
  const [row] = await db.insert(areas).values(body).returning();
  await audit(db, { staffId: res.locals.staff?.id, entity: "area", entityId: row!.id, action: "create", data: body });
  res.status(201).json({ area: areaRow(row!) });
});

areasRouter.patch("/:id", editors, validate({ body: areaUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as AreaUpdateInput;
  requireSomeChange(body);
  const [row] = await db.update(areas).set(body).where(eq(areas.id, id)).returning();
  if (!row) throw notFound("Area not found");
  await audit(db, { staffId: res.locals.staff?.id, entity: "area", entityId: id, action: "update", data: body });
  res.json({ area: areaRow(row) });
});

/* ---------- plans ---------- */
export const plansRouter = Router();
plansRouter.use(requireStaff);

plansRouter.get("/", async (_req, res) => {
  const rows = await db.select().from(plans).orderBy(asc(plans.pricePaise));
  res.json({ plans: rows.map(planRow) });
});

plansRouter.post("/", editors, validate({ body: planCreateSchema }), async (_req, res) => {
  const body = res.locals.body as PlanCreateInput;
  const [row] = await db.insert(plans).values(body).returning();
  await audit(db, { staffId: res.locals.staff?.id, entity: "plan", entityId: row!.id, action: "create", data: body });
  res.status(201).json({ plan: planRow(row!) });
});

// Changing a plan never changes plans vendors already bought: each subscription keeps its own credits and dates.
plansRouter.patch("/:id", editors, validate({ body: planUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as PlanUpdateInput;
  requireSomeChange(body);
  const [row] = await db.update(plans).set(body).where(eq(plans.id, id)).returning();
  if (!row) throw notFound("Plan not found");
  await audit(db, { staffId: res.locals.staff?.id, entity: "plan", entityId: id, action: "update", data: body });
  res.json({ plan: planRow(row) });
});

