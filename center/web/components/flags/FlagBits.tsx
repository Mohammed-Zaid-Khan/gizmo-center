"use client";

import Link from "next/link";
import { useState } from "react";
import { FLAG_STATUS_LABELS, type FlagRow, type FlagStatus } from "@gizmocare/shared";
import { btnSmall } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

const TONE: Record<FlagStatus, string> = { OPEN: "bg-warn-bg text-warn", UPHELD: "bg-bad-bg text-bad", DISMISSED: "bg-card text-muted" };

export function FlagStatusBadge({ status }: { status: FlagStatus }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium ${TONE[status]}`}>{FLAG_STATUS_LABELS[status]}</span>;
}

/** One flag: what happened, who reported it, and the review (or a Review button for editors). */
export function FlagItem({ flag, canReview, showLead = true }: { flag: FlagRow; canReview: boolean; showLead?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-[18px] border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {flag.customerName} <span className="font-normal text-muted">· {flag.customerPhone}</span>
          </p>
          <p className="text-[13px] text-muted">
            {flag.vendorName ? `Reported by ${flag.vendorName}` : "Reported by the team"} · {fmtDate(flag.createdAt, true)}
            {flag.createdByName && ` · logged by ${flag.createdByName}`}
            {showLead && flag.leadId && (
              <>
                {" · "}
                <Link href={`/leads/${flag.leadId}`} className="text-brand-text">
                  {flag.leadServiceName ?? "Open lead"}
                </Link>
              </>
            )}
          </p>
        </div>
        <FlagStatusBadge status={flag.status} />
      </div>
      <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed">{flag.reason}</p>
      {flag.status !== "OPEN" && flag.reviewNote && (
        <p className="mt-2 rounded-xl bg-card px-3 py-2 text-[14px] text-body">
          <span className="text-muted">
            {FLAG_STATUS_LABELS[flag.status]}{flag.reviewedByName ? ` by ${flag.reviewedByName}` : ""}, {fmtDate(flag.reviewedAt, true)}:
          </span>{" "}
          {flag.reviewNote}
        </p>
      )}
      {flag.status === "OPEN" && canReview && (
        <button type="button" className={`${btnSmall} mt-3`} onClick={() => setOpen(true)}>
          Review
        </button>
      )}
      <Dialog
        drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Review flag"
        description="Upheld flags warn the team whenever this customer books again. Dismissed flags stay in the history but don't warn anyone."
      >
        {open && <ReviewForm path={`/flags/${flag.id}/review`} upheld="The report is fair. Warn the team about this customer." dismissed="Not enough reason. Don't warn anyone." onDone={() => setOpen(false)} />}
      </Dialog>
    </li>
  );
}

/** Uphold or dismiss, with a note. Used for flags and complaints. */
export function ReviewForm({ path, upheld, dismissed, onDone }: { path: string; upheld: string; dismissed: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [decision, setDecision] = useState<"UPHELD" | "DISMISSED">("UPHELD");
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await run(() => send("POST", path, { decision, note: formText(f, "note") }));
    if (res) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm text-muted">Decision</legend>
        {(
          [
            ["UPHELD", "Uphold", upheld],
            ["DISMISSED", "Dismiss", dismissed],
          ] as const
        ).map(([v, label, hint]) => (
          <label key={v} className={`flex cursor-pointer gap-3 rounded-[14px] border p-3 ${decision === v ? "border-brand bg-tint" : "border-line"}`}>
            <input type="radio" name="decision" value={v} checked={decision === v} onChange={() => setDecision(v)} className="mt-1 accent-[#FE4F02]" />
            <span>
              <span className="block font-medium">{label}</span>
              <span className="block text-[13px] text-muted">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <TextAreaField label="Note" name="note" rows={3} placeholder="Why you decided this" errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Save decision" />
    </form>
  );
}

/** Logs a vendor's report about the customer on this lead. */
export function FlagForm({ leadId, onDone }: { leadId: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await run(() => send("POST", `/leads/${leadId}/flags`, { reason: formText(f, "reason") }));
    if (res) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField label="What happened?" name="reason" rows={4} placeholder="e.g. Customer refused to pay the visit charge and was abusive to the technician" errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Flag customer" />
    </form>
  );
}
