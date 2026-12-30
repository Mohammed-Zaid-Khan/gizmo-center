import type { Metadata } from "next";
import { Suspense } from "react";
import type { AppSettings, AreaRow, ComplaintRow, LeadListItem, PlanRow, ServiceRow, VendorDetail } from "@gizmocare/shared";
import { Breadcrumbs, Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { VendorDetailView } from "./VendorDetailView";

export const metadata: Metadata = { title: "Vendor" };

export default function VendorPage({ params }: PageProps<"/vendors/[id]">) {
  return (
    <div className="mx-auto max-w-300">
      <Suspense fallback={<DetailSkeleton />}>
        <VendorData params={params} />
      </Suspense>
    </div>
  );
}

async function VendorData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [staff, { vendor }, { services }, { areas }, { plans }, { settings }, jobs, { complaints }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ vendor: VendorDetail }>(`/vendors/${encodeURIComponent(id)}`),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    apiGet<{ plans: PlanRow[] }>("/plans"),
    apiGet<{ settings: AppSettings }>("/settings"),
    apiGet<{ leads: LeadListItem[]; hasMore: boolean }>(`/leads?view=all&vendorId=${encodeURIComponent(id)}`),
    apiGet<{ complaints: ComplaintRow[] }>(`/complaints?status=all&vendorId=${encodeURIComponent(id)}`),
  ]);
  return (
    <VendorDetailView
      vendor={vendor}
      services={services}
      areas={areas}
      plans={plans}
      canEdit={canEdit(staff.role)}
      lowPoints={settings.lowPointsThreshold}
      jobs={jobs.leads}
      jobsHasMore={jobs.hasMore}
      complaints={complaints}
    />
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/" }, { label: "Vendors", href: "/vendors" }, { label: "Loading…" }]} />
      <Skeleton className="h-[52px] w-80" />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Skeleton className="h-[320px]" />
        <Skeleton className="h-[320px]" />
      </div>
    </div>
  );
}
