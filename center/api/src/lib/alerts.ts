/**
 * Vendor alerts: write once, deliver in the background.
 *
 * 1. queueAlert(tx, …) writes a vendor_alerts row inside the transaction that makes the change, and
 *    tells the vendor's open screens (pg_notify is sent only if the transaction commits).
 * 2. deliverPendingAlerts() sends push notifications (Expo) and, for new jobs whose push couldn't be
 *    delivered, an SMS. It runs right after a change (kickDelivery) and every 15 s as a safety net;
 *    rows are claimed with SKIP LOCKED, so several API servers never send the same alert twice.
 *    A failed send is retried up to 3 times.
 * Texts come from packages/i18n (alertText), in the vendor's own language. Alerts never contain
 * customer names, phone numbers or addresses: those stay behind login in the app.
 */
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { alertText, createT } from "@gizmocare/i18n";
import { formatRupees, TIME_SLOT_LABELS, type AlertDelivery, type TimeSlot, type VendorAlertKind, type VendorLiveEvent } from "@gizmocare/shared";
import { db } from "../db/client.js";
import type { Tx } from "./points.js";
import { vendorAlerts, vendorPushTokens, vendors } from "../db/schema.js";
import { env, isProd } from "./env.js";
import { logger } from "./logger.js";
import { runJob } from "./background.js";
import { jobSmsEnabled, sendJobSms } from "./sms.js";

export const VENDOR_CHANNEL = "gizmocare_vendor";
const MAX_ATTEMPTS = 3;

type AlertData = Record<string, string | number | null>;

/** "Wed, 23 Dec, 12 – 3 pm" in India time. */
export const fmtVisit = (date: string, slot: TimeSlot) =>
  `${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00+05:30`))}, ${TIME_SLOT_LABELS[slot]}`;
export const fmtMoney = formatRupees;

/** Writes the alert in the caller's transaction and pings the vendor's open screens on commit. */
export async function queueAlert(tx: Tx | typeof db, a: { vendorId: string; kind: VendorAlertKind; data?: AlertData; leadId?: string | null }) {
  const [row] = await tx
    .insert(vendorAlerts)
    .values({
      vendorId: a.vendorId,
      kind: a.kind,
      data: a.data ?? {},
      leadId: a.leadId ?? null,
      pushStatus: env.PUSH_DRIVER === "off" ? "OFF" : "PENDING",
      // SMS is only for new jobs, and only as a backup when the push doesn't get through (decided at send time)
      smsStatus: a.kind === "NEW_JOB" ? (jobSmsEnabled() ? "PENDING" : "OFF") : "NONE",
    })
    .returning({ id: vendorAlerts.id });
  const event: VendorLiveEvent = { kind: "alert", alertKind: a.kind, leadId: a.leadId ?? null };
  await tx.execute(sql`select pg_notify(${VENDOR_CHANNEL}, ${JSON.stringify({ vendorId: a.vendorId, event })})`);
  return row!.id;
}

/** Starts a delivery round soon, without making the request wait for it. */
export function kickDelivery() {
  setImmediate(() => void runJob("Alert delivery", deliverPendingAlerts));
}

/* ---------- push ---------- */

type PushMessage = { to: string; title: string; body: string; data: Record<string, unknown>; sound: "default"; channelId: string; priority: "high" };
const loggedPushes: PushMessage[] = [];
/** Test helper: pushes "sent" by the log driver. */
export const sentPushes = () => loggedPushes;

/** Sends to Expo. Returns per-message results; forgets phones Expo says are gone. */
async function sendExpo(messages: PushMessage[]): Promise<boolean[]> {
  if (env.PUSH_DRIVER === "log") {
    if (isProd) throw new Error("PUSH_DRIVER=log is not allowed in production");
    loggedPushes.push(...messages);
    if (env.NODE_ENV !== "test") for (const m of messages) logger.info({ title: m.title }, "DEV ONLY push");
    return messages.map(() => true);
  }
  const res = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}) },
    body: JSON.stringify(messages),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Expo push answered ${res.status}`);
  const body = (await res.json()) as { data?: { status: "ok" | "error"; details?: { error?: string } }[] };
  const tickets = body.data ?? [];
  const gone = messages.filter((_, i) => tickets[i]?.details?.error === "DeviceNotRegistered").map((m) => m.to);
  if (gone.length) await db.delete(vendorPushTokens).where(inArray(vendorPushTokens.token, gone));
  return messages.map((_, i) => tickets[i]?.status === "ok");
}

/* ---------- delivery round ---------- */

