/** A run's recording, for replaying it. Races are stretched to their official distance and time. */
export type Recording = {
  id: string;
  vdot: number | null; // races up to the marathon
  km: number;
  points: [number, number, number, number, number | null][]; // lat, lng, metres, seconds, heart rate
  splits: { to_m: number; s: number; hr: number | null }[];
};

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
  race_types: string[]; // each race's category, shortest first
  indoor: number;
  first_date: string;
  last_date: string;
};

export type Race = RunItem & {
  category: string;
  time_s: number;
  start_temp_c: number | null;
  weather: "sun" | "cloud" | "rain" | "snow" | "dark" | null; // over the whole race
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
  /** Last year's standouts, to compare with. */
  trail?: string | null; // the longest trail run, for showing in 3D
  best_race?: Recording | null; // the highest VDOT of the year's personal bests
  replays?: boolean; // whether runs can be replayed
  scenes?: string[]; // on a shared link: the races it can show in 3D
  replayable?: string[]; // on a shared link, which ones
  hidden?: string[]; // on a shared link, what its owner left out
  previous_highlights: {
    longest_km: number;
    fastest_pace_s: number | null;
    hilliest_m: number;
    earliest: string; // "HH:MM"
    latest: string;
    average_week_km: number;
    active_weeks: number;
    total_weeks: number;
    biggest_week_km: number;
    streak_days: number;
    long_runs: number;
    busiest_month: number;
    busiest_month_km: number;
  } | null;
  highlights: {
    longest_run: RunItem | null;
    fastest_run: RunItem | null;
    hilliest_run: RunItem | null;
    earliest_run: RunItem | null;
    latest_run: RunItem | null;
    latest_finish: string | null; // "HH:MM"
    long_runs: number; // over 20 km
    busiest_month: Month | null;
    biggest_week: { start: string; km: number; runs: number } | null;
    longest_streak: { days: number; start: string; end: string } | null;
    weeks: { average_km: number; average_runs: number; active: number; total: number } | null;
    weekdays: { day: number; runs: number; km: number }[];
    time_of_day: { slot: string; runs: number }[];
    hours: { hour: number; runs: number; km: number }[];
    distance_bands: { key: string; min_km: number; max_km: number | null; runs: number; km: number }[];
  };
  places: Place[];
  journey: JourneyLeg[];
  weather: WeatherYear | null;
  intensity: IntensityMeasure[];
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
  race_types: string[]; // each race's category, in date order
};

// Encoded outlines (first ring outer, rest islands) and the city centre [lat, lng].
type WaterData = { areas: string[][]; rivers: string[]; centre?: [number, number] | null } | null;

/** Distance on roads never run before the year began. */
export type NewGround = { km: number; previous_km: number | null };

/** The maps' data for a year: bulky, so it loads after the page. */
export type YearRoutes = { cities: CityRoutes[]; new_ground: NewGround | null };

export type CityRoutes = {
  place: number; // index into places
  routes: { date: string; race: string | null; lines: string[] }[]; // lines are encoded polylines
  before: string[]; // routes from earlier years
  before_since?: number | null; // the first of those years
  water: WaterData;
  new_ground: { new_km: number; fresh: string[] } | null; // stretches never run before this year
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
  km: number;
};

export type WeatherYear = {
  measured: number; // outdoor runs with known weather
  conditions: { key: "sun" | "cloud" | "rain" | "snow" | "dark"; count: number; km: number }[]; // one per run
  bands: { min_c: number; max_c: number; count: number; km: number }[];
  coldest: WeatherMoment;
  hottest: WeatherMoment;
  wettest: WeatherMoment | null;
  below_zero: number;
  snow_ground: number;
  snow_ground_km: number;
};

type IntensitySplit = {
  seconds: number[]; // [easy, moderate, hard]
  kind: "polarized" | "pyramidal" | "threshold" | "hard";
  index: number | null;
};

export type IntensityMeasure = IntensitySplit & {
  key: "hr" | "power" | "pace";
  runs: number;
  easy_to: number | null; // where easy ends, as a percentage of threshold
  months: number[][]; // January-December, each [easy, moderate, hard] seconds
  threshold: number[] | null; // in order through the year: bpm, watts or seconds per km
  previous: IntensitySplit | null;
  own?: boolean; // the threshold was set by hand, not worked out
  chosen?: boolean; // what they asked to be measured by
};
