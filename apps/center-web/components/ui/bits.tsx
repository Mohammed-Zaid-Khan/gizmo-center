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
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="heading-grad text-[36px] leading-[1.1] md:text-[44px]">{title}</h1>
        {subtitle && <p className="mt-2 text-[16px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[24px] border border-line bg-white p-6 ${className}`}>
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

/** Table wrapper that scrolls sideways on small screens. */
export function TableBox({ children, minWidth = 640 }: { children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-[20px] border border-line bg-white">
      <table style={{ minWidth }} className="w-full border-collapse text-left text-[14px] [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-3 [&_th]:bg-canvas [&_th]:px-4 [&_th]:py-3 [&_th]:text-[13px] [&_th]:font-medium [&_th]:text-muted">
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
