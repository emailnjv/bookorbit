import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  IsDefined,
  IsObject,
} from 'class-validator';
import {
  VOCABULARY_FORMATS,
  VOCABULARY_ISSUES,
  type VocabularyMeaning,
  type VocabularyFilter,
  type VocabularyFormat,
  type VocabularyIssue,
  type VocabularyWrite,
  type VocabularyEdit,
  type VocabularyExport,
  type VocabularyBulk,
} from '@bookorbit/types';
import { PartialType } from '@nestjs/swagger';
const optional = () => ValidateIf((_o, v) => v !== undefined);
const flag = () => Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value));
export class VocabularyFilterDto implements VocabularyFilter {
  @optional() @IsString() @MaxLength(180) q?: string;
  @optional() @IsString() @MaxLength(40) language?: string;
  @optional() @IsString() @MaxLength(64) tag?: string;
  @optional() @Type(() => Number) @IsInt() @Min(1) bookId?: number;
  @optional() @Matches(/^[A-Za-z0-9_-]{1,100}$/) deviceId?: string;
  @optional() @flag() @IsBoolean() favorite?: boolean;
  @optional() @flag() @IsBoolean() archived?: boolean;
  @optional() @IsIn(VOCABULARY_ISSUES) issue?: VocabularyIssue;
  @optional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value))
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsIn(VOCABULARY_ISSUES, { each: true })
  also?: VocabularyIssue[];
  @optional() @IsISO8601({ strict: true }) from?: string;
  @optional() @IsISO8601({ strict: true }) until?: string;
  @optional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids?: string[];
}
export class VocabularyQueryDto extends VocabularyFilterDto {
  @optional() @IsIn(['day', 'week', 'month']) grain?: 'day' | 'week' | 'month';
  @optional() @IsUUID('4') cursor?: string;
  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @optional() @IsString() @MaxLength(80) timezone?: string;
  @optional() @Type(() => Number) @IsInt() @Min(0) @Max(10000) groupPage?: number;
}
export class EncounterDto {
  @IsUUID('4') encounterId: string;
  @IsISO8601({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @IsIn(['book', 'article', 'conversation', 'video', 'other']) kind: 'book' | 'article' | 'conversation' | 'video' | 'other';
  @optional() @IsString() @MaxLength(500) title?: string;
  @optional() @Matches(/^https?:\/\/[^\s]+$/i) @MaxLength(2048) url?: string;
  @optional() @IsString() @MaxLength(60) page?: string;
  @optional() @IsInt() @Min(0) @Max(10000000) offsetSeconds?: number;
  @optional() @IsString() @MaxLength(5000) excerpt?: string;
}
class MeaningDto implements VocabularyMeaning {
  @optional() @IsUUID('4') id?: string;
  @Matches(/\S/u) @MaxLength(5000) text: string;
  @IsString() @MaxLength(3000) provider: string;
  @IsBoolean() primary: boolean;
  @optional() @IsString() @MaxLength(120) partOfSpeech?: string;
}
export class VocabularyWriteDto implements VocabularyWrite {
  @optional() @IsIn(['general', 'technical', 'domain']) classification?: 'general' | 'technical' | 'domain';
  @optional() @IsString() @MaxLength(180) label?: string;
  @optional() @IsArray() @ArrayMaxSize(32) @ArrayUnique() @Matches(/\S/, { each: true }) @MaxLength(80, { each: true }) domains?: string[];
  @optional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique((event: EncounterDto) => event?.encounterId)
  @ValidateNested({ each: true })
  @Type(() => EncounterDto)
  encounters?: EncounterDto[];
  @optional() @IsArray() @ArrayMaxSize(256) @ValidateNested({ each: true }) @Type(() => MeaningDto) meanings?: MeaningDto[];
  @Matches(/\S/u) @MaxLength(500) term: string;
  @Matches(/^([a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*)?$/) @MaxLength(40) language: string;
  @IsString() @MaxLength(5000) definition: string;
  @IsString() @MaxLength(3000) provider: string;
  @IsString() @MaxLength(10000) notes: string;
  @IsArray() @ArrayMaxSize(32) @ArrayUnique() @Matches(/\S/, { each: true }) @MaxLength(64, { each: true }) tags: string[];
  @IsBoolean() favorite: boolean;
  @IsBoolean() archived: boolean;
  @optional() @IsInt() @Min(1) bookId?: number;
}
export class VocabularyEditDto extends PartialType(VocabularyWriteDto, { skipNullProperties: false }) implements VocabularyEdit {
  @IsInt() @Min(1) revision: number;
  @optional() @IsUUID('4') sourceId?: string;
  @optional() @IsBoolean() reject?: boolean;
  @optional() @IsUUID('4') targetId?: string;
  @optional() @IsInt() @Min(1) targetRevision?: number;
  @optional() @IsUUID('4') ignoreDuplicate?: string;
  @optional() @IsIn(['accept', 'dismiss']) decision?: 'accept' | 'dismiss';
}
export class SelectionDto {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => VocabularyFilterDto) filter: VocabularyFilterDto;
}
export class BulkDto implements VocabularyBulk {
  @IsUUID('4') selectionId: string;
  @IsUUID('4') requestId: string;
  @IsIn(['tag', 'archive', 'restore', 'language', 'match', 'fill']) action: VocabularyBulk['action'];
  @optional() @IsString() @MaxLength(64) value?: string;
}
export class ExportDto implements VocabularyExport {
  @IsUUID('4') selectionId: string;
  @IsIn(VOCABULARY_FORMATS) format: VocabularyFormat;
  @IsBoolean() notes: boolean;
  @IsBoolean() context: boolean;
}
export class VocabularyDeviceDto {
  @Matches(/^[A-Za-z0-9_-]{1,100}$/) deviceId: string;
}
export class VocabularyBookQueryDto {
  @Matches(/\S/u) @MaxLength(180) q: string;
}

const csv = () => Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value));
export class VocabularyStatusDto {
  @csv() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique() @IsUUID('4', { each: true }) ids: string[];
}

