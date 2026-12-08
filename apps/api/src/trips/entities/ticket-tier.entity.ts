import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Trip } from './trip.entity.js';

/** Prices are integer cents; capacity counters are kept consistent by the database CHECKs. */
@Entity({ name: 'ticket_tiers' })
export class TicketTier {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ name: 'trip_id', type: 'uuid' })
    tripId!: string;

    @ManyToOne(() => Trip, (trip) => trip.tiers, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'trip_id' })
    trip!: Relation<Trip>;

    @Column({ type: 'varchar', length: 20 })
    code!: string;

    @Column({ type: 'varchar', length: 60 })
    name!: string;

    @Column({ name: 'price_cents', type: 'integer' })
    priceCents!: number;

    @Column({ type: 'char', length: 3, default: 'MXN' })
    currency!: string;

    @Column({ type: 'integer' })
    capacity!: number;

    @Column({ name: 'reserved_count', type: 'integer', default: 0 })
    reservedCount!: number;

    @Column({ name: 'sold_count', type: 'integer', default: 0 })
    soldCount!: number;
}
