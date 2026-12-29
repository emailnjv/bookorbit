import { join } from 'node:path';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool } from 'pg';

const combinedHash = 'e0440718b3d73085f84af249cb7d84ef2f414085ce54ccebc2e971d34181360e';

// Fork installations can already have upstream 0185-0197 under the same numbers as local migrations.
// Match the original Drizzle file hashes and exact statements, never a timestamp or table name alone.
export async function planUpstreamMerge(pool: Pick<Pool, 'query'>, migrations: MigrationMeta[], folder: string): Promise<MigrationMeta[]> {
  const combined = migrations.find((m) => m.hash === combinedHash);
  if (!combined) return migrations;
  const table = await pool.query<{ ledger: string | null }>("SELECT to_regclass('drizzle.__drizzle_migrations')::text AS ledger");
  if (!table.rows[0]?.ledger) return migrations;

  const upstream = readMigrationFiles({ migrationsFolder: join(folder, 'upstream-0195') });
  const applied = await pool.query<{ hash: string }>('SELECT hash FROM drizzle.__drizzle_migrations WHERE hash = ANY($1::text[])', [
    [combinedHash, ...upstream.map((m) => m.hash)],
  ]);
  const hashes = new Set(applied.rows.map((row) => row.hash));
  if (!hashes.size || hashes.has(combinedHash)) return migrations;

  const present = new Set(upstream.filter((m) => hashes.has(m.hash)).flatMap((m) => m.sql.map((statement) => statement.trim())));
  const remaining = combined.sql.filter((statement) => !present.has(statement.trim()));
  if (combined.sql.length - remaining.length !== present.size) {
    throw new Error('The upstream migration statements do not match the generated 0195 migration');
  }
  // Drizzle records the canonical 0195 hash only when all remaining operations commit together.
  return migrations.map((m) => (m === combined ? { ...m, sql: remaining } : m));
}
