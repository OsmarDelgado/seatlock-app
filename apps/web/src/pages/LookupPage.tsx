import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { lookupPurchase } from '../api/client';
import type { Purchase } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { GuidanceNotice } from '../components/GuidanceNotice';
import { Field } from '../components/Field';
import { PageHeading } from '../components/PageHeading';
import { PurchaseSummary } from '../components/PurchaseSummary';
import { MAX_BUYER_EMAIL_LENGTH } from '../checkout/checkout-limits';
import { readText } from '../lib/form-data';
import { guidanceFor } from '../purchases/purchase-guidance';
import {
    normalizeFolioInput,
    readFolioParam,
    validateLookupForm,
    type LookupFormErrors,
} from '../purchases/lookup-form';

type LookupState =
    | { phase: 'idle' }
    | { phase: 'loading' }
    | { phase: 'found'; purchase: Purchase }
    | { phase: 'failed'; error: unknown };

const FOLIO_MAX_LENGTH = 40;

function FoundPurchase({ purchase, onCheckAgain }: { purchase: Purchase; onCheckAgain: () => void }) {
    const guidance = guidanceFor(purchase.status, purchase.folio);
    return (
        <section aria-label="Purchase found" className="stack">
            <GuidanceNotice purchase={purchase} />
            {guidance.canCheckAgain && (
                <button type="button" className="button page-action" onClick={onCheckAgain}>
                    Check again
                </button>
            )}
            <PurchaseSummary purchase={purchase} />
        </section>
    );
}

export function LookupPage() {
    const [searchParams] = useSearchParams();
    const [errors, setErrors] = useState<LookupFormErrors>({});
    const [state, setState] = useState<LookupState>({ phase: 'idle' });
    const [alertVersion, setAlertVersion] = useState(0);
    const alertRef = useRef<HTMLDivElement>(null);
    const request = useRef<AbortController | undefined>(undefined);
    const lastQuery = useRef<{ folio: string; email: string } | undefined>(undefined);
    const prefill = readFolioParam(searchParams);

    useEffect(() => {
        if (alertVersion > 0) {
            alertRef.current?.focus();
        }
    }, [alertVersion]);

    useEffect(
        () => () => {
            request.current?.abort();
        },
        [],
    );

    const run = async (query: { folio: string; email: string }) => {
        request.current?.abort();
        const controller = new AbortController();
        request.current = controller;
        lastQuery.current = query;
        setState({ phase: 'loading' });
        try {
            const purchase = await lookupPurchase(query, controller.signal);
            setState({ phase: 'found', purchase });
        } catch (error) {
            if (!controller.signal.aborted) {
                setState({ phase: 'failed', error });
                setAlertVersion((version) => version + 1);
            }
        }
    };

    const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values = { folio: readText(data, 'folio'), email: readText(data, 'email') };
        const found = validateLookupForm(values);
        setErrors(found);
        if (Object.keys(found).length > 0) {
            setState({ phase: 'idle' });
            return;
        }
        void run({ folio: normalizeFolioInput(values.folio), email: values.email });
    };

    /** Whatever was found belongs to the previous inputs: drop it as soon as they change. */
    const handleChange = () => {
        request.current?.abort();
        setState((current) => (current.phase === 'idle' ? current : { phase: 'idle' }));
    };

    const loading = state.phase === 'loading';

    return (
        <>
            <div className="page-header">
                <PageHeading>Find my purchase</PageHeading>
                <p className="lead">
                    Enter your folio and the email you bought with to see your tickets and payment status.
                </p>
            </div>
            <form
                key={prefill}
                className="card form-row form-row--lookup"
                noValidate
                aria-busy={loading}
                onSubmit={handleSubmit}
                onChange={handleChange}
            >
                <Field
                    label="Folio"
                    hint="The folio from your confirmation, for example SLK-7K3M-Q9XD-2HPA"
                    error={errors.folio}
                >
                    {(control) => (
                        <input
                            {...control}
                            name="folio"
                            defaultValue={prefill}
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            maxLength={FOLIO_MAX_LENGTH}
                        />
                    )}
                </Field>
                <Field label="Email" hint="Use the email you bought with" error={errors.email}>
                    {(control) => (
                        <input
                            {...control}
                            name="email"
                            type="email"
                            autoComplete="email"
                            maxLength={MAX_BUYER_EMAIL_LENGTH}
                        />
                    )}
                </Field>
                <button type="submit" className="button form-row__submit" disabled={loading} aria-busy={loading}>
                    {loading ? 'Looking up…' : 'Look up purchase'}
                </button>
            </form>

            <div aria-live="polite">
                {state.phase === 'failed' && (
                    <ErrorNotice
                        error={state.error}
                        onRetry={() => {
                            if (lastQuery.current !== undefined) {
                                void run(lastQuery.current);
                            }
                        }}
                        ref={alertRef}
                    />
                )}
                {state.phase === 'found' && (
                    <FoundPurchase
                        purchase={state.purchase}
                        onCheckAgain={() => {
                            if (lastQuery.current !== undefined) {
                                void run(lastQuery.current);
                            }
                        }}
                    />
                )}
            </div>
        </>
    );
}
