import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ClipboardList,
  FlaskConical,
  Home,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map,
  Menu,
  PhoneCall,
  Settings,
  ShieldCheck,
  Siren,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { EmergencyBanner } from '../EmergencyBanner';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { UserAvatar } from '../UserAvatar';
import { EscalationBanner } from '../coordinator/EscalationBanner';
import { CitizenChatWidget } from '../chat/CitizenChatWidget';
import { useAuth } from '../../contexts/AuthContext';

const DESKTOP_PRIMARY_LINKS = [
  { to: '/', labelKey: 'nav.home', end: true },
  { to: '/request-help', labelKey: 'nav.requestHelp' },
  { to: '/alerts', labelKey: 'nav.alerts' },
  { to: '/shelters', labelKey: 'nav.sheltersShort' },
  { to: '/live-map', labelKey: 'nav.liveMap' },
] as const;

const MOBILE_BOTTOM_LINKS = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/request-help', labelKey: 'nav.requestHelp', icon: Siren },
  { to: '/alerts', labelKey: 'nav.alerts', icon: AlertTriangle },
  { to: '/live-map', labelKey: 'nav.liveMap', icon: Map },
] as const;

export function AppLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, authReady, isCoordinator, isAdmin, signOutUser } = useAuth();

  const [desktopMoreOpen, setDesktopMoreOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  const desktopMoreLinks = useMemo(() => {
    const items = [
      { to: '/my-requests', labelKey: 'nav.myRequests', icon: ClipboardList },
      { to: '/missing-persons', labelKey: 'nav.missingPersons', icon: Users },
    ];
    if (user && profile?.role === 'citizen') {
      items.push({ to: '/apply-coordinator', labelKey: 'nav.applyCoordinator', icon: ShieldCheck });
    }
    if (isCoordinator) {
      items.push({ to: '/coordinator', labelKey: 'nav.coordinator', icon: LayoutDashboard });
      items.push({ to: '/mission-control', labelKey: 'nav.missionControl', icon: Terminal });
      items.push({ to: '/twin', labelKey: 'nav.digitalTwin', icon: Layers });
    }
    if (isAdmin) {
      items.push({ to: '/simulator', labelKey: 'nav.simulator', icon: FlaskConical });
      items.push({ to: '/admin', labelKey: 'nav.admin', icon: Settings });
    }
    return items;
  }, [user, profile?.role, isCoordinator, isAdmin]);

  const mobileMoreLinks = useMemo(() => {
    const items = [
      { to: '/my-requests', labelKey: 'nav.myRequests', icon: ClipboardList },
      { to: '/shelters', labelKey: 'nav.shelters', icon: Building2 },
      { to: '/missing-persons', labelKey: 'nav.missingPersons', icon: Users },
    ];
    if (user && profile?.role === 'citizen') {
      items.push({ to: '/apply-coordinator', labelKey: 'nav.applyCoordinator', icon: ShieldCheck });
    }
    if (isCoordinator) {
      items.push({ to: '/coordinator', labelKey: 'nav.coordinator', icon: LayoutDashboard });
      items.push({ to: '/mission-control', labelKey: 'nav.missionControl', icon: Terminal });
      items.push({ to: '/twin', labelKey: 'nav.digitalTwin', icon: Layers });
    }
    if (isAdmin) {
      items.push({ to: '/simulator', labelKey: 'nav.simulator', icon: FlaskConical });
      items.push({ to: '/admin', labelKey: 'nav.admin', icon: Settings });
    }
    return items;
  }, [user, profile?.role, isCoordinator, isAdmin]);

  const isDesktopMoreActive = desktopMoreLinks.some((item) => location.pathname === item.to);
  const isMobileMoreActive = mobileMoreLinks.some((item) => location.pathname === item.to);

  useEffect(() => {
    setDesktopMoreOpen(false);
    setMobileMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!desktopMoreOpen) {
      return;
    }
    const handleOutside = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setDesktopMoreOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDesktopMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [desktopMoreOpen]);

  useEffect(() => {
    if (!mobileMoreOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMoreOpen(false);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleEsc);
    };
  }, [mobileMoreOpen]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await signOutUser();
      navigate('/');
    } finally {
      setLoggingOut(false);
    }
  };

  const displayName = profile?.name || user?.displayName || user?.email || '';
  const photoURL = profile?.photoURL || user?.photoURL || null;
  const roleLabelKey = profile?.role ? `roles.${profile.role}` : null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-navy-900 focus:text-white focus:text-sm focus:font-semibold focus:shadow-lg"
      >
        {t('nav.skipToContent')}
      </a>
      <EmergencyBanner />

      <header className="sticky top-0 z-40 bg-navy-900 text-white border-b border-white/10 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-white rounded-md"
          >
            <BrandLogo className="w-8 h-8 shrink-0" />
            <span className="font-display font-bold text-base sm:text-lg tracking-tight text-white">
              {t('brand.name')}
            </span>
          </Link>

          <nav
            aria-label={t('nav.primaryNavigation')}
            className="hidden lg:flex items-center gap-1"
          >
            {DESKTOP_PRIMARY_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={'end' in item ? item.end : false}
                className={({ isActive }) =>
                  `px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-navy-800 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/5'
                  }`
                }
              >
                {t(item.labelKey)}
              </NavLink>
            ))}

            <div ref={moreRef} className="relative">
              <button
                type="button"
                onClick={() => setDesktopMoreOpen((prev) => !prev)}
                aria-expanded={desktopMoreOpen}
                aria-haspopup="menu"
                className={`inline-flex items-center gap-1 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isDesktopMoreActive || desktopMoreOpen
                    ? 'bg-navy-800 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <span>{t('nav.more')}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ${
                    desktopMoreOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {desktopMoreOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50"
                >
                  {desktopMoreLinks.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        role="menuitem"
                        className={({ isActive }) =>
                          `flex items-center gap-2.5 px-4 py-2.5 text-sm transition-colors ${
                            isActive
                              ? 'bg-slate-100 font-semibold text-navy-900'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`
                        }
                      >
                        <Icon className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </NavLink>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher variant="header" />

            {!authReady ? (
              <div className="h-9 w-20 rounded-lg bg-white/10" aria-hidden="true" />
            ) : user ? (
              <div className="flex items-center gap-2 shrink-0">
                <div className="hidden sm:flex items-center gap-2 max-w-[160px] lg:max-w-[180px]">
                  <UserAvatar name={displayName} photoURL={photoURL} sizeClass="w-8 h-8" />
                  <span className="text-sm font-medium text-white truncate">{displayName}</span>
                </div>
                <div className="sm:hidden">
                  <UserAvatar name={displayName} photoURL={photoURL} sizeClass="w-8 h-8" />
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 text-xs sm:text-sm font-medium text-slate-100 bg-white/10 hover:bg-white/20 border border-white/15 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">{t('nav.logout')}</span>
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                state={{
                  from:
                    location.pathname === '/login'
                      ? '/'
                      : `${location.pathname}${location.search}`,
                }}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs sm:text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('nav.login')}</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <EscalationBanner />

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 lg:py-10 pb-24 lg:pb-12 focus:outline-none"
      >
        <Outlet />
      </main>

      <footer className="bg-white border-t border-slate-200 pb-20 lg:pb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <div className="flex items-center gap-2">
              <BrandLogo className="w-6 h-6 shrink-0" />
              <span className="font-display font-bold text-slate-900">{t('brand.name')}</span>
            </div>
            <p className="text-sm text-slate-600">{t('footer.disclaimer')}</p>
            <p className="text-xs text-slate-500">{t('footer.copyright')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600">
            <Link to="/request-help" className="hover:text-navy-900 transition-colors">
              {t('nav.requestHelp')}
            </Link>
            <Link to="/alerts" className="hover:text-navy-900 transition-colors">
              {t('nav.alerts')}
            </Link>
            <Link to="/shelters" className="hover:text-navy-900 transition-colors">
              {t('nav.shelters')}
            </Link>
            {isCoordinator && (
              <Link to="/coordinator" className="hover:text-navy-900 transition-colors">
                {t('nav.coordinatorShort')}
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin" className="hover:text-navy-900 transition-colors">
                {t('nav.admin')}
              </Link>
            )}
            <a
              href="tel:112"
              className="inline-flex items-center gap-1.5 font-semibold text-red-700 hover:text-red-800"
            >
              <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
              <span>112</span>
            </a>
          </div>
        </div>
      </footer>

      <nav
        aria-label={t('nav.mobileNavigation')}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {MOBILE_BOTTOM_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={'end' in item ? item.end : false}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors min-h-[44px] ${
                    isActive ? 'text-navy-900 font-semibold' : 'text-slate-500 hover:text-slate-800'
                  }`
                }
              >
                <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span className="truncate max-w-full">{t(item.labelKey)}</span>
              </NavLink>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMoreOpen(true)}
            aria-expanded={mobileMoreOpen}
            aria-controls="mobile-more-sheet"
            className={`flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium transition-colors min-h-[44px] ${
              isMobileMoreActive || mobileMoreOpen
                ? 'text-navy-900 font-semibold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Menu className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-full">{t('nav.more')}</span>
          </button>
        </div>
      </nav>

      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end"
          role="dialog"
          aria-modal="true"
          id="mobile-more-sheet"
          aria-label={t('nav.morePages')}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setMobileMoreOpen(false)}
          />
          <div className="relative w-full bg-white rounded-t-2xl shadow-2xl border-t border-slate-200 max-h-[85vh] overflow-y-auto pb-safe">
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-slate-100">
              <h2 className="text-base font-semibold text-slate-900">{t('nav.morePages')}</h2>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label={t('nav.close')}
                className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {user && (
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/70">
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar name={displayName} photoURL={photoURL} sizeClass="w-9 h-9" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">{displayName}</p>
                    {roleLabelKey && (
                      <p className="text-xs text-slate-500">{t(roleLabelKey)}</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            )}

            <div className="py-2 divide-y divide-slate-100">
              {mobileMoreLinks.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex items-center gap-3.5 px-5 min-h-[52px] text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-slate-50 text-navy-900 font-semibold'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`
                    }
                  >
                    <Icon className="w-5 h-5 text-slate-500 shrink-0" aria-hidden="true" />
                    <span>{t(item.labelKey)}</span>
                  </NavLink>
                );
              })}
            </div>

            <div className="px-5 py-4 border-t border-slate-100 space-y-4 bg-slate-50/70">
              <LanguageSwitcher variant="light" />
            </div>
          </div>
        </div>
      )}
      <CitizenChatWidget />
    </div>
  );
}
