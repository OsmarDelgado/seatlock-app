import { DomainError, ErrorCode } from '../common/domain-error.js';
import type { FieldError } from '../common/validation-exception.factory.js';

export interface PurchaseLimits {
    maxItems: number;
    maxTickets: number;
}

export interface RequestedItem {
    tierCode: string;
    quantity: number;
}

function fail(errors: FieldError[]): never {
    throw new DomainError(ErrorCode.ValidationError, 'The request is not valid.', { errors });
}

/**
 * Business limits of CLAUDE.md section 7, kept out of the DTO because they come from configuration.
 * A repeated tier code is rejected here, before the request hash is computed: the hash sorts by tier code
 * and could not tell two orderings of the same repeated code apart.
 */
export function assertPurchaseLimits(items: readonly RequestedItem[], limits: PurchaseLimits): void {
    const seen = new Set<string>();
    const repeated: FieldError[] = [];
    items.forEach((item, index) => {
        if (seen.has(item.tierCode)) {
            repeated.push({ field: `items.${index}.tierCode`, messages: ['tierCode must not be repeated'] });
        }
        seen.add(item.tierCode);
    });
    if (repeated.length > 0) {
        fail(repeated);
    }
    if (items.length > limits.maxItems) {
        fail([{ field: 'items', messages: [`items must have at most ${limits.maxItems} entries`] }]);
    }
    const totalTickets = items.reduce((sum, item) => sum + item.quantity, 0);
    if (totalTickets > limits.maxTickets) {
        fail([{ field: 'items', messages: [`the total quantity must be at most ${limits.maxTickets} tickets`] }]);
    }
}
