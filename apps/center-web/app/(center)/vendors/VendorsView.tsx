"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { SERVICE_LABELS, type AreaRow, type ServiceCode, type ServiceRow, type VendorListItem, type VendorStatus } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { btnPrimary, EmptyState, PageHeader, TableBox, VendorStatusBadge } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { VendorForm } from "./VendorForm";

const STATUS_FILTERS: { id: "ALL" | VendorStatus; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "APPROVED", label: "Approved" },
  { id: "PENDING", label: "Pending" },
  { id: "SUSPENDED", label: "Suspended" },
  { id: "REJECTED", label: "Rejected" },
];

export function VendorsView({
  vendors,
  services,
  areas,
  canEdit,
  lowPoints,
}: {
  vendors: VendorListItem[];
  services: ServiceRow[];
  areas: AreaRow[];
  canEdit: boolean;
  lowPoints: number;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<"ALL" | VendorStatus>("ALL");
  const [service, setService] = useState<"" | ServiceCode>("");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return vendors.filter(
      (v) =>
        (status === "ALL" || v.status === status) &&
        (!service || v.services.includes(service)) &&
        (!term || v.businessName.toLowerCase().includes(term)),
    );
  }, [vendors, status, service, q]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: vendors.length };
    for (const v of vendors) c[v.status] = (c[v.status] ?? 0) + 1;
    return c;
  }, [vendors]);

  return (
    <>
      <PageHeader
        title="Vendors"
        subtitle="Technicians and repair shops who take GizmoCare jobs."
        actions={
          canEdit && (
            <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
              <Icon path={ICONS.plus} size={18} /> Add vendor
            </button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="pill-track flex flex-wrap gap-0.5 rounded-[14px] p-1" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={status === f.id}
              onClick={() => setStatus(f.id)}
              className={`cursor-pointer rounded-[11px] px-3.5 py-2 text-[14px] ${status === f.id ? "bg-white font-medium text-brand-text shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-body"}`}
            >
              {f.label} <span className="text-faint">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <label htmlFor="svc-filter" className="sr-only">
          Service
        </label>
        <select id="svc-filter" value={service} onChange={(e) => setService(e.target.value as "" | ServiceCode)} className="field !w-auto !py-2.5 text-[15px]">
          <option value="">All services</option>
          {Object.entries(SERVICE_LABELS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[14px] border border-line bg-white px-3">
          <Icon path={ICONS.search} size={16} className="text-faint" />
          <label htmlFor="vendor-q" className="sr-only">
            Search
          </label>
          <input id="vendor-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by business name" className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none" />
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState>{vendors.length === 0 ? "No vendors yet. Add your first vendor to get started." : "No vendors match these filters."}</EmptyState>
      ) : (
        <TableBox>
          <thead>
            <tr>
              <th>Business</th>
              <th>Type</th>
              <th>Services</th>
              <th>Status</th>
              <th className="text-right">Points</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v) => {
              const low = v.status === "APPROVED" && v.pointsBalance < lowPoints;
              return (
                <tr key={v.id} className="hover:bg-canvas">
                  <td>
                    <Link href={`/vendors/${v.id}`} className="font-medium text-ink no-underline hover:text-brand-text">
                      {v.businessName}
                    </Link>
                  </td>
                  <td className="text-muted">{v.type === "SHOP" ? "Shop" : "Solo"}</td>
                  <td className="text-muted">{v.services.map((s) => SERVICE_LABELS[s]).join(", ") || "—"}</td>
                  <td>
                    <VendorStatusBadge status={v.status} />
                  </td>
                  <td className={`text-right tabular-nums ${low ? "font-medium text-bad" : ""}`}>
                    {v.pointsBalance}
                    {low && <span className="ml-1.5 text-[12px]">low</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableBox>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add vendor" wide>
        <VendorForm services={services} areas={areas} onDone={() => setAdding(false)} onCreated={(id) => router.push(`/vendors/${id}`)} />
      </Dialog>
    </>
  );
}
