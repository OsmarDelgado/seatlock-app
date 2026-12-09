import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { ApiError, createPosPurchase } from '../api/client';
import type { TripDetail } from '../api/types';
import {
    clampQuantities,
    errorMessages,
    orderLines,
    orderTotalCents,
    type CheckoutErrors,
    type Quantities,
} from '../checkout/cart';
import { MAX_BUYER_EMAIL_LENGTH, MAX_BUYER_NAME_LENGTH } from '../checkout/checkout-limits';
import { keyForAttempt, type IdempotencyAttempt } from '../checkout/idempotency-attempt';
import { OrderSummary } from '../checkout/OrderSummary';
import { PaymentFieldset } from '../checkout/PaymentFieldset';
import { DEFAULT_PAYMENT_TOKEN } from '../checkout/payment-options';
import { SalesClosedNotice } from '../checkout/SalesClosedNotice';
import { TierPicker } from '../checkout/TierPicker';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { Notice } from '../components/Notice';
import { describeError } from '../lib/error-messages';
import { readText } from '../lib/form-data';
import { wait } from '../lib/wait';
import { submitPosSale } from './pos-purchase-attempt';
import { toCreatePosPurchaseBody, validatePosSale } from './pos-sale';
import type { PosSaleResult } from './pos-session';

interface PosSaleFormProps {
    trip: TripDetail;
    posKey: string;
    /** Rendered above the form cards, in the main column. */
    header: ReactNode;
    /** Asks the page to load the trip again, e.g. after the seats ran out. */
    onAvailabilityStale: () => void;
    onFinished: (result: PosSaleResult) => void;
    /** The API refused the cashier key during the sale. */
    onKeyRejected: (error: unknown) => void;
}

const DECLINED = new ApiError({ status: 402, code: 'PAYMENT_DECLINED' });
const NO_CAPACITY = new ApiError({ status: 409, code: 'INSUFFICIENT_CAPACITY' });

/** The counter sale: tickets, an optional buyer and the sandbox payment, sold with one stable Idempotency-Key. */
export function PosSaleForm({
    trip,
    posKey,
    header,
    onAvailabilityStale,
    onFinished,
    onKeyRejected,
}: PosSaleFormProps) {
    const [picked, setPicked] = useState<Quantities>({});
    const [paymentToken, setPaymentToken] = useState(DEFAULT_PAYMENT_TOKEN);
    const [errors, setErrors] = useState<CheckoutErrors>({});
    const [failure, setFailure] = useState<unknown>(undefined);
    const [submitting, setSubmitting] = useState(false);
    const [alertVersion, setAlertVersion] = useState(0);
    const attempt = useRef<IdempotencyAttempt | undefined>(undefined);
    const inFlight = useRef(false);
    const alertRef = useRef<HTMLDivElement>(null);

    const quantities = clampQuantities(trip.tiers, picked);
    const lines = orderLines(trip.tiers, quantities);
    const totalCents = orderTotalCents(trip.tiers, quantities);
    const currency = trip.tiers[0]?.currency ?? 'MXN';
    const formDisabled = !trip.salesOpen || submitting;

    useEffect(() => {
        if (alertVersion > 0) {
            alertRef.current?.focus();
        }
    }, [alertVersion]);

    const showAlert = () => {
        setAlertVersion((version) => version + 1);
    };

    const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (inFlight.current || !trip.salesOpen) {
            return;
        }
        const data = new FormData(event.currentTarget);
        const name = readText(data, 'name');
        const email = readText(data, 'email');
        const found = validatePosSale({ quantities, name, email });
        setErrors(found);
        setFailure(undefined);
        if (errorMessages(found).length > 0) {
            showAlert();
            return;
        }

        const body = toCreatePosPurchaseBody({ tripId: trip.id, quantities, name, email, paymentToken });
        attempt.current = keyForAttempt(attempt.current, body, () => crypto.randomUUID());
        inFlight.current = true;
        setSubmitting(true);
        const outcome = await submitPosSale({
            body,
            key: attempt.current.key,
            send: (payload, idempotencyKey) => createPosPurchase(payload, idempotencyKey, posKey),
            wait,
        });
        inFlight.current = false;
        setSubmitting(false);

        switch (outcome.kind) {
            case 'confirmed':
            case 'pending':
            case 'expired':
                onFinished(outcome);
                return;
            case 'key-rejected':
                onKeyRejected(outcome.error);
                return;
            case 'declined':
                setFailure(DECLINED);
                break;
            case 'capacity':
                setFailure(NO_CAPACITY);
                onAvailabilityStale();
                break;
            case 'failed':
                setFailure(outcome.error);
                break;
        }
        showAlert();
    };

    const hasErrors = errorMessages(errors).length > 0;

    return (
        <form
            className="checkout"
            noValidate
            aria-busy={submitting}
            onSubmit={(event) => {
                void handleSubmit(event);
            }}
        >
            <div className="checkout__main">
                {header}

                <SalesClosedNotice trip={trip} />

                {hasErrors && (
                    <Notice tone="error" role="alert" focusable ref={alertRef}>
                        <p>Please fix the following before selling:</p>
                        <ul>
                            {errorMessages(errors).map((message) => (
                                <li key={message}>{message}</li>
                            ))}
                        </ul>
                    </Notice>
                )}
                {failure !== undefined && !hasErrors && (
                    <>
                        <ErrorNotice error={failure} ref={alertRef} />
                        {describeError(failure).retryable && (
                            <p className="muted">Trying again is safe: the customer will not be charged twice.</p>
                        )}
                    </>
                )}

                <TierPicker
                    tiers={trip.tiers}
                    quantities={quantities}
                    disabled={formDisabled}
                    onChange={(tierCode, value) => {
                        setPicked({ ...quantities, [tierCode]: value });
                    }}
                />

                <fieldset className="card" disabled={formDisabled}>
                    <legend>Buyer (optional)</legend>
                    <p className="muted checkout__note">
                        Leave both fields empty for an anonymous sale, or fill in both to record the buyer.
                    </p>
                    <div className="field-row">
                        <Field label="Full name" error={errors.name}>
                            {(control) => (
                                <input {...control} name="name" autoComplete="off" maxLength={MAX_BUYER_NAME_LENGTH} />
                            )}
                        </Field>
                        <Field label="Email" error={errors.email}>
                            {(control) => (
                                <input
                                    {...control}
                                    name="email"
                                    type="email"
                                    autoComplete="off"
                                    maxLength={MAX_BUYER_EMAIL_LENGTH}
                                />
                            )}
                        </Field>
                    </div>
                </fieldset>

                <PaymentFieldset token={paymentToken} disabled={formDisabled} onChange={setPaymentToken} />
            </div>

            <OrderSummary
                lines={lines}
                totalCents={totalCents}
                currency={currency}
                submitting={submitting}
                disabled={formDisabled}
                submitLabel="Sell tickets"
                busyLabel="Processing…"
            />
        </form>
    );
}
