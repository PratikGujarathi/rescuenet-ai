import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { RequireAuth, RequireRole } from './components/auth/RouteGuards';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RequestHelpPage } from './pages/RequestHelpPage';
import { MyRequestsPage } from './pages/MyRequestsPage';
import { AlertsPage } from './pages/AlertsPage';
import { SheltersPage } from './pages/SheltersPage';
import { MissingPersonsPage } from './pages/MissingPersonsPage';
import { LiveMapPage } from './pages/LiveMapPage';
import { ApplyCoordinatorPage } from './pages/ApplyCoordinatorPage';
import { CoordinatorPage } from './pages/CoordinatorPage';
import { AdminPage } from './pages/AdminPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { NotFoundPage } from './pages/NotFoundPage';

const DigitalTwinPage = lazy(() =>
  import('./pages/DigitalTwinPage').then((m) => ({ default: m.DigitalTwinPage }))
);
const MissionControlPage = lazy(() =>
  import('./pages/MissionControlPage').then((m) => ({ default: m.MissionControlPage }))
);

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route path="login" element={<LoginPage />} />
          <Route
            path="request-help"
            element={
              <RequireAuth>
                <RequestHelpPage />
              </RequireAuth>
            }
          />
          <Route
            path="my-requests"
            element={
              <RequireAuth>
                <MyRequestsPage />
              </RequireAuth>
            }
          />
          <Route
            path="alerts"
            element={
              <RequireAuth>
                <AlertsPage />
              </RequireAuth>
            }
          />
          <Route
            path="shelters"
            element={
              <RequireAuth>
                <SheltersPage />
              </RequireAuth>
            }
          />
          <Route
            path="missing-persons"
            element={
              <RequireAuth>
                <MissingPersonsPage />
              </RequireAuth>
            }
          />
          <Route
            path="live-map"
            element={
              <RequireAuth>
                <LiveMapPage />
              </RequireAuth>
            }
          />
          <Route
            path="apply-coordinator"
            element={
              <RequireAuth>
                <ApplyCoordinatorPage />
              </RequireAuth>
            }
          />
          <Route
            path="coordinator"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <CoordinatorPage />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="admin"
            element={
              <RequireAuth>
                <RequireRole allowed={['admin']}>
                  <AdminPage />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="simulator"
            element={
              <RequireAuth>
                <RequireRole allowed={['admin']}>
                  <SimulatorPage />
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="twin"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <Suspense
                    fallback={
                      <div className="p-12 text-center text-sm text-slate-600">
                        Loading Digital Twin...
                      </div>
                    }
                  >
                    <DigitalTwinPage />
                  </Suspense>
                </RequireRole>
              </RequireAuth>
            }
          />
          <Route
            path="mission-control"
            element={
              <RequireAuth>
                <RequireRole allowed={['coordinator', 'admin']} showApplyCta>
                  <Suspense
                    fallback={
                      <div className="p-12 text-center text-sm text-slate-600">
                        Loading Mission Control...
                      </div>
                    }
                  >
                    <MissionControlPage />
                  </Suspense>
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
