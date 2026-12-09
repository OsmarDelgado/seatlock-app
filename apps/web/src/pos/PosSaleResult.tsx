import { useEffect, useEffectEvent } from 'react';
import { ApiError, getPosPurchaseAt } from '../api/client';
import type { PosPurchase } from '../api/types';
import { CheckNow } from '../components/CheckNow';
import { Notice } from '../components/Notice';
import { PageHeading } from '../components/PageHeading';
import { PurchaseSummary } from '../components/PurchaseSummary';
import { usePosSalePolling, type FinalPosPollOutcome } from '../hooks/use-pos-sale-polling';
import { describeError } from '../lib/error-messages';
import { MAX_POLL_CHECKS } from '../purchases/poll-purchase';
import { isKeyRejection } from './pos-key';
import type { PosSaleResult as SaleResult } from './pos-session';

interface PosSaleResultProps {
    result: SaleResult;
    posKey: string;
    onNewSale: () => void;
    /** The API refused the cashier key while the sale was being followed. */
    onKeyRejected: (error: unknown) => void;
}

function NewSaleButton({ onNewSale }: { onNewSale: () => void }) {
    return (
        <button type="button" className="button page-action" onClick={onNewSale}>
            New sale
        </button>
    );
}

function buyerLine(purchase: PosPurchase): string {
    if (purchase.buyer === null) {
        return 'Anonymous sale: no buyer details were recorded.';
    }
    return `Buyer: ${[purchase.buyer.name, purchase.buyer.email].filter(Boolean).join(' · ')}`;
}

function ConfirmedSale({ purchase, onNewSale }: { purchase: PosPurchase; onNewSale: () => void }) {
    return (
        <>
            <PageHeading>Sale completed</PageHeading>
            <Notice tone="success" banner role="status" title="Tickets sold">
                <p>{buyerLine(purchase)}</p>
                <p>Sold by {purchase.cashier.name}. Hand the ticket codes below to the customer.</p>
            </Notice>
            <PurchaseSummary purchase={purchase} />
            <NewSaleButton onNewSale={onNewSale} />
        </>
    );
}

function UnsettledSale({
    purchase,
    heading,
    message,
    onNewSale,
}: {
    purchase: PosPurchase;
    heading: string;
    message: string;
    onNewSale: () => void;
}) {
    return (
        <>
            <PageHeading>{heading}</PageHeading>
            <Notice tone="warning" banner role="alert">
                <p>{message}</p>
            </Notice>
            <PurchaseSummary purchase={purchase} />
            <NewSaleButton onNewSale={onNewSale} />
        </>
    );
}

function expiredMessage(folio: string): string {
    return `The reservation expired before the payment was confirmed. If the customer was charged, keep the folio (${folio}) to get a refund.`;
}

interface CheckLaterProps {
    purchase: PosPurchase;
    path: string;
    posKey: string;
    rateLimitedCopy?: string;
    onSettled: (outcome: FinalPosPollOutcome) => void;
    onKeyRejected: (error: unknown) => void;
    onNewSale: () => void;
}

function CheckLater({ purchase, path, posKey, rateLimitedCopy, onSettled, onKeyRejected, onNewSale }: CheckLaterProps) {
    return (
        <>
            <PageHeading>Payment still pending</PageHeading>
            <Notice tone="warning" banner role="status">
                <p>We are still confirming the payment; check this folio again in a moment.</p>
                {rateLimitedCopy !== undefined && <p>{rateLimitedCopy}</p>}
                <p>
                    Folio <strong className="folio">{purchase.folio}</strong>
                </p>
                <CheckNow
                    check={() => getPosPurchaseAt(path, posKey)}
                    onSettled={onSettled}
                    onFailure={(error) => {
                        if (isKeyRejection(error)) {
                            onKeyRejected(error);
                        }
                    }}
                />
            </Notice>
            <NewSaleButton onNewSale={onNewSale} />
        </>
    );
}

function PendingSale({
    purchase,
    pollPath,
    posKey,
    onNewSale,
    onKeyRejected,
}: {
    purchase: PosPurchase;
    pollPath: string;
    posKey: string;
    onNewSale: () => void;
    onKeyRejected: (error: unknown) => void;
}) {
    const { state, settle } = usePosSalePolling(pollPath, posKey);
    const rejectKey = useEffectEvent(onKeyRejected);
    const rejection = state.phase === 'done' && state.outcome.kind === 'key-rejected' ? state.outcome.error : undefined;

    useEffect(() => {
        if (rejection !== undefined) {
            rejectKey(rejection);
        }
    }, [rejection]);

    if (state.phase === 'polling') {
        return (
            <>
                <PageHeading>Confirming the payment</PageHeading>
                <Notice tone="info" banner role="status">
                    <p>
                        Confirming the payment… check {state.check} of {MAX_POLL_CHECKS}
                    </p>
                    <p>
                        The seats are held while the payment provider answers. Folio{' '}
                        <strong className="folio">{purchase.folio}</strong>.
                    </p>
                </Notice>
            </>
        );
    }

    const { outcome } = state;
    switch (outcome.kind) {
        case 'confirmed':
            return <ConfirmedSale purchase={outcome.purchase} onNewSale={onNewSale} />;
        case 'failed':
            return (
                <UnsettledSale
                    purchase={outcome.purchase}
                    heading="Payment not completed"
                    message="The payment was not completed. The customer was not charged and the seats were released."
                    onNewSale={onNewSale}
                />
            );
        case 'expired':
            return (
                <UnsettledSale
                    purchase={outcome.purchase}
                    heading="Reservation expired"
                    message={expiredMessage(outcome.purchase.folio)}
                    onNewSale={onNewSale}
                />
            );
        case 'rate-limited':
            return (
                <CheckLater
                    purchase={purchase}
                    path={pollPath}
                    posKey={posKey}
                    rateLimitedCopy={
                        describeError(
                            new ApiError({
                                status: 429,
                                code: 'RATE_LIMITED',
                                retryAfterSeconds: outcome.retryAfterSeconds,
                            }),
                        ).message
                    }
                    onSettled={settle}
                    onKeyRejected={onKeyRejected}
                    onNewSale={onNewSale}
                />
            );
        case 'gave-up':
            return (
                <CheckLater
                    purchase={purchase}
                    path={pollPath}
                    posKey={posKey}
                    onSettled={settle}
                    onKeyRejected={onKeyRejected}
                    onNewSale={onNewSale}
                />
            );
        case 'key-rejected':
            // The effect above has already sent the cashier back to the key step.
            return null;
    }
}

function ExpiredSale({ folio, onNewSale }: { folio: string; onNewSale: () => void }) {
    return (
        <>
            <PageHeading>Reservation expired</PageHeading>
            <Notice tone="warning" banner role="alert">
                <p>{expiredMessage(folio)}</p>
            </Notice>
            <NewSaleButton onNewSale={onNewSale} />
        </>
    );
}

/** The outcome of a sale: tickets for a confirmed one, polling for one whose payment is still unknown. */
export function PosSaleResult({ result, posKey, onNewSale, onKeyRejected }: PosSaleResultProps) {
    switch (result.kind) {
        case 'confirmed':
            return <ConfirmedSale purchase={result.purchase} onNewSale={onNewSale} />;
        case 'pending':
            return (
                <PendingSale
                    purchase={result.purchase}
                    pollPath={result.pollPath}
                    posKey={posKey}
                    onNewSale={onNewSale}
                    onKeyRejected={onKeyRejected}
                />
            );
        case 'expired':
            return <ExpiredSale folio={result.folio} onNewSale={onNewSale} />;
    }
}
