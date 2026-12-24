import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import type { FastifyReply } from 'fastify';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ArticleBrowse } from './article-browse';
import { ArticleSelections } from './article-selection';
import { ArticleExport } from './article-export';
import { ArticleBrowseDto, ArticleCollectionSearchDto, ArticleSelectDto, ArticleChangeDto } from './dto/article-browse.dto';

@Controller('wallabag')
@InteractiveOnly()
@RequirePermission(Permission.WallabagSync)
export class ArticleLibraryController {
  constructor(
    private readonly browse: ArticleBrowse,
    private readonly selections: ArticleSelections,
    private readonly exporter: ArticleExport,
  ) {}
  @Get('status')
  status(@CurrentUser() user: RequestUser) {
    return this.browse.status(user);
  }
  @Post('browse')
  @HttpCode(200)
  list(@CurrentUser() user: RequestUser, @Body() dto: ArticleBrowseDto) {
    return this.browse.browse(user, dto);
  }
  @Get('collections')
  collections(@CurrentUser() user: RequestUser, @Query() dto: ArticleCollectionSearchDto) {
    return this.browse.collections(user, dto.q);
  }
  @Get('articles/:id')
  detail(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return this.browse.detail(user, id);
  }
  @Post('selections')
  select(@CurrentUser() user: RequestUser, @Body() dto: ArticleSelectDto) {
    return this.selections.freeze(user, dto);
  }
  @Post('selections/:id/apply')
  @HttpCode(200)
  @ForbidPermission(Permission.DemoRestricted, 'Bulk edits are unavailable for demo accounts')
  apply(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ArticleChangeDto) {
    return this.selections.apply(user, id, dto);
  }
  @Get('selections/:id/preview')
  @RequirePermission(Permission.WallabagSync, Permission.LibraryDownload)
  @ForbidPermission(Permission.DemoRestricted, 'Bulk downloads are unavailable for demo accounts')
  preview(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.exporter.preview(user, id);
  }
  @Get('selections/:id/zip')
  @RequirePermission(Permission.WallabagSync, Permission.LibraryDownload)
  @ForbidPermission(Permission.DemoRestricted, 'Bulk downloads are unavailable for demo accounts')
  download(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Res() reply: FastifyReply) {
    return this.exporter.download(user, id, reply);
  }
}
