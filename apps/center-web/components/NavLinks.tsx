"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, ICONS } from "./Icon";

const LINKS = [
  { href: "/", label: "Dashboard", icon: ICONS.home },
  { href: "/leads", label: "Leads", icon: ICONS.inbox },
  { href: "/vendors", label: "Vendors", icon: ICONS.store },
  { href: "/technicians", label: "Technicians", icon: ICONS.user },
  { href: "/plans", label: "Plans & points", icon: ICONS.coins },
  { href: "/settings", label: "Settings", icon: ICONS.settings },
];

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto lg:flex-col">
      {LINKS.map((l) => {
        const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-3 rounded-[12px] px-3 py-2.5 text-[15px] no-underline ${
              active ? "bg-tint font-medium text-brand-text" : "text-body hover:bg-card"
            }`}
          >
            <Icon path={l.icon} size={19} />
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
