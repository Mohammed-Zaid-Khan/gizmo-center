"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  formatRupees,
  JOB_STATUS_LABELS,
  LEDGER_REASON_LABELS,
  type LeadListItem,
  type AreaRow,
  type PlanRow,
  type ServiceRow,
  type TechnicianRow,
  type VendorDetail,
  type VendorStatus,
} from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { fmtDay, LeadStatusBadge, slotLabel } from "@/components/leads/bits";
import { ActiveBadge, Breadcrumbs, btnDark, btnPrimary, btnSecondary, btnSmall, Card, EmptyState, TableBox, VendorStatusBadge } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, SelectField, TextAreaField, TextField, Toggle } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";
import { VendorForm } from "../VendorForm";
import { DocumentsCard } from "./DocumentsCard";
import { ComplaintItem } from "@/components/complaints/ComplaintBits";
import type { ComplaintRow } from "@gizmocare/shared";

type Modal =
  | { kind: "edit" }
  | { kind: "status"; to: VendorStatus }
  | { kind: "tech"; tech?: TechnicianRow }
  | { kind: "plan"; switchNow?: boolean }
  | { kind: "points"; mode: "RECHARGE" | "ADJUSTMENT" }
  | null;

const STATUS_ACTIONS: Record<VendorStatus, { to: VendorStatus; label: string; style: string }[]> = {
  PENDING: [
    { to: "APPROVED", label: "Approve", style: btnPrimary },
    { to: "REJECTED", label: "Reject", style: btnSecondary },
  ],
  APPROVED: [{ to: "SUSPENDED", label: "Suspend", style: btnSecondary }],
  SUSPENDED: [
    { to: "APPROVED", label: "Re-approve", style: btnPrimary },
    { to: "REJECTED", label: "Reject", style: btnSecondary },
  ],
  REJECTED: [], // rejection is final: no buttons
};

