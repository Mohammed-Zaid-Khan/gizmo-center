import { Router } from "express";
import { settingsUpdateSchema, type AppSettings } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { audit } from "../../lib/audit.js";
import { getSettings, saveSettings } from "../../lib/settings.js";
import { requireRole, requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { requireSomeChange } from "../../lib/checks.js";

export const settingsRouter = Router();
settingsRouter.use(requireStaff);

settingsRouter.get("/", async (_req, res) => {
  res.json({ settings: await getSettings() });
});

settingsRouter.patch("/", requireRole("ADMIN"), validate({ body: settingsUpdateSchema }), async (_req, res) => {
  const body = res.locals.body as Partial<AppSettings>;
  requireSomeChange(body);
  const settings = await saveSettings(body, res.locals.staff?.id);
  await audit(db, { staffId: res.locals.staff?.id, entity: "settings", action: "update", data: body });
  res.json({ settings });
});

/** What's still missing before launch (read-only). Admins only: it describes the server's setup. */
