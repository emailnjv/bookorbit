import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { relative, dirname } from 'node:path';
import { Open } from 'unzipper';
import { and, eq, sql, isNull, isNotNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ArticleReplacement } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  annotations as a,
  annotationPositions as p,
  readingProgress as r,
  bookmarks,
  bookJournalEntries,
  koreaderDeviceProgress as devices,
  books,
  bookFiles,
  wallabagEntries as e,
  articleRevisions,
  bookMetadata,
  wallabagConnections,
} from '../../db/schema';
import { bumpKoreaderHashRevisions, recordBookFileHashHistory } from '../../db/book-file-hash-history';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import {
  parseChapterDocument,
  collapsedRangeToCfi,
  collapsedPointToCfi,
  collapsedPointToXPointer,
  collapsedRangeToXPointerPair,
  cfiPointToCollapsedCp,
  xpointerPointToCollapsed,
  CONVERTER_VERSION,
} from '../position-converter/position-converter.core';
import type { AcceptReplacementDto } from './dto';
type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export async function readChapter(path: string) {
  const zip = await Open.file(path);
  const chapter = zip.files.find((x) => x.path === 'article.xhtml');
  if (
    !chapter ||
    chapter.uncompressedSize > 32 * 1024 * 1024 ||
    !(await zip.files.find((x) => x.path === 'mimetype')?.buffer())?.equals(Buffer.from('application/epub+zip')) ||
    !zip.files.some((x) => x.path === 'book.opf')
  )
    throw new ConflictException('Invalid article EPUB');
  return (await chapter.buffer()).toString();
}
export function matches(text: string, quote: string) {
  const result: number[] = [];
  if (!quote.trim()) return result;
  // String indexes count UTF-16 code units. The position converter counts Unicode code points.
  let units = 0,
    points = 0;
  for (let offset = text.indexOf(quote); offset !== -1 && result.length < 100; offset = text.indexOf(quote, offset + 1)) {
    while (units < offset) {
      units += text.codePointAt(units)! > 0xffff ? 2 : 1;
      points++;
    }
    result.push(points);
  }
  return result;
}
export function matchResume(oldText: string, next: string, at: number | null) {
  if (at === null || !Number.isInteger(at) || at < 0) return null;
  const points = Array.from(oldText);
  if (at >= points.length) return null;
  const start = Math.max(0, at - 36);
  const context = points.slice(start, at + 36).join('');
  const places = matches(next, context);
  return places.length === 1 ? places[0] + at - start : null;
}
const fingerprint = (x: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(x, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)))
    .digest('hex');
