import { Matches, IsString, IsUrl, IsNotEmpty, MaxLength, IsOptional, IsBoolean, IsArray, ArrayMaxSize, IsInt, Min, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import type { WallabagLogin, ArticleState } from '@bookorbit/types';
export class ConnectDto implements WallabagLogin {
  @IsUrl({ protocols: ['https'], require_tld: false, require_protocol: true, disallow_auth: true }) @MaxLength(2048) url!: string;
  @IsString() @IsNotEmpty() @MaxLength(512) clientId!: string;
  @IsString() @IsNotEmpty() @MaxLength(512) clientSecret!: string;
  @IsString() @IsNotEmpty() @MaxLength(512) username!: string;
  @IsString() @IsNotEmpty() @MaxLength(1024) password!: string;
}
export class UpdateArticleDto implements Partial<ArticleState> {
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsBoolean() favorite?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @Matches(/^[^,]+$/, { each: true })
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];
}
export class ListArticlesDto {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() @MaxLength(100) tag?: string;
  @IsOptional() @IsIn(['all', 'archived', 'unread', 'favorites']) filter?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
}
