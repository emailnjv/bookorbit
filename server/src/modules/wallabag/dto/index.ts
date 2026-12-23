import { BOOK_METADATA_LOCK_FIELDS } from '@bookorbit/types';
import {
  IsDateString,
  ValidateNested,
  Matches,
  IsString,
  IsUrl,
  IsNotEmpty,
  MaxLength,
  IsOptional,
  IsBoolean,
  IsArray,
  ArrayMaxSize,
  IsInt,
  Min,
  IsIn,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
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
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() includePending?: boolean;
  @IsOptional() @IsIn(['queued', 'running', 'ready', 'review', 'failed', 'cancelled']) job?: import('@bookorbit/types').ArticleJob;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() @MaxLength(100) tag?: string;
  @IsOptional() @IsIn(['all', 'archived', 'unread', 'favorites']) filter?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) before?: number;
}

export class QuoteChoiceDto {
  @IsInt() @Min(1) id!: number;
  @IsInt() @Min(0) at!: number;
}
export class AcceptReplacementDto {
  @IsString() @Matches(/^[0-9a-f]{64}$/) token!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => QuoteChoiceDto) choices?: QuoteChoiceDto[];
  @IsOptional() @IsInt() @Min(0) resumeAt?: number;
}
export class ArticleJobDto {
  @IsIn(['pause', 'resume', 'retry']) action!: 'pause' | 'resume' | 'retry';
}
export class ArticleMetadataDto {
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(1000) title?: string;
  @IsOptional() @IsString() @MaxLength(16000) description?: string;
  @IsOptional() @IsString() @MaxLength(100) language?: string;
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) publishedDate?: string;
  @IsOptional() @IsString() @MaxLength(500) publisher?: string;
  @IsOptional() @IsIn(['once', 'site', 'path']) rule?: 'once' | 'site' | 'path';
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(500, { each: true }) aliases?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  @Matches(/\S/, { each: true })
  authors?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(64) @IsIn(BOOK_METADATA_LOCK_FIELDS, { each: true }) lockedFields?: string[];
}
