import fs from "node:fs";
import path from "node:path";
import { PostgresStore } from "./postgres-store.js";
import { SqliteStore } from "./sqlite-store.js";
import type { OrbitStore } from "./store.js";

let singletonStore: OrbitStore | null = null;
let initPromise: Promise<OrbitStore> | null = null;

function findMonorepoRoot(startDir: string): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    const pkgPath = path.join(current, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          workspaces?: unknown;
        };
        if (pkg.workspaces) return current;
      } catch {
        // Ignore parse errors
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return startDir;
}

export function resolveSqlitePath(): string {
  const configured = process.env.SQLITE_DB_PATH?.trim();
  const root = findMonorepoRoot(process.cwd());
  if (configured) {
    if (configured === ":memory:" || path.isAbsolute(configured)) {
      return configured;
    }
    return path.resolve(root, configured);
  }
  return path.resolve(root, "data", "orbitcollect.db");
}

export async function getStore(): Promise<OrbitStore> {
  if (singletonStore) return singletonStore;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const dbUrl = process.env.DATABASE_URL?.trim();
    if (!dbUrl && process.env.VERCEL === "1") {
      throw new Error(
        "DATABASE_URL is required in Vercel deployments. Ephemeral SQLite is disabled on serverless read-only filesystems."
      );
    }

    const store: OrbitStore = dbUrl
      ? new PostgresStore(dbUrl)
      : new SqliteStore(resolveSqlitePath());

    await store.init();
    singletonStore = store;
    return store;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}
