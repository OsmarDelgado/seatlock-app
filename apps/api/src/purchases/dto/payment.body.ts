import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { FieldMaxLength } from '../purchases.constants.js';

/** The payment instrument of a purchase request, shared by the web and POS bodies. */
export class PaymentBody {
    @ApiProperty({ maxLength: FieldMaxLength.paymentToken, example: 'tok_success' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(FieldMaxLength.paymentToken)
    token!: string;
}
