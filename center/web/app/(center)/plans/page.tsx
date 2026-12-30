import type { Metadata } from "next";
import { Suspense } from "react";
import type { AmcPlanRow, PlanRow, ServiceRow } from "@gizmocare/shared";
import { AmcPlansCard } from "./AmcPlansCard";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { PlansView } from "./PlansView";

export const metadata: Metadata = { title: "Subscription & plans" };

export default function PlansPage() {
  return (
    <div className="mx-auto max-w-300">
      <Suspense fallback={<Skeleton className="h-[500px]" />}>
        <PlansData />
      </Suspense>
    </div>
  );
}

async function PlansData() {
  const [staff, { plans }, { services }, amc] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ plans: PlanRow[] }>("/plans"),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ plans: AmcPlanRow[] }>("/amc-plans"),
  ]);
  return (
    <>
      <PlansView plans={plans} services={services} canEdit={canEdit(staff.role)} />
      <div className="mt-6">
        <AmcPlansCard plans={amc.plans} services={services} canEdit={canEdit(staff.role)} />
      </div>
    </>
  );
}
