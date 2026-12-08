import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** A point-of-sale operator. Only the SHA-256 hex digest of the API key is stored. */
@Entity({ name: 'cashiers' })
export class Cashier {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 80 })
    name!: string;

    @Column({ name: 'api_key_hash', type: 'char', length: 64 })
    apiKeyHash!: string;

    @Column({ type: 'boolean', default: true })
    active!: boolean;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;
}
