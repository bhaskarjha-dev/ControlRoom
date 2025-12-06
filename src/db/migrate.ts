import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { closePool, getPool } from "./client";

export async function runMigrations(): Promise<string[]> {
  const migrationsDir = resolve(process.cwd(), "migrations");
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const pool = getPool();
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    await pool.query(sql);
  }
  return files;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runMigrations()
    .then(async (files) => {
      console.log(`Applied migrations: ${files.join(", ")}`);
      await closePool();
    })
    .catch(async (err) => {
      console.error("Migration failed:", err);
      await closePool();
      process.exit(1);
    });
}
