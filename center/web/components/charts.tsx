"use client";

/** Small SVG charts for the dashboard. No chart library. Each one shows a tooltip on hover or keyboard focus and has a text alternative for screen readers. */

import { useEffect, useState } from "react";

// The y-axis has 4 steps. The step is a whole number, so the labels are counts (0, 1, 2, 3, 4), never 1.3 or 2.5.
const STEPS = [1, 2, 3, 5, 10, 25, 50, 100, 250, 500];
const niceMax = (v: number) => 4 * (STEPS.find((s) => s * 4 >= v) ?? Math.ceil(v / 4 / 1000) * 1000);

export type Series = { key: string; label: string; color: string };

const tooltipBox =
  "pointer-events-none absolute z-10 min-w-36 -translate-x-1/2 rounded-xl border border-line bg-white px-3 py-2 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.12)]";

/** Width of an element in pixels, kept up to date as it resizes, so a chart can draw itself at its real size and keep its text readable. */
function useWidth(initial: number) {
  const [width, setWidth] = useState(initial);
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node) return;
    const update = () => setWidth(Math.max(280, Math.round(node.getBoundingClientRect().width)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(node);
    return () => ro.disconnect();
  }, [node]);
  return [width, setNode] as const;
}

/** Grouped bars: one group per day (or month), one bar per series. Hover a group to see its numbers. */
export function DailyBars({
  data,
  series,
  granularity = "day",
}: {
  data: ({ date: string } & Record<string, number | string>)[];
  series: Series[];
  granularity?: "day" | "month";
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [W, ref] = useWidth(640);
  const H = 320;
  const pad = { l: 40, r: 10, t: 16, b: 36 };
  const max = niceMax(Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key])))));
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const group = innerW / data.length;
  const gap = 2;
  const bar = Math.max(3, Math.min(30, (group - 5) / series.length - gap));
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;
  const ticks = [0, max / 4, max / 2, (max * 3) / 4, max];
  const fmt = (iso: string, long: boolean) =>
    new Intl.DateTimeFormat("en-IN", granularity === "month" ? { month: "short", ...(long ? { year: "numeric" } : {}) } : { day: "numeric", month: "short", ...(long ? { year: "numeric" } : {}), timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  // label only as many days as fit without touching (a label needs about 52px)
  const labelEvery = Math.max(1, Math.ceil(52 / group));
  const active = hover === null ? null : data[hover];
  const tipLeft = hover === null ? 0 : Math.min(W - 80, Math.max(80, pad.l + hover * group + group / 2));

  return (
    <figure className="relative" ref={ref}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${series.map((s) => s.label).join(" and ")} for each ${granularity}, ${data.length} in total`}
        className="block max-w-full"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeDasharray={t === 0 ? undefined : "3 4"} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize="13" fill="var(--color-muted)">
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x0 = pad.l + i * group + (group - bar * series.length - (series.length - 1) * gap) / 2;
          return (
            <g key={d.date}>
              {hover === i && <rect x={pad.l + i * group} y={pad.t} width={group} height={innerH} rx="6" fill="rgba(254,79,2,0.08)" />}
              {series.map((s, j) => {
                const v = Number(d[s.key]);
                return <rect key={s.key} x={x0 + j * (bar + gap)} y={y(v)} width={bar} height={Math.max(v > 0 ? 2 : 0, y(0) - y(v))} rx={Math.min(4, bar / 2)} fill={s.color} />;
              })}
              {i % labelEvery === 0 && (
                <text x={pad.l + i * group + group / 2} y={H - 12} textAnchor="middle" fontSize="13" fill="var(--color-muted)">
                  {fmt(d.date, false)}
                </text>
              )}
              {/* a full-height invisible strip, so the whole column reacts, not just the thin bars */}
              <rect
                x={pad.l + i * group}
                y={pad.t}
                width={group}
                height={innerH + pad.b}
                fill="transparent"
                tabIndex={0}
                role="presentation"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {active && hover !== null && (
        <div className={tooltipBox} style={{ left: tipLeft, top: 0 }} role="status">
          <div className="mb-1 text-[14px] font-medium text-ink">{fmt(active.date, true)}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center gap-2 text-[14px] text-muted">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
              <span className="flex-1">{s.label}</span>
              <span className="tabular-nums font-medium text-ink">{Number(active[s.key])}</span>
            </div>
          ))}
        </div>
      )}
      <figcaption className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[14px] text-muted">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-sm" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Ring chart with the total in the middle and a legend with counts. Hover a slice or a legend row to see its share. */
export function Donut({ parts, centerLabel }: { parts: { label: string; value: number; color: string }[]; centerLabel: string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = parts.reduce((a, p) => a + p.value, 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const active = parts.find((p) => p.label === hover);
  const pct = (v: number) => (total ? Math.round((v / total) * 100) : 0);
  return (
    <figure className="flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 140 140" role="img" aria-label={`${centerLabel}: ${parts.map((p) => `${p.value} ${p.label.toLowerCase()}`).join(", ")}`} className="h-36 w-36 shrink-0" onMouseLeave={() => setHover(null)}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="white" strokeWidth="16" />
        {total > 0 &&
          parts
            .filter((p) => p.value > 0)
            .map((p) => {
              const len = (p.value / total) * C;
              const el = (
                <circle
                  key={p.label}
                  cx="70"
                  cy="70"
                  r={R}
                  fill="none"
                  stroke={p.color}
                  strokeWidth={hover === p.label ? 21 : 16}
                  opacity={hover && hover !== p.label ? 0.35 : 1}
                  strokeDasharray={`${Math.max(0, len - 2)} ${C - Math.max(0, len - 2)}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 70 70)"
                  className="cursor-pointer transition-all duration-150"
                  onMouseEnter={() => setHover(p.label)}
                />
              );
              offset += len;
              return el;
            })}
        <text x="70" y={active ? 62 : 68} textAnchor="middle" fontSize="26" fontWeight="300" fill="var(--color-ink)">
          {active ? active.value : total}
        </text>
        <text x="70" y={active ? 78 : 86} textAnchor="middle" fontSize="10" fill="var(--color-faint)">
          {active ? active.label : centerLabel}
        </text>
        {active && (
          <text x="70" y="92" textAnchor="middle" fontSize="11" fontWeight="500" fill={active.color}>
            {pct(active.value)}%
          </text>
        )}
      </svg>
      <figcaption className="flex min-w-40 flex-1 flex-col gap-1">
        {parts.map((p) => (
          <span
            key={p.label}
            className={`flex items-center gap-2 rounded-lg px-2 py-1 text-[14px] transition ${hover === p.label ? "bg-white" : ""}`}
            onMouseEnter={() => setHover(p.label)}
            onMouseLeave={() => setHover(null)}
          >
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            <span className="flex-1 text-body">{p.label}</span>
            <span className="tabular-nums text-muted">{p.value}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Ranked horizontal bars. Hover a row to see the count and its share of the total. */
export function RankBars({ rows, color = "var(--color-brand)", empty, unit = "leads" }: { rows: { name: string; count: number; href?: string }[]; color?: string; empty: string; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((a, r) => a + r.count, 0);
  if (rows.length === 0 || rows.every((r) => r.count === 0)) return <p className="py-6 text-center text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.name} tabIndex={0} className="group relative rounded-lg text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
          <div className="mb-1 flex justify-between gap-3">
            <span className="truncate text-body">{r.name}</span>
            <span className="tabular-nums text-muted">{r.count}</span>
          </div>
          <div className="h-2 rounded-full bg-white" role="presentation">
            <div className="h-2 rounded-full transition-[filter] group-hover:brightness-90" style={{ width: `${(r.count / max) * 100}%`, background: color }} />
          </div>
          <div className="pointer-events-none absolute -top-9 right-0 z-10 hidden whitespace-nowrap rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.12)] group-hover:block group-focus-visible:block" role="status">
            <span className="font-medium text-ink">{r.name}</span>
            <span className="text-muted">
              {" "}
              · {r.count} {r.count === 1 ? unit.replace(/s$/, "") : unit} · {Math.round((r.count / total) * 100)}%
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
