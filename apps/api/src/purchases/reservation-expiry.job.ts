import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { LogEvent } from '../common/log-events.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { ChargeFinalizationService } from './charge-finalization.service.js';
import {
    EXPIRY_BATCH_SIZE,
    EXPIRY_JOB_INTERVAL_MS,
    EXPIRY_JOB_MAX_RUNS_PER_TICK,
    SHUTDOWN_WAIT_MS,
} from './purchases.constants.js';
import { ReservationExpiryService } from './reservation-expiry.service.js';

export const EXPIRY_JOB_NAME = 'reservation-expiry';

/** Injection token for the job settings; tests override it to enable the job with a short interval. */
export const EXPIRY_JOB_OPTIONS = Symbol('EXPIRY_JOB_OPTIONS');

export interface ExpiryJobOptions {
    enabled: boolean;
    intervalMs: number;
}

/** Reads the validated `JOBS_ENABLED` flag; the interval is a constant, not configuration. */
export const expiryJobOptionsProvider = {
    provide: EXPIRY_JOB_OPTIONS,
    inject: [ConfigService],
    useFactory: (config: ConfigService<EnvironmentVariables, true>): ExpiryJobOptions => ({
        enabled: config.get('JOBS_ENABLED', { infer: true }),
        intervalMs: EXPIRY_JOB_INTERVAL_MS,
    }),
};

/**
 * Runs the periodic purchase upkeep (CLAUDE.md section 6): first it finalizes the purchases whose charge succeeded
 * (`ChargeFinalizationService`), then it expires the stale reservations (`ReservationExpiryService`). It schedules
 * itself on the Nest `SchedulerRegistry` only when `JOBS_ENABLED=true`, so a process with jobs off has no timer.
 * A tick never overlaps another tick of the same process and never throws; a failing phase never skips the other.
 */
@Injectable()
export class ReservationExpiryJob implements OnApplicationBootstrap, OnModuleDestroy {
    private readonly logger = new Logger(ReservationExpiryJob.name);
    private inFlight: Promise<void> | null = null;

    constructor(
        private readonly finalization: ChargeFinalizationService,
        private readonly expiry: ReservationExpiryService,
        private readonly registry: SchedulerRegistry,
        @Inject(EXPIRY_JOB_OPTIONS) private readonly options: ExpiryJobOptions,
    ) {}

    onApplicationBootstrap(): void {
        if (!this.options.enabled) {
            return;
        }
        this.registry.addInterval(
            EXPIRY_JOB_NAME,
            setInterval(() => void this.tick(), this.options.intervalMs),
        );
    }

    /**
     * Stops the timer, then waits (up to `SHUTDOWN_WAIT_MS`) for the tick in flight, so closing the application
     * never closes the database under a running tick and logs a spurious failure.
     */
    async onModuleDestroy(): Promise<void> {
        if (this.registry.doesExist('interval', EXPIRY_JOB_NAME)) {
            this.registry.deleteInterval(EXPIRY_JOB_NAME);
        }
        if (this.inFlight === null) {
            return;
        }
        let timer: NodeJS.Timeout | undefined;
        const bound = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, SHUTDOWN_WAIT_MS);
        });
        try {
            await Promise.race([this.inFlight, bound]);
        } finally {
            clearTimeout(timer);
        }
    }

    /** One scheduled run: each phase repeats while its batches come back full, up to a fixed number of runs. */
    async tick(): Promise<void> {
        if (this.inFlight !== null) {
            return;
        }
        this.inFlight = this.runPhases();
        try {
            await this.inFlight;
        } finally {
            this.inFlight = null;
        }
    }

    private async runPhases(): Promise<void> {
        await this.runPhase(LogEvent.PurchaseFinalizationSweepFailed, () => this.finalization.finalizeCharged());
        await this.runPhase(LogEvent.ReservationExpiryFailed, () => this.expiry.expireStale(new Date()));
    }

    private async runPhase(failureEvent: LogEvent, run: () => Promise<number>): Promise<void> {
        try {
            for (let runs = 0; runs < EXPIRY_JOB_MAX_RUNS_PER_TICK; runs++) {
                if ((await run()) < EXPIRY_BATCH_SIZE) {
                    break;
                }
            }
        } catch (error) {
            // Only the error type is logged: messages from the database layer may carry SQL.
            this.logger.error({ event: failureEvent, errorType: error instanceof Error ? error.name : 'unknown' });
        }
    }
}
