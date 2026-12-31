import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app.js";
import { runDueJobs } from "./lib/jobs.js";

/**
 * The API as one Vercel function. Vercel only runs code while a request is being answered,
 * so the background jobs (lead timers, alerts, plan expiry) run here, after the response is sent,
 * whenever they're due. Live streams are switched off (see live.ts); screens refresh by themselves instead.
 */
const app = createApp();

type RequestContext = { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined };

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const jobs = runDueJobs();
  // keep the function alive until the jobs finish, without making the visitor wait for them
  const ctx = (globalThis as Record<symbol, RequestContext | undefined>)[Symbol.for("@vercel/request-context")]?.get?.();
  if (ctx?.waitUntil) ctx.waitUntil(jobs);
  return app(req as never, res as never);
}
