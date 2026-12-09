/**
 * Business limits and field sizes the checkout enforces to save a round trip. They mirror the API defaults
 * (MAX_TICKETS_PER_PURCHASE, MAX_ITEMS_PER_PURCHASE and the DTO field lengths); the API is the authority and
 * answers 400 when its own configuration differs.
 */
export const MAX_TICKETS_PER_PURCHASE = 10;
export const MAX_ITEMS_PER_PURCHASE = 5;
export const MAX_BUYER_NAME_LENGTH = 120;
export const MAX_BUYER_EMAIL_LENGTH = 254;
