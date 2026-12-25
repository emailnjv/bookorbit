import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import type { ArticleDetectionPage } from '@bookorbit/types';
import type { RequestUser } from '../../../common/types/request-user';
import { AiJobsService } from '../../ai-jobs/ai-jobs.service';
import { DetectionRepository, featureId } from './detection.repository';
import { evidenceKey, savedEvidence, webpageEvidence } from './evidence';

@Injectable()
export class ArticleDetectionService {
  private readonly logger = new Logger(ArticleDetectionService.name);
  constructor(
    private readonly repo: DetectionRepository,
    private readonly jobs: AiJobsService,
  ) {}
  async enqueue(userId: number, bookId: number, html: string): Promise<void> {
    try {
      await this.scan(await this.repo.owner(userId), bookId, 'auto', html);
    } catch {
      this.logger.warn(`[article.detection] [fail] userId=${userId} bookId=${bookId} - Could not queue the saved article`);
    }
  }
  async scan(u: RequestUser, bookId: number, mode: 'saved' | 'webpage' | 'auto' | 'batch', html?: string) {
    const row = await this.repo.missing(u, bookId);
    if (!row) {
      if (mode === 'auto' || mode === 'batch') return;
      throw new ConflictException('No accessible article with a missing, unlocked author.');
    }
    if (mode === 'auto') {
      const previous = await this.repo.record(u.id, bookId);
      if (previous?.digest === row.digest && previous.state !== 'queued') return;
    }
    const evidence = mode === 'webpage' ? await webpageEvidence(row.source?.url) : await savedEvidence(row.html || html || '', row.path);
    const key = evidenceKey(u.id, bookId, evidence);
    if (!(await this.repo.put(u, bookId, row.digest, key, evidence, mode === 'saved' || mode === 'webpage'))) return;
    await this.jobs.request({ actor: u, feature: featureId, kind: 'build', subjectRef: { userId: u.id, bookId, key } });
  }
  async batch(u: RequestUser, after: number) {
    const rows = await this.repo.batch(u, after);
    let failed = 0;
    for (const row of rows) {
      try {
        await this.scan(u, row.id, 'batch');
      } catch {
        failed++;
      }
    }
    return { count: rows.length, failed, after: rows.length === 8 ? rows.at(-1)!.id : null };
  }
  list(u: RequestUser, after: number, bookId?: number): Promise<ArticleDetectionPage> {
    return this.repo.list(u, after, bookId);
  }
  async review(u: RequestUser, bookId: number, key: string, action: 'approve' | 'reject', names?: string[]) {
    const authors = names?.map((n) => n.trim().replace(/\s+/g, ' '));
    if (action === 'approve' && (!authors?.length || authors.some((n) => !n || /[<>]/.test(n))))
      throw new BadRequestException('Enter a valid name for each author.');
    await this.repo.review(u, bookId, key, action === 'approve' ? authors! : null);
  }
}
