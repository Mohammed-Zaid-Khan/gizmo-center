import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { DASHBOARD_RANGES, LEAD_STATUS_LABELS, type DashboardAnalytics, type DashboardRange, type LeadStatus } from "@gizmocare/shared";
import { DailyBars, Donut, RankBars } from "@/components/charts";
import { Icon, ICONS } from "@/components/Icon";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { StatCard } from "@/components/ui/bits";

export const metadata: Metadata = { title: "Dashboard" };

type Summary = {
  newToday: number;
  waitingToAssign: number;
  overdue: number;
  transferredToday: number;
  inHouseToday: number;
};

const RANGE_TABS: Record<DashboardRange, { tab: string; period: string }> = {
  week: { tab: "Week", period: "Last 7 days" },
  month: { tab: "Month", period: "Last 30 days" },
  year: { tab: "Year", period: "Last 12 months" },
};

export default function DashboardPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  return (
    <div className="mx-auto flex max-w-300 flex-col gap-8">
      <Suspense fallback={<div className="h-13 w-80 rounded-xl bg-card" />}>
        <Greeting />
      </Suspense>

      <Suspense fallback={<SummarySkeleton />}>
        <SummaryCards />
      </Suspense>

      <Suspense fallback={<AnalyticsSkeleton />}>
        <Analytics searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Greeting() {
  // The greeting depends on the current time, so render it per request, not at build time
  await connection();
  const staff = await getCurrentStaff();
  // India time, so the greeting matches the team's clock
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return (
    <div>
      <h1 className="heading-grad text-[36px] leading-[1.1] md:text-[44px]">
        {part}, {staff.name.split(" ")[0]}.
      </h1>
      <p className="mt-2 text-[16px] text-muted">A live overview of your bookings, vendors and technicians.</p>
    </div>
  );
}

async function SummaryCards() {
  const { summary } = await apiGet<{ summary: Summary }>("/dashboard/summary");
  const cards = [
    { label: "New leads", value: summary.newToday, hint: "Bookings received today", icon: ICONS.inbox, href: "/leads?view=all" },
    {
      label: "Waiting to assign",
      value: summary.waitingToAssign,
      icon: ICONS.clock,
      href: "/leads?view=waiting",
      hint: "Not assigned to a vendor yet",
      note: summary.overdue > 0 ? `${summary.overdue} past the timer` : undefined,
    },
    { label: "Transferred", value: summary.transferredToday, hint: "Assigned to vendors today", icon: ICONS.send, href: "/leads?view=vendor" },
    { label: "In-house", value: summary.inHouseToday, hint: "Handled by our technicians", icon: ICONS.home, href: "/leads?view=in_house" },
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
      {cards.map((c) => (
        <StatCard key={c.label} {...c} />
      ))}
    </div>
  );
}

function SummarySkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="h-37.5 rounded-3xl bg-card" />
      ))}
    </div>
  );
}

const STATUS_COLOR: Record<LeadStatus, string> = {
  NEW: "#fe4f02",
  TRANSFERRED: "#1f7a4d",
  IN_HOUSE: "#3b6fb6",
  CANCELLED: "#8c8580",
  EXPIRED: "#d99a00",
};

