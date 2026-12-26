import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';

export interface CategoryChartDatum {
  key: string;
  label: string;
  count: number;
}

export interface PriorityChartDatum {
  key: string;
  label: string;
  count: number;
  color: string;
}

export interface DailyChartDatum {
  dateKey: string;
  label: string;
  count: number;
}

interface OverviewChartsProps {
  categoryData: CategoryChartDatum[];
  priorityData: PriorityChartDatum[];
  dailyData: DailyChartDatum[];
  hasAnyRequests: boolean;
}

export default function OverviewCharts({
  categoryData,
  priorityData,
  dailyData,
  hasAnyRequests,
}: OverviewChartsProps) {
  const { t } = useTranslation();

  if (!hasAnyRequests) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 flex flex-col items-center justify-center text-center gap-2">
        <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center">
          <BarChart3 className="w-5 h-5" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">{t('overview.chartsEmptyTitle')}</h3>
        <p className="text-xs text-slate-600 max-w-sm">{t('overview.chartsEmptyBody')}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Requests by category */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">{t('overview.byCategoryTitle')}</h3>
        {categoryData.every((d) => d.count === 0) ? (
          <p className="text-xs text-slate-500 py-10 text-center">{t('overview.noDataYet')}</p>
        ) : (
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={categoryData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 12 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={132}
                  tick={{ fill: '#334155', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  contentStyle={{
                    borderRadius: '0.75rem',
                    border: '1px solid #CBD5E1',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name={t('overview.requestsLabel')} fill="#0F2540" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Requests by priority */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">{t('overview.byPriorityTitle')}</h3>
        {priorityData.every((d) => d.count === 0) ? (
          <p className="text-xs text-slate-500 py-10 text-center">{t('overview.noDataYet')}</p>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={priorityData} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#334155', fontSize: 12 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  contentStyle={{
                    borderRadius: '0.75rem',
                    border: '1px solid #CBD5E1',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name={t('overview.requestsLabel')} radius={[6, 6, 0, 0]}>
                  {priorityData.map((entry) => (
                    <Cell key={entry.key} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Requests over the last 7 days */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 lg:col-span-2">
        <h3 className="text-sm font-semibold text-slate-900">{t('overview.last7DaysTitle')}</h3>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={dailyData} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#334155', fontSize: 12 }}
                axisLine={{ stroke: '#CBD5E1' }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: '#475569', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: '#F1F5F9' }}
                contentStyle={{
                  borderRadius: '0.75rem',
                  border: '1px solid #CBD5E1',
                  fontSize: '12px',
                }}
              />
              <Bar dataKey="count" name={t('overview.requestsLabel')} fill="#1E40AF" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
