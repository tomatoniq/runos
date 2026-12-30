"use client";

import { createContext, useContext, useSyncExternalStore } from "react";

export type Theme = {
  key: string;
  name: string;
  tagline: string;
  /** Solid colours instead of gradients and glows (see "Solid colours" in wrapped.module.css). */
  flat: boolean;
  /** Plain white and analytical, with a scale on every chart. Only offered on computers. */
  pro?: boolean;
  /** States facts instead of catchphrases, and only moves on the stacking, the globe and the routes. */
  plain?: boolean;
  /** The route maps fill the screen, with the words on top (see "Routes" in wrapped.module.css). */
  fullMaps?: boolean;
  /** CSS variables applied to the story (see wrapped.module.css for what each controls). */
  vars: Record<string, string>;
  /** Pace colours: [slowest (dark), fastest (light)], blended evenly in OKLab. */
  pace: [string, string];
  /** Each visited country on the globe gets the next of these. */
  lands?: string[];
  /** Hour-of-day bars: the original spectrum, or the pace ramp following the sun. */
  hours: "spectrum" | "ramp";
};

/** Blue to orange: temperatures in every theme, and pace in Road. */
export const COLD_TO_HOT: [string, string] = ["#3f7bff", "#ff8a3d"];

const SANS = "var(--font-geist-sans), system-ui, sans-serif";

/** What every theme starts from. Mirrors the defaults in wrapped.module.css. */
const BASE_VARS: Record<string, string> = {
  "--bg": "#07070d",
  "--bg-rgb": "7 7 13",
  "--bg-image": "none",
  "--bg-size": "auto",
  "--surface": "#0d0b1a",
  "--surface-rgb": "12 10 24",
  "--ink": "#f6f4ff",
  "--tint": "255 255 255",
  "--muted": "#a7a3c7",
  "--card": "rgb(255 255 255 / 0.06)",
  "--line": "rgb(255 255 255 / 0.12)",
  "--gold": "#ffd23f",
  "--gold-2": "#ff9f1c",
  "--race-light": "#fff6c7",
  "--race-rgb": "255 210 63",
  "--race-ink": "#1a1000",
  "--pink": "#ff3d81",
  "--hot-rgb": "255 61 129",
  "--violet": "#7c5cff",
  "--cool-rgb": "124 92 255",
  "--cyan": "#3ee0d0",
  "--good": "#7dffb3",
  "--bad": "#ffb38a",
  "--glow": "1",
  "--blob-opacity": "0.55",
  "--grain-opacity": "0.07",
  "--display": "var(--font-display), sans-serif",
  "--body": SANS,
  "--display-weight": "800",
  "--display-tracking": "-0.02em",
  "--r-lg": "20px",
  "--r-md": "16px",
  "--r-sm": "8px",
  "--r-pill": "999px",
  "--heading-bg": "linear-gradient(90deg, var(--ink), color-mix(in srgb, var(--a2) 60%, var(--ink)))",
  "--heading-color": "transparent",
  "--year-bg": "linear-gradient(100deg, #ff9ad6 0%, var(--pink) 35%, var(--violet) 65%, var(--cyan) 100%)",
  "--year-color": "transparent",
  "--cta-bg": "linear-gradient(90deg, #ff9ad6, var(--pink))",
  "--cta-ink": "#0b0b14",
  "--pin": "var(--pink)",
  "--ocean-1": "#1d2257",
  "--ocean-2": "#0c0f2e",
  "--ocean-3": "#05060f",
  "--land": "#2b2a5c",
  "--visited": "#6a4cff",
};

/** The globe in colour: blue sea, green land, white pins. */
const GLOBE = {
  "--cool-rgb": "74 140 200",
  "--pin": "#f1f0ec",
  "--ocean-1": "#2f6390",
  "--ocean-2": "#1d4163",
  "--ocean-3": "#0f2438",
  "--land": "#75877a",
  "--visited": "#9aa2a7",
};

/** For the countries run in, in turn. No yellow (races) or blue (the sea). */
const LANDS = ["#e5795c", "#3fb39d", "#a98be0", "#d9638f", "#9cc25b", "#d3ae86", "#c65b4b", "#6fcad1"];

