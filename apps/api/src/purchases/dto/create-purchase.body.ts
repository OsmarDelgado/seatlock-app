import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsObject, IsUUID, ValidateNested } from 'class-validator';
import { BuyerBody } from './buyer.body.js';
import { PaymentBody } from './payment.body.js';
import { PurchaseItemBody } from './purchase-item.body.js';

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
