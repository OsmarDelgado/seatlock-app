import type { Purchase } from '../api/types';
import { formatDeparture } from '../lib/format';
import { formatTicketCode } from '../lib/ticket-code';
import { Badge } from './Badge';
import { CopyFolioButton } from './CopyFolioButton';
import { TicketIcon } from './icons';
import { Money } from './Money';
import { Route } from './Route';
import { StatusBadge } from './StatusBadge';

/** One purchase as the API returns it: masked buyer on the web channel, as stored on POS. Used by every result page. */
export function PurchaseSummary({ purchase }: { purchase: Purchase }) {
    const tickets = purchase.tickets ?? [];
    const tierNames = new Map(purchase.items.map((item) => [item.tierCode, item.tierName]));
    const buyer = [purchase.buyer?.name, purchase.buyer?.email].filter(Boolean).join(' · ');
    return (
        <>
            <section className="card folio-card" aria-label="Booking folio">
                <div>
                    <p className="eyebrow">Booking folio</p>
                    <div className="folio-card__row">
                        <strong className="folio">{purchase.folio}</strong>
                        <CopyFolioButton folio={purchase.folio} />
                    </div>
                </div>
                {buyer !== '' && (
                    <div className="folio-card__buyer">
                        <p className="eyebrow">Buyer</p>
                        <p>{buyer}</p>
                    </div>
                )}
            </section>

            <div className="summary-grid">
                <section className="card" aria-labelledby="trip-heading">
                    <div className="card__header">
                        <h2 id="trip-heading" className="eyebrow">
                            Trip summary
                        </h2>
                        <StatusBadge status={purchase.status} />
                    </div>
                    <p className="summary-route">
                        <Route origin={purchase.trip.origin} destination={purchase.trip.destination} />
                    </p>
                    <p className="muted">{formatDeparture(purchase.trip.departureAt)}</p>
                    <p className="muted summary-dates">
                        Created {formatDeparture(purchase.createdAt)}
                        {purchase.confirmedAt !== null && <> · Confirmed {formatDeparture(purchase.confirmedAt)}</>}
                        {purchase.status === 'PENDING_PAYMENT' && (
                            <> · Seats held until {formatDeparture(purchase.expiresAt)}</>
                        )}
                    </p>
                </section>

                <section className="card" aria-labelledby="payment-heading">
                    <h2 id="payment-heading" className="eyebrow card__header">
                        Payment summary
                    </h2>
                    <ul className="line-list">
                        {purchase.items.map((item) => (
                            <li key={item.tierCode}>
                                <span>
                                    {item.tierName} × {item.quantity}
                                </span>
                                <Money cents={item.subtotalCents} currency={purchase.currency} />
                            </li>
                        ))}
                    </ul>
                    <p className="total">
                        <span>{purchase.status === 'CONFIRMED' ? 'Total paid' : 'Total'}</span>
                        <Money cents={purchase.totalCents} currency={purchase.currency} />
                    </p>
                </section>
            </div>

            {tickets.length > 0 && (
                <section className="card" aria-labelledby="tickets-heading">
                    <div className="card__header">
                        <h2 id="tickets-heading">Tickets ({tickets.length})</h2>
                        <p className="muted">Present each ticket code at boarding</p>
                    </div>
                    <ul className="ticket-list">
                        {tickets.map((ticket) => (
                            <li key={ticket.code} className="ticket">
                                <TicketIcon />
                                <div className="ticket__details">
                                    <code className="ticket__code">{formatTicketCode(ticket.code)}</code>
                                    <p className="muted">
                                        <Route origin={purchase.trip.origin} destination={purchase.trip.destination} />
                                        {' · '}
                                        {formatDeparture(purchase.trip.departureAt)}
                                    </p>
                                </div>
                                <Badge tone="neutral">{tierNames.get(ticket.tierCode) ?? ticket.tierCode}</Badge>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
}
