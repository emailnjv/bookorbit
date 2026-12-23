import { Controller, Get, Post, Patch, Body, Param, ParseIntPipe, HttpCode } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ArticleWorker } from './article-worker';
import { ArticleMetadata } from './article-metadata';
import { ArticleRecovery } from './article-recovery';
import { WallabagService } from './wallabag.service';
import { AcceptReplacementDto, ArticleJobDto, ArticleMetadataDto } from './dto';

@Controller('wallabag')
@InteractiveOnly()
@RequirePermission(Permission.WallabagSync)
export class ArticleJobsController {
  constructor(
    private readonly worker: ArticleWorker,
    private readonly articles: WallabagService,
    private readonly recovery: ArticleRecovery,
    private readonly metadata: ArticleMetadata,
  ) {}
  @Post('jobs')
  @HttpCode(204)
  async control(@CurrentUser() user: RequestUser, @Body() dto: ArticleJobDto) {
    await this.articles.assertAccess(user);
    return this.worker.control(user.id, dto.action);
  }
  @Patch('articles/:id/metadata')
  @HttpCode(204)
  async edit(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ArticleMetadataDto) {
    await this.articles.assertAccess(user, id);
    return this.metadata.edit(user.id, id, dto);
  }
  @Get('articles/:id/preview')
  async preview(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number) {
    await this.articles.assertAccess(user, id);
    return this.recovery.preview(user.id, id);
  }
  @Post('articles/:id/accept')
  @HttpCode(204)
  async accept(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: AcceptReplacementDto) {
    await this.articles.assertAccess(user, id);
    await this.recovery.promote(user.id, id, null, dto);
  }
  @Post('articles/:id/cancel')
  @HttpCode(204)
  async cancel(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number) {
    await this.articles.assertAccess(user, id);
    return this.worker.change(user.id, id, true);
  }
  @Post('articles/:id/retry')
  @HttpCode(204)
  async retry(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number) {
    await this.articles.assertAccess(user, id);
    return this.worker.change(user.id, id, false);
  }
}
