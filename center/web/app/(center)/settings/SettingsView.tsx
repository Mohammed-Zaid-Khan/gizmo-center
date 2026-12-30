"use client";

import { useState } from "react";
import { formatRupees, ROLE_LABELS, STAFF_ROLES, type AppSettings, type AreaRow, type StaffRole, type StaffRow } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { ActiveBadge, btnPrimary, btnSmall, PageHeader, TabBar, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formBool, formInt, formText, SelectField, TextField, Toggle } from "@/components/ui/form";
import { NotificationsList } from "./NotificationsList";
import { SETTINGS_TAB_LABELS, SETTINGS_TABS, type SettingsTab } from "./tabs";
import { fmtDate, paiseToRupees, rupeesToPaise, send, useAction } from "@/lib/client-api";

type Modal = { kind: "area"; area?: AreaRow } | { kind: "member"; member?: StaffRow } | { kind: "password"; member: StaffRow } | { kind: "approve" | "reject"; member: StaffRow } | null;

export function SettingsView({
  tab,
  settings,
  areas,
  team,
  meId,
  isAdmin,
  canEdit,
}: {
  tab: SettingsTab;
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
      <PageHeader title="Settings" />
      <div className="mb-2">
        <TabBar
          label="Settings"
          items={SETTINGS_TABS.filter((k) => k !== "team" || (isAdmin && team)).map((k) => ({ href: `/settings?tab=${k}`, label: SETTINGS_TAB_LABELS[k], active: k === tab }))}
        />
      </div>
      <div className="flex flex-col">
        {tab === "general" && (
          <>
            <Section title="Company details">{isAdmin ? <CompanyForm settings={settings} /> : <CompanyReadOnly settings={settings} />}</Section>
            <Section title="Lead rules">{isAdmin ? <LeadRulesForm settings={settings} /> : <LeadRulesReadOnly settings={settings} />}</Section>
            <Section title="Store delivery">{isAdmin ? <DeliveryForm settings={settings} /> : <DeliveryReadOnly settings={settings} />}</Section>
          </>
        )}

        {tab === "areas" && (
        <Section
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
        </Section>
        )}

        {tab === "team" && isAdmin && team && (
          <Section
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
                      {m.id === meId && <span className="ml-2 text-[12px] font-normal text-faint">(you)</span>}
                      <span className="block text-[13px] font-normal text-muted">{m.email}</span>
                    </td>
                    <td>{ROLE_LABELS[m.role]}</td>
                    <td className="whitespace-nowrap text-muted">{fmtDate(m.lastLoginAt, true)}</td>
                    <td>
                      {m.pendingApproval ? (
                        <span className="whitespace-nowrap rounded-full bg-warn-bg px-2.5 py-1 text-[12px] font-medium text-warn">{m.emailVerified ? "Waiting for approval" : "Email not confirmed"}</span>
                      ) : (
                        <ActiveBadge active={m.isActive} />
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {m.pendingApproval ? (
                        <span className="inline-flex gap-2">
                          {m.emailVerified && (
                            <button type="button" className={btnSmall} onClick={() => setModal({ kind: "approve", member: m })}>
                              Approve
                            </button>
                          )}
                          <button type="button" className={btnSmall} onClick={() => setModal({ kind: "reject", member: m })}>
                            Reject
                          </button>
                        </span>
                      ) : (
                      <span className="inline-flex gap-2">
                        <button type="button" className={btnSmall} onClick={() => setModal({ kind: "member", member: m })}>
                          Edit
                        </button>
                        <button type="button" className={btnSmall} onClick={() => setModal({ kind: "password", member: m })}>
                          Reset password
                        </button>
                      </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableBox>
          </Section>
        )}

        {tab === "notifications" && (
          <div className="pt-5">
            <NotificationsList />
          </div>
        )}
      </div>

      <Dialog drawer open={modal?.kind === "area"} onClose={close} title={modal?.kind === "area" && modal.area ? "Edit area" : "Add area"}>
        {modal?.kind === "area" && <AreaForm area={modal.area} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "member"} onClose={close} title={modal?.kind === "member" && modal.member ? "Edit team member" : "Add team member"}>
        {modal?.kind === "member" && <MemberForm member={modal.member} isMe={modal.member?.id === meId} onDone={close} />}
      </Dialog>
      <Dialog
        drawer
        open={modal?.kind === "password"}
        onClose={close}
        title="Reset password"
        description={modal?.kind === "password" ? `Set a new password for ${modal.member.name}. They'll be logged out everywhere.` : undefined}
      >
        {modal?.kind === "password" && <PasswordForm member={modal.member} onDone={close} />}
      </Dialog>
      <Dialog
        open={modal?.kind === "approve" || modal?.kind === "reject"}
        onClose={close}
        title={modal?.kind === "reject" ? "Reject request?" : "Approve account"}
        description={
          modal?.kind === "approve" || modal?.kind === "reject"
            ? `${modal.member.name} (${modal.member.email}). Anyone can send a request, so check with the person before approving.`
            : undefined
        }
      >
        {(modal?.kind === "approve" || modal?.kind === "reject") && <RequestForm member={modal.member} approve={modal.kind === "approve"} onDone={close} />}
      </Dialog>
    </>
  );
}

function LeadRulesReadOnly({ settings }: { settings: AppSettings }) {
  return (
    <dl className="grid gap-4 text-[15px] sm:grid-cols-3">
      <div>
        <dt className="text-muted">Time to assign a new lead</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.leadTimerMinutes} minutes</dd>
      </div>
      <div>
        <dt className="text-muted">Low points warning below</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.lowPointsThreshold} points</dd>
      </div>
      <div>
        <dt className="text-muted">Commission on in-app payments</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.commissionPercent}%</dd>
      </div>
    </dl>
  );
}

function DeliveryReadOnly({ settings }: { settings: AppSettings }) {
  return (
    <dl className="grid gap-4 text-[15px] sm:grid-cols-2">
      <div>
        <dt className="text-muted">Delivery charge</dt>
        <dd className="mt-1 text-[22px] font-light">{formatRupees(settings.storeShippingPaise)}</dd>
      </div>
      <div>
        <dt className="text-muted">Free delivery from</dt>
        <dd className="mt-1 text-[22px] font-light">{settings.storeFreeShippingAbovePaise > 0 ? formatRupees(settings.storeFreeShippingAbovePaise) : "Never free"}</dd>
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
    const ok = await run(() =>
      send("PATCH", "/settings", {
        leadTimerMinutes: formInt(f, "leadTimerMinutes"),
        lowPointsThreshold: formInt(f, "lowPointsThreshold"),
        commissionPercent: Number(formText(f, "commissionPercent")),
      }),
    );
    if (ok) setSaved(true);
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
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
        <TextField
          label="Commission on in-app payments (%)"
          name="commissionPercent"
          type="number"
          min={0}
          max={30}
          step="0.5"
          defaultValue={settings.commissionPercent}
          hint="GizmoCare's cut when a customer pays a vendor's bill in the app."
          errors={fieldErrors}
        />
      </div>
      <SaveRow error={error} saved={saved} busy={busy} label="Save lead rules" />
    </form>
  );
}

function CompanyReadOnly({ settings }: { settings: AppSettings }) {
  const rows: [string, string][] = [
    ["Legal name", settings.companyLegalName],
    ["Address", settings.companyAddress],
    ["Support email", settings.supportEmail],
    ["Support number", settings.supportPhone],
  ];
  return (
    <dl className="grid gap-4 text-[15px] sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-muted">{k}</dt>
          <dd className="mt-1">{v || "Not set"}</dd>
        </div>
      ))}
    </dl>
  );
}

