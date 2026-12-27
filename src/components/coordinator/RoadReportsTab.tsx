import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { extractFirestoreErrorCode } from '../../lib/firebase';
import { formatRequestTimestamp } from '../../lib/requestService';
import {
  updateRoadReportStatus,
  type RoadReport,
  type RoadReportStatus,
} from '../../lib/roadReportService';

interface RoadReportsTabProps {
  userId: string;
  reports: RoadReport[];
  loading: boolean;
}

export function RoadReportsTab({ userId, reports, loading }: RoadReportsTabProps) {
  const { t } = useTranslation();
  const [statusFilter, setStatusFilter] = useState<'all' | RoadReportStatus>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{ key: string; code?: string } | null>(null);

  const handleStatusChange = async (reportId: string, nextStatus: RoadReportStatus) => {
    setBusyId(reportId);
    setErrorBanner(null);
    try {
      await updateRoadReportStatus(reportId, nextStatus, userId);
    } catch (error) {
      setErrorBanner({
        key: 'roadReports.errors.updateFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusyId(null);
    }
  };

  const filtered = reports.filter(
    (r) => statusFilter === 'all' || r.status === statusFilter
  );

  const filterTabs: Array<{ key: 'all' | RoadReportStatus; label: string }> = [
    { key: 'all', label: t('admin.filterAll') },
    { key: 'reported', label: t('roadReports.status.reported') },
    { key: 'verified', label: t('roadReports.status.verified') },
    { key: 'cleared', label: t('roadReports.status.cleared') },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs sm:text-sm text-slate-600">{t('roadReports.coordSubtitle')}</p>
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start overflow-x-auto max-w-full">
          {filterTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{t(errorBanner.key)}</p>
            {errorBanner.code && (
              <p className="text-xs font-mono text-red-700/90 tabular-nums">
                {t('analysis.errorCodeLabel', { code: errorBanner.code })}
              </p>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('roadReports.loading')}</p>
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title={t('roadReports.emptyTitle')}
          body={t('roadReports.emptyBody')}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((report) => {
            const isBusy = busyId === report.id;
            const loc = report.area
              ? `${report.area}, ${report.city}, ${report.stateName}`
              : `${report.city}, ${report.stateName}`;

            return (
              <article
                key={report.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {report.status === 'reported' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300 border-dashed">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('roadReports.status.reported')}</span>
                        </span>
                      )}
                      {report.status === 'verified' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-red-50 text-red-800 border border-red-200">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('roadReports.status.verified')}</span>
                        </span>
                      )}
                      {report.status === 'cleared' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('roadReports.status.cleared')}</span>
                        </span>
                      )}
                      <span className="text-xs text-slate-500 tabular-nums">
                        {formatRequestTimestamp(report.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-900 leading-relaxed">{report.description}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>{loc}</span>
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {report.lat.toFixed(5)}, {report.lng.toFixed(5)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {report.status === 'reported' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(report.id, 'verified')}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{t('roadReports.verifyButton')}</span>
                      </button>
                    )}
                    {report.status !== 'cleared' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(report.id, 'cleared')}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{t('roadReports.clearButton')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
