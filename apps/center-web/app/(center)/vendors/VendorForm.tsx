"use client";

import type { AreaRow, ServiceRow, VendorDetail } from "@gizmocare/shared";
import { CheckboxGroup, FormActions, FormError, formAll, formText, SelectField, TextField } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";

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

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      businessName: formText(f, "businessName"),
      ownerName: formText(f, "ownerName"),
      phone: formText(f, "phone"),
      email: formText(f, "email"),
      type: formText(f, "type"),
      serviceIds: formAll(f, "serviceIds"),
      areaIds: formAll(f, "areaIds"),
    };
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
        <TextField label="Business name" name="businessName" defaultValue={vendor?.businessName} errors={fieldErrors} required />
        <TextField label="Owner name" name="ownerName" defaultValue={vendor?.ownerName} errors={fieldErrors} required />
        <TextField label="Mobile number" name="phone" type="tel" inputMode="tel" defaultValue={vendor?.phone} placeholder="98450 12345" errors={fieldErrors} required />
        <TextField label="Email (optional)" name="email" type="email" defaultValue={vendor?.email ?? ""} errors={fieldErrors} />
      </div>
      <SelectField label="Type" name="type" defaultValue={vendor?.type ?? "SOLO"} errors={fieldErrors}>
        <option value="SOLO">Solo technician</option>
        <option value="SHOP">Shop with technicians</option>
      </SelectField>
      <CheckboxGroup label="Services they do" name="serviceIds" options={serviceOptions} defaultValues={vendor?.serviceIds ?? []} errors={fieldErrors} />
      <CheckboxGroup label="Areas they cover" name="areaIds" options={areaOptions} defaultValues={vendor?.areaIds ?? []} errors={fieldErrors} />
      {!vendor && <p className="text-[13px] text-faint">New vendors start as Pending. Approve them after checking their ID, selfie and address proof.</p>}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={vendor ? "Save changes" : "Add vendor"} />
    </form>
  );
}
