import type { Purchase } from '../api/types';
import { formatDeparture } from '../lib/format';
import { statusLabel } from '../purchases/purchase-guidance';
import { CopyFolioButton } from './CopyFolioButton';
import { Money } from './Money';

/** One purchase as the API returns it (buyer already masked). Used by the result and lookup pages. */
export function PurchaseSummary({ purchase }: { purchase: Purchase }) {
    const tickets = purchase.tickets ?? [];
    return (
        <>
            <p className="folio">
                Folio <strong>{purchase.folio}</strong> <CopyFolioButton folio={purchase.folio} />
            </p>
            <section aria-labelledby="trip-heading" className="card">
                <h2 id="trip-heading">
                    {purchase.trip.origin} to {purchase.trip.destination}
                </h2>
                <p>
                    Status{' '}
                    <span className={`badge badge--${purchase.status.toLowerCase().replaceAll('_', '-')}`}>
                        {statusLabel(purchase.status)}
                    </span>
                </p>
                <p>Departs {formatDeparture(purchase.trip.departureAt)}</p>
                <ul className="line-list">
                    {purchase.items.map((item) => (
                        <li key={item.tierCode}>
                            <span>
                                {item.quantity} × {item.tierName}{' '}
                                <span className="muted">
                                    (<Money cents={item.unitPriceCents} currency={purchase.currency} /> each)
                                </span>
                            </span>
                            <Money cents={item.subtotalCents} currency={purchase.currency} />
                        </li>
                    ))}
                </ul>
                <p className="total">
                    <span>Total</span>
                    <Money cents={purchase.totalCents} currency={purchase.currency} />
                </p>
                {purchase.buyer !== null && (
                    <p className="muted">
                        Buyer {purchase.buyer.name ?? ''} {purchase.buyer.email ?? ''}
                    </p>
                )}
                <p className="muted">
                    Created {formatDeparture(purchase.createdAt)}
                    {purchase.confirmedAt !== null && <> · Confirmed {formatDeparture(purchase.confirmedAt)}</>}
                    {purchase.status === 'PENDING_PAYMENT' && (
                        <> · Seats held until {formatDeparture(purchase.expiresAt)}</>
                    )}
                </p>
            </section>
            {tickets.length > 0 && (
                <section aria-labelledby="tickets-heading" className="card">
                    <h2 id="tickets-heading">Tickets</h2>
                    <ul className="ticket-list">
                        {tickets.map((ticket) => (
                            <li key={ticket.code}>
                                <code>{ticket.code}</code> <span className="muted">{ticket.tierCode}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
}
