import { Router } from "express";
import { sql, type SQLWrapper } from "drizzle-orm";
import { db } from "../../db/client.js";
import { leads } from "../../db/schema.js";
import { DASHBOARD_RANGES, EDITOR_ROLES, LEAD_STATUS_LABELS, type DashboardAnalytics, type DashboardRange, type LeadStatus } from "@gizmocare/shared";
import { requireRole, requireStaff } from "../../middleware/auth.js";

export const dashboardRouter = Router();

/** GET /dashboard/summary — the four numbers on the Center home page. "Today" is India time. */
dashboardRouter.get("/summary", requireStaff, async (_req, res) => {
  const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
  const localDay = (col: SQLWrapper) => sql`(${col} at time zone 'Asia/Kolkata')::date`;

  const [row] = await db
    .select({
      newToday: sql<number>`count(*) filter (where ${localDay(leads.createdAt)} = ${today})::int`,
      waitingToAssign: sql<number>`count(*) filter (where ${leads.status} = 'NEW')::int`,
      overdue: sql<number>`count(*) filter (where ${leads.status} = 'NEW' and ${leads.assignDeadlineAt} < now())::int`,
      transferredToday: sql<number>`count(*) filter (where ${leads.status} = 'TRANSFERRED' and ${localDay(leads.assignedAt)} = ${today})::int`,
      inHouseToday: sql<number>`count(*) filter (where ${leads.status} = 'IN_HOUSE' and ${localDay(leads.assignedAt)} = ${today})::int`,
    })
    .from(leads);

  res.json({ summary: row });
});

const rangeOf = (q: unknown): DashboardRange => (DASHBOARD_RANGES.includes(q as DashboardRange) ? (q as DashboardRange) : "month");

/** The charts and shortcut numbers on the Center home page (India time), for the chosen period. Also what the export file is built from. */
async function analyticsFor(range: DashboardRange): Promise<DashboardAnalytics> {
  const rows = async <T>(query: SQLWrapper) => (await db.execute(query)).rows as T[];
  const monthStart = sql`date_trunc('month', now() at time zone 'Asia/Kolkata')`;
  const granularity = range === "year" ? "month" : "day";
  const today = sql`(now() at time zone 'Asia/Kolkata')::date`;
  // first day covered by the chosen period (India time); the numbers come from a fixed list, never from the request
  const sinceDay = range === "week" ? sql`(${today} - 6)` : range === "month" ? sql`(${today} - 29)` : sql`(${monthStart} - interval '11 months')::date`;
  const localDay = (col: string) => sql.raw(`(${col} at time zone 'Asia/Kolkata')::date`);
  const series =
    granularity === "month"
      ? sql`
      with buckets as (select generate_series(${monthStart} - interval '11 months', ${monthStart}, interval '1 month')::date as d)
      select to_char(d, 'YYYY-MM-DD') as date,
             (select count(*) from leads l where date_trunc('month', l.created_at at time zone 'Asia/Kolkata')::date = d)::int as created,
             (select count(*) from leads l where l.assigned_at is not null and date_trunc('month', l.assigned_at at time zone 'Asia/Kolkata')::date = d)::int as assigned
      from buckets order by d`
      : sql`
      with buckets as (select generate_series(${sinceDay}, ${today}, interval '1 day')::date as d)
      select to_char(d, 'YYYY-MM-DD') as date,
             (select count(*) from leads l where ${localDay("l.created_at")} = d)::int as created,
             (select count(*) from leads l where l.assigned_at is not null and ${localDay("l.assigned_at")} = d)::int as assigned
      from buckets order by d`;

  const [[totals], daily, byStatus, byService, topAreas, topVendors] = await Promise.all([
    rows<DashboardAnalytics["totals"]>(sql`
      select
        (select count(*) from leads where (created_at at time zone 'Asia/Kolkata') >= ${monthStart})::int as "leadsThisMonth",
        (select count(*) from leads where (created_at at time zone 'Asia/Kolkata') >= ${monthStart} - interval '1 month'
                                      and (created_at at time zone 'Asia/Kolkata') < ${monthStart})::int as "leadsLastMonth",
        (select count(*) from vendors where status = 'APPROVED')::int as "vendorsApproved",
        (select count(*) from vendors where status = 'PENDING')::int as "vendorsPending",
        (select count(*) from vendors v where v.status = 'APPROVED'
           and coalesce((select sum(change) from points_ledger p where p.vendor_id = v.id), 0)
               < coalesce((select (value #>> '{}')::int from app_settings where key = 'lowPointsThreshold'), 20))::int as "vendorsLowPoints",
        ((select count(*) from vendor_technicians where is_active) + (select count(*) from in_house_technicians where is_active))::int as technicians,
        (select count(*) from vendor_subscriptions where status = 'ACTIVE' and ends_at > now())::int as "activePlans",
        (select count(*) from customer_flags where status = 'OPEN')::int as "openFlags",
        (select count(*) from leads where status in ('TRANSFERRED','IN_HOUSE') and job_status <> 'COMPLETED')::int as "jobsInProgress",
        (select count(*) from leads where job_status = 'COMPLETED')::int as "jobsCompleted"`),
    rows<DashboardAnalytics["daily"][number]>(series),
    rows<DashboardAnalytics["byStatus"][number]>(sql`select status, count(*)::int as count from leads where ${localDay("created_at")} >= ${sinceDay} group by status order by count desc`),
    rows<DashboardAnalytics["byService"][number]>(sql`
      select s.name, count(l.id)::int as count from services s left join leads l on l.service_id = s.id and ${localDay("l.created_at")} >= ${sinceDay}
      group by s.name order by count desc, s.name`),
    rows<DashboardAnalytics["topAreas"][number]>(sql`
      select a.name, count(*)::int as count from leads l join areas a on a.id = l.area_id where ${localDay("l.created_at")} >= ${sinceDay}
      group by a.name order by count desc, a.name limit 5`),
    rows<DashboardAnalytics["topVendors"][number]>(sql`
      select v.id, v.business_name as name, count(*)::int as count from leads l join vendors v on v.id = l.assigned_vendor_id
      where ${localDay("l.assigned_at")} >= ${sinceDay} group by v.id, v.business_name order by count desc, v.business_name limit 5`),
  ]);

  return { range, granularity, totals: totals!, daily, byStatus, byService, topAreas, topVendors };
}

