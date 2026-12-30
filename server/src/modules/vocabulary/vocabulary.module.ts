import { VocabularyVaultService } from './vocabulary-vault.service';
import { AiModule } from '../ai/ai.module';
import { VocabularyAiService } from './vocabulary-ai.service';
import { VocabularySettingsController } from './vocabulary-settings.controller';
import { VocabularyProcessingService } from './vocabulary-processing.service';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularySyncService } from './vocabulary-sync.service';
import { VocabularySyncController } from './vocabulary-sync.controller';
import { VocabularyWidgetsService } from './vocabulary-widgets.service';
import { Module } from '@nestjs/common';
import { CommonModule } from '../../common/common.module';
import { VocabularyController } from './vocabulary.controller';
import { VocabularyRepository } from './vocabulary.repository';
import { VocabularyService } from './vocabulary.service';
import { VocabularyJobs } from './vocabulary-jobs.service';
import { VocabularyImportService } from './vocabulary-import.service';
@Module({
  imports: [CommonModule, AiModule],
  controllers: [VocabularySettingsController, VocabularyController, VocabularySyncController],
  providers: [
    VocabularyVaultService,
    VocabularyAiService,
    VocabularyDictionaryService,
    VocabularyProcessingService,
    VocabularySyncService,
    VocabularyWidgetsService,
    VocabularyRepository,
    VocabularyService,
    VocabularyJobs,
    VocabularyImportService,
  ],
  exports: [VocabularyService, VocabularyWidgetsService, VocabularyImportService],
})
export class VocabularyModule {}
