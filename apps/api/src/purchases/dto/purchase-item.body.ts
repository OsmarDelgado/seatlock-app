import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { FieldMaxLength } from '../purchases.constants.js';

/** One line of a purchase request, shared by the web and POS bodies. */
export class PurchaseItemBody {
    @ApiProperty({ maxLength: FieldMaxLength.tierCode, example: 'GENERAL' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(FieldMaxLength.tierCode)
    tierCode!: string;

    @ApiProperty({ minimum: 1 })
    @IsInt()
    @Min(1)
    quantity!: number;
}
