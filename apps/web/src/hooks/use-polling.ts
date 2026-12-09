import { useEffect, useEffectEvent, useState } from 'react';
import { MAX_POLL_CHECKS } from '../purchases/poll-purchase';

export type PollingState<O> = { phase: 'polling'; check: number } | { phase: 'done'; outcome: O };

export interface Polling<O> {
    state: PollingState<O>;
    /** Replaces the outcome, e.g. when a manual check found the purchase settled. */
    settle: (outcome: O) => void;
}

/**
 * Runs `poll` while the component is mounted and exposes its progress and outcome. `identity` names what is
 * polled: a new identity starts over, and leaving the page aborts the poll. `poll` resolves with `undefined`
 * when it was aborted.
 */
export function usePolling<O>(
    identity: string,
    poll: (signal: AbortSignal, onProgress: (check: number) => void) => Promise<O | undefined>,
): Polling<O> {
    const [state, setState] = useState<PollingState<O>>({ phase: 'polling', check: 1 });
    const start = useEffectEvent((signal: AbortSignal) =>
        poll(signal, (check) => {
            setState({ phase: 'polling', check: Math.min(check, MAX_POLL_CHECKS) });
        }),
    );

    useEffect(() => {
        const controller = new AbortController();
        void start(controller.signal).then((outcome) => {
            if (outcome !== undefined) {
                setState({ phase: 'done', outcome });
            }
        });
        return () => {
            controller.abort();
        };
    }, [identity]);

    return {
        state,
        settle: (outcome) => {
            setState({ phase: 'done', outcome });
        },
    };
}
