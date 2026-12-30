"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { NOTIFICATION_KIND_LABELS, NOTIFICATION_KINDS, type NotificationKind, type NotificationRow } from "@gizmocare/shared";
import { useLive } from "@/components/LiveProvider";
import { NotificationItem } from "@/components/NotificationItem";

const PAGE = 30;

/** Settings → Notifications: every alert the bell has shown, newest first, with a filter and "Show older". */
export function NotificationsList() {
  const { version } = useLive();
  const [kind, setKind] = useState<NotificationKind | "all">("all");
  const [items, setItems] = useState<NotificationRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(before?: string) {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (kind !== "all") q.set("kind", kind);
    if (before) q.set("before", before);
    const r = await fetch(`/api/live/notifications?${q}`);
    if (!r.ok) throw new Error();
    return ((await r.json()) as { notifications: NotificationRow[] }).notifications;
  }

  // first page: on open, on a filter change, and whenever something new happens
  useEffect(() => {
    let live = true;
    load()
      .then((rows) => {
        if (!live) return;
        setItems(rows);
        setMore(rows.length === PAGE);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, version]);

  async function older() {
    const last = items?.at(-1);
    if (!last) return;
    setBusy(true);
    try {
      const rows = await load(last.at);
      setItems((now) => [...(now ?? []), ...rows.filter((r) => !now?.some((n) => n.id === r.id))]);
      setMore(rows.length === PAGE);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const pills: { key: NotificationKind | "all"; label: string }[] = [{ key: "all", label: "All" }, ...NOTIFICATION_KINDS.map((k) => ({ key: k, label: NOTIFICATION_KIND_LABELS[k] }))];

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {pills.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={kind === p.key}
            onClick={() => {
              setItems(null);
              setKind(p.key);
            }}
            className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-[14px] transition ${kind === p.key ? "border-brand bg-brand font-medium text-white" : "border-line bg-white text-body hover:border-faint"}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <ul className="m-0 list-none overflow-hidden rounded-2xl border border-line bg-white p-0">
        {failed && <li className="px-4 py-8 text-center text-sm text-bad">Couldn’t load notifications. Try again in a moment.</li>}
        {!failed && !items?.length && <li className="px-4 py-8 text-center text-sm text-muted">{items ? "No notifications here yet." : "Loading…"}</li>}
        {!failed &&
          items?.map((n) => (
            <li key={n.id} className="border-b border-line last:border-0">
              <Link href={n.href} className="flex gap-3 px-4 py-3.5 text-ink no-underline hover:bg-card">
                <NotificationItem n={n} full />
              </Link>
            </li>
          ))}
      </ul>

      {more && !failed && (
        <button type="button" onClick={older} disabled={busy} className="mx-auto cursor-pointer rounded-full border border-line bg-white px-5 py-2 text-[14px] font-medium text-ink hover:bg-card disabled:opacity-60">
          {busy ? "Loading…" : "Show older"}
        </button>
      )}
    </div>
  );
}