function CompanyForm({ settings }: { settings: AppSettings }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [saved, setSaved] = useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      send("PATCH", "/settings", {
        companyLegalName: formText(f, "companyLegalName"),
        companyAddress: formText(f, "companyAddress"),
        supportEmail: formText(f, "supportEmail"),
        supportPhone: formText(f, "supportPhone"),
      }),
    );
    if (ok) setSaved(true);
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <TextField label="Company legal name" name="companyLegalName" defaultValue={settings.companyLegalName} placeholder="As registered (e.g. … Private Limited)" errors={fieldErrors} />
        </div>
        <TextField label="Support email" name="supportEmail" type="email" defaultValue={settings.supportEmail} placeholder="help@…" errors={fieldErrors} />
        <TextField
          label="Support number"
          name="supportPhone"
          type="tel"
          defaultValue={settings.supportPhone}
          placeholder="98450 12345"
          hint="Customers and vendors call this from the website and Partner app. Leave empty to hide the call buttons."
          errors={fieldErrors}
        />
        <div className="sm:col-span-2">
          <TextField label="Registered address" name="companyAddress" defaultValue={settings.companyAddress} placeholder="Building, street, area, Bengaluru, Karnataka, pincode" errors={fieldErrors} />
        </div>
      </div>
      <SaveRow error={error} saved={saved} busy={busy} label="Save company details" />
    </form>
  );
}

