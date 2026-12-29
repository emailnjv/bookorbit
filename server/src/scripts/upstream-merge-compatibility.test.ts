import { join } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import type { Pool } from 'pg';
import { planUpstreamMerge } from './upstream-merge-compatibility';

const folder = join(__dirname, '../db/migrations');
const migrations = readMigrationFiles({ migrationsFolder: folder });
const upstream = readMigrationFiles({ migrationsFolder: join(folder, 'upstream-0195') });
const combined = migrations[195];

function ledger(hashes: string[] | null) {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ ledger: hashes ? 'drizzle.__drizzle_migrations' : null }] })
    .mockResolvedValueOnce({ rows: (hashes ?? []).map((hash) => ({ hash })) });
  return { query } as unknown as Pick<Pool, 'query'>;
}

describe('upstream migration compatibility', () => {
  it('keeps the canonical plan for new, fork-only and already upgraded databases', async () => {
    for (const hashes of [null, [], [combined.hash, upstream[0].hash]]) {
      expect(await planUpstreamMerge(ledger(hashes), migrations, folder)).toBe(migrations);
    }
  });

  it.each([1, 5, 9, 13])('replays only the missing generated statements after %i upstream migrations', async (n) => {
    const plan = await planUpstreamMerge(ledger(upstream.slice(0, n).map((m) => m.hash)), migrations, folder);
    const expected = upstream
      .slice(n)
      .flatMap((m) => m.sql.map((stmt) => stmt.trim()))
      .sort();
    expect(plan[195].sql.map((stmt) => stmt.trim()).sort()).toEqual(expected);
    expect(plan[195].hash).toBe(combined.hash);
    expect(plan[195].folderMillis).toBe(combined.folderMillis);
    expect(plan.slice(0, 195)).toEqual(migrations.slice(0, 195));
    expect(plan.slice(196)).toEqual(migrations.slice(196));
    expect(combined.sql).toHaveLength(106);
  });

  it('rejects inconsistent statement sets before executing the plan', async () => {
    const broken = [{ ...combined, sql: [] }];
    await expect(planUpstreamMerge(ledger([upstream[0].hash]), broken, folder)).rejects.toThrow('do not match');
  });
});
