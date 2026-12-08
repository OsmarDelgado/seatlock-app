import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Short and log-safe: no spaces, no control characters, nothing that could forge a header or a log line. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Ids are keyed by the request object itself, so nothing is attached to adapter-specific request types. */
const requestIds = new WeakMap<IncomingMessage, string>();

/** Honors the incoming header when it is safe; otherwise generates a new id. */
export function resolveRequestId(header: string | string[] | undefined): string {
    if (typeof header === 'string' && SAFE_REQUEST_ID.test(header)) {
        return header;
    }
    return randomUUID();
}

/**
 * Returns the id of this request, assigning it (and the response header) on first use.
 * The error filter calls it too, for requests rejected before the middleware ran (e.g. a body that is too large).
 */
export function ensureRequestId(request: IncomingMessage, response: ServerResponse): string {
    const existing = requestIds.get(request);
    if (existing !== undefined) {
        return existing;
    }
    const requestId = resolveRequestId(request.headers[REQUEST_ID_HEADER.toLowerCase()]);
    requestIds.set(request, requestId);
    if (!response.headersSent) {
        response.setHeader(REQUEST_ID_HEADER, requestId);
    }
    return requestId;
}

/**
 * Plain middleware typed with node:http only: every Nest HTTP adapter based on node:http
 * (NodeAdapter, ExpressAdapter) passes IncomingMessage/ServerResponse subclasses.
 */
export function requestIdMiddleware(request: IncomingMessage, response: ServerResponse, next: () => void): void {
    ensureRequestId(request, response);
    next();
}
