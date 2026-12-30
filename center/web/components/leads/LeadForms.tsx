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
import { DateField } from "@/components/ui/DateField";
import { FormActions, FormError, formText, SelectField, TextAreaField, TextField } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";
import { AddressField } from "./AddressField";

function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Calendar + slot chips. Days that have passed can't be chosen, and neither can slots that have already ended today. */
export function WhenFields({ defaultDate, defaultSlot, errors }: { defaultDate?: string; defaultSlot?: TimeSlot; errors: Record<string, string[] | undefined> }) {
  const now = indiaNow();
  const slotOver = (d: string, s: TimeSlot) => d === now.date && TIME_SLOT_HOURS[s].end <= now.hour;
  const firstOpen = (d: string) => TIME_SLOTS.find((s) => !slotOver(d, s));
  // after the last slot of the day, start on tomorrow
  const startDate = defaultDate && defaultDate >= now.date ? defaultDate : firstOpen(now.date) ? now.date : addDays(now.date, 1);
  const [date, setDate] = useState(startDate);
  const [slot, setSlot] = useState<TimeSlot | "">(defaultSlot && !slotOver(startDate, defaultSlot) ? defaultSlot : (firstOpen(startDate) ?? ""));

  function changeDate(d: string) {
    setDate(d);
    // a slot that is over on the new day can't stay picked
    if (slot && slotOver(d, slot)) setSlot(firstOpen(d) ?? "");
  }

  return (
    <div className="flex flex-col gap-4">
      <DateField label="Day" name="requestedDate" value={date} onChange={changeDate} min={now.date} max={addDays(now.date, MAX_BOOKING_DAYS_AHEAD)} today={now.date} errors={errors} required />
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="mb-1.5 text-sm text-muted">
          Time slot<span aria-hidden="true" className="ml-0.5 text-bad">*</span>
        </legend>
        <input type="hidden" name="timeSlot" value={slot} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Time slot">
          {TIME_SLOTS.map((s) => {
            const over = slotOver(date, s);
            const on = slot === s && !over;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={over}
                onClick={() => setSlot(s)}
                className={`rounded-[14px] border px-3 py-2.5 text-center text-[14px] transition ${
                  on ? "border-brand bg-tint font-medium text-brand-text shadow-[0_0_0_1px_var(--color-brand)]" : over ? "cursor-default border-line bg-card text-faint line-through" : "cursor-pointer border-line bg-white text-ink hover:border-tint-line hover:bg-tint"
                }`}
              >
                <span className="block">{TIME_SLOT_LABELS[s]}</span>
                {over && <span className="block text-[12px] no-underline">Over</span>}
              </button>
            );
          })}
        </div>
        {errors.timeSlot?.[0] && (
          <p id="timeSlot-error" className="text-[13px] text-bad">
            {errors.timeSlot[0]}
          </p>
        )}
      </fieldset>
    </div>
  );
}

const OTHER_AREA = "__other";