let running = false;

export async function deliverPendingAlerts(limit = 50) {
  if (running) return; // one round at a time per server
  running = true;
  try {
    // claim a batch (other servers skip these rows) and count the attempt
    const batch = await db.transaction(async (tx) => {
      const rows = await tx
        .select({ a: vendorAlerts, phone: vendors.phone, language: vendors.language })
        .from(vendorAlerts)
        .innerJoin(vendors, eq(vendors.id, vendorAlerts.vendorId))
        .where(and(or(eq(vendorAlerts.pushStatus, "PENDING"), eq(vendorAlerts.smsStatus, "PENDING")), lt(vendorAlerts.attempts, MAX_ATTEMPTS)))
        .orderBy(vendorAlerts.createdAt)
        .limit(limit)
        .for("update", { of: vendorAlerts, skipLocked: true });
      if (rows.length)
        await tx
          .update(vendorAlerts)
          .set({ attempts: sql`${vendorAlerts.attempts} + 1` })
          .where(inArray(vendorAlerts.id, rows.map((r) => r.a.id)));
      return rows;
    });

    for (const { a, phone, language } of batch) {
      const attempt = a.attempts + 1;
      const last = attempt >= MAX_ATTEMPTS;
      let push = a.pushStatus as AlertDelivery;
      let sms = a.smsStatus as AlertDelivery;
      let error: string | null = null;
      const { title, body } = alertText(createT(language), a.kind, a.data);

      if (push === "PENDING") {
        try {
          const tokens = await db.select({ token: vendorPushTokens.token }).from(vendorPushTokens).where(eq(vendorPushTokens.vendorId, a.vendorId));
          if (!tokens.length) push = "NO_DEVICE";
          else {
            const ok = await sendExpo(
              tokens.map((tk) => ({
                to: tk.token,
                title,
                body,
                data: { alertId: a.id, kind: a.kind, leadId: a.leadId },
                sound: "default",
                channelId: a.kind === "NEW_JOB" ? "jobs" : "default",
                priority: "high",
              })),
            );
            push = ok.some(Boolean) ? "SENT" : last ? "FAILED" : "PENDING";
          }
        } catch (e) {
          error = `push: ${(e as Error).message}`;
          push = last ? "FAILED" : "PENDING";
        }
      }

      // SMS backup for new jobs: only once the push is settled and didn't reach a phone
      if (sms === "PENDING" && push !== "PENDING") {
        if (push === "SENT") sms = "NONE";
        else
          try {
            await sendJobSms(phone, { service: String(a.data.service ?? ""), area: String(a.data.area ?? ""), when: String(a.data.when ?? "") });
            sms = "SENT";
          } catch (e) {
            error = `${error ? `${error}; ` : ""}sms: ${(e as Error).message}`;
            sms = last ? "FAILED" : "PENDING";
          }
      }

      const done = push !== "PENDING" && sms !== "PENDING";
      await db
        .update(vendorAlerts)
        .set({ pushStatus: push, smsStatus: sms, lastError: error, ...(done ? { deliveredAt: new Date() } : {}), updatedAt: new Date() })
        .where(eq(vendorAlerts.id, a.id));
      if (error) logger.warn({ alertId: a.id, kind: a.kind, attempt, error }, "Alert not delivered yet");
    }
  } finally {
    running = false;
  }
}

/**
 * Plans ending within 3 days: one PLAN_ENDING alert per subscription (checked hourly).
 */
export async function alertPlansEnding() {
  const rows = await db.execute<{ id: string; vendor_id: string; ends_at: Date; plan: string }>(sql`
    select s.id, s.vendor_id, s.ends_at, p.name as plan
    from vendor_subscriptions s join plans p on p.id = s.plan_id
    where s.status = 'ACTIVE' and s.ends_at > now() and s.ends_at <= now() + interval '3 days'
      and not exists (select 1 from vendor_alerts a where a.kind = 'PLAN_ENDING' and a.data->>'subscriptionId' = s.id::text)`);
  if (!rows.rows.length) return 0;
  await db.transaction(async (tx) => {
    for (const r of rows.rows) {
      const endsAt = new Date(r.ends_at);
      await queueAlert(tx, {
        vendorId: r.vendor_id,
        kind: "PLAN_ENDING",
        data: {
          plan: r.plan,
          days: Math.max(1, Math.ceil((endsAt.getTime() - Date.now()) / 86_400_000)),
          date: new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(endsAt),
          subscriptionId: r.id,
        },
      });
    }
  });
  kickDelivery();
  return rows.rows.length;
}
