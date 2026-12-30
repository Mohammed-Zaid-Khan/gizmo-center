"use client";

import { useState } from "react";
import { DOCUMENT_KIND_LABELS, DOCUMENT_KINDS, documentsAllApproved, type DocumentKind, type VendorDetail, type VendorDocument } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { btnSmall, Card } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

const STATUS: Record<VendorDocument["status"] | "MISSING", { label: string; tone: string }> = {
  MISSING: { label: "Not uploaded", tone: "bg-card text-muted" },
  PENDING: { label: "To review", tone: "bg-warn-bg text-warn" },
  APPROVED: { label: "Approved", tone: "bg-ok-bg text-ok" },
  REJECTED: { label: "Rejected", tone: "bg-bad-bg text-bad" },
};

/** Onboarding documents uploaded in the vendor app (rule 18). Files open in a new tab, behind login. */
export function DocumentsCard({ vendor, canEdit }: { vendor: VendorDetail; canEdit: boolean }) {
  const [rejecting, setRejecting] = useState<DocumentKind | null>(null);
  const { run, busy, error } = useAction();
  const fileUrl = (k: DocumentKind, d: VendorDocument) => `/api/vendors/${vendor.id}/documents/${k}/file?v=${encodeURIComponent(d.uploadedAt)}`;

  if (vendor.source === "CENTER" && vendor.documents.length === 0) return null; // added by the team: documents were checked outside the app

  return (
    <Card title="Documents">
      <p className="mb-4 text-[14px] text-muted">
        {vendor.source === "APP" ? "Signed up in the vendor app. Approve all three documents, then approve the vendor." : "Uploaded in the vendor app."}
      </p>
      <ul className="grid gap-3 sm:grid-cols-3">
        {DOCUMENT_KINDS.map((k) => {
          const d = vendor.documents.find((x) => x.kind === k);
          const st = STATUS[d?.status ?? "MISSING"];
          return (
            <li key={k} className="flex flex-col overflow-hidden rounded-[18px] border border-line">
              <div className="flex h-[150px] items-center justify-center bg-card">
                {d ? (
                  d.contentType.startsWith("image/") ? (
                    <a href={fileUrl(k, d)} target="_blank" rel="noopener noreferrer" className="block h-full w-full" aria-label={`Open ${DOCUMENT_KIND_LABELS[k]}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- private file behind login */}
                      <img src={fileUrl(k, d)} alt={DOCUMENT_KIND_LABELS[k]} className="h-full w-full object-cover" />
                    </a>
                  ) : (
                    <a href={fileUrl(k, d)} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-1 text-[14px] text-brand-text">
                      <Icon path={ICONS.inbox} size={28} /> Open PDF
                    </a>
                  )
                ) : (
                  <span className="text-[13px] text-faint">Not uploaded yet</span>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-2 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{DOCUMENT_KIND_LABELS[k]}</p>
                  <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${st.tone}`}>{st.label}</span>
                </div>
                {d && (
                  <p className="text-[12px] text-faint">
                    Uploaded {fmtDate(d.uploadedAt, true)}
                    {d.reviewedAt && ` · ${d.status === "APPROVED" ? "approved" : "rejected"} by ${d.reviewedByName ?? "—"}`}
                  </p>
                )}
                {d?.status === "REJECTED" && d.reviewNote && <p className="text-[13px] text-bad">“{d.reviewNote}”</p>}
                {canEdit && d && d.status !== "APPROVED" && (
                  <div className="mt-auto flex flex-wrap gap-2 pt-1">
                    <button type="button" disabled={busy} className={btnSmall} onClick={() => run(() => send("POST", `/vendors/${vendor.id}/documents/${k}/review`, { decision: "APPROVED" }))}>
                      Approve
                    </button>
                    {d.status !== "REJECTED" && (
                      <button type="button" disabled={busy} className={`${btnSmall} text-bad`} onClick={() => setRejecting(k)}>
                        Reject
                      </button>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <FormError message={error} />
      {vendor.source === "APP" && vendor.status === "PENDING" && documentsAllApproved(vendor.documents) && (
        <p className="mt-4 flex items-center gap-2 rounded-[14px] bg-ok-bg px-4 py-3 text-[14px] text-ok">
          <Icon path={ICONS.check} size={18} /> All documents approved. You can approve the vendor now.
        </p>
      )}
      <Dialog open={rejecting !== null} onClose={() => setRejecting(null)} title={`Reject ${rejecting ? DOCUMENT_KIND_LABELS[rejecting].toLowerCase() : ""}`} description="The vendor sees your note and uploads it again.">
        {rejecting && <RejectForm vendorId={vendor.id} kind={rejecting} onDone={() => setRejecting(null)} />}
      </Dialog>
    </Card>
  );
}

function RejectForm({ vendorId, kind, onDone }: { vendorId: string; kind: DocumentKind; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const res = await run(() => send("POST", `/vendors/${vendorId}/documents/${kind}/review`, { decision: "REJECTED", note: formText(new FormData(e.currentTarget), "note") }));
    if (res) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField label="What's wrong?" name="note" placeholder="e.g. The photo is blurry. Take it again in good light." errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Reject document" />
    </form>
  );
}
