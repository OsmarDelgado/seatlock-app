import { createBrowserRouter } from 'react-router';
import { AppLayout } from './components/AppLayout';

import { LookupPage } from './pages/LookupPage';
import { NotFoundPage } from './pages/NotFoundPage';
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
            { path: '*', element: <NotFoundPage /> },
        ],
    },
]);
