import { Suspense } from "react";
import { Logo } from "@/components/Logo";
import { NavLinkList, NavLinks } from "@/components/NavLinks";
import { UserMenu, UserMenuSkeleton } from "@/components/UserMenu";
import { VendorPanel, VendorPanelSkeleton } from "@/components/VendorPanel";

/**
 * The Center app frame: sidebar (menu + vendor list) and top bar.
 * The frame loads instantly; parts that need the logged-in user stream in.
 */
export default function CenterLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas lg:flex-row">
      <aside className="flex flex-col gap-5 border-b border-line bg-white px-4 py-4 lg:sticky lg:top-0 lg:h-screen lg:w-[290px] lg:shrink-0 lg:border-b-0 lg:border-r lg:py-5">
        <div className="px-1">
          <Logo />
        </div>
        <Suspense fallback={<NavLinkList pathname={null} />}>
          <NavLinks />
        </Suspense>
        <div className="hidden min-h-0 flex-1 flex-col border-t border-line pt-4 lg:flex">
          <Suspense fallback={<VendorPanelSkeleton />}>
            <VendorPanel />
          </Suspense>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-end gap-4 border-b border-line bg-white px-6 py-3">
          <Suspense fallback={<UserMenuSkeleton />}>
            <UserMenu />
          </Suspense>
        </header>
        <main className="flex-1 px-6 py-8 lg:px-10">{children}</main>
      </div>
    </div>
  );
}
