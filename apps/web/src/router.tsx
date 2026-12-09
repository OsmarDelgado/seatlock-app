import { createBrowserRouter } from 'react-router';
import { AppLayout } from './components/AppLayout';

import { LookupPage } from './pages/LookupPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PosPage } from './pages/PosPage';
import { PurchaseResultPage } from './pages/PurchaseResultPage';
import { SearchPage } from './pages/SearchPage';
import { TripPage } from './pages/TripPage';

export const router = createBrowserRouter([
    {
        element: <AppLayout />,
        children: [
            { path: '/', element: <SearchPage /> },
            { path: '/trips/:id', element: <TripPage /> },
            { path: '/purchases/result', element: <PurchaseResultPage /> },
            { path: '/lookup', element: <LookupPage /> },
            // Cashiers type this address; nothing in the public navigation links to it.
            { path: '/pos', element: <PosPage /> },
            { path: '*', element: <NotFoundPage /> },
        ],
    },
]);
