import { Router } from "express";
import { and, asc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { SERVICE_CODES, VENDOR_STATUSES, type ServiceCode, type VendorListItem } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { pointsLedger, services, vendors, vendorServices } from "../../db/schema.js";
import { requireStaff } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";

export const vendorsRouter = Router();

const listQuery = z.object({
  status: z.enum(VENDOR_STATUSES).optional(),
  service: z.enum(SERVICE_CODES).optional(),
  q: z.string().trim().max(100).optional(),
});

/**
 * GET /vendors — the vendor list for the Center sidebar.
 * Staff only. Contains no customer data.
 */
vendorsRouter.get("/", requireStaff, validate({ query: listQuery }), async (_req, res) => {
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
