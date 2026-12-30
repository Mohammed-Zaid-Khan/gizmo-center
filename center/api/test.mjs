// Runs the API tests on any OS. Uses TEST_DATABASE_URL, or the local default test database.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const files = readdirSync(new URL("test", import.meta.url))
  .filter((name) => name.endsWith(".test.ts"))
  .map((name) => `test/${name}`);

const result = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-concurrency=1", ...files], {
  cwd: fileURLToPath(new URL(".", import.meta.url)),
  stdio: "inherit",
  env: {
    UPLOAD_DIR: process.env.TMPDIR ? `${process.env.TMPDIR}/gizmocare-test-uploads` : "./.test-uploads",
    ...process.env,
    DATABASE_URL: process.env.TEST_DATABASE_URL || "postgresql://gizmocare:gizmocare@localhost:5432/gizmocare_test",
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
  },
});
process.exit(result.status ?? 1);
