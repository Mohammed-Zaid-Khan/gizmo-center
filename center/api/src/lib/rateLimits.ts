import { rateLimit } from "express-rate-limit";
import { env, isProd } from "./env.js";

/** On a developer's computer every limit is 7 requests a second, so testing never locks you out. */
export const DEV_PER_SECOND = 7;
const onDevComputer = !isProd && env.NODE_ENV !== "test";

/**
 * A limit per network (IP) for login and sign-up routes.
 * Live site: `limit` per `windowMinutes`. Tests: `testLimit` if given. Developer's computer: 7 per second.
 */
export function limiter({ windowMinutes, limit, message, testLimit }: { windowMinutes: number; limit: number; message: string; testLimit?: number }) {
  return rateLimit({
    windowMs: onDevComputer ? 1000 : windowMinutes * 60 * 1000,
    limit: onDevComputer ? DEV_PER_SECOND : env.NODE_ENV === "test" ? (testLimit ?? limit) : limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "TOO_MANY_ATTEMPTS", message } },
  });
}
