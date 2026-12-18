import type { Metadata } from "next";
import { Suspense } from "react";
import { Icon, ICONS } from "@/components/Icon";
import { apiGet, getCurrentStaff } from "@/lib/api";

export const metadata: Metadata = { title: "Dashboard" };

type Summary = {
  newToday: number;
  waitingToAssign: number;
  overdue: number;
  transferredToday: number;
  inHouseToday: number;
};

export default function DashboardPage() {
  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-8">
      <Suspense fallback={<div className="h-[52px] w-80 rounded-[12px] bg-card" />}>
        <Greeting />
      </Suspense>

      <Suspense fallback={<SummarySkeleton />}>
        <SummaryCards />
      </Suspense>

      <section className="rounded-[24px] border border-line bg-white p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-[560px]">
            <h2 className="text-xl font-medium tracking-[-0.3px]">Lead inbox</h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">
              New repair requests will appear here with a countdown timer. For each lead you’ll see suggested vendors,
              and you can transfer it (points are taken from the vendor) or take it in-house.
            </p>
          </div>
          <span className="rounded-full bg-tint px-3 py-1.5 text-[13px] text-brand-text">Coming in step 3</span>
        </div>
        <div className="mt-6 rounded-[18px] border border-dashed border-line bg-canvas px-6 py-12 text-center text-[15px] text-muted">
          No leads yet.
        </div>
      </section>
    </div>
  );
}

async function Greeting() {
  const staff = await getCurrentStaff();
  // India time, so the greeting matches the team's clock
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return (
    <div>
      <h1 className="heading-grad text-[36px] leading-[1.1] md:text-[44px]">
        {part}, {staff.name.split(" ")[0]}.
      </h1>
      <p className="mt-2 text-[16px] text-muted">Here’s where today’s leads stand.</p>
    </div>
  );
}

async function SummaryCards() {
  const { summary } = await apiGet<{ summary: Summary }>("/dashboard/summary");
  const cards = [
    { label: "New leads today", value: summary.newToday, icon: ICONS.inbox },
    {
      label: "Waiting to assign",
      value: summary.waitingToAssign,
      icon: ICONS.clock,
      note: summary.overdue > 0 ? `${summary.overdue} past the timer` : undefined,
    },
    { label: "Transferred today", value: summary.transferredToday, icon: ICONS.store },
    { label: "In-house today", value: summary.inHouseToday, icon: ICONS.user },
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
      {cards.map((c) => (
        <div key={c.label} className="flex flex-col gap-4 rounded-[24px] border border-line bg-card p-6">
          <div className="flex items-center justify-between">
            <span className="text-[14px] text-muted">{c.label}</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-[11px] border border-line bg-white text-brand">
              <Icon path={c.icon} size={18} />
            </span>
          </div>
          <span className="text-[40px] font-light leading-none tracking-[-1px] tabular-nums">{c.value}</span>
          {c.note ? (
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-bad">
              <Icon path={ICONS.alert} size={14} />
              {c.note}
            </span>
          ) : (
            <span className="text-[13px] text-faint">&nbsp;</span>
          )}
        </div>
      ))}
    </div>
  );
}

function SummarySkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="h-[150px] rounded-[24px] bg-card" />
      ))}
    </div>
  );
}
