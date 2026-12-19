import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type RequestHandler } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./lib/env.js";
import { logger, safeError, safeRequest } from "./lib/logger.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { areasRouter, plansRouter, servicesRouter } from "./modules/catalog/catalog.routes.js";
import { settingsRouter } from "./modules/settings/settings.routes.js";
import { staffRouter } from "./modules/staff/staff.routes.js";
import { inHouseTechRouter } from "./modules/technicians/technicians.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { customersRouter, leadsRouter } from "./modules/leads/leads.routes.js";
import { vendorsRouter } from "./modules/vendors/vendors.routes.js";

/**
 * Basic CSRF guard: any request that changes data must send JSON.
 * A form on another website can't send a JSON request with our cookie, so this blocks it.
 */
const requireJsonForWrites: RequestHandler = (req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !req.is("application/json")) {
    res.status(415).json({ error: { code: "JSON_REQUIRED", message: "Send the request as JSON" } });
    return;
  }
  next();
};

export function createApp() {
  const app = express();

  app.set("trust proxy", 1); // behind Next.js / nginx: use the real client IP for rate limits
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: env.CENTER_WEB_ORIGIN, credentials: true }));
  app.use(pinoHttp({ logger, serializers: { req: safeRequest, err: safeError }, autoLogging: { ignore: (req) => req.url === "/health" } }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(requireJsonForWrites);

  app.use("/health", healthRouter);
  app.use("/auth", authRouter);
  app.use("/vendors", vendorsRouter);
  app.use("/dashboard", dashboardRouter);
  app.use("/services", servicesRouter);
  app.use("/areas", areasRouter);
  app.use("/plans", plansRouter);
  app.use("/technicians", inHouseTechRouter);
  app.use("/staff", staffRouter);
  app.use("/settings", settingsRouter);
  app.use("/leads", leadsRouter);
  app.use("/customers", customersRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
