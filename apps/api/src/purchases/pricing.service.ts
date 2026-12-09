import { Injectable } from '@nestjs/common';

export interface PricedLine {
    quantity: number;
    unitPriceCents: number;
}

export interface PriceQuote<T extends PricedLine> {
    lines: (T & { subtotalCents: number })[];
    totalCents: number;
}

/** Pure money arithmetic in integer cents; no I/O, so it is unit tested directly. */
@Injectable()
export class PricingService {
    price<T extends PricedLine>(lines: readonly T[]): PriceQuote<T> {
        const priced = lines.map((line) => {
            assertValidLine(line);
            return { ...line, subtotalCents: line.quantity * line.unitPriceCents };
        });
        const totalCents = priced.reduce((sum, line) => sum + line.subtotalCents, 0);
        if (!Number.isSafeInteger(totalCents)) {
            throw new RangeError('Purchase total exceeds the safe integer range');
        }
        return { lines: priced, totalCents };
    }
}

function assertValidLine(line: PricedLine): void {
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
        throw new RangeError(`Quantity must be a positive integer, got ${line.quantity}`);
    }
    if (!Number.isSafeInteger(line.unitPriceCents) || line.unitPriceCents < 0) {
        throw new RangeError(`Unit price must be a non-negative integer of cents, got ${line.unitPriceCents}`);
    }
}
