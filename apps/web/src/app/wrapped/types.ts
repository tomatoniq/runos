export type RunItem = {
  id: string;
  date: string; // local, "YYYY-MM-DDTHH:MM"
  month: number;
  name: string;
  type: string;
  km: number;
  moving_s: number;
  pace_s: number | null;
  elevation_m: number;
  hr_avg: number | null;
  is_race: boolean;
  lat: number | null;
  lng: number | null;
  indoor: boolean;
  location_inferred: boolean;
};

export type Place = {
  lat: number;
  lng: number;
  label: string | null;
  runs: number;
  km: number;
  races: number;
  indoor: number;
  first_date: string;
  last_date: string;
};

export type Race = RunItem & {
  category: string;
  time_s: number;
  hr_max: number | null;
  achievements: number;
  first_time: boolean;
  is_pb: boolean;
  previous: { name: string; date: string; time_s: number; delta_s: number } | null;
  previous_best_s: number | null;
  previous_best: { name: string; date: string; time_s: number; place: string | null; lat: number | null; lng: number | null } | null;
};

export type Month = { month: number; km: number; runs: number; moving_s: number; races: number };

export type Totals = {
  runs: number;
  km: number;
  moving_s: number;
  elevation_m: number;
  calories: number;
  active_days: number;
  avg_pace_s: number | null;
  avg_hr: number | null;
  races: number;
};

export type Wrapped = {
  year: number;
  display_name: string;
  as_of: string | null;
  runs: RunItem[];
  months: Month[];
  totals: Totals;
  previous_year: Totals | null;
  previous_days: [string, number][]; // date and km of each of last year's runs
  races: Race[];
  highlights: {
    longest_run: RunItem | null;
    fastest_run: RunItem | null;
    hilliest_run: RunItem | null;
    earliest_run: RunItem | null;
    busiest_month: Month | null;
    biggest_week: { start: string; km: number; runs: number } | null;
    longest_streak: { days: number; start: string; end: string } | null;
    months_active: number;
    weekdays: { day: number; runs: number; km: number }[];
    time_of_day: { slot: string; runs: number }[];
    milestones: { "5k": number; "10k": number; half: number; marathon: number };
    hours: { hour: number; runs: number; km: number }[];
    distance_bands: { key: string; min_km: number; max_km: number | null; runs: number; km: number }[];
  };
  places: Place[];
  journey: JourneyLeg[];
  weather: WeatherYear | null;
  intensity: IntensityMeasure[];
  ground: boolean; // whether the new-ground slides have anything to show (they load with the routes)
  top_cities: number[]; // indexes into places: more than 10 runs, busiest first
  geo: { home: Place; furthest: Place | null; furthest_km: number; spread_km: number } | null;
  other_activities: { type: string; count: number; moving_s: number }[];
};

export type JourneyLeg = {
  place: number; // index into places
  first_visit: boolean;
  start: string;
  end: string;
  runs: number;
  km: number;
  races: number;
};

// Encoded outlines (first ring outer, rest islands) and the city centre [lat, lng].
type WaterData = { areas: string[][]; rivers: string[]; centre?: [number, number] | null } | null;

export type CityRoutes = {
  place: number; // index into places
  routes: { date: string; race: string | null; lines: string[] }[]; // lines are encoded polylines
  water: WaterData;
};

export type GroundYear = {
  since: string; // first tracked run: "never before" means since then
  km: number;
  new_km: number;
  previous_new_km: number | null;
  mostly_new_runs: number;
  tracked_runs: number;
  best: { date: string; name: string; place: number; km: number; new_km: number; is_race: boolean } | null;
  new_places: number[]; // indexes into places
  routes: number;
  repeated_routes: number;
  explored: { place: number; new_km: number; base: string[]; fresh: string[] }[]; // encoded polylines
  favourites: {
    place: number;
    spot: { lat: number; lng: number; runs: number };
    runs: number;
    route: { times: number; km: number; lines: string[] } | null;
    squares: [number, number, number][]; // lat, lng, runs
  }[];
  water: { place: number; water: WaterData }[]; // for places without a heatmap of their own
};

export type WeatherMoment = {
  date: string; // local, "YYYY-MM-DDTHH:MM"
  name: string;
  place: string | null;
  lat: number | null;
  lng: number | null;
  temp_c: number;
  feels_c: number;
  rain_mm: number;
};

export type WeatherYear = {
  measured: number; // outdoor runs with known weather
  conditions: { key: "sun" | "cloud" | "rain" | "snow" | "dark"; count: number }[]; // one per run
  bands: { min_c: number; max_c: number; count: number }[];
  coldest: WeatherMoment;
  hottest: WeatherMoment;
  wettest: WeatherMoment | null;
  below_zero: number;
  snow_ground: number;
};

type IntensitySplit = {
  seconds: number[]; // [easy, moderate, hard]
  kind: "polarized" | "pyramidal" | "threshold" | "hard";
  index: number | null;
};

export type IntensityMeasure = IntensitySplit & {
  key: "hr" | "power" | "pace";
  runs: number;
  months: number[][]; // January-December, each [easy, moderate, hard] seconds
  threshold: number[] | null; // in order through the year: bpm, watts or seconds per km
  previous: IntensitySplit | null;
};
