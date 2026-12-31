import Link from "next/link";
import { Icon, ICONS, NAV_ICONS } from "@/components/Icon";
import type { ReactNode } from "react";
import type { VendorStatus } from "@gizmocare/shared";

const VENDOR_STATUS_STYLE: Record<VendorStatus, string> = {
  APPROVED: "bg-ok-bg text-ok",
  PENDING: "bg-warn-bg text-warn",
  SUSPENDED: "bg-bad-bg text-bad",
  REJECTED: "bg-card text-faint",
};
const VENDOR_STATUS_LABEL: Record<VendorStatus, string> = {
  APPROVED: "Approved",
  PENDING: "Pending",
  SUSPENDED: "Suspended",
  REJECTED: "Rejected",
};

export function VendorStatusBadge({ status }: { status: VendorStatus }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium ${VENDOR_STATUS_STYLE[status]}`}>{VENDOR_STATUS_LABEL[status]}</span>;
}

export function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium ${active ? "bg-ok-bg text-ok" : "bg-card text-faint"}`}>
      {active ? "Active" : "Off"}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <>
      <Breadcrumbs items={[{ label: "Dashboard", href: "/" }, { label: title }]} />
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="heading-grad text-[36px] leading-[1.1] md:text-[44px]">{title}</h1>
          {subtitle && <p className="mt-2 text-[16px] text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-[24px] border border-line bg-white p-6 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-[17px] font-medium tracking-[-0.2px]">{title}</h2>}
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-[18px] border border-dashed border-line bg-canvas px-6 py-10 text-center text-[15px] text-muted">{children}</div>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`rounded-[18px] bg-card ${className}`} />;
}

/** "Leads › Mobile phones": shows where you are on a page that sits inside another page. The last item is the current page. */
export function Breadcrumbs({ items }: { items: { label: string; href?: string; icon?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-5">
      <ol className="flex flex-wrap items-center gap-1.5 text-[14px]">
        {items.map((it, i) => {
          const last = i === items.length - 1;
          return (
            <li key={it.label + i} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && (
                <span aria-hidden="true" className="text-faint">
                  ›
                </span>
              )}
              {it.href && !last ? (
                <Link href={it.href} className="inline-flex items-center gap-1.5 text-muted no-underline hover:text-brand-text">
                  {(it.icon ?? NAV_ICONS[it.label]) && <Icon path={(it.icon ?? NAV_ICONS[it.label])!} size={15} />}
                  {it.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className="inline-flex items-center gap-1.5 truncate font-medium text-ink">
                  {(it.icon ?? NAV_ICONS[it.label]) && <Icon path={(it.icon ?? NAV_ICONS[it.label])!} size={15} />}
                  {it.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Table wrapper that scrolls sideways on small screens. Headings are small grey capitals on a tinted bar; the cells are darker, so the two never blur together. */
export function TableBox({ children, minWidth = 640 }: { children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-[20px] border border-line bg-white">
      <table
        style={{ minWidth }}
        className="w-full border-collapse text-left text-[14px] text-ink [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-3.5 [&_td]:align-middle [&_th]:whitespace-nowrap [&_th]:bg-card [&_th]:px-4 [&_th]:py-3 [&_th]:align-middle [&_th]:text-[12px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-[0.06em] [&_th]:text-muted"
      >
        {children}
      </table>
    </div>
  );
}

export const btnPrimary = "btn-brand inline-flex cursor-pointer items-center gap-2 rounded-[14px] px-4 py-2.5 text-[15px] font-medium";
export const btnSecondary =
  "inline-flex cursor-pointer items-center gap-2 rounded-[14px] border border-line bg-white px-4 py-2.5 text-[15px] font-medium hover:bg-card disabled:opacity-60";
export const btnDark = "inline-flex cursor-pointer items-center gap-2 rounded-[14px] bg-ink px-4 py-2.5 text-[15px] font-medium text-white disabled:opacity-60";
export const btnSmall = "inline-flex cursor-pointer items-center rounded-[10px] border border-line px-3 py-1.5 text-[13px] font-medium hover:bg-card";

/** A big number card that links to the list behind it (dashboard, store). `note` replaces the hint with a red warning. */
export function StatCard({ label, value, hint, note, icon, href }: { label: string; value: ReactNode; hint: string; note?: string; icon: string; href: string }) {
  return (
    <Link href={href} className="flex flex-col gap-4 rounded-3xl border border-line bg-card p-6 text-ink no-underline transition hover:border-tint-line hover:bg-tint">
      <div className="flex items-center justify-between">
        <span className="text-[14px] text-muted">{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-[11px] border border-line bg-white text-brand">
          <Icon path={icon} size={18} />
        </span>
      </div>
      <span className="text-[40px] font-light leading-none tracking-[-1px] tabular-nums">{value}</span>
      {note ? (
        <span className="flex items-center gap-1.5 text-[13px] font-medium text-bad">
          <Icon path={ICONS.alert} size={14} />
          {note}
        </span>
      ) : (
        <span className="text-[13px] text-faint">{hint}</span>
      )}
    </Link>
  );
}

/** Orange segmented tabs with counts, as on Leads. */
export function TabBar({ label, items }: { label: string; items: { href: string; label: string; count?: number; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="pill-track flex flex-wrap gap-0.5 rounded-[14px] p-1">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={`flex items-center gap-2 rounded-[11px] px-3.5 py-2 text-[14px] no-underline transition ${t.active ? "bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "text-body hover:bg-white/70"}`}
        >
          {t.label}
          {t.count !== undefined && <span className={`rounded-full px-1.5 text-[12px] tabular-nums ${t.active ? "bg-white/25 text-white" : "bg-white text-muted"}`}>{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Small round status pills under the tabs (order status, category). */
export function FilterPills({ label, items }: { label: string; items: { href: string; label: string; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex gap-2 overflow-x-auto">
      {items.map((s) => (
        <Link
          key={s.href}
          href={s.href}
          aria-current={s.active ? "page" : undefined}
          className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] no-underline ${s.active ? "border-tint-line bg-tint font-medium text-brand-text" : "border-line text-body hover:bg-card"}`}
        >
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
