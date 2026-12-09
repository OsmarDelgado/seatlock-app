/**
 * Constraint names the code matches on. They must equal the names in the initial migration
 * (`1796601600000-initial-schema.ts`), which keeps them as literals so its SQL never changes.
 */
export const DatabaseConstraint = {
    TicketTiersCapacity: 'ticket_tiers_capacity_check',
    PurchasesFolio: 'purchases_folio_key',
} as const;

export type DatabaseConstraint = (typeof DatabaseConstraint)[keyof typeof DatabaseConstraint];

/** SQLSTATE codes the error filter translates (https://www.postgresql.org/docs/17/errcodes-appendix.html). */
export const PostgresErrorCode = {
    UniqueViolation: '23505',
    CheckViolation: '23514',
} as const;
