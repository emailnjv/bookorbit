import type { MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool, PoolClient } from 'pg';

import { sanitizeLogValue } from '../common/utils/log-sanitize.utils';

type CompatibilityResult = {
  repairedRows: number;
};

/**
 * Ledger rows written by builds that never shipped. Drizzle applies only migrations newer than the
 * newest recorded one, so a row recorded after release migrations its build never had hides those
 * migrations for good. A hash belongs here only when a released migration recreates its effect
 * idempotently, which makes dropping the row safe.
 */
const UNRELEASED_MIGRATION_HASHES = [
  // `server_identity`, created by local connection-address builds before
  // 0112_add_server_connection_identity, which creates the same table if it is missing.
  '1ec15e36d30f9bf4e79f92cb59eb461e5f76f53f43293d1b08a15253f22f35cf',
] as const;

export async function dropUnreleasedMigrationRows(
  pool: Pick<Pool, 'connect'>,
  migrations: readonly Pick<MigrationMeta, 'hash'>[],
): Promise<{ removedRows: number }> {
  const known = new Set(migrations.map((migration) => migration.hash));
  const hashes = UNRELEASED_MIGRATION_HASHES.filter((hash) => !known.has(hash));
  if (hashes.length === 0) return { removedRows: 0 };

  const client = await pool.connect();
  const startedAt = Date.now();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('bookorbit'), hashtext('migration-ledger-compatibility'))`);
    const table = await client.query<{ tableName: string | null }>(`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS "tableName"`);
    if (table.rows[0]?.tableName === null || table.rows.length === 0) {
      await client.query('COMMIT');
      return { removedRows: 0 };
    }
    const removed = await client.query(`DELETE FROM drizzle.__drizzle_migrations WHERE hash = ANY($1::text[])`, [hashes]);
    await client.query('COMMIT');
    const removedRows = removed.rowCount ?? 0;
    if (removedRows > 0) {
      console.warn(
        `[db.migration-ledger-compatibility] [end] durationMs=${Date.now() - startedAt} removed=${removedRows} - unreleased migration records dropped`,
      );
    }
    return { removedRows };
  } catch (error) {
    await client.query('ROLLBACK');
    const errorClass = error instanceof Error ? error.name : typeof error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[db.migration-ledger-compatibility] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - unreleased migration records could not be dropped`,
    );
    throw error;
  } finally {
    client.release();
  }
}

type LedgerRow = {
  id: number;
  hash: string;
  createdAt: string;
};

// These branches both used 0199. On an article-only database Drizzle's high-water
// mark would skip vocabulary when moving the identical article migration to 0200.
const articleHash = '7b095dc28ae7bd66909485b677c3221e48e08769f8cf220ffb570095dae820f2';
const vocabularyHash = '1aa7df5664d0647cee3a65ef9d03313663146515c5c5acc57bc24beb3ab2150d';
type LedgerMigration = Pick<MigrationMeta, 'folderMillis' | 'hash' | 'sql'>;

async function applyMissingVocabularyMigration(client: PoolClient, ledger: LedgerRow[], migrations: readonly LedgerMigration[]) {
  if (!ledger.some((row) => row.hash === articleHash) || ledger.some((row) => row.hash === vocabularyHash)) return;
  const vocabulary = migrations.find((migration) => migration.hash === vocabularyHash);
  const articles = migrations.find((migration) => migration.hash === articleHash);
  if (!vocabulary || !articles || vocabulary.folderMillis >= articles.folderMillis) return;

  for (const statement of vocabulary.sql) await client.query(statement);
  await client.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [vocabulary.hash, vocabulary.folderMillis]);
}

export async function reconcileMigrationLedgerTimestamps(
  pool: Pick<Pool, 'connect'>,
  migrations: readonly LedgerMigration[],
): Promise<CompatibilityResult> {
  const client = await pool.connect();
  const startedAt = Date.now();

  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('bookorbit'), hashtext('migration-ledger-compatibility'))`);
    const table = await client.query<{ tableName: string | null }>(`SELECT to_regclass('drizzle.__drizzle_migrations')::text AS "tableName"`);
    if (table.rows[0]?.tableName === null || table.rows.length === 0) {
      await client.query('COMMIT');
      return { repairedRows: 0 };
    }

    const expectedTimestamps = new Map(migrations.map((migration) => [migration.hash, migration.folderMillis]));
    const ledger = await client.query<LedgerRow>(`
      SELECT id, hash, created_at::text AS "createdAt"
      FROM drizzle.__drizzle_migrations
      ORDER BY id
    `);

    await applyMissingVocabularyMigration(client, ledger.rows, migrations);
    let repairedRows = 0;
    for (const row of ledger.rows) {
      const expected = expectedTimestamps.get(row.hash);
      if (expected === undefined || row.createdAt === String(expected)) continue;
      const updated = await client.query(`UPDATE drizzle.__drizzle_migrations SET created_at = $1 WHERE id = $2 AND hash = $3 AND created_at <> $1`, [
        expected,
        row.id,
        row.hash,
      ]);
      repairedRows += updated.rowCount ?? 0;
    }

    await client.query('COMMIT');
    if (repairedRows > 0) {
      console.warn(
        `[db.migration-ledger-compatibility] [end] durationMs=${Date.now() - startedAt} repaired=${repairedRows} - applied migration timestamps reconciled`,
      );
    }
    return { repairedRows };
  } catch (error) {
    await client.query('ROLLBACK');
    const errorClass = error instanceof Error ? error.name : typeof error;
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[db.migration-ledger-compatibility] [fail] durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - applied migration timestamps could not be reconciled`,
    );
    throw error;
  } finally {
    client.release();
  }
}
