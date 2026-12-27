import { createBrowserRouter, Navigate } from 'react-router-dom';
import NotFoundPage from '@/pages/NotFoundPage';
import RouteErrorPage from '@/pages/RouteErrorPage';
import { pages, type LoadPage } from './pages';
import { SessionGate } from '@/features/auth/components/SessionGate';

const page = (load: LoadPage) => async () => ({
  Component: (await load()).default,
});
const pageRoutes = Object.entries(pages).map(([path, load]) => ({
  path,
  lazy: page(load),
}));

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <Navigate to="/login" replace /> },
      {
        path: '/forgot-password',
        element: <Navigate to="/reset-password" replace />,
      },
      {
        path: '/reset-password',
        lazy: page(() => import('@/features/auth/pages/ResetPasswordPage')),
      },
      {
        path: '/create-account',
        lazy: page(() => import('@/features/auth/pages/CreateAccountPage')),
      },
      {
        path: '/privacy',
        lazy: page(() => import('@/features/legal/PrivacyPage')),
      },
      {
        path: '/delete-account',
        lazy: page(() => import('@/features/legal/DeleteAccountPage')),
      },
      {
        element: <SessionGate />,
        children: [
          {
            path: '/login',
            lazy: page(() => import('@/features/auth/pages/LoginPage')),
          },
          {
            lazy: page(() => import('@/layouts/AppShell')),
            children: pageRoutes,
          },
        ],
      },
      { path: '*', Component: NotFoundPage },
    ],
  },
]);
