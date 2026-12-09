import { Link } from 'react-router';
import { EmptyNotice } from '../components/EmptyNotice';
import { PageHeading } from '../components/PageHeading';

export function NotFoundPage() {
    return (
        <>
            <PageHeading>Page not found</PageHeading>
            <EmptyNotice>
                <p>That page does not exist.</p>
                <Link to="/">Back to search</Link>
            </EmptyNotice>
        </>
    );
}
