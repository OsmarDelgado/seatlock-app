import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsObject,
    IsString,
    IsUUID,
    MaxLength,
    Min,
    ValidateNested,
} from 'class-validator';
import { FieldMaxLength } from '../purchases.constants.js';

function trim({ value }: { value: unknown }): unknown {
    return typeof value === 'string' ? value.trim() : value;
}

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

export class PaymentBody {
    @ApiProperty({ maxLength: FieldMaxLength.paymentToken, example: 'tok_success' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(FieldMaxLength.paymentToken)
    token!: string;
}

/** Body of POST /purchases. Prices, totals, channel and cashier are never accepted from the client. */
export class CreatePurchaseBody {
    @ApiProperty({ format: 'uuid' })
    @IsUUID('4')
    tripId!: string;

    @ApiProperty({ type: [PurchaseItemBody] })
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => PurchaseItemBody)
    items!: PurchaseItemBody[];

    @ApiProperty({ type: BuyerBody })
    @IsObject()
    @ValidateNested()
    @Type(() => BuyerBody)
    buyer!: BuyerBody;

    @ApiProperty({ type: PaymentBody })
    @IsObject()
    @ValidateNested()
    @Type(() => PaymentBody)
    payment!: PaymentBody;
}
