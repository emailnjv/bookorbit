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
  imports: [UserModule, MetadataModule, BookCoverStoreModule, ArticleDetectionModule],
  controllers: [WallabagController, ArticleJobsController],
  exports: [ArticleCatalogService],
  providers: [ArticleCatalogService, WallabagClientService, WallabagRepository, WallabagService, ArticleWorker, ArticleMetadata, ArticleRecovery],
})
export class WallabagModule {}
