"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  LEAD_SOURCE_LABELS,
  TIME_SLOT_LABELS,
  type AreaRow,
  type LeadDetail,
  type LeadEventRow,
  type ServiceRow,
  type TimeSlot,
} from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { Countdown } from "@/components/leads/Countdown";
import { fmtDay, LeadStatusBadge, slotLabel } from "@/components/leads/bits";
import { EditLeadForm } from "@/components/leads/LeadForms";
import { btnSecondary, Card } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

export function LeadDetailView({ lead, serverNow, services, areas }: { lead: LeadDetail; serverNow: string; services: ServiceRow[]; areas: AreaRow[] }) {
  const router = useRouter();
  const [modal, setModal] = useState<"edit" | "cancel" | null>(null);
  const close = () => setModal(null);
  const waiting = lead.status === "NEW";

  // keep a waiting lead fresh (someone else may assign or edit it)
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(t);
  }, [waiting, router]);

  const cancelReason = lead.events.find((e) => e.type === "CANCELLED")?.payload.reason as string | undefined;

  return (
    <>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="heading-grad text-[34px] leading-[1.1] md:text-[42px]">{lead.serviceName}</h1>
            <LeadStatusBadge status={lead.status} />
          </div>
          <p className="mt-2 text-[15px] text-muted">
            {lead.customerName} · {lead.areaName} · {fmtDay(lead.requestedDate)}, {slotLabel(lead.timeSlot)} · via {LEAD_SOURCE_LABELS[lead.source].toLowerCase()} · created{" "}
            {fmtDate(lead.createdAt, true)}
          </p>
        </div>
        {waiting && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={() => setModal("edit")}>
              Edit details
            </button>
            <button type="button" className={btnSecondary} onClick={() => setModal("cancel")}>
              Cancel lead
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="The job">
            <dl className="grid gap-x-6 gap-y-4 text-[15px] sm:grid-cols-2">
              <Item label="Service">{lead.serviceName}</Item>
              <Item label="Booked for">
                {fmtDay(lead.requestedDate)}, {slotLabel(lead.timeSlot)}
              </Item>
              <Item label="Area">
                {lead.areaName} · {lead.areaPincode}
              </Item>
              <Item label="Came in via">{LEAD_SOURCE_LABELS[lead.source]}</Item>
              <div className="sm:col-span-2">
                <dt className="text-[13px] text-faint">Problem</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.problemText}</dd>
              </div>
            </dl>
          </Card>

          <Card title="Customer">
            <dl className="grid gap-x-6 gap-y-4 text-[15px] sm:grid-cols-2">
              <Item label="Name">{lead.customerName}</Item>
              <Item label="Mobile">
                <a href={`tel:${lead.customerPhone}`} className="inline-flex items-center gap-1.5 text-ink no-underline hover:text-brand-text">
                  <Icon path={ICONS.phone} size={15} />
                  {lead.customerPhone}
                </a>
              </Item>
              {lead.customerEmail && <Item label="Email">{lead.customerEmail}</Item>}
              <Item label="Bookings with us">{lead.customerLeadCount === 1 ? "First booking" : `${lead.customerLeadCount} bookings`}</Item>
              <div className="sm:col-span-2">
                <dt className="text-[13px] text-faint">Address</dt>
                <dd className="mt-1 whitespace-pre-line leading-relaxed">{lead.addressLine}</dd>
              </div>
            </dl>
            <p className="mt-4 text-[13px] text-faint">Vendors see the mobile number and address only after the lead is transferred to them.</p>
          </Card>

          <Card title="History">
            <NoteForm leadId={lead.id} />
            <ol className="mt-5 flex flex-col">
              {lead.events.map((e, i) => (
                <EventItem key={e.id} event={e} last={i === lead.events.length - 1} />
              ))}
            </ol>
          </Card>
        </div>

        {/* timer and status first on phones */}
        <div className="order-first flex flex-col gap-5 lg:order-none">
          {waiting ? (
            <section className="rounded-[24px] border border-line bg-white p-6">
              <Countdown deadline={lead.assignDeadlineAt} serverNow={serverNow} size="lg" />
              <p className="mt-4 text-[13px] text-faint">
                Timer {Date.parse(lead.assignDeadlineAt) < Date.parse(serverNow) ? "ended" : "ends"} at {fmtDate(lead.assignDeadlineAt, true)}
              </p>
            </section>
          ) : (
            <section className="rounded-[24px] border border-line bg-white p-6">
              <p className="text-[14px] text-muted">Status</p>
              <p className="mt-1 text-[24px] font-light">
                <LeadStatusBadge status={lead.status} />
              </p>
              {lead.assignedTo && (
                <p className="mt-3 text-[15px]">
                  Assigned to <strong className="font-medium">{lead.assignedTo}</strong> on {fmtDate(lead.assignedAt, true)}
                </p>
              )}
              {cancelReason && <p className="mt-3 text-[15px] text-body">Reason: {cancelReason}</p>}
              {lead.status === "EXPIRED" && <p className="mt-3 text-[15px] text-body">The booked slot ended before anyone was assigned.</p>}
            </section>
          )}

          {waiting && (
            <section className="panel-orange rounded-[24px] p-6 text-white">
              <p className="text-[22px] font-light leading-snug tracking-[-0.4px]">Assign this lead</p>
              <p className="mt-2 text-[14px] leading-relaxed text-white/90">
                Suggested vendors, transfer (takes their points) and accept in-house arrive in the next step.
              </p>
              <span className="mt-4 inline-flex rounded-full bg-white/90 px-3 py-1.5 text-[13px] font-medium text-brand-text">Coming in step 4</span>
            </section>
          )}
        </div>
      </div>

      <Dialog open={modal === "edit"} onClose={close} title="Edit lead" wide>
        {modal === "edit" && <EditLeadForm lead={lead} services={services} areas={areas} onDone={close} />}
      </Dialog>
      <Dialog open={modal === "cancel"} onClose={close} title="Cancel lead" description="The lead moves to Closed. This can't be undone.">
        {modal === "cancel" && <CancelForm leadId={lead.id} onDone={close} />}
      </Dialog>
    </>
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
        title: `Lead created${p.source === "PHONE" ? " from a phone call" : ""}`,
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
    default:
      return { title: e.type.toLowerCase().replace("_", " ") };
  }
}

function EventItem({ event, last }: { event: LeadEventRow; last: boolean }) {
  const { title, detail } = eventText(event);
  const tone = event.type === "CANCELLED" || event.type === "EXPIRED" || event.type === "TIMER_ENDED" ? "bg-bad" : event.type === "NOTE" ? "bg-faint" : "bg-brand";
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute left-[5px] top-4 h-full w-px bg-line" />}
      <span aria-hidden="true" className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full ${tone}`} />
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
