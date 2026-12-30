import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsIn,
  IsArray,
  IsBoolean,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  Equals,
  IsObject,
} from 'class-validator';
import { VOCABULARY_WIDGET_LISTS, type VocabularyWidgetList, type VocabularyWidgetsRequest, type VocabularySnapshot } from '@bookorbit/types';
import { PluginDeviceDto } from './koreader-plugin.dto';
const optional = () => ValidateIf((_o, v) => v !== undefined);
class RowDto implements VocabularySnapshot {
  @Matches(/\S/u) @MaxLength(500) word: string;
  @optional() @IsString() @MaxLength(2000) sourceTitle?: string;
  @optional() @IsString() @MaxLength(4000) selectedText?: string;
  @optional() @IsString() @MaxLength(4000) before?: string;
  @optional() @IsString() @MaxLength(4000) after?: string;
  @optional() @IsInt() @Min(0) @Max(253402300799) reportedAt?: number;
  @optional() @IsInt() @Min(0) @Max(2147483647) counter?: number;
}
export class VocabularyRunDto extends PluginDeviceDto {
  @Equals(1) schemaVersion: 1;
  @Matches(/^[\w-]{8,100}$/) runId: string;
  @optional() @IsInt() @Min(0) @Max(2147483647) policyVersion?: number;
  @optional() @IsBoolean() titles?: boolean;
  @optional() @IsBoolean() dates?: boolean;
  @IsBoolean() consent: boolean;
  @IsBoolean() context: boolean;
  @IsBoolean() counters: boolean;
}
export class VocabularySequenceDto extends PluginDeviceDto {
  @IsInt() @Min(0) sequence: number;
}
export class VocabularyBatchDto extends VocabularySequenceDto {
  @optional() @IsArray() @ArrayMaxSize(100) @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => RowDto) rows?: RowDto[];
  @optional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(500, { each: true }) missing?: string[];
}
export class VocabularyCompleteDto extends VocabularySequenceDto {
  @IsBoolean() clean: boolean;
  @IsBoolean() confirmDrop: boolean;
}

class WidgetListDto implements VocabularyWidgetList {
  @IsIn(VOCABULARY_WIDGET_LISTS) kind: VocabularyWidgetList['kind'];
  @optional() @IsString() @MaxLength(250) value?: string;
  @optional() @Matches(/^[0-9-]{1,20}$/) seed?: string;
  @optional() @IsBoolean() notes?: boolean;
  @optional() @IsInt() @Min(0) @Max(100000) page?: number;
}
export class VocabularyWidgetsDto extends PluginDeviceDto implements VocabularyWidgetsRequest {
  @Equals(1) schemaVersion: 1;
  @optional() @IsBoolean() inbox?: boolean;
  @optional() @IsBoolean() languages?: boolean;
  @optional() @IsInt() @Min(0) @Max(253402300799) monthStart?: number;
  @optional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => WidgetListDto)
  lists?: WidgetListDto[];
}
