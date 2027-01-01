"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SearchResult } from "@gizmocare/shared";
import { Icon, ICONS } from "./Icon";

type Hit = SearchResult & { group: string };

const PAGES = [
  { title: "Dashboard", href: "/", words: "home overview analytics" },
  { title: "Leads", href: "/leads", words: "inbox bookings requests" },
  { title: "Vendors", href: "/vendors", words: "shops partners" },
  { title: "Flags", href: "/flags", words: "problem customers reports" },
  { title: "Complaints", href: "/complaints", words: "customer complaints about vendors late overcharged quality" },
  { title: "Technicians", href: "/technicians", words: "in-house staff" },
  { title: "Subscription & plans", href: "/plans", words: "plans credits points pricing lead cost" },
  { title: "Settings", href: "/settings", words: "team timer account" },
];

const GROUPS: Record<SearchResult["kind"], string> = { lead: "Leads", vendor: "Vendors", technician: "Technicians" };
const ICON_FOR: Record<string, string> = { Leads: ICONS.inbox, Vendors: ICONS.store, Technicians: ICONS.user, Pages: ICONS.home };

/** Search box in the top bar: leads, vendors, technicians and pages. Press "/" or Ctrl+K to jump to it. */
export function HeaderSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const term = q.trim();

  // ask the API, a moment after typing stops
  useEffect(() => {
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((b: { results: SearchResult[] }) => {
          setFound(b.results);
          setActive(0);
        })
        .catch(() => undefined)
        .finally(() => setLoading(false));
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  const hits = useMemo<Hit[]>(() => {
    if (term.length < 2) return [];
    const lower = term.toLowerCase();
    const pages = PAGES
      .filter((p) => `${p.title} ${p.words}`.toLowerCase().includes(lower))
      .map((p): Hit => ({ kind: "lead", id: p.href, title: p.title, subtitle: "Go to page", href: p.href, group: "Pages" }));
    return [...found.map((f): Hit => ({ ...f, group: GROUPS[f.kind] })), ...pages];
  }, [term, found]);

  // shortcuts: "/" and Ctrl/Cmd+K focus the box
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(input|textarea|select)$/i.test((e.target as HTMLElement)?.tagName ?? "") || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", away);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", away);
    };
  }, []);

  function go(h: Hit) {
    setOpen(false);
    setQ("");
    setFound([]);
    router.push(h.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      input.current?.blur();
    } else if (e.key === "ArrowDown" && hits.length) {
      e.preventDefault();
      setActive((a) => (a + 1) % hits.length);
    } else if (e.key === "ArrowUp" && hits.length) {
      e.preventDefault();
      setActive((a) => (a - 1 + hits.length) % hits.length);
    } else if (e.key === "Enter" && hits[active]) {
      e.preventDefault();
      go(hits[active]);
    }
  }

  const showPanel = open && term.length >= 2;
  let lastGroup = "";

  return (
    <div ref={box} className="relative min-w-0 max-w-md flex-1">
      <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 focus-within:border-brand focus-within:bg-white">
        <Icon path={ICONS.search} size={16} className="shrink-0 text-faint" />
        <label htmlFor="global-search" className="sr-only">
          Search leads, vendors and technicians
        </label>
        <input
          ref={input}
          id="global-search"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search leads, vendors, technicians…"
          className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] outline-none"
        />
        <kbd className="hidden shrink-0 rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] text-faint md:block">/</kbd>
      </div>

      {showPanel && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 top-12 z-40 max-h-[70vh] overflow-y-auto rounded-[18px] border border-line bg-white py-2 shadow-[0_16px_40px_rgba(0,0,0,0.14)]">
          {hits.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">{loading ? "Searching…" : `Nothing found for “${term}”.`}</li>}
          {hits.map((h, i) => {
            const header = h.group !== lastGroup ? (lastGroup = h.group) : null;
            return (
              <li key={`${h.group}-${h.id}`} role="presentation">
                {header && <p className="px-4 pb-1 pt-2 text-[12px] font-medium uppercase tracking-wide text-faint">{header}</p>}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(h)}
                  className={`flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left ${i === active ? "bg-tint" : ""}`}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card text-brand-text">
                    <Icon path={ICON_FOR[h.group] ?? ICONS.search} size={15} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium">{h.title}</span>
                    <span className="block truncate text-[12px] text-muted">{h.subtitle}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
