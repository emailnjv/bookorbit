import { Body, Controller, Get, Post, Param, Patch, ParseIntPipe, Query, HttpCode } from '@nestjs/common';
import { Permission } from '@bookorbit/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ConnectDto, ListArticlesDto, UpdateArticleDto } from './dto';
import { InteractiveOnly } from '../../common/decorators/api-key-policy.decorator';
import { WallabagService } from './wallabag.service';

@Controller('wallabag')
export class WallabagController {
  constructor(private readonly service: WallabagService) {}
  @Get('access')
  access(@CurrentUser() user: RequestUser) {
    return this.service.access(user);
  }
  @RequirePermission(Permission.WallabagSync)
  @InteractiveOnly()
  @Post('connect')
  @HttpCode(202)
  connect(@CurrentUser() user: RequestUser, @Body() dto: ConnectDto) {
    return this.service.connect(user.id, dto);
  }
  @RequirePermission(Permission.WallabagSync)
  @InteractiveOnly()
  @Post('sync')
  @HttpCode(202)
  sync(@CurrentUser() user: RequestUser) {
    return this.service.start(user.id);
  }
  @RequirePermission(Permission.WallabagSync)
  @Get('articles')
  list(@CurrentUser() user: RequestUser, @Query() dto: ListArticlesDto) {
    return this.service.list(user, dto);
  }
  @RequirePermission(Permission.WallabagSync)
  @Patch('articles/:id')
  @HttpCode(204)
  async edit(@CurrentUser() user: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateArticleDto) {
    await this.service.assertAccess(user, id);
    return this.service.edit(user.id, id, dto);
  }
}
