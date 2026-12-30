/** How runs get from each kind of watch into Intervals.icu. Checked against its own guides in December 2026. */
export type Watch = { key: string; name: string; steps: string[]; older?: string[] };

const connect = (name: string) => [`In Intervals.icu, open Settings and find Connections.`, `Press Connect next to ${name}, sign in, and allow your activities.`];
const OLDER = ["If there's a “Download old data” button beside it, press it to get your past runs too."];

export const WATCHES: Watch[] = [
  {
    key: "garmin",
    name: "Garmin",
    steps: connect("Garmin"),
    older: [
      "Press “Download old data” beside it. Garmin gives up to about a year that way.",
      "For everything before that, press “Import All Garmin Data”. Garmin emails you a link, which can take a few days. Copy the link without downloading it, and paste it there.",
    ],
  },
  { key: "coros", name: "COROS", steps: connect("COROS"), older: OLDER },
  { key: "polar", name: "Polar", steps: connect("Polar"), older: OLDER },
  { key: "suunto", name: "Suunto", steps: connect("Suunto"), older: OLDER },
  { key: "wahoo", name: "Wahoo", steps: connect("Wahoo"), older: OLDER },
  { key: "zepp", name: "Amazfit", steps: connect("Zepp"), older: OLDER },
  { key: "huawei", name: "Huawei", steps: connect("Huawei"), older: OLDER },
  {
    key: "apple",
    name: "Apple Watch",
    steps: ["Apple doesn't send runs there itself, so you need an app that does. HealthFit is one.", "In that app, turn on sending your workouts to Intervals.icu."],
    older: ["Have the app send your past runs as well."],
  },
  {
    key: "strava",
    name: "Only Strava",
    steps: [
      "Strava doesn't let Intervals.icu pass your runs on, so ones that come from there can't be shown here.",
      "If your watch is on this list, connect that instead. It's the one that works.",
    ],
    older: ["For your past runs, ask Strava for a copy of all your data. In Intervals.icu's Connections, use “Import all Strava data” with the link Strava emails you."],
  },
];
