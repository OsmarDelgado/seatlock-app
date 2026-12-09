import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateBy } from 'class-validator';
import { isCalendarDate } from '../calendar-date.js';
import { DEFAULT_PAGE_SIZE, MAX_PAGE, MAX_PAGE_SIZE } from '../trips.constants.js';

const TEXT_MAX_LENGTH = 80;

/** Query of GET /trips. Numbers are converted explicitly with @Type (implicit conversion is off). */
export class SearchTripsQuery {
    @ApiPropertyOptional({ maxLength: TEXT_MAX_LENGTH, description: 'Exact match, case-insensitive.' })
    @IsOptional()
    @IsString()
    @MaxLength(TEXT_MAX_LENGTH)
    origin?: string;

    @ApiPropertyOptional({ maxLength: TEXT_MAX_LENGTH, description: 'Exact match, case-insensitive.' })
    @IsOptional()
    @IsString()
    @MaxLength(TEXT_MAX_LENGTH)
    destination?: string;

    @ApiPropertyOptional({ example: '2031-03-10', description: 'Local day in the business time zone.' })
    @IsOptional()
    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must use the YYYY-MM-DD format' })
    @ValidateBy({
        name: 'isCalendarDate',
        validator: {
            validate: isCalendarDate,
            defaultMessage: () => 'date must be a real calendar date',
        },
    })
    date?: string;

    @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE, default: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(MAX_PAGE)
    page = 1;

    @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE_SIZE, default: DEFAULT_PAGE_SIZE })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(MAX_PAGE_SIZE)
    limit = DEFAULT_PAGE_SIZE;
}
