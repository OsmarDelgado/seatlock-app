import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsObject, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { BuyerBody } from './buyer.body.js';
import { PaymentBody } from './payment.body.js';
import { PurchaseItemBody } from './purchase-item.body.js';

/**
 * Body of POST /pos/purchases: the web body with an optional buyer (a counter sale may be anonymous).
 * Prices, totals, channel and cashier are never accepted: the cashier comes from the X-POS-Key header.
 */
export class CreatePosPurchaseBody {
    @ApiProperty({ format: 'uuid' })
    @IsUUID('4')
    tripId!: string;

    @ApiProperty({ type: [PurchaseItemBody] })
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => PurchaseItemBody)
    items!: PurchaseItemBody[];

    @ApiPropertyOptional({ type: BuyerBody })
    @IsOptional()
    @IsObject()
    @ValidateNested()
    @Type(() => BuyerBody)
    buyer?: BuyerBody;

    @ApiProperty({ type: PaymentBody })
    @IsObject()
    @ValidateNested()
    @Type(() => PaymentBody)
    payment!: PaymentBody;
}
