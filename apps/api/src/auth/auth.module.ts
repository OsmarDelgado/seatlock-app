import { Module } from '@nestjs/common';
import { CashiersRepository } from './cashiers.repository.js';
import { PosApiKeyGuard } from './pos-api-key.guard.js';

@Module({
    providers: [CashiersRepository, PosApiKeyGuard],
    exports: [CashiersRepository, PosApiKeyGuard],
})
export class AuthModule {}
