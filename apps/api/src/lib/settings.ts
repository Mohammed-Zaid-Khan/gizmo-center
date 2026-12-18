import { DEFAULT_SETTINGS, settingsSchema, type AppSettings } from "@gizmocare/shared";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";

/** All settings, with defaults for anything not saved yet. */
export async function getSettings(): Promise<AppSettings> {
  const rows = await db.select().from(appSettings);
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  // ignore anything invalid in the table and fall back to defaults
  const parsed = settingsSchema.partial().safeParse(saved);
  return { ...DEFAULT_SETTINGS, ...(parsed.success ? parsed.data : {}) };
}

export async function saveSettings(values: Partial<AppSettings>, staffId: string | undefined) {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    await db
      .insert(appSettings)
      .values({ key, value, updatedByStaffId: staffId ?? null })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedByStaffId: staffId ?? null, updatedAt: new Date() } });
  }
  return getSettings();
}
