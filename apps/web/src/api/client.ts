import type {
    CreatePosPurchaseBody,
    CreatePosPurchaseResult,
    CreatePurchaseBody,
    CreatePurchaseResult,
    LookupPurchaseBody,
    PosPurchase,
    ProblemDetails,
    Purchase,
    TripAvailability,
    TripDetail,
    TripSearchPage,
    TripSearchParams,
} from './types';

/** Every API route lives under this prefix; the POS `Location` header carries it too. */
export const API_BASE = '/api';
const PROBLEM_CONTENT_TYPE = 'application/problem+json';
const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
const POS_KEY_HEADER = 'X-POS-Key';
const LOCATION_HEADER = 'Location';
const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';
const RETRY_AFTER_HEADER = 'Retry-After';

interface ApiErrorInit extends ProblemDetails {
    status: number;
    retryAfterSeconds?: number;
}

/** An error answered by the API. `code` is the stable problem code; it is undefined for non-problem bodies. */
export class ApiError extends Error {
    readonly status: number;
    readonly code: string | undefined;
    readonly requestId: string | undefined;
    readonly detail: string | undefined;
    readonly folio: string | undefined;
    readonly purchaseStatus: ProblemDetails['purchaseStatus'];
    readonly fieldErrors: ProblemDetails['errors'];
    readonly retryAfterSeconds: number | undefined;

    constructor(init: ApiErrorInit) {
        super(init.code ?? `Request failed with status ${String(init.status)}`);
        this.name = 'ApiError';
        this.status = init.status;
        this.code = init.code;
        this.requestId = init.requestId;
        this.detail = init.detail;
        this.folio = init.folio;
        this.purchaseStatus = init.purchaseStatus;
        this.fieldErrors = init.errors;
        this.retryAfterSeconds = init.retryAfterSeconds;
    }
}

/** The request never got an answer (offline, DNS, connection reset). */
export class NetworkError extends Error {
    constructor() {
        super('Network request failed');
        this.name = 'NetworkError';
    }
}

interface RequestOptions {
    method?: 'GET' | 'POST';
    body?: unknown;
    idempotencyKey?: string;
    /** The cashier key, sent only in the `X-POS-Key` header: never in a URL, a message or a log. */
    posKey?: string;
    signal?: AbortSignal;
}

function isAbort(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'AbortError';
}

function parseRetryAfter(response: Response): number | undefined {
    const seconds = Number(response.headers.get(RETRY_AFTER_HEADER));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

async function readProblem(response: Response): Promise<ProblemDetails> {
    const contentType = response.headers.get('Content-Type') ?? '';
    if (!contentType.includes(PROBLEM_CONTENT_TYPE) && !contentType.includes('application/json')) {
        return {};
    }
    try {
        return (await response.json()) as ProblemDetails;
    } catch {
        return {};
    }
}

async function send(path: string, options: RequestOptions): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json, application/problem+json' });
    if (options.body !== undefined) {
        headers.set('Content-Type', 'application/json');
    }
    if (options.idempotencyKey !== undefined) {
        headers.set(IDEMPOTENCY_KEY_HEADER, options.idempotencyKey);
    }
    if (options.posKey !== undefined) {
        headers.set(POS_KEY_HEADER, options.posKey);
    }
    let response: Response;
    try {
        response = await fetch(`${API_BASE}${path}`, {
            method: options.method ?? 'GET',
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
            signal: options.signal,
        });
    } catch (error) {
        throw isAbort(error) ? error : new NetworkError();
    }
    if (!response.ok) {
        const problem = await readProblem(response);
        throw new ApiError({ ...problem, status: response.status, retryAfterSeconds: parseRetryAfter(response) });
    }
    return response;
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const response = await send(path, options);
    return (await response.json()) as T;
}

function toQueryString(params: Record<string, string | number | undefined>): string {
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) {
        if (value !== undefined && value !== '') {
            query.set(name, String(value));
        }
    }
    const text = query.toString();
    return text === '' ? '' : `?${text}`;
}

export function getTrips(params: TripSearchParams, signal?: AbortSignal): Promise<TripSearchPage> {
    return requestJson<TripSearchPage>(`/trips${toQueryString({ ...params })}`, { signal });
}

export function getTrip(tripId: string, signal?: AbortSignal): Promise<TripDetail> {
    return requestJson<TripDetail>(`/trips/${encodeURIComponent(tripId)}`, { signal });
}

export function getAvailability(tripId: string, signal?: AbortSignal): Promise<TripAvailability> {
    return requestJson<TripAvailability>(`/trips/${encodeURIComponent(tripId)}/availability`, { signal });
}

/** 201 and 202 are both successes that carry a purchase; declines and expiries arrive as ApiError. */
export async function createPurchase(
    body: CreatePurchaseBody,
    idempotencyKey: string,
    signal?: AbortSignal,
): Promise<CreatePurchaseResult> {
    const response = await send('/purchases', { method: 'POST', body, idempotencyKey, signal });
    return {
        status: response.status === 202 ? 202 : 201,
        purchase: (await response.json()) as Purchase,
        replayed: response.headers.get(IDEMPOTENT_REPLAYED_HEADER) === 'true',
    };
}

export function lookupPurchase(body: LookupPurchaseBody, signal?: AbortSignal): Promise<Purchase> {
    return requestJson<Purchase>('/purchases/lookup', { method: 'POST', body, signal });
}

/** 201 and 202 carry the sale and, for 202, the `Location` to poll; declines and expiries arrive as ApiError. */
export async function createPosPurchase(
    body: CreatePosPurchaseBody,
    idempotencyKey: string,
    posKey: string,
    signal?: AbortSignal,
): Promise<CreatePosPurchaseResult> {
    const response = await send('/pos/purchases', { method: 'POST', body, idempotencyKey, posKey, signal });
    return {
        status: response.status === 202 ? 202 : 201,
        purchase: (await response.json()) as PosPurchase,
        replayed: response.headers.get(IDEMPOTENT_REPLAYED_HEADER) === 'true',
        location: response.headers.get(LOCATION_HEADER) ?? undefined,
    };
}

/** Reads a sale at a path relative to the API prefix, e.g. the `Location` of a 202. */
export function getPosPurchaseAt(path: string, posKey: string, signal?: AbortSignal): Promise<PosPurchase> {
    return requestJson<PosPurchase>(path, { posKey, signal });
}

export function getPosPurchase(folio: string, posKey: string, signal?: AbortSignal): Promise<PosPurchase> {
    return getPosPurchaseAt(`/pos/purchases/${encodeURIComponent(folio)}`, posKey, signal);
}
