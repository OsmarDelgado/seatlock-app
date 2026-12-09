import { Body, Controller, Post } from '@nestjs/common';
import {
    ApiAcceptedResponse,
    ApiBadRequestResponse,
    ApiCreatedResponse,
    ApiHeader,
    ApiNotFoundResponse,
    ApiPaymentRequiredResponse,
    ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequestId } from '../common/request-id.decorator.js';
import { CreatePurchaseBody } from './dto/create-purchase.body.js';
import { IdempotencyKey } from './idempotency-key.decorator.js';
import { toHttpResponse } from './purchase-outcome.js';
import { CREATE_PURCHASE_THROTTLE, IDEMPOTENCY_KEY_HEADER } from './purchases.constants.js';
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
        const outcome = await this.purchasesService.createWebPurchase({
            idempotencyKey,
            requestId,
            tripId: body.tripId,
            items: body.items.map(({ tierCode, quantity }) => ({ tierCode, quantity })),
            buyer: { name: body.buyer.name, email: body.buyer.email },
            paymentToken: body.payment.token,
        });
        return toHttpResponse(outcome);
    }
}
