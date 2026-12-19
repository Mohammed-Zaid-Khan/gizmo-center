"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  indiaNow,
  MAX_BOOKING_DAYS_AHEAD,
  TIME_SLOT_HOURS,
  TIME_SLOT_LABELS,
  TIME_SLOTS,
  type AreaRow,
  type CustomerLookup,
  type LeadDetail,
  type ServiceRow,
  type TimeSlot,
} from "@gizmocare/shared";
import { FormActions, FormError, formText, SelectField, TextAreaField, TextField } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Date + slot pickers. Slots that have already ended today are disabled. */
function WhenFields({ defaultDate, defaultSlot, errors }: { defaultDate?: string; defaultSlot?: TimeSlot; errors: Record<string, string[] | undefined> }) {
  const today = indiaNow();
  const [date, setDate] = useState(defaultDate ?? today.date);
  const isToday = date === today.date;
  const firstOpen = TIME_SLOTS.find((s) => !isToday || TIME_SLOT_HOURS[s].end > today.hour);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        label="Day"
        name="requestedDate"
        type="date"
        min={today.date}
        max={addDays(today.date, MAX_BOOKING_DAYS_AHEAD)}
        value={date}
        onChange={(e) => setDate(e.target.value)}
        errors={errors}
        required
      />
      <SelectField label="Time slot" name="timeSlot" key={date} defaultValue={defaultSlot ?? firstOpen} errors={errors}>
        {TIME_SLOTS.map((s) => {
          const over = isToday && TIME_SLOT_HOURS[s].end <= today.hour;
          return (
            <option key={s} value={s} disabled={over}>
              {TIME_SLOT_LABELS[s]}
              {over ? " (over)" : ""}
            </option>
          );
        })}
      </SelectField>
    </div>
  );
}

export function NewLeadForm({ services, areas, onDone }: { services: ServiceRow[]; areas: AreaRow[]; onDone: () => void }) {
  const router = useRouter();
  const { run, busy, error, fieldErrors } = useAction();
  const [returning, setReturning] = useState<CustomerLookup>(null);
  const [name, setName] = useState("");
  const filledName = useRef(""); // the name we filled in ourselves, so a corrected number can replace it
  const latestPhone = useRef("");

  async function lookUp(phone: string) {
    latestPhone.current = phone;
    let customer: CustomerLookup = null;
    if (phone.replace(/\D/g, "").length >= 10) {
      const res = await fetch(`/api/customers/lookup?phone=${encodeURIComponent(phone)}`).catch(() => null);
      if (res?.ok) customer = ((await res.json()) as { customer: CustomerLookup }).customer;
    }
    if (latestPhone.current !== phone) return; // the number changed while we were looking
    setReturning(customer);
    const previous = filledName.current;
    const next = customer?.name ?? "";
    filledName.current = next;
    // never overwrite a name the staff member typed
    setName((typed) => (!typed || typed === previous ? next : typed));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await run(() =>
      send<{ lead: LeadDetail }>("POST", "/leads", {
        customer: { name: formText(f, "customer.name"), phone: formText(f, "customer.phone"), email: formText(f, "customer.email") },
        serviceId: formText(f, "serviceId"),
        areaId: formText(f, "areaId"),
        problemText: formText(f, "problemText"),
        addressLine: formText(f, "addressLine"),
        requestedDate: formText(f, "requestedDate"),
        timeSlot: formText(f, "timeSlot"),
        source: "PHONE",
      }),
    );
    if (res) {
      onDone();
      router.push(`/leads/${res.lead.id}`);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Customer mobile"
          name="customer.phone"
          type="tel"
          inputMode="tel"
          placeholder="98860 11111"
          autoFocus
          onBlur={(e) => void lookUp(e.target.value)}
          errors={fieldErrors}
          required
        />
        <TextField label="Customer name" name="customer.name" value={name} onChange={(e) => setName(e.target.value)} errors={fieldErrors} required />
      </div>
      {returning && (
        <p className="-mt-1 rounded-[12px] bg-tint px-3.5 py-2.5 text-[14px] text-brand-text">
          Returning customer: <strong className="font-medium">{returning.name}</strong> · {returning.leadCount} earlier booking{returning.leadCount === 1 ? "" : "s"}
        </p>
      )}
      <TextField label="Email (optional)" name="customer.email" type="email" errors={fieldErrors} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Service" name="serviceId" defaultValue="" errors={fieldErrors}>
          <option value="" disabled>
            Pick a service
          </option>
          {services.filter((s) => s.isActive).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Area" name="areaId" defaultValue="" errors={fieldErrors}>
          <option value="" disabled>
            Pick an area
          </option>
          {areas.filter((a) => a.isActive).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.pincode}
            </option>
          ))}
        </SelectField>
      </div>
      <TextAreaField label="What's the problem?" name="problemText" placeholder="e.g. Split AC not cooling, water dripping indoors" errors={fieldErrors} />
      <TextAreaField label="Full address" name="addressLine" placeholder="House/flat, building, street, landmark" errors={fieldErrors} />
      <WhenFields errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Add lead" />
    </form>
  );
}

export function EditLeadForm({ lead, services, areas, onDone }: { lead: LeadDetail; services: ServiceRow[]; areas: AreaRow[]; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const next = {
      serviceId: formText(f, "serviceId"),
      areaId: formText(f, "areaId"),
      problemText: formText(f, "problemText"),
      addressLine: formText(f, "addressLine"),
      requestedDate: formText(f, "requestedDate"),
      timeSlot: formText(f, "timeSlot"),
    };
    // send only what changed, so an untouched old slot isn't re-checked
    const current: Record<string, string> = {
      serviceId: lead.serviceId,
      areaId: lead.areaId,
      problemText: lead.problemText,
      addressLine: lead.addressLine,
      requestedDate: lead.requestedDate,
      timeSlot: lead.timeSlot,
    };
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== current[k]));
    if (!Object.keys(changed).length) return onDone();
    if (await run(() => send("PATCH", `/leads/${lead.id}`, changed))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Service" name="serviceId" defaultValue={lead.serviceId} errors={fieldErrors}>
          {services.filter((s) => s.isActive || s.id === lead.serviceId).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Area" name="areaId" defaultValue={lead.areaId} errors={fieldErrors}>
          {areas.filter((a) => a.isActive || a.id === lead.areaId).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.pincode}
            </option>
          ))}
        </SelectField>
      </div>
      <TextAreaField label="Problem" name="problemText" defaultValue={lead.problemText} errors={fieldErrors} />
      <TextAreaField label="Full address" name="addressLine" defaultValue={lead.addressLine} errors={fieldErrors} />
      <WhenFields defaultDate={lead.requestedDate} defaultSlot={lead.timeSlot} errors={fieldErrors} />
      <p className="text-[13px] text-faint">Editing doesn’t restart the assign timer.</p>
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} />
    </form>
  );
}
