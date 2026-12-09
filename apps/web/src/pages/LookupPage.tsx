import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useSearchParams } from 'react-router';
import { lookupPurchase } from '../api/client';
import type { Purchase } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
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
        <section aria-label="Purchase found">
            <p className={`notice notice--${guidance.tone}`}>{guidance.message}</p>
            {guidance.canCheckAgain && (
                <p>
                    <button type="button" className="button" onClick={onCheckAgain}>
                        Check again
                    </button>
                </p>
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
            <PageHeading>Find my purchase</PageHeading>
            <p className="muted">Enter the folio you received and the email used for the purchase.</p>
            <form
                key={prefill}
                className="lookup-form"
                noValidate
                aria-busy={loading}
                onSubmit={handleSubmit}
                onChange={handleChange}
            >
                <Field label="Folio" hint="Looks like SLK-7K3M-Q9XD-2HPA" error={errors.folio}>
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
                <Field label="Email" error={errors.email}>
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
                <button type="submit" className="button" disabled={loading}>
                    {loading ? 'Searching…' : 'Find purchase'}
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
