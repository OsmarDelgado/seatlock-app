import { createBrowserRouter } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { HomePage } from './pages/HomePage';
import { LookupPage } from './pages/LookupPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PurchaseResultPage } from './pages/PurchaseResultPage';

export const router = createBrowserRouter([
    {
        element: <AppLayout />,
        children: [
            { path: '/', element: <HomePage /> },
            { path: '/purchases/result', element: <PurchaseResultPage /> },
            { path: '/lookup', element: <LookupPage /> },
            { path: '*', element: <NotFoundPage /> },
        ],
    },
]);
