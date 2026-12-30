import type { Metadata } from "next";
import { Suspense } from "react";
import type { AmcContractRow, AmcPlanRow, AreaRow } from "@gizmocare/shared";
import { PageHeader, Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { AmcView, type AmcTab } from "./AmcView";

export const metadata: Metadata = { title: "AMC" };

const TABS: AmcTab[] = ["ACTIVE", "PENDING_PAYMENT", "EXPIRED", "CANCELLED", "all"];

export default function AmcPage({ searchParams }: PageProps<"/amc">) {
  return (
    <div className="mx-auto max-w-300">
      <PageHeader title="AMC" subtitle="Customers' maintenance plans. Service visits they book arrive in Leads, tagged AMC." />
      <Suspense fallback={<Skeleton className="h-105" />}>
        <AmcData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function AmcData({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tab = TABS.includes(sp.status as AmcTab) ? (sp.status as AmcTab) : "ACTIVE";
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const qs = new URLSearchParams({ status: tab, ...(q ? { q } : {}) });
  const [staff, { contracts }, { plans }, { areas }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ contracts: AmcContractRow[] }>(`/amc-contracts?${qs.toString()}`),
    apiGet<{ plans: AmcPlanRow[] }>("/amc-plans"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
  ]);
  return <AmcView tab={tab} q={q} contracts={contracts} plans={plans.filter((p) => p.isActive)} areas={areas.filter((a) => a.isActive)} canEdit={canEdit(staff.role)} />;
}
