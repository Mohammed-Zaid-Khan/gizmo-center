"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LEAD_SOURCE_LABELS, type AreaRow, type LeadView, type ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Countdown } from "@/components/leads/Countdown";
import { fmtDay, LeadStatusBadge, slotLabel } from "@/components/leads/bits";
import { NewLeadForm } from "@/components/leads/LeadForms";
import { btnPrimary, btnSecondary, EmptyState, PageHeader, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import type { LeadsResponse } from "./page";

const TABS: { id: LeadView; label: string }[] = [
  { id: "waiting", label: "Waiting" },
  { id: "assigned", label: "Assigned" },
  { id: "closed", label: "Closed" },
  { id: "all", label: "All" },
];

type Filters = { view: LeadView; serviceId?: string; areaId?: string; q?: string; page: number };

// New leads should show up without anyone pressing refresh
const REFRESH_MS = 20_000;

export function LeadsView({ data, services, areas, filters }: { data: LeadsResponse; services: ServiceRow[]; areas: AreaRow[]; filters: Filters }) {
  const router = useRouter();
  const pathname = usePathname();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState(filters.q ?? "");

  useEffect(() => {
    const t = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(t);
  }, [router]);

  const href = (change: Partial<Filters>) => {
    const next = { ...filters, page: 1, ...change };
    const qs = new URLSearchParams();
    if (next.view !== "waiting") qs.set("view", next.view);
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

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle="Repair requests waiting for a vendor or an in-house technician."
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
              className={`rounded-[11px] px-3.5 py-2 text-[14px] no-underline ${filters.view === t.id ? "bg-white font-medium text-brand-text shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-body"}`}
            >
              {t.label} <span className="text-faint">{data.counts[t.id]}</span>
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
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[14px] border border-line bg-white px-3">
          <Icon path={ICONS.search} size={16} className="text-faint" />
          <label htmlFor="lf-q" className="sr-only">
            Search
          </label>
          <input id="lf-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer name or phone" className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none" />
        </div>
      </div>

      {data.leads.length === 0 ? (
        <EmptyState>
          {filters.view === "waiting" && !filters.q && !filters.serviceId && !filters.areaId ? (
            <>
              No leads waiting. <button type="button" className="cursor-pointer font-medium text-brand-text underline" onClick={() => setAdding(true)}>Add one from a phone call</button>
            </>
          ) : (
            "No leads match."
          )}
        </EmptyState>
      ) : (
        <TableBox minWidth={900}>
          <thead>
            <tr>
              <th>{showTimer ? "Time left" : "Status"}</th>
              <th>Customer</th>
              <th>Service</th>
              <th>Area</th>
              <th>Booked for</th>
              <th>Problem</th>
              {!showTimer && <th>Assigned to</th>}
            </tr>
          </thead>
          <tbody>
            {data.leads.map((l) => (
              <tr key={l.id} className="cursor-pointer hover:bg-canvas" onClick={() => router.push(`/leads/${l.id}`)}>
                <td>{showTimer ? <Countdown deadline={l.assignDeadlineAt} serverNow={data.now} /> : <LeadStatusBadge status={l.status} />}</td>
                <td>
                  <Link href={`/leads/${l.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink no-underline hover:text-brand-text">
                    {l.customerName}
                  </Link>
                  <span className="block text-[13px] text-muted">
                    {l.customerPhone} · {LEAD_SOURCE_LABELS[l.source]}
                  </span>
                </td>
                <td>{l.serviceName}</td>
                <td className="text-muted">{l.areaName}</td>
                <td className="whitespace-nowrap">
                  {fmtDay(l.requestedDate)}
                  <span className="block text-[13px] text-muted">{slotLabel(l.timeSlot)}</span>
                </td>
                <td className="max-w-[280px] truncate text-muted" title={l.problemText}>
                  {l.problemText}
                </td>
                {!showTimer && <td className="text-muted">{l.assignedTo ?? "—"}</td>}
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

      <Dialog open={adding} onClose={() => setAdding(false)} title="New lead" description="Take down a booking from a phone call." wide>
        {adding && <NewLeadForm services={services} areas={areas} onDone={() => setAdding(false)} />}
      </Dialog>
    </>
  );
}
