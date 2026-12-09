import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength } from 'class-validator';
import { FOLIO_SHAPE } from '../folio-shape.js';
import { FieldMaxLength } from '../purchases.constants.js';

function trim({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value;
}

/** Route parameters of GET /pos/purchases/:folio; the folio is validated like the one of the web lookup. */
export class PosFolioParams {
    @ApiProperty({ example: 'SLK-7K3M-Q9XD-2HPA' })
    @Transform(trim)
    @IsString()
    @MaxLength(FieldMaxLength.folio)
    @Matches(FOLIO_SHAPE, { message: 'folio must look like SLK-XXXX-XXXX-XXXX' })
    folio!: string;
}
