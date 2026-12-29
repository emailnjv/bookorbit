import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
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
import type { VocabularySnapshot } from '@bookorbit/types';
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
