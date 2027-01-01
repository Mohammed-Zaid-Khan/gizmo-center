"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { SERVICE_LABELS, type AreaRow, type ServiceCode, type ServiceRow, type VendorListItem, type VendorStatus } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { btnPrimary, EmptyState, PageHeader, TableBox, VendorStatusBadge } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { VendorForm } from "./VendorForm";

const TABS: { id: "ALL" | VendorStatus; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "APPROVED", label: "Approved" },
  { id: "PENDING", label: "Pending" },
  { id: "SUSPENDED", label: "Suspended" },
  { id: "REJECTED", label: "Rejected" },
];

/** Same layout as the Leads page: tabs with counts, filters, search, then the table. */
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
      (v) => (status === "ALL" || v.status === status) && (!service || v.services.includes(service)) && (!term || v.businessName.toLowerCase().includes(term)),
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
        <nav aria-label="Vendor status" className="pill-track flex flex-wrap gap-0.5 rounded-[14px] p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={status === t.id ? "page" : undefined}
              onClick={() => setStatus(t.id)}
              className={`flex cursor-pointer items-center gap-2 rounded-[11px] px-3.5 py-2 text-[14px] ${status === t.id ? "bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "text-body"}`}
            >
              {t.label}
              <span className={`rounded-full px-1.5 text-[12px] tabular-nums ${status === t.id ? "bg-white/25 text-white" : "bg-white text-muted"}`}>{counts[t.id] ?? 0}</span>
            </button>
          ))}
        </nav>
        <label htmlFor="vf-service" className="sr-only">
          Service
        </label>
        <select id="vf-service" value={service} onChange={(e) => setService(e.target.value as "" | ServiceCode)} className="field !w-auto !py-2.5 text-[15px]">
          <option value="">All services</option>
          {Object.entries(SERVICE_LABELS).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[14px] border border-line bg-white px-3 focus-within:border-brand">
          <Icon path={ICONS.search} size={16} className="text-faint" />
          <label htmlFor="vf-q" className="sr-only">
            Search
          </label>
          <input id="vf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Business name" className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none" />
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState>
          {vendors.length === 0 ? (
            canEdit ? (
              <>
                No vendors yet.{" "}
                <button type="button" className="cursor-pointer font-medium text-brand-text underline" onClick={() => setAdding(true)}>
                  Add your first vendor
                </button>
              </>
            ) : (
              "No vendors yet."
            )
          ) : (
            "No vendors match."
          )}
        </EmptyState>
      ) : (
        <TableBox>
          <thead>
            <tr>
              <th>Business</th>
              <th>Type</th>
              <th>Services</th>
              <th>Status</th>
              <th>Credits</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v) => {
              const low = v.status === "APPROVED" && v.pointsBalance < lowPoints;
              return (
                <tr key={v.id} className="cursor-pointer hover:bg-canvas" onClick={() => router.push(`/vendors/${v.id}`)}>
                  <td>
                    <Link href={`/vendors/${v.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink no-underline hover:text-brand-text">
                      {v.businessName}
                    </Link>
                    {v.source === "APP" && <span className="ml-2 rounded-full bg-tint px-2 py-0.5 text-[12px] text-brand-text">App sign-up</span>}
                    {v.docsToReview > 0 && (
                      <span className="ml-2 rounded-full bg-warn-bg px-2 py-0.5 text-[12px] font-medium text-warn">
                        {v.docsToReview} document{v.docsToReview === 1 ? "" : "s"} to review
                      </span>
                    )}
                  </td>
                  <td className="text-muted">{v.type === "SHOP" ? "Shop" : "Solo"}</td>
                  <td className="text-muted">{v.services.map((s) => SERVICE_LABELS[s]).join(", ") || "—"}</td>
                  <td>
                    <VendorStatusBadge status={v.status} />
                  </td>
                  <td className={`tabular-nums ${low ? "font-medium text-bad" : ""}`}>
                    {v.pointsBalance}
                    {low && <span className="ml-1.5 text-[12px]">low</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableBox>
      )}

      <Dialog drawer open={adding} onClose={() => setAdding(false)} title="Add vendor">
        <VendorForm services={services} areas={areas} onDone={() => setAdding(false)} onCreated={(id) => router.push(`/vendors/${id}`)} />
      </Dialog>
    </>
  );
}
