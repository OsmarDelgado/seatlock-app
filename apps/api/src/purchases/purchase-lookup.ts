/** The folio as stored: upper case, without the surrounding whitespace a client may have pasted. */
export function normalizeLookupFolio(folio: string): string {
    return folio.trim().toUpperCase();
}

/** The email as stored on the purchase (trimmed and lower-cased, like at creation). */
export function normalizeLookupEmail(email: string): string {
    return email.trim().toLowerCase();
}
