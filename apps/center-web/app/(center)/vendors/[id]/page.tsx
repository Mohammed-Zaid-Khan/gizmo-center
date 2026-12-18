import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { AppSettings, AreaRow, PlanRow, ServiceRow, VendorDetail } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { VendorDetailView } from "./VendorDetailView";

export const metadata: Metadata = { title: "Vendor" };

export default function VendorPage({ params }: PageProps<"/vendors/[id]">) {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Link href="/vendors" className="mb-4 inline-flex items-center gap-1 text-[14px] text-muted no-underline hover:text-brand-text">
        <Icon path={ICONS.back} size={16} /> All vendors
      </Link>
      <Suspense fallback={<DetailSkeleton />}>
        <VendorData params={params} />
      </Suspense>
    </div>
  );
}

async function VendorData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [staff, { vendor }, { services }, { areas }, { plans }, { settings }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ vendor: VendorDetail }>(`/vendors/${encodeURIComponent(id)}`),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    apiGet<{ plans: PlanRow[] }>("/plans"),
    apiGet<{ settings: AppSettings }>("/settings"),
  ]);
  return (
    <VendorDetailView
      vendor={vendor}
      services={services}
      areas={areas}
      plans={plans}
      canEdit={canEdit(staff.role)}
      lowPoints={settings.lowPointsThreshold}
    />
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-[52px] w-80" />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Skeleton className="h-[320px]" />
        <Skeleton className="h-[320px]" />
      </div>
    </div>
  );
}
