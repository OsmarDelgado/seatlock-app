import type { IncomingMessage } from 'node:http';

/** The cashier a POS request was authenticated as. Holds neither the API key nor its hash. */
export interface AuthenticatedCashier {
    id: string;
    name: string;
}

/** Keyed by the request object itself, so nothing is added to adapter-specific request types. */
const cashiers = new WeakMap<IncomingMessage, AuthenticatedCashier>();

export function attachAuthenticatedCashier(request: IncomingMessage, cashier: AuthenticatedCashier): void {
    cashiers.set(request, cashier);
}

export function getAuthenticatedCashier(request: IncomingMessage): AuthenticatedCashier | undefined {
    return cashiers.get(request);
}
