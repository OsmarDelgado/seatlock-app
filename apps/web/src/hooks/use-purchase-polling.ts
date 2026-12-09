import { lookupPurchase } from '../api/client';
import { wait } from '../lib/wait';
import { pollPurchase, type PollOutcome } from '../purchases/poll-purchase';
import { usePolling, type Polling } from './use-polling';

export type FinalPollOutcome = Exclude<PollOutcome, { kind: 'aborted' }>;

/** Polls a pending web purchase while the component is mounted; leaving the page aborts it. */
export function usePurchasePolling(folio: string, email: string): Polling<FinalPollOutcome> {
    return usePolling(`${folio}\n${email}`, async (signal, onProgress) => {
        const outcome = await pollPurchase({ folio, email, lookup: lookupPurchase, wait, signal, onProgress });
        return outcome.kind === 'aborted' ? undefined : outcome;
    });
}
