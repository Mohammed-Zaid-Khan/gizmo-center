import { Suspense } from "react";
import { HeaderSearch } from "@/components/HeaderSearch";
import { NotificationBell } from "@/components/NotificationBell";
import { Sidebar } from "@/components/Sidebar";
import { NavLinkList, NavLinks } from "@/components/NavLinks";
import { UserMenu, UserMenuSkeleton } from "@/components/UserMenu";
import { LiveProvider } from "@/components/LiveProvider";

/**
 * The Center app frame: sidebar (menu) and top bar.
 * The frame loads instantly; parts that need the logged-in user stream in.
 */
export default function CenterLayout({ children }: LayoutProps<"/">) {
  return (
    <LiveProvider>
    <div className="flex min-h-screen flex-col bg-canvas lg:flex-row">
      <Sidebar
        menu={
          <Suspense fallback={<NavLinkList pathname={null} />}>
            <NavLinks />
          </Suspense>
        }
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-4 border-b border-line bg-white px-6 py-3">
          <HeaderSearch />
          <span className="ml-auto" />
          <NotificationBell />
          <Suspense fallback={<UserMenuSkeleton />}>
            <UserMenu />
          </Suspense>
        </header>
        <main className="flex-1 px-6 py-8 lg:px-10">{children}</main>
      </div>
    </div>
    </LiveProvider>
  );
}
