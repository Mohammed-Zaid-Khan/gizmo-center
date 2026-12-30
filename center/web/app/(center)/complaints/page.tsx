import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { COMPLAINT_STATUS_LABELS, FLAG_STATUSES, type ComplaintRow, type FlagStatus } from "@gizmocare/shared";
import { ComplaintItem } from "@/components/complaints/ComplaintBits";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";

export const metadata: Metadata = { title: "Complaints" };

export default function ComplaintsPage({ searchParams }: PageProps<"/complaints">) {
  return (
    <div className="mx-auto max-w-[1000px]">
      <PageHeader title="Complaints" subtitle="Customers' complaints about a vendor's work: late visits, poor repairs, wrong parts, overcharging." />
      <Suspense fallback={<Skeleton className="h-[360px]" />}>
        <ComplaintsData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ComplaintsData({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const status: FlagStatus = FLAG_STATUSES.includes(sp.status as FlagStatus) ? (sp.status as FlagStatus) : "OPEN";
  const [staff, { complaints }] = await Promise.all([getCurrentStaff(), apiGet<{ complaints: ComplaintRow[] }>(`/complaints?status=${status}`)]);
  const canReview = canEdit(staff.role);
  return (
    <>
      <nav aria-label="Complaint status" className="mb-5 flex gap-2 overflow-x-auto">
        {FLAG_STATUSES.map((s) => (
          <Link
            key={s}
            href={s === "OPEN" ? "/complaints" : `/complaints?status=${s}`}
            aria-current={s === status ? "page" : undefined}
            className={`shrink-0 rounded-full border px-4 py-2 text-[14px] no-underline ${s === status ? "border-brand bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "border-line text-body hover:bg-card"}`}
          >
            {COMPLAINT_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      {complaints.length === 0 ? (
        <EmptyState>{status === "OPEN" ? "Nothing to review. Customers send complaints from their booking page, or you log one from a lead's page." : `No ${COMPLAINT_STATUS_LABELS[status].toLowerCase()} complaints.`}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {complaints.map((c) => (
            <ComplaintItem key={c.id} complaint={c} canReview={canReview} />
          ))}
        </ul>
      )}
      {!canReview && status === "OPEN" && complaints.length > 0 && <p className="mt-4 text-[13px] text-faint">An ops manager or admin reviews complaints.</p>}
    </>
  );
}
