"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { NotificationRow } from "@gizmocare/shared";
import { useStored } from "@/lib/use-stored";
import { Icon, ICONS } from "./Icon";
import { useLive } from "./LiveProvider";
import { NotificationItem } from "./NotificationItem";

/**
 * The bell in the top bar. "Unread" means newer than the last time this browser opened it.
 * The number goes up by one for each new booking; the bell rings and the number pops and shines.
 */
export function NotificationBell() {
  const { version, staffId } = useLive();
  const [items, setItems] = useState<NotificationRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [seen, setSeen] = useStored(`gc.notifications.seen.${staffId ?? "anon"}`);
  const [seenBefore, setSeenBefore] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const lastUnread = useRef(0);

  useEffect(() => {
    fetch("/api/live/notifications")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: { notifications: NotificationRow[] }) => {
        setItems(b.notifications);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [version]);

  // first visit in this browser: everything that already exists counts as read
  useEffect(() => {
    if (items && staffId && seen === "") setSeen(items[0]?.at ?? new Date().toISOString());
  }, [items, staffId, seen, setSeen]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const unread = seen && items ? items.filter((n) => n.at > seen).length : 0;

  // ring the bell whenever the count goes up
  useEffect(() => {
    if (unread > lastUnread.current) {
      setRinging(true);
      const t = setTimeout(() => setRinging(false), 1000);
      lastUnread.current = unread;
      return () => clearTimeout(t);
    }
    lastUnread.current = unread;
  }, [unread]);

  function markRead() {
    if (items?.[0]) setSeen(items[0].at);
  }

  function toggle() {
    if (!open) {
      setSeenBefore(seen); // keep the new ones marked while the list is open
      markRead();
    }
    setOpen(!open);
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        title="Notifications"
        className="relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-line text-body hover:bg-card"
      >
        <span className={ringing ? "bell-ring" : ""}>
          <Icon path={ICONS.bell} size={18} />
        </span>
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center">
            <span aria-hidden="true" className="badge-ping absolute inset-0 rounded-full bg-bad" />
            <span key={unread} className="badge-pop badge-shine relative min-w-5 rounded-full bg-bad px-1 text-center text-[11px] font-semibold leading-5 text-white shadow-[0_2px_6px_rgba(180,35,24,0.45)]">
              {unread > 9 ? "9+" : unread}
            </span>
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-x-4 z-40 mt-2 overflow-hidden rounded-[18px] border border-line bg-white shadow-[0_16px_40px_rgba(0,0,0,0.14)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:mt-0 sm:w-95">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-[15px] font-medium">Notifications</p>
            {items && items.some((n) => n.at > seenBefore) && <span className="text-[12px] font-medium text-brand-text">New</span>}
          </div>
          <ul className="max-h-[60vh] overflow-y-auto">
            {failed && <li className="px-4 py-6 text-center text-sm text-bad">Couldn’t load notifications.</li>}
            {!failed && !items?.length && <li className="px-4 py-6 text-center text-sm text-muted">{items ? "Nothing yet." : "Loading…"}</li>}
            {!failed &&
              items?.map((n) => (
                <li key={n.id} className="border-b border-line last:border-0">
                  <Link href={n.href} onClick={() => setOpen(false)} className={`flex gap-3 px-4 py-3 text-ink no-underline hover:bg-card ${n.at > seenBefore ? "bg-tint" : ""}`}>
                    <NotificationItem n={n} />
                  </Link>
                </li>
              ))}
          </ul>
          {items && items.length > 0 && (
            <Link href="/settings?tab=notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-[13px] font-medium text-brand-text no-underline hover:bg-card">
              See all notifications →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
