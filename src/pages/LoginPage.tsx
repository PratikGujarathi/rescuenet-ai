import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowLeft, Loader2, LogIn, PhoneCall } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from '../components/BrandLogo';

interface LocationState {
  from?: string;
}

function getSafeReturnPath(state: unknown): string {
  if (typeof state === 'object' && state !== null && 'from' in state) {
    const raw = (state as LocationState).from;
    if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && raw !== '/login') {
      return raw;
    }
  }
  return '/';
}

export function LoginPage() {
  const { t } = useTranslation();
  const { user, authReady, signingIn, authError, clearAuthError, signInWithGoogle } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const returnPath = getSafeReturnPath(location.state);

  useEffect(() => {
    if (authReady && user) {
      navigate(returnPath, { replace: true });
    }
  }, [authReady, user, navigate, returnPath]);

  const handleSignIn = async () => {
    const ok = await signInWithGoogle();
    if (ok) {
      navigate(returnPath, { replace: true });
    }
  };

  if (!authReady) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-navy-800" aria-hidden="true" />
        <p className="text-sm font-medium">{t('auth.checkingSession')}</p>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto py-8 sm:py-12">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <BrandLogo className="w-12 h-12" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{t('auth.loginTitle')}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{t('auth.loginSubtitle')}</p>
        </div>

        {returnPath !== '/' && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 text-center">
            {t('auth.redirectNotice')}
          </div>
        )}

        {authError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex-1">{t(authError)}</div>
            <button
              type="button"
              onClick={clearAuthError}
              className="text-xs font-medium underline hover:text-red-900 shrink-0"
            >
              {t('nav.close')}
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleSignIn}
          disabled={signingIn}
          className="w-full min-h-[48px] px-5 py-3 inline-flex items-center justify-center gap-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl transition-colors"
        >
          {signingIn ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          ) : (
            <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{signingIn ? t('auth.signingIn') : t('auth.continueWithGoogle')}</span>
        </button>

        <div className="pt-4 border-t border-slate-100 flex flex-col gap-3 text-center">
          <a
            href="tel:112"
            className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-red-700 hover:text-red-800"
          >
            <PhoneCall className="w-4 h-4" aria-hidden="true" />
            <span>{t('auth.emergencyCall112')}</span>
          </a>
          <Link
            to="/"
            className="inline-flex items-center justify-center gap-1.5 text-sm text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>{t('common.backHome')}</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
