"use client";

import { useState } from "react";
import { AMC_AUDIENCE_LABELS, AMC_AUDIENCES, formatRupees, type AmcPlanRow, type ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, btnSmall, Card, EmptyState, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, SelectField, TextAreaField, TextField, Toggle } from "@/components/ui/form";
import { paiseToRupees, rupeesToPaise, send, useAction } from "@/lib/client-api";

/** AMC plans sold to customers (customer Step 4). The vendor fee is what GizmoCare pays the vendor per visit. */
export function AmcPlansCard({ plans, services, canEdit }: { plans: AmcPlanRow[]; services: ServiceRow[]; canEdit: boolean }) {
  const [editing, setEditing] = useState<AmcPlanRow | "new" | null>(null);
  return (
    <Card
      title="AMC plans for customers"
      actions={
        canEdit && (
          <button type="button" className={btnPrimary} onClick={() => setEditing("new")}>
            <Icon path={ICONS.plus} size={18} /> New AMC plan
          </button>
        )
      }
    >
      {plans.length === 0 ? (
        <EmptyState>No AMC plans yet. Add one to sell it on the website.</EmptyState>
      ) : (
        <TableBox minWidth={860}>
          <thead>
            <tr>
              <th>Plan</th>
              <th>For</th>
              <th>Price</th>
              <th>Visits</th>
              <th>Vendor fee / visit</th>
              <th>Active</th>
              <th>Status</th>
              {canEdit && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id}>
                <td>
                  <span className="font-medium">{p.name}</span>
                  <span className="block text-[13px] text-muted">{p.serviceName}</span>
                </td>
                <td>{AMC_AUDIENCE_LABELS[p.audience]}</td>
                <td className="tabular-nums">
                  {formatRupees(p.pricePaise)}
                  <span className="block text-[13px] text-muted">{p.durationMonths} months</span>
                </td>
                <td className="tabular-nums">{p.visitsPerYear}</td>
                <td className="tabular-nums">{formatRupees(p.vendorFeePaise)}</td>
                <td className="tabular-nums">{p.activeContracts}</td>
                <td>
                  <ActiveBadge active={p.isActive} />
                </td>
                {canEdit && (
                  <td className="text-right">
                    <button type="button" className={btnSmall} onClick={() => setEditing(p)}>
                      Edit
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
      <p className="mt-3 text-[13px] text-faint">
        AMC visits cost vendors no credits and have no visit charge for the customer. GizmoCare owes the vendor the fee for each visit they complete. Changing a plan doesn’t change plans customers already bought.
      </p>
      <Dialog drawer open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New AMC plan" : "Edit AMC plan"} wide>
        {editing !== null && <AmcPlanForm plan={editing === "new" ? undefined : editing} services={services} onDone={() => setEditing(null)} />}
      </Dialog>
    </Card>
  );
}

function AmcPlanForm({ plan, services, onDone }: { plan?: AmcPlanRow; services: ServiceRow[]; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: formText(f, "name"),
      serviceId: formText(f, "serviceId") || undefined,
      audience: formText(f, "audience") || undefined,
      pricePaise: rupeesToPaise(formText(f, "price")),
      visitsPerYear: formInt(f, "visitsPerYear"),
      durationMonths: formInt(f, "durationMonths"),
      vendorFeePaise: rupeesToPaise(formText(f, "vendorFee")),
      description: formText(f, "description"),
      isActive: plan ? formBool(f, "isActive") : true,
    };
    if (await run(() => (plan ? send("PATCH", `/amc-plans/${plan.id}`, body) : send("POST", "/amc-plans", body)))) onDone();
  }
  const errs = { ...fieldErrors, price: fieldErrors.pricePaise, vendorFee: fieldErrors.vendorFeePaise };
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Plan name (shown to customers)" name="name" defaultValue={plan?.name} errors={errs} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Service" name="serviceId" defaultValue={plan?.serviceId ?? ""} errors={errs}>
          <option value="">Pick a service</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="For" name="audience" defaultValue={plan?.audience ?? ""} errors={errs}>
          <option value="">Homes or offices</option>
          {AMC_AUDIENCES.map((a) => (
            <option key={a} value={a}>
              {AMC_AUDIENCE_LABELS[a]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Price (₹)" name="price" type="number" min={1} step={1} defaultValue={plan ? paiseToRupees(plan.pricePaise) : ""} errors={errs} required />
        <TextField label="Visits included" name="visitsPerYear" type="number" min={1} max={24} step={1} defaultValue={plan?.visitsPerYear ?? 3} errors={errs} required />
        <TextField label="Lasts (months)" name="durationMonths" type="number" min={1} max={36} step={1} defaultValue={plan?.durationMonths ?? 12} errors={errs} required />
        <TextField label="Vendor fee per visit (₹)" name="vendorFee" type="number" min={0} step={1} defaultValue={plan ? paiseToRupees(plan.vendorFeePaise) : ""} errors={errs} required />
      </div>
      <TextAreaField label="What it covers (shown to customers)" name="description" defaultValue={plan?.description} errors={errs} />
      {plan && <Toggle name="isActive" label="On sale on the website" defaultChecked={plan.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={plan ? "Save" : "Create AMC plan"} />
    </form>
  );
}
