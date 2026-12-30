/** Header search: leads, vendors and technicians that match what staff typed. Staff only. */
import { Router } from "express";
import { desc, eq, ilike, or } from "drizzle-orm";
import type { SearchResult } from "@gizmocare/shared";
import { db } from "../../db/client.js";
import { areas, customers, inHouseTechnicians, leads, services, vendors, vendorTechnicians } from "../../db/schema.js";
import { requireStaff } from "../../middleware/auth.js";

export const searchRouter = Router();
searchRouter.use(requireStaff);

const LIMIT = 5;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

searchRouter.get("/", async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 60);
  if (q.length < 2) return void res.json({ results: [] satisfies SearchResult[] });
  const like = `%${escapeLike(q)}%`;

  const [leadRows, vendorRows, vendorTechRows, houseTechRows] = await Promise.all([
    db
      .select({ id: leads.id, customer: customers.name, phone: customers.phone, service: services.name, area: areas.name, status: leads.status })
      .from(leads)
      .innerJoin(customers, eq(customers.id, leads.customerId))
      .innerJoin(services, eq(services.id, leads.serviceId))
      .innerJoin(areas, eq(areas.id, leads.areaId))
      .where(or(ilike(customers.name, like), ilike(customers.phone, like), ilike(leads.problemText, like)))
      .orderBy(desc(leads.createdAt))
      .limit(LIMIT),
    db
      .select({ id: vendors.id, name: vendors.businessName, owner: vendors.ownerName, status: vendors.status })
      .from(vendors)
      .where(or(ilike(vendors.businessName, like), ilike(vendors.ownerName, like), ilike(vendors.phone, like)))
      .orderBy(vendors.businessName)
      .limit(LIMIT),
    db
      .select({ id: vendorTechnicians.id, name: vendorTechnicians.name, vendorId: vendorTechnicians.vendorId, vendor: vendors.businessName })
      .from(vendorTechnicians)
      .innerJoin(vendors, eq(vendors.id, vendorTechnicians.vendorId))
      .where(or(ilike(vendorTechnicians.name, like), ilike(vendorTechnicians.phone, like)))
      .limit(LIMIT),
    db
      .select({ id: inHouseTechnicians.id, name: inHouseTechnicians.name })
      .from(inHouseTechnicians)
      .where(or(ilike(inHouseTechnicians.name, like), ilike(inHouseTechnicians.phone, like)))
      .limit(LIMIT),
  ]);

  const results: SearchResult[] = [
    ...leadRows.map((l): SearchResult => ({
      kind: "lead",
      id: l.id,
      title: l.customer,
      subtitle: `${l.service} · ${l.area} · ${l.status.toLowerCase().replace("_", "-")}`,
      href: `/leads/${l.id}`,
    })),
    ...vendorRows.map((v): SearchResult => ({
      kind: "vendor",
      id: v.id,
      title: v.name,
      subtitle: `${v.owner} · ${v.status.toLowerCase()}`,
      href: `/vendors/${v.id}`,
    })),
    ...vendorTechRows.map((t): SearchResult => ({ kind: "technician", id: t.id, title: t.name, subtitle: `Technician at ${t.vendor}`, href: `/vendors/${t.vendorId}` })),
    ...houseTechRows.map((t): SearchResult => ({ kind: "technician", id: t.id, title: t.name, subtitle: "GizmoCare technician", href: "/technicians" })),
  ];
  res.json({ results });
});
