import type { Metadata } from "next";
import { Suspense } from "react";
import type { AppSettings, AreaRow, StaffRow } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { SETTINGS_TABS, type SettingsTab } from "./tabs";
import { SettingsView } from "./SettingsView";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  return (
    <div className="mx-auto max-w-300">
      <Suspense fallback={<Skeleton className="h-[600px]" />}>
        <SettingsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function SettingsData({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const staff = await getCurrentStaff();
  const isAdmin = staff.role === "ADMIN";
  const asked = (await searchParams).tab as SettingsTab | undefined;
  const tab: SettingsTab = asked && SETTINGS_TABS.includes(asked) && (asked !== "team" || isAdmin) ? asked : "general";
  const [{ settings }, { areas }, team] = await Promise.all([
    apiGet<{ settings: AppSettings }>("/settings"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    isAdmin ? apiGet<{ staff: StaffRow[] }>("/staff") : Promise.resolve(null),
  ]);
  return <SettingsView tab={tab} settings={settings} areas={areas} team={team?.staff ?? null} meId={staff.id} isAdmin={isAdmin} canEdit={canEdit(staff.role)} />;
}
