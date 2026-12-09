import { Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeFinalizationService } from './charge-finalization.service.js';
import { EXPIRY_BATCH_SIZE, EXPIRY_JOB_MAX_RUNS_PER_TICK, SHUTDOWN_WAIT_MS } from './purchases.constants.js';
import { EXPIRY_JOB_NAME, ReservationExpiryJob } from './reservation-expiry.job.js';
import type { ReservationExpiryService } from './reservation-expiry.service.js';

function build(
    expireStale: ReturnType<typeof vi.fn>,
    enabled = true,
    intervalMs = 60_000,
    finalizeCharged: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0),
) {
    const registry = new SchedulerRegistry();
    const expiry = { expireStale } as unknown as ReservationExpiryService;
    const finalization = { finalizeCharged } as unknown as ChargeFinalizationService;
    const job = new ReservationExpiryJob(finalization, expiry, registry, { enabled, intervalMs });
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
        await vi.waitFor(() => expect(expireStale).toHaveBeenCalledTimes(1));
        await job.tick();
        expect(expireStale).toHaveBeenCalledTimes(1);

        finish(0);
        await first;
        expireStale.mockResolvedValue(0);
        await job.tick();
        expect(expireStale).toHaveBeenCalledTimes(2);
    });

    describe('finalizing charged purchases', () => {
        it('finalizes before it expires, in the same tick', async () => {
            const order: string[] = [];
            const finalizeCharged = vi.fn().mockImplementation(() => {
                order.push('finalize');
                return Promise.resolve(0);
            });
            const expireStale = vi.fn().mockImplementation(() => {
                order.push('expire');
                return Promise.resolve(0);
            });
            const { job } = build(expireStale, true, 60_000, finalizeCharged);

            await job.tick();

            expect(order).toEqual(['finalize', 'expire']);
        });

        it('repeats the sweep while batches come back full, capped like the expiry', async () => {
            const finalizeCharged = vi.fn().mockResolvedValue(EXPIRY_BATCH_SIZE);
            const { job } = build(vi.fn().mockResolvedValue(0), true, 60_000, finalizeCharged);

            await job.tick();

            expect(finalizeCharged).toHaveBeenCalledTimes(EXPIRY_JOB_MAX_RUNS_PER_TICK);
        });

        it('still expires when the sweep fails, and logs the failure without SQL', async () => {
            const error = vi.mocked(Logger.prototype.error);
            const failure = Object.assign(new Error('SELECT secret'), { name: 'QueryFailedError' });
            const expireStale = vi.fn().mockResolvedValue(0);
            const { job } = build(expireStale, true, 60_000, vi.fn().mockRejectedValue(failure));

            await job.tick();

            expect(expireStale).toHaveBeenCalledTimes(1);
            expect(error).toHaveBeenCalledWith({
                event: 'purchase.finalization_sweep_failed',
                errorType: 'QueryFailedError',
            });
        });

        it('still finalizes when the expiry fails', async () => {
            const finalizeCharged = vi.fn().mockResolvedValue(0);
            const { job } = build(vi.fn().mockRejectedValue(new Error('down')), true, 60_000, finalizeCharged);

            await expect(job.tick()).resolves.toBeUndefined();

            expect(finalizeCharged).toHaveBeenCalledTimes(1);
            expect(vi.mocked(Logger.prototype.error)).toHaveBeenCalledTimes(1);
        });
    });

    describe('shutdown', () => {
        it('waits for the tick in flight before it resolves', async () => {
            let finish: (count: number) => void = () => undefined;
            const expireStale = vi.fn().mockReturnValueOnce(new Promise<number>((resolve) => (finish = resolve)));
            const { job } = build(expireStale);
            const tick = job.tick();
            await vi.waitFor(() => expect(expireStale).toHaveBeenCalledTimes(1));

            let closed = false;
            const shutdown = job.onModuleDestroy().then(() => (closed = true));
            await Promise.resolve();
            expect(closed).toBe(false);

            finish(0);
            await shutdown;
            await tick;
            expect(closed).toBe(true);
        });

        it('stops waiting after a bound when the tick never ends', async () => {
            vi.useFakeTimers();
            const { job } = build(vi.fn().mockReturnValue(new Promise<number>(() => undefined)));
            void job.tick();
            await vi.advanceTimersByTimeAsync(0);

            let closed = false;
            const shutdown = job.onModuleDestroy().then(() => (closed = true));
            await vi.advanceTimersByTimeAsync(SHUTDOWN_WAIT_MS - 1);
            expect(closed).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            await shutdown;

            expect(closed).toBe(true);
        });

        it('resolves at once when no tick is running', async () => {
            const { job } = build(vi.fn());

            await expect(job.onModuleDestroy()).resolves.toBeUndefined();
        });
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

            await job.onModuleDestroy();
            expect(registry.getIntervals()).toEqual([]);
            await vi.advanceTimersByTimeAsync(3_000);
            expect(expireStale).toHaveBeenCalledTimes(3);
        });
    });
});
