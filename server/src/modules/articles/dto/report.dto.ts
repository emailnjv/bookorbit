import { IsString, IsInt, IsIn, Min, Max, IsBoolean, Matches, IsDateString, MaxLength, IsUrl, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import type { ReportFormat, ReportSubmission, ReportBrowse, ReportSeries } from '@bookorbit/types';
const optional = () => ValidateIf((_, v) => v !== undefined);
export const seriesPattern = /^[a-z0-9][a-z0-9_-]{0,79}$/;
export const deliveryPattern = /^[\w.:-]{1,128}$/;
export class ReportDto implements ReportSubmission {
  @IsString() @Matches(/\S/) @MaxLength(300) title: string;
  @IsString() @Matches(/\S/) @MaxLength(100) source: string;
  @IsIn(['markdown', 'html']) format: ReportFormat;
  @IsString() @Matches(/\S/) body: string;
  @Matches(deliveryPattern) deliveryId: string;
  @optional() @Matches(seriesPattern) seriesKey?: string;
  @optional() @IsString() @Matches(/\S/) @MaxLength(160) seriesName?: string;
  @optional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) issueDate?: string;
  @optional() @IsInt() @Min(1) @Max(2147483647) issueId?: number;
  @optional() @IsUrl({ protocols: ['http', 'https'], require_protocol: true, disallow_auth: true }) @MaxLength(2048) sourceUrl?: string;
}
export class SeriesDto implements ReportSeries {
  @Matches(seriesPattern) key: string;
  @IsString() @Matches(/\S/) @MaxLength(160) name: string;
}
export class TokenDto {
  @IsString() @Matches(/\S/) @MaxLength(100) name: string;
  @optional() @Matches(seriesPattern) seriesKey?: string;
  @IsBoolean() createSeries: boolean;
  @IsInt() @Min(1) @Max(365) days: number;
}
export class BeforeDto {
  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) before?: number;
}
export class SeriesQuery {
  @optional() @Matches(seriesPattern) after?: string;
}
export class BrowseDto extends BeforeDto implements ReportBrowse {
  @optional() @IsString() @MaxLength(200) search?: string;
  @optional() @IsIn(['all', 'unread', 'archived', 'favorite']) filter?: ReportBrowse['filter'];
  @optional() @IsIn(['all', 'native', 'wallabag']) origin?: ReportBrowse['origin'];
  @optional() @Matches(seriesPattern) seriesKey?: string;
}
export class PreviewDto {
  @optional() @IsIn(['markdown', 'html']) format?: ReportFormat;
  @optional() @IsString() @Matches(/\S/) body?: string;
  @optional() @IsUrl({ protocols: ['http', 'https'], require_protocol: true, disallow_auth: true }) @MaxLength(2048) sourceUrl?: string;
}
export class RestoreDto {
  @IsInt() @Min(1) edition: number;
  @IsInt() @Min(1) expectedCurrent: number;
}
export class DeleteDto {
  @IsInt() @Min(1) editions: number;
}
export class StateDto {
  @IsIn(['favorite', 'archived']) field: 'favorite' | 'archived';
  @IsBoolean() value: boolean;
}
