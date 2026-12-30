import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { describe, it, expect } from 'vitest';
import { Permission } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { appConfig } from '../../config/config';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { VocabularyRepository, type Entry } from './vocabulary.repository';
import { VocabularySyncService } from './vocabulary-sync.service';
import { VocabularyVaultService, permitted, validatePatch } from './vocabulary-vault.service';

const url = process.env.VOCABULARY_SCALE_URL;
const vaultId = randomUUID();
const draft = {
  vaultId,
  operationId: randomUUID(),
  captureId: randomUUID(),
  accountId: '1',
  policyRevision: 1,
  fields: { term: 'Bandwidth', language: 'en' },
};
describe('Vault vocabulary', () => {
  it('allows only enabled fields and strips private context', () => {
    expect(() => validatePatch({ ...draft, fields: { term: 'bank', notes: 'local' } }, ['notes'])).toThrow();
    expect(() => validatePatch({ ...draft, fields: { term: 'bank', bookId: 33 } }, [])).toThrow();
    expect(() => validatePatch({ ...draft, fields: { meanings: [], term: 'bank' } }, ['provider'])).toThrow();
    const row: Partial<Entry> = {
      meanings: [],
      term: 'bank',
      notes: 'private',
      encounters: [{ encounterId: randomUUID(), date: '2025-03-30', kind: 'video', excerpt: 'private' }],
    };
    expect(JSON.stringify(permitted(row as Entry, ['notes', 'definition', 'context']))).not.toContain('private');
  });
  it.skipIf(!url)('serializes two writers, keeps separate cards, preserves days, and enforces policy', async () => {
    const pool = new Pool({ connectionString: url });
    const db = drizzle(pool, { schema });
    const [owner] = await db.insert(schema.users).values({ name: 'Test', username: randomUUID(), passwordHash: 'test' }).returning();
    try {
      const module = await Test.createTestingModule({
        providers: [
          VocabularyRepository,
          VocabularySyncService,
          VocabularyVaultService,
          { provide: appConfig.KEY, useValue: { vocabularyTools: true } },
          { provide: DB, useValue: db },
          { provide: LibraryScopeService, useValue: { visibleIds: () => [] } },
        ],
      }).compile();
      const service = module.get(VocabularyVaultService);
      const sync = module.get(VocabularySyncService);
      const user = {
        ...owner,
        isSuperuser: true,
        settings: { timezone: 'America/New_York' },
        permissions: [Permission.Vocabulary],
      } as unknown as RequestUser;
      const base = { vaultId, accountId: String(user.id), policyRevision: 1 };
      const capture = {
        ...draft,
        ...base,
        discoveryDay: '2026-04-04',
        fields: {
          ...draft.fields,
          classification: 'domain' as const,
          domains: ['Networking'],
          encounters: [{ kind: 'video' as const, encounterId: randomUUID(), date: '2026-04-04' }],
        },
      };
      await expect(service.apply({ ...user, credential: { kind: 'api_key', access: 'read' } as never }, capture)).rejects.toThrow();
      const [first, replay] = await Promise.all([service.apply(user, capture), service.apply(user, capture)]);
      expect(first).toEqual(replay);
      await expect(service.apply(user, { ...capture, fields: { term: 'different' } })).rejects.toThrow();
      const second = await service.apply(user, {
        ...capture,
        operationId: randomUUID(),
        captureId: randomUUID(),
        fields: { ...capture.fields, domains: ['Tron'], encounters: [] },
      });
      expect(first.groupId).not.toBe(second.groupId);
      const bank = () =>
        service.apply(user, { ...capture, operationId: randomUUID(), captureId: randomUUID(), fields: { term: 'bank', language: 'en' } });
      const [river, finance] = await Promise.all([bank(), bank()]);
      expect(river.groupId).toBe(finance.groupId);
      expect(river.entryId).not.toBe(finance.entryId);
      expect(await sync.day(user, { day: '2026-04-04', schemaVersion: 2 })).toMatchObject({ count: 3, meanings: 4, encounters: 1 });
      const daily = await sync.day(user, { day: '2026-04-04', schemaVersion: 2, page: 1 });
      expect(daily.items).toHaveLength(3);
      expect(daily.items?.map((x) => x.groupId)).toContain(first.groupId);
      const patch = { ...base, entryId: first.entryId, revision: first.revision, operationId: randomUUID(), fields: { notes: 'test reflection' } };
      await service.apply(user, patch);
      await expect(service.apply(user, { ...patch, operationId: randomUUID() })).rejects.toThrow();
      const wording = { id: randomUUID(), text: 'Edge of a stream', provider: 'manual', primary: false };
      const updated = await service.apply(user, {
        ...base,
        entryId: river.entryId,
        revision: river.revision,
        operationId: randomUUID(),
        fields: { definition: 'Edge of a river', meanings: [wording] },
      });
      await service.apply(user, {
        ...base,
        entryId: river.entryId,
        revision: updated.revision,
        operationId: randomUUID(),
        fields: { definition: 'Land next to a river' },
      });
      const edited = await service.snapshot(user, { vaultId, entryId: river.entryId });
      expect(edited.entries[0].fields.meanings).toEqual([wording]);
      expect(edited.entries[0].fields.definition).toBe('Land next to a river');
      expect(await sync.day(user, { day: '2026-04-04', schemaVersion: 2 })).toMatchObject({ count: 3, meanings: 4, encounters: 1 });
      await expect(service.apply({ ...user, credential: { kind: 'api_key', access: 'read' } } as RequestUser, patch)).rejects.toThrow(
        'Vocabulary write access',
      );
      await expect(service.apply(user, { ...patch, accountId: '0' })).rejects.toThrow('Vocabulary write access');
      const policy = await service.policy(user, { ...base, disabled: ['notes'] });
      expect(policy.policyRevision).toBe(2);
      expect(JSON.stringify(await service.snapshot(user, { vaultId }))).not.toContain('test reflection');
      await expect(service.apply(user, { ...patch, revision: 2, operationId: randomUUID() })).rejects.toThrow();
      await module.close();
    } finally {
      await pool.query('delete from users where id=$1', [owner.id]);
      await pool.end();
    }
  });
});
