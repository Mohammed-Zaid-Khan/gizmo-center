import type { Metadata } from "next";
import { Suspense } from "react";
import { FLAG_STATUSES, type FlagRow, type FlagStatus } from "@gizmocare/shared";
import { PageHeader, Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { FlagsView } from "./FlagsView";

export const metadata: Metadata = { title: "Flags" };

export default function FlagsPage({ searchParams }: PageProps<"/flags">) {
  return (
    <div className="mx-auto max-w-[1000px]">
      <PageHeader title="Flags" subtitle="Problem customers reported by vendors. Upheld flags warn the team when that customer books again." />
      <Suspense fallback={<Skeleton className="h-[360px]" />}>
        <FlagsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function FlagsData({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const status: FlagStatus = FLAG_STATUSES.includes(sp.status as FlagStatus) ? (sp.status as FlagStatus) : "OPEN";
  const [staff, { flags }] = await Promise.all([getCurrentStaff(), apiGet<{ flags: FlagRow[] }>(`/flags?status=${status}`)]);
  return <FlagsView status={status} flags={flags} canReview={canEdit(staff.role)} />;
}
