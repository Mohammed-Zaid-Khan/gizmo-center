import { z } from "zod";

/** All settings come from environment variables, checked once at startup. */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  CENTER_WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  SEED_DEMO_USERS: z.enum(["true", "false"]).default("false"),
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
