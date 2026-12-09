import { wait } from '../lib/wait';
import { pollPosPurchase, type PosPollOutcome } from '../pos/pos-poll';
import { usePolling, type Polling } from './use-polling';

export type FinalPosPollOutcome = Exclude<PosPollOutcome, { kind: 'aborted' }>;

/** Polls a pending POS sale at `path` (relative to the API prefix) while mounted; leaving the page aborts it. */
export function usePosSalePolling(path: string, posKey: string): Polling<FinalPosPollOutcome> {
    return usePolling(path, async (signal, onProgress) => {
        const outcome = await pollPosPurchase({ path, key: posKey, wait, signal, onProgress });
        return outcome.kind === 'aborted' ? undefined : outcome;
    });
}
