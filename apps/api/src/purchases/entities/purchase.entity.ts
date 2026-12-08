import {
    Column,
    CreateDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryGeneratedColumn,
    type Relation,
} from 'typeorm';
import { Cashier } from '../../auth/cashier.entity.js';
import { Trip } from '../../trips/entities/trip.entity.js';
import { PurchaseItem } from './purchase-item.entity.js';

export const SalesChannel = {
    Web: 'WEB',
    Pos: 'POS',
} as const;

export type SalesChannel = (typeof SalesChannel)[keyof typeof SalesChannel];

export const PurchaseStatus = {
    PendingPayment: 'PENDING_PAYMENT',
    Confirmed: 'CONFIRMED',
    PaymentFailed: 'PAYMENT_FAILED',
    Expired: 'EXPIRED',
} as const;

export type PurchaseStatus = (typeof PurchaseStatus)[keyof typeof PurchaseStatus];

export const PaymentResult = {
    Succeeded: 'SUCCEEDED',
    Declined: 'DECLINED',
    Unknown: 'UNKNOWN',
} as const;

export type PaymentResult = (typeof PaymentResult)[keyof typeof PaymentResult];

/**
 * One purchase covers one trip. `updatedAt` is set explicitly by every UPDATE (see docs/decisions.md, ADR-007).
 */
@Entity({ name: 'purchases' })
export class Purchase {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 20 })
    folio!: string;

    @Column({ name: 'trip_id', type: 'uuid' })
    tripId!: string;

    @ManyToOne(() => Trip, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'trip_id' })
    trip!: Relation<Trip>;

    @Column({ type: 'enum', enum: Object.values(SalesChannel), enumName: 'sales_channel' })
    channel!: SalesChannel;

    @Column({ name: 'cashier_id', type: 'uuid', nullable: true })
    cashierId!: string | null;

    @ManyToOne(() => Cashier, { onDelete: 'RESTRICT', nullable: true })
    @JoinColumn({ name: 'cashier_id' })
    cashier!: Relation<Cashier> | null;

    @Column({ name: 'buyer_name', type: 'varchar', length: 120, nullable: true })
    buyerName!: string | null;

    @Column({ name: 'buyer_email', type: 'varchar', length: 254, nullable: true })
    buyerEmail!: string | null;

    @Column({ type: 'enum', enum: Object.values(PurchaseStatus), enumName: 'purchase_status' })
    status!: PurchaseStatus;

    @Column({ name: 'total_cents', type: 'integer' })
    totalCents!: number;

    @Column({ type: 'char', length: 3 })
    currency!: string;

    @Column({ name: 'idempotency_scope', type: 'varchar', length: 64 })
    idempotencyScope!: string;

    @Column({ name: 'idempotency_key', type: 'varchar', length: 64 })
    idempotencyKey!: string;

    @Column({ name: 'request_hash', type: 'char', length: 64 })
    requestHash!: string;

    @Column({
        name: 'payment_result',
        type: 'enum',
        enum: Object.values(PaymentResult),
        enumName: 'payment_result',
        nullable: true,
    })
    paymentResult!: PaymentResult | null;

    @Column({ name: 'payment_reference', type: 'varchar', length: 64, nullable: true })
    paymentReference!: string | null;

    @Column({ name: 'refund_required', type: 'boolean', default: false })
    refundRequired!: boolean;

    @Column({ name: 'expires_at', type: 'timestamptz' })
    expiresAt!: Date;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
    updatedAt!: Date;

    @Column({ name: 'confirmed_at', type: 'timestamptz', nullable: true })
    confirmedAt!: Date | null;

    @OneToMany(() => PurchaseItem, (item) => item.purchase)
    items!: Relation<PurchaseItem[]>;
}