export function VendorDetailView({
  vendor,
  services,
  areas,
  plans,
  canEdit,
  lowPoints,
  jobs,
  jobsHasMore,
  complaints,
}: {
  complaints: ComplaintRow[];
  jobs: LeadListItem[];
  jobsHasMore: boolean;
  vendor: VendorDetail;
  services: ServiceRow[];
  areas: AreaRow[];
  plans: PlanRow[];
  canEdit: boolean;
  lowPoints: number;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const close = () => setModal(null);
  const low = vendor.status === "APPROVED" && vendor.pointsBalance < lowPoints;

  const serviceNames = services.filter((s) => vendor.serviceIds.includes(s.id));
  const areaNames = areas.filter((a) => vendor.areaIds.includes(a.id));

  return (
    <>
      <Breadcrumbs items={[{ label: "Dashboard", href: "/" }, { label: "Vendors", href: "/vendors" }, { label: vendor.businessName }]} />
      {/* header */}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="heading-grad text-[34px] leading-[1.1] md:text-[42px]">{vendor.businessName}</h1>
            <VendorStatusBadge status={vendor.status} />
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-muted">
            <span>{vendor.type === "SHOP" ? "Shop" : "Solo technician"}</span>
            <span>Owner: {vendor.ownerName}</span>
            <span className="inline-flex items-center gap-1.5">
              <Icon path={ICONS.phone} size={15} />
              {vendor.phone}
            </span>
            {vendor.email && <span>{vendor.email}</span>}
            {vendor.gstin && <span>GSTIN {vendor.gstin}</span>}
            <span>Added {fmtDate(vendor.createdAt)}</span>
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {STATUS_ACTIONS[vendor.status].map((a) => (
              <button key={a.to} type="button" className={a.style} onClick={() => setModal({ kind: "status", to: a.to })}>
                {a.label}
              </button>
            ))}
            <button type="button" className={btnSecondary} onClick={() => setModal({ kind: "edit" })}>
              Edit details
            </button>
          </div>
        )}
      </div>

      <div className="mb-5">
        <DocumentsCard vendor={vendor} canEdit={canEdit} />
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* on a phone the subscription and profile come first, then the work */}
        <div className="order-last flex min-w-0 flex-col gap-5 xl:order-none">
          <Card title="Jobs given to this vendor" actions={
            <span className="text-[13px] text-muted">
              {jobs.length}
              {jobsHasMore ? "+" : ""} job{jobs.length === 1 && !jobsHasMore ? "" : "s"} · {jobs.filter((j) => j.jobStatus === "COMPLETED").length} completed
            </span>
          }>
          {jobs.length === 0 ? (
            <EmptyState>No leads have been given to this vendor yet.</EmptyState>
          ) : (
            <TableBox minWidth={720}>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Service</th>
                  <th>Booked for</th>
                  <th>Stage</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="cursor-pointer hover:bg-canvas" onClick={() => router.push(`/leads/${j.id}`)}>
                    <td className="whitespace-nowrap">
                      <Link href={`/leads/${j.id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink no-underline hover:text-brand-text">
                        {j.customerName}
                      </Link>
                      <span className="block text-[13px] text-muted">{j.areaName}</span>
                    </td>
                    <td>{j.serviceName}</td>
                    <td className="whitespace-nowrap">
                      {fmtDay(j.requestedDate)}
                      <span className="block text-[13px] text-muted">{slotLabel(j.timeSlot)}</span>
                    </td>
                    <td>
                      {j.jobStatus ? (
                        <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${j.jobStatus === "COMPLETED" ? "bg-ok-bg text-ok" : "bg-tint text-brand-text"}`}>{JOB_STATUS_LABELS[j.jobStatus]}</span>
                      ) : (
                        <LeadStatusBadge status={j.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableBox>
          )}
        </Card>
          <Card
            title={
              complaints.length === 0
                ? "Customer complaints"
                : `Customer complaints · ${complaints.filter((c) => c.status === "UPHELD").length} upheld of ${complaints.length}`
            }
          >
            {complaints.length === 0 ? (
              <EmptyState>No complaints from customers.</EmptyState>
            ) : (
              <ul className="flex flex-col gap-3">
                {complaints.map((c) => (
                  <ComplaintItem key={c.id} complaint={c} canReview={canEdit} show="noVendor" />
                ))}
              </ul>
            )}
          </Card>
          <Card title="Credits history">
            {vendor.ledger.length === 0 ? (
              <EmptyState>No credits yet.</EmptyState>
            ) : (
              <TableBox minWidth={520}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>What</th>
                    <th>Note</th>
                    <th>Change</th>
                    <th>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {vendor.ledger.map((l) => (
                    <tr key={l.id}>
                      <td className="text-muted">{fmtDate(l.createdAt, true)}</td>
                      <td>
                        {LEDGER_REASON_LABELS[l.reason]}
                        {l.createdByName && <span className="block text-[12px] text-faint">by {l.createdByName}</span>}
                      </td>
                      <td className="text-muted">
                        {l.leadId ? (
                          <Link href={`/leads/${l.leadId}`} className="text-brand-text no-underline hover:underline">
                            {l.note ?? "View lead"}
                          </Link>
                        ) : (
                          (l.note ?? "—")
                        )}
                      </td>
                      <td className={`font-medium tabular-nums ${l.change > 0 ? "text-ok" : "text-bad"}`}>
                        {l.change > 0 ? `+${l.change}` : l.change}
                      </td>
                      <td className="tabular-nums">{l.balanceAfter}</td>
                    </tr>
                  ))}
                </tbody>
              </TableBox>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          {vendor.planRequest && (
            <section className="rounded-3xl border border-brand/30 bg-warn-bg p-5 text-[14px]">
              <p className="font-medium text-ink">Wants the {vendor.planRequest.planName} plan</p>
              <p className="mt-0.5 text-muted">Asked from the Partner app on {fmtDate(vendor.planRequest.createdAt)}. Call them to take payment, then add the plan.</p>
              {canEdit && vendor.status === "APPROVED" && (
                <button type="button" className={`${btnPrimary} mt-3`} onClick={() => setModal({ kind: "plan", switchNow: Boolean(vendor.activeSubscription) })}>
                  {vendor.activeSubscription ? "Switch plan" : "Add plan"}
                </button>
              )}
            </section>
          )}
          <section className={`rounded-[24px] p-6 ${low ? "border border-bad/30 bg-bad-bg" : "panel-orange text-white"}`}>
            <p className={`text-[14px] ${low ? "text-bad" : "text-white/90"}`}>Credits balance</p>
            <p className="mt-1 text-[56px] font-light leading-none tracking-[-2px] tabular-nums">{vendor.pointsBalance}</p>
            {low && <p className="mt-2 text-[14px] font-medium text-bad">Low credits: this vendor may miss leads.</p>}
            <div className={`mt-5 rounded-2xl p-4 text-[14px] ${low ? "bg-white" : "bg-white/90 text-ink"}`}>
              {vendor.activeSubscription ? (
                <>
                  <p className="font-medium">{vendor.activeSubscription.planName} plan</p>
                  <p className="text-muted">
                    Until {fmtDate(vendor.activeSubscription.endsAt)}. Unused credits expire then.
                  </p>
                </>
              ) : (
                <p className="text-muted">No active plan.</p>
              )}
            </div>
            {canEdit && vendor.status !== "REJECTED" && (
              <div className="mt-4 flex flex-wrap gap-2">
                {!vendor.activeSubscription && vendor.status === "APPROVED" && (
                  <button type="button" className={low ? btnDark : "inline-flex cursor-pointer items-center rounded-[14px] bg-white px-4 py-2.5 text-[15px] font-medium text-ink"} onClick={() => setModal({ kind: "plan" })}>
                    Add plan
                  </button>
                )}
                {vendor.activeSubscription && vendor.status === "APPROVED" && (
                  <button type="button" className={low ? btnDark : "inline-flex cursor-pointer items-center rounded-[14px] bg-white px-4 py-2.5 text-[15px] font-medium text-ink"} onClick={() => setModal({ kind: "plan", switchNow: true })}>
                    Switch plan
                  </button>
                )}
                {vendor.activeSubscription && (
                  <button type="button" className={low ? btnDark : "inline-flex cursor-pointer items-center rounded-[14px] bg-white px-4 py-2.5 text-[15px] font-medium text-ink"} onClick={() => setModal({ kind: "points", mode: "RECHARGE" })}>
                    Recharge
                  </button>
                )}
                <button type="button" className={low ? btnSecondary : "inline-flex cursor-pointer items-center rounded-[14px] bg-white/20 px-4 py-2.5 text-[15px] font-medium text-white"} onClick={() => setModal({ kind: "points", mode: "ADJUSTMENT" })}>
                  Adjust
                </button>
              </div>
            )}
          </section>
          <Card title="Plan history">
            {vendor.subscriptions.length === 0 ? (
              <p className="text-[14px] text-muted">No plans yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line text-[14px]">
                {vendor.subscriptions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span>
                      <span className="block font-medium">
                        {s.planName} · {s.pointsGranted} credits
                      </span>
                      <span className="block text-[13px] text-muted">
                        {fmtDate(s.startsAt)} – {fmtDate(s.endsAt)}
                      </span>
                    </span>
                    <span className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${s.status === "ACTIVE" ? "bg-ok-bg text-ok" : "bg-card text-faint"}`}>
                      {s.status.toLowerCase()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Services and areas">
            <p className="mb-2 text-[13px] text-faint">Services</p>
            <div className="mb-4 flex flex-wrap gap-2">
              {serviceNames.map((s) => (
                <span key={s.id} className="rounded-full bg-tint px-3 py-1.5 text-[13px] text-brand-text">
                  {s.name}
                </span>
              ))}
            </div>
            <p className="mb-2 text-[13px] text-faint">Areas</p>
            <div className="flex flex-wrap gap-2">
              {areaNames.map((a) => (
                <span key={a.id} className="rounded-full border border-line bg-card px-3 py-1.5 text-[13px]">
                  {a.name} · {a.pincode}
                </span>
              ))}
            </div>
          </Card>
          <Card
            title={`Technicians (${vendor.technicians.length})`}
            actions={
              canEdit && (
                <button type="button" className={btnSmall} onClick={() => setModal({ kind: "tech" })}>
                  + Add technician
                </button>
              )
            }
          >
            {vendor.technicians.length === 0 ? (
              <EmptyState>{vendor.type === "SHOP" ? "No technicians added yet." : "Solo vendor: the owner does the jobs. You can still add helpers."}</EmptyState>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {vendor.technicians.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block font-medium">{t.name}</span>
                      <span className="block text-[13px] text-muted">{t.phone}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <ActiveBadge active={t.isActive} />
                      {canEdit && (
                        <button type="button" className={btnSmall} onClick={() => setModal({ kind: "tech", tech: t })}>
                          Edit
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* dialogs */}
      <Dialog drawer open={modal?.kind === "edit"} onClose={close} title="Edit vendor">
        <VendorForm vendor={vendor} services={services} areas={areas} onDone={close} />
      </Dialog>
      <Dialog
        open={modal?.kind === "status"}
        onClose={close}
        title={modal?.kind === "status" ? statusTitle(modal.to) : ""}
        description={modal?.kind === "status" && modal.to === "APPROVED" ? "Only approve after checking ID, selfie and address proof." : undefined}
      >
        {modal?.kind === "status" && <StatusForm vendorId={vendor.id} to={modal.to} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "tech"} onClose={close} title={modal?.kind === "tech" && modal.tech ? "Edit technician" : "Add technician"}>
        {modal?.kind === "tech" && <TechForm vendorId={vendor.id} tech={modal.tech} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "plan"} onClose={close} title={modal?.kind === "plan" && modal.switchNow ? "Switch plan" : "Add a plan"}
        description={modal?.kind === "plan" && modal.switchNow
          ? `Record the new plan the vendor has paid for. The ${vendor.activeSubscription?.planName ?? "current"} plan ends now; the ${vendor.pointsBalance} credits left carry over and the new plan's credits are added.`
          : "Record a plan the vendor has paid for. Its credits are added right away."}>
        <PlanForm
          key={modal?.kind === "plan" ? String(modal.switchNow) : "x"}
          vendorId={vendor.id}
          plans={plans.filter((p) => p.isActive && !(modal?.kind === "plan" && modal.switchNow && p.name === vendor.activeSubscription?.planName))}
          approved={vendor.status === "APPROVED"}
          switchNow={modal?.kind === "plan" && Boolean(modal.switchNow)}
          requestedPlanId={vendor.planRequest?.planId}
          onDone={close}
        />
      </Dialog>
      <Dialog
        drawer
        open={modal?.kind === "points"}
        onClose={close}
        title={modal?.kind === "points" && modal.mode === "RECHARGE" ? "Recharge points" : "Adjust points"}
        description={
          modal?.kind === "points" && modal.mode === "RECHARGE"
            ? "Adds credits to the current plan. They expire when the plan ends."
            : "Correct a mistake or give goodwill credits. Use a minus number to remove credits."
        }
      >
        {modal?.kind === "points" && <PointsForm vendorId={vendor.id} mode={modal.mode} balance={vendor.pointsBalance} onDone={close} />}
      </Dialog>
    </>
  );
}

function statusTitle(to: VendorStatus) {
  return { APPROVED: "Approve vendor", PENDING: "Move back to pending", SUSPENDED: "Suspend vendor", REJECTED: "Reject vendor" }[to];
}

function StatusForm({ vendorId, to, onDone }: { vendorId: string; to: VendorStatus; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const needsNote = to === "SUSPENDED" || to === "REJECTED";
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = formText(new FormData(e.currentTarget), "note");
    if (await run(() => send("POST", `/vendors/${vendorId}/status`, { status: to, note: note || undefined }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField label={needsNote ? "Reason (required)" : "Note (optional)"} name="note" errors={fieldErrors} />
      {to === "SUSPENDED" && <p className="text-[13px] text-muted">Suspended vendors won’t get new leads. Their credits stay.</p>}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={statusTitle(to)} />
    </form>
  );
}

function TechForm({ vendorId, tech, onDone }: { vendorId: string; tech?: TechnicianRow; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: formText(f, "name"), phone: formText(f, "phone"), ...(tech ? { isActive: formBool(f, "isActive") } : {}) };
    const ok = await run(() =>
      tech ? send("PATCH", `/vendors/${vendorId}/technicians/${tech.id}`, body) : send("POST", `/vendors/${vendorId}/technicians`, body),
    );
    if (ok) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name" name="name" defaultValue={tech?.name} errors={fieldErrors} required />
      <TextField label="Mobile number" name="phone" type="tel" defaultValue={tech?.phone} errors={fieldErrors} required />
      {tech && <Toggle name="isActive" label="Active (can be given jobs)" defaultChecked={tech.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={tech ? "Save" : "Add technician"} />
    </form>
  );
}

function PlanForm({ vendorId, plans, approved, switchNow, requestedPlanId, onDone }: { vendorId: string; plans: PlanRow[]; approved: boolean; switchNow: boolean; requestedPlanId?: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() => send("POST", `/vendors/${vendorId}/subscriptions`, { planId: formText(f, "planId"), note: formText(f, "note") || undefined, ...(switchNow ? { switchNow: true } : {}) }));
    if (ok) onDone();
  }
  if (!approved) return <p className="text-[15px] text-muted">Approve this vendor first. Only approved vendors can have a plan.</p>;
  if (plans.length === 0) return <p className="text-[15px] text-muted">No other active plans. Create one on the Subscription & plans page.</p>;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <SelectField label="Plan" name="planId" defaultValue={plans.some((p) => p.id === requestedPlanId) ? requestedPlanId : undefined} errors={fieldErrors}>
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}: {p.points} credits, {p.validityDays} days, {formatRupees(p.pricePaise)}
          </option>
        ))}
      </SelectField>
      <TextField label="Payment note (optional)" name="note" placeholder="e.g. Paid by UPI, ref 12345" errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={switchNow ? "Switch plan" : "Add plan"} />
    </form>
  );
}

function PointsForm({ vendorId, mode, balance, onDone }: { vendorId: string; mode: "RECHARGE" | "ADJUSTMENT"; balance: number; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() => send("POST", `/vendors/${vendorId}/points`, { kind: mode, change: formInt(f, "change"), note: formText(f, "note") }));
    if (ok) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField
        label={mode === "RECHARGE" ? "Credits to add" : "Credits (+ to add, − to remove)"}
        name="change"
        type="number"
        inputMode="numeric"
        step={1}
        min={mode === "RECHARGE" ? 1 : undefined}
        hint={`Current balance: ${balance}`}
        errors={fieldErrors}
        required
      />
      <TextAreaField label="Reason" name="note" placeholder={mode === "RECHARGE" ? "e.g. Paid ₹500 by UPI" : "e.g. Wrong lead charged on 12 Dec"} errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={mode === "RECHARGE" ? "Recharge" : "Save adjustment"} />
    </form>
  );
}
