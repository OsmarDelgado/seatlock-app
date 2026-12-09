import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OperationTimeoutError, withTimeout } from './with-timeout.js';

describe('withTimeout', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('resolves with the operation result and clears the timer', async () => {
        await expect(withTimeout(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('rejects with the operation error and clears the timer', async () => {
        await expect(withTimeout(Promise.reject(new Error('boom')), 1000)).rejects.toThrow('boom');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('rejects with OperationTimeoutError when the operation never settles', async () => {
        const pending = withTimeout(new Promise<string>(() => undefined), 1000);
        const assertion = expect(pending).rejects.toBeInstanceOf(OperationTimeoutError);

        await vi.advanceTimersByTimeAsync(1000);

        await assertion;
        expect(vi.getTimerCount()).toBe(0);
    });

    it('does not leave an unhandled rejection when the late operation fails', async () => {
        let rejectLate: (reason: Error) => void = () => undefined;
        const late = new Promise<string>((_resolve, reject) => {
            rejectLate = reject;
        });
        const pending = withTimeout(late, 10);
        const assertion = expect(pending).rejects.toBeInstanceOf(OperationTimeoutError);
        await vi.advanceTimersByTimeAsync(10);
        await assertion;

        rejectLate(new Error('late failure'));
        await vi.advanceTimersByTimeAsync(0);
    });
});
