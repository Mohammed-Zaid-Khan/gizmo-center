"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { LeadDetail, LiveEvent, NavCounts, StaffRole } from "@gizmocare/shared";
import { Icon, ICONS } from "./Icon";

/**
 * Keeps every Center screen up to date.
 * Listens to /api/live (server-sent events). When something changes, it re-loads the page's data,
 * updates the sidebar counts, and shows a pop-up for new and overdue leads.
 * If the live connection drops, the browser reconnects by itself, and a slow refresh runs as a backup.
 */

/** `version` goes up on every change, so other parts can re-read their data. */
type Live = { counts: NavCounts | null; role: StaffRole | null; staffId: string | null; version: number };
const LiveContext = createContext<Live>({ counts: null, role: null, staffId: null, version: 0 });
export const useLive = () => useContext(LiveContext);

type Toast = { id: number; tone: "info" | "alert"; title: string; body: string; detail?: string; href: string };

const SOURCE_TITLE = { WEB: "New website booking", APP: "New app booking", PHONE: "New phone booking" } as const;

const BACKUP_REFRESH_MS = 60_000;

export function LiveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [counts, setCounts] = useState<NavCounts | null>(null);
  const [role, setRole] = useState<StaffRole | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastId = useRef(0);

  const loadCounts = useCallback(async () => {
    const res = await fetch("/api/live/counts").catch(() => null);
    if (res?.ok) setCounts(((await res.json()) as { counts: NavCounts }).counts);
  }, []);

  // several changes close together → one refresh
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      router.refresh();
      void loadCounts();
      setVersion((v) => v + 1);
    }, 600);
  }, [router, loadCounts]);

  const pushToast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 8000);
  }, []);

  const toastForLead = useCallback(
    async (leadId: string, kind: "new" | "overdue" | "complaint") => {
      const res = await fetch(`/api/leads/${leadId}`).catch(() => null);
      if (!res?.ok) return;
      const { lead } = (await res.json()) as { lead: LeadDetail };
      pushToast(
        kind === "complaint"
          ? {
              tone: "alert",
              title: "Customer complaint",
              body: `${lead.customerName} about ${lead.assignedVendor?.businessName ?? "the vendor"}`,
              detail: lead.complaint?.note ?? lead.serviceName,
              href: "/complaints",
            }
          : kind === "new"
          ? {
              tone: "info",
              title: SOURCE_TITLE[lead.source],
              body: `${lead.customerName} · ${lead.serviceName} · ${lead.areaName}`,
              detail: lead.problemText,
              href: `/leads/${leadId}`,
            }
          : {
              tone: "alert",
              title: "Lead overdue",
              body: `${lead.customerName} · ${lead.serviceName} · ${lead.areaName}`,
              detail: "The assign timer ran out",
              href: `/leads/${leadId}`,
            },
      );
    },
    [pushToast],
  );

  useEffect(() => {
    fetch("/api/live/counts")
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { counts: NavCounts } | null) => b && setCounts(b.counts))
      .catch(() => undefined);
    fetch("/api/auth/staff/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { staff: { id: string; role: StaffRole } } | null) => {
        if (!b) return;
        setRole(b.staff.role);
        setStaffId(b.staff.id);
      })
      .catch(() => undefined);

    const es = new EventSource("/api/live");
    es.addEventListener("change", (e) => {
      let event: LiveEvent;
      try {
        event = JSON.parse((e as MessageEvent<string>).data) as LiveEvent;
      } catch {
        return;
      }
      scheduleRefresh();
      if (event.kind === "lead" && event.type === "CREATED") void toastForLead(event.leadId, "new");
      if (event.kind === "lead" && event.type === "TIMER_ENDED") void toastForLead(event.leadId, "overdue");
      if (event.kind === "lead" && event.type === "COMPLAINED") void toastForLead(event.leadId, "complaint");
    });

    const backup = setInterval(() => {
      router.refresh();
      void loadCounts();
      setVersion((v) => v + 1);
    }, BACKUP_REFRESH_MS);
    return () => {
      es.close();
      clearInterval(backup);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [loadCounts, router, scheduleRefresh, toastForLead]);

  return (
    <LiveContext.Provider value={{ counts, role, staffId, version }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[340px] max-w-[calc(100vw-32px)] flex-col gap-2">
        {toasts.map((t) => (
          <Link
            key={t.id}
            href={t.href}
            onClick={() => setToasts((ts) => ts.filter((x) => x.id !== t.id))}
            className={`pointer-events-auto flex gap-3 rounded-[18px] border bg-white p-4 text-ink no-underline shadow-[0_12px_32px_rgba(0,0,0,0.14)] ${t.tone === "alert" ? "border-bad/40" : "border-tint-line"}`}
          >
            <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${t.tone === "alert" ? "bg-bad-bg text-bad" : "bg-tint text-brand-text"}`}>
              <Icon path={t.tone === "alert" ? ICONS.alert : ICONS.inbox} size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-medium">{t.title}</span>
              <span className="block text-[14px] text-body">{t.body}</span>
              {t.detail && <span className="block truncate text-[13px] text-muted">{t.detail}</span>}
              <span className="mt-1 block text-[13px] font-medium text-brand-text">Open →</span>
            </span>
          </Link>
        ))}
      </div>
    </LiveContext.Provider>
  );
}
