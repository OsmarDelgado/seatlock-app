import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    ApiError,
    NetworkError,
    createPosPurchase,
    createPurchase,
    getPosPurchase,
    getPosPurchaseAt,
    getTrips,
    lookupPurchase,
} from './client';
import type { PosPurchase, Purchase } from './types';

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

const POS_KEY = 'secret-cashier-key-0001';
const POS_PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC', status: 'CONFIRMED', channel: 'POS' } as PosPurchase;
const POS_BODY = { tripId: 't', items: [{ tierCode: 'GENERAL', quantity: 1 }], payment: { token: 'tok_success' } };

function problemResponse(status: number, code: string) {
    return respond(status, { status, code, requestId: 'r1' }, {}, 'application/problem+json');
}

describe('createPosPurchase', () => {
    it('posts to the POS endpoint with the cashier key and the idempotency key', async () => {
        const fetchMock = stubFetch(respond(201, POS_PURCHASE, { Location: '/api/pos/purchases/SLK-AAAA-BBBB-CCCC' }));
        const result = await createPosPurchase(POS_BODY, 'key-1', POS_KEY);
        expect(result).toEqual({
            status: 201,
            purchase: POS_PURCHASE,
            replayed: false,
            location: '/api/pos/purchases/SLK-AAAA-BBBB-CCCC',
        });
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        const headers = new Headers(init.headers);
        expect(url).toBe('/api/pos/purchases');
        expect(init.method).toBe('POST');
        expect(headers.get('X-POS-Key')).toBe(POS_KEY);
        expect(headers.get('Idempotency-Key')).toBe('key-1');
        expect(init.body).toBe(JSON.stringify(POS_BODY));
    });

    it('exposes 202, the replay header and a missing Location', async () => {
        stubFetch(respond(202, POS_PURCHASE, { 'Idempotent-Replayed': 'true' }));
        const result = await createPosPurchase(POS_BODY, 'key-1', POS_KEY);
        expect(result).toMatchObject({ status: 202, replayed: true, location: undefined });
    });

    it.each([
        [401, 'POS_KEY_REQUIRED'],
        [401, 'POS_KEY_INVALID'],
        [403, 'CASHIER_INACTIVE'],
        [402, 'PAYMENT_DECLINED'],
    ])('maps %s %s to an ApiError that never carries the key', async (status, code) => {
        stubFetch(problemResponse(status, code));
        const error = await createPosPurchase(POS_BODY, 'key-1', POS_KEY).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status, code });
        expect(JSON.stringify(error)).not.toContain(POS_KEY);
        expect((error as Error).message).not.toContain(POS_KEY);
    });

    it('throws a NetworkError without the key when fetch fails', async () => {
        stubFetch(new TypeError(`Failed to fetch with ${POS_KEY}`));
        const error = await createPosPurchase(POS_BODY, 'key-1', POS_KEY).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(NetworkError);
        expect((error as Error).message).not.toContain(POS_KEY);
    });
});

describe('getPosPurchase', () => {
    it('reads the sale by folio with the cashier key in the header, never in the URL', async () => {
        const fetchMock = stubFetch(respond(200, POS_PURCHASE));
        await expect(getPosPurchase('SLK-AAAA-BBBB-CCCC', POS_KEY)).resolves.toEqual(POS_PURCHASE);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('/api/pos/purchases/SLK-AAAA-BBBB-CCCC');
        expect(url).not.toContain(POS_KEY);
        expect(init.method ?? 'GET').toBe('GET');
        expect(new Headers(init.headers).get('X-POS-Key')).toBe(POS_KEY);
    });

    it('maps 404 PURCHASE_NOT_FOUND to an ApiError', async () => {
        stubFetch(problemResponse(404, 'PURCHASE_NOT_FOUND'));
        const error = await getPosPurchase('SLK-0000-0000-0000', POS_KEY).catch((caught: unknown) => caught);
        expect(error).toMatchObject({ status: 404, code: 'PURCHASE_NOT_FOUND' });
        expect(JSON.stringify(error)).not.toContain(POS_KEY);
    });

    it('passes the abort signal through', async () => {
        const fetchMock = stubFetch(respond(200, POS_PURCHASE));
        const controller = new AbortController();
        await getPosPurchase('SLK-AAAA-BBBB-CCCC', POS_KEY, controller.signal);
        const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(init.signal).toBe(controller.signal);
    });
});

describe('getPosPurchaseAt', () => {
    it('reads the path it is given, relative to the API prefix', async () => {
        const fetchMock = stubFetch(respond(200, POS_PURCHASE));
        await getPosPurchaseAt('/pos/purchases/SLK-AAAA-BBBB-CCCC', POS_KEY);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('/api/pos/purchases/SLK-AAAA-BBBB-CCCC');
        expect(new Headers(init.headers).get('X-POS-Key')).toBe(POS_KEY);
    });
});
