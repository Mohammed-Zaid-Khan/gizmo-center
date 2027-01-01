import { createApp } from "./app.js";
import { pool, warmPool } from "./db/client.js";
import { env } from "./lib/env.js";
import { logger } from "./lib/logger.js";
import { isConnectionError } from "./lib/background.js";
import { startJobTimers } from "./lib/jobs.js";
import { startLiveListener, stopLiveListener } from "./modules/live/live.js";

const server = createApp().listen(env.PORT, () => {
  logger.info(`GizmoCare API running on http://localhost:${env.PORT}`);
  // open database connections now, so the first screens don't wait for them
  void warmPool();
});

// Background jobs: lead timers, alerts, plan expiry, cleanup (list in lib/jobs.ts)
startJobTimers();

// Live updates for Center screens (database channel → server-sent events)
startLiveListener().catch((err) => logger.error({ err }, "Live updates could not start; screens will fall back to refreshing"));

// A failed background promise (e.g. a short database outage) is logged instead of stopping the whole API.
process.on("unhandledRejection", (err) => {
  if (isConnectionError(err)) return logger.warn("A database connection dropped in the background; the API keeps running");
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
