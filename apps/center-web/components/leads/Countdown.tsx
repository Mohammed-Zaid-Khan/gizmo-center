"use client";

import { useEffect, useState } from "react";

/**
 * Live "time left to assign" for a waiting lead.
 * serverNow corrects for a wrong clock on the staff member's computer.
 * Shows a placeholder until mounted, so server and browser render the same HTML.
 */
export function Countdown({ deadline, serverNow, size = "sm" }: { deadline: string; serverNow: string; size?: "sm" | "lg" }) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const offset = Date.parse(serverNow) - Date.now();
    const tick = () => setNow(Date.now() + offset);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [serverNow]);

  if (now === null) return <span className={size === "lg" ? "text-[44px] font-light text-faint" : "text-faint"}>…</span>;

  const ms = Date.parse(deadline) - now;
  const overdue = ms < 0;
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  const sec = Math.floor((abs % 60_000) / 1000);

  const text = overdue
    ? `Overdue ${h ? `${h} h ${m} min` : m ? `${m} min` : `${sec} s`}`
    : h
      ? `${h} h ${m} min left`
      : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")} left`;

  const tone = overdue ? "text-bad" : ms < 5 * 60_000 ? "text-warn" : "text-ink";
  const label = overdue ? "Assign timer ran out" : "Time left to assign";

  if (size === "lg") {
    return (
      <div role="timer" aria-label={label}>
        <p className={`text-[44px] font-light leading-none tracking-[-1.5px] tabular-nums ${tone}`}>{text.replace(" left", "")}</p>
        <p className="mt-2 text-[14px] text-muted">{overdue ? "Past the assign timer. Assign it as soon as possible." : "left to assign this lead"}</p>
      </div>
    );
  }
  return (
    <span role="timer" aria-label={label} className={`whitespace-nowrap font-medium tabular-nums ${tone}`}>
      {overdue && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-bad align-middle" />}
      {text}
    </span>
  );
}
