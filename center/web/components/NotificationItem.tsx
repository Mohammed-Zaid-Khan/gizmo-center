import type { NotificationRow } from "@gizmocare/shared";
import { Icon, ICONS } from "./Icon";

/** "just now", "5 min ago", "2 h ago", else the date. */
export function ago(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso));
}

/** One notification's icon and text; used by the bell and by Settings → Notifications. */
export function NotificationItem({ n, full = false }: { n: NotificationRow; full?: boolean }) {
  return (
    <>
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${n.tone === "alert" ? "bg-bad-bg text-bad" : "bg-tint text-brand-text"}`}>
        <Icon path={n.tone === "alert" ? ICONS.alert : ICONS.inbox} size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-[14px] font-medium">{n.title}</span>
          <span className="shrink-0 text-[12px] text-faint">{ago(n.at)}</span>
        </span>
        <span className={`block text-[13px] text-body ${full ? "" : "truncate"}`}>{n.body}</span>
        {n.detail && <span className={`block text-[12px] text-muted ${full ? "" : "truncate"}`}>{n.detail}</span>}
      </span>
    </>
  );
}