@Injectable()
export class ArticleRecovery {
  constructor(@Inject(DB) private readonly db: Db) {}
  async preview(userId: number, id: number) {
    return this.db.transaction(async (tx) => (await this.inspect(tx, userId, id)).view);
  }
  private async inspect(tx: Tx, userId: number, id: number) {
    const [book] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, id), sql`exists(select 1 from ${e} where ${e.userId}=${userId} and ${e.bookId}=${books.id})`))
      .for('update');
    const [row] = await tx
      .select({ staged: e.staged, digest: e.digest, revision: e.revision, claim: e.claimToken, job: e.job, paused: wallabagConnections.paused })
      .from(e)
      .innerJoin(wallabagConnections, and(eq(wallabagConnections.userId, e.userId), eq(wallabagConnections.libraryId, book?.libraryId ?? -1)))
      .where(and(eq(e.userId, userId), eq(e.bookId, id)))
      .for('update', { of: e });
    if (!row?.staged || !book || !['running', 'review'].includes(row.job)) throw new NotFoundException('No staged article');
    const stage = row.staged;
    const [file] = book.primaryFileId
      ? await tx
          .select()
          .from(bookFiles)
          .where(and(eq(bookFiles.id, book.primaryFileId), eq(bookFiles.bookId, id)))
          .for('update')
      : [];
    if (
      (file?.fileHash !== stage.activeHash && !(stage.activeHash === null && !file?.fileHash)) ||
      row.digest !== stage.digest ||
      stage.revision !== row.revision
    )
      throw new ConflictException('Article changed. Rebuild the preview.');
    if (dirname(stage.path) !== book.folderPath || (await computeFileHash(stage.path)) !== stage.hash)
      throw new ConflictException('Staged file changed');
    if (file?.fileHash) {
      const actual = await computeFileHash(file.absolutePath).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null;
        throw err;
      });
      if (actual && actual !== file.fileHash) throw new ConflictException('The current EPUB changed outside BookOrbit');
    }
    const next = await readChapter(stage.path);
    const before = file ? await readChapter(file.absolutePath).catch(() => null) : null;
    const unchanged = before === next;
    const original = before ? parseChapterDocument(before) : null;
    const doc = parseChapterDocument(next);
    const text = doc.index.collapsed;
    const highlights = await tx
      .select({ id: a.id, text: a.text, version: a.version, deleted: a.deletedAt })
      .from(a)
      .where(and(eq(a.userId, userId), eq(a.bookId, id)))
      .orderBy(a.id)
      .for('update');
    const positions = await tx
      .select({ value: p })
      .from(p)
      .innerJoin(a, eq(a.id, p.annotationId))
      .where(and(eq(a.userId, userId), eq(a.bookId, id), eq(p.userId, userId)))
      .orderBy(p.id)
      .for('update');
    const fileId = file?.id ?? -1;
    const [progress] = await tx
      .select()
      .from(r)
      .where(and(eq(r.userId, userId), eq(r.bookFileId, fileId)))
      .for('update');
    const deviceRows = await tx
      .select()
      .from(devices)
      .where(and(eq(devices.userId, userId), eq(devices.bookFileId, fileId)))
      .orderBy(devices.id)
      .for('update');
    const marks = await tx
      .select({ id: bookmarks.id, cfi: bookmarks.cfi, pos: bookmarks.devicePos })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, userId), eq(bookmarks.bookId, id), isNull(bookmarks.deletedAt)))
      .orderBy(bookmarks.id)
      .for('update');
    const journal = await tx
      .select({ id: bookJournalEntries.id, cfi: bookJournalEntries.cfi })
      .from(bookJournalEntries)
      .where(and(eq(bookJournalEntries.userId, userId), eq(bookJournalEntries.bookId, id), isNotNull(bookJournalEntries.cfi)))
      .orderBy(bookJournalEntries.id)
      .for('update');
    const previous = { file, highlights, positions, progress, deviceRows, marks, journal };
    const at =
      original && progress?.cfi
        ? cfiPointToCollapsedCp(original, progress.cfi)
        : original && progress?.koreaderProgress
          ? xpointerPointToCollapsed(original, progress.koreaderProgress)
          : null;
    const resume =
      progress && !unchanged ? { percentage: progress.percentage, matched: original ? matchResume(original.index.collapsed, text, at) : null } : null;
    const view: ArticleReplacement = {
      token: fingerprint([stage, previous, fingerprint(next), before && fingerprint(before)]),
      text,
      positions: unchanged
        ? []
        : highlights.map((h) => {
            const quote = h.text.replace(/\s+/g, ' ').trim();
            return { id: h.id, quote, matches: matches(text, quote) };
          }),
      resume,
      blocked:
        !unchanged &&
        (!!marks.length ||
          !!journal.length ||
          deviceRows.some(
            (d) => d.progress && (!original || matchResume(original.index.collapsed, text, xpointerPointToCollapsed(original, d.progress)) === null),
          )),
    };
    return { row, book, stage, doc, original, view, previous, unchanged };
  }
  async promote(userId: number, id: number, claim: string | null, decision?: AcceptReplacementDto) {
    return this.db.transaction(
      async (tx) => {
        const { row, book, stage, doc, original, view, previous, unchanged } = await this.inspect(tx, userId, id);
        const { file, progress, deviceRows } = previous;
        if (decision ? row.job !== 'review' || view.token !== decision.token : row.job !== 'running' || row.claim !== claim || row.paused)
          throw new ConflictException('Refresh the preview before applying');
        const scope = and(eq(e.userId, userId), eq(e.bookId, id));
        const missing = !!file && !original;
        if (
          !decision &&
          (view.blocked ||
            (missing && view.positions.length > 0) ||
            view.positions.some((x) => x.matches.length !== 1) ||
            (view.resume && view.resume.matched === null))
        ) {
          await tx
            .update(e)
            .set({ job: 'review', claimToken: null, staged: { ...stage, activeMissing: missing } })
            .where(scope);
          return false;
        }
        if (view.blocked) throw new ConflictException('Keep this edition until all device or bookmark locations can be verified');
        const info = await stat(stage.path, { bigint: true });
        const attrs = {
          absolutePath: stage.path,
          relPath: relative(dirname(book.folderPath), stage.path),
          ino: info.ino,
          mtime: info.mtime,
          sizeBytes: Number(info.size),
          fileHash: stage.hash,
        };
        let fileId = file?.id;
        if (file) {
          await tx
            .insert(articleRevisions)
            .values({ bookId: id, userId, previous: { ...previous, file: { ...file, ino: String(file.ino) } }, publishedPath: stage.path });
          if (file.fileHash && file.fileHash !== stage.hash) await recordBookFileHashHistory(tx, file.id, file.fileHash, 'rescan');
          await tx.update(bookFiles).set(attrs).where(eq(bookFiles.id, file.id));
        } else {
          const [created] = await tx
            .insert(bookFiles)
            .values({ ...attrs, bookId: id, format: 'epub', libraryFolderId: book.libraryFolderId })
            .returning({ id: bookFiles.id });
          fileId = created.id;
          await tx
            .update(bookMetadata)
            .set({ coverUpdatedAt: new Date(), coverSource: 'extracted' })
            .where(
              and(
                eq(bookMetadata.bookId, id),
                isNull(bookMetadata.coverUpdatedAt),
                sql`exists (select 1 from ${schema.bookCovers} where ${schema.bookCovers.bookId}=${id})`,
              ),
            );
        }
        for (const h of view.positions) {
          const start = decision?.choices?.find((x) => x.id === h.id)?.at ?? (h.matches.length === 1 ? h.matches[0] : -1);
          if (!h.matches.includes(start)) throw new ConflictException('Select a verified passage for every highlight');
          const end = start + Array.from(h.quote).length;
          const cfi = collapsedRangeToCfi(doc, 0, start, end),
            pair = collapsedRangeToXPointerPair(doc, 0, start, end);
          if (!cfi || !pair) throw new ConflictException('Could not verify the replacement location');
          for (const value of [
            { format: 'cfi' as const, pos0: cfi, pos1: null },
            { format: 'xpointer' as const, ...pair },
          ]) {
            const attrs = { ...value, bookFileId: fileId, status: 'repaired' as const, converterVersion: CONVERTER_VERSION, extras: null };
            await tx
              .insert(p)
              .values({ ...attrs, userId, annotationId: h.id })
              .onConflictDoUpdate({ target: [p.annotationId, p.format], set: attrs });
          }
          await tx
            .update(p)
            .set({ status: 'pending', pos0: null, pos1: null, extras: null })
            .where(and(eq(p.annotationId, h.id), eq(p.userId, userId), eq(p.format, 'kobo_span')));
          await tx
            .update(a)
            .set({ version: sql`${a.version}+1` })
            .where(and(eq(a.id, h.id), eq(a.userId, userId)));
        }
        if (view.resume && progress) {
          const cp = decision?.resumeAt ?? view.resume.matched;
          if (cp == null || cp < 0 || cp >= doc.index.collapsedCpLength) throw new ConflictException('Choose a resume point');
          const cfi = collapsedPointToCfi(doc, 0, cp),
            xp = collapsedPointToXPointer(doc, 0, cp);
          if (!cfi || !xp) throw new ConflictException('Could not locate the reading position');
          await tx
            .update(r)
            .set({
              cfi,
              koreaderProgress: xp,
              koboLocationSource: null,
              koboLocationType: null,
              koboLocationValue: null,
              koboContentSourceProgressPercent: null,
              textUpdatedAt: new Date(),
            })
            .where(and(eq(r.userId, userId), eq(r.bookFileId, progress.bookFileId)));
        }
        if (!unchanged && original)
          for (const device of deviceRows) {
            if (!device.progress) continue;
            const at = matchResume(original.index.collapsed, view.text, xpointerPointToCollapsed(original, device.progress));
            const progress = at === null ? null : collapsedPointToXPointer(doc, 0, at);
            if (!progress) throw new ConflictException('Device progress needs review');
            await tx
              .update(devices)
              .set({ progress })
              .where(and(eq(devices.userId, userId), eq(devices.id, device.id)));
          }
        await bumpKoreaderHashRevisions(tx, [book.libraryId]);
        await tx.update(books).set({ primaryFileId: fileId, status: 'present', updatedAt: new Date() }).where(eq(books.id, id));
        await tx
          .update(e)
          .set({
            epubVersion: stage.version,
            previewRetryAt: null,
            job: 'ready',
            claimToken: null,
            staged: null,
            attempts: 0,
            nextRun: new Date(Date.now() + 86400000),
          })
          .where(scope);
        return true;
      },
      { isolationLevel: 'serializable' },
    );
  }
}
