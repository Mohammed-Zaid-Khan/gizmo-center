import type { Metadata } from "next";
import { Suspense } from "react";
import { LEAD_VIEWS, type AreaRow, type LeadListItem, type LeadView, type ServiceRow } from "@gizmocare/shared";
import { Skeleton } from "@/components/ui/bits";
import { apiGet } from "@/lib/api";
import { LeadsView } from "./LeadsView";

export const metadata: Metadata = { title: "Leads" };

export type LeadsResponse = {
  leads: LeadListItem[];
  hasMore: boolean;
  counts: Record<LeadView, number>;
  now: string;
};

export default function LeadsPage({ searchParams }: PageProps<"/leads">) {
  return (
    <div className="mx-auto max-w-[1280px]">
      <Suspense fallback={<LeadsSkeleton />}>
        <LeadsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function LeadsData({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const view = (LEAD_VIEWS as readonly string[]).includes(one("view") ?? "") ? (one("view") as LeadView) : "waiting";
  const filters = { view, serviceId: one("serviceId"), areaId: one("areaId"), q: one("q"), page: one("page") };

  const qs = new URLSearchParams(Object.entries(filters).filter((e): e is [string, string] => Boolean(e[1])));
  const [data, { services }, { areas }] = await Promise.all([
    apiGet<LeadsResponse>(`/leads?${qs}`),
    apiGet<{ services: ServiceRow[] }>("/services"),
    apiGet<{ areas: AreaRow[] }>("/areas"),
  ]);
  return <LeadsView data={data} services={services} areas={areas} filters={{ ...filters, page: Number(filters.page ?? 1) || 1 }} />;
}

function LeadsSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-[52px] w-60" />
      <Skeleton className="h-12" />
      <Skeleton className="h-[420px]" />
    </div>
  );
}
