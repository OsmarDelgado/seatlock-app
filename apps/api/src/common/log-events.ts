/**
 * Every structured log carries one of these fixed event names (dotted snake_case).
 * Add new events here; never log an ad hoc string as an event.
 */
export const LogEvent = {
    AppStarted: 'app.started',
    MigrationsCompleted: 'migrations.completed',
    MigrationsFailed: 'migrations.failed',
    SeedCompleted: 'seed.completed',
    SeedFailed: 'seed.failed',
    SeedSkipped: 'seed.skipped',
    SeedDevelopmentDataInProduction: 'seed.development_data_in_production',
    HealthDbDown: 'health.db_down',
    HttpInternalError: 'http.internal_error',
    PurchaseConfirmed: 'purchase.confirmed',
    PurchaseConfirmationDeferred: 'purchase.confirmation_deferred',
    PurchaseChargeUnrecorded: 'purchase.charge_unrecorded',
    PurchaseFinalized: 'purchase.finalized',
    PurchaseFinalizationFailed: 'purchase.finalization_failed',
    PurchaseFinalizationSweepFailed: 'purchase.finalization_sweep_failed',
    PurchaseDeclined: 'purchase.declined',
    PurchasePaymentUnknown: 'purchase.payment_unknown',
    PurchaseRefundRequired: 'purchase.refund_required',
    PurchaseReplayed: 'purchase.replayed',
    PurchaseFolioCollision: 'purchase.folio_collision',
    PurchaseLookup: 'purchase.lookup',
    PosAuthFailed: 'pos.auth_failed',
    ReservationExpired: 'reservation.expired',
    ReservationExpiredBatch: 'reservation.expired_batch',
    ReservationExpiryFailed: 'reservation.expiry_failed',
} as const;

export type LogEvent = (typeof LogEvent)[keyof typeof LogEvent];
