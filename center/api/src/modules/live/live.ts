/**
 * Live updates for Center screens.
 *
 * How it works (simple words): whenever something happens to a lead, the database sends a short
 * message ("lead X changed") on the `gizmocare_live` channel (trigger in migration 0003). Every API
 * server listens on that channel and forwards the message to the Center screens that are open
 * (server-sent events on GET /live). The screen then re-loads its data. Messages carry only ids and
 * event types, never customer details.
 */
import { Router, type Response } from "express";
import { and, count, countDistinct, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import pg from "pg";
import { z } from "zod";
import { NOTIFICATION_KINDS, type CustomerLiveEvent, type LiveEvent, type NavCounts, type NotificationKind, type NotificationRow, type VendorLiveEvent } from "@gizmocare/shared";
import { requireCustomer } from "../../middleware/customerAuth.js";
import { VENDOR_CHANNEL } from "../../lib/alerts.js";
import { requireVendor } from "../../middleware/vendorAuth.js";
import { db } from "../../db/client.js";
import { areas, customerFlags, customers, leadEvents, leads, services, staffUsers, vendorComplaints, vendorDocuments } from "../../db/schema.js";
import { env } from "../../lib/env.js";
import { logger } from "../../lib/logger.js";
import { isConnectionError } from "../../lib/background.js";
import { requireStaff } from "../../middleware/auth.js";
import { listOpenPlanRequests } from "../vendors/planRequests.js";

const CHANNEL = "gizmocare_live";
const streams = new Set<Response>();
/** Vendor app screens that are open, per vendor (they only ever get their own changes). */
const vendorStreams = new Map<string, Set<Response>>();

function sendToVendor(vendorId: string, event: VendorLiveEvent) {
  for (const res of vendorStreams.get(vendorId) ?? []) res.write(`event: change\ndata: ${JSON.stringify(event)}\n\n`);
}

/** A lead changed: if it's a vendor's job and that vendor has the app open, tell them (ids only). */
async function forwardLeadToVendor(payload: string) {
  if (vendorStreams.size === 0) return;
  let parsed: { kind?: string; leadId?: string };
  try {
    parsed = JSON.parse(payload) as typeof parsed;
  } catch {
    return;
  }
  if (parsed.kind !== "lead" || !parsed.leadId) return;
  const [lead] = await db.select({ vendorId: leads.assignedVendorId }).from(leads).where(eq(leads.id, parsed.leadId));
  if (lead?.vendorId && vendorStreams.has(lead.vendorId)) sendToVendor(lead.vendorId, { kind: "job", leadId: parsed.leadId });
}
/** Customer website screens that are open, per verified phone number (only their own bookings). */
const customerStreams = new Map<string, Set<Response>>();

async function forwardLeadToCustomer(payload: string) {
  if (customerStreams.size === 0) return;
  let parsed: { kind?: string; leadId?: string };
  try {
    parsed = JSON.parse(payload) as typeof parsed;
  } catch {
    return;
  }
  if (parsed.kind !== "lead" || !parsed.leadId) return;
  const [row] = await db.select({ phone: customers.phone }).from(leads).innerJoin(customers, eq(customers.id, leads.customerId)).where(eq(leads.id, parsed.leadId));
  const event: CustomerLiveEvent = { kind: "booking", leadId: parsed.leadId };
  for (const res of customerStreams.get(row?.phone ?? "") ?? []) res.write(`event: change\ndata: ${JSON.stringify(event)}\n\n`);
}
let listener: pg.Client | null = null;

function broadcast(payload: string) {
  for (const res of streams) res.write(`event: change\ndata: ${payload}\n\n`);
}

/** LISTEN needs a direct connection: a pooler (like Neon's "-pooler" host) never delivers the messages. */
export function listenUrl(url: string, direct = process.env.LIVE_DATABASE_URL) {
  if (direct) return direct;
  const u = new URL(url);
  if (u.hostname.endsWith(".neon.tech")) u.hostname = u.hostname.replace("-pooler.", ".");
  return u.toString();
}

let stopped = false;

/** Starts listening to the database channel. Reconnects by itself if the connection drops. */
export async function startLiveListener() {
  stopped = false;
  const client = new pg.Client({ connectionString: listenUrl(env.DATABASE_URL) });
  let retrying = false;
  const retry = (err?: unknown) => {
    if (retrying || stopped) return;
    retrying = true;
    listener = null;
    // a dropped connection is expected now and then: one short line, no stack trace
    if (isConnectionError(err) || !err) logger.warn("Live updates disconnected (internet or database connection dropped), reconnecting in 5 s");
    else logger.warn({ err }, "Live listener is not connected, retrying in 5 s");
    void client.end().catch(() => undefined);
    setTimeout(() => void startLiveListener().catch(() => undefined), 5000).unref();
  };
  client.on("notification", (msg) => {
    if (!msg.payload) return;
    if (msg.channel === CHANNEL) {
      broadcast(msg.payload);
      void forwardLeadToVendor(msg.payload).catch((err) => logger.warn({ err }, "Couldn't forward a change to a vendor"));
      void forwardLeadToCustomer(msg.payload).catch((err) => logger.warn({ err }, "Couldn't forward a change to a customer"));
    } else if (msg.channel === VENDOR_CHANNEL) {
      try {
        const { vendorId, event } = JSON.parse(msg.payload) as { vendorId: string; event: VendorLiveEvent };
        sendToVendor(vendorId, event);
      } catch {
        /* ignore a malformed message */
      }
    }
  });
  client.on("error", retry);
  client.on("end", () => retry());
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    await client.query(`LISTEN ${VENDOR_CHANNEL}`);
  } catch (err) {
    retry(err);
    throw err;
  }
  listener = client;
  logger.info("Live updates listening");
}

