"use client";

/**
 * A date field with a modern pop-up calendar, instead of the browser's own date box.
 * Days before `min` and after `max` are greyed out and can't be chosen. Dates are plain "YYYY-MM-DD" text, so no time-zone surprises.
 * It submits its value through a hidden input, so it works in any form that reads FormData.
 */

import { useEffect, useRef, useState } from "react";
import { Icon, ICONS } from "@/components/Icon";
import { FieldError } from "@/components/ui/form";
import type { FieldErrors } from "@/lib/client-api";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`; // m is 0-based
const parse = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return { y: y!, m: m! - 1, d: d! };
};
const monthLabel = (y: number, m: number) => new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m, 1)));
export const prettyDate = (s: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${s}T00:00:00Z`));

export function DateField({
  label,
  name,
  value,
  onChange,
  min,
  max,
  today,
  errors,
  required,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (iso: string) => void;
  /** First day that can be chosen. */
  min: string;
  /** Last day that can be chosen. */
  max: string;
  /** Today in India, to ring it on the calendar. */
  today: string;
  errors?: FieldErrors;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(true);
  const start = parse(value || min);
  const [view, setView] = useState({ y: start.y, m: start.m });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation(); // don't close the drawer behind it
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      const v = parse(value || min);
      setView({ y: v.y, m: v.m });
      const r = trigger.current?.getBoundingClientRect();
      setUp(r ? r.top > window.innerHeight / 2 : false); // open towards the side with more room
    }
    setOpen((o) => !o);
  }

  const first = parse(min);
  const last = parse(max);
  const canPrev = view.y > first.y || (view.y === first.y && view.m > first.m);
  const canNext = view.y < last.y || (view.y === last.y && view.m < last.m);
  const step = (by: number) => {
    const d = new Date(Date.UTC(view.y, view.m + by, 1));
    setView({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
  };
  const lead = (new Date(Date.UTC(view.y, view.m, 1)).getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const tomorrow = (() => {
    const t = parse(today);
    const d = new Date(Date.UTC(t.y, t.m, t.d + 1));
    return iso(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  })();
  const pick = (s: string) => {
    onChange(s);
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5" ref={root}>
      <label htmlFor={`${name}-btn`} className="text-sm text-muted">
        {label}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-bad">
            *
          </span>
        )}
      </label>
      <div className="relative">
        <input type="hidden" name={name} value={value} />
        <button
          ref={trigger}
          id={`${name}-btn`}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
          className="field flex w-full cursor-pointer items-center justify-between gap-2 text-left"
        >
          <span className={value ? "text-ink" : "text-faint"}>{value ? prettyDate(value) : "Pick a day"}</span>
          <Icon path={ICONS.calendar} size={18} className="text-faint" />
        </button>

        {open && (
          <div role="dialog" aria-label={`Choose ${label.toLowerCase()}`} className={`absolute left-0 z-30 w-[320px] max-w-[calc(100vw-48px)] rounded-[20px] border border-line bg-white p-4 shadow-[0_16px_48px_rgba(0,0,0,0.16)] ${up ? "bottom-full mb-2" : "top-full mt-2"}`}>
            <div className="mb-3 flex items-center justify-between">
              <button type="button" onClick={() => step(-1)} disabled={!canPrev} aria-label="Previous month" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-card disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent">
                <Icon path={ICONS.back} size={18} />
              </button>
              <span className="text-[15px] font-medium" aria-live="polite">
                {monthLabel(view.y, view.m)}
              </span>
              <button type="button" onClick={() => step(1)} disabled={!canNext} aria-label="Next month" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-card disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent">
                <Icon path={ICONS.back} size={18} className="rotate-180" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-y-1 text-center">
              {WEEKDAYS.map((w) => (
                <span key={w} className="pb-1 text-[12px] font-medium text-faint">
                  {w}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`b${i}`} />
              ))}
              {Array.from({ length: days }, (_, i) => {
                const d = i + 1;
                const s = iso(view.y, view.m, d);
                const off = s < min || s > max;
                const on = s === value;
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={off}
                    onClick={() => pick(s)}
                    aria-pressed={on}
                    aria-label={prettyDate(s)}
                    className={`mx-auto flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[14px] transition ${
                      on ? "bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : off ? "cursor-default text-line line-through decoration-line" : `hover:bg-tint ${s === today ? "font-semibold text-brand-text ring-1 ring-tint-line" : "text-ink"}`
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex gap-2 border-t border-line pt-3">
              {[
                ["Today", today],
                ["Tomorrow", tomorrow],
              ].map(([text, s]) => (
                <button key={text} type="button" disabled={s! < min || s! > max} onClick={() => pick(s!)} className="cursor-pointer rounded-full border border-line px-3.5 py-1.5 text-[13px] font-medium hover:bg-card disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent">
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <FieldError errors={errors} name={name} />
    </div>
  );
}
