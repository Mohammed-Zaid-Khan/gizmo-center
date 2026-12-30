import type { Metadata } from "next";
import { Suspense } from "react";
import type { AppSettings, AreaRow, LeadDetail, LeadSuggestions, ServiceRow } from "@gizmocare/shared";
import { Breadcrumbs, Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { LeadDetailView } from "./LeadDetailView";

export const metadata: Metadata = { title: "Lead" };

export default function LeadPage({ params }: PageProps<"/leads/[id]">) {
  return (
    <div className="mx-auto max-w-300">
      <Suspense fallback={<LeadSkeleton />}>
        <LeadData params={params} />
      </Suspense>
    </div>
  );
}

async function LeadData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const enc = encodeURIComponent(id);
  const [staff, { lead, now }, { suggestions }, { services }, { areas }, { settings }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ lead: LeadDetail; now: string }>(`/leads/${enc}`),
    apiGet<{ suggestions: LeadSuggestions }>(`/leads/${enc}/suggestions`),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
    apiGet<{ settings: AppSettings }>("/settings"),
  ]);
  return <LeadDetailView lead={lead} suggestions={suggestions} serverNow={now} services={services} areas={areas} settings={settings} canReview={canEdit(staff.role)} />;
}

function LeadSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/" }, { label: "Leads", href: "/leads" }, { label: "Loading…" }]} />
      <Skeleton className="h-[52px] w-80" />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Skeleton className="h-[360px]" />
        <Skeleton className="h-[360px]" />
      </div>
    </div>
  );
}
