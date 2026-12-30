import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgresql://gizmocare:gizmocare@localhost:5432/gizmocare" },
  casing: "snake_case",
  strict: true,
});
