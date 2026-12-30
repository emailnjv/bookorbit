import { VocabularyOperationInterceptor } from '../../common/interceptors/vocabulary-operation.interceptor';
import { UseInterceptors, Body, Controller, Get, Delete, Param, ParseUUIDPipe, Post, Patch, Query, Res } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import type { FastifyReply } from 'fastify';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularyService } from './vocabulary.service';
import { VocabularyJobs } from './vocabulary-jobs.service';
import {
  VocabularyQueryDto,
  VocabularyBookQueryDto,
  VocabularyWriteDto,
  VocabularyEditDto,
  VocabularyDeviceDto,
  SelectionDto,
  BulkDto,
  ExportDto,
} from './dto/vocabulary.dto';

@Controller('vocabulary')
@InteractiveOnly()
@UseInterceptors(VocabularyOperationInterceptor)
@RequirePermission(Permission.Vocabulary)
@ForbidPermission(Permission.DemoRestricted, 'Vocabulary is unavailable for demo accounts')
export class VocabularyController {
  constructor(
    private readonly service: VocabularyService,
    private readonly jobs: VocabularyJobs,
    private readonly dictionaries: VocabularyDictionaryService,
  ) {}
  @Get() async list(@CurrentUser() user: RequestUser, @Query() query: VocabularyQueryDto) {
    return this.service.list(user, query);
  }
  @Get('info') async info(@CurrentUser() user: RequestUser, @Query() query: VocabularyQueryDto) {
    const info = await this.service.info(user, query);
    return { ...info, notices: await this.dictionaries.noticesFor(user.id) };
  }
  @Get('stats') async stats(@CurrentUser() user: RequestUser, @Query() query: VocabularyQueryDto) {
    return this.service.stats(user, query);
  }
  @Get('books') async books(@CurrentUser() user: RequestUser, @Query() query: VocabularyBookQueryDto) {
    return this.service.books(user, query);
  }
  @Post() create(@CurrentUser() user: RequestUser, @Body() dto: VocabularyWriteDto) {
    return this.service.create(user, dto);
  }
  @Post('selections') select(@CurrentUser() user: RequestUser, @Body() dto: SelectionDto) {
    return this.jobs.select(user, dto.filter);
  }
  @Post('bulk') bulk(@CurrentUser() user: RequestUser, @Body() dto: BulkDto) {
    return this.jobs.start(user, dto);
  }
  @Post('exports') export(@CurrentUser() user: RequestUser, @Body() dto: ExportDto) {
    return this.jobs.start(user, dto);
  }
  @Get('bulk/:id') bulkStatus(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.status(user, id, 'bulk');
  }
  @Delete('bulk/:id') bulkCancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.cancel(user, id, 'bulk');
  }
  @Get('exports/:id') exportStatus(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.status(user, id, 'export');
  }
  @Delete('exports/:id') exportCancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.cancel(user, id, 'export');
  }
  @Get('exports/:id/file') async download(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Res() reply: FastifyReply) {
    const { extension, mime, stream } = await this.jobs.download(user, id);
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="vocabulary.${extension}"`)
      .type(mime + '; charset=utf-8')
      .send(stream);
  }
  @Delete('imports/:deviceId/context') context(@CurrentUser() user: RequestUser, @Param() dto: VocabularyDeviceDto) {
    return this.service.purge(user, dto.deviceId, true);
  }
  @Delete('imports/:deviceId') remove(@CurrentUser() user: RequestUser, @Param() dto: VocabularyDeviceDto) {
    return this.service.purge(user, dto.deviceId, false);
  }
  @Get(':id/duplicates')
  duplicates(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.duplicates(user, id);
  }
  @Get(':id') async detail(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detail(user, id);
  }
  @Patch(':id') edit(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VocabularyEditDto) {
    return this.service.edit(user, id, dto);
  }
}
