"use client";

import Link from "next/link";
import { useState } from "react";
import type { LeadSuggestions, TechnicianSuggestion, VendorSuggestion } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { btnPrimary, btnSecondary, EmptyState } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";

type Pick = { kind: "vendor"; vendor: VendorSuggestion } | { kind: "tech"; tech: TechnicianSuggestion } | null;

function daysAgo(iso: string | null) {
  if (!iso) return "no leads yet";
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? "last lead today" : d === 1 ? "last lead yesterday" : `last lead ${d} days ago`;
}

export function AssignPanel({ leadId, areaName, suggestions }: { leadId: string; areaName: string; suggestions: LeadSuggestions }) {
  const [tab, setTab] = useState<"vendors" | "inhouse">("vendors");
  const [pick, setPick] = useState<Pick>(null);
  const close = () => setPick(null);
  const { vendors, technicians, costPoints } = suggestions;
  const bestId = vendors.find((v) => v.eligible && v.coversArea && !v.hadThisLead)?.id;

  return (
    <section className="rounded-[24px] border border-tint-line bg-white p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-medium tracking-[-0.3px]">Assign this lead</h2>
          <p className="mt-1 text-[14px] text-muted">
            Transferring to a vendor takes <strong className="font-medium text-ink">{costPoints} credits</strong> from them. In-house costs nothing.
          </p>
        </div>
        <div className="pill-track flex gap-0.5 rounded-xl p-[3px]" role="tablist" aria-label="Assign to">
          {(
            [
              ["vendors", `Vendors (${vendors.length})`],
              ["inhouse", `In-house (${technicians.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`cursor-pointer rounded-[9px] px-3.5 py-2 text-[14px] ${tab === id ? "bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "text-body"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "vendors" &&
        (vendors.length === 0 ? (
          <EmptyState>No approved vendors do this service yet. Add or approve vendors, or take it in-house.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {vendors.map((v) => (
              <li key={v.id} className={`rounded-[18px] border p-4 ${v.id === bestId ? "border-tint-line bg-tint/40" : "border-line"} ${v.eligible ? "" : "opacity-75"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/vendors/${v.id}`} className="font-medium text-ink no-underline hover:text-brand-text">
                        {v.businessName}
                      </Link>
                      {v.id === bestId && <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-medium text-white">Best match</span>}
                      {!v.coversArea && <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-medium text-warn">Outside area</span>}
                      {v.hadThisLead && (
                        <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-body" title="This lead was taken back from them earlier. Transferring again charges again.">
                          Had this lead
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[13px] text-muted">
                      {v.type === "SHOP" ? `Shop · ${v.activeTechnicians} technician${v.activeTechnicians === 1 ? "" : "s"}` : "Solo"} · {v.phone} · {daysAgo(v.lastLeadAt)}
                    </p>
                    <p className={`mt-1.5 text-[14px] ${v.eligible ? "text-body" : "text-bad"}`}>{v.reason}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-right text-[14px] tabular-nums ${v.pointsBalance < costPoints ? "font-medium text-bad" : "text-muted"}`}>
                      {v.pointsBalance} credits
                    </span>
                    <button
                      type="button"
                      disabled={!v.eligible}
                      onClick={() => setPick({ kind: "vendor", vendor: v })}
                      className={`${v.id === bestId ? btnPrimary : btnSecondary} disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      Transfer
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ))}

      {tab === "inhouse" &&
        (technicians.length === 0 ? (
          <EmptyState>No active in-house technicians do this service.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {technicians.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-line p-4">
                <div>
                  <p className="font-medium">{t.name}</p>
                  <p className="text-[13px] text-muted">
                    {t.phone} · {t.jobsThatDay === 0 ? "no other jobs that day" : `${t.jobsThatDay} other job${t.jobsThatDay === 1 ? "" : "s"} that day`}
                  </p>
                </div>
                <button type="button" className={btnSecondary} onClick={() => setPick({ kind: "tech", tech: t })}>
                  Assign in-house
                </button>
              </li>
            ))}
          </ul>
        ))}

      <Dialog open={pick?.kind === "vendor"} onClose={close} title={pick?.kind === "vendor" ? `Transfer to ${pick.vendor.businessName}?` : ""}>
        {pick?.kind === "vendor" && <TransferForm leadId={leadId} vendor={pick.vendor} cost={costPoints} areaName={areaName} onDone={close} />}
      </Dialog>
      <Dialog open={pick?.kind === "tech"} onClose={close} title={pick?.kind === "tech" ? `Give this lead to ${pick.tech.name}?` : ""} description="GizmoCare's own technician will do the job. No vendor credits are used.">
        {pick?.kind === "tech" && <InHouseForm leadId={leadId} tech={pick.tech} onDone={close} />}
      </Dialog>
    </section>
  );
}

function TransferForm({ leadId, vendor, cost, areaName, onDone }: { leadId: string; vendor: VendorSuggestion; cost: number; areaName: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const outside = !vendor.coversArea;
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = formText(new FormData(e.currentTarget), "note");
    const ok = await run(() => send("POST", `/leads/${leadId}/transfer`, { vendorId: vendor.id, note: note || undefined, outsideArea: outside }));
    if (ok) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="rounded-2xl bg-card p-4 text-[15px]">
        <div className="flex justify-between gap-3">
          <span className="text-muted">Credits taken</span>
          <span className="font-medium tabular-nums">{cost}</span>
        </div>
        <div className="mt-1.5 flex justify-between gap-3">
          <span className="text-muted">{vendor.businessName}&rsquo;s balance</span>
          <span className="tabular-nums">
            {vendor.pointsBalance} → <strong className="font-medium">{vendor.pointsBalance - cost}</strong>
          </span>
        </div>
      </div>
      {outside && (
        <p className="flex gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-[14px] text-warn">
          <Icon path={ICONS.alert} size={18} className="mt-0.5 shrink-0" />
          {vendor.businessName} doesn&rsquo;t usually cover {areaName}. Only transfer if they&rsquo;ve agreed to go.
        </p>
      )}
      <TextAreaField
        label={outside ? "Why can they go there? (required)" : "Note for the history (optional)"}
        name="note"
        placeholder={outside ? "e.g. Called them, they agreed to travel" : "e.g. Called them, free at noon"}
        errors={fieldErrors}
      />
      <p className="text-[13px] text-muted">Credits aren&rsquo;t refunded. After the transfer, call the vendor to hand over the job and the customer&rsquo;s details.</p>
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={`Transfer · ${cost} credits`} />
    </form>
  );
}

function InHouseForm({ leadId, tech, onDone }: { leadId: string; tech: TechnicianSuggestion; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = formText(new FormData(e.currentTarget), "note");
    if (await run(() => send("POST", `/leads/${leadId}/in-house`, { technicianId: tech.id, note: note || undefined }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField label="Note for the history (optional)" name="note" placeholder="e.g. Arjun is nearby after his 12 pm job" errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Assign in-house" />
    </form>
  );
}
