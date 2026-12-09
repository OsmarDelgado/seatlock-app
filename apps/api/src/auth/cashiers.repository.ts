import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** What the guard needs to decide: the stored digest is used only for the defence-in-depth digest comparison. */
export interface CashierCredential {
    id: string;
    name: string;
    active: boolean;
    apiKeyHash: string;
}

interface CashierCredentialRow {
    id: string;
    name: string;
    active: boolean;
    api_key_hash: string;
}

@Injectable()
export class CashiersRepository {
    constructor(private readonly dataSource: DataSource) {}

    /** Looks the cashier up by the key digest (an indexed SQL equality, not a constant-time comparison). */
    async findByKeyHash(keyHash: string): Promise<CashierCredential | null> {
        const rows: CashierCredentialRow[] = await this.dataSource.query(
            `SELECT id, name, active, api_key_hash FROM cashiers WHERE api_key_hash = $1`,
            [keyHash],
        );
        if (rows.length === 0) {
            return null;
        }
        const [row] = rows;
        return { id: row.id, name: row.name, active: row.active, apiKeyHash: row.api_key_hash };
    }
}
