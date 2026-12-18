"use client";

import { useState } from "react";
import { formatRupees, type PlanRow, type ServiceRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, btnSmall, Card, EmptyState, PageHeader, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, TextField, Toggle } from "@/components/ui/form";
import { paiseToRupees, rupeesToPaise, send, useAction } from "@/lib/client-api";

export function PlansView({ plans, services, canEdit }: { plans: PlanRow[]; services: ServiceRow[]; canEdit: boolean }) {
  const [plan, setPlan] = useState<PlanRow | "new" | null>(null);
  const [service, setService] = useState<ServiceRow | null>(null);

  return (
    <>
      <PageHeader title="Plans & points" subtitle="What vendors pay for points, and what each lead costs them." />

      <div className="flex flex-col gap-6">
        <Card
          title="Vendor plans"
          actions={
            canEdit && (
              <button type="button" className={btnPrimary} onClick={() => setPlan("new")}>
                <Icon path={ICONS.plus} size={18} /> New plan
              </button>
            )
          }
        >
          {plans.length === 0 ? (
            <EmptyState>No plans yet.</EmptyState>
          ) : (
            <TableBox>
              <thead>
                <tr>
                  <th>Plan</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Points</th>
                  <th className="text-right">Valid for</th>
                  <th className="text-right">Price per point</th>
                  <th>Status</th>
                  {canEdit && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td className="font-medium">{p.name}</td>
                    <td className="text-right tabular-nums">{formatRupees(p.pricePaise)}</td>
                    <td className="text-right tabular-nums">{p.points}</td>
                    <td className="text-right tabular-nums">{p.validityDays} days</td>
                    <td className="text-right tabular-nums text-muted">₹{(p.pricePaise / 100 / p.points).toFixed(2)}</td>
                    <td>
                      <ActiveBadge active={p.isActive} />
                    </td>
                    {canEdit && (
                      <td className="text-right">
                        <button type="button" className={btnSmall} onClick={() => setPlan(p)}>
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </TableBox>
          )}
          <p className="mt-3 text-[13px] text-faint">Changing a plan doesn’t change plans vendors have already bought.</p>
        </Card>

        <Card title="Lead cost and visit charge per service">
          <TableBox>
            <thead>
              <tr>
                <th>Service</th>
                <th className="text-right">Points per lead</th>
                <th className="text-right">Visit charge</th>
                <th>Status</th>
                {canEdit && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.id}>
                  <td className="font-medium">{s.name}</td>
                  <td className="text-right tabular-nums">{s.leadPointCost}</td>
                  <td className="text-right tabular-nums">{formatRupees(s.visitChargePaise)}</td>
                  <td>
                    <ActiveBadge active={s.isActive} />
                  </td>
                  {canEdit && (
                    <td className="text-right">
                      <button type="button" className={btnSmall} onClick={() => setService(s)}>
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableBox>
          <p className="mt-3 text-[13px] text-faint">Points are taken from the vendor when a lead is transferred to them. The visit charge is adjusted into the bill if the device is repaired.</p>
        </Card>
      </div>

      <Dialog open={plan !== null} onClose={() => setPlan(null)} title={plan === "new" ? "New plan" : "Edit plan"}>
        {plan !== null && <PlanForm plan={plan === "new" ? undefined : plan} onDone={() => setPlan(null)} />}
      </Dialog>
      <Dialog open={service !== null} onClose={() => setService(null)} title={service ? `Edit ${service.name}` : ""}>
        {service && <ServiceForm service={service} onDone={() => setService(null)} />}
      </Dialog>
    </>
  );
}

function PlanForm({ plan, onDone }: { plan?: PlanRow; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: formText(f, "name"),
      pricePaise: rupeesToPaise(formText(f, "price")),
      points: formInt(f, "points"),
      validityDays: formInt(f, "validityDays"),
      ...(plan ? { isActive: formBool(f, "isActive") } : {}),
    };
    if (await run(() => (plan ? send("PATCH", `/plans/${plan.id}`, body) : send("POST", "/plans", body)))) onDone();
  }
  const errs = { ...fieldErrors, price: fieldErrors.pricePaise };
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Plan name" name="name" defaultValue={plan?.name} errors={errs} required />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Price (₹)" name="price" type="number" min={0} step={1} defaultValue={plan ? paiseToRupees(plan.pricePaise) : ""} errors={errs} required />
        <TextField label="Points" name="points" type="number" min={1} step={1} defaultValue={plan?.points} errors={errs} required />
        <TextField label="Valid for (days)" name="validityDays" type="number" min={1} max={366} step={1} defaultValue={plan?.validityDays ?? 30} errors={errs} required />
      </div>
      {plan && <Toggle name="isActive" label="Available to add to vendors" defaultChecked={plan.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={plan ? "Save" : "Create plan"} />
    </form>
  );
}

function ServiceForm({ service, onDone }: { service: ServiceRow; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      name: formText(f, "name"),
      leadPointCost: formInt(f, "leadPointCost"),
      visitChargePaise: rupeesToPaise(formText(f, "visitCharge")),
      isActive: formBool(f, "isActive"),
    };
    if (await run(() => send("PATCH", `/services/${service.id}`, body))) onDone();
  }
  const errs = { ...fieldErrors, visitCharge: fieldErrors.visitChargePaise };
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name shown to customers" name="name" defaultValue={service.name} errors={errs} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Points per lead" name="leadPointCost" type="number" min={1} step={1} defaultValue={service.leadPointCost} errors={errs} required />
        <TextField label="Visit charge (₹)" name="visitCharge" type="number" min={0} step={1} defaultValue={paiseToRupees(service.visitChargePaise)} errors={errs} required />
      </div>
      <Toggle name="isActive" label="Customers can book this service" defaultChecked={service.isActive} />
      <p className="text-[13px] text-faint">New point costs apply to leads transferred from now on.</p>
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} />
    </form>
  );
}
