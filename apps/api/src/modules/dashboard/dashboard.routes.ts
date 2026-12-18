import { Router } from "express";
import { sql, type SQLWrapper } from "drizzle-orm";
import { db } from "../../db/client.js";
import { leads } from "../../db/schema.js";
import { requireStaff } from "../../middleware/auth.js";

export const dashboardRouter = Router();

/** GET /dashboard/summary — the four numbers on the Center home page. "Today" is India time. */
dashboardRouter.get("/summary", requireStaff, async (_req, res) => {
  const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
  const localDay = (col: SQLWrapper) => sql`(${col} at time zone 'Asia/Kolkata')::date`;

  const [row] = await db
    .select({
      newToday: sql<number>`count(*) filter (where ${localDay(leads.createdAt)} = ${today})::int`,
      waitingToAssign: sql<number>`count(*) filter (where ${leads.status} = 'NEW')::int`,
      overdue: sql<number>`count(*) filter (where ${leads.status} = 'NEW' and ${leads.assignDeadlineAt} < now())::int`,
      transferredToday: sql<number>`count(*) filter (where ${leads.status} = 'TRANSFERRED' and ${localDay(leads.assignedAt)} = ${today})::int`,
      inHouseToday: sql<number>`count(*) filter (where ${leads.status} = 'IN_HOUSE' and ${localDay(leads.assignedAt)} = ${today})::int`,
    })
    .from(leads);

  res.json({ summary: row });
});