export const THEMES: Theme[] = [
  {
    // Colours from a road race: asphalt, road paint, and the blue line marathons paint along the course.
    key: "road",
    name: "Road",
    tagline: "Asphalt, road paint and plain facts: no boxes, and little movement",
    flat: true,
    plain: true,
    fullMaps: true,
    vars: {
      ...GLOBE,
      "--bg": "#232628",
      "--bg-rgb": "35 38 40",
      "--surface": "#2d3134",
      "--surface-rgb": "45 49 52",
      "--ink": "#f1f0ec",
      "--tint": "241 240 236",
      "--muted": "#a9afb3",
      "--card": "transparent",
      "--line": "rgb(241 240 236 / 0.2)",
      "--gold": "#ffc61a",
      "--gold-2": "#ffc61a",
      "--race-rgb": "255 198 26",
      "--pink": "#4aa3ff",
      "--hot-rgb": "74 163 255",
      "--violet": "#4aa3ff",
      "--cyan": "#4aa3ff",
      "--good": "#74c97a",
      "--bad": "#e59f7a",
      "--glow": "0",
      "--grain-opacity": "0",
      "--display": "var(--font-road-display), sans-serif",
      "--body": "var(--font-road), system-ui, sans-serif",
      "--display-weight": "600",
      "--display-tracking": "0",
      "--r-lg": "2px",
      "--r-md": "2px",
      "--r-sm": "2px",
      "--r-pill": "2px",
      "--heading-bg": "none",
      "--heading-color": "var(--ink)",
      "--year-bg": "none",
      "--year-color": "var(--ink)",
      "--cta-bg": "#4aa3ff",
      "--cta-ink": "#0f1a24",
    },
    pace: COLD_TO_HOT,
    lands: LANDS,
    hours: "spectrum",
  },
  {
    key: "midnight",
    name: "Midnight",
    tagline: "Bright purples and pinks on dark grey",
    flat: true,
    fullMaps: true,
    lands: LANDS,
    vars: {
      ...GLOBE,
      "--bg": "#16181a", // a darker grey than Road's
      "--bg-rgb": "22 24 26",
      "--surface": "#212427",
      "--surface-rgb": "33 36 39",
      "--muted": "#a6a8b3",
      "--r-lg": "10px",
      "--r-md": "8px",
      "--r-sm": "5px",
      "--glow": "0",
      "--grain-opacity": "0",
      "--heading-bg": "none",
      "--heading-color": "var(--ink)",
      "--year-bg": "none",
      "--year-color": "#ff9ad6",
      "--cta-bg": "#ff9ad6",
    },
    // At least 3:1 against the background at the slow end.
    pace: ["#6d50ea", "#ffb8e2"],
    hours: "spectrum",
  },
  {
    key: "pro",
    name: "Pro",
    tagline: "Plain white, with scales on every chart. For computers",
    flat: true,
    pro: true,
    vars: {
      "--bg": "#ffffff",
      "--bg-rgb": "255 255 255",
      "--surface": "#ffffff",
      "--surface-rgb": "255 255 255",
      "--ink": "#17212e",
      "--tint": "23 33 46",
      "--muted": "#566375",
      "--card": "#ffffff",
      "--line": "#d5dbe3",
      "--gold": "#f0b400",
      "--gold-2": "#f0b400",
      "--race-rgb": "240 180 0",
      "--pink": "#1f66b5",
      "--violet": "#1f66b5",
      "--good": "#0b7a45",
      "--bad": "#b8430f",
      "--glow": "0",
      "--grain-opacity": "0",
      "--display": SANS,
      "--display-weight": "650",
      "--r-lg": "4px",
      "--r-md": "4px",
      "--r-sm": "2px",
      "--r-pill": "4px",
      "--heading-bg": "none",
      "--heading-color": "var(--ink)",
      "--year-bg": "none",
      "--year-color": "var(--ink)",
      "--cta-bg": "#1f66b5",
      "--cta-ink": "#ffffff",
      "--pin": "#0d3b70",
      "--ocean-1": "#f3f7fb",
      "--ocean-2": "#e6eef6",
      "--ocean-3": "#d3e0ec",
      "--land": "#c3cdd8",
      "--visited": "#5b98d6",
    },
    // On white, darker means faster.
    pace: ["#a9cdf0", "#0d3b70"],
    hours: "spectrum",
  },
];

export const DEFAULT_THEME = THEMES[0];

export function themeByKey(key: string | null | undefined): Theme {
  return THEMES.find((t) => t.key === key) ?? DEFAULT_THEME;
}

const THEME_KEY = "treximos-theme";
const listeners = new Set<() => void>();
let chosen: Theme | null = null; // read from storage once

function chosenTheme(): Theme {
  if (!chosen) {
    try {
      chosen = themeByKey(localStorage.getItem(THEME_KEY));
    } catch {
      chosen = DEFAULT_THEME;
    }
  }
  return chosen;
}

