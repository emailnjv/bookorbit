import { Injectable, ForbiddenException } from '@nestjs/common';
import { Permission, type ReportSeries, type ReportBrowse } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { ReportLibraryRepository } from './report-library.repository';
import { has } from './article-token.service';
import type { PreviewDto, RestoreDto, StateDto } from './dto/report.dto';
@Injectable()
export class ReportLibraryService {
  constructor(private readonly repository: ReportLibraryRepository) {}
  series(actor: RequestUser, after?: string) {
    return this.repository.series(actor, after);
  }
  saveSeries(actor: RequestUser, data: ReportSeries, rename = false) {
    if (!has(actor, Permission.ArticleSeriesCreate)) throw new ForbiddenException();
    return this.repository.saveSeries(actor, data, rename);
  }
  count(actor: RequestUser) {
    return this.repository.count(actor);
  }
  browse(actor: RequestUser, query: ReportBrowse) {
    return this.repository.browse(actor, query);
  }
  editions(actor: RequestUser, id: number, current = false, before?: number) {
    return this.repository.editions(actor, id, current, before);
  }
  restore(actor: RequestUser, id: number, dto: RestoreDto) {
    return this.repository.restore(actor, id, dto);
  }
  state(actor: RequestUser, id: number, dto: StateDto) {
    return this.repository.state(actor, id, dto);
  }
  async remove(actor: RequestUser, id: number, expected: number) {
    if (!has(actor, Permission.LibraryDeleteBooks)) throw new ForbiddenException();
    await this.repository.remove(actor, id, expected);
  }
  stage(actor: RequestUser, dto: PreviewDto) {
    return this.repository.stage(actor, dto);
  }
  draft(actor: RequestUser, id: string) {
    return this.repository.draft(actor, id);
  }
}
