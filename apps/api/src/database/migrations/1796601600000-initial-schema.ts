import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Full data model (CLAUDE.md section 4). Every constraint and index has an explicit name:
 * the error filter and the folio retry match on `ticket_tiers_capacity_check` and `purchases_folio_key`.
 */
export class InitialSchema1796601600000 implements MigrationInterface {
    name = 'InitialSchema1796601600000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE trip_status AS ENUM ('SCHEDULED', 'CANCELLED')`);
        await queryRunner.query(`CREATE TYPE sales_channel AS ENUM ('WEB', 'POS')`);
        await queryRunner.query(
            `CREATE TYPE purchase_status AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'PAYMENT_FAILED', 'EXPIRED')`,
        );
        await queryRunner.query(`CREATE TYPE payment_result AS ENUM ('SUCCEEDED', 'DECLINED', 'UNKNOWN')`);

        await queryRunner.query(`
            CREATE TABLE trips (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                origin varchar(80) NOT NULL,
                destination varchar(80) NOT NULL,
                departure_at timestamptz NOT NULL,
                status trip_status NOT NULL DEFAULT 'SCHEDULED',
                created_at timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT trips_pkey PRIMARY KEY (id),
                CONSTRAINT trips_origin_destination_check CHECK (origin <> destination)
            )
        `);
        await queryRunner.query(
            `CREATE INDEX trips_route_departure_idx ON trips (lower(origin), lower(destination), departure_at)`,
        );

        await queryRunner.query(`
            CREATE TABLE ticket_tiers (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                trip_id uuid NOT NULL,
                code varchar(20) NOT NULL,
                name varchar(60) NOT NULL,
                price_cents integer NOT NULL,
                currency char(3) NOT NULL DEFAULT 'MXN',
                capacity integer NOT NULL,
                reserved_count integer NOT NULL DEFAULT 0,
                sold_count integer NOT NULL DEFAULT 0,
                CONSTRAINT ticket_tiers_pkey PRIMARY KEY (id),
                CONSTRAINT ticket_tiers_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
                CONSTRAINT ticket_tiers_trip_id_code_key UNIQUE (trip_id, code),
                CONSTRAINT ticket_tiers_price_cents_check CHECK (price_cents >= 0),
                CONSTRAINT ticket_tiers_capacity_positive_check CHECK (capacity > 0),
                CONSTRAINT ticket_tiers_counts_check CHECK (reserved_count >= 0 AND sold_count >= 0),
                CONSTRAINT ticket_tiers_capacity_check CHECK (reserved_count + sold_count <= capacity)
            )
        `);

        await queryRunner.query(`
            CREATE TABLE cashiers (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                name varchar(80) NOT NULL,
                api_key_hash char(64) NOT NULL,
                active boolean NOT NULL DEFAULT true,
                created_at timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT cashiers_pkey PRIMARY KEY (id),
                CONSTRAINT cashiers_api_key_hash_key UNIQUE (api_key_hash)
            )
        `);

        await queryRunner.query(`
            CREATE TABLE purchases (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                folio varchar(20) NOT NULL,
                trip_id uuid NOT NULL,
                channel sales_channel NOT NULL,
                cashier_id uuid NULL,
                buyer_name varchar(120) NULL,
                buyer_email varchar(254) NULL,
                status purchase_status NOT NULL,
                total_cents integer NOT NULL,
                currency char(3) NOT NULL,
                idempotency_scope varchar(64) NOT NULL,
                idempotency_key varchar(64) NOT NULL,
                request_hash char(64) NOT NULL,
                payment_result payment_result NULL,
                payment_reference varchar(64) NULL,
                refund_required boolean NOT NULL DEFAULT false,
                expires_at timestamptz NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now(),
                confirmed_at timestamptz NULL,
                CONSTRAINT purchases_pkey PRIMARY KEY (id),
                CONSTRAINT purchases_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE RESTRICT,
                CONSTRAINT purchases_cashier_id_fkey FOREIGN KEY (cashier_id) REFERENCES cashiers (id) ON DELETE RESTRICT,
                CONSTRAINT purchases_folio_key UNIQUE (folio),
                CONSTRAINT purchases_idempotency_scope_key_key UNIQUE (idempotency_scope, idempotency_key),
                CONSTRAINT purchases_pos_cashier_check CHECK (channel <> 'POS' OR cashier_id IS NOT NULL),
                CONSTRAINT purchases_web_buyer_email_check CHECK (channel <> 'WEB' OR buyer_email IS NOT NULL),
                CONSTRAINT purchases_confirmed_at_check CHECK (status <> 'CONFIRMED' OR confirmed_at IS NOT NULL)
            )
        `);
        await queryRunner.query(
            `CREATE INDEX purchases_pending_expires_at_idx ON purchases (expires_at) WHERE status = 'PENDING_PAYMENT'`,
        );
        await queryRunner.query(`CREATE INDEX purchases_trip_id_idx ON purchases (trip_id)`);

        await queryRunner.query(`
            CREATE TABLE purchase_items (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                purchase_id uuid NOT NULL,
                tier_id uuid NOT NULL,
                quantity integer NOT NULL,
                unit_price_cents integer NOT NULL,
                subtotal_cents integer NOT NULL,
                CONSTRAINT purchase_items_pkey PRIMARY KEY (id),
                CONSTRAINT purchase_items_purchase_id_fkey FOREIGN KEY (purchase_id)
                    REFERENCES purchases (id) ON DELETE RESTRICT,
                CONSTRAINT purchase_items_tier_id_fkey FOREIGN KEY (tier_id) REFERENCES ticket_tiers (id) ON DELETE RESTRICT,
                CONSTRAINT purchase_items_purchase_id_tier_id_key UNIQUE (purchase_id, tier_id),
                CONSTRAINT purchase_items_quantity_check CHECK (quantity > 0),
                CONSTRAINT purchase_items_subtotal_check CHECK (subtotal_cents = quantity * unit_price_cents)
            )
        `);

        await queryRunner.query(`
            CREATE TABLE tickets (
                id uuid NOT NULL DEFAULT gen_random_uuid(),
                purchase_item_id uuid NOT NULL,
                code varchar(20) NOT NULL,
                issued_at timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT tickets_pkey PRIMARY KEY (id),
                CONSTRAINT tickets_purchase_item_id_fkey FOREIGN KEY (purchase_item_id)
                    REFERENCES purchase_items (id) ON DELETE RESTRICT,
                CONSTRAINT tickets_code_key UNIQUE (code)
            )
        `);
        await queryRunner.query(`CREATE INDEX tickets_purchase_item_id_idx ON tickets (purchase_item_id)`);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('DROP TABLE tickets');
        await queryRunner.query('DROP TABLE purchase_items');
        await queryRunner.query('DROP TABLE purchases');
        await queryRunner.query('DROP TABLE cashiers');
        await queryRunner.query('DROP TABLE ticket_tiers');
        await queryRunner.query('DROP TABLE trips');
        await queryRunner.query('DROP TYPE payment_result');
        await queryRunner.query('DROP TYPE purchase_status');
        await queryRunner.query('DROP TYPE sales_channel');
        await queryRunner.query('DROP TYPE trip_status');
    }
}
