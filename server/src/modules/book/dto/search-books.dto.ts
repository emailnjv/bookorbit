import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class SearchBooksDto {
  @IsOptional()
  @IsIn(['book', 'article', 'all'])
  contentType?: 'book' | 'article' | 'all';

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  q: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 10;
}
