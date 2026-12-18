/** Team members (admins only). */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import {
  staffCreateSchema,
  staffPasswordSchema,
  staffUpdateSchema,
  type StaffCreateInput,
  type StaffRow,
  type StaffUpdateInput,
} from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { staffSessions, staffUsers } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { idParam, iso } from "../../lib/params.js";
import type { Tx } from "../../lib/points.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { requireSomeChange } from "../../lib/checks.js";

export const staffRouter = Router();
staffRouter.use(requireStaff, requireRole("ADMIN"));

const row = (u: typeof staffUsers.$inferSelect): StaffRow => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  isActive: u.isActive,
  lastLoginAt: iso(u.lastLoginAt),
});

/** There must always be at least one active admin, or nobody could manage the team. */
async function otherActiveAdmins(tx: Tx, excludeId: string) {
  const [r] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(staffUsers)
    .where(and(eq(staffUsers.role, "ADMIN"), eq(staffUsers.isActive, true), ne(staffUsers.id, excludeId)));
  return r?.n ?? 0;
}

staffRouter.get("/", async (_req, res) => {
  const rows = await db.select().from(staffUsers).orderBy(asc(staffUsers.name));
  res.json({ staff: rows.map(row) });
});

staffRouter.post("/", validate({ body: staffCreateSchema }), async (_req, res) => {
  const { password, ...fields } = res.locals.body as StaffCreateInput;
  const [u] = await db
    .insert(staffUsers)
    .values({ ...fields, phone: fields.phone ?? null, passwordHash: await bcrypt.hash(password, 12) })
    .returning();
  await audit(db, { staffId: res.locals.staff?.id, entity: "staff", entityId: u!.id, action: "create", data: { email: fields.email, role: fields.role } });
  res.status(201).json({ staff: row(u!) });
});

staffRouter.patch("/:id", validate({ body: staffUpdateSchema }), async (req, res) => {
  const id = idParam(req);
  const body = res.locals.body as StaffUpdateInput;
  requireSomeChange(body);
  const me = res.locals.staff!;
  if (id === me.id && (body.role !== undefined && body.role !== me.role)) throw badRequest("You can't change your own role.");
  if (id === me.id && body.isActive === false) throw badRequest("You can't switch off your own account.");

  const updated = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(staffUsers).where(eq(staffUsers.id, id)).for("update");
    if (!before) throw notFound("Team member not found");
    const losingAdmin = before.role === "ADMIN" && before.isActive && ((body.role && body.role !== "ADMIN") || body.isActive === false);
    if (losingAdmin && (await otherActiveAdmins(tx, id)) === 0) throw conflict("There must be at least one active admin.");

    const [u] = await tx.update(staffUsers).set(body).where(eq(staffUsers.id, id)).returning();
    // switched off or role changed → log them out everywhere
    if (body.isActive === false || (body.role && body.role !== before.role)) {
      await tx.delete(staffSessions).where(eq(staffSessions.staffId, id));
    }
    await audit(tx, { staffId: me.id, entity: "staff", entityId: id, action: "update", data: body });
    return u!;
  });
  res.json({ staff: row(updated) });
});

/** Admin sets a new password for a team member; they are logged out everywhere. */
staffRouter.post("/:id/password", validate({ body: staffPasswordSchema }), async (req, res) => {
  const id = idParam(req);
  const { password } = res.locals.body as { password: string };
  const [u] = await db.update(staffUsers).set({ passwordHash: await bcrypt.hash(password, 12) }).where(eq(staffUsers.id, id)).returning();
  if (!u) throw notFound("Team member not found");
  if (id !== res.locals.staff?.id) await db.delete(staffSessions).where(eq(staffSessions.staffId, id));
  await audit(db, { staffId: res.locals.staff?.id, entity: "staff", entityId: id, action: "password_reset" });
  res.json({ ok: true });
});
