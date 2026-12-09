import type { TierDetail } from '../api/types';
import { Badge } from '../components/Badge';
import { Money } from '../components/Money';
import { seatAvailability } from '../lib/seat-availability';
import { maxQuantityFor, type Quantities } from './cart';
import { MAX_TICKETS_PER_PURCHASE } from './checkout-limits';
import { QuantityStepper } from './QuantityStepper';

interface TierPickerProps {
    tiers: TierDetail[];
    quantities: Quantities;
    disabled: boolean;
    onChange: (tierCode: string, quantity: number) => void;
}

/** The "Tickets" card: one stepper per tier, limited by availability and by the purchase limits. */
export function TierPicker({ tiers, quantities, disabled, onChange }: TierPickerProps) {
    return (
        <fieldset className="card" disabled={disabled}>
            <legend>Tickets</legend>
            <p className="muted checkout__note">Up to {MAX_TICKETS_PER_PURCHASE} tickets per purchase.</p>
            <ul className="tier-list">
                {tiers.map((tier) => {
                    const availability = seatAvailability(tier.available);
                    return (
                        <li key={tier.code} className={tier.available === 0 ? 'tier tier--sold-out' : 'tier'}>
                            <div>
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
                                max={maxQuantityFor(tier, tiers, quantities)}
                                disabled={disabled || tier.available === 0}
                                onChange={(value) => {
                                    onChange(tier.code, value);
                                }}
                            />
                        </li>
                    );
                })}
            </ul>
        </fieldset>
    );
}
