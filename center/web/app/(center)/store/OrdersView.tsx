"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { formatRupees, PART_QUALITY_LABELS, STORE_ORDER_STATUS_LABELS, type StoreOrderRow, type StoreOrderStatus } from "@gizmocare/shared";
import { btnPrimary, btnSecondary, EmptyState, FilterPills, TableBox } from "@/components/ui/bits";
import { Dialog } from "@/components/ui/Dialog";
import { FormActions, FormError, formText, TextAreaField, TextField } from "@/components/ui/form";
import { fmtDate, send, useAction } from "@/lib/client-api";
import { ORDER_TAB_LABELS as TAB_LABEL, ORDER_TABS, type OrderTab } from "./orderTabs";

const TONE: Record<StoreOrderStatus, string> = {
  PENDING_PAYMENT: "bg-card text-muted",
  PAID: "bg-warn-bg text-warn",
  PACKED: "bg-tint text-brand-text",
  SHIPPED: "bg-tint text-brand-text",
  DELIVERED: "bg-ok-bg text-ok",
  CANCELLED: "bg-card text-muted",
};

function StatusBadge({ status }: { status: StoreOrderStatus }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium ${TONE[status]}`}>{STORE_ORDER_STATUS_LABELS[status]}</span>;
}

export function OrdersView({ tabs, status, q, orders, canCancel }: { tabs: ReactNode; status: OrderTab; q: string; orders: StoreOrderRow[]; canCancel: boolean }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  // look the order up in fresh data, so the drawer shows the new status after an action
  const open = orders.find((o) => o.id === openId) ?? null;
  const qs = (s: OrderTab) => `/store?tab=orders&status=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}`;

  return (
    <section className="mt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {tabs}
        <form action="/store" className="flex gap-2">
          <input type="hidden" name="tab" value="orders" />
          <input type="hidden" name="status" value={status} />
          <label className="sr-only" htmlFor="order-q">
            Search orders
          </label>
          <input id="order-q" name="q" defaultValue={q} placeholder="Name, phone or pincode" className="field w-60" />
        </form>
      </div>
      <div className="mb-4">
        <FilterPills label="Order status" items={ORDER_TABS.map((s) => ({ href: qs(s), label: TAB_LABEL[s], active: s === status }))} />
      </div>

      {orders.length === 0 ? (
        <EmptyState>{q ? "No orders match this search." : status === "open" ? "Nothing to pack or ship right now." : `No ${TAB_LABEL[status].toLowerCase()} orders.`}</EmptyState>
      ) : (
        <TableBox minWidth={900}>
          <thead>
            <tr>
              <th>Order</th>
              <th>Customer</th>
              <th>Items</th>
              <th>Ship to</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const count = o.items.reduce((n, i) => n + i.quantity, 0);
              return (
                <tr key={o.id} className="cursor-pointer hover:bg-card" onClick={() => setOpenId(o.id)}>
                  <td>
                    <button type="button" className="cursor-pointer font-medium text-ink hover:text-brand-text" onClick={() => setOpenId(o.id)}>
                      {o.ref}
                    </button>
                    <span className="block text-[13px] text-muted">{fmtDate(o.createdAt, true)}</span>
                  </td>
                  <td>
                    <span className="font-medium">{o.shipping.name}</span>
                    <span className="block text-[13px] text-muted">{o.shipping.phone}</span>
                  </td>
                  <td className="max-w-65">
                    <span className="block truncate">{o.items[0] ? `${o.items[0].quantity} × ${o.items[0].name}` : "—"}</span>
                    <span className="block text-[13px] text-muted">
                      {o.items.length > 1 ? `+ ${o.items.length - 1} more product${o.items.length > 2 ? "s" : ""} · ${count} items` : `${count} item${count === 1 ? "" : "s"}`}
                    </span>
                  </td>
                  <td>
                    {o.shipping.city}
                    <span className="block text-[13px] text-muted">{o.shipping.pincode}</span>
                  </td>
                  <td className="font-medium tabular-nums">{formatRupees(o.totalPaise)}</td>
                  <td>
                    <StatusBadge status={o.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableBox>
      )}

      <Dialog drawer open={open !== null} onClose={() => setOpenId(null)} title={open ? `Order ${open.ref}` : "Order"} description={open ? `Placed ${fmtDate(open.createdAt, true)}` : undefined}>
        {open && <OrderDetail order={open} canCancel={canCancel} onClose={() => setOpenId(null)} onChanged={() => router.refresh()} />}
      </Dialog>
    </section>
  );
}

/** Everything about one order, and the next step for the team. */
function OrderDetail({ order: o, canCancel, onClose, onChanged }: { order: StoreOrderRow; canCancel: boolean; onClose: () => void; onChanged: () => void }) {
  const [step, setStep] = useState<"ship" | "cancel" | null>(null);
  const timeline: [string, string | null][] = [
    ["Ordered", o.createdAt],
    ["Paid", o.paidAt],
    ["Shipped", o.shippedAt],
    ["Delivered", o.deliveredAt],
  ];

  if (step === "ship") return <ShipForm id={o.id} onDone={() => setStep(null)} />;
  if (step === "cancel") return <CancelForm id={o.id} onDone={() => setStep(null)} />;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <StatusBadge status={o.status} />
        <span className="text-[22px] font-medium tabular-nums">{formatRupees(o.totalPaise)}</span>
      </div>

      <ol className="m-0 grid list-none grid-cols-4 gap-1.5 p-0" aria-label="Progress">
        {timeline.map(([label, at]) => (
          <li key={label} className="flex flex-col gap-1.5">
            <span className={`h-1.5 rounded-full ${at && o.status !== "CANCELLED" ? "bg-brand" : "bg-line"}`} />
            <span className={`text-[13px] ${at ? "font-medium text-ink" : "text-faint"}`}>{label}</span>
            <span className="text-[12px] text-faint">{at ? fmtDate(at, true) : "—"}</span>
          </li>
        ))}
      </ol>

      <Section title="Items">
        <ul className="flex flex-col gap-2 text-[15px]">
          {o.items.map((i) => (
            <li key={i.productId} className="flex justify-between gap-3">
              <span>
                {i.quantity} × {i.name}
                {i.partQuality && <span className="block text-[13px] text-muted">{PART_QUALITY_LABELS[i.partQuality]}{i.warrantyDays ? ` · ${i.warrantyDays} days warranty` : ""}</span>}
              </span>
              <span className="tabular-nums">{formatRupees(i.lineTotalPaise)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 border-t border-line pt-2 text-[14px] text-muted">
            <span>Delivery</span>
            <span className="tabular-nums">{o.shippingPaise ? formatRupees(o.shippingPaise) : "Free"}</span>
          </li>
          <li className="flex justify-between gap-3 font-medium">
            <span>Total</span>
            <span className="tabular-nums">{formatRupees(o.totalPaise)}</span>
          </li>
        </ul>
      </Section>

      <Section title="Deliver to">
        <p className="font-medium">{o.shipping.name}</p>
        <p className="text-body">
          {o.shipping.addressLine}, {o.shipping.city}, {o.shipping.state} {o.shipping.pincode}
        </p>
        <a href={`tel:${o.shipping.phone}`} className="text-[14px] text-brand-text no-underline hover:underline">
          {o.shipping.phone}
        </a>
      </Section>

      {(o.courierName || o.paymentReference || o.cancelReason) && (
        <Section title="Payment and shipping">
          <dl className="m-0 grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 text-[14px]">
            {o.paymentReference && (
              <>
                <dt className="text-muted">Payment</dt>
                <dd className="m-0 break-all">{o.paymentReference}</dd>
              </>
            )}
            {o.courierName && (
              <>
                <dt className="text-muted">Courier</dt>
                <dd className="m-0">
                  {o.courierName} · {o.trackingNumber}
                  {o.trackingUrl && (
                    <>
                      {" · "}
                      <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer">
                        Track
                      </a>
                    </>
                  )}
                </dd>
              </>
            )}
            {o.cancelReason && (
              <>
                <dt className="text-muted">Cancelled</dt>
                <dd className="m-0">{o.cancelReason}</dd>
              </>
            )}
          </dl>
        </Section>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        {canCancel && ["PENDING_PAYMENT", "PAID", "PACKED"].includes(o.status) && (
          <button type="button" className={btnSecondary} onClick={() => setStep("cancel")}>
            Cancel order
          </button>
        )}
        {o.status === "PAID" && <MoveButton id={o.id} to="PACKED" label="Mark packed" onDone={onChanged} />}
        {(o.status === "PAID" || o.status === "PACKED") && (
          <button type="button" className={btnPrimary} onClick={() => setStep("ship")}>
            Mark shipped
          </button>
        )}
        {o.status === "SHIPPED" && <MoveButton id={o.id} to="DELIVERED" label="Mark delivered" primary onDone={onChanged} />}
        {(o.status === "DELIVERED" || o.status === "CANCELLED" || o.status === "PENDING_PAYMENT") && !canCancel && (
          <button type="button" className={btnSecondary} onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {o.status === "PENDING_PAYMENT" && <p className="-mt-3 text-[13px] text-faint">Nothing to do until the customer pays. Unpaid orders stop showing to the customer after a day.</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line p-4">
      <h3 className="mb-2 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">{title}</h3>
      {children}
    </section>
  );
}

function MoveButton({ id, to, label, primary, onDone }: { id: string; to: "PACKED" | "DELIVERED"; label: string; primary?: boolean; onDone: () => void }) {
  const { run, busy, error } = useAction();
  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={busy}
        className={primary ? btnPrimary : btnSecondary}
        onClick={async () => {
          if (await run(() => send("POST", `/store-orders/${id}/status`, { to }))) onDone();
        }}
      >
        {label}
      </button>
      {error && <span className="text-[13px] text-bad">{error}</span>}
    </span>
  );
}

function ShipForm({ id, onDone }: { id: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const url = formText(f, "trackingUrl");
        if (await run(() => send("POST", `/store-orders/${id}/status`, { to: "SHIPPED", courierName: formText(f, "courierName"), trackingNumber: formText(f, "trackingNumber"), ...(url ? { trackingUrl: url } : {}) }))) onDone();
      }}
    >
      <p className="text-[14px] text-body">The customer sees the courier and tracking number on the website, under Your orders.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Courier" name="courierName" placeholder="e.g. Delhivery" errors={fieldErrors} required />
        <TextField label="Tracking number" name="trackingNumber" errors={fieldErrors} required />
      </div>
      <TextField label="Tracking link (optional)" name="trackingUrl" type="url" placeholder="https://…" errors={fieldErrors} />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} cancelLabel="Back" submitLabel="Mark shipped" />
    </form>
  );
}

function CancelForm({ id, onDone }: { id: string; onDone: () => void }) {
  const { run, busy, error, fieldErrors } = useAction();
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => send("POST", `/store-orders/${id}/cancel`, { reason: formText(new FormData(e.currentTarget), "reason") }))) onDone();
      }}
    >
      <p className="rounded-[14px] bg-bad-bg px-4 py-3 text-[14px] text-bad">Paid items go back into stock. Refund the payment in the Razorpay dashboard, then call the customer.</p>
      <TextAreaField label="Why is it cancelled?" name="reason" errors={fieldErrors} required />
      <FormError message={error} />
      <FormActions busy={busy} onCancel={onDone} cancelLabel="Back" submitLabel="Cancel order" />
    </form>
  );
}
