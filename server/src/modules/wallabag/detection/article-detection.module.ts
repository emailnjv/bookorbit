import { Module, type OnModuleInit } from '@nestjs/common';
import { UserModule } from '../../user/user.module';
import { AiModule } from '../../ai/ai.module';
import { MetadataModule } from '../../metadata/metadata.module';
import { StoryGuidesModule } from '../../story-guides/story-guides.module';
import { AiFeatureRegistry } from '../../ai-jobs/ai-feature.registry';
import { ArticleAuthorFeature } from './article-author.feature';
import { DetectionRepository } from './detection.repository';
import { ArticleDetectionService } from './article-detection.service';
import { ArticleDetectionController } from './article-detection.controller';
@Module({
  imports: [UserModule, AiModule, MetadataModule, StoryGuidesModule],
  providers: [ArticleDetectionService, DetectionRepository, ArticleAuthorFeature],
  controllers: [ArticleDetectionController],
  exports: [ArticleDetectionService],
})
export class ArticleDetectionModule implements OnModuleInit {
  constructor(
    private readonly registry: AiFeatureRegistry,
    private readonly feature: ArticleAuthorFeature,
  ) {}
  onModuleInit() {
    this.registry.register(this.feature);
  }
}
