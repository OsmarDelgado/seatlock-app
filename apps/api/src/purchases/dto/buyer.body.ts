import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { FieldMaxLength } from '../purchases.constants.js';

function trim({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value;
}

/** The buyer of a purchase request, shared by the web and POS bodies. */
export class BuyerBody {
    @ApiProperty({ maxLength: FieldMaxLength.buyerName })
    @Transform(trim)
    @IsString()
    @IsNotEmpty()
    @MaxLength(FieldMaxLength.buyerName)
    name!: string;

    @ApiProperty({ maxLength: FieldMaxLength.buyerEmail })
    @Transform(trim)
    @IsEmail()
    @MaxLength(FieldMaxLength.buyerEmail)
    email!: string;
}
