import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./client.js";

await migrate(db, { migrationsFolder: process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL("../../drizzle", import.meta.url)) });
console.log("Migrations applied.");
await pool.end();
