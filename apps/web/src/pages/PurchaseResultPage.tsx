import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ApiError, lookupPurchase } from '../api/client';
import type { Purchase } from '../api/types';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { PageHeading } from '../components/PageHeading';
import { PurchaseSummary } from '../components/PurchaseSummary';
import { usePurchasePolling, type FinalPollOutcome } from '../hooks/use-purchase-polling';
import { describeError } from '../lib/error-messages';
import { MAX_POLL_CHECKS, settledOutcome } from '../purchases/poll-purchase';
import { expiredReservationMessage, guidanceFor } from '../purchases/purchase-guidance';
import { readResultState } from './purchase-result-state';

const CHECK_LATER_MESSAGE = 'We are confirming your payment; check your folio later.';

function ConfirmedPurchase({ purchase }: { purchase: Purchase }) {
    return (
        <>
            <PageHeading>Purchase confirmed</PageHeading>
            <p className="notice notice--success" role="status">
                Your seats are booked. Keep your folio: you need it, with your email, to find this purchase later.
            </p>
            <PurchaseSummary purchase={purchase} />
            <p>
                <Link to="/">Book another trip</Link>
            </p>
        </>
    );
}

function SettledPurchase({ purchase, heading }: { purchase: Purchase; heading: string }) {
    const guidance = guidanceFor(purchase.status, purchase.folio);
    return (
        <>
            <PageHeading>{heading}</PageHeading>
            <p className={`notice notice--${guidance.tone}`} role={guidance.tone === 'error' ? 'alert' : 'status'}>
                {guidance.message}
            </p>
            <PurchaseSummary purchase={purchase} />
            <p>
                <Link to="/">Search trips</Link>
            </p>
        </>
    );
}

interface CheckNowProps {
    folio: string;
    email: string;
    onSettled: (outcome: FinalPollOutcome) => void;
}

/** One more lookup on demand, after the automatic polling has stopped. */
function CheckNow({ folio, email, onSettled }: CheckNowProps) {
    const [busy, setBusy] = useState(false);
    const [stillPending, setStillPending] = useState(false);
    const [failure, setFailure] = useState<unknown>(undefined);

    const check = async () => {
        setBusy(true);
        setStillPending(false);
        setFailure(undefined);
        try {
            const outcome = settledOutcome(await lookupPurchase({ folio, email }));
            if (outcome === undefined || outcome.kind === 'aborted') {
                setStillPending(true);
            } else {
                onSettled(outcome);
            }
        } catch (error) {
            setFailure(error);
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
                    void check();
                }}
            >
                {busy ? 'Checking…' : 'Check now'}
            </button>
            <div aria-live="polite">
                {stillPending && <p className="muted">Still confirming. Please check again in a moment.</p>}
            </div>
            {failure !== undefined && <ErrorNotice error={failure} />}
        </>
    );
}

function CheckLater({ folio, email, onSettled, rateLimitedCopy }: CheckNowProps & { rateLimitedCopy?: string }) {
    return (
        <>
            <PageHeading>Payment still pending</PageHeading>
            <div className="notice notice--info" role="status">
                <p>{CHECK_LATER_MESSAGE}</p>
                {rateLimitedCopy !== undefined && <p>{rateLimitedCopy}</p>}
                <p>
                    Folio <strong>{folio}</strong>
                </p>
                <CheckNow folio={folio} email={email} onSettled={onSettled} />
            </div>
            <p>
                <Link to={`/lookup?folio=${encodeURIComponent(folio)}`}>Check this folio later</Link>
            </p>
        </>
    );
}

function PendingPurchase({ purchase, email }: { purchase: Purchase; email: string }) {
    const { state, settle } = usePurchasePolling(purchase.folio, email);

    if (state.phase === 'polling') {
        return (
            <>
                <PageHeading>Confirming your payment</PageHeading>
                <p className="notice notice--info" role="status" aria-live="polite">
                    Confirming your payment… check {state.check} of {MAX_POLL_CHECKS}
                </p>
                <p className="muted">
                    Your seats are held while we wait for the payment provider. Folio <strong>{purchase.folio}</strong>.
                </p>
            </>
        );
    }

    const { outcome } = state;
    switch (outcome.kind) {
        case 'confirmed':
            return <ConfirmedPurchase purchase={outcome.purchase} />;
        case 'failed':
            return <SettledPurchase purchase={outcome.purchase} heading="Payment not completed" />;
        case 'expired':
            return <SettledPurchase purchase={outcome.purchase} heading="Reservation expired" />;
        case 'rate-limited':
            return (
                <CheckLater
                    folio={purchase.folio}
                    email={email}
                    onSettled={settle}
                    rateLimitedCopy={
                        describeError(
                            new ApiError({
                                status: 429,
                                code: 'RATE_LIMITED',
                                retryAfterSeconds: outcome.retryAfterSeconds,
                            }),
                        ).message
                    }
                />
            );
        case 'gave-up':
            return <CheckLater folio={purchase.folio} email={email} onSettled={settle} />;
    }
}

function ExpiredReservation({ folio }: { folio: string }) {
    return (
        <>
            <PageHeading>Reservation expired</PageHeading>
            <p className="notice notice--error" role="alert">
                {expiredReservationMessage(folio)}
            </p>
            <p>
                <Link to="/">Search trips</Link>
            </p>
        </>
    );
}

export function PurchaseResultPage() {
    const location = useLocation();
    const result = readResultState(location.state);

    switch (result?.outcome) {
        case 'confirmed':
            return <ConfirmedPurchase purchase={result.purchase} />;
        case 'pending':
            return <PendingPurchase purchase={result.purchase} email={result.email} />;
        case 'expired':
            return <ExpiredReservation folio={result.folio} />;
        case undefined:
            return (
                <>
                    <PageHeading>No purchase to show</PageHeading>
                    <EmptyNotice>
                        <p>
                            This page shows the purchase you just made. To see an earlier one, use its folio and email.
                        </p>
                        <Link to="/lookup">Find my purchase</Link>
                    </EmptyNotice>
                </>
            );
    }
}
