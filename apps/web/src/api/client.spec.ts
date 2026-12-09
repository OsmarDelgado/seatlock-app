import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, createPurchase, getTrips, lookupPurchase } from './client';
import type { Purchase } from './types';

const PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC', status: 'CONFIRMED' } as Purchase;

function respond(status: number, body: unknown, headers: Record<string, string> = {}, contentType?: string) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': contentType ?? 'application/json', ...headers },
    });
}

function stubFetch(response: Response | Error) {
    const fetchMock = vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

const BODY = {
    tripId: 't',
    items: [{ tierCode: 'GENERAL', quantity: 1 }],
    buyer: { name: 'Ana', email: 'ana@example.com' },
    payment: { token: 'tok_success' },
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('getTrips', () => {
    it('sends only the filters that have a value', async () => {
        const fetchMock = stubFetch(respond(200, { items: [], page: 1, limit: 20, total: 0 }));
        await getTrips({ origin: 'Cancun', destination: '', date: undefined, page: 2 });
        const [url] = fetchMock.mock.calls[0] as unknown as [string];
        expect(url).toBe('/api/trips?origin=Cancun&page=2');
    });
});

describe('createPurchase', () => {
    it('exposes the 201 status and the purchase', async () => {
        const fetchMock = stubFetch(respond(201, PURCHASE));
        const result = await createPurchase(BODY, 'key-1');
        expect(result).toEqual({ status: 201, purchase: PURCHASE, replayed: false });
        const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(new Headers(init.headers).get('Idempotency-Key')).toBe('key-1');
        expect(init.method).toBe('POST');
    });

    it('exposes 202 and the replay header', async () => {
        stubFetch(respond(202, PURCHASE, { 'Idempotent-Replayed': 'true' }));
        const result = await createPurchase(BODY, 'key-1');
        expect(result.status).toBe(202);
        expect(result.replayed).toBe(true);
    });

    it('throws an ApiError with the problem members and extensions', async () => {
        stubFetch(
            respond(
                402,
                {
                    status: 402,
                    code: 'PAYMENT_DECLINED',
                    requestId: 'r1',
                    folio: 'SLK-X',
                    purchaseStatus: 'PAYMENT_FAILED',
                },
                {},
                'application/problem+json',
            ),
        );
        const error = await createPurchase(BODY, 'key-1').catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({
            status: 402,
            code: 'PAYMENT_DECLINED',
            requestId: 'r1',
            folio: 'SLK-X',
            purchaseStatus: 'PAYMENT_FAILED',
        });
    });

    it('reads Retry-After in seconds', async () => {
        stubFetch(
            respond(429, { status: 429, code: 'RATE_LIMITED' }, { 'Retry-After': '7' }, 'application/problem+json'),
        );
        const error = await createPurchase(BODY, 'key-1').catch((caught: unknown) => caught);
        expect(error).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 7 });
    });

    it('throws an ApiError without a code when the body is not a problem document', async () => {
        stubFetch(new Response('<html>bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }));
        const error = await createPurchase(BODY, 'key-1').catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status: 502, code: undefined });
    });

    it('throws a NetworkError when fetch fails', async () => {
        stubFetch(new TypeError('Failed to fetch'));
        await expect(createPurchase(BODY, 'key-1')).rejects.toBeInstanceOf(NetworkError);
    });

    it('lets an abort through untouched', async () => {
        const abort = new DOMException('aborted', 'AbortError');
        stubFetch(abort);
        await expect(createPurchase(BODY, 'key-1')).rejects.toBe(abort);
    });
});

describe('lookupPurchase', () => {
    it('posts the folio and email as JSON', async () => {
        const fetchMock = stubFetch(respond(200, PURCHASE));
        await lookupPurchase({ folio: 'SLK-X', email: 'a@b.co' });
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('/api/purchases/lookup');
        expect(init.body).toBe(JSON.stringify({ folio: 'SLK-X', email: 'a@b.co' }));
    });
});
