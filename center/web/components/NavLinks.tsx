"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { StaffRole } from "@gizmocare/shared";
import { Icon, NAV_ICONS } from "./Icon";
import { useLive } from "./LiveProvider";

type NavItem = { href: string; label: string; icon: string; roles?: StaffRole[]; badge?: "leads" | "flags" | "complaints" | "docs" };

const LINKS: NavItem[] = [
  { href: "/", label: "Dashboard", icon: NAV_ICONS.Dashboard },
  { href: "/leads", label: "Leads", icon: NAV_ICONS.Leads, badge: "leads" },
  { href: "/vendors", label: "Vendors", icon: NAV_ICONS.Vendors, badge: "docs" },
  { href: "/flags", label: "Flags", icon: NAV_ICONS.Flags, badge: "flags" },
  { href: "/complaints", label: "Complaints", icon: NAV_ICONS.Complaints, badge: "complaints" },
  { href: "/amc", label: "AMC", icon: NAV_ICONS.AMC },
  { href: "/store", label: "Store", icon: NAV_ICONS.Store },
  { href: "/technicians", label: "Technicians", icon: NAV_ICONS.Technicians },
  { href: "/plans", label: "Subscription & plans", icon: NAV_ICONS["Subscription & plans"] },
  { href: "/settings", label: "Settings", icon: NAV_ICONS.Settings },
];

/** Highlights the current page. Reads the URL, so the layout wraps it in <Suspense>. */
export function NavLinks() {
  return <NavLinkList pathname={usePathname()} />;
}

/** The menu itself. With pathname=null (while loading) nothing is highlighted. */
export function NavLinkList({ pathname }: { pathname: string | null }) {
  const { counts, role } = useLive();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto lg:flex-col">
      {LINKS.filter((l) => !l.roles || (role && l.roles.includes(role))).map((l) => {
        const active = pathname !== null && (l.href === "/" ? pathname === "/" : pathname.startsWith(l.href));
        const badge =
          l.badge === "leads" && counts?.waiting
            ? { n: counts.waiting, alert: counts.overdue > 0, label: counts.overdue ? `${counts.waiting} waiting, ${counts.overdue} overdue` : `${counts.waiting} waiting` }
            : l.badge === "flags" && counts?.openFlags
              ? { n: counts.openFlags, alert: false, label: `${counts.openFlags} to review` }
              : l.badge === "complaints" && counts?.openComplaints
                ? { n: counts.openComplaints, alert: false, label: `${counts.openComplaints} to review` }
              : l.badge === "docs" && counts?.docsToReview
                ? { n: counts.docsToReview, alert: false, label: `${counts.docsToReview} sign-up${counts.docsToReview === 1 ? "" : "s"} with documents to review` }
                : null;
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            title={l.label}
            className={`relative flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] no-underline ${
              active ? "bg-tint font-medium text-brand-text" : "text-body hover:bg-card"
            }`}
          >
            <Icon path={l.icon} size={19} />
            <span className="flex-1 lg:group-data-[collapsed=true]/side:sr-only">{l.label}</span>
            {badge && (
              <span
                title={badge.label}
                aria-label={badge.label}
                className={`lg:group-data-[collapsed=true]/side:absolute lg:group-data-[collapsed=true]/side:right-0 lg:group-data-[collapsed=true]/side:top-0 min-w-[22px] rounded-full px-1.5 py-0.5 text-center text-[12px] font-semibold tabular-nums ${badge.alert ? "bg-bad text-white" : "bg-brand text-white"}`}
              >
                {badge.n}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
