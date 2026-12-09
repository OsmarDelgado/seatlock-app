import { Link } from 'react-router';
import { EmptyNotice } from '../components/EmptyNotice';
import { PageHeading } from '../components/PageHeading';

export function LookupPage() {
    return (
        <>
            <PageHeading>Find my purchase</PageHeading>
            <EmptyNotice>
                <p>Purchase lookup by folio is not available yet.</p>
                <Link to="/">Back to search</Link>
            </EmptyNotice>
        </>
    );
}
