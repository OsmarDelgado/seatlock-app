import { useEffect, useEffectEvent, useState } from 'react';

export type ResourceState<T> =
    { status: 'loading' } | { status: 'success'; data: T } | { status: 'error'; error: unknown };

interface Settled<T> {
    key: string;
    state: ResourceState<T>;
}

interface ApiResource<T> {
    state: ResourceState<T>;
    /** Loads again. Data already on screen stays visible until the new answer arrives. */
    reload: () => void;
}

/**
 * Loads one resource and exposes loading, success and error states.
 * `key` identifies the request (its parameters): a new key starts a fresh load and aborts the previous one.
 */
export function useApiResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>): ApiResource<T> {
    const [settled, setSettled] = useState<Settled<T> | undefined>(undefined);
    const [attempt, setAttempt] = useState(0);
    const run = useEffectEvent(load);

    useEffect(() => {
        const controller = new AbortController();
        run(controller.signal)
            .then((data) => {
                setSettled({ key, state: { status: 'success', data } });
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    setSettled({ key, state: { status: 'error', error } });
                }
            });
        return () => {
            controller.abort();
        };
    }, [key, attempt]);

    const reload = () => {
        setSettled((current) => (current?.state.status === 'success' ? current : undefined));
        setAttempt((count) => count + 1);
    };

    const state: ResourceState<T> = settled?.key === key ? settled.state : { status: 'loading' };
    return { state, reload };
}
