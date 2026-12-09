import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CodeGenerator } from '../common/crypto/code-generator.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { InventoryRepository } from './inventory.repository.js';
import { PosPurchasesController } from './pos-purchases.controller.js';
import { PricingService } from './pricing.service.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesRepository } from './purchases.repository.js';
import { ReservationExpiryService } from './reservation-expiry.service.js';
import { PurchasesService } from './purchases.service.js';

@Module({
    imports: [AuthModule, PaymentsModule],
    controllers: [PurchasesController, PosPurchasesController],
    providers: [
        PurchasesService,
        ReservationExpiryService,
        PurchasesRepository,
        InventoryRepository,
        PricingService,
        CodeGenerator,
    ],
    exports: [ReservationExpiryService],
})
export class PurchasesModule {}