// Matches the width at which the theme's button appears (.proOnly).
const wideScreen = () => window.matchMedia("(min-width: 900px)");

/** The theme picked on this device. Pro gives way to the default while the window is too narrow for it. */
export function useThemeChoice(): Theme {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      const wide = wideScreen();
      wide.addEventListener("change", onChange);
      return () => {
        listeners.delete(onChange);
        wide.removeEventListener("change", onChange);
      };
    },
    () => (chosenTheme().pro && !wideScreen().matches ? DEFAULT_THEME : chosenTheme()),
    () => DEFAULT_THEME,
  );
}

export function chooseTheme(theme: Theme) {
  chosen = theme;
  try {
    localStorage.setItem(THEME_KEY, theme.key);
  } catch {
    // Private browsing: it still holds until the page is closed.
  }
  listeners.forEach((tell) => tell());
}

type Vec3 = [number, number, number];

function hexToOklab(hex: string): Vec3 {
  const n = parseInt(hex.replace("#", ""), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const [r, g, b] = lin;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, A, B]: Vec3): string {
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const [r, g, b] = lin.map((v) => {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, c)) * 255);
  });
  return `rgb(${r} ${g} ${b})`;
}

/** Colour at position t (0 = dark/slow, 1 = light/fast), blended evenly in OKLab. */
export function rampColor([dark, light]: [string, string], t: number) {
  const k = Math.min(1, Math.max(0, t));
  const a = hexToOklab(dark);
  const b = hexToOklab(light);
  return oklabToRgb([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]);
}

/** The route maps' colours, from streets run once to often, and the same for this year's new ones. On white, darker means more. */
export const routeColours = (theme: Theme): { heat: [string, string]; fresh: [string, string] } =>
  theme.pro ? { heat: ["#8fbcee", "#0d3b70"], fresh: ["#f5a56b", "#b8480c"] } : { heat: ["#2c78d4", "#dceeff"], fresh: ["#e0661c", "#ffb68a"] };

let screenPixel = 0; // measured once, until the window or its zoom changes
if (typeof window !== "undefined") window.addEventListener("resize", () => (screenPixel = 0), true);

/**
 * The CSS size of one real screen pixel. Not from devicePixelRatio: a browser's phone emulation changes that to the
 * phone's while still drawing on this screen. Browsers never draw a line thinner than a pixel, though, and say so.
 */
export function onePixel() {
  if (typeof window === "undefined") return 1;
  if (!screenPixel) {
    const line = document.createElement("i");
    line.style.cssText = "position:absolute;visibility:hidden;border-top:0.01px solid";
    document.body.append(line);
    const said = parseFloat(getComputedStyle(line).borderTopWidth); // rounded: 0.333333 for a third
    const sixtieths = Math.round(said * 60) / 60; // what Firefox counts in
    const thinnest = Math.abs(said - sixtieths) < 1e-4 ? sixtieths : said;
    line.remove();
    // Some browsers just repeat the 0.01px back.
    screenPixel = thinnest > 0.1 && thinnest <= 4 ? thinnest : 1 / window.devicePixelRatio;
  }
  return screenPixel;
}

/** The size closest to 1px that is a whole number of screen pixels. Edges on multiples of it leave even gaps. */
export const pixel = () => Math.max(1, Math.round(1 / onePixel())) * onePixel();

/** Every CSS variable for a theme, ready to put on an element's style. */
export function themeStyle(theme: Theme): React.CSSProperties {
  const vars: Record<string, string> = { ...BASE_VARS, ...theme.vars };
  // Same OKLab blend as the bars; the fallback is for browsers without "in oklab".
  for (const [name, [from, to]] of [["pace", theme.pace]] as const) {
    vars[`--${name}-legend`] = `linear-gradient(90deg in oklab, ${from}, ${to})`;
    vars[`--${name}-legend-fallback`] = `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((k) => rampColor([from, to], k)).join(", ")})`;
  }
  vars["--heat-name"] = rampColor(routeColours(theme).heat, theme.pro ? 0.8 : 0.35);
  vars["--fresh"] = rampColor(routeColours(theme).fresh, theme.pro ? 1 : 0.6);
  vars["--px"] = `${pixel()}px`;
  vars["--pace-mid"] = rampColor(theme.pace, 0.5);
  return vars as React.CSSProperties;
}

export const ThemeContext = createContext<Theme>(DEFAULT_THEME);
export const useTheme = () => useContext(ThemeContext);
