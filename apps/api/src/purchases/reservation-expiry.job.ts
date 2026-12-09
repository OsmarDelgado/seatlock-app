import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { LogEvent } from '../common/log-events.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { EXPIRY_BATCH_SIZE, EXPIRY_JOB_INTERVAL_MS, EXPIRY_JOB_MAX_RUNS_PER_TICK } from './purchases.constants.js';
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
 * Calls `ReservationExpiryService.expireStale` on a timer (CLAUDE.md section 6). It schedules itself on the
 * Nest `SchedulerRegistry` only when `JOBS_ENABLED=true`, so a process with jobs off has no timer at all.
 * A tick never overlaps another tick of the same process and never throws.
 */
@Injectable()
export class ReservationExpiryJob implements OnApplicationBootstrap, OnModuleDestroy {
    private readonly logger = new Logger(ReservationExpiryJob.name);
    private running = false;

    constructor(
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

    onModuleDestroy(): void {
        if (this.registry.doesExist('interval', EXPIRY_JOB_NAME)) {
            this.registry.deleteInterval(EXPIRY_JOB_NAME);
        }
    }

    /** One scheduled run: expires batches while they come back full, up to a fixed number of runs. */
    async tick(): Promise<void> {
        if (this.running) {
            return;
        }
        this.running = true;
        try {
            for (let run = 0; run < EXPIRY_JOB_MAX_RUNS_PER_TICK; run++) {
                const expired = await this.expiry.expireStale(new Date());
                if (expired < EXPIRY_BATCH_SIZE) {
                    break;
                }
            }
        } catch (error) {
            // Only the error type is logged: messages from the database layer may carry SQL.
            this.logger.error({
                event: LogEvent.ReservationExpiryFailed,
                errorType: error instanceof Error ? error.name : 'unknown',
            });
        } finally {
            this.running = false;
        }
    }
}
