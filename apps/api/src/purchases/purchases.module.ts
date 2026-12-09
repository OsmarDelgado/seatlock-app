import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module.js';
import { CodeGenerator } from '../common/crypto/code-generator.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ChargeFinalizationService } from './charge-finalization.service.js';
import { InventoryRepository } from './inventory.repository.js';
import { PosPurchasesController } from './pos-purchases.controller.js';
import { PurchaseConfirmationService } from './purchase-confirmation.service.js';
import { PricingService } from './pricing.service.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesRepository } from './purchases.repository.js';
import { expiryJobOptionsProvider, ReservationExpiryJob } from './reservation-expiry.job.js';
import { ReservationExpiryService } from './reservation-expiry.service.js';
import { PurchasesService } from './purchases.service.js';

@Module({
    imports: [AuthModule, PaymentsModule, ScheduleModule.forRoot()],
    controllers: [PurchasesController, PosPurchasesController],
    providers: [
        PurchasesService,
        PurchaseConfirmationService,
        ChargeFinalizationService,
        ReservationExpiryService,
        expiryJobOptionsProvider,
        ReservationExpiryJob,
        PurchasesRepository,
        InventoryRepository,
        PricingService,
        CodeGenerator,
    ],
    exports: [ReservationExpiryService, ChargeFinalizationService],
})
export class PurchasesModule {}
