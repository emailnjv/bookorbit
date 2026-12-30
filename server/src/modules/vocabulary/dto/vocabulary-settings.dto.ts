import {
  IsOptional,
  IsUUID,
  IsUrl,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { VocabularySettings } from '@bookorbit/types';
const dictionaryId = /^(free|wiktionary|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/;
export class VocabularySettingsDto implements VocabularySettings {
  @Matches(/^([a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*)?$/) @MaxLength(40) defaultLanguage: string;
  @IsBoolean() titles: boolean;
  @IsBoolean() dates: boolean;
  @IsBoolean() context: boolean;
  @IsBoolean() counters: boolean;
  @IsIn(['all-context', 'all', 'first', 'context', 'review', 'off']) strategy: VocabularySettings['strategy'];
  @IsIn(['all', 'first', 'review', 'blank']) fallback: VocabularySettings['fallback'];
  @IsIn(['local', 'first', 'merge']) combination: VocabularySettings['combination'];
  @IsArray() @ArrayMaxSize(128) @ArrayUnique() @Matches(dictionaryId, { each: true }) order: string[];
  @IsArray() @ArrayMaxSize(128) @ArrayUnique() @Matches(dictionaryId, { each: true }) disabled: string[];
  @IsBoolean() autoExisting: boolean;
  @IsIn(['auto', 'missing', 'review']) refresh: VocabularySettings['refresh'];
  @IsIn(['review', 'separate', 'link']) duplicates: VocabularySettings['duplicates'];
  @IsBoolean() aiPassages: boolean;
  @IsBoolean() resume: boolean;
  @IsInt() @Min(0) @Max(1000000) maxRequests: number;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(100000) maxDollars: number;
}
export class VocabularyActionDto {
  @IsIn(['cancel', 'retry', 'resume']) action: 'cancel' | 'retry' | 'resume';
}
export class VocabularyDictionaryDto {
  @Matches(/^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*$/) @MaxLength(40) language: string;
}
export class VocabularyLookupDto extends VocabularyDictionaryDto {
  @Matches(/\S/u) @MaxLength(500) term: string;
}

export class RemoteDictionaryDto extends VocabularyDictionaryDto {
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true }) @MaxLength(2048) url?: string;
  @IsOptional() @IsUUID() updateId?: string;
}
