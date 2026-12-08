import { Column, CreateDateColumn, Entity, OneToMany, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { TicketTier } from './ticket-tier.entity.js';

export const TripStatus = {
    Scheduled: 'SCHEDULED',
    Cancelled: 'CANCELLED',
} as const;

export type TripStatus = (typeof TripStatus)[keyof typeof TripStatus];

@Entity({ name: 'trips' })
export class Trip {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 80 })
    origin!: string;

    @Column({ type: 'varchar', length: 80 })
    destination!: string;

    @Column({ name: 'departure_at', type: 'timestamptz' })
    departureAt!: Date;

    @Column({ type: 'enum', enum: Object.values(TripStatus), enumName: 'trip_status', default: TripStatus.Scheduled })
    status!: TripStatus;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt!: Date;

    @OneToMany(() => TicketTier, (tier) => tier.trip)
    tiers!: Relation<TicketTier[]>;
}
