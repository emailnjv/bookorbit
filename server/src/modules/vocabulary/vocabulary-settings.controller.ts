import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req, UseInterceptors } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import type { FastifyRequest } from 'fastify';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { VocabularyOperationInterceptor } from '../../common/interceptors/vocabulary-operation.interceptor';
import type { RequestUser } from '../../common/types/request-user';
import {
  RemoteDictionaryDto,
  VocabularyActionDto,
  VocabularySettingsDto,
  VocabularyDictionaryDto,
  VocabularyLookupDto,
} from './dto/vocabulary-settings.dto';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularyProcessingService } from './vocabulary-processing.service';
import { VocabularyRepository } from './vocabulary.repository';
import { preferences, savePreferences } from './vocabulary-settings';
@Controller('vocabulary/settings')
@InteractiveOnly()
@UseInterceptors(VocabularyOperationInterceptor)
@RequirePermission(Permission.Vocabulary)
@ForbidPermission(Permission.DemoRestricted, 'Vocabulary is unavailable for demo accounts')
export class VocabularySettingsController {
  constructor(
    private readonly repo: VocabularyRepository,
    private readonly dictionaries: VocabularyDictionaryService,
    private readonly work: VocabularyProcessingService,
  ) {}
  @Get()
  async settings(@CurrentUser() user: RequestUser) {
    const { policyVersion, ...settings } = await preferences(this.repo.db, user.id);
    return { settings, policyVersion, dictionaries: await this.dictionaries.list(user.id) };
  }
  @Put()
  async save(@CurrentUser() user: RequestUser, @Body() dto: VocabularySettingsDto) {
    await savePreferences(this.repo.db, await this.repo.access(user), dto);
    return this.settings(user);
  }
  @Get('progress')
  progress(@CurrentUser() user: RequestUser) {
    return this.work.progress(user);
  }
  @Post('processing')
  process(@CurrentUser() user: RequestUser, @Body() dto: VocabularyActionDto) {
    return this.work.action(user, dto.action);
  }
  @Post('lookup')
  async lookup(@CurrentUser() user: RequestUser, @Body() dto: VocabularyLookupDto) {
    return this.dictionaries.lookup(user.id, dto.term, dto.language, await preferences(this.repo.db, user.id), await this.dictionaries.list(user.id));
  }
  @Post('dictionaries')
  install(@CurrentUser() user: RequestUser, @Query() dto: VocabularyDictionaryDto, @Req() req: FastifyRequest) {
    return this.dictionaries.install(user, false, dto.language, req);
  }
  @Post('shared')
  @RequirePermission(Permission.Vocabulary, Permission.ManageAppSettings)
  installShared(@CurrentUser() user: RequestUser, @Query() dto: VocabularyDictionaryDto, @Req() req: FastifyRequest) {
    return this.dictionaries.install(user, true, dto.language, req);
  }
  @Post('dictionaries/remote')
  remote(@CurrentUser() user: RequestUser, @Body() dto: RemoteDictionaryDto) {
    return this.dictionaries.remote(user, false, dto);
  }
  @Post('shared/remote')
  @RequirePermission(Permission.Vocabulary, Permission.ManageAppSettings)
  remoteShared(@CurrentUser() user: RequestUser, @Body() dto: RemoteDictionaryDto) {
    return this.dictionaries.remote(user, true, dto);
  }
  @Delete('dictionaries/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.dictionaries.remove(user, id, false);
  }
  @Delete('shared/:id')
  @RequirePermission(Permission.Vocabulary, Permission.ManageAppSettings)
  removeShared(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.dictionaries.remove(user, id, true);
  }
}