async function Analytics({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const asked = (await searchParams).range as DashboardRange | undefined;
  const range: DashboardRange = asked && DASHBOARD_RANGES.includes(asked) ? asked : "month";
  const period = RANGE_TABS[range].period;
  const [{ analytics: a }, staff] = await Promise.all([apiGet<{ analytics: DashboardAnalytics }>(`/dashboard/analytics?range=${range}`), getCurrentStaff()]);
  const { totals: t } = a;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const shortcuts = [
    { label: "Approved vendors", value: t.vendorsApproved, note: t.vendorsPending ? `${t.vendorsPending} more waiting for approval` : "Partners who can receive jobs", icon: ICONS.store, href: "/vendors" },
    { label: "Active technicians", value: t.technicians, note: "Vendors' and in-house repairers", icon: ICONS.users, href: "/technicians" },
    { label: "Active plans", value: t.activePlans, note: t.vendorsLowPoints ? `${plural(t.vendorsLowPoints, "vendor")} low on points` : "Vendor plans running now", icon: ICONS.coins, href: "/plans", alert: t.vendorsLowPoints > 0 },
    { label: "Open flags", value: t.openFlags, note: t.openFlags ? "Customer reports to review" : "No customer reports to review", icon: ICONS.flag, href: "/flags", alert: t.openFlags > 0 },
  ];
  const statusParts = a.byStatus.map((s) => ({ label: LEAD_STATUS_LABELS[s.status], value: s.count, color: STATUS_COLOR[s.status] }));

  return (
    <>
      <section aria-labelledby="shortcuts" className="flex flex-col gap-3">
        <h2 id="shortcuts" className="text-xl font-medium tracking-[-0.3px]">
          Business at a glance
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {shortcuts.map((c) => (
            <Link key={c.label} href={c.href} className="group flex flex-col gap-3 rounded-3xl border border-line bg-card p-5 text-ink no-underline transition hover:border-tint-line hover:bg-tint">
              <div className="flex items-center justify-between">
                <span className="text-[14px] text-muted">{c.label}</span>
                <span className="flex h-9 w-9 items-center justify-center rounded-[11px] border border-line bg-white text-brand">
                  <Icon path={c.icon} size={18} />
                </span>
              </div>
              <span className="text-[34px] font-light leading-none tracking-[-1px] tabular-nums">{c.value}</span>
              <span className={`flex items-center justify-between text-[13px] ${c.alert ? "font-medium text-bad" : "text-faint"}`}>
                {c.note}
                <span aria-hidden="true" className="text-brand-text opacity-0 transition group-hover:opacity-100">
                  →
                </span>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="trends" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="trends" className="text-xl font-medium tracking-[-0.3px]">
              Trends
            </h2>
            <p className="mt-0.5 text-[14px] text-muted">{period}, in India time. Hover over a chart to see the exact numbers.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Period" className="flex rounded-full border border-line bg-white p-1">
            {DASHBOARD_RANGES.map((r) => (
              <Link
                key={r}
                href={`/?range=${r}`}
                scroll={false}
                aria-current={r === range ? "page" : undefined}
                className={`rounded-full px-4 py-1.5 text-[14px] no-underline transition ${r === range ? "bg-brand font-medium text-white" : "text-muted hover:text-ink"}`}
              >
                {RANGE_TABS[r].tab}
              </Link>
            ))}
          </nav>
          {canEdit(staff.role) && (
            <a
              href={`/api/dashboard/export?range=${range}`}
              download
              title={`Download the numbers for ${period.toLowerCase()} as a spreadsheet (CSV)`}
              className="flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-[14px] font-medium text-ink no-underline hover:bg-card"
            >
              <Icon path={ICONS.download} size={16} /> Export report
            </a>
          )}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <section className="rounded-3xl border border-line bg-card p-6 lg:col-span-2">
            <ChartHead title="Leads over time" note={period} href="/leads?view=all" link="Open leads" />
            <DailyBars
              data={a.daily}
              granularity={a.granularity}
              series={[
                { key: "created", label: "New leads", color: "#fe4f02" },
                { key: "assigned", label: "Assigned", color: "#3a3a3a" },
              ]}
            />
          </section>

          <section className="rounded-3xl border border-line bg-card p-6">
            <ChartHead title="Lead status" note={period} />
            <Donut parts={statusParts} centerLabel="leads" />
          </section>

          <section className="rounded-3xl border border-line bg-card p-6">
            <ChartHead title="Leads by service" note={period} />
            <RankBars rows={a.byService} empty="No leads yet." />
          </section>

          <section className="rounded-3xl border border-line bg-card p-6">
            <ChartHead title="Top areas" note={period} />
            <RankBars rows={a.topAreas} color="#3a3a3a" empty="No leads yet." />
          </section>

          <section className="rounded-3xl border border-line bg-card p-6">
            <ChartHead title="Busiest vendors" note={period} href="/vendors" link="View all" />
            <RankBars rows={a.topVendors} color="#1f7a4d" empty="No leads assigned to vendors yet." />
          </section>
        </div>
      </section>
    </>
  );
}

/** Title, the period it covers, and an optional link, on one tidy line. */
function ChartHead({ title, note, href, link }: { title: string; note: string; href?: string; link?: string }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h3 className="text-[18px] font-medium tracking-[-0.2px]">{title}</h3>
        <p className="text-[13px] text-faint">{note}</p>
      </div>
      {href && link && (
        <Link href={href} className="shrink-0 whitespace-nowrap pt-0.5 text-[14px] font-medium text-brand-text no-underline hover:underline">
          {link} →
        </Link>
      )}
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-36 rounded-3xl bg-card" />
        ))}
      </div>
      <div className="h-80 rounded-3xl bg-card" />
    </div>
  );
}
