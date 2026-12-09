/** Idempotency scope of the self-service web channel (POS uses `pos:<cashierId>`). */
export const WEB_IDEMPOTENCY_SCOPE = 'web';
export const POS_IDEMPOTENCY_SCOPE_PREFIX = 'pos:';

/** Where a POS purchase can be read back, including the global `/api` prefix (it goes into `Location`). */
export const POS_PURCHASES_PATH = '/api/pos/purchases';

export const LOCATION_HEADER = 'Location';
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';
export const RETRY_AFTER_HEADER = 'Retry-After';
/** Seconds a client should wait before retrying while another request holds the same key. */
export const IN_USE_RETRY_AFTER_SECONDS = '1';

/** Attempts to find a free folio before giving up (CLAUDE.md section 6). */
export const MAX_FOLIO_ATTEMPTS = 3;
/** Attempts to find a free ticket code; a collision of 16 Crockford symbols is practically impossible. */
export const MAX_TICKET_CODE_ATTEMPTS = 3;

export const CREATE_PURCHASE_THROTTLE = { limit: 20, ttl: 60_000 } as const;
export const LOOKUP_PURCHASE_THROTTLE = { limit: 10, ttl: 60_000 } as const;

export const FieldMaxLength = {
    tierCode: 20,
    folio: 32,
    buyerName: 120,
    buyerEmail: 254,
    paymentToken: 128,
} as const;

/**
 * Purchases handled per run, by the expiry and by the finalization sweep alike; a backlog is cleared by the next
 * runs (CLAUDE.md section 6).
 */
export const EXPIRY_BATCH_SIZE = 100;

/** How often the expiry job looks for stale reservations (CLAUDE.md section 6). */
export const EXPIRY_JOB_INTERVAL_MS = 60_000;
/** Runs of one tick while batches come back full; a longer backlog continues on the next tick (ADR-020). */
export const EXPIRY_JOB_MAX_RUNS_PER_TICK = 10;

/** Longest a shutdown waits for the tick in flight before it closes anyway. */
export const SHUTDOWN_WAIT_MS = 10_000;
