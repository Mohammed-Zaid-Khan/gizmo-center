"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  formatRupees,
  JOB_ACTION_LABELS,
  PAYMENT_METHOD_LABELS,
  type AppSettings,
  type JobAction,
  type PaymentMethod,
  LEAD_SOURCE_LABELS,
  TIME_SLOT_LABELS,
  type AreaRow,
  type OnlinePaymentRow,
  type LeadDetail,
  type LeadEventRow,
  type LeadSuggestions,
  type ServiceRow,
  type TimeSlot,
  COMPLAINT_REASON_LABELS,
  type ComplaintReason,
} from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Countdown } from "@/components/leads/Countdown";
import { fmtDay, LeadStatusBadge, slotLabel } from "@/components/leads/bits";
import { EditLeadForm } from "@/components/leads/LeadForms";
import { Breadcrumbs, btnSecondary, Card } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";
import { AssignPanel } from "./AssignPanel";
import { JobPanel } from "./JobPanel";
import { FlagForm, FlagItem } from "@/components/flags/FlagBits";
import { ComplaintForm, ComplaintItem } from "@/components/complaints/ComplaintBits";

export function LeadDetailView({
  lead,
  suggestions,
  serverNow,
  services,
  areas,
  settings,
  canReview,
}: {
  lead: LeadDetail;
  suggestions: LeadSuggestions;
  serverNow: string;
  services: ServiceRow[];
  areas: AreaRow[];
  settings: AppSettings;
  canReview: boolean;
}) {
  const [modal, setModal] = useState<"edit" | "cancel" | "flag" | "complaint" | null>(null);
  const close = () => setModal(null);
  const waiting = lead.status === "NEW";

  const hasOpenFlag = lead.customerFlags.some((f) => f.status === "OPEN" && f.leadId === lead.id);
  const upheld = lead.customerFlags.filter((f) => f.status === "UPHELD").length;

  const cancelReason = lead.events.find((e) => e.type === "CANCELLED")?.payload.reason as string | undefined;
  // a vendor's own visit, bill and payment updates aren't Center's business
  const shownEvents = lead.assignedVendor ? lead.events.filter((e) => !["JOB_UPDATED", "BILL_SAVED", "PAID"].includes(e.type)) : lead.events;

  return (
    <>
      <Breadcrumbs items={[{ label: "Dashboard", href: "/" }, { label: "Leads", href: "/leads" }, { label: `${lead.customerName} · ${lead.serviceName}` }]} />
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="heading-grad text-[34px] leading-[1.1] md:text-[42px]">{lead.serviceName}</h1>
            <LeadStatusBadge status={lead.status} />
            {lead.amcPlanName && (
              <span className="rounded-full bg-tint px-3 py-1 text-[13px] font-medium text-brand-text" title="No visit charge for the customer, no credits for the vendor; GizmoCare pays the vendor the plan's visit fee">
                AMC visit · {lead.amcPlanName}
              </span>
            )}
          </div>
          <p className="mt-2 text-[15px] text-muted">
            {lead.customerName} · {lead.areaName} · {fmtDay(lead.requestedDate)}, {slotLabel(lead.timeSlot)} · via {LEAD_SOURCE_LABELS[lead.source].toLowerCase()} · created{" "}
            {fmtDate(lead.createdAt, true)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {waiting && (
            <>
              <button type="button" className={btnSecondary} onClick={() => setModal("edit")}>
                Edit details
              </button>
              <button type="button" className={btnSecondary} onClick={() => setModal("cancel")}>
                Cancel lead
              </button>
            </>
          )}
          {lead.assignedVendor && !hasOpenFlag && (
            <button type="button" className={btnSecondary} onClick={() => setModal("flag")}>
              <Icon path={ICONS.flag} size={16} /> Flag customer
            </button>
          )}
          {lead.status === "TRANSFERRED" && lead.assignedVendor && !lead.complaint && (
            <button type="button" className={btnSecondary} onClick={() => setModal("complaint")}>
              <Icon path={ICONS.complaint} size={16} /> Log complaint
            </button>
          )}
        </div>
      </div>

      {upheld > 0 && (
        <p role="alert" className="mb-5 flex items-start gap-2 rounded-2xl border border-bad/30 bg-bad-bg px-4 py-3 text-[15px] text-bad">
          <Icon path={ICONS.alert} size={18} />
          <span>
            Vendors reported this customer {upheld} time{upheld === 1 ? "" : "s"}, and the team agreed. Read the flags below before assigning, and warn the vendor.
          </span>
        </p>
      )}

      {waiting ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-5">
            <AssignPanel leadId={lead.id} areaName={lead.areaName} suggestions={suggestions} />
            <div className="grid items-stretch gap-5 md:grid-cols-2">
          <Card title="Booking details">
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4 text-[15px]">
              <Item label="Service">{lead.serviceName}</Item>
              <Item label="Booked for">
                {fmtDay(lead.requestedDate)}, {slotLabel(lead.timeSlot)}
              </Item>
              <Item label="Area">
                {lead.areaName} · {lead.areaPincode}
              </Item>
              <Item label="Came in via">{LEAD_SOURCE_LABELS[lead.source]}</Item>
              <div className="col-span-full">
                <dt className="text-[13px] text-faint">Problem</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.problemText}</dd>
              </div>
            </dl>
          </Card>
          <Card title="Customer">
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4 text-[15px]">
              <Item label="Name">{lead.customerName}</Item>
              <Item label="Mobile">
                <a href={`tel:${lead.customerPhone}`} className="inline-flex items-center gap-1.5 text-ink no-underline hover:text-brand-text">
                  <Icon path={ICONS.phone} size={15} />
                  {lead.customerPhone}
                </a>
              </Item>
              {lead.customerEmail && <Item label="Email">{lead.customerEmail}</Item>}
              <Item label="Bookings with us">{lead.customerLeadCount === 1 ? "First booking" : `${lead.customerLeadCount} bookings`}</Item>
              <div className="col-span-full">
                <dt className="text-[13px] text-faint">Address</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.addressLine}</dd>
              </div>
            </dl>
            <p className="mt-4 text-[13px] text-faint">Vendors see the mobile number and address only after the lead is transferred to them.</p>
          </Card>
            </div>
          {lead.complaint && (
            <Card title="Customer's complaint about the vendor">
              <ul className="flex flex-col gap-3">
                <ComplaintItem complaint={lead.complaint} canReview={canReview} show="noLead" />
              </ul>
            </Card>
          )}

          {lead.customerFlags.length > 0 && (
            <Card title="Flags on this customer">
              <ul className="flex flex-col gap-3">
                {lead.customerFlags.map((f) => (
                  <FlagItem key={f.id} flag={f} canReview={canReview} showLead={f.leadId !== lead.id} />
                ))}
              </ul>
            </Card>
          )}

          <Card title="History">
            <NoteForm leadId={lead.id} />
            <ol className="mt-5 flex flex-col">
              {shownEvents.map((e, i) => (
                <EventItem key={e.id} event={e} last={i === shownEvents.length - 1} />
              ))}
            </ol>
          </Card>
          </div>
          {/* timer first on phones */}
          <div className="order-first flex flex-col gap-5 xl:order-0">
            <section className="rounded-3xl border border-line bg-white p-6">
              <Countdown deadline={lead.assignDeadlineAt} serverNow={serverNow} size="lg" />
              <p className="mt-4 text-[13px] text-faint">
                Timer {Date.parse(lead.assignDeadlineAt) < Date.parse(serverNow) ? "ended" : "ends"} at {fmtDate(lead.assignDeadlineAt, true)}
              </p>
            </section>
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-5">
          {/* who has it, what was booked, who the customer is: one row of equal cards */}
          <div className="grid items-stretch gap-5 lg:grid-cols-3">
            <AssignedCard lead={lead} cancelReason={cancelReason} />
          <Card title="Booking details">
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4 text-[15px]">
              <Item label="Service">{lead.serviceName}</Item>
              <Item label="Booked for">
                {fmtDay(lead.requestedDate)}, {slotLabel(lead.timeSlot)}
              </Item>
              <Item label="Area">
                {lead.areaName} · {lead.areaPincode}
              </Item>
              <Item label="Came in via">{LEAD_SOURCE_LABELS[lead.source]}</Item>
              <div className="col-span-full">
                <dt className="text-[13px] text-faint">Problem</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.problemText}</dd>
              </div>
            </dl>
          </Card>
          <Card title="Customer">
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-6 gap-y-4 text-[15px]">
              <Item label="Name">{lead.customerName}</Item>
              <Item label="Mobile">
                <a href={`tel:${lead.customerPhone}`} className="inline-flex items-center gap-1.5 text-ink no-underline hover:text-brand-text">
                  <Icon path={ICONS.phone} size={15} />
                  {lead.customerPhone}
                </a>
              </Item>
              {lead.customerEmail && <Item label="Email">{lead.customerEmail}</Item>}
              <Item label="Bookings with us">{lead.customerLeadCount === 1 ? "First booking" : `${lead.customerLeadCount} bookings`}</Item>
              <div className="col-span-full">
                <dt className="text-[13px] text-faint">Address</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.addressLine}</dd>
              </div>
            </dl>
            <p className="mt-4 text-[13px] text-faint">Vendors see the mobile number and address only after the lead is transferred to them.</p>
          </Card>
          </div>
          {/* Center tracks the job, bill and payment only for our own technicians; a vendor's job is theirs */}
          {lead.jobStatus && !lead.assignedVendor && (
            <JobPanel
              lead={lead}
              commissionPercent={settings.commissionPercent}
              leadTimerMinutes={settings.leadTimerMinutes}
            />
          )}
          {!lead.assignedVendor && lead.onlinePayments.length > 0 && <OnlinePaymentsCard payments={lead.onlinePayments} />}
          {lead.complaint && (
            <Card title="Customer's complaint about the vendor">
              <ul className="flex flex-col gap-3">
                <ComplaintItem complaint={lead.complaint} canReview={canReview} show="noLead" />
              </ul>
            </Card>
          )}

          {lead.customerFlags.length > 0 && (
            <Card title="Flags on this customer">
              <ul className="flex flex-col gap-3">
                {lead.customerFlags.map((f) => (
                  <FlagItem key={f.id} flag={f} canReview={canReview} showLead={f.leadId !== lead.id} />
                ))}
              </ul>
            </Card>
          )}

          <Card title="History">
            <NoteForm leadId={lead.id} />
            <ol className="mt-5 flex flex-col">
              {shownEvents.map((e, i) => (
                <EventItem key={e.id} event={e} last={i === shownEvents.length - 1} />
              ))}
            </ol>
          </Card>
        </div>
      )}

      <Dialog drawer open={modal === "edit"} onClose={close} title="Edit lead">
        {modal === "edit" && <EditLeadForm lead={lead} services={services} areas={areas} onDone={close} />}
      </Dialog>
      <Dialog
        drawer
        open={modal === "complaint"}
        onClose={close}
        title="Log a complaint"
        description={`Use this when the customer calls to complain about ${lead.assignedVendor?.businessName ?? "the vendor"}. A manager reviews it.`}
      >
        {modal === "complaint" && <ComplaintForm leadId={lead.id} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal === "flag"} onClose={close} title="Flag customer" description={`Use this when ${lead.assignedVendor?.businessName ?? "the vendor"} reports a problem with this customer. A manager reviews it before it warns anyone.`}>
        {modal === "flag" && <FlagForm leadId={lead.id} onDone={close} />}
      </Dialog>
      <Dialog open={modal === "cancel"} onClose={close} title="Cancel lead" description="The lead moves to Closed. This can't be undone.">
        {modal === "cancel" && <CancelForm leadId={lead.id} onDone={close} />}
      </Dialog>
    </>
  );
}

