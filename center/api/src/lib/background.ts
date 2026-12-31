import { logger } from "./logger.js";

/**
 * Background jobs (lead timers, alert emails, plan expiry…) run every few seconds or minutes.
 * When the internet or the database drops for a moment, every job would fail at once and fill the
 * terminal with red errors. Instead: one short warning when the database becomes unreachable, silence
 * while it stays down (the jobs simply retry on their next run), and one line when it is back.
 * Any other error is still logged in full.
 */

const CONNECTION_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "57P01"]);
const CONNECTION_TEXT = /connection (terminated|timeout|timed out|refused|reset)|timeout exceeded when trying to connect|getaddrinfo|socket hang up/i;

/** True when the error only means "couldn't reach the database right now". */
export function isConnectionError(err: unknown): boolean {
  let e = err as { code?: string; message?: string; cause?: unknown } | undefined;
  for (let depth = 0; e && depth < 4; depth++) {
    if ((e.code && CONNECTION_CODES.has(e.code)) || (e.message && CONNECTION_TEXT.test(e.message))) return true;
    e = e.cause as typeof e;
  }
  return false;
}

let unreachableSince: Date | null = null;

/** Call after any background job succeeds: if the database was down, say once that it is back. */
export function noteDatabaseReachable() {
  if (!unreachableSince) return;
  const seconds = Math.round((Date.now() - unreachableSince.getTime()) / 1000);
  unreachableSince = null;
  logger.info(`Database reachable again (was unreachable for ${seconds}s); background jobs are running normally`);
}

/** Logs a failed background job: one warning for a connection drop, the full error for anything else. */
export function noteJobFailed(job: string, err: unknown) {
  if (!isConnectionError(err)) return logger.error({ err }, `${job} failed`);
  if (unreachableSince) return; // already said so
  unreachableSince = new Date();
  logger.warn(`Database unreachable (internet or database connection dropped). ${job} and the other background jobs will retry by themselves.`);
}

/** Runs a background job, reporting failures as above. Never throws. */
export function runJob(job: string, fn: () => Promise<unknown>) {
  return fn().then(noteDatabaseReachable, (err) => noteJobFailed(job, err));
}
