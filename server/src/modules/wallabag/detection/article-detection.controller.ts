import { Body, Controller, Get, Post, Param, ParseIntPipe, Query, HttpCode } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { Permission } from '@bookorbit/types';
import type { RequestUser } from '../../../common/types/request-user';
import { InteractiveOnly } from '../../../common/decorators/api-key-policy.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { ArticleDetectionService } from './article-detection.service';
import { maxAuthors } from './byline';

class Cursor {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) after = 0;
}
class ListQuery extends Cursor {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) bookId?: number;
}
class Review {
  @Matches(/^[a-f0-9]{64}$/) key!: string;
  @IsIn(['approve', 'reject']) action!: 'approve' | 'reject';
  @IsOptional() @IsArray() @ArrayMaxSize(maxAuthors) @MaxLength(200, { each: true }) @IsString({ each: true }) names?: string[];
}
@Controller('wallabag/detection')
@RequirePermission(Permission.WallabagSync)
@InteractiveOnly()
export class ArticleDetectionController {
  constructor(private readonly service: ArticleDetectionService) {}
  @Get() list(@CurrentUser() u: RequestUser, @Query() query: ListQuery) {
    return this.service.list(u, query.after, query.bookId);
  }
  @Post('missing') @HttpCode(202) batch(@CurrentUser() u: RequestUser, @Query() query: Cursor) {
    return this.service.batch(u, query.after);
  }
  @Post(':id/saved') @HttpCode(202) saved(@CurrentUser() u: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.scan(u, id, 'saved');
  }
  @Post(':id/webpage') @HttpCode(202) webpage(@CurrentUser() u: RequestUser, @Param('id', ParseIntPipe) id: number) {
    return this.service.scan(u, id, 'webpage');
  }
  @Post(':id/review') @HttpCode(204) review(@CurrentUser() u: RequestUser, @Param('id', ParseIntPipe) id: number, @Body() dto: Review) {
    return this.service.review(u, id, dto.key, dto.action, dto.names);
  }
}
