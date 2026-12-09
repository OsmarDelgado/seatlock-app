import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, createPurchase } from '../api/client';
import type { TripDetail } from '../api/types';
import { Badge } from '../components/Badge';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { Money } from '../components/Money';
import { Notice } from '../components/Notice';
import { describeError } from '../lib/error-messages';
import { readText } from '../lib/form-data';
import { seatAvailability } from '../lib/seat-availability';
import {
    clampQuantities,
    errorMessages,
    maxQuantityFor,
    orderLines,
    orderTotalCents,
    validateCheckout,
    type CheckoutErrors,
    type Quantities,
} from './cart';
import { MAX_BUYER_EMAIL_LENGTH, MAX_BUYER_NAME_LENGTH, MAX_TICKETS_PER_PURCHASE } from './checkout-limits';
import { keyForAttempt, toCreatePurchaseBody, type IdempotencyAttempt } from './idempotency-attempt';
import { DEFAULT_PAYMENT_TOKEN, PAYMENT_OPTIONS } from './payment-options';
import { submitPurchase } from './purchase-attempt';
import { QuantityStepper } from './QuantityStepper';

interface CheckoutFormProps {
    trip: TripDetail;
    /** Rendered above the form cards, in the main column. */
    header: ReactNode;
    /** Asks the page to load the trip again, e.g. after the seats ran out. */
    onAvailabilityStale: () => void;
}

const DECLINED = new ApiError({ status: 402, code: 'PAYMENT_DECLINED' });
const NO_CAPACITY = new ApiError({ status: 409, code: 'INSUFFICIENT_CAPACITY' });

function wait(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
    });
}

function closedReason(trip: TripDetail): string {
    return trip.status === 'CANCELLED'
        ? 'This trip was cancelled, so tickets are not on sale.'
        : 'Sales for this trip are closed. Tickets are not on sale any more.';
}

export function CheckoutForm({ trip, header, onAvailabilityStale }: CheckoutFormProps) {
    const navigate = useNavigate();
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
        const found = validateCheckout({ quantities, name, email });
        setErrors(found);
        setFailure(undefined);
        if (errorMessages(found).length > 0) {
            showAlert();
            return;
        }

        const body = toCreatePurchaseBody({ tripId: trip.id, quantities, name, email, paymentToken });
        attempt.current = keyForAttempt(attempt.current, body, () => crypto.randomUUID());
        inFlight.current = true;
        setSubmitting(true);
        const outcome = await submitPurchase({
            body,
            key: attempt.current.key,
            email: body.buyer.email,
            send: (payload, key) => createPurchase(payload, key),
            wait,
        });
        inFlight.current = false;
        setSubmitting(false);

        switch (outcome.kind) {
            case 'navigate':
                // Replace the checkout entry: going back must not offer to submit the same cart again.
                void navigate('/purchases/result', { state: outcome.state, replace: true });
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

                {!trip.salesOpen && (
                    <Notice tone="warning" role="status">
                        <p>{closedReason(trip)}</p>
                    </Notice>
                )}

                {hasErrors && (
                    <Notice tone="error" role="alert" focusable ref={alertRef}>
                        <p>Please fix the following before paying:</p>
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
                            <p className="muted">Trying again is safe: you will not be charged twice.</p>
                        )}
                    </>
                )}

                <fieldset className="card" disabled={formDisabled}>
                    <legend>Tickets</legend>
                    <p className="muted checkout__note">Up to {MAX_TICKETS_PER_PURCHASE} tickets per purchase.</p>
                    <ul className="tier-list">
                        {trip.tiers.map((tier) => {
                            const availability = seatAvailability(tier.available);
                            return (
                                <li key={tier.code} className={tier.available === 0 ? 'tier tier--sold-out' : 'tier'}>
                                    <div className="tier__info">
                                        <p className="tier__name">
                                            {tier.name} <Badge tone={availability.tone}>{availability.label}</Badge>
                                        </p>
                                        <p className="muted">
                                            <Money cents={tier.priceCents} currency={tier.currency} /> per ticket
                                        </p>
                                    </div>
                                    <QuantityStepper
                                        label={tier.name}
                                        value={quantities[tier.code] ?? 0}
                                        max={maxQuantityFor(tier, trip.tiers, quantities)}
                                        disabled={formDisabled || tier.available === 0}
                                        onChange={(value) => {
                                            setPicked({ ...quantities, [tier.code]: value });
                                        }}
                                    />
                                </li>
                            );
                        })}
                    </ul>
                </fieldset>

                <fieldset className="card" disabled={formDisabled}>
                    <legend>Your details</legend>
                    <div className="field-row">
                        <Field label="Full name" error={errors.name}>
                            {(control) => (
                                <input {...control} name="name" autoComplete="name" maxLength={MAX_BUYER_NAME_LENGTH} />
                            )}
                        </Field>
                        <Field
                            label="Email"
                            hint="Your folio and this email find the purchase later."
                            error={errors.email}
                        >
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
                    </div>
                </fieldset>

                <fieldset className="card" disabled={formDisabled}>
                    <legend>Test payment (sandbox)</legend>
                    <p className="muted checkout__note">
                        Sandbox mode: no real charge is made. Choose how the payment provider should respond.
                    </p>
                    <div className="option-list">
                        {PAYMENT_OPTIONS.map((option) => (
                            <label key={option.token} className="option">
                                <input
                                    type="radio"
                                    name="payment"
                                    value={option.token}
                                    checked={paymentToken === option.token}
                                    onChange={() => {
                                        setPaymentToken(option.token);
                                    }}
                                />
                                <span>
                                    <span className="option__label">{option.label}</span>
                                    <span className="option__description muted">{option.description}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                </fieldset>
            </div>

            <aside className="card summary" aria-labelledby="summary-heading">
                <h2 id="summary-heading" className="summary__title">
                    Order summary
                </h2>
                <div className="summary__body" aria-live="polite">
                    <div className="summary__lines">
                        {lines.length === 0 ? (
                            <p className="muted">No tickets selected yet.</p>
                        ) : (
                            <ul className="line-list">
                                {lines.map((line) => (
                                    <li key={line.tierCode}>
                                        <span>
                                            {line.tierName} × {line.quantity}
                                        </span>
                                        <Money cents={line.subtotalCents} currency={currency} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    <p className="total">
                        <span>Total</span>
                        <Money cents={totalCents} currency={currency} />
                    </p>
                </div>
                <button type="submit" className="button summary__pay" disabled={formDisabled} aria-busy={submitting}>
                    {submitting ? 'Processing…' : 'Pay now'}
                </button>
            </aside>
        </form>
    );
}