export async function stopLiveListener() {
  stopped = true;
  for (const res of streams) res.end();
  streams.clear();
  for (const set of vendorStreams.values()) for (const res of set) res.end();
  vendorStreams.clear();
  for (const set of customerStreams.values()) for (const res of set) res.end();
  customerStreams.clear();
  await listener?.end().catch(() => undefined);
  listener = null;
}

/** For changes that don't go through lead_events (flags, vendor money). */
export async function notifyLive(event: LiveEvent) {
  await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(event)})`);
}

export async function getNavCounts(): Promise<NavCounts> {
  const [w] = await db.select({ n: count() }).from(leads).where(eq(leads.status, "NEW"));
  const [o] = await db
    .select({ n: count() })
    .from(leads)
    .where(and(eq(leads.status, "NEW"), lt(leads.assignDeadlineAt, new Date())));
  const [f] = await db.select({ n: count() }).from(customerFlags).where(eq(customerFlags.status, "OPEN"));
  const [c] = await db.select({ n: count() }).from(vendorComplaints).where(eq(vendorComplaints.status, "OPEN"));
  const [d] = await db.select({ n: countDistinct(vendorDocuments.vendorId) }).from(vendorDocuments).where(eq(vendorDocuments.status, "PENDING"));
  return { waiting: w?.n ?? 0, overdue: o?.n ?? 0, openFlags: f?.n ?? 0, openComplaints: c?.n ?? 0, docsToReview: d?.n ?? 0 };
}

const KINDS = {
  CREATED: { title: "New lead", tone: "info" },
  TIMER_ENDED: { title: "Lead overdue", tone: "alert" },
  FLAGGED: { title: "Customer flagged", tone: "alert" },
  COMPLAINED: { title: "Customer complaint", tone: "alert" },
} as const;
const SOURCE_TITLE = { WEB: "New website booking", APP: "New app booking", PHONE: "New phone booking" } as const;
const SLOT_TEXT: Record<string, string> = { "09-12": "9–12 am", "12-15": "12–3 pm", "15-18": "3–6 pm", "18-21": "6–9 pm" };
const short = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The customer's words in quotes; nothing when they didn't write any. */
const problemText = (s: string) => (!s.trim() || /^not specified$/i.test(s.trim()) ? "" : `"${short(s)}"`);
/** "2026-12-30" → "30 Dec" (the booked day, no time zone involved). */
const dayText = (d: string) => {
  const [, m, day] = d.split("-").map(Number);
  return m && day ? `${day} ${MONTHS[m - 1]}` : d;
};

const KIND_EVENTS: Record<NotificationKind, (keyof typeof KINDS)[]> = { bookings: ["CREATED"], overdue: ["TIMER_ENDED"], flags: ["FLAGGED"], complaints: ["COMPLAINED"] };

/**
 * Things worth a look, newest first. Staff-only endpoint, so it includes the customer's name.
 * The bell asks for the latest 20; Settings → Notifications pages back with `before` and can filter by kind.
 * Account requests are for admins, and only on the first unfiltered page.
 */
export async function getNotifications(isAdmin: boolean, opts: { limit?: number; before?: Date; kind?: NotificationKind } = {}): Promise<NotificationRow[]> {
  const limit = opts.limit ?? 20;
  const types = opts.kind ? KIND_EVENTS[opts.kind] : (Object.keys(KINDS) as (keyof typeof KINDS)[]);
  const events = await db
    .select({
      id: leadEvents.id,
      type: leadEvents.type,
      payload: leadEvents.payload,
      at: leadEvents.createdAt,
      leadId: leadEvents.leadId,
      service: services.name,
      area: areas.name,
      customer: customers.name,
      problem: leads.problemText,
      source: leads.source,
      date: leads.requestedDate,
      slot: leads.timeSlot,
    })
    .from(leadEvents)
    .innerJoin(leads, eq(leads.id, leadEvents.leadId))
    .innerJoin(customers, eq(customers.id, leads.customerId))
    .innerJoin(services, eq(services.id, leads.serviceId))
    .innerJoin(areas, eq(areas.id, leads.areaId))
    .where(and(inArray(leadEvents.type, types), opts.before ? lt(leadEvents.createdAt, opts.before) : undefined))
    .orderBy(desc(leadEvents.createdAt))
    .limit(limit);
  const rows: NotificationRow[] = events.map((e) => ({
    id: e.id,
    ...KINDS[e.type as keyof typeof KINDS],
    title: e.type === "CREATED" ? SOURCE_TITLE[e.source] : KINDS[e.type as keyof typeof KINDS].title,
    body: `${e.customer} · ${e.service} · ${e.area}`,
    detail:
      e.type === "COMPLAINED"
        ? `"${short(String((e.payload as { note?: unknown }).note ?? ""))}"`
        : [problemText(e.problem), `${dayText(e.date)}, ${SLOT_TEXT[e.slot] ?? e.slot}`].filter(Boolean).join(" · "),
    href: e.type === "COMPLAINED" ? "/complaints" : `/leads/${e.leadId}`,
    at: e.at.toISOString(),
  }));
  // partners asking for a plan in their app: on the first unfiltered page, like account requests
  if (!opts.before && !opts.kind) {
    const asks = await listOpenPlanRequests(limit);
    rows.push(
      ...asks.map((r): NotificationRow => ({ id: r.id, tone: "info", title: "Plan request", body: `${r.vendorName} wants the ${r.planName} plan`, href: `/vendors/${r.vendorId}`, at: r.createdAt.toISOString() })),
    );
  }
  if (isAdmin && !opts.before && !opts.kind) {
    const pending = await db.select().from(staffUsers).where(and(eq(staffUsers.pendingApproval, true), isNotNull(staffUsers.emailVerifiedAt)));
    rows.push(
      ...pending.map((u): NotificationRow => ({ id: u.id, tone: "info", title: "Account waiting for approval", body: u.name, href: "/settings", at: u.createdAt.toISOString() })),
    );
  }
  return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/**
 * On Vercel a function can't keep a stream open, and there's no listener to feed it.
 * Answering 204 makes the browser stop trying; Center screens refresh by themselves every minute instead.
 */
const noStreams = process.env.VERCEL === "1";

export const liveRouter = Router();
liveRouter.use(requireStaff);

/** GET /live — a stream that stays open; each change arrives as an "event: change" line. */
liveRouter.get("/", (req, res) => {
  if (noStreams) return void res.status(204).end();
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no", // tell nginx not to hold messages back
  });
  res.write(`retry: 5000\n\n`);
  streams.add(res);
  // a small "still here" line every 25 s keeps proxies from closing the connection
  const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
  req.on("close", () => {
    clearInterval(ping);
    streams.delete(res);
  });
});

const notificationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.iso.datetime({ offset: true }).optional(),
  kind: z.enum(NOTIFICATION_KINDS).optional(),
});

liveRouter.get("/notifications", async (req, res) => {
  const q = notificationQuery.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid notification filter" } });
  const { limit, before, kind } = q.data;
  res.json({ notifications: await getNotifications(res.locals.staff?.role === "ADMIN", { limit, before: before ? new Date(before) : undefined, kind }) });
});

liveRouter.get("/counts", async (_req, res) => {
  res.json({ counts: await getNavCounts() });
});

/** GET /vendor/live — the vendor web app's stream: only this vendor's job changes and alerts. */
export const vendorLiveRouter = Router();
vendorLiveRouter.use(requireVendor);
vendorLiveRouter.get("/", (req, res) => {
  if (noStreams) return void res.status(204).end();
  const vendorId = res.locals.vendor!.id;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write(`retry: 5000\n\n`);
  const set = vendorStreams.get(vendorId) ?? new Set<Response>();
  set.add(res);
  vendorStreams.set(vendorId, set);
  const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
  req.on("close", () => {
    clearInterval(ping);
    set.delete(res);
    if (set.size === 0) vendorStreams.delete(vendorId);
  });
});


/** GET /customer/live — the customer website's stream: changes to bookings made with this phone number only. */
export const customerLiveRouter = Router();
customerLiveRouter.use(requireCustomer);
customerLiveRouter.get("/", (req, res) => {
  if (noStreams) return void res.status(204).end();
  const phone = res.locals.customerPhone!;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write(`retry: 5000\n\n`);
  const set = customerStreams.get(phone) ?? new Set<Response>();
  set.add(res);
  customerStreams.set(phone, set);
  const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
  req.on("close", () => {
    clearInterval(ping);
    set.delete(res);
    if (set.size === 0) customerStreams.delete(phone);
  });
});
