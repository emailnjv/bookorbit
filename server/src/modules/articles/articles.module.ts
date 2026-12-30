import { ReportAccessRepository } from './report-access.repository';
import { ArticleTokenRepository } from './article-token.repository';
import { ReportLibraryRepository } from './report-library.repository';
import { ArticleImportRepository } from './article-import.repository';
import { Global, Module } from '@nestjs/common';
import { UserModule } from '../user/user.module';
import { ArticleImportService } from './article-import.service';
import { ArticleTokenService } from './article-token.service';
import { ReportAccess } from './report-access.service';
import { ReportLibraryService } from './report-library.service';
import { ReportMcpService } from './report-mcp.service';
import { ReportRenderService } from './report-render.service';
import { ReportWorker } from './report-worker';
import { ArticlesController } from './articles.controller';
@Global()
@Module({
  imports: [UserModule],
  controllers: [ArticlesController],
  providers: [
    ReportAccessRepository,
    ArticleTokenRepository,
    ReportLibraryRepository,
    ArticleImportRepository,
    ReportWorker,
    ReportAccess,
    ArticleImportService,
    ReportLibraryService,
    ArticleTokenService,
    ReportRenderService,
    ReportMcpService,
    { provide: 'ARTICLE_TOKEN_AUTH', useExisting: ArticleTokenService },
  ],
  exports: ['ARTICLE_TOKEN_AUTH', ReportLibraryService],
})
export class ArticlesModule {}
