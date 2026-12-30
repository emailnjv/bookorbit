import { VocabularyModule } from '../vocabulary/vocabulary.module';
import { Module } from '@nestjs/common';

import { AnnotationModule } from '../annotation/annotation.module';
import { AuthorsModule } from '../authors/authors.module';
import { SeriesModule } from '../series/series.module';
import { TaxonomyModule } from '../taxonomy/taxonomy.module';
import { WallabagModule } from '../wallabag/wallabag.module';
import { BrowseCountsController } from './browse-counts.controller';
import { BrowseCountsService } from './browse-counts.service';

@Module({
  imports: [AuthorsModule, SeriesModule, AnnotationModule, TaxonomyModule, WallabagModule, VocabularyModule],
  controllers: [BrowseCountsController],
  providers: [BrowseCountsService],
  exports: [BrowseCountsService],
})
export class BrowseCountsModule {}
