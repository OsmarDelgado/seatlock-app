import type { CreatePosPurchaseBody } from '../api/types';
import { totalQuantity, validateEmail, validateName, type CheckoutErrors, type Quantities } from '../checkout/cart';
import { itemsOf } from '../checkout/idempotency-attempt';

export interface PosSaleDraft {
    tripId: string;
    quantities: Quantities;
    /** Both empty is an anonymous sale; otherwise both are required. */
    name: string;
    email: string;
    paymentToken: string;
}

/** The checks of one counter sale: at least one ticket, and a buyer that is either complete or absent. */
export function validatePosSale(draft: { quantities: Quantities; name: string; email: string }): CheckoutErrors {
    const errors: CheckoutErrors = {};
    if (totalQuantity(draft.quantities) === 0) {
        errors.tickets = 'Choose at least one ticket.';
    }
    const name = draft.name.trim();
    const email = draft.email.trim();
    if (name === '' && email === '') {
        return errors;
    }
    const nameError = validateName(name);
    if (nameError !== undefined) {
        errors.name = nameError;
    }
    const emailError =
        email === '' ? 'Enter the email of the buyer, or clear the name for an anonymous sale.' : validateEmail(email);
    if (emailError !== undefined) {
        errors.email = emailError;
    }
    return errors;
}

/** The POS request body; an anonymous sale has no `buyer` member at all. */
export function toCreatePosPurchaseBody(draft: PosSaleDraft): CreatePosPurchaseBody {
    const name = draft.name.trim();
    const email = draft.email.trim();
    const body: CreatePosPurchaseBody = {
        tripId: draft.tripId,
        items: itemsOf(draft.quantities),
        payment: { token: draft.paymentToken },
    };
    if (name !== '' || email !== '') {
        body.buyer = { name, email };
    }
    return body;
}
