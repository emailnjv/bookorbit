import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, Matches, Max, Min, ValidateIf } from 'class-validator';
import { KOREADER_ARTICLE_FILTERS, type KoreaderArticleEdit, type KoreaderArticleField, type KoreaderArticleFilter } from '@bookorbit/types';

export class KoreaderArticlesQueryDto {
  @IsOptional() @IsIn(KOREADER_ARTICLE_FILTERS) filter: KoreaderArticleFilter = 'unread';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) limit = 30;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) before?: number;
}

export class KoreaderArticleEditDto implements KoreaderArticleEdit {
  @IsIn(['favorite', 'archived']) field!: KoreaderArticleField;
  @IsBoolean() value!: boolean;
  @IsInt() @Min(0) @Max(2147483647) baseVersion!: number;
  @ValidateIf((_, value) => value !== null) @IsDateString({ strict: true }) @Matches(/T.*Z$/) editedAt!: string | null;
}
