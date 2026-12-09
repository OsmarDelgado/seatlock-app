import { useState } from 'react';
import type { Purchase } from '../api/types';
import { settledOutcome, type PollOutcome } from '../purchases/poll-purchase';
import { ErrorNotice } from './ErrorNotice';

interface CheckNowProps<P extends Purchase> {
    /** Reads the purchase once more. */
    check: () => Promise<P>;
    /** Called when the purchase turned out to have left PENDING_PAYMENT. */
    onSettled: (outcome: Exclude<PollOutcome<P>, { kind: 'aborted' }>) => void;
    /** Called with whatever made the read fail, in addition to showing it. */
    onFailure?: (error: unknown) => void;
}

/** One more read on demand, after the automatic polling has stopped. */
export function CheckNow<P extends Purchase>({ check, onSettled, onFailure }: CheckNowProps<P>) {
    const [busy, setBusy] = useState(false);
    const [stillPending, setStillPending] = useState(false);
    const [failure, setFailure] = useState<unknown>(undefined);

    const run = async () => {
        setBusy(true);
        setStillPending(false);
        setFailure(undefined);
        try {
            const outcome = settledOutcome(await check());
            if (outcome === undefined || outcome.kind === 'aborted') {
                setStillPending(true);
            } else {
                onSettled(outcome);
            }
        } catch (error) {
            setFailure(error);
            onFailure?.(error);
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button
                type="button"
                className="button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => {
                    void run();
                }}
            >
                {busy ? 'Checking…' : 'Check now'}
            </button>
            <div aria-live="polite">{stillPending && <p>Still confirming. Please check again in a moment.</p>}</div>
            {failure !== undefined && <ErrorNotice error={failure} />}
        </>
    );
}