export function NewLeadForm({ services, areas, onDone }: { services: ServiceRow[]; areas: AreaRow[]; onDone: () => void }) {
  const router = useRouter();
  const { run, busy, error, fieldErrors } = useAction();
  const [returning, setReturning] = useState<CustomerLookup>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [clientErrors, setClientErrors] = useState<Record<string, string[]>>({});
  const filledName = useRef(""); // the name we filled in ourselves, so a corrected number can replace it
  const latestPhone = useRef("");
  const errors = { ...fieldErrors, ...clientErrors };

  async function lookUp(digits: string) {
    latestPhone.current = digits;
    let customer: CustomerLookup = null;
    if (digits.length === 10) {
      const res = await fetch(`/api/customers/lookup?phone=${encodeURIComponent(digits)}`).catch(() => null);
      if (res?.ok) customer = ((await res.json()) as { customer: CustomerLookup }).customer;
    }
    if (latestPhone.current !== digits) return; // the number changed while we were looking
    setReturning(customer);
    const previous = filledName.current;
    const next = customer?.name ?? "";
    filledName.current = next;
    // never overwrite a name the staff member typed
    setName((typed) => (!typed || typed === previous ? next : typed));
  }

  /** Every field is required. Returns the problems found (empty when all is fine). */
  function check(f: FormData) {
    const bad: Record<string, string[]> = {};
    const today = indiaNow();
    if (formText(f, "customer.name").length < 2) bad["customer.name"] = ["Enter the customer's name"];
    if (!/^\d{10}$/.test(phone)) bad["customer.phone"] = ["Enter a 10-digit mobile number"];
    if (!formText(f, "serviceId")) bad.serviceId = ["Pick a service"];
    if (!area) bad.areaId = ["Pick an area"];
    if (area === OTHER_AREA) {
      if (formText(f, "otherArea.name").length < 2) bad["otherArea.name"] = ["Enter the area name"];
      if (!/^\d{6}$/.test(formText(f, "otherArea.pincode"))) bad["otherArea.pincode"] = ["Enter the 6-digit pincode"];
    }
    if (formText(f, "addressLine").length < 5) bad.addressLine = ["Enter the full address"];
    const date = formText(f, "requestedDate");
    const slot = formText(f, "timeSlot") as TimeSlot;
    if (!date) bad.requestedDate = ["Pick a day"];
    else if (date < today.date) bad.requestedDate = ["This day has already passed"];
    if (!slot) bad.timeSlot = ["Pick a time slot"];
    else if (date === today.date && TIME_SLOT_HOURS[slot]?.end <= today.hour) bad.timeSlot = ["This time slot has already passed"];
    return bad;
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const bad = check(f);
    setClientErrors(bad);
    if (Object.keys(bad).length) return;
    const res = await run(() =>
      send<{ lead: LeadDetail }>("POST", "/leads", {
        customer: { name: formText(f, "customer.name"), phone },
        serviceId: formText(f, "serviceId"),
        ...(area === OTHER_AREA
          ? { otherArea: { name: formText(f, "otherArea.name"), pincode: formText(f, "otherArea.pincode") } }
          : { areaId: area }),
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
      <TextField label="Customer name" name="customer.name" value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" errors={errors} required />
      <TextField
        label="Mobile number"
        name="customer.phone"
        type="tel"
        inputMode="numeric"
        maxLength={10}
        placeholder="10-digit number"
        value={phone}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
          setPhone(digits);
          void lookUp(digits);
        }}
        errors={errors}
        required
      />
      {returning && (
        <p className="-mt-1 rounded-xl bg-tint px-3.5 py-2.5 text-[14px] text-brand-text">
          Returning customer: <strong className="font-medium">{returning.name}</strong> · {returning.leadCount} earlier booking{returning.leadCount === 1 ? "" : "s"}
        </p>
      )}
      {returning && returning.upheldFlags > 0 && (
        <p role="alert" className="-mt-1 rounded-xl bg-bad-bg px-3.5 py-2.5 text-[14px] text-bad">
          Careful: vendors reported this customer {returning.upheldFlags} time{returning.upheldFlags === 1 ? "" : "s"}, and the team agreed. Check the lead page before assigning.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Service" name="serviceId" defaultValue="" errors={errors} required>
          <option value="" disabled>
            Pick a service
          </option>
          {services.filter((s) => s.isActive).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Area" name="areaId" value={area} onChange={(e) => setArea(e.target.value)} errors={errors} required>
          <option value="" disabled>
            Pick an area
          </option>
          {areas.filter((a) => a.isActive).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.pincode}
            </option>
          ))}
          <option value={OTHER_AREA}>Other (not in the list)</option>
        </SelectField>
      </div>
      {area === OTHER_AREA && (
        <div className="grid gap-4 rounded-[14px] bg-card p-4 sm:grid-cols-2">
          <TextField label="Area name" name="otherArea.name" placeholder="e.g. Jayanagar" errors={errors} required />
          <TextField label="Pincode" name="otherArea.pincode" inputMode="numeric" maxLength={6} placeholder="6 digits" errors={errors} required />
          <p className="text-[13px] text-faint sm:col-span-2">This area is added to your area list, so it will be there next time.</p>
        </div>
      )}
      <AddressField errors={errors} hint={area && area !== OTHER_AREA ? areas.find((a) => a.id === area)?.name : undefined} />
      <WhenFields errors={errors} />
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
