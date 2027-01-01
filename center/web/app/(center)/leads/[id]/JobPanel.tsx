"use client";

import { useMemo, useState } from "react";
import {
  billTotals,
  formatRupees,
  JOB_ACTION_LABELS,
  JOB_MOVES,
  JOB_STATUS_LABELS,
  PART_QUALITIES,
  PART_QUALITY_LABELS,
  PAYMENT_METHOD_LABELS,
  TIME_SLOT_HOURS,
  type BillItemKind,
  type BillRow,
  type JobAction,
  type LeadDetail,
  type PartQuality,
  type PaymentMethod,
} from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { WhenFields } from "@/components/leads/LeadForms";
import { btnDark, btnPrimary, btnSecondary, btnSmall } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField, TextField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";

type Modal = { kind: "job"; action: JobAction } | { kind: "bill" } | { kind: "pay" } | { kind: "reassign" } | null;

export function JobPanel({
  lead,
  commissionPercent,
  leadTimerMinutes,
}: {
  lead: LeadDetail;
  commissionPercent: number;
  leadTimerMinutes: number;
}) {
  const [modal, setModal] = useState<Modal>(null);
  const close = () => setModal(null);
  const status = lead.jobStatus!;
  const moves = Object.keys(JOB_MOVES[status] ?? {}) as JobAction[];
  const bill = lead.bill;
  const billable = status === "REPAIRED" || status === "NOT_REPAIRED";
  const wentToWorkshop = lead.events.some((e) => e.type === "JOB_UPDATED" && e.payload.action === "TAKEN_TO_WORKSHOP");

  const steps = [
    { label: "Assigned", done: true },
    { label: "Visit", done: status !== "SCHEDULED" },
    ...(wentToWorkshop || status === "IN_WORKSHOP" ? [{ label: "Workshop", done: status !== "IN_WORKSHOP" }] : []),
    { label: "Bill", done: Boolean(bill) },
    { label: "Paid", done: status === "COMPLETED" },
  ];
  const current = steps.findIndex((s) => !s.done);

  return (
    <section className="rounded-[24px] border border-line bg-white p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-medium tracking-[-0.3px]">The job</h2>
          <p className="mt-1 text-[14px] text-muted">{JOB_STATUS_LABELS[status]}</p>
        </div>
        {status === "SCHEDULED" && (
          <button type="button" className={btnSmall} onClick={() => setModal({ kind: "reassign" })}>
            Reassign
          </button>
        )}
      </div>

      <ol className="mb-6 flex items-center gap-2" aria-label="Job progress">
        {steps.map((s, i) => (
          <li key={s.label} className="flex flex-1 items-center gap-2">
            <span
              aria-current={i === current ? "step" : undefined}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${
                s.done ? "bg-ok text-white" : i === current ? "bg-brand text-white" : "bg-card text-faint"
              }`}
            >
              {s.done ? <Icon path={ICONS.check} size={14} strokeWidth={2.6} /> : i + 1}
            </span>
            {/* on phones only the current step's name shows, so five steps fit */}
            <span className={`text-[13px] ${i === current ? "font-medium text-ink" : "hidden text-muted sm:inline"}`}>{s.label}</span>
            {i < steps.length - 1 && <span aria-hidden="true" className={`h-px flex-1 ${s.done ? "bg-ok" : "bg-line"}`} />}
          </li>
        ))}
      </ol>

      {moves.length > 0 && (
        <div>
          <p className="mb-2 text-[14px] text-body">{status === "SCHEDULED" ? "What happened at the visit?" : "Is the device back with the customer?"}</p>
          <div className="flex flex-wrap gap-2">
            {moves.map((a, i) => (
              <button key={a} type="button" className={i === 0 ? btnPrimary : btnSecondary} onClick={() => setModal({ kind: "job", action: a })}>
                {JOB_ACTION_LABELS[a]}
              </button>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-faint">Record this after checking with the {lead.assignedVendor ? "vendor" : "technician"}.</p>
        </div>
      )}

      {billable && !bill && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-tint px-4 py-3">
          <p className="text-[14px] text-brand-text">
            {status === "REPAIRED" ? "Repaired. Make the bill with parts, labour and warranty." : "Not repaired. The bill is the visit charge only."}
          </p>
          <button type="button" className={btnPrimary} onClick={() => setModal({ kind: "bill" })}>
            Make bill
          </button>
        </div>
      )}

      {bill && <BillView bill={bill} />}

      {billable && bill && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={btnSecondary} onClick={() => setModal({ kind: "bill" })}>
            Edit bill
          </button>
          <button type="button" className={btnDark} onClick={() => setModal({ kind: "pay" })}>
            Record payment · {formatRupees(bill.totalPaise)}
          </button>
        </div>
      )}

      <Dialog
        drawer
        open={modal?.kind === "job"}
        onClose={close}
        title={modal?.kind === "job" ? JOB_ACTION_LABELS[modal.action] : ""}
        description={modal?.kind === "job" && modal.action === "TAKEN_TO_WORKSHOP" ? "The device goes to the vendor's workshop and comes back to the customer when fixed." : undefined}
      >
        {modal?.kind === "job" && <JobActionForm leadId={lead.id} action={modal.action} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "bill"} onClose={close} title={bill ? "Edit bill" : "Make bill"}>
        {modal?.kind === "bill" && <BillEditor lead={lead} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "pay"} onClose={close} title="Record payment" description="Once recorded, the job is completed and the bill is locked.">
        {modal?.kind === "pay" && bill && <PaymentForm lead={lead} bill={bill} commissionPercent={commissionPercent} onDone={close} />}
      </Dialog>
      <Dialog drawer open={modal?.kind === "reassign"} onClose={close} title="Reassign this lead">
        {modal?.kind === "reassign" && <ReassignForm lead={lead} leadTimerMinutes={leadTimerMinutes} onDone={close} />}
      </Dialog>
    </section>
  );
}

/* ---------- bill view ---------- */

export function BillView({ bill }: { bill: BillRow }) {
  const t = billTotals({ repaired: bill.repaired, visitChargePaise: bill.visitChargePaise, items: bill.items });
  return (
    <div className="rounded-[18px] border border-line">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="font-medium">
          Bill{bill.invoiceNumber && <span className="ml-2 font-normal text-muted tabular-nums">{bill.invoiceNumber}</span>}
        </p>
        {bill.paidAt ? (
          <span className="rounded-full bg-ok-bg px-2.5 py-1 text-[12px] font-medium text-ok">Paid</span>
        ) : (
          <span className="rounded-full bg-warn-bg px-2.5 py-1 text-[12px] font-medium text-warn">Not paid</span>
        )}
      </div>
      <table className="w-full text-[14px]">
        <tbody className="[&_td]:px-4 [&_td]:py-2.5">
          {bill.items.map((i) => (
            <tr key={i.id} className="border-b border-line">
              <td>
                {i.description}
                <span className="block text-[12px] text-muted">
                  {i.kind === "PART" ? `Part · ${PART_QUALITY_LABELS[i.partQuality!]}` : "Labour"}
                  {i.quantity > 1 ? ` · ${i.quantity} × ${formatRupees(i.unitPricePaise)}` : ""}
                </span>
              </td>
              <td className="text-right tabular-nums">{formatRupees(i.lineTotalPaise)}</td>
            </tr>
          ))}
          <tr className="border-b border-line text-muted">
            <td>Visit charge {bill.repaired ? "(adjusted into the repair)" : ""}</td>
            <td className="text-right tabular-nums">
              {bill.repaired ? (t.visitChargeAdjustedPaise >= bill.visitChargePaise ? "included" : `${formatRupees(bill.visitChargePaise)} minimum`) : formatRupees(bill.visitChargePaise)}
            </td>
          </tr>
          <tr className="text-[16px] font-medium">
            <td>Total</td>
            <td className="text-right tabular-nums">{formatRupees(bill.totalPaise)}</td>
          </tr>
        </tbody>
      </table>
      <div className="grid gap-1 border-t border-line px-4 py-3 text-[13px] text-muted">
        {bill.repaired && (
          <p>
            Warranty: <span className="text-ink">{bill.warrantyDays ? `${bill.warrantyDays} days` : "No warranty"}</span>
            {bill.warrantyNote ? ` · ${bill.warrantyNote}` : ""}
          </p>
        )}
        {bill.paidAt && (
          <p>
            {PAYMENT_METHOD_LABELS[bill.paymentMethod!]} on {fmtDate(bill.paidAt, true)}
            {bill.paymentReference ? ` · Ref ${bill.paymentReference}` : ""}
            {bill.commissionPaise !== null ? ` · GizmoCare commission ${formatRupees(bill.commissionPaise)} (${bill.commissionPercent}%)` : ""}
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------- forms ---------- */

function JobActionForm({ leadId, action, onDone }: { leadId: string; action: JobAction; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = formText(new FormData(e.currentTarget), "note");
    if (await run(() => send("POST", `/leads/${leadId}/job`, { action, note: note || undefined }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextAreaField
        label={action === "NOT_REPAIRED" ? "Why couldn't it be repaired? (required)" : "Note (optional)"}
        name="note"
        placeholder={action === "NOT_REPAIRED" ? "e.g. Board damaged, part no longer made" : action === "TAKEN_TO_WORKSHOP" ? "e.g. Compressor needs bench repair, back in 2 days" : ""}
        errors={fieldErrors}
      />
      {action === "NOT_REPAIRED" && <p className="text-[13px] text-muted">The customer pays the visit charge only.</p>}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Save" />
    </form>
  );
}

type Row = { key: number; kind: BillItemKind; description: string; quantity: string; price: string; partQuality: PartQuality | "" };
let rowKey = 0;
const newRow = (kind: BillItemKind): Row => ({ key: ++rowKey, kind, description: "", quantity: "1", price: "", partQuality: "" });

function BillEditor({ lead, onDone }: { lead: LeadDetail; onDone: () => void }) {
  const repaired = lead.jobStatus === "REPAIRED";
  const amc = Boolean(lead.amcPlanName);
  const existing = lead.bill;
  const { run, busy, error, fieldErrors } = useAction();
  const [rows, setRows] = useState<Row[]>(
    existing?.items.length
      ? existing.items.map((i) => ({
          key: ++rowKey,
          kind: i.kind,
          description: i.description,
          quantity: String(i.quantity),
          price: String(i.unitPricePaise / 100),
          partQuality: i.partQuality ?? "",
        }))
      : repaired
        ? [newRow("PART"), newRow("LABOUR")]
        : [],
  );
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  // the vendor's own visit charge, typed on the bill (AMC visits: covered by the plan)
  const [visit, setVisit] = useState(existing && !amc ? String(existing.visitChargePaise / 100) : "");
  const [visitError, setVisitError] = useState<string | null>(null);
  const visitChargePaise = amc ? 0 : Math.round((Number(visit) || 0) * 100);

  const items = rows.map((r) => ({ quantity: Number(r.quantity) || 0, unitPricePaise: Math.round((Number(r.price) || 0) * 100) }));
  const totals = useMemo(() => billTotals({ repaired, visitChargePaise, items }), [repaired, visitChargePaise, items]);

  const update = (key: number, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    // clear that line's warning as soon as it's being fixed
    setRowErrors((errs) => {
      const rest = { ...errs };
      delete rest[key];
      return rest;
    });
  };

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    // check each row here so the message lands on the right line
    const errs: Record<number, string> = {};
    for (const r of rows) {
      if (r.description.trim().length < 2) errs[r.key] = "Describe the item";
      else if (!(Number(r.quantity) >= 1)) errs[r.key] = "Quantity must be at least 1";
      else if (r.price === "" || Number(r.price) < 0) errs[r.key] = "Enter the price";
      else if (r.kind === "PART" && !r.partQuality) errs[r.key] = "Pick original, compatible or refurbished";
    }
    setRowErrors(errs);
    const badVisit = !amc && (visit === "" || Number(visit) < 0) ? "Enter the vendor's visit charge (0 if none)" : null;
    setVisitError(badVisit);
    if (Object.keys(errs).length || badVisit) return;
    const warranty = formText(f, "warrantyDays");
    const ok = await run(() =>
      send("PUT", `/leads/${lead.id}/bill`, {
        ...(amc ? {} : { visitChargePaise }),
        items: rows.map((r) => ({
          kind: r.kind,
          description: r.description.trim(),
          quantity: Number(r.quantity),
          unitPricePaise: Math.round(Number(r.price) * 100),
          partQuality: r.kind === "PART" ? r.partQuality : null,
        })),
        ...(repaired ? { warrantyDays: warranty === "" ? null : Number(warranty), warrantyNote: formText(f, "warrantyNote") } : {}),
      }),
    );
    if (ok) onDone();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {amc ? (
        <p className="rounded-[14px] bg-tint px-4 py-3 text-[14px] text-body">AMC visit: the customer&rsquo;s plan covers the visit charge.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="visitCharge" className="text-sm text-muted">
            Vendor&rsquo;s visit charge (₹) <span className="text-bad">*</span>
          </label>
          <input
            id="visitCharge"
            className="field max-w-50"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={visit}
            onChange={(e) => {
              setVisit(e.target.value);
              setVisitError(null);
            }}
            placeholder="e.g. 250"
          />
          <p className="text-[13px] text-faint">What the vendor charges to come and look. Each vendor sets their own.</p>
          {(visitError ?? fieldErrors.visitChargePaise?.[0]) && <p className="text-[13px] text-bad">{visitError ?? fieldErrors.visitChargePaise?.[0]}</p>}
        </div>
      )}
      {!repaired ? (
        <p className="rounded-[14px] bg-card px-4 py-3 text-[15px]">The device wasn&rsquo;t repaired, so the customer pays the visit charge only. Save to make the bill.</p>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {rows.map((r) => (
              <div key={r.key} className="rounded-2xl border border-line p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <span className={`self-center rounded-full px-2.5 py-1 text-[12px] font-medium ${r.kind === "PART" ? "bg-tint text-brand-text" : "bg-card text-body"}`}>
                    {r.kind === "PART" ? "Part" : "Labour"}
                  </span>
                  <label className="flex min-w-[200px] flex-[3] flex-col gap-1 text-[13px] text-muted">
                    Description
                    <input className="field" value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} placeholder={r.kind === "PART" ? "e.g. Capacitor 35 µF" : "e.g. Gas top-up and service"} />
                  </label>
                  <label className="flex w-[80px] flex-col gap-1 text-[13px] text-muted">
                    Qty
                    <input className="field" type="number" min={1} step={1} value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} />
                  </label>
                  <label className="flex w-[120px] flex-col gap-1 text-[13px] text-muted">
                    Price (₹)
                    <input className="field" type="number" min={0} step="0.01" value={r.price} onChange={(e) => update(r.key, { price: e.target.value })} />
                  </label>
                  {r.kind === "PART" && (
                    <label className="flex w-[150px] flex-col gap-1 text-[13px] text-muted">
                      Quality
                      <select className="field" value={r.partQuality} onChange={(e) => update(r.key, { partQuality: e.target.value as PartQuality })}>
                        <option value="" disabled>
                          Pick
                        </option>
                        {PART_QUALITIES.map((q) => (
                          <option key={q} value={q}>
                            {PART_QUALITY_LABELS[q]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button type="button" aria-label="Remove line" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="mb-1 flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-card">
                    <Icon path={ICONS.close} size={16} />
                  </button>
                </div>
                {rowErrors[r.key] && <p className="mt-1.5 text-[13px] text-bad">{rowErrors[r.key]}</p>}
              </div>
            ))}
            <div className="flex gap-2">
              <button type="button" className={btnSmall} onClick={() => setRows((rs) => [...rs, newRow("PART")])}>
                + Part
              </button>
              <button type="button" className={btnSmall} onClick={() => setRows((rs) => [...rs, newRow("LABOUR")])}>
                + Labour
              </button>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
            <TextField label="Warranty (days)" name="warrantyDays" type="number" min={0} max={730} defaultValue={existing?.warrantyDays ?? ""} hint="0 if no warranty" errors={fieldErrors} required />
            <TextField label="Warranty note (optional)" name="warrantyNote" defaultValue={existing?.warrantyNote ?? ""} placeholder="e.g. Covers the new capacitor only" errors={fieldErrors} />
          </div>
        </>
      )}
      <div className="rounded-2xl bg-card p-4 text-[15px]">
        {repaired && (
          <div className="flex justify-between gap-3 text-muted">
            <span>Parts and labour</span>
            <span className="tabular-nums">{formatRupees(totals.itemsTotalPaise)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between gap-3 font-medium">
          <span>Customer pays</span>
          <span className="tabular-nums">
            {formatRupees(totals.totalPaise)}
          </span>
        </div>
        <p className="mt-1.5 text-[13px] text-faint">
          {repaired ? "The visit charge is adjusted into the repair: it isn't added on top, but the total is never below it." : "The vendor's visit charge only."}
        </p>
      </div>
      {fieldErrors.items && <p className="text-[13px] text-bad">{fieldErrors.items[0]}</p>}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel={existing ? "Save bill" : "Make bill"} />
    </form>
  );
}

function PaymentForm({ lead, bill, commissionPercent, onDone }: { lead: LeadDetail; bill: BillRow; commissionPercent: number; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const vendorJob = lead.status === "TRANSFERRED";
  // an AMC visit with nothing to pay is simply "covered by the plan"
  const methods: PaymentMethod[] = lead.amcPlanName && bill.totalPaise === 0 ? ["AMC_COVERED"] : vendorJob ? ["DIRECT_TO_VENDOR", "IN_APP"] : ["DIRECT_TO_GIZMOCARE", "IN_APP"];
  const [method, setMethod] = useState<PaymentMethod>(methods[0]!);
  const commission = vendorJob && method === "IN_APP" ? Math.round((bill.totalPaise * Math.round(commissionPercent * 100)) / 10_000) : null;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reference = formText(new FormData(e.currentTarget), "reference");
    if (await run(() => send("POST", `/leads/${lead.id}/payment`, { method, reference: reference || undefined }))) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="text-[28px] font-light tabular-nums">{formatRupees(bill.totalPaise)}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm text-muted">How did the customer pay?</legend>
        {methods.map((m) => (
          <label key={m} className="flex cursor-pointer items-center gap-3 rounded-[14px] border border-line px-4 py-3 has-[:checked]:border-tint-line has-[:checked]:bg-tint">
            <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} className="h-4 w-4 accent-[#FE4F02]" />
            {PAYMENT_METHOD_LABELS[m]}
          </label>
        ))}
      </fieldset>
      {commission !== null ? (
        <p className="text-[14px] text-muted">
          GizmoCare commission: <strong className="font-medium text-ink">{formatRupees(commission)}</strong> ({commissionPercent}%). The vendor gets {formatRupees(bill.totalPaise - commission)}.
        </p>
      ) : (
        vendorJob && <p className="text-[14px] text-muted">No commission when the customer pays the vendor directly.</p>
      )}
      <TextField label="Payment reference (optional)" name="reference" placeholder="e.g. UPI ref 1234 or 'cash'" errors={fieldErrors} />
      <FormError message={error ?? fieldErrors.method?.[0] ?? null} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Record payment" />
    </form>
  );
}

function slotHasPassed(date: string, slot: LeadDetail["timeSlot"]) {
  const h = String(TIME_SLOT_HOURS[slot].end).padStart(2, "0");
  return new Date(`${date}T${h}:00:00+05:30`).getTime() <= Date.now();
}

function ReassignForm({ lead, leadTimerMinutes, onDone }: { lead: LeadDetail; leadTimerMinutes: number; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  const [passed] = useState(() => slotHasPassed(lead.requestedDate, lead.timeSlot));
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      send("POST", `/leads/${lead.id}/reassign`, {
        reason: formText(f, "reason"),
        ...(passed ? { requestedDate: formText(f, "requestedDate"), timeSlot: formText(f, "timeSlot") } : {}),
      }),
    );
    if (ok) onDone();
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {lead.assignedVendor && (
        <p className="flex gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-[14px] text-warn">
          <Icon path={ICONS.alert} size={18} className="mt-0.5 shrink-0" />
          {lead.assignedVendor.businessName} keeps the {lead.pointsCharged ?? ""} credits they were charged. Credits aren&rsquo;t returned.
        </p>
      )}
      <p className="text-[14px] text-body">The lead goes back to Waiting with a fresh {leadTimerMinutes}-minute timer, so you can assign it to someone else.</p>
      <TextAreaField label="Reason" name="reason" placeholder="e.g. Vendor's technician is sick, can't make the slot" errors={fieldErrors} />
      {passed && (
        <>
          <p className="text-[14px] font-medium text-bad">The booked slot has passed. Agree a new day and slot with the customer.</p>
          <WhenFields errors={fieldErrors} />
        </>
      )}
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} submitLabel="Reassign" />
    </form>
  );
}
