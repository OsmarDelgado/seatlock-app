import { describe, expect, it } from 'vitest';
import { DomainError } from '../common/domain-error.js';
import { assertPurchaseLimits } from './purchase-limits.js';

const LIMITS = { maxItems: 3, maxTickets: 6 };

function catchDomainError(action: () => void): DomainError {
    try {
        action();
    } catch (error) {
        expect(error).toBeInstanceOf(DomainError);
        return error as DomainError;
    }
    throw new Error('expected the limits check to throw');
}

describe('assertPurchaseLimits', () => {
    it('accepts items within every limit', () => {
        expect(() =>
            assertPurchaseLimits(
                [
                    { tierCode: 'GENERAL', quantity: 3 },
                    { tierCode: 'PREFERRED', quantity: 3 },
                ],
                LIMITS,
            ),
        ).not.toThrow();
    });

    it('rejects a repeated tier code before anything is hashed', () => {
        const error = catchDomainError(() =>
            assertPurchaseLimits(
                [
                    { tierCode: 'GENERAL', quantity: 1 },
                    { tierCode: 'GENERAL', quantity: 2 },
                ],
                LIMITS,
            ),
        );

        expect(error.code).toBe('VALIDATION_ERROR');
        expect(error.extensions).toEqual({
            errors: [{ field: 'items.1.tierCode', messages: ['tierCode must not be repeated'] }],
        });
    });

    it('rejects more distinct items than allowed', () => {
        const items = ['A', 'B', 'C', 'D'].map((tierCode) => ({ tierCode, quantity: 1 }));

        const error = catchDomainError(() => assertPurchaseLimits(items, LIMITS));

        expect(error.code).toBe('VALIDATION_ERROR');
        expect(error.extensions).toEqual({
            errors: [{ field: 'items', messages: ['items must have at most 3 entries'] }],
        });
    });

    it('rejects a total quantity above the ticket limit', () => {
        const error = catchDomainError(() =>
            assertPurchaseLimits(
                [
                    { tierCode: 'GENERAL', quantity: 4 },
                    { tierCode: 'PREFERRED', quantity: 3 },
                ],
                LIMITS,
            ),
        );

        expect(error.code).toBe('VALIDATION_ERROR');
        expect(error.extensions).toEqual({
            errors: [{ field: 'items', messages: ['the total quantity must be at most 6 tickets'] }],
        });
    });
});
