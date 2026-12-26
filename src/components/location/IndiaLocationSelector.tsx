import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, MapPin, RotateCcw } from 'lucide-react';
import {
  getCitiesByIndianState,
  getIndianStates,
  OTHER_CITY_VALUE,
  type IndiaLocationValue,
  type LocationOption,
} from '../../lib/indiaLocations';
import { SearchableSelect } from './SearchableSelect';

interface IndiaLocationSelectorProps {
  value: IndiaLocationValue;
  onChange: (next: IndiaLocationValue) => void;
  showSummary?: boolean;
}

export function IndiaLocationSelector({
  value,
  onChange,
  showSummary = false,
}: IndiaLocationSelectorProps) {
  const { t } = useTranslation();
  const customInputId = useId();

  const [states, setStates] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [loadingStates, setLoadingStates] = useState(true);
  const [loadingCities, setLoadingCities] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadStates = useCallback(async () => {
    setLoadingStates(true);
    setLoadError(false);
    try {
      const result = await getIndianStates();
      setStates(result);
    } catch {
      setLoadError(true);
    } finally {
      setLoadingStates(false);
    }
  }, []);

  useEffect(() => {
    loadStates();
  }, [loadStates]);

  const loadCities = useCallback(async (stateCode: string) => {
    if (!stateCode) {
      setCities([]);
      return;
    }
    setLoadingCities(true);
    setLoadError(false);
    try {
      const result = await getCitiesByIndianState(stateCode);
      setCities(result);
    } catch {
      setLoadError(true);
    } finally {
      setLoadingCities(false);
    }
  }, []);

  useEffect(() => {
    loadCities(value.stateCode);
  }, [value.stateCode, loadCities]);

  const handleStateChange = (stateCode: string, option?: LocationOption) => {
    onChange({
      stateCode,
      stateName: option?.label ?? '',
      city: '',
      isOtherCity: false,
      customCity: '',
    });
  };

  const handleCityChange = (cityValue: string) => {
    if (cityValue === OTHER_CITY_VALUE) {
      onChange({
        ...value,
        city: OTHER_CITY_VALUE,
        isOtherCity: true,
      });
      return;
    }
    onChange({
      ...value,
      city: cityValue,
      isOtherCity: false,
      customCity: '',
    });
  };

  const resolvedCityLabel = value.isOtherCity ? value.customCity.trim() : value.city;

  return (
    <div className="space-y-4">
      {loadError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{t('location.errorTitle')}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              if (states.length === 0) {
                loadStates();
              } else if (value.stateCode) {
                loadCities(value.stateCode);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-red-200 rounded-md text-red-700 hover:bg-red-100 transition-colors self-start sm:self-auto whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('location.retry')}</span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <SearchableSelect
          label={t('location.stateLabel')}
          placeholder={t('location.statePlaceholder')}
          searchPlaceholder={t('location.stateSearchPlaceholder')}
          noResultsText={t('location.noResults')}
          clearAriaLabel={t('location.clear')}
          options={states}
          value={value.stateCode}
          onChange={handleStateChange}
          loading={loadingStates}
          loadingText={t('location.loadingStates')}
          hint={t('location.statesHint')}
        />

        <SearchableSelect
          label={t('location.cityLabel')}
          placeholder={
            value.stateCode ? t('location.cityPlaceholder') : t('location.citySelectStateFirst')
          }
          searchPlaceholder={t('location.citySearchPlaceholder')}
          noResultsText={t('location.noResults')}
          clearAriaLabel={t('location.clear')}
          options={cities}
          value={value.city}
          onChange={handleCityChange}
          disabled={!value.stateCode}
          loading={loadingCities}
          loadingText={t('location.loadingCities')}
          pinnedLastOption={{
            value: OTHER_CITY_VALUE,
            label: t('location.otherOption'),
          }}
        />
      </div>

      {value.isOtherCity && (
        <div>
          <label
            htmlFor={customInputId}
            className="block text-sm font-medium text-slate-800 mb-1.5"
          >
            {t('location.otherCityLabel')}
          </label>
          <input
            id={customInputId}
            type="text"
            value={value.customCity}
            onChange={(event) =>
              onChange({
                ...value,
                customCity: event.target.value,
              })
            }
            placeholder={t('location.otherCityPlaceholder')}
            className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
          />
        </div>
      )}

      {showSummary && (
        <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="font-medium text-slate-700">{t('location.selectedSummary')}:</span>
          {value.stateName ? (
            <span className="text-slate-900">
              {resolvedCityLabel ? `${resolvedCityLabel}, ` : ''}
              {value.stateName}, {t('location.countryLabel')}
              {value.isOtherCity && resolvedCityLabel ? ` · ${t('location.customTag')}` : ''}
            </span>
          ) : (
            <span className="text-slate-500">{t('location.noneSelected')}</span>
          )}
        </div>
      )}
    </div>
  );
}
