import { Link, useLocation } from 'react-router';
import type { Purchase } from '../api/types';
import { EmptyNotice } from '../components/EmptyNotice';
import { Money } from '../components/Money';
import { PageHeading } from '../components/PageHeading';
import { formatDeparture } from '../lib/format';
import { readResultState } from './purchase-result-state';

function ConfirmedPurchase({ purchase }: { purchase: Purchase }) {
    const tickets = purchase.tickets ?? [];
    return (
        <>
            <PageHeading>Purchase confirmed</PageHeading>
            <p className="notice notice--success" role="status">
                Your seats are booked. Keep your folio: you need it, with your email, to find this purchase later.
            </p>
            <p className="folio">
                Folio <strong>{purchase.folio}</strong>
            </p>
            <section aria-labelledby="trip-heading" className="card">
                <h2 id="trip-heading">
                    {purchase.trip.origin} to {purchase.trip.destination}
                </h2>
                <p>Departs {formatDeparture(purchase.trip.departureAt)}</p>
                <ul className="line-list">
                    {purchase.items.map((item) => (
                        <li key={item.tierCode}>
                            <span>
                                {item.quantity} × {item.tierName}
                            </span>
                            <Money cents={item.subtotalCents} currency={purchase.currency} />
                        </li>
                    ))}
                </ul>
                <p className="total">
                    Total <Money cents={purchase.totalCents} currency={purchase.currency} />
                </p>
                {purchase.buyer !== null && (
                    <p className="muted">
                        Buyer {purchase.buyer.name ?? ''} {purchase.buyer.email ?? ''}
                    </p>
                )}
            </section>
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
            <p>
                <Link to="/">Book another trip</Link>
            </p>
        </>
    );
}

function PendingPurchase({ folio }: { folio: string }) {
    return (
        <>
            <PageHeading>Confirming your payment</PageHeading>
            <p className="notice" role="status">
                We are confirming your payment. Your seats are held for a short time. Folio <strong>{folio}</strong>.
            </p>
            <p>
                <Link to="/lookup">Find my purchase</Link>
            </p>
        </>
    );
}

function ExpiredPurchase({ folio }: { folio: string }) {
    return (
        <>
            <PageHeading>Reservation expired</PageHeading>
            <p className="notice notice--error" role="alert">
                The reservation for folio <strong>{folio}</strong> expired before the payment was confirmed. If you were
                charged, contact support with this folio.
            </p>
            <p>
                <Link to="/">Search trips</Link>
            </p>
        </>
    );
}

export function PurchaseResultPage() {
    const location = useLocation();
    const result = readResultState(location.state);

    switch (result?.outcome) {
        case 'confirmed':
            return <ConfirmedPurchase purchase={result.purchase} />;
        case 'pending':
            return <PendingPurchase folio={result.purchase.folio} />;
        case 'expired':
            return <ExpiredPurchase folio={result.folio} />;
        case undefined:
            return (
                <>
                    <PageHeading>No purchase to show</PageHeading>
                    <EmptyNotice>
                        <p>Open this page right after a purchase, or find an earlier one with its folio.</p>
                        <Link to="/lookup">Find my purchase</Link>
                    </EmptyNotice>
                </>
            );
    }
}
