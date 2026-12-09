import { useReducer } from 'react';
import { Badge } from '../components/Badge';
import { INITIAL_POS_SESSION, posSessionReducer } from '../pos/pos-session';
import { PosKeyForm } from '../pos/PosKeyForm';
import { PosSale } from '../pos/PosSale';
import { PosSaleResult } from '../pos/PosSaleResult';
import { PosTripSearch } from '../pos/PosTripSearch';

/**
 * The cashier screen. It is reached by its URL only (no link from the public pages) and one reducer decides
 * the step: key, trip search, sale, result. The cashier key lives in that state and nowhere else.
 */
export function PosPage() {
    const [session, dispatch] = useReducer(posSessionReducer, INITIAL_POS_SESSION);

    const signOut = () => {
        dispatch({ type: 'sign-out' });
    };
    const rejectKey = (error: unknown) => {
        dispatch({ type: 'key-rejected', error });
    };

    return (
        <>
            {session.step !== 'key' && (
                <div className="pos-bar">
                    <Badge tone="info">Cashier mode</Badge>
                    <button type="button" className="button button--secondary" onClick={signOut}>
                        Sign out
                    </button>
                </div>
            )}
            {session.step === 'key' && (
                <PosKeyForm
                    rejection={session.rejection}
                    onAccepted={(posKey) => {
                        dispatch({ type: 'key-accepted', posKey });
                    }}
                />
            )}
            {session.step === 'search' && (
                <PosTripSearch
                    onChoose={(tripId) => {
                        dispatch({ type: 'trip-chosen', tripId });
                    }}
                />
            )}
            {session.step === 'sale' && (
                <PosSale
                    tripId={session.tripId}
                    posKey={session.posKey}
                    onDismiss={() => {
                        dispatch({ type: 'trip-dismissed' });
                    }}
                    onFinished={(result) => {
                        dispatch({ type: 'sale-finished', result });
                    }}
                    onKeyRejected={rejectKey}
                />
            )}
            {session.step === 'result' && (
                <PosSaleResult
                    result={session.result}
                    posKey={session.posKey}
                    onNewSale={() => {
                        dispatch({ type: 'new-sale' });
                    }}
                    onKeyRejected={rejectKey}
                />
            )}
        </>
    );
}
