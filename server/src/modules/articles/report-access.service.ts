import { ForbiddenException, Injectable } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { ReportAccessRepository } from './report-access.repository';
import { has } from './article-token.service';

@Injectable()
export class ReportAccess {
  constructor(
    private readonly repository: ReportAccessRepository,
    private readonly libraries: LibraryScopeService,
  ) {}
  async library(actor: RequestUser) {
    if (!actor.active || !has(actor, Permission.ArticleImport)) throw new ForbiddenException();
    const [row] = await this.repository.library(actor.id);
    if (row && !(await this.libraries.canSee(actor, row.libraryId))) throw new ForbiddenException();
    return row;
  }
  async writable(actor: RequestUser) {
    const f = actor.contentFilters;
    if (f.includeTagIds.length || f.includeGenreIds.length || actor.permissions.includes(Permission.DemoRestricted))
      throw new ForbiddenException('Native imports require access to untagged articles');
    return this.library(actor);
  }
  async visible(actor: RequestUser) {
    const library = await this.library(actor);
    return this.repository.visible(actor, library?.libraryId ?? -1);
  }
}
