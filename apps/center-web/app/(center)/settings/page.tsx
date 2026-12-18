import type { Metadata } from "next";
import { Suspense } from "react";
import type { AppSettings, AreaRow, StaffRow } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { SettingsView } from "./SettingsView";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Suspense fallback={<Skeleton className="h-[600px]" />}>
        <SettingsData />
      </Suspense>
    </div>
  );
}

async function SettingsData() {
  const staff = await getCurrentStaff();
  const isAdmin = staff.role === "ADMIN";
  const [{ settings }, { areas }, team] = await Promise.all([
    apiGet<{ settings: AppSettings }>("/settings"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    isAdmin ? apiGet<{ staff: StaffRow[] }>("/staff") : Promise.resolve(null),
  ]);
  return (
    <SettingsView
      settings={settings}
      areas={areas}
      team={team?.staff ?? null}
      meId={staff.id}
      isAdmin={isAdmin}
      canEdit={canEdit(staff.role)}
    />
  );
}
