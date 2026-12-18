import type { Metadata } from "next";
import { Suspense } from "react";
import type { AppSettings, AreaRow, ServiceRow, VendorListItem } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { VendorsView } from "./VendorsView";

export const metadata: Metadata = { title: "Vendors" };

export default function VendorsPage() {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Suspense fallback={<VendorsSkeleton />}>
        <VendorsData />
      </Suspense>
    </div>
  );
}

async function VendorsData() {
  const [staff, { vendors }, { services }, { areas }, { settings }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ vendors: VendorListItem[] }>("/vendors"),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    apiGet<{ settings: AppSettings }>("/settings"),
  ]);
  return <VendorsView vendors={vendors} services={services} areas={areas} canEdit={canEdit(staff.role)} lowPoints={settings.lowPointsThreshold} />;
}

function VendorsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-[52px] w-60" />
      <Skeleton className="h-12" />
      <Skeleton className="h-[360px]" />
    </div>
  );
}
