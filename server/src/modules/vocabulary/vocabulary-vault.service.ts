import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { createHash } from 'node:crypto';
import { and, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { apiKeyCredentialOf, type RequestUser } from '../../common/types/request-user';
import { resolveTimeZone, toTimeZoneStartOfDay } from '../../common/utils/timezone.utils';
import { vocabularyEntries as e, vocabularyOperations as ops, vocabularyVaults as vaults } from '../../db/schema';
import { vaultFields, type SnapshotQuery, type VaultOperation, type VaultPolicy } from './dto/vocabulary.dto';
import { manualChanges, meaningList, mirror } from './vocabulary-meanings';
import { VocabularyRepository, type Entry } from './vocabulary.repository';
import { vocabularyKey } from './vocabulary.utils';

function writable(user: RequestUser) {
  const key = apiKeyCredentialOf(user);
  return !key || (key.access === 'write' && user.permissions.includes(Permission.Vocabulary));
}
function ensureWrite(user: RequestUser, accountId: string) {
  if (!writable(user) || accountId !== String(user.id)) throw new ForbiddenException('Vocabulary write access required for this account');
}
const vaultWhere = (uid: number, id: string) => and(eq(vaults.userId, uid), eq(vaults.vaultId, id));
export function permitted(row: Entry, disabled: string[]) {
  const fields: Record<string, unknown> = {};
  for (const k of vaultFields) {
    if (k === 'context' || disabled.includes(k)) continue;
    // The primary wording travels as definition/provider. A plain edit
    // to either field must not replace the other explanations.
    if (k === 'meanings') {
      if (!disabled.includes('definition') && !disabled.includes('provider')) fields.meanings = meaningList(row).filter((m) => !m.primary);
      continue;
    }
    fields[k] =
      k === 'encounters' && disabled.includes('context')
        ? row.encounters.map(({ kind, date, encounterId }) => ({ kind, date, encounterId }))
        : row[k];
  }
  return {
    entryId: row.id,
    groupId: row.groupId,
    revision: row.revision,
    state: row.archived ? 'archived' : 'active',
    firstSeenAt: row.firstSeenAt,
    discoveryDay: row.discoveryDay,
    fields,
    ...(!disabled.includes('definition') && !disabled.includes('provider') ? { proposal: row.proposal?.meanings } : {}),
  };
}
export function validatePatch(dto: VaultOperation, disabled: string[]) {
  const fields = dto.fields;
  const changed = Object.keys(fields).filter((k) => fields[k as keyof typeof fields] !== undefined);
  if (!changed.length || changed.some((k) => !vaultFields.some((x) => x === k) || disabled.includes(k)))
    throw new BadRequestException('Unsupported or disabled vocabulary field');
  if (
    fields.encounters &&
    disabled.includes('context') &&
    fields.encounters.some((x) => Object.keys(x).some((k) => !['kind', 'date', 'encounterId'].includes(k) && x[k as keyof typeof x] !== undefined))
  )
    throw new BadRequestException('Encounter context disabled');
  if (fields.meanings && (disabled.includes('definition') || disabled.includes('provider') || fields.meanings.some((m) => m.primary)))
    throw new BadRequestException('Alternative definitions require access to definition and provider');
  if (dto.entryId ? !dto.revision || dto.captureId || dto.discoveryDay : !dto.captureId || dto.revision || !fields.term)
    throw new BadRequestException('Invalid entry identity or revision');
}
@Injectable()
export class VocabularyVaultService {
  constructor(private readonly repo: VocabularyRepository) {}
  async capabilities(user: RequestUser, vaultId: string) {
    const [row] = await this.repo.db.select().from(vaults).where(vaultWhere(user.id, vaultId));
    return {
      schemaVersion: 2,
      accountId: String(user.id),
      writable: writable(user),
      policyRevision: row?.revision ?? 1,
      disabled: row?.disabled ?? [],
      timezone: resolveTimeZone(user.settings?.timezone),
    };
  }
  async policy(user: RequestUser, dto: VaultPolicy) {
    ensureWrite(user, dto.accountId);
    await this.repo.db.transaction(async (tx) => {
      await tx.insert(vaults).values({ userId: user.id, vaultId: dto.vaultId }).onConflictDoNothing();
      const [row] = await tx
        .update(vaults)
        .set({ disabled: dto.disabled, revision: dto.policyRevision + 1 })
        .where(and(vaultWhere(user.id, dto.vaultId), eq(vaults.revision, dto.policyRevision)))
        .returning();
      if (!row) throw new ConflictException('Refresh the field policy');
    });
    return this.capabilities(user, dto.vaultId);
  }
  async snapshot(user: RequestUser, q: SnapshotQuery) {
    const a = await this.repo.access(user);
    const caps = await this.capabilities(user, q.vaultId);
    if (q.term && caps.disabled.includes('term')) throw new ForbiddenException('Term lookup disabled');
    const rows = await this.repo.db
      .select()
      .from(e)
      .where(
        and(
          a.visible,
          q.entryId ? eq(e.id, q.entryId) : undefined,
          q.cursor ? gt(e.id, q.cursor) : undefined,
          q.term ? eq(e.searchForm, vocabularyKey(q.term)) : undefined,
        ),
      )
      .orderBy(e.id)
      .limit(51);
    const page = rows.slice(0, 50);
    const hydrated = await this.repo.hydrate(a, page);
    const captures = page.length
      ? await this.repo.db
          .select({ entryId: ops.entryId, captureId: ops.captureId })
          .from(ops)
          .where(
            and(
              eq(ops.userId, user.id),
              eq(ops.vaultId, q.vaultId),
              inArray(
                ops.entryId,
                page.map((x) => x.id),
              ),
              sql`${ops.captureId} is not null`,
            ),
          )
      : [];
    const byId = new Map(captures.map((x) => [x.entryId, x.captureId]));
    const entries = page.map((row, i) => ({
      ...permitted(row, caps.disabled),
      captureId: byId.get(row.id),
      sources: caps.disabled.includes('encounters')
        ? undefined
        : hydrated[i].sources.map((s) => ({
            id: s.id,
            bookId: s.bookId,
            article: s.book?.article,
            title: caps.disabled.includes('context') ? '' : (s.sourceTitle ?? s.book?.title ?? ''),
            changed: !!(s.sourceTitle && s.matchedTitle && s.sourceTitle !== s.matchedTitle),
            seen: s.observedAt,
            present: s.present,
            cleared: s.contextCleared,
            device: s.deviceId ?? 'web',
            passage:
              caps.disabled.includes('context') || s.contextCleared ? undefined : [s.before, s.selectedText, s.after].filter(Boolean).join(' '),
          })),
    }));
    if ((await this.capabilities(user, q.vaultId)).policyRevision !== caps.policyRevision) throw new ConflictException('Refresh the field policy');
    return { ...caps, entries, nextCursor: rows.length > 50 ? rows[49].id : null };
  }
  async apply(user: RequestUser, dto: VaultOperation) {
    ensureWrite(user, dto.accountId);
    const a = await this.repo.access(user),
      uid = a.uid;
    const { fields, vaultId, operationId, captureId, entryId } = dto;
    const digest = createHash('sha256')
      .update(
        JSON.stringify(dto, (_key, value) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map((key) => [key, value[key]]),
              )
            : value,
        ),
      )
      .digest('hex');
    const receipt = await this.repo.db.transaction(async (tx) => {
      await tx.insert(vaults).values({ userId: uid, vaultId }).onConflictDoNothing();
      const [vault] = await tx.select().from(vaults).where(vaultWhere(uid, vaultId)).for('update');
      const [prior] = await tx
        .select()
        .from(ops)
        .where(
          and(
            eq(ops.userId, uid),
            eq(ops.vaultId, vaultId),
            or(eq(ops.operationId, operationId), captureId ? eq(ops.captureId, captureId) : undefined),
          ),
        );
      if (prior) {
        if (prior.digest !== digest) throw new ConflictException('This operation was already used with different content');
        return prior;
      }
      if (vault.revision !== dto.policyRevision) throw new ConflictException('Refresh the field policy');
      validatePatch(dto, vault.disabled);
      const saved = { entryId: e.id, revision: e.revision, groupId: e.groupId };
      let result;
      if (entryId) {
        const where = and(a.visible, eq(e.id, entryId), eq(e.revision, dto.revision!));
        const [old] = await tx.select().from(e).where(where).for('update');
        if (!old) throw new ConflictException('Compare this meaning with its latest version');
        if (fields.encounters && vault.disabled.includes('context')) {
          const incoming = fields.encounters;
          if (old.encounters.some((x) => !incoming.some((y) => y.encounterId === x.encounterId)))
            throw new BadRequestException('Preserve disabled encounter context');
          fields.encounters = incoming.map((x) => ({
            ...old.encounters.find((y) => y.encounterId === x.encounterId),
            kind: x.kind,
            date: x.date,
            encounterId: x.encounterId,
          }));
        }
        const { meanings: alternatives, ...primaryFields } = fields;
        if (fields.definition === '' && (alternatives ?? meaningList(old).filter((m) => !m.primary)).length)
          throw new BadRequestException('Choose a primary definition first');
        const changes = manualChanges(old, primaryFields);
        if (alternatives) {
          const prior = meaningList(old);
          const primary = prior.find((m) => m.primary);
          const merged = [...alternatives];
          const text = fields.definition ?? old.definition;
          if (!text && merged.length) throw new BadRequestException('Choose a primary definition first');
          if (text)
            merged.splice(
              Math.max(
                0,
                prior.findIndex((m) => m.primary),
              ),
              0,
              { ...primary, text, provider: fields.provider ?? old.provider, primary: true },
            );
          Object.assign(changes, mirror(merged), { definitionOrigin: 'manual', proposal: null });
        }
        const { classification, domains, label, tags, favorite, encounters, notes } = fields;
        const recheck = (fields.term !== undefined && fields.term !== old.term) || changes.language !== undefined;
        const blank = !(changes.definition ?? old.definition);
        const archived = fields.archived ?? old.archived;
        const lookup = !archived && blank && (recheck || old.archived || !!old.workId);
        [result] = await tx
          .update(e)
          .set({
            classification,
            domains,
            label,
            tags,
            favorite,
            encounters,
            notes,
            archived: fields.archived,
            ...changes,
            ...(fields.term ? { term: fields.term.trim(), searchForm: vocabularyKey(fields.term) } : {}),
            ...(recheck ? { proposal: null, inputKey: null } : {}),
            ...(changes.definitionOrigin ? { primaryOrigin: 'manual' } : {}),
            ...(lookup
              ? { work: 'new' as const, workId: null, readyAt: sql`now()` }
              : changes.definitionOrigin || archived
                ? { work: null, workId: null, readyAt: null }
                : {}),
            updatedAt: sql`now()`,
            revision: old.revision + 1,
          })
          .where(where)
          .returning(saved);
      } else {
        const term = fields.term!.trim(),
          language = fields.language?.toLowerCase() ?? '';
        const first = dto.discoveryDay ? toTimeZoneStartOfDay(dto.discoveryDay, resolveTimeZone(user.settings?.timezone)).toISOString() : undefined;
        const defined = !!fields.definition?.trim();
        if (fields.definition && !defined) throw new BadRequestException('A definition cannot contain only whitespace');
        if (fields.meanings?.length && !defined) throw new BadRequestException('Choose a primary definition first');
        [result] = await tx
          .insert(e)
          .values({
            ...fields,
            ...(defined ? mirror([{ text: fields.definition!, provider: fields.provider ?? '', primary: true }, ...(fields.meanings ?? [])]) : {}),
            term,
            language,
            searchForm: vocabularyKey(term),
            userId: uid,
            firstSeenAt: first,
            discoveryDay: dto.discoveryDay,
            importedAt: sql`now()`,
            approvalRequired: true,
            languageOrigin: language ? 'manual' : 'unset',
            definitionOrigin: defined ? 'manual' : 'unset',
            primaryOrigin: defined ? 'manual' : 'unset',
            ...(!defined && !fields.archived ? { work: 'new' as const, readyAt: sql`now()` } : {}),
          })
          .returning(saved);
      }
      if (!result) throw new ConflictException('Retry with the latest revision');
      const [record] = await tx
        .insert(ops)
        .values({ userId: uid, vaultId, operationId, captureId, digest, ...result })
        .returning();
      return record;
    });
    this.repo.changed(uid);
    return { operationId, accountId: String(uid), entryId: receipt.entryId, groupId: receipt.groupId, revision: receipt.revision, captureId };
  }
}
