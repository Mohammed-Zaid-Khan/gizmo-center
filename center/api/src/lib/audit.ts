import { db } from "../db/client.js";
import { auditLogs } from "../db/schema.js";
import type { Tx } from "./points.js";

/** Records who changed what. Never put passwords, tokens or customer contact details in `data`. */
export async function audit(
  tx: Tx | typeof db,
  entry: { staffId?: string | undefined; vendorId?: string; entity: string; entityId?: string | null; action: string; data?: Record<string, unknown> },
) {
  await tx.insert(auditLogs).values({
    actorStaffId: entry.staffId ?? null,
    actorVendorId: entry.vendorId ?? null,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    action: entry.action,
    data: entry.data ?? {},
  });
}
