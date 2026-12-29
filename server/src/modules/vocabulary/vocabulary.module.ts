import { Module } from '@nestjs/common';
import { CommonModule } from '../../common/common.module';
import { VocabularyController } from './vocabulary.controller';
import { VocabularyRepository } from './vocabulary.repository';
import { VocabularyService } from './vocabulary.service';
import { VocabularyJobs } from './vocabulary-jobs.service';
import { VocabularyImportService } from './vocabulary-import.service';
@Module({
  imports: [CommonModule],
  controllers: [VocabularyController],
  providers: [VocabularyRepository, VocabularyService, VocabularyJobs, VocabularyImportService],
  exports: [VocabularyImportService],
})
export class VocabularyModule {}
