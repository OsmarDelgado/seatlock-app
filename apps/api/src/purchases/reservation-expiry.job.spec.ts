import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPIRY_BATCH_SIZE, EXPIRY_JOB_MAX_RUNS_PER_TICK } from './purchases.constants.js';
import { EXPIRY_JOB_NAME, ReservationExpiryJob } from './reservation-expiry.job.js';
import type { ReservationExpiryService } from './reservation-expiry.service.js';

function build(expireStale: ReturnType<typeof vi.fn>, enabled = true, intervalMs = 60_000) {
    const registry = new SchedulerRegistry();
    const service = { expireStale } as unknown as ReservationExpiryService;
    const job = new ReservationExpiryJob(service, registry, { enabled, intervalMs });
    return { job, registry };
}

describe('ReservationExpiryJob', () => {
    beforeEach(() => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('runs the service once when nothing is left to expire', async () => {
        const expireStale = vi.fn().mockResolvedValue(0);
        const { job } = build(expireStale);

        await job.tick();

        expect(expireStale).toHaveBeenCalledTimes(1);
        expect(expireStale.mock.calls[0][0]).toBeInstanceOf(Date);
    });

    it('runs again while a run returns a full batch and stops at the first smaller one', async () => {
        const expireStale = vi
            .fn()
            .mockResolvedValueOnce(EXPIRY_BATCH_SIZE)
            .mockResolvedValueOnce(EXPIRY_BATCH_SIZE)
            .mockResolvedValueOnce(7);
        const { job } = build(expireStale);

        await job.tick();

        expect(expireStale).toHaveBeenCalledTimes(3);
    });

    it('caps the runs of one tick so a backlog cannot monopolize the process', async () => {
        const expireStale = vi.fn().mockResolvedValue(EXPIRY_BATCH_SIZE);
        const { job } = build(expireStale);

        await job.tick();

        expect(expireStale).toHaveBeenCalledTimes(EXPIRY_JOB_MAX_RUNS_PER_TICK);
    });

    it('logs a failure without stack or SQL, survives, and runs normally on the next tick', async () => {
        const error = vi.mocked(Logger.prototype.error);
        const failure = Object.assign(new Error('SELECT secret FROM purchases failed'), { name: 'QueryFailedError' });
        const expireStale = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(0);
        const { job } = build(expireStale);

        await expect(job.tick()).resolves.toBeUndefined();
        await job.tick();

        expect(expireStale).toHaveBeenCalledTimes(2);
        expect(error).toHaveBeenCalledTimes(1);
        const entry = error.mock.calls[0][0] as Record<string, unknown>;
        expect(entry).toEqual({ event: 'reservation.expiry_failed', errorType: 'QueryFailedError' });
        expect(JSON.stringify(entry)).not.toContain('SELECT');
    });

    it('does nothing when a tick starts while the previous one is still running', async () => {
        let finish: (count: number) => void = () => undefined;
        const expireStale = vi.fn().mockReturnValueOnce(new Promise<number>((resolve) => (finish = resolve)));
        const { job } = build(expireStale);

        const first = job.tick();
        await job.tick();
        expect(expireStale).toHaveBeenCalledTimes(1);

        finish(0);
        await first;
        expireStale.mockResolvedValue(0);
        await job.tick();
        expect(expireStale).toHaveBeenCalledTimes(2);
    });

    describe('scheduling', () => {
        it('registers no interval when jobs are disabled', () => {
            const { job, registry } = build(vi.fn(), false);

            job.onApplicationBootstrap();

            expect(registry.getIntervals()).toEqual([]);
        });

        it('registers one interval when enabled, fires the tick on it and clears it on shutdown', async () => {
            vi.useFakeTimers();
            const expireStale = vi.fn().mockResolvedValue(0);
            const { job, registry } = build(expireStale, true, 1_000);

            job.onApplicationBootstrap();
            expect(registry.getIntervals()).toEqual([EXPIRY_JOB_NAME]);

            await vi.advanceTimersByTimeAsync(3_000);
            expect(expireStale).toHaveBeenCalledTimes(3);

            job.onModuleDestroy();
            expect(registry.getIntervals()).toEqual([]);
            await vi.advanceTimersByTimeAsync(3_000);
            expect(expireStale).toHaveBeenCalledTimes(3);
        });
    });
});
