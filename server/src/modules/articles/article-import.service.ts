import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { REPORT_BYTES, type ReportSubmission } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { storageConfig } from '../../config/config';
import { digest } from './article-token.service';
import { ReportAccess } from './report-access.service';
import { ArticleImportRepository } from './article-import.repository';
export function checkBody(body: string) {
  if (Buffer.byteLength(body) > REPORT_BYTES) throw new PayloadTooLargeException('Use a report up to 512 KiB');
  if (!body.trim() || body.includes('\0')) throw new BadRequestException('Provide a UTF-8 article');
}
export function normalize(dto: ReportSubmission) {
  checkBody(dto.body);
  if (
    [dto.title, dto.source, dto.seriesName].some((v) => v?.includes('\0')) ||
    (dto.issueDate && (+dto.issueDate.slice(0, 4) < 1000 || +dto.issueDate.slice(0, 4) > 2200))
  )
    throw new BadRequestException('Invalid report metadata');
  if ((dto.seriesKey && !dto.issueDate) || (!dto.seriesKey && dto.seriesName) || (dto.issueId && (dto.seriesKey || dto.issueDate)))
    throw new BadRequestException('Use a series and issue date, or an existing issue ID');
  return {
    title: dto.title.trim(),
    source: dto.source.trim(),
    format: dto.format,
    sourceUrl: dto.sourceUrl ?? null,
    body: dto.body.replace(/\r\n?/g, '\n').trim(),
  };
}
@Injectable()
export class ArticleImportService {
  private readonly logger = new Logger(ArticleImportService.name);
  constructor(
    private readonly repository: ArticleImportRepository,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
    private readonly access: ReportAccess,
  ) {}
  async submit(actor: RequestUser, dto: ReportSubmission) {
    if (this.storage.pauseReportImports) throw new ServiceUnavailableException('Report imports paused');
    const value = normalize(dto),
      userId = actor.id,
      integration = actor.articleToken?.id ?? 0;
    if (actor.articleToken?.seriesKey && dto.seriesKey !== actor.articleToken.seriesKey) throw new ForbiddenException('Use the configured series');
    if (actor.articleToken && dto.issueId) throw new ForbiddenException('Use the series key and date for connector corrections');
    await this.access.writable(actor);
    const fingerprint = digest(JSON.stringify([value, dto.seriesKey, dto.issueDate, dto.issueId]));
    const start = Date.now(),
      ids = 'userId=' + userId + ' integration=' + integration;
    this.logger.log('[report.import] [start] ' + ids + ' - accepting report');
    try {
      const result = await this.repository.accept(actor, dto, value, fingerprint);
      this.logger.log('[report.import] [end] ' + ids + ' durationMs=' + (Date.now() - start) + ' result=' + result.result + ' - accepted');
      return result;
    } catch (error) {
      this.logger.warn(
        '[report.import] [fail] ' +
          ids +
          ' durationMs=' +
          (Date.now() - start) +
          ' errorClass=' +
          (error instanceof Error ? error.constructor.name : 'Unknown') +
          ' error="submission failed" - rejected',
      );
      throw error;
    }
  }
  status(actor: RequestUser, id: string, retry = false) {
    return this.repository.status(actor, id, retry);
  }
}
