"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import type { ServiceCode, VendorListItem, VendorStatus } from "@gizmocare/shared";
import { Icon, ICONS } from "./Icon";

const SERVICE_SHORT: Record<ServiceCode, string> = { MOBILE: "Mobile", COMPUTER: "Computer", AC: "AC", REFRIGERATOR: "Fridge" };

const STATUS_DOT: Record<VendorStatus, string> = {
  APPROVED: "bg-ok",
  PENDING: "bg-[#D99A00]",
  SUSPENDED: "bg-bad",
  REJECTED: "bg-faint",
};

const FILTERS: { id: "ALL" | VendorStatus; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "APPROVED", label: "Approved" },
  { id: "PENDING", label: "Pending" },
];

export function VendorPanelList({ vendors, lowPoints }: { vendors: VendorListItem[]; lowPoints: number }) {
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"ALL" | VendorStatus>("ALL");

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return vendors.filter(
      (v) => (filter === "ALL" || v.status === filter) && (!term || v.businessName.toLowerCase().includes(term)),
    );
  }, [vendors, q, filter]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-faint">Vendors</span>
        <span className="text-[13px] text-faint">{vendors.length}</span>
      </div>

      <div className="flex items-center gap-2 rounded-[12px] border border-line bg-white px-3">
        <Icon path={ICONS.search} size={16} className="text-faint" />
        <label htmlFor="vendor-search" className="sr-only">
          Search vendors
        </label>
        <input
          id="vendor-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search vendors"
          className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none"
        />
      </div>

      <div className="pill-track flex gap-0.5 rounded-[12px] p-[3px]" role="group" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`flex-1 cursor-pointer rounded-[9px] py-1.5 text-[13px] ${
              filter === f.id ? "bg-white font-medium text-brand-text shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-body"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1 pb-2">
        {shown.length === 0 && <li className="px-1 py-6 text-center text-sm text-muted">No vendors match.</li>}
        {shown.map((v) => {
          const low = v.status === "APPROVED" && v.pointsBalance < lowPoints;
          return (
            <li key={v.id}>
              <Link
                href={`/vendors/${v.id}`}
                aria-current={pathname === `/vendors/${v.id}` ? "page" : undefined}
                className="block rounded-[14px] border border-line bg-white px-3 py-2.5 text-ink no-underline hover:border-tint-line aria-[current=page]:border-tint-line aria-[current=page]:bg-tint"
              >
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[v.status]}`} title={v.status.toLowerCase()} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{v.businessName}</span>
                <span
                  className={`shrink-0 text-[13px] tabular-nums ${low ? "font-medium text-bad" : "text-muted"}`}
                  title={low ? "Low points" : "Points balance"}
                >
                  {v.pointsBalance} pts
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 pl-4 text-[12px] text-faint">
                <span>{v.type === "SHOP" ? "Shop" : "Solo"}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{v.services.map((s) => SERVICE_SHORT[s]).join(", ") || "No services"}</span>
                {v.status !== "APPROVED" && (
                  <span className="ml-auto shrink-0 rounded-full bg-warn-bg px-1.5 py-px text-[11px] text-warn">
                    {v.status.toLowerCase()}
                  </span>
                )}
              </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
