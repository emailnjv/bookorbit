import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  MethodNotAllowedException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  SetMetadata,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { ForbidPermission } from '../../common/decorators/forbid-permission.decorator';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ReportDto, BrowseDto, SeriesDto, SeriesQuery, RestoreDto, DeleteDto, PreviewDto, TokenDto, BeforeDto, StateDto } from './dto/report.dto';
import { ArticleImportService } from './article-import.service';
import { ArticleTokenService } from './article-token.service';
import { ReportLibraryService } from './report-library.service';
import { ReportMcpService } from './report-mcp.service';
import { ReportRenderService } from './report-render.service';
import { ReportAccess } from './report-access.service';

const Submission = () => SetMetadata('articleSubmission', true);
@Controller('articles')
@Throttle({ default: { limit: 120, ttl: 60000 } })
@InteractiveOnly()
@RequirePermission(Permission.ArticleImport)
@ForbidPermission(Permission.DemoRestricted)
export class ArticlesController {
  constructor(
    private readonly imports: ArticleImportService,
    private readonly library: ReportLibraryService,
    private readonly renderer: ReportRenderService,
    private readonly access: ReportAccess,
    private readonly tokens: ArticleTokenService,
    private readonly mcp: ReportMcpService,
  ) {}
  @Post('import')
  @Submission()
  async submit(@CurrentUser() actor: RequestUser, @Body() dto: ReportDto, @Res({ passthrough: true }) reply: FastifyReply) {
    const receipt = await this.imports.submit(actor, dto);
    reply.code(receipt.result === 'unchanged' ? 200 : 202);
    return receipt;
  }
  @Get('imports/:id')
  @Submission()
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() actor: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.status(actor, id);
  }
  @Post('imports/:id/retry')
  @HttpCode(202)
  retry(@CurrentUser() actor: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.imports.status(actor, id, true);
  }
  @Post('preview')
  @HttpCode(200)
  async preview(@CurrentUser() actor: RequestUser, @Body() dto: PreviewDto) {
    await this.access.writable(actor);
    return this.renderer.preview(dto);
  }
  @Post('browse')
  @HttpCode(200)
  @RequireAnyPermission(Permission.ArticleImport, Permission.WallabagSync)
  browse(@CurrentUser() actor: RequestUser, @Body() dto: BrowseDto) {
    return this.library.browse(actor, dto);
  }
  @Get('series')
  series(@CurrentUser() actor: RequestUser, @Query() q: SeriesQuery) {
    return this.library.series(actor, q.after);
  }
  @Post('series')
  @RequirePermission(Permission.ArticleImport, Permission.ArticleSeriesCreate)
  createSeries(@CurrentUser() actor: RequestUser, @Body() dto: SeriesDto) {
    return this.library.saveSeries(actor, dto);
  }
  @Patch('series')
  @RequirePermission(Permission.ArticleImport, Permission.ArticleSeriesCreate)
  rename(@CurrentUser() actor: RequestUser, @Body() dto: SeriesDto) {
    return this.library.saveSeries(actor, dto, true);
  }
  @Get('issues/:id')
  async issue(@CurrentUser() actor: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return (await this.library.editions(actor, id, true))[0];
  }
  @Get('issues/:id/editions')
  editions(@CurrentUser() actor: RequestUser, @Param('id', ParseIntPipe) id: number, @Query() q: BeforeDto) {
    return this.library.editions(actor, id, false, q.before);
  }
  @Post('issues/:id/restore')
  @HttpCode(204)
  restore(@CurrentUser() actor: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RestoreDto) {
    return this.library.restore(actor, id, dto);
  }
  @Post('editions/:bookId/state')
  @HttpCode(204)
  state(@CurrentUser() actor: RequestUser, @Param('bookId', ParseIntPipe) id: number, @Body() dto: StateDto) {
    return this.library.state(actor, id, dto);
  }
  @Delete('issues/:id')
  @HttpCode(204)
  @RequirePermission(Permission.ArticleImport, Permission.LibraryDeleteBooks)
  remove(@CurrentUser() actor: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: DeleteDto) {
    return this.library.remove(actor, id, dto.editions);
  }
  @Post('drafts')
  @Submission()
  stage(@CurrentUser() actor: RequestUser, @Body() dto: PreviewDto) {
    return this.library.stage(actor, dto);
  }
  @Post('drafts/:id/open')
  @HttpCode(200)
  draft(@CurrentUser() actor: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.library.draft(actor, id);
  }
  @Get('connectors')
  @RequirePermission(Permission.ArticleImport, Permission.ApiKeys)
  @Header('Cache-Control', 'no-store')
  connectors(@CurrentUser() actor: RequestUser) {
    return this.tokens.list(actor.id);
  }
  @Post('connectors')
  @RequirePermission(Permission.ArticleImport, Permission.ApiKeys)
  @Header('Cache-Control', 'no-store')
  async create(@CurrentUser() actor: RequestUser, @Body() dto: TokenDto) {
    await this.access.writable(actor);
    return this.tokens.create(actor, dto);
  }
  @Delete('connectors/:id')
  @RequirePermission(Permission.ArticleImport, Permission.ApiKeys)
  @HttpCode(204)
  revoke(@CurrentUser() actor: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return this.tokens.revoke(actor.id, id);
  }
  @Post('mcp')
  @Submission()
  async handle(
    @CurrentUser() actor: RequestUser,
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ) {
    const result = await this.mcp.handle(actor, headers, body);
    return reply
      .code(result.status)
      .type(result.type)
      .send(result.body || undefined);
  }
  @Get('mcp')
  @Submission()
  unsupported() {
    throw new MethodNotAllowedException();
  }
}
