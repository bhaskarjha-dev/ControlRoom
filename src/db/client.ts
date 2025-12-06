import { Pool } from "pg";

let sharedPool: Pool | null = null;

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:55542/controlroom";
}

export function getPool(): Pool {
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString: getDatabaseUrl(),
      max: 12,
      idleTimeoutMillis: 30_000,
    });
  }
  return sharedPool;
}

export async function closePool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    await p.end();
  }
}

export async function checkDbReady(): Promise<boolean> {
  try {
    const res = await getPool().query("SELECT 1 AS ok");
    return res.rows[0]?.ok === 1;
  } catch {
    return false;
  }
}