/** GET /dashboard/analytics?range=week|month|year */
dashboardRouter.get("/analytics", requireStaff, async (req, res) => {
  res.json({ analytics: await analyticsFor(rangeOf(req.query.range)) });
});

const PERIOD_NAME: Record<DashboardRange, string> = { week: "Last 7 days", month: "Last 30 days", year: "Last 12 months" };
/** One CSV cell: quoted when needed, and never starting with a formula character (so a spreadsheet can't run it). */
const cell = (v: string | number) => {
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * GET /dashboard/export?range=week|month|year — the dashboard's numbers for that period as a CSV file
 * (opens in Excel or Google Sheets). Counts only: no customer names or phone numbers. Admins and ops managers.
 */
dashboardRouter.get("/export", requireStaff, requireRole(...EDITOR_ROLES), async (req, res) => {
  const range = rangeOf(req.query.range);
  const a = await analyticsFor(range);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const label = (d: string) => (a.granularity === "month" ? d.slice(0, 7) : d);
  const sum = (k: "created" | "assigned") => a.daily.reduce((n, d) => n + d[k], 0);
  const lines: (string | number)[][] = [
    ["GizmoCare Center report"],
    ["Period", `${PERIOD_NAME[range]} (${label(a.daily[0]?.date ?? today)} to ${label(a.daily.at(-1)?.date ?? today)})`],
    ["Made on", today],
    [],
    ["Summary for the period"],
    ["Leads received", sum("created")],
    ["Leads assigned", sum("assigned")],
    [],
    ["Right now"],
    ["Approved vendors", a.totals.vendorsApproved],
    ["Vendors waiting for approval", a.totals.vendorsPending],
    ["Vendors low on credits", a.totals.vendorsLowPoints],
    ["Active technicians", a.totals.technicians],
    ["Active vendor plans", a.totals.activePlans],
    ["Open flags", a.totals.openFlags],
    [],
    [a.granularity === "month" ? "Leads by month" : "Leads by day"],
    [a.granularity === "month" ? "Month" : "Date", "Received", "Assigned"],
    ...a.daily.map((d) => [label(d.date), d.created, d.assigned]),
    [],
    ["Leads by status"],
    ["Status", "Leads"],
    ...a.byStatus.map((s) => [LEAD_STATUS_LABELS[s.status as LeadStatus] ?? s.status, s.count]),
    [],
    ["Leads by service"],
    ["Service", "Leads"],
    ...a.byService.map((s) => [s.name, s.count]),
    [],
    ["Top areas"],
    ["Area", "Leads"],
    ...a.topAreas.map((s) => [s.name, s.count]),
    [],
    ["Top vendors"],
    ["Vendor", "Leads given"],
    ...a.topVendors.map((s) => [s.name, s.count]),
  ];
  // a byte-order mark so Excel reads ₹ and Indian names correctly
  const csv = "\uFEFF" + lines.map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
  res.setHeader("content-type", "text/csv; charset=utf-8");
  res.setHeader("content-disposition", `attachment; filename="gizmocare-report-${range}-${today}.csv"`);
  res.setHeader("cache-control", "no-store");
  res.send(csv);
});
