import { join } from 'node:path';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool } from 'pg';

import { dropUnreleasedMigrationRows, reconcileMigrationLedgerTimestamps } from './migration-ledger-compatibility';

const migrations = [
  { hash: 'first', folderMillis: 100, sql: [] },
  { hash: 'second', folderMillis: 200, sql: [] },
] as const satisfies readonly Pick<MigrationMeta, 'folderMillis' | 'hash' | 'sql'>[];

function createPool(tableName: string | null, ledgerRows: Array<{ id: number; hash: string; createdAt: string }> = []) {
  const query = vi.fn((statement: string) => {
    if (statement.includes('to_regclass')) return Promise.resolve({ rows: [{ tableName }] });
    if (statement.includes('SELECT id, hash')) return Promise.resolve({ rows: ledgerRows });
    if (statement.startsWith('UPDATE') || statement.startsWith('DELETE')) return Promise.resolve({ rows: [], rowCount: 1 });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  const release = vi.fn();
  const pool = { connect: vi.fn(() => Promise.resolve({ query, release })) } as unknown as Pick<Pool, 'connect'>;
  return { pool, query, release };
}

describe('reconcileMigrationLedgerTimestamps', () => {
  const files = readMigrationFiles({ migrationsFolder: join(__dirname, '../db/migrations') });
  const vocabulary = files[199];
  const articles = files[200];
  const originalArticle = { id: 200, hash: articles.hash, createdAt: '1798614041961' };

  it('applies the missing generated vocabulary migration before advancing an article-only ledger', async () => {
    const { pool, query } = createPool('drizzle.__drizzle_migrations', [originalArticle]);
    await expect(reconcileMigrationLedgerTimestamps(pool, files)).resolves.toEqual({ repairedRows: 1 });
    const statements = query.mock.calls.map(([sql]) => sql);
    expect(statements.slice(4, 4 + vocabulary.sql.length)).toEqual(vocabulary.sql);
    expect(query).toHaveBeenNthCalledWith(5 + vocabulary.sql.length, 'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', [
      vocabulary.hash,
      vocabulary.folderMillis,
    ]);
    expect(statements.at(-2)).toMatch(/^UPDATE/);
    expect(statements.at(-1)).toBe('COMMIT');
  });

  it('rolls back the article-only upgrade if the generated vocabulary migration fails', async () => {
    const { pool, query, release } = createPool('drizzle.__drizzle_migrations', [originalArticle]);
    const execute = query.getMockImplementation()!;
    query.mockImplementation((sql) => (sql === vocabulary.sql[1] ? Promise.reject(new Error('migration failed')) : execute(sql)));

    await expect(reconcileMigrationLedgerTimestamps(pool, files)).rejects.toThrow('migration failed');
    expect(query).toHaveBeenCalledWith(vocabulary.sql[0]);
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(query).not.toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('never repeats vocabulary for a combined or main-only ledger, or for an unknown 0199', async () => {
    const vocab = { id: 199, hash: vocabulary.hash, createdAt: String(vocabulary.folderMillis) };
    for (const ledger of [[vocab], [vocab, originalArticle], [{ ...originalArticle, hash: 'unrelated' }]]) {
      const { pool, query } = createPool('drizzle.__drizzle_migrations', ledger);
      await reconcileMigrationLedgerTimestamps(pool, files);
      expect(query).not.toHaveBeenCalledWith(vocabulary.sql[0]);
      expect(query.mock.calls.some(([statement]) => statement.startsWith('INSERT'))).toBe(false);
    }
  });

  it('does nothing before Drizzle has created its ledger table', async () => {
    const { pool, query, release } = createPool(null);

    await expect(reconcileMigrationLedgerTimestamps(pool, migrations)).resolves.toEqual({ repairedRows: 0 });
    expect(query).toHaveBeenCalledTimes(4);
    expect(query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(query).toHaveBeenLastCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('repairs timestamps only when an applied migration hash is known and mismatched', async () => {
    const { pool, query } = createPool('drizzle.__drizzle_migrations', [
      { id: 7, hash: 'first', createdAt: '50' },
      { id: 8, hash: 'second', createdAt: '200' },
      { id: 9, hash: 'unknown', createdAt: '25' },
    ]);

    await expect(reconcileMigrationLedgerTimestamps(pool, migrations)).resolves.toEqual({ repairedRows: 1 });
    expect(query).toHaveBeenCalledWith('UPDATE drizzle.__drizzle_migrations SET created_at = $1 WHERE id = $2 AND hash = $3 AND created_at <> $1', [
      100,
      7,
      'first',
    ]);
    expect(query.mock.calls.filter(([statement]) => statement.startsWith('UPDATE'))).toHaveLength(1);
  });

  it('rolls back and releases the client when reconciliation fails', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('ledger unavailable'))
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();
    const pool = { connect: vi.fn(() => Promise.resolve({ query, release })) } as unknown as Pick<Pool, 'connect'>;

    await expect(reconcileMigrationLedgerTimestamps(pool, migrations)).rejects.toThrow('ledger unavailable');
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('dropUnreleasedMigrationRows', () => {
  const unreleasedIdentity = '1ec15e36d30f9bf4e79f92cb59eb461e5f76f53f43293d1b08a15253f22f35cf';

  it('drops the unreleased identity record so release migrations recorded before it still run', async () => {
    const { pool, query, release } = createPool('drizzle.__drizzle_migrations');

    await expect(dropUnreleasedMigrationRows(pool, migrations)).resolves.toEqual({ removedRows: 1 });
    expect(query).toHaveBeenCalledWith('DELETE FROM drizzle.__drizzle_migrations WHERE hash = ANY($1::text[])', [[unreleasedIdentity]]);
    expect(query).toHaveBeenLastCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('does nothing before Drizzle has created its ledger table', async () => {
    const { pool, query } = createPool(null);

    await expect(dropUnreleasedMigrationRows(pool, migrations)).resolves.toEqual({ removedRows: 0 });
    expect(query.mock.calls.some(([statement]) => statement.startsWith('DELETE'))).toBe(false);
  });

  it('keeps a record the current journal owns', async () => {
    const { pool } = createPool('drizzle.__drizzle_migrations');

    await expect(dropUnreleasedMigrationRows(pool, [...migrations, { hash: unreleasedIdentity }])).resolves.toEqual({ removedRows: 0 });
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('rolls back and releases the client when the drop fails', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('ledger unavailable'))
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();
    const pool = { connect: vi.fn(() => Promise.resolve({ query, release })) } as unknown as Pick<Pool, 'connect'>;

    await expect(dropUnreleasedMigrationRows(pool, migrations)).rejects.toThrow('ledger unavailable');
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });
});
