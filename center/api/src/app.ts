import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type RequestHandler } from "express";
import helmet from "helmet";
import { DOCUMENT_TYPES, STORE_IMAGE_TYPES, VENDOR_AVATAR_TYPES } from "@gizmocare/shared";
import { pinoHttp } from "pino-http";
import { env, isProd } from "./lib/env.js";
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
import { flagsRouter } from "./modules/flags/flags.routes.js";
import { complaintsRouter } from "./modules/complaints/complaints.routes.js";
import { amcContractsRouter, amcPlansRouter, customerAmcRouter, publicAmcRouter } from "./modules/amc/amc.routes.js";
import { customerStoreRouter, publicStoreRouter, storeOrdersRouter, storeProductsRouter } from "./modules/store/store.routes.js";
import { paymentWebhookRouter } from "./modules/payments/webhook.routes.js";
import { customerLiveRouter, liveRouter, vendorLiveRouter } from "./modules/live/live.js";
import { vendorAuthRouter, vendorMeRouter } from "./modules/vendor-auth/vendor-auth.routes.js";
import { vendorJobsRouter } from "./modules/vendor-jobs/vendor-jobs.routes.js";
import { vendorShopRouter } from "./modules/vendor-shop/vendor-shop.routes.js";
import { searchRouter } from "./modules/search/search.routes.js";
import { customerAuthRouter, customerRouter, publicRouter } from "./modules/customer/customer.routes.js";
import { vendorsRouter } from "./modules/vendors/vendors.routes.js";

/**
 * Basic CSRF guard: any request that changes data must send JSON.
 * A form on another website can't send a JSON request with our cookie, so this blocks it.
 */
const requireJsonForWrites: RequestHandler = (req, res, next) => {
  // the one exception: a vendor uploading a document sends the file itself (image/PDF types force a CORS check)
  const isDocumentUpload = req.method === "PUT" && /^\/vendor\/documents\/[A-Z_]+$/.test(req.path) && Boolean(req.is([...DOCUMENT_TYPES]));
  // ...and staff uploading a store product photo (image types only; these also force a CORS check)
  const isProductPhoto = req.method === "PUT" && /^\/store-products\/[0-9a-f-]{36}\/image$/.test(req.path) && Boolean(req.is([...STORE_IMAGE_TYPES]));
  // ...and a vendor's profile photo (image types only)
  const isAvatar = req.method === "PUT" && req.path === "/vendor/avatar" && Boolean(req.is([...VENDOR_AVATAR_TYPES]));
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !req.is("application/json") && !isDocumentUpload && !isProductPhoto && !isAvatar) {
    res.status(415).json({ error: { code: "JSON_REQUIRED", message: "Send the request as JSON" } });
    return;
  }
  next();
};

export function createApp() {
  const app = express();

  // How many forwarders sit in front of the API, so rate limits see the visitor's real address:
  // 1 locally (Next.js), 2 when deployed behind Vercel and the API host's own proxy (TRUST_PROXY=2)
  app.set("trust proxy", env.TRUST_PROXY);
  app.disable("x-powered-by");
  app.use(helmet());
  // on your own computer also the vendor phone app opened in a browser (Expo's "w", port 8081)
  const devOrigins = isProd ? [] : ["http://localhost:8081"];
  app.use(cors({ origin: [env.CENTER_WEB_ORIGIN, env.VENDOR_WEB_ORIGIN, env.CUSTOMER_WEB_ORIGIN, ...devOrigins], credentials: true }));
  app.use(
    pinoHttp({
      logger,
      // one short line per request ("GET /leads 200 · 35ms"); the full request (headers, ip) is kept only in production logs
      serializers: isProd ? { req: safeRequest, err: safeError } : { req: () => undefined, res: () => undefined, responseTime: () => undefined, err: safeError },
      customSuccessMessage: (req, res, ms) => `${req.method} ${req.url?.split("?")[0]} ${res.statusCode} · ${Math.round(ms)}ms`,
      customErrorMessage: (req, res) => `${req.method} ${req.url?.split("?")[0]} ${res.statusCode} failed`,
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info"),
      autoLogging: {
        // health checks, the always-open live-update stream and the badge-count refresh are too frequent to be useful
        ignore: (req) => req.url === "/health" || req.url === "/live" || (!isProd && req.url?.startsWith("/live/counts") === true),
      },
    }),
  );
  // the payment webhook needs the raw body for its signature: before the JSON parser
  app.use("/payments", paymentWebhookRouter);
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(requireJsonForWrites);
  // Answers about a logged-in person must never be kept by the browser or a proxy and shown to whoever uses it next.
  // Public catalog routes set their own short public caching after this.
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.use("/health", healthRouter);
  app.use("/amc-plans", amcPlansRouter);
  app.use("/amc-contracts", amcContractsRouter);
  app.use("/store-products", storeProductsRouter);
  app.use("/store-orders", storeOrdersRouter);
  app.use("/public/amc-plans", publicAmcRouter);
  app.use("/public/store", publicStoreRouter);
  app.use("/public", publicRouter); // the customer site: /public/catalog, /booking-check
  app.use("/customer-auth", customerAuthRouter);
  app.use("/customer/live", customerLiveRouter);
  app.use("/customer/amc", customerAmcRouter);
  app.use("/customer/store", customerStoreRouter);
  app.use("/customer", customerRouter);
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
  app.use("/live", liveRouter);
  app.use("/flags", flagsRouter);
  app.use("/complaints", complaintsRouter);
  app.use("/search", searchRouter);
  // vendor apps (web + mobile): separate login, never mixed with staff routes
  app.use("/vendor-auth", vendorAuthRouter);
  app.use("/vendor/live", vendorLiveRouter);
  app.use("/vendor/jobs", vendorJobsRouter);
  app.use("/vendor", vendorShopRouter); // /vendor/wallet, /vendor/technicians
  app.use("/vendor", vendorMeRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
