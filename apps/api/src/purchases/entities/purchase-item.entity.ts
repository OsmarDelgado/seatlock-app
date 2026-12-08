import { Column, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { TicketTier } from '../../trips/entities/ticket-tier.entity.js';
import { Purchase } from './purchase.entity.js';
import { Ticket } from './ticket.entity.js';

/** A tier line of a purchase, with the unit price frozen at reservation time. */
@Entity({ name: 'purchase_items' })
export class PurchaseItem {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ name: 'purchase_id', type: 'uuid' })
    purchaseId!: string;

    @ManyToOne(() => Purchase, (purchase) => purchase.items, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'purchase_id' })
    purchase!: Relation<Purchase>;

    @Column({ name: 'tier_id', type: 'uuid' })
    tierId!: string;

    @ManyToOne(() => TicketTier, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'tier_id' })
    tier!: Relation<TicketTier>;

    @Column({ type: 'integer' })
    quantity!: number;

    @Column({ name: 'unit_price_cents', type: 'integer' })
    unitPriceCents!: number;

    @Column({ name: 'subtotal_cents', type: 'integer' })
    subtotalCents!: number;

    @OneToMany(() => Ticket, (ticket) => ticket.purchaseItem)
    tickets!: Relation<Ticket[]>;
}
