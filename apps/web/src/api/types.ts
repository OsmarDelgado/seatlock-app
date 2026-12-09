export type TripStatus = 'SCHEDULED' | 'CANCELLED';

export interface TripSummary {
    id: string;
    origin: string;
    destination: string;
    departureAt: string;
    status: TripStatus;
    minPriceCents: number | null;
    currency: string | null;
    availableTotal: number;
}

export interface TripSearchPage {
    items: TripSummary[];
    page: number;
    limit: number;
    total: number;
}

export interface TripSearchParams {
    origin?: string;
    destination?: string;
    date?: string;
    page?: number;
    limit?: number;
}

export interface TierDetail {
    code: string;
    name: string;
    priceCents: number;
    currency: string;
    capacity: number;
    available: number;
}

export interface TripDetail {
    id: string;
    origin: string;
    destination: string;
    departureAt: string;
    status: TripStatus;
    salesOpen: boolean;
    tiers: TierDetail[];
}

export interface TripAvailability {
    tripId: string;
    salesOpen: boolean;
    tiers: { code: string; available: number }[];
}

export type PurchaseStatus = 'PENDING_PAYMENT' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED';

export interface PurchaseLine {
    tierCode: string;
    tierName: string;
    quantity: number;
    unitPriceCents: number;
    subtotalCents: number;
}

export interface IssuedTicket {
    code: string;
    tierCode: string;
}

/** The buyer as the web channel returns it: masked, never in clear text. The POS channel returns it as stored. */
export interface MaskedBuyer {
    name: string | null;
    email: string | null;
}

export interface Purchase {
    folio: string;
    status: PurchaseStatus;
    channel: string;
    trip: { id: string; origin: string; destination: string; departureAt: string };
    items: PurchaseLine[];
    /** Present only once the purchase is CONFIRMED. */
    tickets?: IssuedTicket[];
    totalCents: number;
    currency: string;
    buyer: MaskedBuyer | null;
    createdAt: string;
    confirmedAt: string | null;
    expiresAt: string;
}

export interface CreatePurchaseBody {
    tripId: string;
    items: { tierCode: string; quantity: number }[];
    buyer: { name: string; email: string };
    payment: { token: string };
}

/** A point-of-sale purchase: the buyer is shown as stored (`null` for an anonymous sale) and the cashier is named. */
export interface PosPurchase extends Purchase {
    channel: 'POS';
    cashier: { id: string; name: string };
}

/** The POS body: the web body with an optional buyer, because a counter sale may be anonymous. */
export interface CreatePosPurchaseBody extends Omit<CreatePurchaseBody, 'buyer'> {
    buyer?: CreatePurchaseBody['buyer'];
}

export interface LookupPurchaseBody {
    folio: string;
    email: string;
}

/** What POST /purchases answers when it succeeds: 201 confirmed, 202 payment outcome still unknown. */
export interface CreatePurchaseResult {
    status: 201 | 202;
    purchase: Purchase;
    /** True when the API repeated an earlier answer for the same Idempotency-Key. */
    replayed: boolean;
}

/** What POST /pos/purchases answers when it succeeds; `location` is the path to read the sale back from. */
export interface CreatePosPurchaseResult {
    status: 201 | 202;
    purchase: PosPurchase;
    replayed: boolean;
    location: string | undefined;
}

export interface FieldError {
    field: string;
    messages: string[];
}

/** RFC 9457 body of every API error. Extensions such as `folio` or `errors` ride along. */
export interface ProblemDetails {
    type?: string;
    title?: string;
    status?: number;
    code?: string;
    detail?: string;
    requestId?: string;
    folio?: string;
    purchaseStatus?: PurchaseStatus;
    errors?: FieldError[];
}
