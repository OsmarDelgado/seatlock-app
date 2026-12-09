import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { PageHeading } from '../components/PageHeading';
import { readText } from '../lib/form-data';
import { verifyPosKey } from './pos-key';

/** Real keys are far shorter; the API refuses anything longer than this anyway. */
const MAX_KEY_LENGTH = 256;

interface PosKeyFormProps {
    /** Why the previous key stopped working, when the cashier comes back here in the middle of a shift. */
    rejection?: unknown;
    onAccepted: (posKey: string) => void;
}

/** Asks for the cashier key and checks it with the API. The key is kept in memory only, never displayed back. */
export function PosKeyForm({ rejection, onAccepted }: PosKeyFormProps) {
    const [failure, setFailure] = useState<unknown>(rejection);
    const [fieldError, setFieldError] = useState<string | undefined>(undefined);
    const [checking, setChecking] = useState(false);
    const [alertVersion, setAlertVersion] = useState(0);
    const alertRef = useRef<HTMLDivElement>(null);
    /** The key being retried after a failure that may pass (rate limit, server error, no network). */
    const [lastKey, setLastKey] = useState('');
    const controller = useRef<AbortController | undefined>(undefined);

    useEffect(
        () => () => {
            controller.current?.abort();
        },
        [],
    );

    useEffect(() => {
        if (alertVersion > 0) {
            alertRef.current?.focus();
        }
    }, [alertVersion]);

    const verify = async (posKey: string) => {
        controller.current?.abort();
        const current = new AbortController();
        controller.current = current;
        setLastKey(posKey);
        setChecking(true);
        setFailure(undefined);
        const result = await verifyPosKey(posKey, current.signal);
        if (current.signal.aborted) {
            return;
        }
        setChecking(false);
        if (result.kind === 'valid') {
            setLastKey('');
            onAccepted(posKey);
            return;
        }
        setFailure(result.error);
        setAlertVersion((version) => version + 1);
    };

    const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (checking) {
            return;
        }
        const posKey = readText(new FormData(event.currentTarget), 'cashierKey');
        if (posKey === '') {
            setFieldError('Enter your cashier key.');
            return;
        }
        setFieldError(undefined);
        void verify(posKey);
    };

    return (
        <section className="card pos-key">
            <PageHeading>Cashier sign-in</PageHeading>
            <p className="lead">
                Enter your cashier key to start selling. It is kept only in this tab&apos;s memory: reloading the page
                or signing out clears it.
            </p>
            {failure !== undefined && (
                <ErrorNotice
                    error={failure}
                    ref={alertRef}
                    onRetry={() => {
                        void verify(lastKey);
                    }}
                />
            )}
            <form className="pos-key__form" noValidate aria-busy={checking} onSubmit={handleSubmit}>
                <Field label="Cashier key" error={fieldError}>
                    {(control) => (
                        <input
                            {...control}
                            name="cashierKey"
                            type="password"
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            maxLength={MAX_KEY_LENGTH}
                            disabled={checking}
                        />
                    )}
                </Field>
                <button type="submit" className="button" disabled={checking} aria-busy={checking}>
                    {checking ? 'Checking…' : 'Continue'}
                </button>
            </form>
        </section>
    );
}
