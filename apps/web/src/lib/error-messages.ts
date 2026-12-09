import { ApiError, NetworkError } from '../api/client';

export interface DescribedError {
    message: string;
    /** True when trying the same action again may well succeed. */
    retryable: boolean;
}

const GENERIC: DescribedError = { message: 'Something went wrong. Please try again.', retryable: true };

const BY_CODE: Record<string, DescribedError> = {
    VALIDATION_ERROR: {
        message: 'Some of the information is not valid. Please check it and try again.',
        retryable: false,
    },
    POS_KEY_REQUIRED: { message: 'That cashier key is not valid.', retryable: false },
    POS_KEY_INVALID: { message: 'That cashier key is not valid.', retryable: false },
    CASHIER_INACTIVE: { message: 'This cashier account is inactive.', retryable: false },
    IDEMPOTENCY_KEY_REQUIRED: GENERIC,
    IDEMPOTENCY_KEY_REUSED: GENERIC,
    TRIP_NOT_FOUND: { message: 'We could not find that trip. It may have been removed.', retryable: false },
    TIER_NOT_FOUND: {
        message: 'One of the selected ticket types is no longer offered for this trip.',
        retryable: false,
    },
    PURCHASE_NOT_FOUND: {
        message: "We couldn't find a purchase with that folio and email.",
        retryable: false,
    },
    PAYMENT_DECLINED: {
        message: 'The payment was declined and you were not charged. The seats were released.',
        retryable: false,
    },
    TRIP_NOT_ON_SALE: { message: 'Sales for this trip are closed.', retryable: false },
    INSUFFICIENT_CAPACITY: {
        message: 'There are not enough seats left for that selection. We refreshed the availability.',
        retryable: false,
    },
    IDEMPOTENCY_KEY_IN_USE: {
        message: 'Your purchase is still being processed. Please wait a moment.',
        retryable: true,
    },
    PURCHASE_EXPIRED: {
        message: 'The reservation expired before the payment was confirmed. Contact support if you were charged.',
        retryable: false,
    },
    RATE_LIMITED: { message: 'Too many requests. Please wait a moment and try again.', retryable: true },
    INTERNAL_ERROR: { message: 'The service had a problem. Please try again in a moment.', retryable: true },
};

const NETWORK_ERROR: DescribedError = {
    message: 'We could not reach the service. Check your connection and try again.',
    retryable: true,
};

const SERVER_ERROR: DescribedError = BY_CODE.INTERNAL_ERROR;

function describeApiError(error: ApiError): DescribedError {
    const known = error.code === undefined ? undefined : BY_CODE[error.code];
    if (known === undefined) {
        return error.status >= 500 ? SERVER_ERROR : GENERIC;
    }
    if (error.code === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined) {
        const seconds = Math.ceil(error.retryAfterSeconds);
        const unit = seconds === 1 ? 'second' : 'seconds';
        return { ...known, message: `Too many requests. Please wait ${String(seconds)} ${unit} and try again.` };
    }
    return known;
}

/** User-facing copy for any failure. The raw `detail` of the API is never shown. */
export function describeError(error: unknown): DescribedError {
    if (error instanceof ApiError) {
        return describeApiError(error);
    }
    if (error instanceof NetworkError) {
        return NETWORK_ERROR;
    }
    return GENERIC;
}
