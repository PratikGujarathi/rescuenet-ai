import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Loader2, ShieldOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { UserRole } from '../../lib/userService';

function FullScreenSpinner({ message }: { message: string }) {
  return (
    <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-600">
      <Loader2 className="w-7 h-7 animate-spin text-navy-800" aria-hidden="true" />
      <p className="text-sm font-medium">{message}</p>
    </div>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { user, profile, authReady, profileLoading, authError } = useAuth();
  const location = useLocation();

  if (!authReady) {
    return <FullScreenSpinner message={t('auth.checkingSession')} />;
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  if (profileLoading && !profile) {
    return <FullScreenSpinner message={t('auth.loadingProfile')} />;
  }

  if (authError && !profile) {
    return (
      <div className="max-w-lg mx-auto bg-white border border-red-200 rounded-xl p-6 text-center space-y-3">
        <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-5 h-5" aria-hidden="true" />
        </div>
        <h2 className="text-base font-semibold text-slate-900">{t(authError)}</h2>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors"
        >
          {t('common.reloadPage')}
        </button>
      </div>
    );
  }

  return <>{children}</>;
}

interface RequireRoleProps {
  allowed: UserRole[];
  children: ReactNode;
  showApplyCta?: boolean;
}

export function RequireRole({ allowed, children, showApplyCta = false }: RequireRoleProps) {
  const { t } = useTranslation();
  const { profile, profileLoading } = useAuth();

  if (profileLoading && !profile) {
    return <FullScreenSpinner message={t('auth.loadingProfile')} />;
  }

  if (!profile || !allowed.includes(profile.role)) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <ShieldOff className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">{t('auth.accessDeniedTitle')}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{t('auth.accessDeniedBody')}</p>
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
            {showApplyCta && profile?.role === 'citizen' && (
              <Link
                to="/apply-coordinator"
                className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors whitespace-nowrap w-full sm:w-auto"
              >
                {t('coordinatorApp.applyButton')}
              </Link>
            )}
            <Link
              to="/"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap w-full sm:w-auto"
            >
              {t('common.backHome')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
