import { HttpStatus } from '@nestjs/common';

/**
 * Stable error codes of the API (CLAUDE.md section 5). The frontend consumes `code`, never the message.
 * NOT_FOUND, PAYLOAD_TOO_LARGE, REQUEST_REJECTED, CONFLICT and SERVICE_UNAVAILABLE are not business codes:
 * they cover framework and infrastructure failures (see ADR-009 in docs/decisions.md).
 */
export const ErrorCode = {
    ValidationError: 'VALIDATION_ERROR',
    IdempotencyKeyRequired: 'IDEMPOTENCY_KEY_REQUIRED',
    PosKeyRequired: 'POS_KEY_REQUIRED',
    PosKeyInvalid: 'POS_KEY_INVALID',
    CashierInactive: 'CASHIER_INACTIVE',
    TripNotFound: 'TRIP_NOT_FOUND',
    TierNotFound: 'TIER_NOT_FOUND',
    PurchaseNotFound: 'PURCHASE_NOT_FOUND',
    PaymentDeclined: 'PAYMENT_DECLINED',
    TripNotOnSale: 'TRIP_NOT_ON_SALE',
    InsufficientCapacity: 'INSUFFICIENT_CAPACITY',
    IdempotencyKeyInUse: 'IDEMPOTENCY_KEY_IN_USE',
    PurchaseExpired: 'PURCHASE_EXPIRED',
    IdempotencyKeyReused: 'IDEMPOTENCY_KEY_REUSED',
    RateLimited: 'RATE_LIMITED',
    InternalError: 'INTERNAL_ERROR',
    NotFound: 'NOT_FOUND',
    PayloadTooLarge: 'PAYLOAD_TOO_LARGE',
    RequestRejected: 'REQUEST_REJECTED',
    Conflict: 'CONFLICT',
    ServiceUnavailable: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** The single place that decides the HTTP status of each code. */
export const ERROR_CODE_HTTP_STATUS: Record<ErrorCode, HttpStatus> = {
    [ErrorCode.ValidationError]: HttpStatus.BAD_REQUEST,
    [ErrorCode.IdempotencyKeyRequired]: HttpStatus.BAD_REQUEST,
    [ErrorCode.PosKeyRequired]: HttpStatus.UNAUTHORIZED,
    [ErrorCode.PosKeyInvalid]: HttpStatus.UNAUTHORIZED,
    [ErrorCode.CashierInactive]: HttpStatus.FORBIDDEN,
    [ErrorCode.TripNotFound]: HttpStatus.NOT_FOUND,
    [ErrorCode.TierNotFound]: HttpStatus.NOT_FOUND,
    [ErrorCode.PurchaseNotFound]: HttpStatus.NOT_FOUND,
    [ErrorCode.PaymentDeclined]: HttpStatus.PAYMENT_REQUIRED,
    [ErrorCode.TripNotOnSale]: HttpStatus.CONFLICT,
    [ErrorCode.InsufficientCapacity]: HttpStatus.CONFLICT,
    [ErrorCode.IdempotencyKeyInUse]: HttpStatus.CONFLICT,
    [ErrorCode.PurchaseExpired]: HttpStatus.CONFLICT,
    [ErrorCode.IdempotencyKeyReused]: HttpStatus.UNPROCESSABLE_ENTITY,
    [ErrorCode.RateLimited]: HttpStatus.TOO_MANY_REQUESTS,
    [ErrorCode.InternalError]: HttpStatus.INTERNAL_SERVER_ERROR,
    [ErrorCode.NotFound]: HttpStatus.NOT_FOUND,
    [ErrorCode.PayloadTooLarge]: HttpStatus.PAYLOAD_TOO_LARGE,
    [ErrorCode.RequestRejected]: HttpStatus.BAD_REQUEST,
    [ErrorCode.Conflict]: HttpStatus.CONFLICT,
    [ErrorCode.ServiceUnavailable]: HttpStatus.SERVICE_UNAVAILABLE,
};

/** Extra problem+json members (e.g. `folio`, `errors`). Reserved members always win over them. */
export type ProblemExtensions = Record<string, unknown>;

/** Response headers a failed request must carry, e.g. `Retry-After`. */
export type ProblemHeaders = Record<string, string>;

/**
 * The only error services throw. The global ProblemDetailsFilter turns it into an HTTP response;
 * `message` becomes the problem `detail`, so it must never hold internals or PII.
 */
export class DomainError extends Error {
    constructor(
        readonly code: ErrorCode,
        message: string,
        readonly extensions: ProblemExtensions = {},
        readonly headers: ProblemHeaders = {},
    ) {
        super(message);
        this.name = 'DomainError';
    }

    get status(): HttpStatus {
        return ERROR_CODE_HTTP_STATUS[this.code];
    }
}
