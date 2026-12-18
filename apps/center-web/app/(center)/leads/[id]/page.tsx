import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { AreaRow, LeadDetail, ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Skeleton } from "@/components/ui/bits";
import { apiGet } from "@/lib/api";
import { LeadDetailView } from "./LeadDetailView";

export const metadata: Metadata = { title: "Lead" };

export default function LeadPage({ params }: PageProps<"/leads/[id]">) {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Link href="/leads" className="mb-4 inline-flex items-center gap-1 text-[14px] text-muted no-underline hover:text-brand-text">
        <Icon path={ICONS.back} size={16} /> All leads
      </Link>
      <Suspense fallback={<LeadSkeleton />}>
        <LeadData params={params} />
      </Suspense>
    </div>
  );
}

async function LeadData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ lead, now }, { services }, { areas }] = await Promise.all([
    apiGet<{ lead: LeadDetail; now: string }>(`/leads/${encodeURIComponent(id)}`),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
  ]);
  return <LeadDetailView lead={lead} serverNow={now} services={services} areas={areas} />;
}

function LeadSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-[52px] w-80" />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Skeleton className="h-[360px]" />
        <Skeleton className="h-[360px]" />
      </div>
    </div>
  );
}
