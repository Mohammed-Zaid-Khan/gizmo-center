/** GizmoCare's own (in-house) technicians. */
import { Router } from "express";
import { asc, eq } from "drizzle-orm";
import {
  EDITOR_ROLES,
  inHouseTechCreateSchema,
  inHouseTechUpdateSchema,
  type InHouseTechCreateInput,
  type InHouseTechRow,
  type InHouseTechUpdateInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { inHouseTechnicians, inHouseTechnicianServices } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { assertServicesExist, requireSomeChange } from "../../lib/checks.js";
import { notFound } from "../../lib/errors.js";
import { idParam } from "../../lib/params.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";

export const inHouseTechRouter = Router();
inHouseTechRouter.use(requireStaff);
const editors = requireRole(...EDITOR_ROLES);

async function listTechs(): Promise<InHouseTechRow[]> {
  const techs = await db.select().from(inHouseTechnicians).orderBy(asc(inHouseTechnicians.name));
  const links = await db.select().from(inHouseTechnicianServices);
  return techs.map((t) => ({
    id: t.id,
    name: t.name,
    phone: t.phone,
    isActive: t.isActive,
    serviceIds: links.filter((l) => l.technicianId === t.id).map((l) => l.serviceId),
  }));
}

inHouseTechRouter.get("/", async (_req, res) => {
  res.json({ technicians: await listTechs() });
});

inHouseTechRouter.post("/", editors, validate({ body: inHouseTechCreateSchema }), async (_req, res) => {
  const { serviceIds, ...fields } = res.locals.body as InHouseTechCreateInput;
  const id = await db.transaction(async (tx) => {
    const ids = await assertServicesExist(tx, serviceIds);
    const [tech] = await tx.insert(inHouseTechnicians).values(fields).returning();
    await tx.insert(inHouseTechnicianServices).values(ids.map((serviceId) => ({ technicianId: tech!.id, serviceId })));
    await audit(tx, { staffId: res.locals.staff?.id, entity: "in_house_technician", entityId: tech!.id, action: "create", data: { name: fields.name, serviceIds: ids } });
    return tech!.id;
  });
  const tech = (await listTechs()).find((t) => t.id === id);
  res.status(201).json({ technician: tech });
});

inHouseTechRouter.patch("/:id", editors, validate({ body: inHouseTechUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const { serviceIds, ...fields } = res.locals.body as InHouseTechUpdateInput;
  requireSomeChange({ serviceIds, ...fields });
  await db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: inHouseTechnicians.id }).from(inHouseTechnicians).where(eq(inHouseTechnicians.id, id));
    if (!exists) throw notFound("Technician not found");
    if (Object.keys(fields).length) await tx.update(inHouseTechnicians).set(fields).where(eq(inHouseTechnicians.id, id));
    if (serviceIds) {
      const ids = await assertServicesExist(tx, serviceIds);
      await tx.delete(inHouseTechnicianServices).where(eq(inHouseTechnicianServices.technicianId, id));
      await tx.insert(inHouseTechnicianServices).values(ids.map((serviceId) => ({ technicianId: id, serviceId })));
    }
    await audit(tx, { staffId: res.locals.staff?.id, entity: "in_house_technician", entityId: id, action: "update", data: { ...fields, serviceIds } });
  });
  res.json({ technician: (await listTechs()).find((t) => t.id === id) });
});
