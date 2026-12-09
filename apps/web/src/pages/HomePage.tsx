import { getHealth } from '../api/client';
import { ErrorNotice } from '../components/ErrorNotice';
import { LoadingNotice } from '../components/LoadingNotice';
import { PageHeading } from '../components/PageHeading';
import { useApiResource } from '../hooks/use-api-resource';

export function HomePage() {
    const { state, reload } = useApiResource('health', getHealth);

    return (
        <>
            <PageHeading>Seatlock</PageHeading>
            <p>Travel tickets with guaranteed seats.</p>
            {state.status === 'loading' && <LoadingNotice>Checking the service…</LoadingNotice>}
            {state.status === 'error' && <ErrorNotice error={state.error} onRetry={reload} />}
            {state.status === 'success' && (
                <p className="notice notice--success" role="status">
                    Service is {state.data.status}; database is {state.data.db}.
                </p>
            )}
        </>
    );
}
