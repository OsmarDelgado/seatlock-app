const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a `YYYY-MM-DD` string naming a day that exists in the Gregorian calendar (year 0001 to 9999). */
export function isCalendarDate(value: unknown): boolean {
    if (typeof value !== 'string') {
        return false;
    }
    const match = ISO_DATE.exec(value);
    if (match === null) {
        return false;
    }
    const [year, month, day] = match.slice(1).map(Number);
    if (year < 1) {
        return false;
    }
    // setUTCFullYear avoids the 1900 offset Date.UTC applies to years 0-99.
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
