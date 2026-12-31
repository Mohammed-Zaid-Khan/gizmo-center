"use client";

import Link from "next/link";
import { useState } from "react";
import { COMPLAINT_REASON_LABELS, COMPLAINT_REASONS, COMPLAINT_STATUS_LABELS, type ComplaintReason, type ComplaintRow } from "@gizmocare/shared";
import { FlagStatusBadge, ReviewForm } from "@/components/flags/FlagBits";
import { btnSmall } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

/** One complaint: who complained about which vendor, why, and the review (or a Review button for editors). */
export function ComplaintItem({ complaint: c, canReview, show = "all" }: { complaint: ComplaintRow; canReview: boolean; show?: "all" | "noVendor" | "noLead" }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-[18px] border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {COMPLAINT_REASON_LABELS[c.reason]}
            {show !== "noVendor" && (
              <>
                {" "}
                <span className="font-normal text-muted">·</span>{" "}
                <Link href={`/vendors/${c.vendorId}`} className="font-normal text-brand-text">
                  {c.vendorName}
                </Link>
              </>
            )}
          </p>
          <p className="text-[13px] text-muted">
            From {c.customerName} · {c.customerPhone} · {fmtDate(c.createdAt, true)}
            {c.createdByName ? ` · logged by ${c.createdByName}` : " · sent on the website"}
            {show !== "noLead" && (
              <>
                {" · "}
                <Link href={`/leads/${c.leadId}`} className="text-brand-text">
                  {c.leadServiceName}
                </Link>
              </>
            )}
          </p>
        </div>
        <FlagStatusBadge status={c.status} />
      </div>
      <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed">{c.note}</p>
      {c.status !== "OPEN" && c.reviewNote && (
        <p className="mt-2 rounded-xl bg-card px-3 py-2 text-[14px] text-body">
          <span className="text-muted">
            {COMPLAINT_STATUS_LABELS[c.status]}{c.reviewedByName ? ` by ${c.reviewedByName}` : ""}, {fmtDate(c.reviewedAt, true)}:
          </span>{" "}
          {c.reviewNote}
        </p>
      )}
      {c.status === "OPEN" && canReview && (
        <button type="button" className={`${btnSmall} mt-3`} onClick={() => setOpen(true)}>
          Review
        </button>
      )}
      <Dialog
        drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Review complaint"
        description="Talk to the vendor first if you need their side. Upheld complaints count against the vendor on their page. Dismissed ones stay in the history."
      >
        {open && (
          <ReviewForm
            path={`/complaints/${c.id}/review`}
            upheld="The customer is right. Count it against the vendor."
            dismissed="The vendor wasn't at fault. Don't count it."
            onDone={() => setOpen(false)}
          />
        )}
      </Dialog>
    </li>
  );
}

/** Logs a complaint the customer made on a phone call. */
export function ComplaintForm({ leadId, onDone }: { leadId: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [reason, setReason] = useState<ComplaintReason | "">("");
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await run(() => send("POST", `/leads/${leadId}/complaints`, { reason: reason || undefined, note: formText(f, "note") }));
    if (res) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm text-muted">
          What went wrong? <span className="text-bad">*</span>
        </legend>
        {COMPLAINT_REASONS.map((r) => (
          <label key={r} className={`flex cursor-pointer items-center gap-3 rounded-[14px] border px-3 py-2.5 text-[15px] ${reason === r ? "border-brand bg-tint" : "border-line"}`}>
            <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[#FE4F02]" />
            {COMPLAINT_REASON_LABELS[r]}
          </label>
        ))}
        {fieldErrors.reason?.[0] && <p className="text-[13px] text-bad">{fieldErrors.reason[0]}</p>}
      </fieldset>
      <TextAreaField label="What the customer said" name="note" rows={4} placeholder="e.g. Technician came 3 hours late and the AC is leaking again" errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Log complaint" />
    </form>
  );
}
