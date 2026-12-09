import type { NestNodeApplication } from '@nestjs/platform-node';
import type request from 'supertest';

export interface Reply {
    status: number;
    body: Record<string, unknown>;
    headers: Record<string, string | undefined>;
}

/**
 * Starts listening on an ephemeral port. supertest otherwise binds (and later closes) a server per request,
 * which would let the first finished request cut off the ones still connecting.
 */
export async function listenOnEphemeralPort(app: NestNodeApplication): Promise<void> {
    await app.listen(0);
}

/**
 * Fires every prepared request at the same time. supertest requests are lazy, so all of them are built first
 * and only start when `Promise.all` subscribes to each one in the same synchronous pass.
 */
export async function fireTogether(requests: request.Test[]): Promise<Reply[]> {
    const responses = await Promise.all(requests);
    return responses.map((response) => ({
        status: response.status,
        body: response.body as Record<string, unknown>,
        headers: response.headers,
    }));
}

/** How many replies carry each HTTP status, e.g. `{ 201: 10, 409: 10 }`. */
export function tallyStatuses(replies: readonly Reply[]): Record<number, number> {
    const tally: Record<number, number> = {};
    for (const reply of replies) {
        tally[reply.status] = (tally[reply.status] ?? 0) + 1;
    }
    return tally;
}
