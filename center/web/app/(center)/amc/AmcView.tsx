"use client";

import Link from "next/link";
import { useState } from "react";
import { AMC_CONTRACT_STATUS_LABELS, formatRupees, type AmcContractRow, type AmcContractStatus, type AmcPlanRow, type AreaRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { btnPrimary, btnSmall, EmptyState, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, SelectField, TextAreaField, TextField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";
import { AddressField } from "@/components/leads/AddressField";

export type AmcTab = AmcContractStatus | "all";
const TAB_LABEL: Record<AmcTab, string> = { ...AMC_CONTRACT_STATUS_LABELS, all: "All" };
const TONE: Record<AmcContractStatus, string> = {
  ACTIVE: "bg-ok-bg text-ok",
  PENDING_PAYMENT: "bg-warn-bg text-warn",
  EXPIRED: "bg-card text-muted",
  CANCELLED: "bg-card text-muted",
};
const fmtDay = (d: string | null) => (d ? fmtDate(`${d}T12:00:00+05:30`) : "—");

export function AmcView({ tab, q, contracts, plans, areas, canEdit }: { tab: AmcTab; q: string; contracts: AmcContractRow[]; plans: AmcPlanRow[]; areas: AreaRow[]; canEdit: boolean }) {
  const [dialog, setDialog] = useState<{ kind: "sell" } | { kind: "activate" | "cancel"; c: AmcContractRow } | null>(null);
  const close = () => setDialog(null);
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Plan status" className="flex gap-2 overflow-x-auto">
          {(["ACTIVE", "PENDING_PAYMENT", "EXPIRED", "CANCELLED", "all"] as AmcTab[]).map((s) => (
            <Link
              key={s}
              href={`/amc?status=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              aria-current={s === tab ? "page" : undefined}
              className={`shrink-0 rounded-full border px-4 py-2 text-[14px] no-underline ${s === tab ? "border-brand bg-brand font-medium text-white shadow-[0_4px_12px_rgba(254,79,2,0.3)]" : "border-line text-body hover:bg-card"}`}
            >
              {TAB_LABEL[s]}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap gap-2">
          <form action="/amc" className="flex gap-2">
            <input type="hidden" name="status" value={tab} />
            <label className="sr-only" htmlFor="amc-q">
              Customer name or phone
            </label>
            <input id="amc-q" name="q" defaultValue={q} placeholder="Customer name or phone" className="field w-[230px]" />
          </form>
          {canEdit && plans.length > 0 && (
            <button type="button" className={btnPrimary} onClick={() => setDialog({ kind: "sell" })}>
              <Icon path={ICONS.plus} size={18} /> Sell a plan
            </button>
          )}
        </div>
      </div>

      {contracts.length === 0 ? (
        <EmptyState>{q ? "No plans match this search." : tab === "ACTIVE" ? "No active plans yet. Customers buy them on the website, or sell one here." : `No ${TAB_LABEL[tab].toLowerCase()} plans.`}</EmptyState>
      ) : (
        <TableBox minWidth={980}>
          <thead>
            <tr>
              <th>Customer</th>
              <th>Plan</th>
              <th>Address and devices</th>
              <th>Visits</th>
              <th>Valid</th>
              <th>Status</th>
              {canEdit && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {contracts.map((c) => (
              <tr key={c.id}>
                <td>
                  <span className="whitespace-nowrap font-medium">{c.customerName}</span>
                  <a href={`tel:${c.customerPhone}`} className="block text-[13px] text-muted no-underline hover:text-brand-text">
                    {c.customerPhone}
                  </a>
                  <span className="block text-[12px] text-faint">{c.ref}</span>
                </td>
                <td>
                  <span className="whitespace-nowrap">{c.planName}</span>
                  <span className="block whitespace-nowrap text-[13px] text-muted">
                    {formatRupees(c.pricePaise)} · {c.paidHow === "ONLINE" ? "paid online" : c.paidHow === "OFFLINE" ? "paid to GizmoCare" : "not paid"}
                  </span>
                  {c.paidHow === "OFFLINE" && c.paymentReference && <span className="block text-[12px] text-faint">Ref: {c.paymentReference}</span>}
                </td>
                <td className="max-w-[260px]">
                  <span className="block truncate" title={c.addressLine}>
                    {c.areaName} · {c.addressLine}
                  </span>
                  <span className="block truncate text-[13px] text-muted" title={c.deviceNote}>
                    {c.deviceNote}
                  </span>
                </td>
                <td className="whitespace-nowrap tabular-nums">
                  {c.visitsUsed} of {c.visitsPerYear}
                </td>
                <td className="whitespace-nowrap text-[14px]">
                  {c.startDate ? (
                    <>
                      {fmtDay(c.startDate)}
                      <span className="block text-[13px] text-muted">to {fmtDay(c.endDate)}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <span className={`rounded-full px-2.5 py-1 text-[13px] font-medium ${TONE[c.status]}`}>{AMC_CONTRACT_STATUS_LABELS[c.status]}</span>
                  {c.cancelReason && <span className="mt-1 block max-w-[180px] text-[12px] text-muted">{c.cancelReason}</span>}
                </td>
                {canEdit && (
                  <td className="text-right">
                    <div className="flex justify-end gap-2">
                      {c.status === "PENDING_PAYMENT" && (
                        <button type="button" className={btnSmall} onClick={() => setDialog({ kind: "activate", c })}>
                          Mark paid
                        </button>
                      )}
                      {c.status !== "CANCELLED" && (
                        <button type="button" className={btnSmall} onClick={() => setDialog({ kind: "cancel", c })}>
                          Cancel
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}

      <Dialog drawer open={dialog?.kind === "sell"} onClose={close} title="Sell an AMC plan" description="For plans sold on a phone call and paid to GizmoCare directly. Active from today.">
        {dialog?.kind === "sell" && <SellForm plans={plans} areas={areas} onDone={close} />}
      </Dialog>
      <Dialog drawer open={dialog?.kind === "activate"} onClose={close} title="Mark plan as paid" description="The customer paid another way (cash, UPI to GizmoCare). The plan starts today.">
        {dialog?.kind === "activate" && <ReasonForm path={`/amc-contracts/${dialog.c.id}/activate`} field="reference" label="Payment reference" submitLabel="Mark paid" onDone={close} />}
      </Dialog>
      <Dialog
        open={dialog?.kind === "cancel"}
        onClose={close}
        title="Cancel this plan?"
        description="The customer won't be able to book more visits. Any refund is done separately (for online payments, in the Razorpay dashboard)."
      >
        {dialog?.kind === "cancel" && <ReasonForm path={`/amc-contracts/${dialog.c.id}/cancel`} field="reason" label="Why?" submitLabel="Cancel plan" onDone={close} multiline />}
      </Dialog>
    </>
  );
}

function ReasonForm({ path, field, label, submitLabel, onDone, multiline }: { path: string; field: string; label: string; submitLabel: string; onDone: () => void; multiline?: boolean }) {
  const { run, busy, error, fieldErrors } = useAction();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => send("POST", path, { [field]: formText(new FormData(e.currentTarget), field) }))) onDone();
      }}
    >
      {multiline ? <TextAreaField label={label} name={field} errors={fieldErrors} /> : <TextField label={label} name={field} errors={fieldErrors} required />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={submitLabel} />
    </form>
  );
}

function SellForm({ plans, areas, onDone }: { plans: AmcPlanRow[]; areas: AreaRow[]; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [areaId, setAreaId] = useState("");
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = {
          phone: formText(f, "phone"),
          name: formText(f, "name"),
          planId: formText(f, "planId") || undefined,
          areaId: formText(f, "areaId") || undefined,
          addressLine: formText(f, "addressLine"),
          reference: formText(f, "reference"),
        };
        if (await run(() => send("POST", "/amc-contracts", body))) onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Customer mobile" name="phone" type="tel" errors={fieldErrors} required />
        <TextField label="Customer name" name="name" errors={fieldErrors} required />
      </div>
      <SelectField label="Plan" name="planId" defaultValue="" errors={fieldErrors} required>
        <option value="">Pick a plan</option>
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {formatRupees(p.pricePaise)} · {p.visitsPerYear} visits
          </option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Area" name="areaId" value={areaId} onChange={(e) => setAreaId(e.target.value)} errors={fieldErrors} required>
          <option value="">Pick an area</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.pincode}
            </option>
          ))}
        </SelectField>
        <TextField label="Payment reference" name="reference" placeholder="e.g. Cash receipt 42, UPI ref" errors={fieldErrors} required />
      </div>
      <AddressField errors={fieldErrors} hint={areas.find((a) => a.id === areaId)?.name} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Sell plan" />
    </form>
  );
}
