import pino from "pino";
import { isProd } from "./env.js";

/**
 * Request URLs can carry a customer's phone number or name (lookup and search),
 * so query strings are never logged. The Referer header is the Center page URL, which has them too.
 */
export function safeRequest<T extends { url?: string; query?: unknown; headers?: Record<string, unknown> }>(req: T) {
  const { query: _query, ...rest } = req;
  const headers = { ...req.headers };
  if (typeof headers.referer === "string") headers.referer = headers.referer.split("?")[0];
  return { ...rest, url: req.url?.split("?")[0], headers };
}

/** A failed database query carries its values (phone, address) in the message, stack and properties. */
export function safeError(err: unknown) {
  const e = (err ?? {}) as { type?: string; name?: string; message?: string; stack?: string; code?: string; query?: string; cause?: { code?: string; constraint?: string } };
  return {
    type: e.type ?? e.name,
    message: e.message?.split("\nparams:")[0],
    stack: e.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n"),
    code: e.code ?? e.cause?.code,
    constraint: e.cause?.constraint,
    query: e.query,
  };
}

export const logger = pino({
  serializers: { err: safeError },
  level: process.env.LOG_LEVEL ?? (isProd ? "info" : "debug"),
  // never write secrets or personal details to the logs
  redact: ["req.headers.cookie", "req.headers.authorization", 'res.headers["set-cookie"]', "*.password", "*.passwordHash"],
  ...(isProd ? {} : { transport: { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } } }),
});
