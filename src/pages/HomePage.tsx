import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ClipboardList,
  LayoutDashboard,
  Map,
  PhoneCall,
  Settings,
  ShieldCheck,
  Siren,
  Users,
} from 'lucide-react';
import { PRIORITY_LEVELS } from '../lib/priorities';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchEarlyWarningAlerts,
  filterAndSortActiveAlerts,
  loadLastAlertLocation,
  resolveSelectedCity,
  type OfficialAlertItem,
} from '../lib/alertsService';

const NATIONAL_HELPLINES = [
  { number: '112', labelKey: 'home.helplines.national' },
  { number: '1078', labelKey: 'home.helplines.disaster' },
  { number: '108', labelKey: 'home.helplines.ambulance' },
] as const;

export function HomePage() {
  const { t } = useTranslation();
  const { user, profile, isCoordinator, isAdmin } = useAuth();
  const [bannerState, setBannerState] = useState<{
    place: string;
    count: number;
    topAlert: OfficialAlertItem;
  } | null>(null);

  useEffect(() => {
    if (!user) {
      setBannerState(null);
      return;
    }
    const saved = loadLastAlertLocation();
    if (!saved || !saved.stateName.trim()) {
      setBannerState(null);
      return;
    }

    const controller = new AbortController();
    const cityName = resolveSelectedCity(saved);
    const place = cityName ? `${cityName}, ${saved.stateName}` : saved.stateName;

    (async () => {
      try {
        const idToken = await user.getIdToken();
        if (controller.signal.aborted) {
          return;
        }
        const res = await fetchEarlyWarningAlerts(
          idToken,
          { state: saved.stateName, city: cityName || undefined },
          controller.signal
        );
        const activeAlerts =
          res.official.status === 'ok'
            ? filterAndSortActiveAlerts(res.official.alerts, Date.now())
            : [];
        if (!controller.signal.aborted && activeAlerts.length > 0) {
          setBannerState({
            place,
            count: activeAlerts.length,
            topAlert: activeAlerts[0],
          });
        } else if (!controller.signal.aborted) {
          setBannerState(null);
        }
      } catch {
        // Keep Home quiet if the alert check fails
      }
    })();

    return () => controller.abort();
  }, [user]);

  const featureModules = useMemo(() => {
    const items = [
      {
        to: '/request-help',
        titleKey: 'nav.requestHelp',
        descKey: 'home.modules.requestHelpDesc',
        icon: Siren,
        accent: 'text-red-700 bg-red-50 border-red-100',
      },
      {
        to: '/my-requests',
        titleKey: 'nav.myRequests',
        descKey: 'home.modules.myRequestsDesc',
        icon: ClipboardList,
        accent: 'text-navy-800 bg-slate-100 border-slate-200',
      },
      {
        to: '/alerts',
        titleKey: 'nav.alerts',
        descKey: 'home.modules.alertsDesc',
        icon: AlertTriangle,
        accent: 'text-orange-700 bg-orange-50 border-orange-100',
      },
      {
        to: '/shelters',
        titleKey: 'nav.shelters',
        descKey: 'home.modules.sheltersDesc',
        icon: Building2,
        accent: 'text-emerald-700 bg-emerald-50 border-emerald-100',
      },
      {
        to: '/missing-persons',
        titleKey: 'nav.missingPersons',
        descKey: 'home.modules.missingPersonsDesc',
        icon: Users,
        accent: 'text-blue-700 bg-blue-50 border-blue-100',
      },
      {
        to: '/live-map',
        titleKey: 'nav.liveMap',
        descKey: 'home.modules.liveMapDesc',
        icon: Map,
        accent: 'text-navy-800 bg-slate-100 border-slate-200',
      },
    ];

    if (!user || profile?.role === 'citizen') {
      items.push({
        to: '/apply-coordinator',
        titleKey: 'nav.applyCoordinator',
        descKey: 'home.modules.applyCoordinatorDesc',
        icon: ShieldCheck,
        accent: 'text-navy-800 bg-slate-100 border-slate-200',
      });
    }

    if (isCoordinator) {
      items.push({
        to: '/coordinator',
        titleKey: 'nav.coordinator',
        descKey: 'home.modules.coordinatorDesc',
        icon: LayoutDashboard,
        accent: 'text-navy-800 bg-slate-100 border-slate-200',
      });
    }

    if (isAdmin) {
      items.push({
        to: '/admin',
        titleKey: 'nav.admin',
        descKey: 'home.modules.adminDesc',
        icon: Settings,
        accent: 'text-slate-700 bg-slate-100 border-slate-200',
      });
    }

    return items;
  }, [user, profile?.role, isCoordinator, isAdmin]);

  return (
    <div className="space-y-10 sm:space-y-12">
      {bannerState && (
        <div
          role="alert"
          className="bg-red-50 border border-red-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs sm:text-sm font-bold text-red-900">
                {t('alerts.homeBannerTitle', {
                  place: bannerState.place,
                  count: bannerState.count,
                })}
              </p>
              <p className="text-sm text-red-950 font-medium leading-snug break-words">
                {bannerState.topAlert.title}
              </p>
            </div>
          </div>
          <Link
            to="/alerts"
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <span>{t('alerts.homeBannerCta')}</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      )}

      <section className="bg-navy-900 text-white rounded-2xl overflow-hidden shadow-sm border border-navy-800">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-8 p-6 sm:p-10 lg:p-12 flex flex-col justify-center">
            <p className="text-sm font-medium text-slate-300 mb-3">{t('home.heroKicker')}</p>
            <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight leading-[1.15] text-white [text-wrap:balance]">
              {t('brand.name')}
            </h1>
            <p className="mt-4 text-lg sm:text-xl text-slate-200 font-medium leading-relaxed max-w-2xl">
              {t('brand.tagline')}
            </p>
            <p className="mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              {t('home.overviewBody')}
            </p>

            <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-3">
              <Link
                to="/request-help"
                className="inline-flex items-center justify-center gap-2.5 min-h-[52px] px-7 py-3.5 text-base font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors shadow-sm whitespace-nowrap"
              >
                <Siren className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>{t('home.primaryCta')}</span>
              </Link>
              <Link
                to="/shelters"
                className="inline-flex items-center justify-center gap-2 min-h-[52px] px-6 py-3.5 text-sm sm:text-base font-medium text-slate-100 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl transition-colors whitespace-nowrap"
              >
                <span>{t('home.secondaryCta')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-4 bg-navy-800/70 border-t lg:border-t-0 lg:border-l border-white/10 p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-200">{t('home.helplineTitle')}</h2>
              <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {t('home.helplineNote')}
              </p>

              <ul className="mt-5 divide-y divide-white/10">
                {NATIONAL_HELPLINES.map((item) => (
                  <li key={item.number} className="py-3 first:pt-0 last:pb-0">
                    <a
                      href={`tel:${item.number}`}
                      className="flex items-center justify-between gap-3 group"
                    >
                      <span className="text-sm text-slate-200 group-hover:text-white transition-colors">
                        {t(item.labelKey)}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-base text-white tabular-nums whitespace-nowrap shrink-0">
                        <PhoneCall className="w-3.5 h-3.5 text-red-400" aria-hidden="true" />
                        <span>{item.number}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="modules-heading" className="space-y-5">
        <div>
          <h2 id="modules-heading" className="text-xl sm:text-2xl font-bold text-slate-900">
            {t('home.featuresTitle')}
          </h2>
          <p className="mt-1 text-sm sm:text-base text-slate-600">{t('home.featuresSubtitle')}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {featureModules.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="group bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 flex flex-col justify-between transition-all hover:shadow-sm min-h-[168px]"
              >
                <div>
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center mb-4 ${item.accent}`}
                  >
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 group-hover:text-navy-900">
                    {t(item.titleKey)}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{t(item.descKey)}</p>
                </div>

                <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-navy-800 group-hover:translate-x-0.5 transition-transform">
                  <span>{t('home.openScreen')}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="priority-heading"
        className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8"
      >
        <div className="max-w-2xl">
          <h2 id="priority-heading" className="text-xl font-bold text-slate-900">
            {t('priority.heading')}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t('priority.description')}</p>
        </div>

        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {PRIORITY_LEVELS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.level} className={`rounded-xl p-4 ${item.surfaceClass}`}>
                <div className="flex items-center gap-2 mb-1.5">
                  <Icon className={`w-4 h-4 shrink-0 ${item.iconClass}`} aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-900">{t(item.labelKey)}</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{t(item.descKey)}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
