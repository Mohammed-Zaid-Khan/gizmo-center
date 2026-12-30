"use client";

import type { ReactNode } from "react";
import { useStored } from "@/lib/use-stored";
import { Icon, ICONS } from "./Icon";
import { Logo } from "./Logo";

/**
 * The main menu. It can be folded away, and the choice is remembered.
 * Children read "data-collapsed" (group/side) to show icons only.
 */
export function Sidebar({ menu }: { menu: ReactNode }) {
  const [side, setSide] = useStored("gc.sidebar");
  const collapsed = side === "collapsed";

  return (
    <aside
      data-collapsed={collapsed}
      className={`group/side flex flex-col gap-5 border-b border-line bg-white px-4 py-4 transition-[width] duration-200 lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:border-b-0 lg:border-r lg:py-5 ${
        collapsed ? "lg:w-[76px] lg:px-3" : "lg:w-[290px]"
      }`}
    >
      <div className={`flex items-center justify-between gap-2 px-1 ${collapsed ? "lg:flex-col lg:px-0" : ""}`}>
        <Logo compact={collapsed} />
        <button
          type="button"
          onClick={() => setSide(collapsed ? "open" : "collapsed")}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-card"
        >
          <Icon path={ICONS.panel} size={19} />
        </button>
      </div>

      {/* on phones, collapsing hides the menu; on wide screens it becomes a column of icons */}
      <div className={collapsed ? "hidden lg:block" : ""}>{menu}</div>

    </aside>
  );
}
