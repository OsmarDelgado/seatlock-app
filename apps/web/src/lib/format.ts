/** Mirrors the API's BUSINESS_TIMEZONE: every departure is shown on the wall clock of this zone. */
export const BUSINESS_TIMEZONE = 'America/Mexico_City';

const LOCALE = 'en-US';

const departureFormat = new Intl.DateTimeFormat(LOCALE, {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
});

const departureDateFormat = new Intl.DateTimeFormat(LOCALE, {
    timeZone: BUSINESS_TIMEZONE,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
});

/** Integer cents plus an ISO 4217 code, e.g. `125050, 'MXN'` becomes `$1,250.50`. */
export function formatMoney(cents: number, currency: string): string {
    try {
        return new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).format(cents / 100);
    } catch {
        return `${(cents / 100).toFixed(2)} ${currency}`;
    }
}

/** Date and time of an ISO instant in the business time zone. */
export function formatDeparture(isoInstant: string): string {
    return departureFormat.format(new Date(isoInstant));
}

/** Date of an ISO instant in the business time zone. */
export function formatDepartureDate(isoInstant: string): string {
    return departureDateFormat.format(new Date(isoInstant));
}

/** `YYYY-MM-DD` of a date's local calendar day, the value an `<input type="date">` uses. */
export function toDateInputValue(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${String(date.getFullYear())}-${month}-${day}`;
}
