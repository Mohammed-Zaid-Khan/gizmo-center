import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./client.js";

await migrate(db, { migrationsFolder: process.env.MIGRATIONS_DIR ?? new URL("../../drizzle", import.meta.url).pathname });
console.log("Migrations applied.");
await pool.end();
