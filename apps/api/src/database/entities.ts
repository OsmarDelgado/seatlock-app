import { Cashier } from '../auth/cashier.entity.js';
import { PurchaseItem } from '../purchases/entities/purchase-item.entity.js';
import { Purchase } from '../purchases/entities/purchase.entity.js';
import { Ticket } from '../purchases/entities/ticket.entity.js';
import { TicketTier } from '../trips/entities/ticket-tier.entity.js';
import { Trip } from '../trips/entities/trip.entity.js';

/** Every TypeORM entity, registered explicitly (no globs) by the Nest module and the CLI data source. */
export const ENTITIES = [Trip, TicketTier, Cashier, Purchase, PurchaseItem, Ticket];
