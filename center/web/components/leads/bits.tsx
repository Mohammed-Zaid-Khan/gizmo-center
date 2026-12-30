import { LEAD_STATUS_LABELS, TIME_SLOT_LABELS, type LeadStatus, type TimeSlot } from "@gizmocare/shared";

const STYLE: Record<LeadStatus, string> = {
  NEW: "bg-tint text-brand-text",
  TRANSFERRED: "bg-ok-bg text-ok",
  IN_HOUSE: "bg-ok-bg text-ok",
  CANCELLED: "bg-card text-faint",
  EXPIRED: "bg-bad-bg text-bad",
};

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${STYLE[status]}`}>{LEAD_STATUS_LABELS[status]}</span>;
}

/** "Sat, 19 Dec" from "2026-12-19". Uses UTC so the date never shifts by time zone. */
export function fmtDay(date: string) {
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

export const slotLabel = (slot: TimeSlot) => TIME_SLOT_LABELS[slot];
