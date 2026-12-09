import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
    ApiAcceptedResponse,
    ApiBadRequestResponse,
    ApiCreatedResponse,
    ApiForbiddenResponse,
    ApiHeader,
    ApiNotFoundResponse,
    ApiOkResponse,
    ApiPaymentRequiredResponse,
    ApiTags,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type AuthenticatedCashier } from '../auth/authenticated-cashier.js';
import { CurrentCashier } from '../auth/current-cashier.decorator.js';
import { POS_KEY_HEADER, PosApiKeyGuard } from '../auth/pos-api-key.guard.js';
import { RequestId } from '../common/request-id.decorator.js';
import { CreatePosPurchaseBody } from './dto/create-pos-purchase.body.js';
import { PosFolioParams } from './dto/pos-folio.params.js';
import { SalesChannel } from './entities/purchase.entity.js';
import { IdempotencyKey } from './idempotency-key.decorator.js';
import { toHttpResponse } from './purchase-outcome.js';
import type { PurchaseRepresentation } from './purchase-representation.js';
import { CREATE_PURCHASE_THROTTLE, IDEMPOTENCY_KEY_HEADER } from './purchases.constants.js';
import { PurchasesService } from './purchases.service.js';

@ApiTags('pos')
@Controller('pos/purchases')
@UseGuards(PosApiKeyGuard)
@ApiHeader({ name: POS_KEY_HEADER, required: true, description: 'The cashier API key.' })
@ApiUnauthorizedResponse({ description: 'POS_KEY_REQUIRED or POS_KEY_INVALID' })
@ApiForbiddenResponse({ description: 'CASHIER_INACTIVE' })
export class PosPurchasesController {
    constructor(private readonly purchasesService: PurchasesService) {}

    @Post()
    @Throttle({ default: CREATE_PURCHASE_THROTTLE })
    @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: true, description: 'A UUID that makes retries safe.' })
    @ApiCreatedResponse({ description: 'Payment succeeded: the purchase is confirmed. Location points to it.' })
    @ApiAcceptedResponse({ description: 'The payment outcome is unknown; poll Location until it settles.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR or IDEMPOTENCY_KEY_REQUIRED' })
    @ApiPaymentRequiredResponse({ description: 'PAYMENT_DECLINED' })
    @ApiNotFoundResponse({ description: 'TRIP_NOT_FOUND or TIER_NOT_FOUND' })
    async create(
        @CurrentCashier() cashier: AuthenticatedCashier,
        @IdempotencyKey() idempotencyKey: string,
        @Body() body: CreatePosPurchaseBody,
        @RequestId() requestId: string,
    ): Promise<Response> {
        const outcome = await this.purchasesService.createPurchase({
            seller: { channel: SalesChannel.Pos, cashier: { id: cashier.id } },
            idempotencyKey,
            requestId,
            tripId: body.tripId,
            items: body.items.map(({ tierCode, quantity }) => ({ tierCode, quantity })),
            buyer: body.buyer === undefined ? null : { name: body.buyer.name, email: body.buyer.email },
            paymentToken: body.payment.token,
        });
        return toHttpResponse(outcome);
    }

    @Get(':folio')
    @ApiOkResponse({ description: 'A sale of the authenticated cashier, with the buyer unmasked.' })
    @ApiBadRequestResponse({ description: 'VALIDATION_ERROR' })
    @ApiNotFoundResponse({ description: 'PURCHASE_NOT_FOUND: unknown folio, or not a sale of this cashier.' })
    findOne(
        @CurrentCashier() cashier: AuthenticatedCashier,
        @Param() params: PosFolioParams,
        @RequestId() requestId: string,
    ): Promise<PurchaseRepresentation> {
        return this.purchasesService.findPosPurchase({ requestId, folio: params.folio, cashierId: cashier.id });
    }
}
