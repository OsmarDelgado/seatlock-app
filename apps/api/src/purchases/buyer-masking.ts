const MASK = '***';
const NAME_VISIBLE_LETTERS = 2;

/** Splits into Unicode code points so an accented or astral character is never cut in half. */
function firstCodePoints(value: string, count: number): string {
    return Array.from(value).slice(0, count).join('');
}

/** `Maria Lopez` becomes `Ma*** L.`; a single word becomes `Ma***`. Blank or absent names give null. */
export function maskBuyerName(name: string | null): string | null {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
        return null;
    }
    const masked = `${firstCodePoints(words[0], NAME_VISIBLE_LETTERS)}${MASK}`;
    if (words.length === 1) {
        return masked;
    }
    return `${masked} ${firstCodePoints(words[words.length - 1], 1)}.`;
}

/** `maria@example.com` becomes `m***@example.com`; anything without a domain reveals nothing. */
export function maskBuyerEmail(email: string | null): string | null {
    if (email === null) {
        return null;
    }
    const at = email.lastIndexOf('@');
    if (at <= 0) {
        return MASK;
    }
    return `${firstCodePoints(email, 1)}${MASK}${email.slice(at)}`;
}
