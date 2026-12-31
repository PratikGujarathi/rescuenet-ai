import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { AppLayout } from './components/layout/AppLayout';
import { RequireAuth, RequireRole } from './components/auth/RouteGuards';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';

const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const RequestHelpPage = lazy(() =>
  import('./pages/RequestHelpPage').then((m) => ({ default: m.RequestHelpPage }))
);
const MyRequestsPage = lazy(() =>
  import('./pages/MyRequestsPage').then((m) => ({ default: m.MyRequestsPage }))
);
const AlertsPage = lazy(() =>
  import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage }))
);
const SheltersPage = lazy(() =>
  import('./pages/SheltersPage').then((m) => ({ default: m.SheltersPage }))
);
const MissingPersonsPage = lazy(() =>
  import('./pages/MissingPersonsPage').then((m) => ({ default: m.MissingPersonsPage }))
);
const LiveMapPage = lazy(() =>
  import('./pages/LiveMapPage').then((m) => ({ default: m.LiveMapPage }))
);
const ApplyCoordinatorPage = lazy(() =>
  import('./pages/ApplyCoordinatorPage').then((m) => ({ default: m.ApplyCoordinatorPage }))
);
const CoordinatorPage = lazy(() =>
  import('./pages/CoordinatorPage').then((m) => ({ default: m.CoordinatorPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);
const SimulatorPage = lazy(() =>
  import('./pages/SimulatorPage').then((m) => ({ default: m.SimulatorPage }))
);
const DigitalTwinPage = lazy(() =>
  import('./pages/DigitalTwinPage').then((m) => ({ default: m.DigitalTwinPage }))
);
const MissionControlPage = lazy(() =>
  import('./pages/MissionControlPage').then((m) => ({ default: m.MissionControlPage }))
);

function LazyRoute({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Suspense
      fallback={
        <div
          role="status"
          aria-live="polite"
          className="py-16 flex flex-col items-center justify-center gap-3 text-slate-600"
        >
          <Loader2 className="w-7 h-7 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm font-medium">{t('common.loading')}</p>
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route
            path="login"
            element={
              <LazyRoute>
                <LoginPage />
              </LazyRoute>
            }
          />
          <Route
            path="request-help"
            element={
              <RequireAuth>
                <LazyRoute>
                  <RequestHelpPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="my-requests"
            element={
              <RequireAuth>
                <LazyRoute>
                  <MyRequestsPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="alerts"
            element={
              <RequireAuth>
                <LazyRoute>
                  <AlertsPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="shelters"
            element={
              <RequireAuth>
                <LazyRoute>
                  <SheltersPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="missing-persons"
            element={
              <RequireAuth>
                <LazyRoute>
                  <MissingPersonsPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="live-map"
            element={
              <RequireAuth>
                <LazyRoute>
                  <LiveMapPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="apply-coordinator"
            element={
              <RequireAuth>
                <LazyRoute>
                  <ApplyCoordinatorPage />
                </LazyRoute>
              </RequireAuth>
            }
          />
          <Route
            path="coordinator"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <LazyRoute>
                    <CoordinatorPage />
                  </LazyRoute>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="admin"
            element={
              <RequireAuth>
                <RequireRole allowed={['admin']}>
                  <LazyRoute>
                    <AdminPage />
                  </LazyRoute>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="simulator"
            element={
              <RequireAuth>
                <RequireRole allowed={['admin']}>
                  <LazyRoute>
                    <SimulatorPage />
                  </LazyRoute>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="twin"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <LazyRoute>
                    <DigitalTwinPage />
                  </LazyRoute>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="mission-control"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <LazyRoute>
                    <MissionControlPage />
                  </LazyRoute>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
