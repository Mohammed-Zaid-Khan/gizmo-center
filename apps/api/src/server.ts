import { createApp } from "./app.js";
import { pool } from "./db/client.js";
import { env } from "./lib/env.js";
import { logger } from "./lib/logger.js";
import { expireSubscriptions } from "./lib/points.js";
import { runLeadTimers } from "./modules/leads/leads.service.js";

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

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
