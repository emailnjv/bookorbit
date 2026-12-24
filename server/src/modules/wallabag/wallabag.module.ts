import { ArticleCatalogRepository } from './article-catalog.repository';
import { ArticleLibraryController } from './article-library.controller';
import { ArticleBrowse } from './article-browse';
import { ArticleSelections } from './article-selection';
import { ArticleExport } from './article-export';
import { ArticlePreview } from './article-preview';
import { BookModule } from '../book/book.module';
import { ArticleCatalogService } from './article-catalog.service';
import { Module } from '@nestjs/common';
import { UserModule } from '../user/user.module';
import { MetadataModule } from '../metadata/metadata.module';
import { BookCoverStoreModule } from '../book-cover-store/book-cover-store.module';
import { ArticleDetectionModule } from './detection/article-detection.module';
import { ArticleWorker } from './article-worker';
import { ArticleMetadata } from './article-metadata';
import { ArticleRecovery } from './article-recovery';
import { ArticleJobsController } from './article-jobs.controller';
import { WallabagController } from './wallabag.controller';
import { WallabagRepository } from './wallabag.repository';
import { WallabagService } from './wallabag.service';
import { WallabagClientService } from './wallabag-client.service';
@Module({
  imports: [BookModule, UserModule, MetadataModule, BookCoverStoreModule, ArticleDetectionModule],
  controllers: [ArticleLibraryController, WallabagController, ArticleJobsController],
  exports: [ArticleCatalogService, ArticleBrowse],
  providers: [
    ArticleBrowse,
    ArticleSelections,
    ArticleExport,
    ArticlePreview,
    ArticleCatalogRepository,
    ArticleCatalogService,
    WallabagClientService,
    WallabagRepository,
    WallabagService,
    ArticleWorker,
    ArticleMetadata,
    ArticleRecovery,
  ],
})
export class WallabagModule {}
