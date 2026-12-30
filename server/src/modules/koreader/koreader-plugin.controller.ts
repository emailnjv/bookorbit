import { PluginDeviceDto } from './dto/koreader-plugin.dto';
import { VocabularyOperationInterceptor } from '../../common/interceptors/vocabulary-operation.interceptor';
import { Permission } from '@bookorbit/types';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { VocabularyImportService } from '../vocabulary/vocabulary-import.service';
import { VocabularyWidgetsService } from '../vocabulary/vocabulary-widgets.service';
import { VocabularyWidgetsDto, VocabularyRunDto, VocabularyBatchDto, VocabularyCompleteDto } from './dto/koreader-vocabulary.dto';
import { Body, Param, ParseIntPipe, Controller, Get, Headers, Post, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { KoreaderAuthGuard } from './koreader-auth.guard';
import { KoreaderAnnotationExchangeService } from './koreader-annotation-exchange.service';
import { KoreaderBookmarkExchangeService } from './koreader-bookmark-exchange.service';
import { KoreaderPackageService } from './koreader-package.service';
import { KoreaderPluginAnnotationService } from './koreader-plugin-annotation.service';
import { KoreaderPluginService } from './koreader-plugin.service';
import { KoreaderStatsService } from './koreader-stats.service';
import {
  AnnotationExchangeAckDto,
  AnnotationExchangeDto,
  AnnotationPendingDto,
  AnnotationsUploadDto,
  BookStatesUploadDto,
  BookmarkExchangeAckDto,
  BookmarkExchangeDto,
  BulkProgressDto,
  MatchCheckDto,
  PageStatsUploadDto,
  SweepCompleteDto,
} from './dto';

@Public()
@UseGuards(KoreaderAuthGuard)
@Controller('koreader/plugin')
export class KoreaderPluginController {
  constructor(
    private readonly pluginService: KoreaderPluginService,
    private readonly statsService: KoreaderStatsService,
    private readonly annotationService: KoreaderPluginAnnotationService,
    private readonly annotationExchangeService: KoreaderAnnotationExchangeService,
    private readonly bookmarkExchangeService: KoreaderBookmarkExchangeService,
    private readonly widgets: VocabularyWidgetsService,
    private readonly vocabulary: VocabularyImportService,
    private readonly packageService: KoreaderPackageService,
  ) {}

  @Post('vocabulary/widgets')
  @UseInterceptors(VocabularyOperationInterceptor)
  @RequirePermission(Permission.KoreaderSync, Permission.Vocabulary)
  vocabularyWidgets(@CurrentUser() user: RequestUser, @Body() dto: VocabularyWidgetsDto) {
    return this.widgets.read(user, dto);
  }

  @Post('vocabulary/policy')
  @UseInterceptors(VocabularyOperationInterceptor)
  @RequirePermission(Permission.KoreaderSync, Permission.Vocabulary)
  vocabularyPolicy(@CurrentUser() user: RequestUser, @Body() dto: PluginDeviceDto) {
    return this.vocabulary.policy(user, dto.deviceId);
  }
  @Post('vocabulary/runs')
  @UseInterceptors(VocabularyOperationInterceptor)
  @RequirePermission(Permission.KoreaderSync, Permission.Vocabulary)
  vocabularyRun(@CurrentUser() user: RequestUser, @Body() dto: VocabularyRunDto) {
    return this.vocabulary.start(user, dto);
  }
  @Post('vocabulary/runs/:id/batches')
  @UseInterceptors(VocabularyOperationInterceptor)
  @RequirePermission(Permission.KoreaderSync, Permission.Vocabulary)
  vocabularyBatch(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: VocabularyBatchDto) {
    return this.vocabulary.batch(user, id, dto);
  }
  @Post('vocabulary/runs/:id/complete')
  @UseInterceptors(VocabularyOperationInterceptor)
  @RequirePermission(Permission.KoreaderSync, Permission.Vocabulary)
  vocabularyComplete(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: VocabularyCompleteDto) {
    return this.vocabulary.finish(user, id, dto);
  }

  @Post('match-check')
  matchCheck(@CurrentUser() user: RequestUser, @Body() dto: MatchCheckDto) {
    return this.pluginService.matchCheck(user, dto);
  }

  @Post('page-stats')
  uploadPageStats(@CurrentUser() user: RequestUser, @Body() dto: PageStatsUploadDto) {
    return this.statsService.uploadPageStats(user, dto);
  }

  /** Deprecated one-way upload kept for plugin 0.3.x; 0.4+ uses the exchange below. */
  @Post('annotations')
  uploadAnnotations(@CurrentUser() user: RequestUser, @Body() dto: AnnotationsUploadDto) {
    return this.annotationService.uploadAnnotations(user, dto);
  }

  @Post('annotations/exchange')
  exchangeAnnotations(@CurrentUser() user: RequestUser, @Body() dto: AnnotationExchangeDto) {
    return this.annotationExchangeService.exchange(user, dto);
  }

  @Post('annotations/pending')
  pendingAnnotationBooks(@CurrentUser() user: RequestUser, @Body() dto: AnnotationPendingDto) {
    return this.annotationExchangeService.pendingBooks(user, dto);
  }

  @Post('annotations/exchange-ack')
  exchangeAnnotationsAck(@CurrentUser() user: RequestUser, @Body() dto: AnnotationExchangeAckDto) {
    return this.annotationExchangeService.exchangeAck(user, dto);
  }

  @Post('bookmarks/exchange')
  exchangeBookmarks(@CurrentUser() user: RequestUser, @Body() dto: BookmarkExchangeDto) {
    return this.bookmarkExchangeService.exchange(user, dto);
  }

  @Post('bookmarks/exchange-ack')
  exchangeBookmarksAck(@CurrentUser() user: RequestUser, @Body() dto: BookmarkExchangeAckDto) {
    return this.bookmarkExchangeService.exchangeAck(user, dto);
  }

  @Post('book-states')
  uploadBookStates(@CurrentUser() user: RequestUser, @Body() dto: BookStatesUploadDto) {
    return this.pluginService.uploadBookStates(user, dto);
  }

  @Post('progress')
  bulkProgress(@CurrentUser() user: RequestUser, @Body() dto: BulkProgressDto) {
    return this.pluginService.bulkProgress(user, dto);
  }

  @Post('sweeps')
  sweepComplete(@CurrentUser() user: RequestUser, @Body() dto: SweepCompleteDto) {
    return this.pluginService.sweepComplete(user, dto);
  }

  @Get('version')
  getVersion(
    @CurrentUser() user: RequestUser,
    @Headers('x-bookorbit-device-id') deviceId?: string,
    @Headers('x-bookorbit-plugin-version') pluginVersion?: string,
  ) {
    return this.packageService.getVersionInfoForSelfUpdate(user.id, { deviceId, pluginVersion });
  }

  @Get('package')
  async downloadUpdatePackage(@CurrentUser() user: RequestUser, @Res() reply: FastifyReply) {
    const zip = await this.packageService.buildRawPluginPackage(user.id);
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="bookorbit.koplugin.zip"')
      .header('Cache-Control', 'no-store')
      .send(zip);
  }
}
