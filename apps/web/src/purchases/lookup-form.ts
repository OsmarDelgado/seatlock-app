import { MAX_BUYER_EMAIL_LENGTH } from '../checkout/checkout-limits';

/** Same alphabet as the API's folio generator (Crockford Base32: no I, L, O or U). */
const CROCKFORD_BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const FOLIO_GROUP = `[${CROCKFORD_BASE32_ALPHABET}]{4}`;
const FOLIO_SHAPE = new RegExp(`^SLK-${FOLIO_GROUP}-${FOLIO_GROUP}-${FOLIO_GROUP}$`);
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FOLIO_FORMAT = 'SLK-XXXX-XXXX-XXXX';
/** A folio is 18 characters; anything much longer in `?folio=` is noise, not a prefill. */
const MAX_FOLIO_PARAM_LENGTH = 40;

export interface LookupFormValues {
    folio: string;
    email: string;
}

export type LookupFormErrors = Partial<Record<keyof LookupFormValues, string>>;

/** The folio as the API compares it: trimmed and upper-cased. */
export function normalizeFolioInput(folio: string): string {
    return folio.trim().toUpperCase();
}

export function validateLookupForm(values: LookupFormValues): LookupFormErrors {
    const errors: LookupFormErrors = {};
    const folio = normalizeFolioInput(values.folio);
    const email = values.email.trim();
    if (folio === '') {
        errors.folio = 'Enter your folio.';
    } else if (!FOLIO_SHAPE.test(folio)) {
        errors.folio = `The folio looks like ${FOLIO_FORMAT}.`;
    }
    if (email === '') {
        errors.email = 'Enter the email used for the purchase.';
    } else if (email.length > MAX_BUYER_EMAIL_LENGTH) {
        errors.email = `The email must have at most ${String(MAX_BUYER_EMAIL_LENGTH)} characters.`;
    } else if (!EMAIL_SHAPE.test(email)) {
        errors.email = 'Enter a valid email address, like name@example.com.';
    }
    return errors;
}

/** The folio to prefill from `?folio=`. Only the folio rides in the URL, never the email. */
export function readFolioParam(params: URLSearchParams): string {
    const folio = normalizeFolioInput(params.get('folio') ?? '');
    return folio.length > MAX_FOLIO_PARAM_LENGTH ? '' : folio;
}
