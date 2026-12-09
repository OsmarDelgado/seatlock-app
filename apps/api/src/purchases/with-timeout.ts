export class OperationTimeoutError extends Error {
    constructor(readonly timeoutMs: number) {
        super(`The operation did not finish within ${timeoutMs} ms`);
        this.name = 'OperationTimeoutError';
    }
}

/**
 * Races an operation against a timer. The timer is always cleared; when the timer wins, the late
 * outcome of the operation is ignored (Promise.race keeps a handler on it, so it cannot go unhandled).
 */
export async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            reject(new OperationTimeoutError(timeoutMs));
        }, timeoutMs);
    });
    try {
        return await Promise.race([operation, deadline]);
    } finally {
        clearTimeout(timer);
    }
}
