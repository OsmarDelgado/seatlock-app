import { Module } from '@nestjs/common';
import { CodeGenerator } from '../common/crypto/code-generator.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { InventoryRepository } from './inventory.repository.js';
import { PricingService } from './pricing.service.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesRepository } from './purchases.repository.js';
import { PurchasesService } from './purchases.service.js';

@Module({
    imports: [PaymentsModule],
    controllers: [PurchasesController],
    providers: [PurchasesService, PurchasesRepository, InventoryRepository, PricingService, CodeGenerator],
})
export class PurchasesModule {}
