import type { PurchaseLine, TierDetail } from '../api/types';
import {
    MAX_BUYER_EMAIL_LENGTH,
    MAX_BUYER_NAME_LENGTH,
    MAX_ITEMS_PER_PURCHASE,
    MAX_TICKETS_PER_PURCHASE,
} from './checkout-limits';

/** Tickets chosen per tier code. Tiers without tickets may be absent or 0. */
export type Quantities = Record<string, number>;

export interface CheckoutErrors {
    tickets?: string;
    name?: string;
    email?: string;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function totalQuantity(quantities: Quantities): number {
    return Object.values(quantities).reduce((sum, quantity) => sum + quantity, 0);
}

/** One line per tier with tickets, priced in integer cents. The API recomputes everything on its side. */
export function orderLines(tiers: TierDetail[], quantities: Quantities): PurchaseLine[] {
    return tiers
        .filter((tier) => (quantities[tier.code] ?? 0) > 0)
        .map((tier) => {
            const quantity = quantities[tier.code] ?? 0;
            return {
                tierCode: tier.code,
                tierName: tier.name,
                quantity,
                unitPriceCents: tier.priceCents,
                subtotalCents: quantity * tier.priceCents,
            };
        });
}

export function orderTotalCents(tiers: TierDetail[], quantities: Quantities): number {
    return orderLines(tiers, quantities).reduce((sum, line) => sum + line.subtotalCents, 0);
}

/** How many tickets of `tier` the stepper may reach given everything else already picked. */
export function maxQuantityFor(tier: TierDetail, tiers: TierDetail[], quantities: Quantities): number {
    const current = quantities[tier.code] ?? 0;
    const otherTiersPicked = tiers.filter((other) => other.code !== tier.code && (quantities[other.code] ?? 0) > 0);
    if (current === 0 && otherTiersPicked.length >= MAX_ITEMS_PER_PURCHASE) {
        return 0;
    }
    const otherTickets = otherTiersPicked.reduce((sum, other) => sum + (quantities[other.code] ?? 0), 0);
    return Math.max(0, Math.min(tier.available, MAX_TICKETS_PER_PURCHASE - otherTickets));
}

/** Lowers the selection to the availability just loaded and forgets tiers that disappeared. */
export function clampQuantities(tiers: TierDetail[], quantities: Quantities): Quantities {
    const clamped: Quantities = {};
    for (const tier of tiers) {
        const quantity = Math.min(quantities[tier.code] ?? 0, tier.available);
        if (quantity > 0) {
            clamped[tier.code] = quantity;
        }
    }
    return clamped;
}

export function validateEmail(email: string): string | undefined {
    if (email.length > MAX_BUYER_EMAIL_LENGTH) {
        return `The email must have at most ${String(MAX_BUYER_EMAIL_LENGTH)} characters.`;
    }
    return EMAIL_SHAPE.test(email) ? undefined : 'Enter a valid email address, like name@example.com.';
}

export function validateName(name: string): string | undefined {
    if (name === '') {
        return 'Enter the name of the buyer.';
    }
    return name.length > MAX_BUYER_NAME_LENGTH
        ? `The name must have at most ${String(MAX_BUYER_NAME_LENGTH)} characters.`
        : undefined;
}

export function validateCheckout(draft: { quantities: Quantities; name: string; email: string }): CheckoutErrors {
    const errors: CheckoutErrors = {};
    if (totalQuantity(draft.quantities) === 0) {
        errors.tickets = 'Choose at least one ticket.';
    }
    const name = validateName(draft.name.trim());
    if (name !== undefined) {
        errors.name = name;
    }
    const email = validateEmail(draft.email.trim());
    if (email !== undefined) {
        errors.email = email;
    }
    return errors;
}

/** The messages of a validation result, in the order the form shows its fields. */
export function errorMessages(errors: CheckoutErrors): string[] {
    return [errors.tickets, errors.name, errors.email].filter((message) => message !== undefined);
}
