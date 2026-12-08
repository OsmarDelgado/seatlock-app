import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { PurchaseItem } from './purchase-item.entity.js';

@Entity({ name: 'tickets' })
export class Ticket {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ name: 'purchase_item_id', type: 'uuid' })
    purchaseItemId!: string;

    @ManyToOne(() => PurchaseItem, (item) => item.tickets, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'purchase_item_id' })
    purchaseItem!: Relation<PurchaseItem>;

    @Column({ type: 'varchar', length: 20 })
    code!: string;

    @Column({ name: 'issued_at', type: 'timestamptz', default: () => 'now()' })
    issuedAt!: Date;
}
