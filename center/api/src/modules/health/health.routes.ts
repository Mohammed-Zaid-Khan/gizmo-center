import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../../db/client.js";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ ok: true, db: "up" });
  } catch {
    res.status(503).json({ ok: false, db: "down" });
  }
});
