"use client";

import Link from "next/link";
import { FLAG_STATUS_LABELS, FLAG_STATUSES, type FlagRow, type FlagStatus } from "@gizmocare/shared";
import { FlagItem } from "@/components/flags/FlagBits";
import { EmptyState } from "@/components/ui/bits";

export function FlagsView({ status, flags, canReview }: { status: FlagStatus; flags: FlagRow[]; canReview: boolean }) {
  return (
    <>
      <nav aria-label="Flag status" className="mb-5 flex gap-2 overflow-x-auto">
        {FLAG_STATUSES.map((s) => (
          <Link
            key={s}
            href={s === "OPEN" ? "/flags" : `/flags?status=${s}`}
            aria-current={s === status ? "page" : undefined}
            className={`shrink-0 rounded-full border px-4 py-2 text-[14px] no-underline ${s === status ? "border-brand bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "border-line text-body hover:bg-card"}`}
          >
            {FLAG_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>
      {flags.length === 0 ? (
        <EmptyState>{status === "OPEN" ? "Nothing to review. Flags are added from a lead's page." : `No ${FLAG_STATUS_LABELS[status].toLowerCase()} flags.`}</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {flags.map((f) => (
            <FlagItem key={f.id} flag={f} canReview={canReview} />
          ))}
        </ul>
      )}
      {!canReview && status === "OPEN" && flags.length > 0 && <p className="mt-4 text-[13px] text-faint">An ops manager or admin reviews flags.</p>}
    </>
  );
}