export class VocabularySyncDto extends PartialType(VocabularyStatusDto) {
  @optional() @IsUUID('4') cursor?: string;
  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @optional() @IsIn(['active', 'archived', 'all']) state?: 'active' | 'archived' | 'all';
  @optional() @flag() @IsBoolean() notes?: boolean;
  @optional() @flag() @IsBoolean() context?: boolean;
  @optional() @flag() @IsBoolean() summary?: boolean;
  @optional() @flag() @IsBoolean() favorite?: boolean;
  @optional() @flag() @IsBoolean() defined?: boolean;
  @optional() @flag() @IsBoolean() passage?: boolean;
  @optional() @flag() @IsBoolean() matched?: boolean;
  @optional() @csv() @IsArray() @ArrayMaxSize(32) @MaxLength(64, { each: true }) tags?: string[];
  @optional() @csv() @IsArray() @ArrayMaxSize(32) @MaxLength(64, { each: true }) excludeTags?: string[];
  @optional() @csv() @IsArray() @ArrayMaxSize(50) @Matches(/^[A-Za-z0-9_-]{1,100}$/, { each: true }) devices?: string[];
  @optional() @csv() @IsArray() @ArrayMaxSize(100) @Matches(/^[1-9][0-9]{0,9}$/, { each: true }) books?: string[];
  @optional() @IsIn(['koreader', 'web']) origin?: 'koreader' | 'web';
}

export class VocabularyDayDto {
  @optional() @Type(() => Number) @IsIn([1, 2]) schemaVersion?: number;
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  day!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(64)
  fallbackLanguage?: string;

  @optional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
}

export const vaultFields = [
  'term',
  'language',
  'classification',
  'domains',
  'label',
  'definition',
  'meanings',
  'provider',
  'notes',
  'favorite',
  'archived',
  'tags',
  'encounters',
  'context',
] as const;
export class VaultQuery {
  @IsUUID('4') vaultId: string;
}
export class SnapshotQuery extends VaultQuery {
  @optional() @IsUUID('4') cursor?: string;
  @optional() @IsUUID('4') entryId?: string;
  @optional() @Matches(/\S/) @MaxLength(500) term?: string;
}
export class VaultRevision extends VaultQuery {
  @IsInt() @Min(1) policyRevision: number;
  @IsString() @Matches(/^\d+$/) accountId: string;
}
export class VaultPolicy extends VaultRevision {
  @IsArray() @ArrayUnique() @IsIn(vaultFields, { each: true }) disabled: string[];
}
export class VaultPatch extends PartialType(VocabularyWriteDto, { skipNullProperties: false }) {}
export class VaultOperation extends VaultRevision {
  @IsUUID('4') operationId: string;
  @optional() @IsUUID('4') captureId?: string;
  @optional() @IsUUID('4') entryId?: string;
  @optional() @IsInt() @Min(1) revision?: number;
  @optional() @IsISO8601({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) discoveryDay?: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => VaultPatch) fields: VaultPatch;
}
