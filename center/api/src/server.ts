import { createApp } from "./app.js";
import { pool } from "./db/client.js";
import { env } from "./lib/env.js";
import { logger } from "./lib/logger.js";
import { expireSubscriptions } from "./lib/points.js";
import { cleanOldOtps } from "./modules/vendor-auth/otp.service.js";
import { alertPlansEnding, deliverPendingAlerts } from "./lib/alerts.js";
import { runLeadTimers } from "./modules/leads/leads.service.js";
import { startLiveListener, stopLiveListener } from "./modules/live/live.js";

const server = createApp().listen(env.PORT, () => {
  logger.info(`GizmoCare API running on http://localhost:${env.PORT}`);
});

// Plans that ended → mark expired and expire their points (business rule 8)
const runExpiry = () => expireSubscriptions().catch((err) => logger.error({ err }, "Plan expiry failed"));
void runExpiry();
setInterval(runExpiry, 5 * 60 * 1000).unref();

// Lead timers: note when the assign timer ends; expire leads whose booked slot has passed
const runTimers = () => runLeadTimers().catch((err) => logger.error({ err }, "Lead timers failed"));
void runTimers();
setInterval(runTimers, 60 * 1000).unref();

// old login codes are useless after a few minutes; keep the table small
setInterval(() => cleanOldOtps().catch((err) => logger.error({ err }, "OTP cleanup failed")), 60 * 60 * 1000).unref();

// vendor alerts: send anything waiting (also kicked right after each change), and warn about plans ending
setInterval(() => deliverPendingAlerts().catch((err) => logger.error({ err }, "Alert delivery failed")), 15 * 1000).unref();
setInterval(() => alertPlansEnding().catch((err) => logger.error({ err }, "Plan-ending check failed")), 60 * 60 * 1000).unref();
setTimeout(() => alertPlansEnding().catch(() => undefined), 30 * 1000).unref();

// Live updates for Center screens (database channel → server-sent events)
startLiveListener().catch((err) => logger.error({ err }, "Live updates could not start; screens will fall back to refreshing"));

// A failed background promise (e.g. a short database outage) is logged instead of stopping the whole API.
process.on("unhandledRejection", (err) => {
  logger.error({ err }, "Unhandled error in the background; the API keeps running");
});

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  await stopLiveListener();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
