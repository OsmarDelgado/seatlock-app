import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
    ApiAcceptedResponse,
    ApiBadRequestResponse,
    ApiCreatedResponse,
    ApiHeader,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiPaymentRequiredResponse,
    ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequestId } from '../common/request-id.decorator.js';
import { CreatePurchaseBody } from './dto/create-purchase.body.js';
import { SalesChannel } from './entities/purchase.entity.js';
import { IdempotencyKey } from './idempotency-key.decorator.js';
import { toHttpResponse } from './purchase-outcome.js';
import type { PurchaseRepresentation } from './purchase-representation.js';
import { LookupPurchaseBody } from './dto/lookup-purchase.body.js';
import { CREATE_PURCHASE_THROTTLE, IDEMPOTENCY_KEY_HEADER, LOOKUP_PURCHASE_THROTTLE } from './purchases.constants.js';
import { PurchasesService } from './purchases.service.js';

@ApiTags('purchases')
@Controller('purchases')
export class PurchasesController {
    constructor(private readonly purchasesService: PurchasesService) {}

    @Post()
    @Throttle({ default: CREATE_PURCHASE_THROTTLE })
    @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: true, description: 'A UUID that makes retries safe.' })
    @ApiCreatedResponse({ description: 'Payment succeeded: the purchase is confirmed and its tickets issued.' })
    @ApiAcceptedResponse({ description: 'The payment outcome is unknown; the seats are held until they expire.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR or IDEMPOTENCY_KEY_REQUIRED' })
    @ApiPaymentRequiredResponse({ description: 'PAYMENT_DECLINED' })
    @ApiNotFoundResponse({ description: 'TRIP_NOT_FOUND or TIER_NOT_FOUND' })
    async create(
        @IdempotencyKey() idempotencyKey: string,
        @Body() body: CreatePurchaseBody,
        @RequestId() requestId: string,
    ): Promise<Response> {
        const outcome = await this.purchasesService.createPurchase({
            seller: { channel: SalesChannel.Web },
            idempotencyKey,
            requestId,
            tripId: body.tripId,
            items: body.items.map(({ tierCode, quantity }) => ({ tierCode, quantity })),
            buyer: { name: body.buyer.name, email: body.buyer.email },
            paymentToken: body.payment.token,
        });
        return toHttpResponse(outcome);
    }

    @Post('lookup')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: LOOKUP_PURCHASE_THROTTLE })
    @ApiOkResponse({ description: 'The purchase in its current state, with the buyer masked.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
    @ApiNotFoundResponse({ description: 'PURCHASE_NOT_FOUND: unknown folio or a different email.' })
    lookup(@Body() body: LookupPurchaseBody, @RequestId() requestId: string): Promise<PurchaseRepresentation> {
        return this.purchasesService.lookup({ requestId, folio: body.folio, email: body.email });
    }
}