/** One settings section: heading (and its buttons) on top, content below, a thin line between sections. */
function Section({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-4 border-t border-line py-7 first:border-t-0 first:pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 text-[17px] font-medium tracking-[-0.2px]">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

function SaveRow({ error, saved, busy, label }: { error: string | null; saved: boolean; busy: boolean; label: string }) {
  return (
    <>
      <FormError message={error} />
      <div className="flex items-center justify-end gap-3">
        {saved && (
          <span role="status" className="flex items-center gap-1.5 text-[14px] text-ok">
            <Icon path={ICONS.check} size={16} /> Saved
          </span>
        )}
        <button type="submit" disabled={busy} className="btn-brand cursor-pointer rounded-xl px-5 py-3 font-medium disabled:opacity-70">
          {busy ? "Saving…" : label}
        </button>
      </div>
    </>
  );
}

function DeliveryForm({ settings }: { settings: AppSettings }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [saved, setSaved] = useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      send("PATCH", "/settings", {
        storeShippingPaise: rupeesToPaise(formText(f, "storeShipping")),
        storeFreeShippingAbovePaise: rupeesToPaise(formText(f, "storeFreeAbove")),
      }),
    );
    if (ok) setSaved(true);
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Store delivery charge (₹)"
          name="storeShipping"
          type="number"
          min={0}
          step={1}
          defaultValue={paiseToRupees(settings.storeShippingPaise)}
          hint="Added to each store order."
          errors={{ storeShipping: fieldErrors.storeShippingPaise }}
        />
        <TextField
          label="Free delivery from (₹)"
          name="storeFreeAbove"
          type="number"
          min={0}
          step={1}
          defaultValue={paiseToRupees(settings.storeFreeShippingAbovePaise)}
          hint="Orders of at least this much ship free. 0 = never free."
          errors={{ storeFreeAbove: fieldErrors.storeFreeShippingAbovePaise }}
        />
      </div>
      <SaveRow error={error} saved={saved} busy={busy} label="Save delivery" />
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
      <ul className="-mt-2 m-0 flex list-none flex-col gap-1 p-0 text-[13px] text-faint">
        <li><span className="font-medium text-muted">Admin:</span> everything, including the team and lead rules.</li>
        <li><span className="font-medium text-muted">Ops manager:</span> handles leads and edits vendors, plans, points, areas and technicians.</li>
        <li><span className="font-medium text-muted">Ops agent:</span> handles leads and can view everything else.</li>
      </ul>
      {isMe && <p className="-mt-2 text-[13px] text-faint">You can’t change your own role or switch off your own account.</p>}
      {!member && (
        <TextField
          label="First password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="Share it with them privately."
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

function RequestForm({ member, approve, onDone }: { member: StaffRow; approve: boolean; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const role = formText(new FormData(e.currentTarget), "role");
    if (await run(() => send("POST", `/staff/${member.id}/${approve ? "approve" : "reject"}`, approve ? { role } : {}))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {approve && (
        <SelectField label="Role" name="role" defaultValue="OPS_AGENT" errors={fieldErrors} required>
          {STAFF_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </SelectField>
      )}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={approve ? "Approve" : "Reject request"} />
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
      <TextField label="New password" name="password" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Set password" />
    </form>
  );
}
