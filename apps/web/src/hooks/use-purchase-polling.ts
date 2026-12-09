import { useEffect, useEffectEvent, useState } from 'react';
import { lookupPurchase } from '../api/client';
import { wait } from '../lib/wait';
import { MAX_POLL_CHECKS, pollPurchase, type PollOutcome } from '../purchases/poll-purchase';

export type FinalPollOutcome = Exclude<PollOutcome, { kind: 'aborted' }>;

export type PollingState = { phase: 'polling'; check: number } | { phase: 'done'; outcome: FinalPollOutcome };

interface PurchasePolling {
    state: PollingState;
    /** Replaces the outcome, e.g. when a manual check found the purchase settled. */
    settle: (outcome: FinalPollOutcome) => void;
}

/** Polls a pending purchase while the component is mounted; leaving the page aborts it. */
export function usePurchasePolling(folio: string, email: string): PurchasePolling {
    const [state, setState] = useState<PollingState>({ phase: 'polling', check: 1 });
    const start = useEffectEvent((signal: AbortSignal) =>
        pollPurchase({
            folio,
            email,
            lookup: lookupPurchase,
            wait,
            signal,
            onProgress: (check) => {
                setState({ phase: 'polling', check: Math.min(check, MAX_POLL_CHECKS) });
            },
        }),
    );

    useEffect(() => {
        const controller = new AbortController();
        void start(controller.signal).then((outcome) => {
            if (outcome.kind !== 'aborted') {
                setState({ phase: 'done', outcome });
            }
        });
        return () => {
            controller.abort();
        };
    }, [folio, email]);

    return {
        state,
        settle: (outcome) => {
            setState({ phase: 'done', outcome });
        },
    };
}
