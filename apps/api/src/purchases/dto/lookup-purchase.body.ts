import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { CROCKFORD_BASE32_ALPHABET } from '../../common/crypto/code-generator.js';
import { FieldMaxLength } from '../purchases.constants.js';

const FOLIO_GROUP = `[${CROCKFORD_BASE32_ALPHABET}]{4}`;
/** `SLK-XXXX-XXXX-XXXX`; case-insensitive because the service upper-cases the folio before matching. */
const FOLIO_SHAPE = new RegExp(`^SLK-${FOLIO_GROUP}-${FOLIO_GROUP}-${FOLIO_GROUP}$`, 'i');

function trim({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value;
}

/** Body of POST /purchases/lookup: the folio plus the buyer email that proves who is asking. */
export class LookupPurchaseBody {
    @ApiProperty({ example: 'SLK-7K3M-Q9XD-2HPA' })
    @Transform(trim)
    @IsString()
    @MaxLength(FieldMaxLength.folio)
    @Matches(FOLIO_SHAPE, { message: 'folio must look like SLK-XXXX-XXXX-XXXX' })
    folio!: string;

    @ApiProperty({ maxLength: FieldMaxLength.buyerEmail })
    @Transform(trim)
    @IsEmail()
    @MaxLength(FieldMaxLength.buyerEmail)
    email!: string;
}
