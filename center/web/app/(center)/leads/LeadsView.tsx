"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { JOB_STATUS_LABELS, LEAD_SOURCE_LABELS, type AreaRow, type LeadView, type ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Countdown } from "@/components/leads/Countdown";
import { fmtDay, LeadStatusBadge, slotLabel } from "@/components/leads/bits";
import { NewLeadForm } from "@/components/leads/LeadForms";
import { btnPrimary, btnSecondary, EmptyState, PageHeader, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import type { LeadsResponse } from "./page";

const TABS: { id: LeadView; label: string; about: string }[] = [
  { id: "all", label: "All", about: "Every booking, whatever its stage." },
  { id: "waiting", label: "Waiting", about: "Repair requests waiting for a vendor or an in-house technician." },
  { id: "vendor", label: "Transferred", about: "Leads handed to a vendor. From here the vendor deals with the customer." },
  { id: "in_house", label: "In-house", about: "Jobs our own technicians are doing." },
  { id: "closed", label: "Closed", about: "Leads that expired or were cancelled." },
];

type Column = "customer" | "state" | "service" | "area" | "booked" | "problem" | "assigned";

const COLUMN_LABEL: Record<Column, string> = {
  customer: "Customer",
  state: "Status",
  service: "Service",
  area: "Area",
  booked: "Booked for",
  problem: "Problem",
  assigned: "Assigned to",
};

const CELL_CLASS: Partial<Record<Column, string>> = { customer: "whitespace-nowrap", booked: "whitespace-nowrap", assigned: "whitespace-nowrap", problem: "max-w-48 truncate text-muted" };

/** Which columns each tab shows. Waiting is about the clock, in progress about the technician, completed is a record of who did what. */
const COLUMNS_BY_VIEW: Record<LeadView, Column[]> = {
  all: ["customer", "state", "service", "area", "booked", "problem", "assigned"],
  waiting: ["customer", "state", "service", "area", "booked", "problem"],
  vendor: ["customer", "service", "area", "booked", "problem", "assigned"],
  in_house: ["customer", "state", "service", "area", "booked", "assigned"],
  closed: ["customer", "state", "service", "area", "booked", "problem"],
};

type Filters = { view: LeadView; serviceId?: string; areaId?: string; q?: string; page: number };


export function LeadsView({ data, services, areas, filters }: { data: LeadsResponse; services: ServiceRow[]; areas: AreaRow[]; filters: Filters }) {
  const router = useRouter();
  const pathname = usePathname();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState(filters.q ?? "");

  const href = (change: Partial<Filters>) => {
    const next = { ...filters, page: 1, ...change };
    const qs = new URLSearchParams();
    if (next.view !== "all") qs.set("view", next.view);
    if (next.serviceId) qs.set("serviceId", next.serviceId);
    if (next.areaId) qs.set("areaId", next.areaId);
    if (next.q) qs.set("q", next.q);
    if (next.page > 1) qs.set("page", String(next.page));
    const s = qs.toString();
    return s ? `${pathname}?${s}` : pathname;
  };

  // search after the user stops typing
  useEffect(() => {
    if ((filters.q ?? "") === q.trim()) return;
    const t = setTimeout(() => router.replace(href({ q: q.trim() || undefined })), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const showTimer = filters.view === "waiting";
  // each tab shows what matters at that stage
  const columns = COLUMNS_BY_VIEW[filters.view];

  function renderCell(c: Column, l: (typeof data.leads)[number]) {
    switch (c) {
      case "customer":
        return (
          <>
            <Link href={`/leads/${l.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink no-underline hover:text-brand-text">
              {l.customerName}
            </Link>
            <span className="block text-[13px] text-muted">{l.customerPhone}</span>
            <span className="block text-[12px] text-faint">{LEAD_SOURCE_LABELS[l.source]}</span>
          </>
        );
      case "state":
        return showTimer ? (
          <Countdown deadline={l.assignDeadlineAt} serverNow={data.now} />
        ) : l.status === "IN_HOUSE" && l.jobStatus ? (
          <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${l.jobStatus === "COMPLETED" ? "bg-ok-bg text-ok" : "bg-tint text-brand-text"}`}>{JOB_STATUS_LABELS[l.jobStatus]}</span>
        ) : (
          <LeadStatusBadge status={l.status} />
        );
      case "service":
        return (
          <>
            {l.serviceName}
            {l.amcPlanName && (
              <span title={l.amcPlanName} className="ml-1.5 rounded-full bg-tint px-2 py-0.5 text-[12px] font-medium text-brand-text">
                AMC
              </span>
            )}
          </>
        );
      case "area":
        return l.areaName;
      case "booked":
        return (
          <>
            {fmtDay(l.requestedDate)}
            <span className="block text-[13px] text-muted">{slotLabel(l.timeSlot)}</span>
          </>
        );
      case "problem":
        return <span title={l.problemText}>{l.problemText}</span>;
      case "assigned":
        return l.assignedTo ? (
          <>
            {l.assignedTo.replace(" (in-house)", "")}
            {l.assignedTo.endsWith(" (in-house)") && <span className="block text-[13px] text-muted">In-house technician</span>}
          </>
        ) : (
          <span className="text-muted">—</span>
        );
    }
  }

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle={TABS.find((t) => t.id === filters.view)?.about}
        actions={
          <button type="button" className={btnPrimary} onClick={() => setAdding(true)}>
            <Icon path={ICONS.plus} size={18} /> New lead
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav aria-label="Lead views" className="pill-track flex flex-wrap gap-0.5 rounded-[14px] p-1">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={href({ view: t.id })}
              aria-current={filters.view === t.id ? "page" : undefined}
              className={`flex items-center gap-2 rounded-[11px] px-3.5 py-2 text-[14px] no-underline transition ${filters.view === t.id ? "bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "text-body hover:bg-white/70"}`}
            >
              {t.label}
              <span className={`rounded-full px-1.5 text-[12px] tabular-nums ${filters.view === t.id ? "bg-white/25 text-white" : "bg-white text-muted"}`}>{data.counts[t.id]}</span>
            </Link>
          ))}
        </nav>
        <label htmlFor="lf-service" className="sr-only">
          Service
        </label>
        <select id="lf-service" value={filters.serviceId ?? ""} onChange={(e) => router.replace(href({ serviceId: e.target.value || undefined }))} className="field !w-auto !py-2.5 text-[15px]">
          <option value="">All services</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label htmlFor="lf-area" className="sr-only">
          Area
        </label>
        <select id="lf-area" value={filters.areaId ?? ""} onChange={(e) => router.replace(href({ areaId: e.target.value || undefined }))} className="field !w-auto !py-2.5 text-[15px]">
          <option value="">All areas</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[14px] border border-line bg-white px-3 focus-within:border-brand">
          <Icon path={ICONS.search} size={16} className="text-faint" />
          <label htmlFor="lf-q" className="sr-only">
            Search
          </label>
          <input id="lf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer name or phone" className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none" />
        </div>
      </div>

      {data.leads.length === 0 ? (
        <EmptyState>
          {(filters.view === "waiting" || filters.view === "all") && !filters.q && !filters.serviceId && !filters.areaId ? (
            <>
              {filters.view === "all" ? "No leads yet." : "No leads waiting."} <button type="button" className="cursor-pointer font-medium text-brand-text underline" onClick={() => setAdding(true)}>Add one from a phone call</button>
            </>
          ) : (
            "No leads match."
          )}
        </EmptyState>
      ) : (
        <TableBox minWidth={980}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c}>{c === "state" ? (showTimer ? "Time left" : filters.view === "in_house" ? "Job stage" : "Status") : COLUMN_LABEL[c]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.leads.map((l) => (
              <tr key={l.id} className="cursor-pointer hover:bg-canvas" onClick={() => router.push(`/leads/${l.id}`)}>
                {columns.map((c) => (
                  <td key={c} className={CELL_CLASS[c]}>
                    {renderCell(c, l)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}

      {(filters.page > 1 || data.hasMore) && (
        <div className="mt-4 flex justify-end gap-2">
          {filters.page > 1 && (
            <Link href={href({ page: filters.page - 1 })} className={btnSecondary}>
              ← Previous
            </Link>
          )}
          {data.hasMore && (
            <Link href={href({ page: filters.page + 1 })} className={btnSecondary}>
              Next →
            </Link>
          )}
        </div>
      )}

      <Dialog drawer open={adding} onClose={() => setAdding(false)} title="New lead" description="Take down a booking from a phone call.">
        {adding && <NewLeadForm services={services} areas={areas} onDone={() => setAdding(false)} />}
      </Dialog>
    </>
  );
}
