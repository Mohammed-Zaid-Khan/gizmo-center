import type { Metadata } from "next";
import { Suspense } from "react";
import type { InHouseTechRow, ServiceRow } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { TechniciansView } from "./TechniciansView";

export const metadata: Metadata = { title: "Technicians" };

export default function TechniciansPage() {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Suspense fallback={<Skeleton className="h-[400px]" />}>
        <TechData />
      </Suspense>
    </div>
  );
}

async function TechData() {
  const [staff, { technicians }, { services }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ technicians: InHouseTechRow[] }>("/technicians"),
    apiGet<{ services: ServiceRow[] }>("/services"),
  ]);
  return <TechniciansView technicians={technicians} services={services} canEdit={canEdit(staff.role)} />;
}