function AssignedCard({ lead, cancelReason }: { lead: LeadDetail; cancelReason?: string }) {
  if (lead.assignedVendor) {
    return (
      <section className="rounded-3xl border border-ok/30 bg-ok-bg p-6">
        <p className="flex items-center gap-1.5 text-[14px] font-medium text-ok">
          <Icon path={ICONS.check} size={16} /> Transferred
        </p>
        <Link href={`/vendors/${lead.assignedVendor.id}`} className="mt-1 block text-[24px] font-light leading-tight tracking-[-0.5px] text-ink no-underline hover:text-brand-text">
          {lead.assignedVendor.businessName}
        </Link>
        <a href={`tel:${lead.assignedVendor.phone}`} className="mt-2 inline-flex items-center gap-1.5 text-[15px] text-ink no-underline hover:text-brand-text">
          <Icon path={ICONS.phone} size={15} />
          {lead.assignedVendor.phone}
        </a>
        <dl className="mt-4 grid gap-1.5 rounded-[14px] bg-white p-4 text-[14px]">
          {lead.vendorTechnician && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Technician</dt>
              <dd>
                {lead.vendorTechnician.name} ·{" "}
                <a href={`tel:${lead.vendorTechnician.phone}`} className="text-ink">
                  {lead.vendorTechnician.phone}
                </a>
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Credits taken</dt>
            <dd className="font-medium tabular-nums">{lead.pointsCharged ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">By</dt>
            <dd>{lead.assignedByName ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">When</dt>
            <dd>{fmtDate(lead.assignedAt, true)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-[13px] leading-relaxed text-body">
          The vendor sees this job and the customer&rsquo;s details in the GizmoCare Partner app. Call them if they haven&rsquo;t started it.
        </p>
      </section>
    );
  }
  if (lead.assignedTechnician) {
    return (
      <section className="rounded-3xl border border-ok/30 bg-ok-bg p-6">
        <p className="flex items-center gap-1.5 text-[14px] font-medium text-ok">
          <Icon path={ICONS.check} size={16} /> In-house
        </p>
        <p className="mt-1 text-[24px] font-light leading-tight tracking-[-0.5px]">{lead.assignedTechnician.name}</p>
        <a href={`tel:${lead.assignedTechnician.phone}`} className="mt-2 inline-flex items-center gap-1.5 text-[15px] text-ink no-underline hover:text-brand-text">
          <Icon path={ICONS.phone} size={15} />
          {lead.assignedTechnician.phone}
        </a>
        <p className="mt-3 text-[14px] text-body">
          Assigned by {lead.assignedByName ?? "—"} on {fmtDate(lead.assignedAt, true)}. No vendor credits used.
        </p>
      </section>
    );
  }
  return (
    <section className="rounded-3xl border border-line bg-white p-6">
      <p className="text-[14px] text-muted">Status</p>
      <p className="mt-2">
        <LeadStatusBadge status={lead.status} />
      </p>
      {cancelReason && <p className="mt-3 text-[15px] text-body">Reason: {cancelReason}</p>}
      {lead.status === "EXPIRED" && <p className="mt-3 text-[15px] text-body">The booked slot ended before anyone was assigned.</p>}
    </section>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[13px] text-faint">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

const FIELD_LABELS: Record<string, string> = {
  serviceId: "service",
  areaId: "area",
  problemText: "problem",
  addressLine: "address",
  requestedDate: "day",
  timeSlot: "time slot",
};

function eventText(e: LeadEventRow): { title: string; detail?: string } {
  const p = e.payload;
  switch (e.type) {
    case "CREATED":
      return {
        title: `Lead created${p.source === "PHONE" ? " from a phone call" : p.source === "WEB" ? " from the website" : ""}`,
        detail: [p.timerMinutes ? `${p.timerMinutes}-minute assign timer started.` : "", p.nameGiven ? `Caller gave the name "${p.nameGiven}".` : ""].filter(Boolean).join(" ") || undefined,
      };
    case "UPDATED": {
      const changes = (p.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const parts = Object.entries(changes).map(([k, v]) =>
        k === "timeSlot" ? `time slot ${TIME_SLOT_LABELS[v.from as TimeSlot]} → ${TIME_SLOT_LABELS[v.to as TimeSlot]}` : k === "requestedDate" ? `day ${fmtDay(String(v.from))} → ${fmtDay(String(v.to))}` : FIELD_LABELS[k] ?? k,
      );
      return { title: "Details edited", detail: parts.length ? `Changed ${parts.join(", ")}.` : undefined };
    }
    case "NOTE":
      return { title: "Note", detail: String(p.note ?? "") };
    case "CANCELLED":
      return { title: "Cancelled", detail: String(p.reason ?? "") };
    case "TIMER_ENDED":
      return { title: "Assign timer ran out", detail: "The lead is still waiting and can be assigned." };
    case "EXPIRED":
      return { title: "Expired", detail: String(p.reason ?? "") };
    case "TRANSFERRED":
      return {
        title: `Transferred to ${p.vendorName}`,
        detail: [
          `${p.points} credits taken (vendor balance now ${p.balanceAfter}).`,
          p.outsideArea ? "Outside their usual area." : "",
          p.note ? `Note: ${p.note}` : "",
        ]
          .filter(Boolean)
          .join(" "),
      };
    case "IN_HOUSE":
      return { title: `Given to ${p.technicianName} (in-house)`, detail: p.note ? `Note: ${p.note}` : undefined };
    case "REASSIGNED":
      return {
        title: `Taken back from ${p.from || "the assignee"}`,
        detail: [
          `Reason: ${p.reason}.`,
          p.pointsKept ? `${p.pointsKept} credits were not returned.` : "",
          p.newDate ? `New booking: ${fmtDay(String(p.newDate))}, ${TIME_SLOT_LABELS[p.newSlot as TimeSlot]}.` : "",
          p.timerMinutes ? `Fresh ${p.timerMinutes}-minute assign timer.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      };
    case "JOB_UPDATED":
      return { title: JOB_ACTION_LABELS[p.action as JobAction] ?? "Job updated", detail: p.note ? String(p.note) : undefined };
    case "BILL_SAVED":
      return { title: p.edited ? "Bill edited" : "Bill made", detail: `Total ${formatRupees(Number(p.totalPaise))}.` };
    case "PAID":
      return {
        title: `${PAYMENT_METHOD_LABELS[p.method as PaymentMethod]}: ${formatRupees(Number(p.totalPaise))}`,
        detail: [p.commissionPaise !== null && p.commissionPaise !== undefined ? `GizmoCare commission ${formatRupees(Number(p.commissionPaise))}.` : "", p.reference ? `Ref ${p.reference}.` : "", "Job completed."]
          .filter(Boolean)
          .join(" "),
      };
    case "TECH_ASSIGNED":
      return { title: p.technicianName ? `Given to technician ${String(p.technicianName)}` : "Taken off the technician" };
    case "FLAGGED":
      return { title: "Customer flagged", detail: String(p.reason ?? "") };
    case "FLAG_REVIEWED":
      return { title: p.decision === "UPHELD" ? "Flag upheld" : "Flag dismissed", detail: p.note ? String(p.note) : undefined };
    case "COMPLAINED":
      return { title: `Complaint: ${COMPLAINT_REASON_LABELS[p.reason as ComplaintReason] ?? "about the vendor"}`, detail: String(p.note ?? "") };
    case "COMPLAINT_REVIEWED":
      return { title: p.decision === "UPHELD" ? "Complaint upheld" : "Complaint dismissed", detail: p.note ? String(p.note) : undefined };
    case "CUSTOMER_CALLED":
      return { title: "Vendor called the customer", detail: "The job is in progress." };
    case "JOB_COMPLETED":
      return {
        title: "Vendor marked the job completed",
        detail: [typeof p.amountPaise === "number" ? `Charged ${formatRupees(p.amountPaise)}.` : "", p.note ? String(p.note) : ""].filter(Boolean).join(" ") || undefined,
      };
    default:
      // a history type this screen doesn't know yet (e.g. added by a newer API)
      return { title: String(e.type as string).toLowerCase().replace("_", " ") };
  }
}

function EventItem({ event, last }: { event: LeadEventRow; last: boolean }) {
  const { title, detail } = eventText(event);
  const tone =
    event.type === "CANCELLED" || event.type === "EXPIRED" || event.type === "TIMER_ENDED"
      ? "bg-bad"
      : event.type === "TRANSFERRED" || event.type === "IN_HOUSE" || event.type === "PAID" || event.type === "JOB_COMPLETED"
        ? "bg-ok"
        : event.type === "NOTE"
          ? "bg-faint"
          : "bg-brand";
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute left-1.25 top-4 h-full w-px bg-line" />}
      <span aria-hidden="true" className={`relative mt-1.5 h-2.75 w-2.75 shrink-0 rounded-full ${tone}`} />
      <div className="min-w-0">
        <p className="text-[15px] font-medium">{title}</p>
        {detail && <p className="mt-0.5 whitespace-pre-line text-[14px] leading-relaxed text-body">{detail}</p>}
        <p className="mt-0.5 text-[13px] text-faint">
          {fmtDate(event.createdAt, true)} · {event.actorName ?? (event.actorType === "SYSTEM" ? "System" : "—")}
        </p>
      </div>
    </li>
  );
}

function NoteForm({ leadId }: { leadId: string }) {
  const { run, busy, error, fieldErrors } = useAction();
  const ref = useRef<HTMLFormElement>(null);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = formText(new FormData(e.currentTarget), "note");
    if (await run(() => send("POST", `/leads/${leadId}/notes`, { note }))) ref.current?.reset();
  }
  return (
    <form ref={ref} onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
      <label htmlFor="note" className="sr-only">
        Add a note
      </label>
      <div className="flex gap-2">
        <input id="note" name="note" placeholder="Add a note for the team (e.g. customer asked for a call first)" className="field" />
        <button type="submit" disabled={busy} className="shrink-0 cursor-pointer rounded-[14px] bg-ink px-4 font-medium text-white disabled:opacity-60">
          {busy ? "Adding…" : "Add note"}
        </button>
      </div>
      {fieldErrors.note && <p className="text-[13px] text-bad">{fieldErrors.note[0]}</p>}
      <FormError message={fieldErrors.note ? null : error} />
    </form>
  );
}

function CancelForm({ leadId, onDone }: { leadId: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = formText(new FormData(e.currentTarget), "reason");
    if (await run(() => send("POST", `/leads/${leadId}/cancel`, { reason }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField label="Reason" name="reason" placeholder="e.g. Customer fixed it themselves" errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Cancel lead" />
    </form>
  );
}

const ONLINE_LABEL: Record<OnlinePaymentRow["status"], string> = {
  PAID: "Paid online",
  NEEDS_REVIEW: "Money received, not applied",
  FAILED: "Payment failed",
  CREATED: "Started",
  STALE: "Started (old bill)",
};

/** Online payments the customer made on the website. NEEDS_REVIEW = real money the team must refund or apply. */
function OnlinePaymentsCard({ payments }: { payments: OnlinePaymentRow[] }) {
  const review = payments.some((p) => p.status === "NEEDS_REVIEW");
  return (
    <Card title="Online payments" className={review ? "border-bad" : ""}>
      {review && (
        <p className="mb-3 rounded-[14px] bg-bad-bg px-4 py-3 text-[14px] text-bad">
          The customer paid online but it couldn&apos;t be applied to the bill. Check the payment in the Razorpay dashboard, then refund it or record the payment, and call the customer.
        </p>
      )}
      <ul className="flex flex-col gap-2 text-[15px]">
        {payments.map((p, i) => (
          <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span>
              <span className={`font-medium ${p.status === "NEEDS_REVIEW" ? "text-bad" : "text-ink"}`}>{ONLINE_LABEL[p.status]}</span>{" "}
              <span className="text-muted">{formatRupees(p.amountPaise)}</span>
              {p.provider === "test" && <span className="ml-2 rounded-full bg-warn-bg px-2 py-0.5 text-[12px] text-warn">test mode</span>}
            </span>
            <span className="text-[14px] text-muted">
              {p.providerPaymentId ? `${p.providerPaymentId} · ` : ""}
              {fmtDate(p.createdAt, true)}
            </span>
            {p.reviewReason && <span className="w-full text-[14px] text-bad">{p.reviewReason}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
