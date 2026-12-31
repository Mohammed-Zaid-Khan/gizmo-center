import { z } from "zod";

/** All settings come from environment variables, checked once at startup. */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  CENTER_WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  /** Number of proxies in front of the API (see app.ts). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
  SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /** The vendor web app's address (also allowed to call the API from a browser). */
  VENDOR_WEB_ORIGIN: z.string().url().default("http://localhost:3002"),
  /** The customer website's address (also allowed to call the API from a browser). */
  CUSTOMER_WEB_ORIGIN: z.string().url().default("http://localhost:3003"),
  /** Customers stay logged in this long; each use extends it again. */
  CUSTOMER_SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** Online payment: "test" (development: fake payment window, no money), "razorpay", or "off" (pay the technician only) */
  PAYMENT_DRIVER: z.enum(["test", "razorpay", "off"]).default("test"),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  /** Vendors stay logged in this long; each use within the last day of it extends it again. */
  VENDOR_SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Secret key for hashing one-time codes. Must be long and random in production. */
  OTP_SECRET: z.string().min(16).default("dev-only-otp-secret-change-me"),
  /**
   * How login codes and "new job" alerts reach people's phones.
   * "whatsapp" = WhatsApp Business (Meta Cloud API); "msg91" = SMS through MSG91;
   * "log" = printed in the server log (development and tests only).
   */
  MESSAGE_DRIVER: z.enum(["log", "whatsapp", "msg91", "off"]).default("log"),
  /** WhatsApp Business (Meta Cloud API): permanent access token and the sending number's id, from Meta's WhatsApp Manager. */
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  /** Approved template names: an "authentication" template for login codes, a "utility" template for new jobs ({{1}} service, {{2}} area, {{3}} when). */
  WHATSAPP_OTP_TEMPLATE: z.string().optional(),
  WHATSAPP_NEW_JOB_TEMPLATE: z.string().optional(),
  /** Language code the templates were approved in. */
  WHATSAPP_TEMPLATE_LANG: z.string().default("en"),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  /** Phone push notifications for the vendor app: "expo" (Expo push service), "log" (development: printed), "off". */
  PUSH_DRIVER: z.enum(["log", "expo", "off"]).default("log"),
  /** Optional: Expo access token, if "enhanced push security" is turned on for the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Optional: DLT-approved MSG91 template for "new job" SMS (variables: service, area, when). Without it, no job SMS. */
  MSG91_NEW_JOB_TEMPLATE_ID: z.string().optional(),
  /** Where vendor documents are kept. "local" = a private folder on this server. */
  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  /** Private folder for uploads. Must NOT be inside any public web folder. */
  UPLOAD_DIR: z.string().default("./uploads"),
  SEED_DEMO_USERS: z.enum(["true", "false"]).default("false"),
  /** Mail server for account emails: either one SMTP_URL, or SMTP_HOST and friends. */
  SMTP_URL: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(["true", "false"]).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  SMTP_FROM_NAME: z.string().default("GizmoCare"),
  MAIL_FROM: z.string().default("GizmoCare <no-reply@gizmocare.local>"),
  /** Comma-separated addresses told when a sign-up is waiting for approval. */
  ADMIN_NOTIFICATION_EMAILS: z.string().default(""),
  /** "Continue with Google". Leave both empty to turn it off. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SEED_ADMIN_NAME: z.string().default("GizmoCare Admin"),
  SEED_ADMIN_EMAIL: z.email().optional(),
  SEED_ADMIN_PASSWORD: z.string().min(10, "SEED_ADMIN_PASSWORD must be at least 10 characters").optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";

// Refuse to start production with settings that would leak codes or make them guessable.
if (isProd) {
  const problems: string[] = [];
  if (env.MESSAGE_DRIVER === "log") problems.push("MESSAGE_DRIVER=log prints login codes in the log; use whatsapp, msg91, or off (no phone logins)");
  if (env.MESSAGE_DRIVER === "whatsapp" && (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_OTP_TEMPLATE))
    problems.push("WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE are required");
  if (env.MESSAGE_DRIVER === "msg91" && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) problems.push("MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required");
  if (env.PUSH_DRIVER === "log") problems.push("PUSH_DRIVER=log prints alerts in the log; use expo (or off)");
  if (env.PAYMENT_DRIVER === "test") problems.push("PAYMENT_DRIVER=test marks bills paid without real money; use razorpay (or off)");
  if (env.PAYMENT_DRIVER === "razorpay" && (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET))
    problems.push("RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET are required");
  if (env.OTP_SECRET.length < 32 || env.OTP_SECRET.startsWith("dev-only")) problems.push("OTP_SECRET must be a random value of 32+ characters");
  if (problems.length) {
    console.error("Unsafe production settings:\n- " + problems.join("\n- "));
    process.exit(1);
  }
}
