import type { PurchaseLine } from '../api/types';
import { Money } from '../components/Money';

interface OrderSummaryProps {
    lines: PurchaseLine[];
    totalCents: number;
    currency: string;
    submitting: boolean;
    disabled: boolean;
    /** The submit button's text, and the one shown while the request is in flight. */
    submitLabel: string;
    busyLabel: string;
}

/** The order summary with its submit button: a sticky card on wide screens, a bottom bar on small ones. */
export function OrderSummary({
    lines,
    totalCents,
    currency,
    submitting,
    disabled,
    submitLabel,
    busyLabel,
}: OrderSummaryProps) {
    return (
        <aside className="card summary" aria-labelledby="summary-heading">
            <h2 id="summary-heading" className="summary__title">
                Order summary
            </h2>
            <div aria-live="polite">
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
            <button type="submit" className="button summary__pay" disabled={disabled} aria-busy={submitting}>
                {submitting ? busyLabel : submitLabel}
            </button>
        </aside>
    );
}
