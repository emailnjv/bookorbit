import { Body, Controller, Get, Post, Param, Patch, ParseIntPipe, Query, HttpCode } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConnectDto, ListArticlesDto, UpdateArticleDto } from './dto';
import { WallabagService } from './wallabag.service';

@Controller('wallabag')
@RequirePermission(Permission.WallabagSync)
export class WallabagController {
  constructor(private readonly service: WallabagService) {}
  @Post('connect')
  @HttpCode(202)
  connect(@CurrentUser() user: RequestUser, @Body() dto: ConnectDto) {
    return this.service.connect(user.id, dto);
  }
  @Post('sync')
  @HttpCode(202)
  sync(@CurrentUser() user: RequestUser) {
    return this.service.start(user.id);
  }
  @Get('articles')
  list(@CurrentUser() user: RequestUser, @Query() dto: ListArticlesDto) {
    return this.service.list(user.id, dto);
  }
  @Patch('articles/:id')
  @HttpCode(204)
  edit(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateArticleDto) {
    return this.service.edit(user.id, id, dto);
  }
}
