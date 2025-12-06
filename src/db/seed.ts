import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { closePool, getPool } from "./client";
import { runMigrations } from "./migrate";

export async function seedDatabase(): Promise<void> {
  await runMigrations();
  const pool = getPool();
  await pool.query(
    `INSERT INTO review_sessions (id, title, principal_sub, tenant_id, backend)
     VALUES
       ('sess_tenant_a_default', 'RBI KYC & Governance Review (Tenant A)', 'user_a', 'tenant_a', 'dutybound'),
       ('sess_tenant_b_default', 'SEBI LODR Broker Disclosure Review (Tenant B)', 'user_b', 'tenant_b', 'citeright')
     ON CONFLICT (id) DO NOTHING`,
  );
  await pool.query(
    `INSERT INTO audit_log (event_kind, actor_sub, tenant_id, metadata_json)
     SELECT 'system.seed', 'system', 'tenant_a', '{"seed": "initial"}'::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE event_kind = 'system.seed')`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  seedDatabase()
    .then(async () => {
      console.log("Database seeded cleanly.");
      await closePool();
    })
    .catch(async (err) => {
      console.error("Seed failed:", err);
      await closePool();
      process.exit(1);
    });
}
