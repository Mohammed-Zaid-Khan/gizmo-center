"use client";

import { useState } from "react";
import { ROLE_LABELS, STAFF_ROLES, type AppSettings, type AreaRow, type StaffRole, type StaffRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, btnSmall, Card, PageHeader, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, SelectField, TextField, Toggle } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

type Modal = { kind: "area"; area?: AreaRow } | { kind: "member"; member?: StaffRow } | { kind: "password"; member: StaffRow } | null;

export function SettingsView({
  settings,
  areas,
  team,
  meId,
  isAdmin,
  canEdit,
}: {
  settings: AppSettings;
  areas: AreaRow[];
  team: StaffRow[] | null;
  meId: string;
  isAdmin: boolean;
  canEdit: boolean;
}) {
  const [modal, setModal] = useState<Modal>(null);
  const close = () => setModal(null);

  return (
    <>
      <PageHeader title="Settings" subtitle="Lead rules, the areas we serve and the GizmoCare team." />
      <div className="flex flex-col gap-6">
        <Card title="Lead rules">
          {isAdmin ? <LeadRulesForm settings={settings} /> : <LeadRulesReadOnly settings={settings} />}
        </Card>

        <Card
          title={`Areas we serve (${areas.length})`}
          actions={
            canEdit && (
              <button type="button" className={btnPrimary} onClick={() => setModal({ kind: "area" })}>
                <Icon path={ICONS.plus} size={18} /> Add area
              </button>
            )
          }
        >
          <TableBox>
            <thead>
              <tr>
                <th>Area</th>
                <th>Pincode</th>
                <th>City</th>
                <th>Status</th>
                {canEdit && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {areas.map((a) => (
                <tr key={a.id}>
                  <td className="font-medium">{a.name}</td>
                  <td className="tabular-nums">{a.pincode}</td>
                  <td className="text-muted">{a.city}</td>
                  <td>
                    <ActiveBadge active={a.isActive} />
                  </td>
                  {canEdit && (
                    <td className="text-right">
                      <button type="button" className={btnSmall} onClick={() => setModal({ kind: "area", area: a })}>
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableBox>
        </Card>

        {isAdmin && team && (
          <Card
            title={`Team (${team.length})`}
            actions={
              <button type="button" className={btnPrimary} onClick={() => setModal({ kind: "member" })}>
                <Icon path={ICONS.plus} size={18} /> Add member
              </button>
            }
          >
            <TableBox>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Last login</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {team.map((m) => (
                  <tr key={m.id}>
                    <td className="font-medium">
                      {m.name}
                      {m.id === meId && <span className="ml-2 text-[12px] text-faint">(you)</span>}
                    </td>
                    <td className="text-muted">{m.email}</td>
                    <td>{ROLE_LABELS[m.role]}</td>
                    <td className="whitespace-nowrap text-muted">{fmtDate(m.lastLoginAt, true)}</td>
                    <td>
                      <ActiveBadge active={m.isActive} />
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <span className="inline-flex gap-2">
                        <button type="button" className={btnSmall} onClick={() => setModal({ kind: "member", member: m })}>
                          Edit
                        </button>
                        <button type="button" className={btnSmall} onClick={() => setModal({ kind: "password", member: m })}>
                          Reset password
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableBox>
            <div className="mt-3 grid gap-2 text-[13px] text-faint sm:grid-cols-3">
              <p>
                <span className="font-medium text-muted">Admin:</span> everything, including the team and lead rules.
              </p>
              <p>
                <span className="font-medium text-muted">Ops manager:</span> edits vendors, plans, points, areas and technicians.
              </p>
              <p>
                <span className="font-medium text-muted">Ops agent:</span> views records; will handle leads (step 3).
              </p>
            </div>
          </Card>
        )}
      </div>

      <Dialog open={modal?.kind === "area"} onClose={close} title={modal?.kind === "area" && modal.area ? "Edit area" : "Add area"}>
        {modal?.kind === "area" && <AreaForm area={modal.area} onDone={close} />}
      </Dialog>
      <Dialog open={modal?.kind === "member"} onClose={close} title={modal?.kind === "member" && modal.member ? "Edit team member" : "Add team member"}>
        {modal?.kind === "member" && <MemberForm member={modal.member} isMe={modal.member?.id === meId} onDone={close} />}
      </Dialog>
      <Dialog
        open={modal?.kind === "password"}
        onClose={close}
        title="Reset password"
        description={modal?.kind === "password" ? `Set a new password for ${modal.member.name}. They'll be logged out everywhere.` : undefined}
      >
        {modal?.kind === "password" && <PasswordForm member={modal.member} onDone={close} />}
      </Dialog>
    </>
  );
}

function LeadRulesReadOnly({ settings }: { settings: AppSettings }) {
  return (
    <dl className="grid gap-4 text-[15px] sm:grid-cols-2">
      <div>
        <dt className="text-muted">Time to assign a new lead</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.leadTimerMinutes} minutes</dd>
      </div>
      <div>
        <dt className="text-muted">Low points warning below</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.lowPointsThreshold} points</dd>
      </div>
    </dl>
  );
}

function LeadRulesForm({ settings }: { settings: AppSettings }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [saved, setSaved] = useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const ok = await run(() => send("PATCH", "/settings", { leadTimerMinutes: formInt(f, "leadTimerMinutes"), lowPointsThreshold: formInt(f, "lowPointsThreshold") }));
    if (ok) setSaved(true);
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Time to assign a new lead (minutes)"
          name="leadTimerMinutes"
          type="number"
          min={5}
          max={240}
          defaultValue={settings.leadTimerMinutes}
          hint="The countdown each new lead starts with. 5–240 minutes."
          errors={fieldErrors}
        />
        <TextField
          label="Low points warning below"
          name="lowPointsThreshold"
          type="number"
          min={0}
          defaultValue={settings.lowPointsThreshold}
          hint="Vendors under this many points are marked in red."
          errors={fieldErrors}
        />
      </div>
      <FormError message={error} />
      <div className="flex items-center justify-end gap-3">
        {saved && (
          <span role="status" className="flex items-center gap-1.5 text-[14px] text-ok">
            <Icon path={ICONS.check} size={16} /> Saved
          </span>
        )}
        <button type="submit" disabled={busy} className="btn-brand cursor-pointer rounded-[14px] px-5 py-3 font-medium disabled:opacity-70">
          {busy ? "Saving…" : "Save lead rules"}
        </button>
      </div>
    </form>
  );
}

function AreaForm({ area, onDone }: { area?: AreaRow; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: formText(f, "name"), pincode: formText(f, "pincode"), city: formText(f, "city"), ...(area ? { isActive: formBool(f, "isActive") } : {}) };
    if (await run(() => (area ? send("PATCH", `/areas/${area.id}`, body) : send("POST", "/areas", body)))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Area name" name="name" defaultValue={area?.name} errors={fieldErrors} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Pincode" name="pincode" inputMode="numeric" maxLength={6} defaultValue={area?.pincode} errors={fieldErrors} required />
        <TextField label="City" name="city" defaultValue={area?.city ?? "Bengaluru"} errors={fieldErrors} required />
      </div>
      {area && <Toggle name="isActive" label="We serve this area" defaultChecked={area.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={area ? "Save" : "Add area"} />
    </form>
  );
}

function MemberForm({ member, isMe, onDone }: { member?: StaffRow; isMe: boolean; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const phone = formText(f, "phone");
    const ok = await run(() =>
      member
        ? send("PATCH", `/staff/${member.id}`, {
            name: formText(f, "name"),
            phone: phone || null,
            ...(isMe ? {} : { role: formText(f, "role") as StaffRole, isActive: formBool(f, "isActive") }),
          })
        : send("POST", "/staff", {
            name: formText(f, "name"),
            email: formText(f, "email"),
            phone: phone || undefined,
            role: formText(f, "role"),
            password: String(f.get("password") ?? ""),
          }),
    );
    if (ok) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Name" name="name" defaultValue={member?.name} errors={fieldErrors} required />
      {!member && <TextField label="Work email" name="email" type="email" autoComplete="off" errors={fieldErrors} required />}
      <TextField label="Mobile (optional)" name="phone" type="tel" defaultValue={member?.phone ?? ""} errors={fieldErrors} />
      <SelectField label="Role" name="role" defaultValue={member?.role ?? "OPS_AGENT"} disabled={isMe} errors={fieldErrors}>
        {STAFF_ROLES.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
          </option>
        ))}
      </SelectField>
      {isMe && <p className="-mt-2 text-[13px] text-faint">You can’t change your own role or switch off your own account.</p>}
      {!member && (
        <TextField
          label="First password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 10 characters. Share it with them privately."
          errors={fieldErrors}
          required
        />
      )}
      {member && !isMe && <Toggle name="isActive" label="Can log in" defaultChecked={member.isActive} />}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={member ? "Save" : "Add member"} />
    </form>
  );
}

function PasswordForm({ member, onDone }: { member: StaffRow; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password") ?? "");
    if (await run(() => send("POST", `/staff/${member.id}/password`, { password }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="New password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters." errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Set password" />
    </form>
  );
}
