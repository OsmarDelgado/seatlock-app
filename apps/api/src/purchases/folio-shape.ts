import { CROCKFORD_BASE32_ALPHABET } from '../common/crypto/code-generator.js';

const FOLIO_GROUP = `[${CROCKFORD_BASE32_ALPHABET}]{4}`;

/** `SLK-XXXX-XXXX-XXXX`; case-insensitive because the service upper-cases the folio before matching. */
export const FOLIO_SHAPE = new RegExp(`^SLK-${FOLIO_GROUP}-${FOLIO_GROUP}-${FOLIO_GROUP}$`, 'i');
