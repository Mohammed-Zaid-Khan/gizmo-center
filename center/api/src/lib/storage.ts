import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "./env.js";

/**
 * Private file storage for vendor documents.
 * Only the "local" driver exists now: files go to UPLOAD_DIR on this server, named by a random id
 * (never the uploaded file name). To move to S3, add a driver with the same three functions and a
 * STORAGE_DRIVER value; nothing else in the app changes.
 * Back up UPLOAD_DIR together with the database.
 */
type Driver = {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
};

const root = path.resolve(env.UPLOAD_DIR);
/** Keys are created here only ("<folder>/<uuid>"), but check anyway that nothing escapes the folder. */
function fileFor(key: string) {
  if (!/^[a-z0-9-]+\/[a-f0-9-]{36}$/.test(key)) throw new Error("bad storage key");
  return path.join(root, key);
}

const local: Driver = {
  async put(key, data) {
    const file = fileFor(key);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, data, { mode: 0o600 });
  },
  async get(key) {
    try {
      return await readFile(fileFor(key));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  },
  async remove(key) {
    await rm(fileFor(key), { force: true });
  },
};

const driver: Driver = local;

export const storage = {
  newKey: (folder: string) => `${folder}/${randomUUID()}`,
  put: driver.put,
  get: driver.get,
  remove: driver.remove,
};
