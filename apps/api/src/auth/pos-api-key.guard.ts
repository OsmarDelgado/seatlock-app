import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { LogEvent } from '../common/log-events.js';
import { ensureRequestId } from '../common/request-id.middleware.js';
import { attachAuthenticatedCashier } from './authenticated-cashier.js';
import { hashPosKey, isSameKeyHash } from './cashier-key.js';
import { CashiersRepository } from './cashiers.repository.js';

export const POS_KEY_HEADER = 'x-pos-key';

/** Longer keys are rejected before hashing; real keys are far shorter. */
const MAX_POS_KEY_LENGTH = 256;

type AuthFailureReason = 'missing_key' | 'invalid_key' | 'inactive_cashier';

/** Authenticates a POS request by its `X-POS-Key` header and attaches the cashier to the request. */
@Injectable()
export class PosApiKeyGuard implements CanActivate {
    private readonly logger = new Logger(PosApiKeyGuard.name);

    constructor(private readonly cashiers: CashiersRepository) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const http = context.switchToHttp();
        const request = http.getRequest<IncomingMessage>();
        const requestId = ensureRequestId(request, http.getResponse<ServerResponse>());

        const key = request.headers[POS_KEY_HEADER];
        if (typeof key !== 'string' || key.length === 0) {
            throw this.reject(requestId, 'missing_key', ErrorCode.PosKeyRequired, 'The X-POS-Key header is required.');
        }
        if (key.length > MAX_POS_KEY_LENGTH) {
            throw this.reject(requestId, 'invalid_key', ErrorCode.PosKeyInvalid, 'The POS key is not valid.');
        }

        // The lookup by digest is plain SQL (not constant-time); the digest of a high-entropy key gives no usable
        // timing oracle, and the timingSafeEqual below is defence in depth.
        const keyHash = hashPosKey(key);
        const cashier = await this.cashiers.findByKeyHash(keyHash);
        if (cashier === null || !isSameKeyHash(keyHash, cashier.apiKeyHash)) {
            throw this.reject(requestId, 'invalid_key', ErrorCode.PosKeyInvalid, 'The POS key is not valid.');
        }
        if (!cashier.active) {
            throw this.reject(requestId, 'inactive_cashier', ErrorCode.CashierInactive, 'This cashier is inactive.', {
                cashierId: cashier.id,
            });
        }

        attachAuthenticatedCashier(request, { id: cashier.id, name: cashier.name });
        return true;
    }

    /** Logs the failure with a reason code only (never the key, its hash or a header) and builds the error. */
    private reject(
        requestId: string,
        reason: AuthFailureReason,
        code: ErrorCode,
        message: string,
        identified: { cashierId?: string } = {},
    ): DomainError {
        this.logger.warn({ event: LogEvent.PosAuthFailed, requestId, reason, ...identified });
        return new DomainError(code, message);
    }
}
