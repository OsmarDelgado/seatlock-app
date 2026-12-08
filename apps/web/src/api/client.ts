import type { HealthResponse } from './types';

const API_BASE = '/api';

export class ApiError extends Error {
    constructor(readonly status: number) {
        super(`Request failed with status ${status}`);
        this.name = 'ApiError';
    }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${API_BASE}${path}`, {
        headers: { Accept: 'application/json' },
        signal,
    });
    if (!response.ok) {
        throw new ApiError(response.status);
    }
    return (await response.json()) as T;
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
    return getJson<HealthResponse>('/health', signal);
}
