import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { type AuthenticatedCashier, getAuthenticatedCashier } from './authenticated-cashier.js';

/** Injects the cashier authenticated by PosApiKeyGuard. Using it on a route without the guard is a programming error. */
export const CurrentCashier = createParamDecorator(
    (_data: unknown, context: ExecutionContext): AuthenticatedCashier => {
        const cashier = getAuthenticatedCashier(context.switchToHttp().getRequest<IncomingMessage>());
        if (cashier === undefined) {
            throw new Error('CurrentCashier used on a route not protected by PosApiKeyGuard');
        }
        return cashier;
    },
);
