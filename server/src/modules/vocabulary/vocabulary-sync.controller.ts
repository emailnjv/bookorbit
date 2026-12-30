import { VocabularyVaultService } from './vocabulary-vault.service';
import { VaultQuery, SnapshotQuery, VaultPolicy, VaultOperation } from './dto/vocabulary.dto';
import { Controller, Body, Post, Get, Query, UseInterceptors } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { VocabularyOperationInterceptor } from '../../common/interceptors/vocabulary-operation.interceptor';
import type { RequestUser } from '../../common/types/request-user';
import { VocabularyDayDto, VocabularyStatusDto, VocabularySyncDto } from './dto/vocabulary.dto';
import { VocabularySyncService } from './vocabulary-sync.service';

@Controller('vocabulary/sync')
@UseInterceptors(VocabularyOperationInterceptor)
@RequirePermission(Permission.Vocabulary)
@ForbidPermission(Permission.DemoRestricted, 'Vocabulary is unavailable for demo accounts')
export class VocabularySyncController {
  constructor(
    private readonly sync: VocabularySyncService,
    private readonly vault: VocabularyVaultService,
  ) {}
  @Get('capabilities') capabilities(@CurrentUser() user: RequestUser, @Query() q: VaultQuery) {
    return this.vault.capabilities(user, q.vaultId);
  }
  @Get('snapshot') snapshot(@CurrentUser() user: RequestUser, @Query() q: SnapshotQuery) {
    return this.vault.snapshot(user, q);
  }
  @Post('policy') policy(@CurrentUser() user: RequestUser, @Body() dto: VaultPolicy) {
    return this.vault.policy(user, dto);
  }
  @Post('operations') operations(@CurrentUser() user: RequestUser, @Body() dto: VaultOperation) {
    return this.vault.apply(user, dto);
  }

  @Get('day')
  day(@CurrentUser() user: RequestUser, @Query() query: VocabularyDayDto) {
    return this.sync.day(user, query);
  }

  @Get('entries')
  entries(@CurrentUser() user: RequestUser, @Query() query: VocabularySyncDto) {
    return this.sync.entries(user, query);
  }

  @Get('status')
  status(@CurrentUser() user: RequestUser, @Query() query: VocabularyStatusDto) {
    return this.sync.status(user, query.ids);
  }
}
