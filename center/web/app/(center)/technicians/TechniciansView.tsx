"use client";

import { useState } from "react";
import type { InHouseTechRow, ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, btnSmall, EmptyState, PageHeader, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { CheckboxGroup, FormActions, FormError, formAll, formBool, formText, TextField, Toggle } from "@/components/ui/form";
import { send, useAction } from "@/lib/client-api";

export function TechniciansView({ technicians, services, canEdit }: { technicians: InHouseTechRow[]; services: ServiceRow[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<InHouseTechRow | "new" | null>(null);
  const svcName = (id: string) => services.find((s) => s.id === id)?.name ?? "—";

  return (
    <>
      <PageHeader
        title="Technicians"
        subtitle="GizmoCare's own technicians, for leads the team takes in-house."
        actions={
          canEdit && (
            <button type="button" className={btnPrimary} onClick={() => setEditing("new")}>
              <Icon path={ICONS.plus} size={18} /> Add technician
            </button>
          )
        }
      />
      {technicians.length === 0 ? (
        <EmptyState>No in-house technicians yet.</EmptyState>
      ) : (
        <TableBox>
          <thead>
            <tr>
              <th>Name</th>
              <th>Mobile</th>
              <th>Services</th>
              <th>Status</th>
              {canEdit && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {technicians.map((t) => (
              <tr key={t.id} className={canEdit ? "cursor-pointer hover:bg-canvas" : ""} onClick={canEdit ? () => setEditing(t) : undefined}>
                <td className="font-medium">{t.name}</td>
                <td className="text-muted">{t.phone}</td>
                <td className="text-muted">{t.serviceIds.map(svcName).join(", ")}</td>
                <td>
                  <ActiveBadge active={t.isActive} />
                </td>
                {canEdit && (
                  <td className="text-right">
                    <button
                      type="button"
                      className={btnSmall}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(t);
                      }}
                    >
                      Edit
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <Dialog drawer open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add technician" : "Edit technician"}>
        {editing !== null && <TechForm tech={editing === "new" ? undefined : editing} services={services} onDone={() => setEditing(null)} />}
      </Dialog>
    </>
  );
}

function TechForm({ tech, services, onDone }: { tech?: InHouseTechRow; services: ServiceRow[]; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: formText(f, "name"),
      phone: formText(f, "phone"),
      serviceIds: formAll(f, "serviceIds"),
      ...(tech ? { isActive: formBool(f, "isActive") } : {}),
    };
    if (await run(() => (tech ? send("PATCH", `/technicians/${tech.id}`, body) : send("POST", "/technicians", body)))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name" name="name" defaultValue={tech?.name} errors={fieldErrors} required />
      <TextField label="Mobile number" name="phone" type="tel" defaultValue={tech?.phone} errors={fieldErrors} required />
      <CheckboxGroup
        label="Services they can do"
        name="serviceIds"
        options={services.map((s) => ({ value: s.id, label: s.name }))}
        defaultValues={tech?.serviceIds ?? []}
        errors={fieldErrors}
        required
      />
      {tech && <Toggle name="isActive" label="Active (can take jobs)" defaultChecked={tech.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={tech ? "Save" : "Add technician"} />
    </form>
  );
}
