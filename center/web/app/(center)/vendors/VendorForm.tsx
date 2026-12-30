"use client";

import { useState } from "react";
import { vendorCreateSchema, vendorUpdateSchema, type AreaRow, type ServiceRow, type VendorDetail } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { CheckboxGroup, FormActions, FormError, formAll, formText, SelectField, TextField } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";

type OtherArea = { name: string; pincode: string };

/** Add or edit a vendor. On create, calls onCreated with the new vendor's id. */
export function VendorForm({
  vendor,
  services,
  areas,
  onDone,
  onCreated,
}: {
  vendor?: VendorDetail;
  services: ServiceRow[];
  areas: AreaRow[];
  onDone: () => void;
  onCreated?: (id: string) => void;
}) {
  const { run, busy, error, fieldErrors } = useAction();
  const [others, setOthers] = useState<OtherArea[]>([]);
  const [clientErrors, setClientErrors] = useState<Record<string, string[]>>({});
  const errors = { ...fieldErrors, ...clientErrors };
  const setOther = (i: number, change: Partial<OtherArea>) => setOthers((o) => o.map((x, j) => (j === i ? { ...x, ...change } : x)));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);

    // extra areas: blank rows are ignored, half-filled rows are a mistake
    const bad: Record<string, string[]> = {};
    const otherAreas = others.filter((o) => o.name.trim() || o.pincode.trim());
    otherAreas.forEach((o, i) => {
      if (o.name.trim().length < 2) bad[`otherAreas.${i}.name`] = ["Enter the area name"];
      if (!/^\d{6}$/.test(o.pincode.trim())) bad[`otherAreas.${i}.pincode`] = ["Enter the 6-digit pincode"];
    });
    if (formAll(f, "areaIds").length + otherAreas.length === 0) bad.areaIds = ["Pick at least one area, or add one that isn't listed"];

    const body = {
      businessName: formText(f, "businessName"),
      ownerName: formText(f, "ownerName"),
      phone: formText(f, "phone"),
      type: formText(f, "type"),
      serviceIds: formAll(f, "serviceIds"),
      areaIds: formAll(f, "areaIds"),
      otherAreas: otherAreas.map((o) => ({ name: o.name.trim(), pincode: o.pincode.trim() })),
    };
    // check every field in one go, so the person sees all the problems at once (the server checks again)
    const parsed = (vendor ? vendorUpdateSchema : vendorCreateSchema).safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".") || "areaIds";
        if (!bad[key]) bad[key] = [issue.message];
      }
    }
    setClientErrors(bad);
    if (Object.keys(bad).length) return;
    const res = await run(() =>
      vendor ? send("PATCH", `/vendors/${vendor.id}`, body) : send<{ vendor: VendorDetail }>("POST", "/vendors", body),
    );
    if (!res) return;
    if (!vendor && onCreated) onCreated((res as { vendor: VendorDetail }).vendor.id);
    onDone();
  }

  // inactive services/areas can stay ticked on an existing vendor, but can't be newly picked
  const serviceOptions = services.map((s) => ({ value: s.id, label: s.name, disabled: !s.isActive && !vendor?.serviceIds.includes(s.id) }));
  const areaOptions = areas.map((a) => ({ value: a.id, label: `${a.name} · ${a.pincode}`, disabled: !a.isActive && !vendor?.areaIds.includes(a.id) }));

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Business name" name="businessName" defaultValue={vendor?.businessName} errors={errors} required />
        <TextField label="Owner name" name="ownerName" defaultValue={vendor?.ownerName} errors={errors} required />
        <TextField label="Mobile number" name="phone" type="tel" inputMode="tel" defaultValue={vendor?.phone} placeholder="98450 12345" errors={errors} required />
        <SelectField label="Type" name="type" defaultValue={vendor?.type ?? "SOLO"} errors={errors}>
          <option value="SOLO">Solo technician</option>
          <option value="SHOP">Shop with technicians</option>
        </SelectField>
      </div>
      <CheckboxGroup label="Services they do" name="serviceIds" options={serviceOptions} defaultValues={vendor?.serviceIds ?? []} errors={errors} />
      <CheckboxGroup label="Areas they cover" name="areaIds" options={areaOptions} defaultValues={vendor?.areaIds ?? []} errors={errors} />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1.5 text-sm text-muted">Other areas (not in the list above)</legend>
        {others.map((o, i) => (
          <div key={i} className="grid grid-cols-[1fr_8rem_auto] items-start gap-2 rounded-[14px] bg-card p-3">
            <TextField label="Area name" name={`otherAreas.${i}.name`} value={o.name} onChange={(e) => setOther(i, { name: e.target.value })} placeholder="e.g. Jayanagar" errors={errors} required />
            <TextField
              label="Pincode"
              name={`otherAreas.${i}.pincode`}
              inputMode="numeric"
              maxLength={6}
              value={o.pincode}
              onChange={(e) => setOther(i, { pincode: e.target.value.replace(/\D/g, "") })}
              placeholder="6 digits"
              errors={errors}
              required
            />
            <button
              type="button"
              onClick={() => setOthers((x) => x.filter((_, j) => j !== i))}
              aria-label="Remove this area"
              title="Remove this area"
              className="mt-7 flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-white"
            >
              <Icon path={ICONS.close} size={16} />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setOthers((x) => [...x, { name: "", pincode: "" }])} className="flex cursor-pointer items-center gap-1.5 self-start rounded-xl border border-dashed border-line px-3.5 py-2 text-[14px] font-medium text-brand-text hover:bg-tint">
          <Icon path={ICONS.plus} size={15} /> Add another area
        </button>
        {others.length > 0 && <p className="text-[13px] text-faint">New areas are added to your area list, so they can be picked next time.</p>}
      </fieldset>
      {!vendor && <p className="text-[13px] text-faint">New vendors start as Pending. Approve them after checking their ID, selfie and address proof.</p>}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={vendor ? "Save changes" : "Add vendor"} />
    </form>
  );
}
