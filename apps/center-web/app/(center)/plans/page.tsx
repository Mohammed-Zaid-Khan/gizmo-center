import type { Metadata } from "next";
import { Suspense } from "react";
import type { PlanRow, ServiceRow } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { PlansView } from "./PlansView";

export const metadata: Metadata = { title: "Plans & points" };

export default function PlansPage() {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Suspense fallback={<Skeleton className="h-[500px]" />}>
        <PlansData />
      </Suspense>
    </div>
  );
}

async function PlansData() {
  const [staff, { plans }, { services }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ plans: PlanRow[] }>("/plans"),
    apiGet<{ services: ServiceRow[] }>("/services"),
  ]);
  return <PlansView plans={plans} services={services} canEdit={canEdit(staff.role)} />;
}
