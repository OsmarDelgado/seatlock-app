import { describe, expect, it } from 'vitest';
import { cashierIdOf, idempotencyScopeOf, locationOf, type PurchaseSeller } from './purchase-seller.js';

const WEB: PurchaseSeller = { channel: 'WEB' };
const POS: PurchaseSeller = { channel: 'POS', cashier: { id: '5b3e0a38-77f2-4a83-9a6c-0d4c7a1f2b10' } };

describe('idempotencyScopeOf', () => {
    it('is `web` for the web channel', () => {
        expect(idempotencyScopeOf(WEB)).toBe('web');
    });

    it('is `pos:<cashierId>` for the point of sale, so each cashier owns its keys', () => {
        expect(idempotencyScopeOf(POS)).toBe('pos:5b3e0a38-77f2-4a83-9a6c-0d4c7a1f2b10');
    });

    it('fits the 64 characters of the idempotency_scope column', () => {
        expect(idempotencyScopeOf(POS).length).toBeLessThanOrEqual(64);
    });
});

describe('cashierIdOf', () => {
    it('is null for the web channel and the cashier id for the point of sale', () => {
        expect(cashierIdOf(WEB)).toBeNull();
        expect(cashierIdOf(POS)).toBe('5b3e0a38-77f2-4a83-9a6c-0d4c7a1f2b10');
    });
});

describe('locationOf', () => {
    it('addresses a POS purchase by its folio under the cashier-only route', () => {
        expect(locationOf(POS, 'SLK-7K3M-Q9XD-2HPA')).toBe('/api/pos/purchases/SLK-7K3M-Q9XD-2HPA');
    });

    it('is undefined for the web channel, which has no resource addressable by folio alone', () => {
        expect(locationOf(WEB, 'SLK-7K3M-Q9XD-2HPA')).toBeUndefined();
    });
});
