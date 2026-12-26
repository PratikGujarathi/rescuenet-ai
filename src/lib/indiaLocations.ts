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
