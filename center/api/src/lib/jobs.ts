import { runJob } from "./background.js";
import { expireSubscriptions } from "./points.js";
import { alertPlansEnding, deliverPendingAlerts } from "./alerts.js";
import { cleanOldOtps } from "../modules/vendor-auth/otp.service.js";
import { runLeadTimers } from "../modules/leads/leads.service.js";

/**
 * The API's regular background work, in one list.
 * A normal server (server.ts) runs each on its own timer. On Vercel nothing runs between requests,
 * so vercel.ts runs the ones that are due right after a request instead.
 */
export const JOBS: { name: string; everyMs: number; firstAfterMs: number; run: () => Promise<unknown> }[] = [
  // Plans that ended → mark expired and expire their points (business rule 8)
  { name: "Plan expiry", everyMs: 5 * 60_000, firstAfterMs: 0, run: expireSubscriptions },
  // Lead timers: note when the assign timer ends; expire leads whose booked slot has passed
  { name: "Lead timers", everyMs: 60_000, firstAfterMs: 0, run: runLeadTimers },
  // old login codes are useless after a few minutes; keep the table small
  { name: "OTP cleanup", everyMs: 60 * 60_000, firstAfterMs: 60 * 60_000, run: cleanOldOtps },
  // vendor alerts: send anything waiting (also kicked right after each change)
  { name: "Alert delivery", everyMs: 15_000, firstAfterMs: 15_000, run: deliverPendingAlerts },
  // warn vendors whose plan ends soon
  { name: "Plan-ending check", everyMs: 60 * 60_000, firstAfterMs: 30_000, run: alertPlansEnding },
];

/** Start every job on its own timer (a server that keeps running). */
export function startJobTimers() {
  for (const job of JOBS) {
    const tick = () => runJob(job.name, job.run);
    if (job.firstAfterMs === 0) void tick();
    else setTimeout(tick, job.firstAfterMs).unref();
    setInterval(tick, job.everyMs).unref();
  }
}

const lastRun = new Map<string, number>();
/** Run the jobs whose time has come (Vercel: called after a request). At most one run per job at a time. */
export async function runDueJobs(now = Date.now()) {
  const due = JOBS.filter((j) => now - (lastRun.get(j.name) ?? 0) >= j.everyMs);
  for (const j of due) lastRun.set(j.name, now);
  await Promise.all(due.map((j) => runJob(j.name, j.run)));
}
