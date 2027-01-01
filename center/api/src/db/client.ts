import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { env } from "../lib/env.js";
import { logger } from "../lib/logger.js";
import * as schema from "./schema.js";

// - give up on a new connection after 10 s, so a database outage shows an error page instead of a 20-second wait
// - keep idle connections for 5 minutes (the default is 10 s): opening one to a far-away database takes over
//   a second, so closing them quickly made almost every screen after a short pause that much slower
export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 5 * 60_000, keepAlive: true });

/** Opens a few connections ahead of the first requests (the API server calls this when it starts). */
export async function warmPool(connections = 4) {
  await Promise.all(Array.from({ length: connections }, () => pool.query("select 1"))).catch(() => undefined);
}

// A connection that sits idle in the pool can be dropped by the network or the database host (Wi-Fi drops,
// the laptop sleeps, a serverless database pauses). Without this listener Node treats it as an unhandled
// error and stops the whole API. The pool just opens a new connection the next time one is needed.
pool.on("error", (err) => {
  logger.warn({ err: { code: (err as NodeJS.ErrnoException).code, message: err.message } }, "An idle database connection was lost; a new one opens on the next request");
});

export const db = drizzle({ client: pool, schema, casing: "snake_case" });
export type DB = typeof db;
