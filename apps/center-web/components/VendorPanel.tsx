import type { AppSettings, VendorListItem } from "@gizmocare/shared";
import { apiGet } from "@/lib/api";
import { VendorPanelList } from "./VendorPanelList";

/** Sidebar vendor list. Loads at request time, so it sits inside <Suspense>. */
export async function VendorPanel() {
  const [{ vendors }, { settings }] = await Promise.all([
    apiGet<{ vendors: VendorListItem[] }>("/vendors"),
    apiGet<{ settings: AppSettings }>("/settings"),
  ]);
  return <VendorPanelList vendors={vendors} lowPoints={settings.lowPointsThreshold} />;
}

export function VendorPanelSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      <div className="h-10 rounded-[12px] bg-card" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-[58px] rounded-[14px] bg-card" />
      ))}
    </div>
  );
}
