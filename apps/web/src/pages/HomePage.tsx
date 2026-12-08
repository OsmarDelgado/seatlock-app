import { useEffect, useState } from 'react';
import { getHealth } from '../api/client';
import type { HealthResponse } from '../api/types';

type HealthState = { kind: 'loading' } | { kind: 'success'; health: HealthResponse } | { kind: 'error' };

function HealthStatus({ state }: { state: HealthState }) {
    switch (state.kind) {
        case 'loading':
            return <p className="status">Checking the service…</p>;
        case 'success':
            return (
                <p className="status status--ok">
                    Service is {state.health.status}; database is {state.health.db}.
                </p>
            );
        case 'error':
            return (
                <p className="status status--error" role="alert">
                    The service is not available right now. Please try again later.
                </p>
            );
    }
}

export function HomePage() {
    const [state, setState] = useState<HealthState>({ kind: 'loading' });

    useEffect(() => {
        const controller = new AbortController();
        getHealth(controller.signal)
            .then((health) => {
                setState({ kind: 'success', health });
            })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setState({ kind: 'error' });
                }
            });
        return () => {
            controller.abort();
        };
    }, []);

    return (
        <main className="page">
            <h1>Seatlock</h1>
            <p>Travel tickets with guaranteed seats.</p>
            <HealthStatus state={state} />
        </main>
    );
}
