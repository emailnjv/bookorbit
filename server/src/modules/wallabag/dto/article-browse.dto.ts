import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  articleActions,
  articleSorts,
  articleStates,
  type ArticleFilters,
  type ArticleBrowseRequest,
  type ArticleBulkChange,
} from '@bookorbit/types';

export class ArticleFiltersDto implements ArticleFilters {
  @IsOptional() @IsIn(articleStates) state?: ArticleFilters['state'];
  @IsOptional() @IsBoolean() favoritesOnly?: boolean;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() @MaxLength(500) author?: string;
  @IsOptional() @IsString() @MaxLength(500) publisher?: string;
  @IsOptional() @IsString() @MaxLength(500) site?: string;
  @IsOptional() @IsString() @MaxLength(100) tag?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) collectionId?: number;
  @IsOptional() @IsString() @MaxLength(60) language?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) addedFrom?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) addedTo?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) publishedFrom?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) publishedTo?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) minProgress?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) maxProgress?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000000) minMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000000) maxMinutes?: number;
  @IsOptional() @IsBoolean() highlights?: boolean;
  @IsOptional() @IsIn(['queued', 'running', 'ready', 'review', 'failed', 'cancelled']) job?: ArticleFilters['job'];
}
export class ArticleBrowseDto extends ArticleFiltersDto implements ArticleBrowseRequest {
  @IsOptional() @IsIn(articleSorts) sort?: ArticleBrowseRequest['sort'];
  @IsOptional() @IsIn(['asc', 'desc']) direction?: 'asc' | 'desc';
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) offset?: number;
  @IsOptional() @IsUUID() selectionId?: string;
}
export class ArticleSelectDto {
  @IsDefined() @IsObject() @Type(() => ArticleFiltersDto) @ValidateNested() filters!: ArticleFiltersDto;
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(2147483647, { each: true })
  ids?: number[];
}
export class ArticleChangeDto implements ArticleBulkChange {
  @IsIn(articleActions) action!: ArticleBulkChange['action'];
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Matches(/^[^,]*[^,\s][^,]*$/, { each: true })
  @MaxLength(100, { each: true })
  tags?: string[];
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(25)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(2147483647, { each: true })
  collectionIds?: number[];
}
export class ArticleCollectionSearchDto {
  @IsOptional() @IsString() @MaxLength(150) q?: string;
}
