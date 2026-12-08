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
    HealthDbDown: 'health.db_down',
    HttpInternalError: 'http.internal_error',
} as const;

export type LogEvent = (typeof LogEvent)[keyof typeof LogEvent];
