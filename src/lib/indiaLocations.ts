export interface LocationOption {
  value: string;
  label: string;
}

export interface IndiaLocationValue {
  stateCode: string;
  stateName: string;
  city: string;
  isOtherCity: boolean;
  customCity: string;
}

export const OTHER_CITY_VALUE = '__OTHER__';

export const EMPTY_INDIA_LOCATION: IndiaLocationValue = {
  stateCode: '',
  stateName: '',
  city: '',
  isOtherCity: false,
  customCity: '',
};

type CountryStateCityModule = typeof import('country-state-city');

let modulePromise: Promise<CountryStateCityModule> | null = null;
let cachedStates: LocationOption[] | null = null;
const cachedCitiesByState = new Map<string, LocationOption[]>();

async function loadModule(): Promise<CountryStateCityModule> {
  if (!modulePromise) {
    modulePromise = import('country-state-city').catch((error) => {
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise;
}

export async function getIndianStates(): Promise<LocationOption[]> {
  if (cachedStates) {
    return cachedStates;
  }
  const { State } = await loadModule();
  const states = State.getStatesOfCountry('IN')
    .map((state) => ({
      value: state.isoCode,
      label: state.name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));

  cachedStates = states;
  return states;
}

export async function getCitiesByIndianState(stateCode: string): Promise<LocationOption[]> {
  if (!stateCode) {
    return [];
  }
  const existing = cachedCitiesByState.get(stateCode);
  if (existing) {
    return existing;
  }
  const { City } = await loadModule();
  const cities = City.getCitiesOfState('IN', stateCode)
    .map((city) => ({
      value: city.name,
      label: city.name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));

  cachedCitiesByState.set(stateCode, cities);
  return cities;
}

export async function getIndianCityCoords(
  stateCode: string,
  stateName: string,
  cityName: string
): Promise<{ lat: number; lng: number } | null> {
  const cleanCity = cityName.trim().toLowerCase();
  if (!cleanCity) {
    return null;
  }

  const { State, City } = await loadModule();
  let resolvedStateCode = stateCode.trim().toUpperCase();

  if (!resolvedStateCode && stateName.trim()) {
    const cleanState = stateName.trim().toLowerCase();
    const matchedState = State.getStatesOfCountry('IN').find(
      (s) => s.name.trim().toLowerCase() === cleanState
    );
    if (matchedState) {
      resolvedStateCode = matchedState.isoCode;
    }
  }

  if (!resolvedStateCode) {
    return null;
  }

  const matchedCity = City.getCitiesOfState('IN', resolvedStateCode).find(
    (c) => c.name.trim().toLowerCase() === cleanCity
  );
  if (!matchedCity || !matchedCity.latitude || !matchedCity.longitude) {
    return null;
  }

  const lat = Number(matchedCity.latitude);
  const lng = Number(matchedCity.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

